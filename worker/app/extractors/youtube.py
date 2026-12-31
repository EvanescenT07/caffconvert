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
    "320k": 320,
}

MP4_HEIGHTS: dict[str, int] = {
    "360p": 360,
    "720p": 720,
    "1080p": 1080,
}


def _estimate_audio_bytes(duration_sec: int | None, kbps: int) -> int:
    if duration_sec is None or duration_sec <= 0:
        return 0
    return round((duration_sec * kbps * 1000) / 8)


def _detect_max_height(info: dict[str, Any]) -> int | None:
    max_height = 0
    for fmt in info.get("formats") or []:
        if not isinstance(fmt, dict):
            continue
        height = fmt.get("height")
        vcodec = fmt.get("vcodec")
        if isinstance(height, int) and vcodec and vcodec != "none" and height > max_height:
            max_height = height
    return max_height if max_height > 0 else None


def _estimate_video_bytes(info: dict[str, Any], target_height: int, duration_sec: int | None) -> int:
    best_video = 0
    best_audio = 0
    for fmt in info.get("formats") or []:
        if not isinstance(fmt, dict):
            continue
        size = fmt.get("filesize") or fmt.get("filesize_approx") or 0
        if not isinstance(size, (int, float)) or size <= 0:
            continue
        height = fmt.get("height")
        vcodec = fmt.get("vcodec")
        acodec = fmt.get("acodec")
        if vcodec and vcodec != "none" and isinstance(height, int) and height <= target_height:
            best_video = max(best_video, int(size))
        elif acodec and acodec != "none" and (not vcodec or vcodec == "none"):
            best_audio = max(best_audio, int(size))
    if best_video > 0:
        return best_video + best_audio
    if duration_sec is not None and duration_sec > 0:
        approx_kbps = {360: 700, 720: 1800, 1080: 3600}.get(target_height, 1200)
        return round((duration_sec * approx_kbps * 1000) / 8)
    return 0


def extract_metadata(
    url: str,
    limits: WorkerLimits,
    cookie_file: str | None = None,
) -> dict[str, Any]:
    info = extract_info_safe(url, "youtube", limits, cookie_file=cookie_file)
    duration_sec = normalize_duration_sec(info.get("duration"))
    assert_duration_within_limit(duration_sec, limits)

    max_height = _detect_max_height(info)
    mp3_options = [
        {
            "quality": quality,
            "label": f"MP3 {kbps} kbps",
            "estSizeBytes": _estimate_audio_bytes(duration_sec, kbps),
        }
        for quality, kbps in MP3_BITRATES.items()
    ]
    mp4_options = [
        {
            "quality": quality,
            "label": f"MP4 {quality}",
            "estSizeBytes": _estimate_video_bytes(info, height, duration_sec),
        }
        for quality, height in MP4_HEIGHTS.items()
        if max_height is None or max_height >= height or height == 360
    ]

    author_raw = info.get("channel") or info.get("uploader")
    author = author_raw.strip() if isinstance(author_raw, str) and author_raw.strip() else None

    return {
        "platform": "youtube",
        "sourceId": extract_source_id(info, url),
        "title": normalize_title(info.get("title"), "YouTube Media"),
        "author": author,
        "durationSec": duration_sec,
        "thumbnailUrl": resolve_safe_thumbnail_url(info.get("thumbnail")),
        "formats": {
            "mp3": mp3_options,
            "mp4": mp4_options,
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
            f"Unsupported output format '{request.output_format}' for YouTube.",
        )

    info = extract_info_safe(
        request.url,
        "youtube",
        request.limits,
        cookie_file=cookie_file,
        cancel_event=cancel_event,
    )
    duration_sec = normalize_duration_sec(info.get("duration"))
    assert_duration_within_limit(duration_sec, request.limits)

    title = normalize_title(info.get("title"), "YouTube Media")
    thumbnail_url = resolve_safe_thumbnail_url(info.get("thumbnail"))
    prefix = "output"
    outtmpl = os.path.join(request.work_dir, f"{prefix}.%(ext)s")

    if request.output_format == "mp3":
        kbps = MP3_BITRATES.get(request.quality)
        if kbps is None:
            raise WorkerError(
                "BAD_REQUEST",
                400,
                f"Unsupported MP3 quality '{request.quality}' for YouTube.",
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
        max_height = MP4_HEIGHTS.get(request.quality)
        if max_height is None:
            raise WorkerError(
                "BAD_REQUEST",
                400,
                f"Unsupported MP4 quality '{request.quality}' for YouTube.",
            )
        expected_ext = "mp4"
        content_type = "video/mp4"
        selector = (
            f"bestvideo[height<={max_height}][ext=mp4]+bestaudio[ext=m4a]"
            f"/bestvideo[height<={max_height}]+bestaudio"
            f"/best[height<={max_height}][ext=mp4]"
            f"/best[height<={max_height}]"
        )
        extra_opts = {
            "format": selector,
            "outtmpl": outtmpl,
            "merge_output_format": "mp4",
        }

    effective_max = resolve_effective_max_bytes(request.limits, requires_remux=True)
    download_with_progress(
        url=request.url,
        platform="youtube",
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
    stem = sanitize_file_stem(title, f"youtube-{request.job_id}")

    return ExtractionResult(
        file_path=file_path,
        file_name=f"{stem}.{expected_ext}",
        content_type=content_type,
        file_size_bytes=file_size,
        title=title,
        thumbnail_url=thumbnail_url,
        duration_sec=duration_sec,
    )
