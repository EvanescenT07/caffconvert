import base64
import binascii
from collections.abc import Callable
from dataclasses import dataclass
import errno
import importlib.util
import os
from pathlib import Path
import re
import shutil
import sys
import threading
from typing import Any
from urllib.parse import urlsplit

import imageio_ffmpeg
import yt_dlp
from yt_dlp.utils import DownloadError, ExtractorError

from app.logger import logger
from app.security import WorkerError

DEFAULT_MAX_FILE_BYTES = 367_001_600
DEFAULT_MAX_MUXED_FILE_BYTES = 246_415_360
DEFAULT_MAX_DURATION_SEC = 0
DEFAULT_WORK_DIR = "/tmp/caffconvert"
INVALID_FILENAME_CHARS = re.compile(r"[^a-zA-Z0-9._-]+")
ENOSPC_ERROR_MESSAGE = (
    "Temporary server disk limit (500 MB) reached while processing this file. "
    "Try a lower quality."
)

_js_runtime_lock = threading.Lock()
_js_runtime_resolved = False
_cached_js_runtime: tuple[str, str] | None = None


class JobCancelledError(Exception):
    pass


@dataclass(frozen=True)
class WorkerLimits:
    max_file_bytes: int
    max_muxed_file_bytes: int
    max_duration_sec: int
    work_dir: str


@dataclass(frozen=True)
class ExtractionRequest:
    job_id: str
    url: str
    platform: str
    output_format: str
    quality: str
    work_dir: str
    limits: WorkerLimits


@dataclass(frozen=True)
class ExtractionResult:
    file_path: str
    file_name: str
    content_type: str
    file_size_bytes: int
    title: str
    thumbnail_url: str | None
    duration_sec: int | None


ProgressCallback = Callable[[float, str], None]


def _parse_int_env(name: str, fallback: int, allow_zero: bool = False) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return fallback
    try:
        value = int(raw)
    except ValueError:
        return fallback
    if allow_zero:
        return value if value >= 0 else fallback
    return value if value > 0 else fallback


def read_worker_limits() -> WorkerLimits:
    work_dir = os.path.abspath(os.getenv("WORK_DIR", DEFAULT_WORK_DIR).strip() or DEFAULT_WORK_DIR)
    max_file_bytes = _parse_int_env("MAX_FILE_BYTES", DEFAULT_MAX_FILE_BYTES)
    raw_muxed = _parse_int_env("MAX_MUXED_FILE_BYTES", DEFAULT_MAX_MUXED_FILE_BYTES)
    return WorkerLimits(
        max_file_bytes=max_file_bytes,
        max_muxed_file_bytes=min(raw_muxed, max_file_bytes),
        max_duration_sec=_parse_int_env("MAX_DURATION_SEC", DEFAULT_MAX_DURATION_SEC, allow_zero=True),
        work_dir=work_dir,
    )


def resolve_effective_max_bytes(limits: WorkerLimits, requires_remux: bool) -> int:
    return limits.max_muxed_file_bytes if requires_remux else limits.max_file_bytes


def is_enospc_error(exc: BaseException) -> bool:
    if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
        return True
    message = str(exc).lower()
    return "no space left on device" in message or "enospc" in message


def truncate_text(value: str, max_len: int) -> str:
    if len(value) <= max_len:
        return value
    return value[:max_len].rstrip()


def normalize_title(raw: Any, fallback: str, max_len: int = 500) -> str:
    if not isinstance(raw, str):
        return fallback
    cleaned = raw.strip()
    if not cleaned:
        return fallback
    return truncate_text(cleaned, max_len) or fallback


def normalize_duration_sec(raw: Any) -> int | None:
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return None
    if raw < 0:
        return None
    return int(round(raw))


def resolve_safe_thumbnail_url(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    candidate = raw.strip()
    if not candidate:
        return None
    try:
        parsed = urlsplit(candidate)
    except ValueError:
        return None
    return candidate if parsed.scheme.lower() == "https" and parsed.hostname else None


def extract_source_id(info: dict[str, Any], fallback_url: str) -> str | None:
    raw_id = info.get("id")
    if isinstance(raw_id, str) and raw_id.strip():
        return raw_id.strip()[:128]
    encoded = base64.urlsafe_b64encode(fallback_url.encode("utf-8")).decode("ascii").rstrip("=")
    return encoded[:24] if encoded else None


def sanitize_file_stem(title: str, fallback: str) -> str:
    collapsed = re.sub(r"\s+", "-", title.strip())
    cleaned = INVALID_FILENAME_CHARS.sub("", collapsed).strip("-._")
    cleaned = re.sub(r"-+", "-", cleaned)
    return cleaned[:80] if cleaned else fallback


def resolve_ffmpeg_location() -> str:
    try:
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (RuntimeError, OSError) as exc:
        logger.error("ffmpeg_unavailable", error=exc)
        raise WorkerError(
            "CONFIG_MISSING",
            500,
            "FFmpeg binary is unavailable in the worker environment.",
        ) from exc


def _ensure_executable(candidate: Path, work_dir: str) -> str:
    if os.access(candidate, os.X_OK):
        return str(candidate)

    # Copy atomically into a writable directory when the deployment strips the exec bit.
    dest_dir = Path(work_dir) / "_js_bin"
    tmp_path = dest_dir / f"{candidate.name}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest_path = dest_dir / candidate.name
        if not dest_path.exists() or dest_path.stat().st_size != candidate.stat().st_size:
            shutil.copy2(candidate, tmp_path)
            os.chmod(tmp_path, 0o755)
            os.replace(tmp_path, dest_path)
        elif not os.access(dest_path, os.X_OK):
            os.chmod(dest_path, 0o755)
        return str(dest_path)
    except OSError as exc:
        logger.warn("ytdlp_js_runtime_chmod_failed", path=str(candidate), error=exc)
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        return str(candidate)


def _candidate_node_paths(root: Path) -> tuple[Path, ...]:
    return (
        root / "bin" / "node",
        root / "bin" / "node.exe",
        root / "node.exe",
    )


def _find_nodejs_wheel_bin() -> Path | None:
    try:
        import nodejs_wheel

        package_file = getattr(nodejs_wheel, "__file__", None)
        if isinstance(package_file, (str, os.PathLike)):
            for candidate in _candidate_node_paths(Path(package_file).parent):
                if candidate.is_file():
                    return candidate

        root_dir = getattr(nodejs_wheel, "ROOT_DIR", None)
        if isinstance(root_dir, (str, os.PathLike)):
            for candidate in _candidate_node_paths(Path(root_dir)):
                if candidate.is_file():
                    return candidate

        executable_attr = getattr(nodejs_wheel, "executable", None)
        if isinstance(executable_attr, (str, os.PathLike)):
            exe_path = Path(executable_attr)
            if exe_path.is_file():
                return exe_path
            for candidate in _candidate_node_paths(exe_path.parent):
                if candidate.is_file():
                    return candidate
        else:
            nested_root = getattr(executable_attr, "ROOT_DIR", None)
            if isinstance(nested_root, (str, os.PathLike)):
                for candidate in _candidate_node_paths(Path(nested_root)):
                    if candidate.is_file():
                        return candidate
    except (ImportError, AttributeError, OSError):
        pass

    try:
        spec = importlib.util.find_spec("nodejs_wheel")
        if spec and spec.submodule_search_locations:
            for location in spec.submodule_search_locations:
                for candidate in _candidate_node_paths(Path(location)):
                    if candidate.is_file():
                        return candidate
    except (ImportError, ValueError, OSError):
        pass

    for entry in sys.path:
        if not entry:
            continue
        for candidate in _candidate_node_paths(Path(entry) / "nodejs_wheel"):
            if candidate.is_file():
                return candidate
    return None


def _init_deno_cache_dir(work_dir: str) -> None:
    deno_cache_dir = Path(work_dir) / "_deno_cache"
    try:
        deno_cache_dir.mkdir(parents=True, exist_ok=True)
        os.environ["DENO_DIR"] = str(deno_cache_dir)
    except OSError as exc:
        logger.warn("ytdlp_deno_cache_init_failed", path=str(deno_cache_dir), error=exc)


def resolve_js_runtime(work_dir: str) -> tuple[str, str] | None:
    global _js_runtime_resolved, _cached_js_runtime

    if _js_runtime_resolved:
        return _cached_js_runtime

    with _js_runtime_lock:
        if _js_runtime_resolved:
            return _cached_js_runtime

        resolved: tuple[str, str] | None = None

        wheel_node = _find_nodejs_wheel_bin()
        if wheel_node is not None:
            resolved = ("node", _ensure_executable(wheel_node, work_dir))

        if resolved is None:
            system_node = shutil.which("node")
            if system_node:
                resolved = ("node", system_node)

        if resolved is None:
            deno_bin: str | None = None
            try:
                import deno

                deno_bin = deno.find_deno_bin()
            except (ImportError, FileNotFoundError, RuntimeError, OSError):
                deno_bin = None
            if not deno_bin:
                deno_bin = shutil.which("deno")
            if deno_bin:
                _init_deno_cache_dir(work_dir)
                resolved = ("deno", deno_bin)

        _cached_js_runtime = resolved
        _js_runtime_resolved = True
        if resolved is not None:
            logger.info(
                "ytdlp_js_runtime_resolved",
                runtime=resolved[0],
                found=True,
                path=resolved[1],
            )
        else:
            logger.warn("ytdlp_js_runtime_missing", runtime="node|deno")
        return resolved


def write_cookies_file(job_dir: str) -> str | None:
    raw = os.getenv("YTDLP_COOKIES_B64", "")
    cleaned = raw.strip()
    if not cleaned:
        return None

    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("\"", "'"):
        cleaned = cleaned[1:-1]
    compact = re.sub(r"\s+", "", cleaned)
    if not compact:
        return None

    try:
        decoded = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as exc:
        logger.warn("ytdlp_cookies_invalid_base64", rawLen=len(raw), error=exc)
        return None

    cookie_text = decoded.decode("utf-8", errors="replace")
    cookie_count = 0
    for line in cookie_text.splitlines():
        stripped = line.strip()
        if not stripped or (
            stripped.startswith("#") and not stripped.startswith("#HttpOnly_")
        ):
            continue
        if len(stripped.split("\t")) >= 7:
            cookie_count += 1

    if cookie_count == 0:
        logger.warn("ytdlp_cookies_empty_payload", bytes=len(decoded))
        return None

    Path(job_dir).mkdir(parents=True, exist_ok=True)
    cookie_path = Path(job_dir) / "cookies.txt"
    cookie_path.write_bytes(decoded)
    logger.info("ytdlp_cookies_loaded", bytes=len(decoded), cookieCount=cookie_count)
    return str(cookie_path)


def assert_duration_within_limit(duration_sec: int | None, limits: WorkerLimits) -> None:
    # A value of 0 disables duration checks and relies solely on function timeout and file size limits.
    if limits.max_duration_sec > 0 and duration_sec is not None and duration_sec > limits.max_duration_sec:
        raise WorkerError(
            "DURATION_EXCEEDED",
            422,
            f"Media duration exceeds the {limits.max_duration_sec}s limit.",
            {"durationSec": duration_sec, "maxDurationSec": limits.max_duration_sec},
        )


def assert_output_file_size(
    file_path: str,
    limits: WorkerLimits,
    max_bytes: int | None = None,
) -> int:
    effective_limit = limits.max_file_bytes if max_bytes is None else max_bytes
    size = os.path.getsize(file_path)
    if size <= 0:
        raise WorkerError("EXTRACTION_FAILED", 502, "Converted output file is empty.")
    if size > effective_limit:
        raise WorkerError(
            "FILE_TOO_LARGE",
            422,
            f"Converted file exceeds the {effective_limit} byte limit.",
            {"fileSizeBytes": size, "maxFileBytes": effective_limit},
        )
    return size


def map_ytdlp_error(
    error: BaseException,
    platform: str,
    warnings: list[str] | None = None,
) -> WorkerError:
    if is_enospc_error(error):
        return WorkerError("FILE_TOO_LARGE", 422, ENOSPC_ERROR_MESSAGE)

    log_fields: dict[str, Any] = {
        "platform": platform,
        "detail": str(error)[:500],
    }
    if warnings:
        log_fields["warnings"] = warnings
    logger.warn("ytdlp_extraction_error", **log_fields)
    message = str(error).lower()

    if "file is larger than max-filesize" in message or "max-filesize" in message:
        return WorkerError(
            "FILE_TOO_LARGE",
            422,
            "Media file exceeds the maximum allowed size limit.",
        )

    private_markers = (
        "private",
        "login required",
        "sign in to confirm",
        "cookies",
        "story is no longer available",
        "not available",
        "expired",
        "age-restricted",
        "geo-restricted",
        "requested format is not available",
        "video unavailable",
    )
    if any(marker in message for marker in private_markers):
        detail = (
            "Instagram Story is private, expired, or requires authentication."
            if platform == "instagram_story"
            else "Media is private, unavailable, or unsupported."
        )
        return WorkerError("UNSUPPORTED_OR_PRIVATE", 422, detail)

    if "unsupported url" in message:
        return WorkerError("INVALID_URL", 400, "Unsupported media URL.")

    return WorkerError("EXTRACTION_FAILED", 502, "Failed to process media with yt-dlp.")


def _resolve_ytdlp_cachedir(work_dir: str) -> str | bool:
    cache_dir = Path(work_dir) / "_ytdlp_cache"
    try:
        cache_dir.mkdir(parents=True, exist_ok=True)
        return str(cache_dir)
    except OSError as exc:
        logger.warn("ytdlp_cache_init_failed", path=str(cache_dir), error=exc)
        return False


def _build_base_opts(
    *,
    limits: WorkerLimits,
    max_bytes: int | None = None,
    enforce_max_filesize: bool = True,
    cookie_file: str | None = None,
    ffmpeg_location: str | None = None,
) -> dict[str, Any]:
    effective_limit = limits.max_file_bytes if max_bytes is None else max_bytes
    opts: dict[str, Any] = {
        "noplaylist": True,
        "quiet": True,
        "no_warnings": False,
        "socket_timeout": 20,
        "keepvideo": False,
        "cachedir": _resolve_ytdlp_cachedir(limits.work_dir),
        "remote_components": {"ejs:github"},
    }
    if enforce_max_filesize:
        opts["max_filesize"] = effective_limit
    if cookie_file:
        opts["cookiefile"] = cookie_file
    if ffmpeg_location:
        opts["ffmpeg_location"] = ffmpeg_location

    runtime = resolve_js_runtime(limits.work_dir)
    if runtime is not None:
        opts["js_runtimes"] = {runtime[0]: {"path": runtime[1]}}

    proxy = os.getenv("YTDLP_PROXY", "").strip()
    if proxy:
        opts["proxy"] = proxy

    raw_clients = os.getenv("YTDLP_PLAYER_CLIENTS", "")
    clients = [client.strip() for client in raw_clients.split(",") if client.strip()]
    if clients:
        opts["extractor_args"] = {"youtube": {"player_client": clients}}

    return opts


class _YtDlpCaptureLogger:
    """Capture max-filesize skip notices and recent warnings without writing raw logs to stdout."""

    MAX_WARNINGS = 8
    MAX_MESSAGE_LEN = 240

    def __init__(self) -> None:
        self.hit_max_filesize = False
        self.warnings: list[str] = []

    def _record_warning(self, msg: str) -> None:
        cleaned = msg.strip()
        if not cleaned:
            return
        if "larger than max-filesize" in cleaned.lower():
            self.hit_max_filesize = True
        truncated = cleaned[: self.MAX_MESSAGE_LEN]
        self.warnings.append(truncated)
        if len(self.warnings) > self.MAX_WARNINGS:
            del self.warnings[:-self.MAX_WARNINGS]

    def debug(self, msg: str) -> None:
        if "larger than max-filesize" in msg.lower():
            self.hit_max_filesize = True

    def warning(self, msg: str) -> None:
        self._record_warning(msg)

    def error(self, msg: str) -> None:
        self._record_warning(msg)


def extract_info_safe(
    url: str,
    platform: str,
    limits: WorkerLimits,
    cookie_file: str | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    if cancel_event is not None and cancel_event.is_set():
        raise JobCancelledError()

    capture_logger = _YtDlpCaptureLogger()
    # Do not apply max_filesize during metadata lookup so users can still pick MP3 or smaller video formats.
    opts = _build_base_opts(
        limits=limits,
        enforce_max_filesize=False,
        cookie_file=cookie_file,
    )
    opts["skip_download"] = True
    opts["logger"] = capture_logger

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except (DownloadError, ExtractorError) as exc:
        raise map_ytdlp_error(exc, platform, warnings=capture_logger.warnings) from exc

    if cancel_event is not None and cancel_event.is_set():
        raise JobCancelledError()

    if not isinstance(info, dict):
        raise WorkerError(
            "EXTRACTION_FAILED",
            502,
            f"Extractor returned empty metadata for {platform}.",
        )
    return info


def _raise_file_too_large(max_file_bytes: int) -> None:
    raise WorkerError(
        "FILE_TOO_LARGE",
        422,
        f"Media file exceeds the {max_file_bytes} byte limit.",
        {"maxFileBytes": max_file_bytes},
    )


def download_with_progress(
    *,
    url: str,
    platform: str,
    extra_opts: dict[str, Any],
    limits: WorkerLimits,
    cookie_file: str | None,
    on_progress: ProgressCallback,
    cancel_event: threading.Event,
    max_bytes: int | None = None,
) -> None:
    if cancel_event.is_set():
        raise JobCancelledError()

    effective_limit = limits.max_file_bytes if max_bytes is None else max_bytes
    capture_logger = _YtDlpCaptureLogger()
    # Track per-stream bytes so combined DASH video + audio aborts before muxing.
    seen_downloaded: dict[str, int] = {}
    seen_total: dict[str, int] = {}

    def progress_hook(data: dict[str, Any]) -> None:
        if cancel_event.is_set():
            raise JobCancelledError()

        status = data.get("status")
        if status == "downloading":
            stream_key = str(data.get("filename") or "__stream__")
            downloaded = data.get("downloaded_bytes")
            exact_total = data.get("total_bytes")
            estimated_total = data.get("total_bytes_estimate")
            total = exact_total if exact_total is not None else estimated_total

            if (
                not isinstance(downloaded, bool)
                and isinstance(downloaded, (int, float))
                and downloaded > 0
            ):
                downloaded_int = int(downloaded)
                if downloaded_int > seen_downloaded.get(stream_key, 0):
                    seen_downloaded[stream_key] = downloaded_int

            if (
                not isinstance(total, bool)
                and isinstance(total, (int, float))
                and total > 0
            ):
                # Prefer latest reported total/estimate so an initial overestimate shrinking does not false-positive.
                seen_total[stream_key] = int(total)

            all_streams = seen_downloaded.keys() | seen_total.keys()
            combined_bytes = sum(
                max(seen_downloaded.get(key, 0), seen_total.get(key, 0))
                for key in all_streams
            )
            if combined_bytes > effective_limit:
                _raise_file_too_large(effective_limit)

            if (
                not isinstance(total, bool)
                and isinstance(total, (int, float))
                and total > 0
                and not isinstance(downloaded, bool)
                and isinstance(downloaded, (int, float))
            ):
                pct = max(0.0, min(100.0, (float(downloaded) / float(total)) * 100.0))
                on_progress(pct, "downloading")
        elif status == "finished":
            on_progress(100.0, "converting")

    def postprocessor_hook(data: dict[str, Any]) -> None:
        if cancel_event.is_set():
            raise JobCancelledError()
        if data.get("status") == "started":
            postprocessor = str(data.get("postprocessor") or "").lower()
            stage = "merging" if "merger" in postprocessor else "converting"
            on_progress(100.0, stage)

    opts = _build_base_opts(
        limits=limits,
        max_bytes=effective_limit,
        cookie_file=cookie_file,
        ffmpeg_location=resolve_ffmpeg_location(),
    )
    opts.update(extra_opts)
    opts["logger"] = capture_logger
    opts["progress_hooks"] = [progress_hook]
    opts["postprocessor_hooks"] = [postprocessor_hook]

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([url])
    except (JobCancelledError, WorkerError):
        raise
    except OSError as exc:
        if is_enospc_error(exc):
            raise WorkerError("FILE_TOO_LARGE", 422, ENOSPC_ERROR_MESSAGE) from exc
        raise
    except (DownloadError, ExtractorError) as exc:
        if cancel_event.is_set():
            raise JobCancelledError() from exc
        raise map_ytdlp_error(exc, platform, warnings=capture_logger.warnings) from exc

    if capture_logger.hit_max_filesize:
        _raise_file_too_large(effective_limit)


def find_output_file(
    work_dir: str,
    prefix: str,
    preferred_exts: tuple[str, ...],
) -> str:
    ignored_suffixes = (".part", ".ytdl", ".temp", ".tmp")
    root = Path(work_dir)
    candidates = [
        entry
        for entry in root.iterdir()
        if entry.is_file()
        and entry.name.startswith(f"{prefix}.")
        and not entry.name.lower().endswith(ignored_suffixes)
    ]

    if not candidates:
        raise WorkerError(
            "EXTRACTION_FAILED",
            502,
            "Expected converted output file was not produced.",
        )

    for ext in preferred_exts:
        target_suffix = f".{ext.lower()}"
        for candidate in candidates:
            if candidate.name.lower().endswith(target_suffix):
                return str(candidate)

    return str(candidates[0])
