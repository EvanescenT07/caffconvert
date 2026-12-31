import asyncio
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import threading
import time
from typing import Any, Literal

from fastapi import FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.extractors import get_extractor
from app.extractors.base import (
    ENOSPC_ERROR_MESSAGE,
    ExtractionRequest,
    JobCancelledError,
    is_enospc_error,
    read_worker_limits,
    write_cookies_file,
)
from app.logger import logger
from app.security import (
    WorkerError,
    assert_url_matches_platform,
    validate_safe_media_url,
    verify_incoming_service_jwt,
)
from app.storage import (
    cleanup_dir,
    delete_r2_object_if_exists,
    purge_stale_work_dirs,
    send_webhook_update,
    upload_file_to_r2,
)

PlatformLiteral = Literal["youtube", "tiktok", "instagram_story"]
OutputFormatLiteral = Literal["mp3", "mp4", "image"]

PROGRESS_THROTTLE_SEC = 1.5
PROGRESS_MIN_DELTA = 10
RESULT_TTL_MINUTES = 30

app = FastAPI(title="CaffConvert Media Worker")

_active_jobs_lock = threading.Lock()
_active_jobs: dict[str, threading.Event] = {}


class ExtractMetadataRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)
    platform: PlatformLiteral
    sourceId: str | None = Field(default=None, max_length=128)


class CreateJobRequest(BaseModel):
    jobId: str = Field(min_length=1, max_length=128, pattern=r"^[a-zA-Z0-9_-]+$")
    url: str = Field(min_length=1, max_length=2048)
    platform: PlatformLiteral
    outputFormat: OutputFormatLiteral
    quality: str = Field(min_length=1, max_length=24)


def _error_response(code: str, message: str, status_code: int) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "error": {
                "code": code,
                "message": message,
            }
        },
    )


@app.exception_handler(WorkerError)
async def handle_worker_error(_request: Request, exc: WorkerError) -> JSONResponse:
    return _error_response(exc.code, exc.message, exc.status_code)


@app.exception_handler(RequestValidationError)
async def handle_validation_error(
    _request: Request,
    exc: RequestValidationError,
) -> JSONResponse:
    logger.warn("request_validation_failed", errorCount=len(exc.errors()))
    return _error_response("BAD_REQUEST", "Invalid request payload.", 400)


@app.exception_handler(Exception)
async def handle_unexpected_error(
    _request: Request,
    exc: Exception,
) -> JSONResponse:
    logger.error("unhandled_worker_error", error=exc)
    return _error_response("INTERNAL_ERROR", "Unexpected worker error.", 500)


def _deliver_webhook_safely(payload: dict[str, Any]) -> bool:
    try:
        return send_webhook_update(payload)
    except WorkerError as exc:
        logger.error(
            "webhook_delivery_failed",
            jobId=payload.get("jobId"),
            status=payload.get("status"),
            error=exc,
        )
        return False


def _execute_metadata_sync(url: str, platform: str) -> dict[str, Any]:
    limits = read_worker_limits()
    purge_stale_work_dirs(limits.work_dir)
    job_dir = os.path.join(limits.work_dir, f"meta-{threading.get_ident()}-{int(time.time() * 1000)}")
    cookie_file: str | None = None
    try:
        cookie_file = write_cookies_file(job_dir)
        extractor = get_extractor(platform)
        return extractor.extract_metadata(url, limits, cookie_file=cookie_file)
    finally:
        cleanup_dir(job_dir)


def _execute_job_sync(
    req: CreateJobRequest,
    safe_url: str,
    cancel_event: threading.Event,
) -> dict[str, Any]:
    limits = read_worker_limits()
    job_dir = os.path.join(limits.work_dir, req.jobId)
    last_sent_at = 0.0
    last_pct = -1
    last_stage = ""
    storage_key: str | None = None

    def report_progress(raw_pct: float, stage: str) -> None:
        nonlocal last_sent_at, last_pct, last_stage
        if cancel_event.is_set():
            raise JobCancelledError()

        rounded = max(0, min(100, round(raw_pct)))
        now = time.monotonic()
        should_emit = (
            stage != last_stage
            or rounded - last_pct >= PROGRESS_MIN_DELTA
            or now - last_sent_at >= PROGRESS_THROTTLE_SEC
        )
        if not should_emit:
            return

        last_sent_at = now
        last_pct = rounded
        last_stage = stage
        ignored = _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "processing",
                "progressPct": rounded,
                "stage": stage,
            }
        )
        if ignored:
            cancel_event.set()
            raise JobCancelledError()

    try:
        Path(job_dir).mkdir(parents=True, exist_ok=True)
        cookie_file = write_cookies_file(job_dir)

        ignored = _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "processing",
                "progressPct": 5,
                "stage": "starting",
            }
        )
        if ignored:
            cancel_event.set()
            raise JobCancelledError()

        extractor = get_extractor(req.platform)
        extraction_request = ExtractionRequest(
            job_id=req.jobId,
            url=safe_url,
            platform=req.platform,
            output_format=req.outputFormat,
            quality=req.quality,
            work_dir=job_dir,
            limits=limits,
        )
        result = extractor.convert(
            extraction_request,
            cookie_file,
            lambda pct, stage: report_progress(
                10.0 + pct * 0.65 if stage == "downloading" else 78.0,
                stage,
            ),
            cancel_event,
        )

        if cancel_event.is_set():
            raise JobCancelledError()

        ignored = _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "processing",
                "progressPct": 85,
                "stage": "uploading",
                "title": result.title,
                "thumbnailUrl": result.thumbnail_url,
                "durationSec": result.duration_sec,
            }
        )
        if ignored:
            cancel_event.set()
            raise JobCancelledError()

        storage_key = f"jobs/{req.jobId}/{result.file_name}"
        upload_file_to_r2(result.file_path, storage_key, result.content_type)

        if cancel_event.is_set():
            delete_r2_object_if_exists(storage_key)
            raise JobCancelledError()

        expires_at = (
            (datetime.now(timezone.utc) + timedelta(minutes=RESULT_TTL_MINUTES))
            .isoformat()
            .replace("+00:00", "Z")
        )
        ignored = _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "completed",
                "progressPct": 100,
                "stage": "completed",
                "title": result.title,
                "thumbnailUrl": result.thumbnail_url,
                "durationSec": result.duration_sec,
                "fileSizeBytes": result.file_size_bytes,
                "storageKey": storage_key,
                "expiresAt": expires_at,
            }
        )
        if ignored:
            # Cross-instance cancellation won the race; remove the orphaned upload.
            delete_r2_object_if_exists(storage_key)
            logger.info("job_completed_webhook_ignored", jobId=req.jobId, storageKey=storage_key)
            return {"ok": True, "cancelled": True, "jobId": req.jobId}

        logger.info(
            "job_completed",
            jobId=req.jobId,
            platform=req.platform,
            outputFormat=req.outputFormat,
            quality=req.quality,
            fileSizeBytes=result.file_size_bytes,
            storageKey=storage_key,
        )
        return {"ok": True, "jobId": req.jobId, "storageKey": storage_key}
    except JobCancelledError:
        logger.info("job_cancelled", jobId=req.jobId)
        _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "cancelled",
                "progressPct": max(0, last_pct),
                "stage": "cancelled",
                "errorCode": "CANCELLED",
                "errorMessage": "Job was cancelled.",
            }
        )
        return {"ok": True, "cancelled": True, "jobId": req.jobId}
    except WorkerError as exc:
        logger.error(
            "job_failed",
            jobId=req.jobId,
            platform=req.platform,
            errorCode=exc.code,
            error=exc,
        )
        _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "failed",
                "progressPct": max(0, last_pct),
                "stage": "failed",
                "errorCode": exc.code,
                "errorMessage": exc.message,
            }
        )
        raise
    except OSError as exc:
        if is_enospc_error(exc):
            logger.error(
                "job_failed_enospc",
                jobId=req.jobId,
                platform=req.platform,
                error=exc,
            )
            _deliver_webhook_safely(
                {
                    "jobId": req.jobId,
                    "status": "failed",
                    "progressPct": max(0, last_pct),
                    "stage": "failed",
                    "errorCode": "FILE_TOO_LARGE",
                    "errorMessage": ENOSPC_ERROR_MESSAGE,
                }
            )
            raise WorkerError("FILE_TOO_LARGE", 422, ENOSPC_ERROR_MESSAGE) from exc
        logger.error(
            "job_failed_unexpected",
            jobId=req.jobId,
            platform=req.platform,
            error=exc,
        )
        _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "failed",
                "progressPct": max(0, last_pct),
                "stage": "failed",
                "errorCode": "INTERNAL_ERROR",
                "errorMessage": "Job processing failed unexpectedly.",
            }
        )
        raise WorkerError(
            "INTERNAL_ERROR",
            500,
            "Job processing failed unexpectedly.",
        ) from exc
    except Exception as exc:
        logger.error(
            "job_failed_unexpected",
            jobId=req.jobId,
            platform=req.platform,
            error=exc,
        )
        _deliver_webhook_safely(
            {
                "jobId": req.jobId,
                "status": "failed",
                "progressPct": max(0, last_pct),
                "stage": "failed",
                "errorCode": "INTERNAL_ERROR",
                "errorMessage": "Job processing failed unexpectedly.",
            }
        )
        raise WorkerError(
            "INTERNAL_ERROR",
            500,
            "Job processing failed unexpectedly.",
        ) from exc
    finally:
        with _active_jobs_lock:
            _active_jobs.pop(req.jobId, None)
        cleanup_dir(job_dir)


@app.get("/")
@app.get("/health")
async def health() -> dict[str, Any]:
    with _active_jobs_lock:
        active_count = len(_active_jobs)
    return {
        "ok": True,
        "service": "caffconvert-worker",
        "runtime": "python-fastapi",
        "activeJobs": active_count,
    }


@app.post("/extract-metadata")
async def extract_metadata_endpoint(
    payload: ExtractMetadataRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    verify_incoming_service_jwt(authorization)
    safe_url = await asyncio.to_thread(validate_safe_media_url, payload.url)
    assert_url_matches_platform(safe_url, payload.platform)
    return await asyncio.to_thread(_execute_metadata_sync, safe_url, payload.platform)


@app.post("/jobs")
async def create_job_endpoint(
    payload: CreateJobRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    claims = verify_incoming_service_jwt(authorization)
    if claims["jobId"] != payload.jobId:
        raise WorkerError(
            "UNAUTHORIZED",
            403,
            "Service token jobId does not match request body.",
        )

    safe_url = await asyncio.to_thread(validate_safe_media_url, payload.url)
    assert_url_matches_platform(safe_url, payload.platform)

    limits = read_worker_limits()
    purge_stale_work_dirs(limits.work_dir)

    cancel_event = threading.Event()
    with _active_jobs_lock:
        if payload.jobId in _active_jobs:
            raise WorkerError(
                "CONFLICT",
                409,
                "A job with this ID is already active.",
            )
        _active_jobs[payload.jobId] = cancel_event

    logger.info(
        "job_accepted",
        jobId=payload.jobId,
        platform=payload.platform,
        outputFormat=payload.outputFormat,
        quality=payload.quality,
    )
    return await asyncio.to_thread(_execute_job_sync, payload, safe_url, cancel_event)


@app.post("/jobs/{job_id}/cancel")
async def cancel_job_endpoint(
    job_id: str,
    authorization: str | None = Header(default=None),
) -> JSONResponse:
    claims = verify_incoming_service_jwt(authorization)
    if claims["jobId"] != job_id:
        raise WorkerError(
            "UNAUTHORIZED",
            403,
            "Service token jobId does not match cancel target.",
        )

    with _active_jobs_lock:
        cancel_event = _active_jobs.get(job_id)

    if cancel_event is None:
        return JSONResponse(
            status_code=404,
            content={"cancelled": False, "jobId": job_id, "error": "Job is not active."},
        )

    cancel_event.set()
    logger.info("job_cancel_requested", jobId=job_id)
    return JSONResponse(status_code=200, content={"cancelled": True, "jobId": job_id})
