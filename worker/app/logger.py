from datetime import datetime, timezone
import json
import os
import sys
import traceback
from typing import Any

_LOG_LEVEL_ORDER: dict[str, int] = {
    "debug": 10,
    "info": 20,
    "warn": 30,
    "error": 40,
}


def _resolve_min_level() -> int:
    raw = os.getenv("LOG_LEVEL", "info").strip().lower()
    return _LOG_LEVEL_ORDER.get(raw, _LOG_LEVEL_ORDER["info"])


def _serialize_error(error: BaseException) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "name": type(error).__name__,
        "message": str(error),
        "stack": "".join(traceback.format_exception(type(error), error, error.__traceback__)),
    }
    code = getattr(error, "code", None)
    if isinstance(code, str):
        payload["code"] = code
    status_code = getattr(error, "status_code", None)
    if isinstance(status_code, int):
        payload["statusCode"] = status_code
    return payload


def _normalize_fields(fields: dict[str, Any]) -> dict[str, Any]:
    normalized: dict[str, Any] = {}
    for key, value in fields.items():
        if value is None:
            continue
        if isinstance(value, BaseException):
            normalized[key] = _serialize_error(value)
        else:
            normalized[key] = value
    return normalized


def _write_log(level: str, event: str, **fields: Any) -> None:
    if _LOG_LEVEL_ORDER[level] < _resolve_min_level():
        return

    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "level": level,
        "service": "caffconvert-worker",
        "event": event,
        **_normalize_fields(fields),
    }
    line = json.dumps(entry, ensure_ascii=True, default=str) + "\n"
    stream = sys.stderr if level == "error" else sys.stdout
    stream.write(line)
    stream.flush()


class StructuredLogger:
    def debug(self, event: str, **fields: Any) -> None:
        _write_log("debug", event, **fields)

    def info(self, event: str, **fields: Any) -> None:
        _write_log("info", event, **fields)

    def warn(self, event: str, **fields: Any) -> None:
        _write_log("warn", event, **fields)

    def error(self, event: str, **fields: Any) -> None:
        _write_log("error", event, **fields)


logger = StructuredLogger()
