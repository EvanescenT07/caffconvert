from typing import Any

from app.extractors import instagram_story, tiktok, youtube
from app.security import WorkerError

_EXTRACTORS: dict[str, Any] = {
    "youtube": youtube,
    "tiktok": tiktok,
    "instagram_story": instagram_story,
}


def get_extractor(platform: str) -> Any:
    extractor = _EXTRACTORS.get(platform)
    if extractor is None:
        raise WorkerError(
            "BAD_REQUEST",
            400,
            f"No extractor registered for platform '{platform}'.",
        )
    return extractor
