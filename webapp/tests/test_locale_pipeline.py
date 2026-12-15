"""B0 locale pipeline tests: X-Locale header → request.state.locale (default zh-CN).

Key endpoint assertions for B1 error-code conversion are also added here (detail.code structure).
"""

from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient
from starlette.requests import Request
from starlette.responses import PlainTextResponse

from webapp.backend import queue
from webapp.backend.app import (
    DEFAULT_LOCALE,
    app,
    normalize_locale_header,
    store_request_locale,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("en-US", "en-US"),
        ("zh-CN", "zh-CN"),
        (None, DEFAULT_LOCALE),
        ("", DEFAULT_LOCALE),
        ("fr-FR", DEFAULT_LOCALE),  # invalid value falls back, same convention as frontend normalizeLocale
        ("en-us", DEFAULT_LOCALE),  # case-sensitive (consistent with frontend === strict match)
    ],
)
def test_normalize_locale_header(raw, expected):
    assert normalize_locale_header(raw) == expected


def _http_scope(headers: list[tuple[bytes, bytes]]) -> dict:
    return {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": headers,
        "query_string": b"",
    }


async def _run_locale_middleware(headers: list[tuple[bytes, bytes]]) -> str | None:
    """Run the middleware function directly; return the request.state.locale seen by call_next."""
    seen: dict[str, str | None] = {}

    async def call_next(request: Request):
        seen["locale"] = getattr(request.state, "locale", None)
        return PlainTextResponse("ok")

    response = await store_request_locale(Request(_http_scope(headers)), call_next)
    assert response.status_code == 200
    return seen.get("locale")


@pytest.mark.asyncio
async def test_locale_middleware_reads_x_locale_header():
    assert await _run_locale_middleware([(b"x-locale", b"en-US")]) == "en-US"


@pytest.mark.asyncio
async def test_locale_middleware_defaults_to_zh_cn_without_header():
    assert await _run_locale_middleware([]) == DEFAULT_LOCALE


@pytest.mark.asyncio
async def test_locale_middleware_falls_back_on_invalid_header():
    assert await _run_locale_middleware([(b"x-locale", b"fr-FR")]) == DEFAULT_LOCALE


@pytest.mark.asyncio
async def test_requests_with_locale_header_still_serve_normally():
    """End-to-end smoke test: with/without X-Locale, existing routes are unaffected (pure pipeline, zero behavior change)."""
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"X-User-Id": "u_locale", "X-Locale": "en-US"},
    ) as client:
        resp = await client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"ok": True}


@pytest.mark.asyncio
async def test_coded_error_detail_shape_on_unknown_session():
    """B1: detail has a {code, message} structure; message keeps the original zh text as fallback."""
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        headers={"X-User-Id": "u_locale"},
    ) as client:
        resp = await client.get("/api/sessions/999999")
    assert resp.status_code == 404
    detail = resp.json()["detail"]
    assert detail["code"] == "session.not_found"
    assert detail["message"] == "Session not found"


