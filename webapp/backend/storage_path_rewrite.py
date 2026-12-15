"""Post-migration rewrite of absolute paths stored inside the legacy database.

After a storage location migration (shell-side storage_location.rs) moves the entire data root, columns in the legacy SQLite db
``aiming_cookie.db`` written to disk as absolute paths (e.g. ``sessions.video_path``,
``kovaak_runs.video_path`` / ``mouse_trace_path``) still point to the old root, so all media/trajectory references
break (2026-09-29 real machine: 40 rows). Here, at Python backend startup, we perform a one-time, idempotent
whole-database rewrite:

- Based on the migration record ``storage-migration.json`` (sourceRoot/targetRoot/phase). This
  record is written by the shell and **always stays in the default data root** (alongside the pointer), while the child process's ``DATA_ROOT``
  is the effective root - with a custom location the two differ, so candidate paths probe both DATA_ROOT and
  the platform default root (Tauri ``app_data_dir`` = ``<platform data dir>/<identifier>``).
- Runs only when ``phase == "done"`` and the ``path_rewrite_done`` flag has not yet been written;
  on success the flag is written back to the record, and later startups skip at zero cost.
- Applies prefix-match updates to all TEXT columns of all user tables, handling both backslash and forward-slash
  forms; updates only when the whole value equals the old root or starts with 'old root + path separator', to avoid hitting
  sibling directories sharing a string prefix (e.g. ``D:\\OldRootBackup``).
- Roots in the record may carry the Windows extended prefix (``\\\\?\\\\E:\\Data`` / ``\\\\?\\\\UNC\\...``,
  leaked by canonicalize in older versions); strip to the plain form before rewriting (same semantics as the shell-side
  ``strip_extended_prefix``, pure string processing).
- Fail-soft throughout: any exception only goes to the log and never blocks startup.

Session JSON rewrite (2026-10-02): since 0813 session storage is ``sessions/*.json`` files,
and fields like ``video_path`` / ``trace.path`` / ``external_telemetry.frames_path``
likewise hold old-root absolute paths that the db rewrite does not cover - after the 0928 migration all old sessions' video
mounts broke (``visual_replay_capability`` judged unavailable, frontend showed 'this tier's analysis
is based on input data'). ``rewrite_session_json_paths_for_migration`` uses the same record and
the same prefix guard to recursively rewrite string values in session files; the flag is a separate
``session_json_rewrite_done`` (not reusing the db flag, so existing migrated machines that already ran the db rewrite
also get this fix); a single corrupt file is just skipped without blocking the batch.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import sys
import time
from pathlib import Path

log = logging.getLogger(__name__)

MIGRATION_FILE_NAME = "storage-migration.json"
DB_FILE_NAME = "aiming_cookie.db"
SESSIONS_DIR_NAME = "sessions"
# Must stay consistent with the identifier in webapp/frontend/src-tauri/tauri.conf.json;
# the default root is determined by the shell's Tauri app_data_dir; the Python side can only derive it by the same rule.
TAURI_APP_IDENTIFIER = "com.aimingcookie.desktop"

MIGRATION_PHASE_DONE = "done"
# Separate one-time flags for the db rewrite and session JSON rewrite: keeping them apart lets existing
# migrated machines that already ran the db rewrite (path_rewrite_done set) still be covered by the session rewrite.
DB_REWRITE_FLAG = "path_rewrite_done"
SESSION_JSON_REWRITE_FLAG = "session_json_rewrite_done"
# Metadata files in the sessions dir starting with an underscore (_counter.json, _deletion_tombstones.json)
# are not session records and are excluded from the rewrite.
_SESSION_META_PREFIX = "_"
# Retries when writing back the migration record fails (concurrent reads from settings-page polling can cause transient Windows atomic-replace conflicts,
# same idea as the shell-side MIGRATION_WRITE_ATTEMPTS).
_FLAG_WRITE_ATTEMPTS = 3
_FLAG_WRITE_RETRY_SECONDS = 0.02

# Rewrite result statuses (only for logs/test assertions, not an external contract).
STATUS_REWRITTEN = "rewritten"
STATUS_NOOP_IDENTICAL_ROOTS = "noop-identical-roots"
STATUS_SKIPPED_NO_RECORD = "skipped-no-record"
STATUS_SKIPPED_PHASE = "skipped-phase"
STATUS_SKIPPED_FLAG_SET = "skipped-flag-set"
STATUS_SKIPPED_DB_MISSING = "skipped-db-missing"
STATUS_SKIPPED_SESSIONS_MISSING = "skipped-sessions-missing"
STATUS_FAILED = "failed"


def strip_extended_prefix(value: str) -> str:
    """Strip the Windows extended path prefix, semantics aligned with the shell-side strip_extended_prefix.

    ``\\\\?\\E:\\Data`` → ``E:\\Data``, ``\\\\?\\UNC\\server\\share`` →
    ``\\\\server\\share``, other forms are returned as-is. Paths exceeding 260 characters (MAX_PATH) after stripping
    keep the prefix - in that case the prefix is functional (Win32 cannot handle overlong paths).
    """
    if value.startswith("\\\\?\\UNC\\"):
        stripped = "\\\\" + value[len("\\\\?\\UNC\\"):]
    elif value.startswith("\\\\?\\"):
        stripped = value[len("\\\\?\\"):]
    else:
        return value
    if len(stripped) > 260:
        return value
    return stripped


def _platform_default_data_root() -> Path | None:
    """Derive the shell's default data root (Tauri app_data_dir = dirs::data_dir()/identifier)."""
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or os.environ.get("LOCALAPPDATA")
        return Path(base) / TAURI_APP_IDENTIFIER if base else None
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / TAURI_APP_IDENTIFIER
    xdg = os.environ.get("XDG_DATA_HOME")
    base = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return base / TAURI_APP_IDENTIFIER


def _candidate_migration_paths(data_root: Path) -> list[Path]:
    """Candidate paths for the migration record: effective root first (same place when no custom location), default root as fallback."""
    candidates = [data_root / MIGRATION_FILE_NAME]
    default_root = _platform_default_data_root()
    if default_root is not None and default_root != data_root:
        candidates.append(default_root / MIGRATION_FILE_NAME)
    return candidates


def _read_migration_record(path: Path) -> dict | None:
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        return None
    return record if isinstance(record, dict) else None


def _write_flag_done(path: Path, record: dict, flag: str = DB_REWRITE_FLAG) -> bool:
    """Atomically write the rewrite flag back into the migration record, preserving other fields."""
    payload = json.dumps({**record, flag: True}, ensure_ascii=False, indent=2)
    tmp_path = path.parent / (path.name + ".tmp")
    for attempt in range(_FLAG_WRITE_ATTEMPTS):
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path.write_text(payload + "\n", encoding="utf-8")
            os.replace(tmp_path, path)
            return True
        except OSError:
            if attempt + 1 < _FLAG_WRITE_ATTEMPTS:
                time.sleep(_FLAG_WRITE_RETRY_SECONDS)
    log.warning("storage path rewrite: failed to persist path_rewrite_done flag into %s", path)
    return False


def _like_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _replacement_pairs(source_root: str, target_root: str) -> list[tuple[str, str, str]]:
    """Generate (old prefix, new prefix, LIKE prefix pattern) triples, covering both backslash and forward-slash forms."""
    pairs: list[tuple[str, str, str]] = []
    seen: set[tuple[str, str]] = set()
    for separator in ("\\", "/"):
        source = source_root.replace("\\", separator).replace("/", separator)
        target = target_root.replace("\\", separator).replace("/", separator)
        if (source, target) in seen or source == target:
            continue
        seen.add((source, target))
        pattern = _like_escape(source) + _like_escape(separator) + "%"
        pairs.append((source, target, pattern))
    return pairs


def _user_text_columns(con: sqlite3.Connection) -> list[tuple[str, str]]:
    """All TEXT-declared columns of all user tables (excluding internal sqlite_* tables)."""
    tables = con.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'"
    ).fetchall()
    columns: list[tuple[str, str]] = []
    for (table,) in tables:
        table_sql = '"' + table.replace('"', '""') + '"'
        for row in con.execute(f"PRAGMA table_info({table_sql})"):
            name, declared_type = row[1], row[2]
            if declared_type and "TEXT" in str(declared_type).upper():
                columns.append((table, name))
    return columns


def rewrite_paths_for_migration(data_root: Path, migration_path: Path | None = None) -> str:
    """One-time rewrite of absolute paths in the db per the migration record. Returns a status string, never raises."""
    try:
        return _rewrite_paths_for_migration(data_root, migration_path)
    except Exception:
        log.exception("storage path rewrite crashed (non-fatal)")
        return STATUS_FAILED


def _rewrite_paths_for_migration(data_root: Path, migration_path: Path | None) -> str:
    candidates = [migration_path] if migration_path is not None else _candidate_migration_paths(data_root)
    record_path = next((p for p in candidates if p.is_file()), None)
    if record_path is None:
        return STATUS_SKIPPED_NO_RECORD
    record = _read_migration_record(record_path)
    if record is None:
        log.warning("storage path rewrite: unreadable migration record %s", record_path)
        return STATUS_SKIPPED_NO_RECORD
    if record.get(DB_REWRITE_FLAG):
        return STATUS_SKIPPED_FLAG_SET
    if record.get("phase") != MIGRATION_PHASE_DONE:
        return STATUS_SKIPPED_PHASE
    source_root = record.get("sourceRoot")
    target_root = record.get("targetRoot")
    if not isinstance(source_root, str) or not isinstance(target_root, str) or not source_root or not target_root:
        log.warning("storage path rewrite: migration record %s lacks usable roots", record_path)
        return STATUS_SKIPPED_NO_RECORD
    source_root = strip_extended_prefix(source_root)
    target_root = strip_extended_prefix(target_root)
    if os.path.normcase(os.path.normpath(source_root)) == os.path.normcase(os.path.normpath(target_root)):
        # Root not actually changed (e.g. migrated back to the default location): no-op, but still write the flag to avoid scanning on every startup.
        _write_flag_done(record_path, record)
        return STATUS_NOOP_IDENTICAL_ROOTS

    db_path = data_root / DB_FILE_NAME
    if not db_path.is_file():
        # Don't write the flag when the DB isn't under the effective root: rewrite on the startup when the DB is actually in place.
        return STATUS_SKIPPED_DB_MISSING

    pairs = _replacement_pairs(source_root, target_root)
    changed = 0
    con = sqlite3.connect(db_path, timeout=3.0)
    try:
        # Single transaction: if any statement fails, everything rolls back, so the DB is never left half-old, half-new.
        with con:
            for table, column in _user_text_columns(con):
                column_sql = '"' + column.replace('"', '""') + '"'
                table_sql = '"' + table.replace('"', '""') + '"'
                for source, target, pattern in pairs:
                    cursor = con.execute(
                        f"UPDATE {table_sql} SET {column_sql} = REPLACE({column_sql}, ?, ?) "
                        f"WHERE {column_sql} = ? OR {column_sql} LIKE ? ESCAPE '\\'",
                        (source, target, source, pattern),
                    )
                    changed += max(cursor.rowcount, 0)
    finally:
        con.close()
    _write_flag_done(record_path, record)
    log.info(
        "storage path rewrite: %s via %s (%d rows updated, %d column forms)",
        db_path, record_path, changed, len(pairs),
    )
    return STATUS_REWRITTEN


# ── Session JSON rewrite ──────────────────────────────────────────────────────────

def _rewrite_path_string(value: str, pairs: list[tuple[str, str]]) -> str:
    """Prefix-match rewrite: a match only when the whole value equals the old root, or starts with 'old root + separator',
    same semantics as the db rewriter's WHERE guard (doesn't clobber sibling directories sharing the prefix)."""
    for source, target in pairs:
        if value == source:
            return target
        if value.startswith(source + "\\") or value.startswith(source + "/"):
            return target + value[len(source):]
    return value


def _rewrite_json_strings(value: object, pairs: list[tuple[str, str]]) -> int:
    """Recursively rewrite in place string values in the JSON structure that match the old root prefix; returns the number rewritten."""
    if isinstance(value, dict):
        changed = 0
        for key, child in value.items():
            if isinstance(child, str):
                rewritten = _rewrite_path_string(child, pairs)
                if rewritten != child:
                    value[key] = rewritten
                    changed += 1
            else:
                changed += _rewrite_json_strings(child, pairs)
        return changed
    if isinstance(value, list):
        changed = 0
        for index, child in enumerate(value):
            if isinstance(child, str):
                rewritten = _rewrite_path_string(child, pairs)
                if rewritten != child:
                    value[index] = rewritten
                    changed += 1
            else:
                changed += _rewrite_json_strings(child, pairs)
        return changed
    return 0


def rewrite_session_json_paths_for_migration(
    data_root: Path,
    migration_path: Path | None = None,
) -> str:
    """One-shot rewrite of old-root absolute paths inside sessions/*.json per the migration record. Never raises.

    Uses the same record and the same prefix guard as the db rewriter, but a separate flag
    (session_json_rewrite_done): session files are outside the db rewrite's coverage,
    so after the 0928 migration every old session's video attachment link was broken. A corrupt single file is only skipped with a warning,
    without blocking the remaining files; write-back uses the same format as file_store.write_json (indent=2, atomic replace).
    """
    try:
        return _rewrite_session_json_paths_for_migration(data_root, migration_path)
    except Exception:
        log.exception("session json path rewrite crashed (non-fatal)")
        return STATUS_FAILED


def _rewrite_session_json_paths_for_migration(
    data_root: Path,
    migration_path: Path | None,
) -> str:
    candidates = [migration_path] if migration_path is not None else _candidate_migration_paths(data_root)
    record_path = next((p for p in candidates if p.is_file()), None)
    if record_path is None:
        return STATUS_SKIPPED_NO_RECORD
    record = _read_migration_record(record_path)
    if record is None:
        log.warning("session json path rewrite: unreadable migration record %s", record_path)
        return STATUS_SKIPPED_NO_RECORD
    if record.get(SESSION_JSON_REWRITE_FLAG):
        return STATUS_SKIPPED_FLAG_SET
    if record.get("phase") != MIGRATION_PHASE_DONE:
        return STATUS_SKIPPED_PHASE
    source_root = record.get("sourceRoot")
    target_root = record.get("targetRoot")
    if not isinstance(source_root, str) or not isinstance(target_root, str) or not source_root or not target_root:
        log.warning("session json path rewrite: migration record %s lacks usable roots", record_path)
        return STATUS_SKIPPED_NO_RECORD
    source_root = strip_extended_prefix(source_root)
    target_root = strip_extended_prefix(target_root)
    if os.path.normcase(os.path.normpath(source_root)) == os.path.normcase(os.path.normpath(target_root)):
        _write_flag_done(record_path, record, SESSION_JSON_REWRITE_FLAG)
        return STATUS_NOOP_IDENTICAL_ROOTS

    sessions_dir = data_root / SESSIONS_DIR_NAME
    if not sessions_dir.is_dir():
        # Don't write the flag when the sessions dir isn't under the effective root: rewrite on the startup where the dir is actually in place.
        return STATUS_SKIPPED_SESSIONS_MISSING

    # Reuse the db rewriter's dual-separator form pairs (the third element, the LIKE pattern, only serves SQL and is unused here).
    pairs = [(source, target) for source, target, _ in _replacement_pairs(source_root, target_root)]
    changed_files = 0
    changed_values = 0
    for path in sorted(sessions_dir.glob("*.json")):
        if path.name.startswith(_SESSION_META_PREFIX):
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, ValueError):
            # A single corrupted file is not this fix's responsibility: skip and warn, don't block the remaining sessions.
            log.warning("session json path rewrite: skipping unreadable %s", path)
            continue
        changed = _rewrite_json_strings(payload, pairs)
        if changed == 0:
            continue
        tmp_path = path.with_name(f".{path.name}.tmp")
        tmp_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp_path, path)
        changed_files += 1
        changed_values += changed
    _write_flag_done(record_path, record, SESSION_JSON_REWRITE_FLAG)
    log.info(
        "session json path rewrite: %s via %s (%d files, %d values updated)",
        sessions_dir, record_path, changed_files, changed_values,
    )
    return STATUS_REWRITTEN


def run_startup_path_rewrite() -> str | None:
    """Startup hook: fail-soft wrapper; any exception only goes to the log and never blocks startup."""
    try:
        from . import config  # Lazy import: core functions can be used independently by tests without triggering config side effects

        statuses = {
            "db": rewrite_paths_for_migration(config.DATA_ROOT),
            "session_json": rewrite_session_json_paths_for_migration(config.DATA_ROOT),
        }
        summary = "; ".join(
            f"{name}={status}" for name, status in statuses.items()
            if status != STATUS_SKIPPED_NO_RECORD
        )
        return summary or None
    except Exception:
        log.exception("storage path rewrite failed (non-fatal)")
        return None
