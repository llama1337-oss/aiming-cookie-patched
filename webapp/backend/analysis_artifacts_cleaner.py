"""Automatic cleanup of analysis artifacts by total-size cap ([ac P0-5 2026-10-11] Diandian's call, Steam approach).

Layers 2 + 3 of the three-layer cleanup mechanism:

- Layer 2 (total-size cap): total usage of the analysis artifact directories (``{DATA_ROOT}/sessions/<id>/`` workspaces)
  has a default cap of **10GB**; when exceeded, delete starting from the oldest analysis artifacts until usage drops back under the cap or no
  deletable artifacts remain. Users can adjust the cap or disable it entirely in settings. Triggers: one reconciliation at app startup +
  immediate reconciliation on settings save (not hooked into the analysis-completion path - lesson learned from background tasks racing
  the test/shutdown lifecycle; keep triggers predictable).
- Layer 3 (explicit audit trail): auto-cleanup is never silent - visible and disableable in settings; each trigger logs 'what was
  deleted and how much each freed' and writes a ``diagnostics/analysis-cleanup.json`` snapshot to disk for
  display on the settings page.

Red line (PRD :285 / ARCHITECTURE :242 contract): cap cleanup **only deletes Analysis-owned
workspace**, and never touches user evidence such as Run recording MP4s or Raw traces - those can only be
removed by explicit user action (remove per entry / delete training record). In-progress (uploading/queued/
running) analysis workspaces are never cleaned.
"""

from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from pathlib import Path

from . import config, file_store
from .workspace import remove_session_workspace, workspace_size_bytes

log = logging.getLogger(__name__)

_SETTINGS_PATH = "config/analysis-cleanup.json"
_LAST_RUN_PATH = "diagnostics/analysis-cleanup.json"

SETTINGS_SCHEMA_VERSION = "analysis_cleanup_settings.v1"
LAST_RUN_SCHEMA_VERSION = "analysis_cleanup_run.v1"

# Default 10GB (Diandian's call); adjustable range 1GB–1TB - the lower bound prevents users mistakenly setting 0 and effectively deleting everything,
# the upper bound prevents absurd int-overflow-style values.
DEFAULT_LIMIT_BYTES = 10 * 1024**3
MIN_LIMIT_BYTES = 1 * 1024**3
MAX_LIMIT_BYTES = 1 * 1024**3 * 1024

# Only clean known terminal states; unknown states are conservatively skipped (better to leave for next time than wrongly delete an unknown lifecycle).
_TERMINAL_STATUSES = frozenset({"done", "failed"})
_ACTIVE_STATUSES = frozenset({"uploading", "queued", "running"})


def get_cleanup_settings() -> dict[str, object]:
    """Read cleanup settings; fall back to defaults (enabled=True, 10GB) if missing/corrupt - default-on is
    the signed-off semantics (unbounded growth is an audit wound); corrupt config must not disable the cap."""
    try:
        data = file_store.read_json(_SETTINGS_PATH)
    except (OSError, ValueError):
        data = None
    if not isinstance(data, dict):
        return {"enabled": True, "limit_bytes": DEFAULT_LIMIT_BYTES}
    enabled = data.get("enabled")
    limit = data.get("limit_bytes")
    return {
        "enabled": True if not isinstance(enabled, bool) else enabled,
        "limit_bytes": (
            limit
            if isinstance(limit, int) and not isinstance(limit, bool)
            and MIN_LIMIT_BYTES <= limit <= MAX_LIMIT_BYTES
            else DEFAULT_LIMIT_BYTES
        ),
    }


def save_cleanup_settings(*, enabled: bool, limit_bytes: int) -> dict[str, object]:
    """Validate and persist cleanup settings; return the normalized settings (for response projection)."""
    if not isinstance(enabled, bool):
        raise ValueError("enabled must be a boolean")
    if (
        not isinstance(limit_bytes, int)
        or isinstance(limit_bytes, bool)
        or not MIN_LIMIT_BYTES <= limit_bytes <= MAX_LIMIT_BYTES
    ):
        raise ValueError(
            f"limit_bytes must be an int between {MIN_LIMIT_BYTES} and {MAX_LIMIT_BYTES}"
        )
    file_store.write_json(_SETTINGS_PATH, {
        "schema_version": SETTINGS_SCHEMA_VERSION,
        "enabled": enabled,
        "limit_bytes": limit_bytes,
    })
    return {"enabled": enabled, "limit_bytes": limit_bytes}


def _session_record(session_id: int) -> dict | None:
    try:
        record = file_store.read_json(f"sessions/{session_id}.json")
    except (OSError, ValueError):
        return None
    return record if isinstance(record, dict) else None


def _workspace_candidates() -> list[dict[str, object]]:
    """Scan the sessions root and yield cleanable candidates (terminal-state workspaces + orphaned workspaces).

    Active workspaces are not candidates; unknown states are likewise conservatively skipped. Orphaned workspaces (whose records no longer exist)
    are leftovers from cascade/reconciliation failures with no user-visible entry point, and take part in oldest-first cleanup as ownerless artifacts.
    """
    candidates: list[dict[str, object]] = []
    sessions_root = Path(config.DATA_ROOT) / "sessions"
    try:
        entries = list(sessions_root.iterdir())
    except OSError:
        return candidates
    for directory in entries:
        if not directory.is_dir():
            continue
        try:
            session_id = int(directory.name)
        except ValueError:
            continue
        record = _session_record(session_id)
        if record is None:
            try:
                timestamp = directory.stat().st_mtime
            except OSError:
                continue
            candidates.append({
                "session_id": session_id,
                "orphan": True,
                "status": None,
                "created_at": timestamp,
            })
            continue
        status = record.get("status")
        if status not in _TERMINAL_STATUSES:
            # Skip all active and unknown statuses (including unknown values outside the active set).
            continue
        created_at = record.get("created_at")
        candidates.append({
            "session_id": session_id,
            "orphan": False,
            "status": status,
            "created_at": _parse_created_at(created_at),
        })
    return candidates


def _parse_created_at(raw: object) -> float:
    """session created_at (ISO string) → epoch seconds; on parse failure fall back to 0 (treated as oldest)."""
    if not isinstance(raw, str) or not raw:
        return 0.0
    try:
        text = raw.strip().rstrip("Z").replace("T", " ")
        parsed = datetime.strptime(text, "%Y-%m-%d %H:%M:%S")
        return parsed.replace(tzinfo=timezone.utc).timestamp()
    except ValueError:
        return 0.0


def enforce_analysis_artifacts_cap(
    *, settings: dict[str, object] | None = None,
) -> dict[str, object]:
    """Run total-size cap cleanup (synchronous, local IO only; the caller decides whether to use a thread or the event loop).

    Returns the last-run snapshot (same shape as the ``diagnostics/analysis-cleanup.json`` written to disk).
    When disabled, returns directly without writing to disk (keeping the last triggered snapshot for the settings page to display).
    """
    resolved = settings if settings is not None else get_cleanup_settings()
    enabled = resolved.get("enabled") is True
    limit = resolved.get("limit_bytes")
    limit_bytes = limit if isinstance(limit, int) else DEFAULT_LIMIT_BYTES
    if not enabled:
        return {"triggered": False, "reason": "disabled"}

    candidates = _workspace_candidates()
    sessions_root = Path(config.DATA_ROOT) / "sessions"
    sizes: dict[int, int] = {}
    total = 0
    active_guard: set[int] = set()
    if sessions_root.is_dir():
        for directory in sessions_root.iterdir():
            if not directory.is_dir():
                continue
            try:
                session_id = int(directory.name)
            except ValueError:
                continue
            record = _session_record(session_id)
            if record is not None and (record.get("status") or "") in _ACTIVE_STATUSES:
                active_guard.add(session_id)
            try:
                size = workspace_size_bytes(session_id)
            except OSError:
                size = 0
            sizes[session_id] = size
            total += size

    removed: list[dict[str, object]] = []
    skipped_active = 0
    error: str | None = None
    candidates.sort(key=lambda item: (float(item["created_at"]), int(item["session_id"])))
    for candidate in candidates:
        if total <= limit_bytes:
            break
        session_id = int(candidate["session_id"])
        # Re-check the record before removal (guards against new analyses that appeared concurrently during the scan gap being wrongly deleted): record exists and is non-
        # terminal → skip; record missing → clean up as the orphan candidate found at scan time.
        record = _session_record(session_id)
        if record is not None and (record.get("status") or "") not in _TERMINAL_STATUSES:
            skipped_active += 1
            continue
        size = sizes.get(session_id, 0)
        try:
            removed_workspace = remove_session_workspace(session_id)
        except OSError as exc:
            error = f"remove_failed: session={session_id}: {exc}"
            log.warning("analysis artifacts cap removal failed session=%s: %s", session_id, exc)
            continue
        if removed_workspace:
            total -= size
            removed.append({
                "session_id": session_id,
                "orphan": bool(candidate["orphan"]),
                "bytes": size,
            })
            # Layer 3 audit trail: one log line per removed artifact (which one was deleted, how much was freed).
            log.info(
                "analysis artifacts cap removed session=%s orphan=%s bytes=%d "
                "total_before_remaining=%d limit=%d",
                session_id, bool(candidate["orphan"]), size, total, limit_bytes,
            )

    snapshot: dict[str, object] = {
        "schema_version": LAST_RUN_SCHEMA_VERSION,
        "finished_epoch_s": time.time(),
        "triggered": bool(removed),
        "enabled": enabled,
        "limit_bytes": limit_bytes,
        "total_after_bytes": total,
        "removed": removed,
        # In-progress workspaces are not in the cleanable set (red line); reporting the count here makes "why wasn't it deleted" answerable.
        "skipped_active": len(active_guard) + skipped_active,
        "error": error,
    }
    try:
        file_store.write_json(_LAST_RUN_PATH, snapshot)
    except OSError:
        log.exception("analysis cleanup snapshot write failed")
    if removed:
        log.info(
            "analysis artifacts cap enforcement done removed=%d reclaimed=%d "
            "total_after=%d limit=%d",
            len(removed), sum(int(item["bytes"]) for item in removed),
            total, limit_bytes,
        )
    return snapshot


def get_last_run() -> dict[str, object] | None:
    try:
        data = file_store.read_json(_LAST_RUN_PATH)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None
