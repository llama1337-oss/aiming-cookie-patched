"""Request-scoped user identity (dev X-User-Id vs trusted reverse-proxy headers)."""

from __future__ import annotations

import hmac
import re

from fastapi import HTTPException, Request

from . import config

# Same rules as legacy routes: path-safe user id for workspace paths.
_USER_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

# TRUST_PROXY_USER=1: prefer X-Forwarded-User (nginx/Envoy), then Remote-User (Apache mod_auth).
_PROXY_USER_HEADER_ORDER = ("X-Forwarded-User", "Remote-User")


def _trust_proxy_enabled() -> bool:
    return config.TRUST_PROXY_USER.lower() in ("1", "true", "yes")


def _proxy_user_from_headers(request: Request) -> str | None:
    for name in _PROXY_USER_HEADER_ORDER:
        value = request.headers.get(name)
        if value is not None and value.strip():
            return value.strip()
    return None


def get_request_user_id(request: Request) -> str:
    """Single entry point for API user identity.

    Default (TRUST_PROXY_USER=0): ``X-User-Id`` header, default ``dev``.
    Trust mode (TRUST_PROXY_USER=1): only ``X-Forwarded-User`` then ``Remote-User``;
    client ``X-User-Id`` is ignored. Missing proxy user → 401.
    """
    if _trust_proxy_enabled():
        user_id = _proxy_user_from_headers(request)
        if not user_id:
            # B1 error-code-ification: code is for frontend dictionary mapping, message keeps the original zh text as fallback (same convention as routes._ERROR_TEXT).
            raise HTTPException(
                401,
                {
                    "code": "auth.proxy_user_missing",
                    "message": (
                        "Unauthenticated: preview/production requires a VPN/SSO reverse "
                        "proxy to inject the user header (X-Forwarded-User or Remote-User)"
                    ),
                },
            )
    else:
        user_id = request.headers.get("X-User-Id", "dev")

    if not _USER_ID_RE.match(user_id):
        raise HTTPException(
            400,
            {"code": "auth.user_id_invalid", "message": "User id contains invalid characters (letters, digits, _ and - only)"},
        )

    return user_id


def require_desktop_token(request: Request) -> None:
    """Validate the launch-scoped desktop token without logging or persisting it."""
    expected = config.DESKTOP_LAUNCH_TOKEN
    provided = request.headers.get("X-Aiming-Cookie-Desktop-Token", "")
    if not expected or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            401,
            {"code": "auth.desktop_token_invalid", "message": "The desktop runtime token is invalid or missing"},
        )
