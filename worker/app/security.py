from datetime import datetime, timedelta, timezone
import ipaddress
import os
import re
import socket
from typing import Any
from urllib.parse import urlsplit
import uuid

import jwt

WEB_ISSUER = "caffconvert-web"
WORKER_ISSUER = "caffconvert-worker"
INTERNAL_AUDIENCE = "internal"
BEARER_PATTERN = re.compile(r"^Bearer\s+(\S+)$", re.IGNORECASE)
CGNAT_NETWORK = ipaddress.IPv4Network("100.64.0.0/10")

PLATFORM_ALLOWED_HOSTS: dict[str, frozenset[str]] = {
    "youtube": frozenset(
        {
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
            "music.youtube.com",
            "youtu.be",
        }
    ),
    "tiktok": frozenset(
        {
            "tiktok.com",
            "www.tiktok.com",
            "m.tiktok.com",
            "vt.tiktok.com",
            "vm.tiktok.com",
        }
    ),
    "instagram_story": frozenset(
        {
            "instagram.com",
            "www.instagram.com",
            "m.instagram.com",
        }
    ),
}

ALL_ALLOWED_HOSTS: frozenset[str] = frozenset().union(*PLATFORM_ALLOWED_HOSTS.values())


class WorkerError(Exception):
    def __init__(
        self,
        code: str,
        status_code: int,
        message: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.status_code = status_code
        self.message = message
        self.details = details


def _get_jwt_secret() -> str:
    secret = os.getenv("WORKER_JWT_SECRET", "").strip()
    if not secret:
        raise WorkerError(
            "CONFIG_MISSING",
            500,
            "WORKER_JWT_SECRET is not configured.",
        )
    return secret


def verify_incoming_service_jwt(auth_header: str | None) -> dict[str, Any]:
    if not auth_header:
        raise WorkerError("UNAUTHORIZED", 401, "Missing Authorization header.")

    match = BEARER_PATTERN.match(auth_header.strip())
    if not match:
        raise WorkerError(
            "UNAUTHORIZED",
            401,
            "Authorization header must use Bearer scheme.",
        )

    token = match.group(1)
    secret = _get_jwt_secret()

    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            issuer=WEB_ISSUER,
            audience=INTERNAL_AUDIENCE,
            options={"require": ["exp", "iat", "iss", "aud", "jti", "jobId"]},
        )
    except jwt.InvalidTokenError as exc:
        raise WorkerError(
            "UNAUTHORIZED",
            401,
            "Invalid or expired service token.",
            {"reason": type(exc).__name__},
        ) from exc

    job_id = payload.get("jobId")
    jti = payload.get("jti")
    if (
        not isinstance(job_id, str)
        or not job_id
        or not isinstance(jti, str)
        or not jti
    ):
        raise WorkerError(
            "UNAUTHORIZED",
            401,
            "Service token payload is missing required claims.",
        )

    return payload


def sign_outgoing_webhook_jwt(job_id: str) -> str:
    secret = _get_jwt_secret()
    now = datetime.now(timezone.utc)
    claims = {
        "iss": WORKER_ISSUER,
        "aud": INTERNAL_AUDIENCE,
        "jobId": job_id,
        "jti": str(uuid.uuid4()),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=60)).timestamp()),
    }
    return jwt.encode(claims, secret, algorithm="HS256")


def is_blocked_ip(address: str) -> bool:
    cleaned = address.split("%", 1)[0].strip()
    try:
        ip = ipaddress.ip_address(cleaned)
    except ValueError:
        return True

    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return True
        if ip.is_loopback or ip.is_private or ip.is_link_local:
            return True
        if ip.is_multicast or ip.is_reserved or ip.is_unspecified:
            return True
        if ip.is_site_local:
            return True
        return False

    if ip in CGNAT_NETWORK:
        return True
    if ip.is_loopback or ip.is_private or ip.is_link_local:
        return True
    if ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        return True
    return False


def _is_ip_literal(hostname: str) -> bool:
    try:
        ipaddress.ip_address(hostname)
        return True
    except ValueError:
        return False


def validate_safe_media_url(raw_url: str, resolve_dns: bool = True) -> str:
    candidate = raw_url.strip()
    try:
        parsed = urlsplit(candidate)
    except ValueError as exc:
        raise WorkerError("INVALID_URL", 400, "Malformed media URL.") from exc

    if parsed.scheme.lower() != "https":
        raise WorkerError(
            "INVALID_URL",
            400,
            "Only HTTPS media URLs are permitted.",
        )

    if parsed.username is not None or parsed.password is not None:
        raise WorkerError(
            "INVALID_URL",
            400,
            "Credentials in media URLs are not permitted.",
        )

    try:
        port = parsed.port
    except ValueError as exc:
        raise WorkerError("INVALID_URL", 400, "Invalid port in media URL.") from exc

    if port is not None and port != 443:
        raise WorkerError(
            "INVALID_URL",
            400,
            "Non-standard ports are not permitted.",
        )

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise WorkerError("INVALID_URL", 400, "Media URL is missing hostname.")

    if _is_ip_literal(hostname):
        raise WorkerError(
            "SSRF_BLOCKED",
            403,
            "IP literals are not permitted in media URLs.",
        )

    if hostname not in ALL_ALLOWED_HOSTS:
        raise WorkerError(
            "SSRF_BLOCKED",
            403,
            "Media host is not in the allowlist.",
            {"hostname": hostname},
        )

    if resolve_dns:
        try:
            records = socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
        except OSError as exc:
            raise WorkerError(
                "INVALID_URL",
                400,
                "Unable to resolve media host DNS record.",
                {"hostname": hostname, "dnsError": type(exc).__name__},
            ) from exc

        addresses = {record[4][0] for record in records if record[4]}
        if not addresses:
            raise WorkerError(
                "SSRF_BLOCKED",
                403,
                "Media host resolved to no addresses.",
                {"hostname": hostname},
            )

        for address in addresses:
            if is_blocked_ip(address):
                raise WorkerError(
                    "SSRF_BLOCKED",
                    403,
                    "Media host resolved to a blocked IP range.",
                    {"hostname": hostname},
                )

    return candidate


def assert_url_matches_platform(url: str, platform: str) -> None:
    allowed = PLATFORM_ALLOWED_HOSTS.get(platform)
    if allowed is None:
        raise WorkerError("BAD_REQUEST", 400, f"Unsupported platform '{platform}'.")

    hostname = (urlsplit(url).hostname or "").strip().lower()
    if hostname not in allowed:
        raise WorkerError(
            "INVALID_URL",
            400,
            "Media URL host does not match the requested platform.",
            {"hostname": hostname, "platform": platform},
        )
