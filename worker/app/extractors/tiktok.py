import os
import threading
from typing import Any

from app.extractors.base import (
    ExtractionRequest,
    ExtractionResult,
    ProgressCallback,
    WorkerLimits,
    assert_duration_within_limit,
    assert_output_file_size,
    download_with_progress,
    extract_info_safe,
    extract_source_id,
    find_output_file,
    normalize_duration_sec,
    normalize_title,
    resolve_effective_max_bytes,
    resolve_safe_thumbnail_url,
    sanitize_file_stem,
)
from app.security import WorkerError

MP3_BITRATES: dict[str, int] = {
    "128k": 128,
    "192k": 192,
}

# Prefer non-watermarked TikTok streams before falling back to generic MP4.
TIKTOK_VIDEO_SELECTORS: dict[str, str] = {
    "sd": (
        "best[ext=mp4][height<=576][format_id!*=watermark]"
        "/worst[ext=mp4][format_id!*=watermark]"
        "/best[ext=mp4][format_id!*=watermark]"
        "/best[ext=mp4]/best"
    ),
    "hd": (
        "best[ext=mp4][format_id!*=watermark]"
        "/bestvideo[ext=mp4]+bestaudio[ext=m4a]"
        "/best[ext=mp4]/best"
    ),
}


def _estimate_audio_bytes(duration_sec: int | None, kbps: int) -> int:
    if duration_sec is None or duration_sec <= 0:
        return 0
    return round((duration_sec * kbps * 1000) / 8)


def extract_metadata(
    url: str,
    limits: WorkerLimits,
    cookie_file: str | None = None,
) -> dict[str, Any]:
    info = extract_info_safe(url, "tiktok", limits, cookie_file=cookie_file)
    duration_sec = normalize_duration_sec(info.get("duration"))
    assert_duration_within_limit(duration_sec, limits)

    author_raw = info.get("uploader")
    author = author_raw.strip() if isinstance(author_raw, str) and author_raw.strip() else None

    return {
        "platform": "tiktok",
        "sourceId": extract_source_id(info, url),
        "title": normalize_title(info.get("title"), "TikTok Video"),
        "author": author,
        "durationSec": duration_sec,
        "thumbnailUrl": resolve_safe_thumbnail_url(info.get("thumbnail")),
        "formats": {
            "mp3": [
                {
                    "quality": quality,
                    "label": f"MP3 {kbps} kbps",
                    "estSizeBytes": _estimate_audio_bytes(duration_sec, kbps),
                }
                for quality, kbps in MP3_BITRATES.items()
            ],
            "mp4": [
                {
                    "quality": "sd",
                    "label": "MP4 SD (No Watermark)",
                    "estSizeBytes": 0,
                },
                {
                    "quality": "hd",
                    "label": "MP4 HD (No Watermark)",
                    "estSizeBytes": 0,
                },
            ],
        },
    }


def convert(
    request: ExtractionRequest,
    cookie_file: str | None,
    on_progress: ProgressCallback,
    cancel_event: threading.Event,
) -> ExtractionResult:
    if request.output_format not in ("mp3", "mp4"):
        raise WorkerError(
            "BAD_REQUEST",
            400,
            f"Unsupported output format '{request.output_format}' for TikTok.",
        )

    info = extract_info_safe(
        request.url,
        "tiktok",
        request.limits,
        cookie_file=cookie_file,
        cancel_event=cancel_event,
    )
    duration_sec = normalize_duration_sec(info.get("duration"))
    assert_duration_within_limit(duration_sec, request.limits)

    title = normalize_title(info.get("title"), "TikTok Video")
    thumbnail_url = resolve_safe_thumbnail_url(info.get("thumbnail"))
    prefix = "output"
    outtmpl = os.path.join(request.work_dir, f"{prefix}.%(ext)s")

    if request.output_format == "mp3":
        kbps = MP3_BITRATES.get(request.quality)
        if kbps is None:
            raise WorkerError(
                "BAD_REQUEST",
                400,
                f"Unsupported MP3 quality '{request.quality}' for TikTok.",
            )
        expected_ext = "mp3"
        content_type = "audio/mpeg"
        extra_opts: dict[str, Any] = {
            "format": "bestaudio/best",
            "outtmpl": outtmpl,
            "postprocessors": [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": str(kbps),
                }
            ],
        }
    else:
        selector = TIKTOK_VIDEO_SELECTORS.get(request.quality)
        if selector is None:
            raise WorkerError(
                "BAD_REQUEST",
                400,
                f"Unsupported MP4 quality '{request.quality}' for TikTok.",
            )
        expected_ext = "mp4"
        content_type = "video/mp4"
        extra_opts = {
            "format": selector,
            "outtmpl": outtmpl,
            "merge_output_format": "mp4",
        }

    requires_remux = request.output_format == "mp3"
    effective_max = resolve_effective_max_bytes(request.limits, requires_remux=requires_remux)
    download_with_progress(
        url=request.url,
        platform="tiktok",
        extra_opts=extra_opts,
        limits=request.limits,
        cookie_file=cookie_file,
        on_progress=on_progress,
        cancel_event=cancel_event,
        max_bytes=effective_max,
    )

    file_path = find_output_file(request.work_dir, prefix, (expected_ext,))
    file_size = assert_output_file_size(
        file_path,
        request.limits,
        max_bytes=effective_max,
    )
    stem = sanitize_file_stem(title, f"tiktok-{request.job_id}")

    return ExtractionResult(
        file_path=file_path,
        file_name=f"{stem}.{expected_ext}",
        content_type=content_type,
        file_size_bytes=file_size,
        title=title,
        thumbnail_url=thumbnail_url,
        duration_sec=duration_sec,
    )
