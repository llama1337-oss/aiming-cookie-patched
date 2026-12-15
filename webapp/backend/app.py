from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import config, queue, storage_path_rewrite
from .auth import require_desktop_token
from .health import router as health_router
from .routes import router


log = logging.getLogger(__name__)

# B0 locale pipeline: per-request X-Locale header (same convention as X-User-Id); the middleware parses it and
# stores it in request.state.locale, for the projection layers (read_models/contracts/queue) to read later as needed.
# Always defaults to zh-CN; invalid values fall back (same rule as frontend lib/i18n normalizeLocale).
SUPPORTED_LOCALES = ("zh-CN", "en-US")
DEFAULT_LOCALE = "zh-CN"


def normalize_locale_header(value: str | None) -> str:
    return value if value in SUPPORTED_LOCALES else DEFAULT_LOCALE


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Run reconciliation at startup (DB schema initialization has been removed)."""
    # One-time rewrite of old-root absolute paths after storage migration (db columns + sessions/*.json fields,
    # each with its own flag). Must finish before serving; fail-soft, results only go to the log.
    rewrite_status = await asyncio.to_thread(
        storage_path_rewrite.run_startup_path_rewrite
    )
    if rewrite_status:
        log.info("storage path rewrite: %s", rewrite_status)
    reconciliation = await queue.reconcile_analysis_deletions()
    error_code = (
        "workspace_cleanup_failed"
        if reconciliation["failed"]
        else "none"
    )
    log.info(
        "analysis deletion reconciliation processed=%s cleaned=%s failed=%s code=%s",
        reconciliation["processed"],
        reconciliation["cleaned"],
        reconciliation["failed"],
        error_code,
    )
    stale_uploads = await queue.reconcile_stale_uploads()
    log.info(
        "stale upload reconciliation processed=%s cleaned=%s failed=%s",
        stale_uploads["processed"],
        stale_uploads["cleaned"],
        stale_uploads["failed"],
    )
    # [ac P0-5 2026-10-11] Total-size cap cleanup for analysis artifacts (default 10GB, adjustable/disableable in settings):
    # reconcile once at startup; fail-soft - cleanup failures only go to the log and never block serving.
    from . import analysis_artifacts_cleaner

    try:
        cleanup_run = await asyncio.to_thread(
            analysis_artifacts_cleaner.enforce_analysis_artifacts_cap,
        )
        if cleanup_run.get("triggered"):
            log.info(
                "analysis artifacts cap enforcement at startup: removed=%d reclaimed=%d",
                len(cleanup_run.get("removed") or []),
                sum(int(item.get("bytes") or 0) for item in cleanup_run.get("removed") or []),
            )
    except Exception:
        log.exception("analysis artifacts cap enforcement failed at startup")
    yield


app = FastAPI(title="Aiming Cookie API", lifespan=lifespan)


@app.middleware("http")
async def store_request_locale(request: Request, call_next):
    """B0 pure pipeline: store only, no consumption (defaults to zh-CN, behavior unchanged)."""
    request.state.locale = normalize_locale_header(request.headers.get("x-locale"))
    return await call_next(request)


@app.middleware("http")
async def require_desktop_api_token(request: Request, call_next):
    """Protect every API route when running under the desktop shell."""
    if request.url.path.startswith("/api/") and config.DESKTOP_LAUNCH_TOKEN:
        try:
            require_desktop_token(request)
        except HTTPException as error:
            return JSONResponse(
                status_code=error.status_code,
                content={"detail": error.detail},
                headers=error.headers,
            )
    return await call_next(request)


# CORS: Next.js dev (3000) → FastAPI (8000) is cross-port, so it must be enabled.
# In production, restrict to specific domains via the CORS_ORIGINS env (comma-separated).
_origins = os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in _origins if o.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router)
app.include_router(router)
