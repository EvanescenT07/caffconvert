import os
from pathlib import Path
import subprocess
import threading
import time
from typing import Any

from app.extractors.base import (
    ENOSPC_ERROR_MESSAGE,
    ExtractionRequest,
    ExtractionResult,
    JobCancelledError,
    ProgressCallback,
    WorkerLimits,
    assert_duration_within_limit,
    assert_output_file_size,
    download_with_progress,
    extract_info_safe,
    extract_source_id,
    find_output_file,
    is_enospc_error,
    normalize_duration_sec,
    normalize_title,
    resolve_effective_max_bytes,
    resolve_ffmpeg_location,
    resolve_safe_thumbnail_url,
    sanitize_file_stem,
)
from app.security import WorkerError

IMAGE_EXTENSIONS = ("jpg", "jpeg", "png", "webp")
IMAGE_CONTENT_TYPES: dict[str, str] = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}
ALLOWED_QUALITIES: dict[str, tuple[str, ...]] = {
    "mp4": ("original", "hd", "sd"),
    "image": ("original", "orig"),
}
FRAME_EXTRACT_TIMEOUT_SEC = 45.0


def _is_image_story(info: dict[str, Any]) -> bool:
    ext = str(info.get("ext") or "").lower()
    if ext in IMAGE_EXTENSIONS:
        return True
    vcodec = info.get("vcodec")
    if isinstance(vcodec, str) and vcodec != "none":
        return False
    for fmt in info.get("formats") or []:
        if isinstance(fmt, dict):
            fmt_vcodec = fmt.get("vcodec")
            if isinstance(fmt_vcodec, str) and fmt_vcodec != "none":
                return False
    return True


def _resolve_image_mime(file_path: str) -> tuple[str, str]:
    ext = Path(file_path).suffix.lstrip(".").lower()
    if ext in IMAGE_CONTENT_TYPES:
        return ext, IMAGE_CONTENT_TYPES[ext]
    return "jpg", "image/jpeg"


def extract_metadata(
    url: str,
    limits: WorkerLimits,
    cookie_file: str | None = None,
) -> dict[str, Any]:
    info = extract_info_safe(url, "instagram_story", limits, cookie_file=cookie_file)
    duration_sec = normalize_duration_sec(info.get("duration"))
    assert_duration_within_limit(duration_sec, limits)

    author_raw = info.get("uploader")
    author = author_raw.strip() if isinstance(author_raw, str) and author_raw.strip() else None

    if _is_image_story(info):
        formats: dict[str, list[dict[str, Any]]] = {
            "mp3": [],
            "mp4": [],
            "image": [
                {
                    "quality": "original",
                    "label": "Image (Original)",
                    "estSizeBytes": 0,
                }
            ],
        }
    else:
        formats = {
            "mp3": [],
            "mp4": [
                {
                    "quality": "original",
                    "label": "MP4 (Original)",
                    "estSizeBytes": 0,
                }
            ],
            "image": [
                {
                    "quality": "original",
                    "label": "Image Frame (JPG)",
                    "estSizeBytes": 0,
                }
            ],
        }

    return {
        "platform": "instagram_story",
        "sourceId": extract_source_id(info, url),
        "title": normalize_title(info.get("title"), "Instagram Story"),
        "author": author,
        "durationSec": duration_sec,
        "thumbnailUrl": resolve_safe_thumbnail_url(info.get("thumbnail")),
        "formats": formats,
    }


def _extract_first_frame(
    video_path: str,
    frame_path: str,
    cancel_event: threading.Event,
) -> None:
    if cancel_event.is_set():
        raise JobCancelledError()

    ffmpeg_exe = resolve_ffmpeg_location()
    deadline = time.monotonic() + FRAME_EXTRACT_TIMEOUT_SEC
    try:
        proc = subprocess.Popen(
            [ffmpeg_exe, "-y", "-i", video_path, "-frames:v", "1", "-q:v", "2", frame_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except OSError as exc:
        if is_enospc_error(exc):
            raise WorkerError("FILE_TOO_LARGE", 422, ENOSPC_ERROR_MESSAGE) from exc
        raise
    while proc.poll() is None:
        if cancel_event.is_set():
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
            raise JobCancelledError()
        if time.monotonic() >= deadline:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
            raise WorkerError(
                "EXTRACTION_FAILED",
                504,
                "Timed out extracting image frame from Instagram Story video.",
            )
        cancel_event.wait(0.1)

    if proc.returncode != 0:
        raise WorkerError(
            "EXTRACTION_FAILED",
            502,
            "Failed to extract image frame from Instagram Story video.",
        )


def convert(
    request: ExtractionRequest,
    cookie_file: str | None,
    on_progress: ProgressCallback,
    cancel_event: threading.Event,
) -> ExtractionResult:
    if request.output_format not in ALLOWED_QUALITIES:
        raise WorkerError(
            "BAD_REQUEST",
            400,
            f"Unsupported output format '{request.output_format}' for Instagram Story.",
        )
    if request.quality not in ALLOWED_QUALITIES[request.output_format]:
        raise WorkerError(
            "BAD_REQUEST",
            400,
            f"Unsupported quality '{request.quality}' for Instagram Story.",
        )

    info = extract_info_safe(
        request.url,
        "instagram_story",
        request.limits,
        cookie_file=cookie_file,
        cancel_event=cancel_event,
    )
    duration_sec = normalize_duration_sec(info.get("duration"))
    assert_duration_within_limit(duration_sec, request.limits)

    title = normalize_title(info.get("title"), "Instagram Story")
    thumbnail_url = resolve_safe_thumbnail_url(info.get("thumbnail"))
    stem = sanitize_file_stem(title, f"ig-story-{request.job_id}")
    prefix = "output"
    outtmpl = os.path.join(request.work_dir, f"{prefix}.%(ext)s")

    effective_max = resolve_effective_max_bytes(request.limits, requires_remux=False)

    if request.output_format == "mp4":
        if _is_image_story(info):
            raise WorkerError(
                "UNSUPPORTED_OR_PRIVATE",
                422,
                "Selected Instagram Story is an image, not a video.",
            )

        download_with_progress(
            url=request.url,
            platform="instagram_story",
            extra_opts={
                "format": "best[ext=mp4]/best",
                "outtmpl": outtmpl,
                "merge_output_format": "mp4",
            },
            limits=request.limits,
            cookie_file=cookie_file,
            on_progress=on_progress,
            cancel_event=cancel_event,
            max_bytes=effective_max,
        )

        file_path = find_output_file(request.work_dir, prefix, ("mp4",))
        file_size = assert_output_file_size(
            file_path,
            request.limits,
            max_bytes=effective_max,
        )
        return ExtractionResult(
            file_path=file_path,
            file_name=f"{stem}.mp4",
            content_type="video/mp4",
            file_size_bytes=file_size,
            title=title,
            thumbnail_url=thumbnail_url,
            duration_sec=duration_sec,
        )

    download_with_progress(
        url=request.url,
        platform="instagram_story",
        extra_opts={
            "format": "best",
            "outtmpl": outtmpl,
        },
        limits=request.limits,
        cookie_file=cookie_file,
        on_progress=on_progress,
        cancel_event=cancel_event,
        max_bytes=effective_max,
    )

    downloaded_path = find_output_file(
        request.work_dir,
        prefix,
        (*IMAGE_EXTENSIONS, "mp4"),
    )
    downloaded_ext = Path(downloaded_path).suffix.lstrip(".").lower()

    if downloaded_ext in IMAGE_EXTENSIONS:
        file_size = assert_output_file_size(
            downloaded_path,
            request.limits,
            max_bytes=effective_max,
        )
        ext, content_type = _resolve_image_mime(downloaded_path)
        return ExtractionResult(
            file_path=downloaded_path,
            file_name=f"{stem}.{ext}",
            content_type=content_type,
            file_size_bytes=file_size,
            title=title,
            thumbnail_url=thumbnail_url,
            duration_sec=duration_sec,
        )

    # Video story requested as image: extract the first frame as JPEG.
    frame_path = os.path.join(request.work_dir, "frame.jpg")
    on_progress(95.0, "converting")
    _extract_first_frame(downloaded_path, frame_path, cancel_event)
    file_size = assert_output_file_size(
        frame_path,
        request.limits,
        max_bytes=effective_max,
    )

    return ExtractionResult(
        file_path=frame_path,
        file_name=f"{stem}.jpg",
        content_type="image/jpeg",
        file_size_bytes=file_size,
        title=title,
        thumbnail_url=thumbnail_url,
        duration_sec=duration_sec,
    )
