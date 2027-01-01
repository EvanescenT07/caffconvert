import os
from pathlib import Path
import shutil
import time
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
import httpx

from app.logger import logger
from app.security import WorkerError, sign_outgoing_webhook_jwt

WEBHOOK_MAX_ATTEMPTS = 3
WEBHOOK_TIMEOUT_SEC = 10.0
WEBHOOK_BACKOFF_SEC = (0.5, 1.5)
WEBHOOK_TITLE_MAX_LEN = 500
WEBHOOK_ERROR_MESSAGE_MAX_LEN = 1000
PRESERVED_CACHE_DIRS = frozenset({"_deno_cache", "_ytdlp_cache", "_js_bin"})

_cached_s3_client: Any | None = None
_cached_s3_account_id: str | None = None


def _truncate_text(value: str, max_len: int) -> str:
    if len(value) <= max_len:
        return value
    return value[:max_len].rstrip()


def _get_r2_config() -> tuple[str, str, str, str]:
    account_id = os.getenv("R2_ACCOUNT_ID", "").strip()
    access_key_id = os.getenv("R2_ACCESS_KEY_ID", "").strip()
    secret_access_key = os.getenv("R2_SECRET_ACCESS_KEY", "").strip()
    bucket_name = os.getenv("R2_BUCKET_NAME", "").strip()

    if not account_id or not access_key_id or not secret_access_key or not bucket_name:
        raise WorkerError(
            "CONFIG_MISSING",
            500,
            "R2 storage environment variables are not fully configured.",
        )

    return account_id, access_key_id, secret_access_key, bucket_name


def _get_r2_client(
    account_id: str,
    access_key_id: str,
    secret_access_key: str,
) -> Any:
    global _cached_s3_client, _cached_s3_account_id
    if _cached_s3_client is None or _cached_s3_account_id != account_id:
        _cached_s3_client = boto3.client(
            "s3",
            region_name="auto",
            endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            config=Config(signature_version="s3v4"),
        )
        _cached_s3_account_id = account_id
    return _cached_s3_client


def upload_file_to_r2(file_path: str, storage_key: str, content_type: str) -> None:
    account_id, access_key_id, secret_access_key, bucket_name = _get_r2_config()
    client = _get_r2_client(account_id, access_key_id, secret_access_key)

    try:
        file_size = os.path.getsize(file_path)
        client.upload_file(
            file_path,
            bucket_name,
            storage_key,
            ExtraArgs={"ContentType": content_type},
        )
        logger.info(
            "r2_upload_completed",
            storageKey=storage_key,
            contentType=content_type,
            fileSizeBytes=file_size,
        )
    except (BotoCoreError, ClientError, OSError) as exc:
        logger.error("r2_upload_failed", storageKey=storage_key, error=exc)
        raise WorkerError(
            "UPLOAD_FAILED",
            502,
            "Failed to upload converted file to object storage.",
        ) from exc


def delete_r2_object_if_exists(storage_key: str) -> None:
    try:
        account_id, access_key_id, secret_access_key, bucket_name = _get_r2_config()
        client = _get_r2_client(account_id, access_key_id, secret_access_key)
        client.delete_object(Bucket=bucket_name, Key=storage_key)
        logger.info("r2_object_deleted", storageKey=storage_key)
    except WorkerError as exc:
        logger.warn("r2_delete_skipped_config", storageKey=storage_key, code=exc.code)
    except (BotoCoreError, ClientError) as exc:
        logger.warn("r2_delete_failed", storageKey=storage_key, error=exc)


def send_webhook_update(payload: dict[str, Any]) -> bool:
    webhook_url = os.getenv("WEBHOOK_URL", "").strip()
    if not webhook_url:
        raise WorkerError("CONFIG_MISSING", 500, "WEBHOOK_URL is not configured.")

    normalized: dict[str, Any] = {
        key: value for key, value in payload.items() if value is not None
    }
    raw_progress = normalized.get("progressPct", 0)
    normalized["progressPct"] = max(0, min(100, round(float(raw_progress))))

    if isinstance(normalized.get("title"), str):
        normalized["title"] = _truncate_text(normalized["title"], WEBHOOK_TITLE_MAX_LEN)
    if isinstance(normalized.get("errorMessage"), str):
        normalized["errorMessage"] = _truncate_text(
            normalized["errorMessage"],
            WEBHOOK_ERROR_MESSAGE_MAX_LEN,
        )

    job_id = str(normalized["jobId"])
    status = str(normalized.get("status", ""))
    last_error: BaseException | None = None

    with httpx.Client(timeout=WEBHOOK_TIMEOUT_SEC) as client:
        for attempt in range(1, WEBHOOK_MAX_ATTEMPTS + 1):
            try:
                token = sign_outgoing_webhook_jwt(job_id)
                response = client.post(
                    webhook_url,
                    json=normalized,
                    headers={"Authorization": f"Bearer {token}"},
                )

                if response.is_success:
                    try:
                        body = response.json()
                    except ValueError:
                        return False
                    return isinstance(body, dict) and body.get("ignored") is True

                if response.status_code < 500:
                    logger.error(
                        "webhook_rejected",
                        jobId=job_id,
                        status=status,
                        httpStatus=response.status_code,
                    )
                    raise WorkerError(
                        "WEBHOOK_FAILED",
                        502,
                        f"Webhook endpoint rejected update with HTTP {response.status_code}.",
                    )

                last_error = RuntimeError(f"Webhook returned HTTP {response.status_code}")
                logger.warn(
                    "webhook_server_error",
                    jobId=job_id,
                    attempt=attempt,
                    httpStatus=response.status_code,
                )
            except WorkerError:
                raise
            except httpx.HTTPError as exc:
                last_error = exc
                logger.warn(
                    "webhook_attempt_failed",
                    jobId=job_id,
                    attempt=attempt,
                    error=exc,
                )

            if attempt < WEBHOOK_MAX_ATTEMPTS:
                time.sleep(WEBHOOK_BACKOFF_SEC[attempt - 1])

    logger.error(
        "webhook_exhausted",
        jobId=job_id,
        status=status,
        error=last_error,
    )
    raise WorkerError(
        "WEBHOOK_FAILED",
        502,
        "Failed to deliver webhook update after retries.",
    )


def cleanup_dir(dir_path: str) -> None:
    target = Path(dir_path)
    if not target.exists():
        return
    try:
        shutil.rmtree(target)
    except OSError as exc:
        logger.warn("temp_dir_cleanup_failed", path=dir_path, error=exc)


def purge_stale_work_dirs(work_dir: str, max_age_sec: int = 900) -> None:
    root = Path(work_dir)
    if not root.exists():
        return

    cutoff = time.time() - max_age_sec
    try:
        entries = list(root.iterdir())
    except OSError as exc:
        logger.warn("stale_work_dir_scan_failed", path=work_dir, error=exc)
        return

    for entry in entries:
        # Keep JS runtime and yt-dlp caches intact across warm Fluid Compute invocations.
        if entry.name in PRESERVED_CACHE_DIRS:
            continue
        try:
            if entry.is_dir() and entry.stat().st_mtime < cutoff:
                shutil.rmtree(entry)
                logger.info("stale_work_dir_removed", path=str(entry))
        except OSError as exc:
            logger.warn("stale_work_dir_remove_failed", path=str(entry), error=exc)
