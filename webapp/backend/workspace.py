from __future__ import annotations

import os
import shutil
from pathlib import Path
from . import config


class InvalidSessionId(ValueError):
    """session_id is not a safe workspace identifier."""


class WorkspacePathError(ValueError):
    """Resolved workspace path is outside DATA_ROOT."""


def _safe_session_id(session_id: int | str) -> str:
    sid = str(session_id).strip()
    if not sid or sid in (".", ".."):
        raise InvalidSessionId(f"invalid session_id: {session_id!r}")
    if "/" in sid or "\\" in sid or "\0" in sid:
        raise InvalidSessionId(f"invalid session_id: {session_id!r}")
    return sid


def session_dir(session_id: int | str) -> Path:
    """Return {DATA_ROOT}/sessions/{session_id}/; resolved path must stay under DATA_ROOT."""
    sid = _safe_session_id(session_id)
    root = config.DATA_ROOT.resolve()
    sessions_root = (root / "sessions").resolve()
    path = (sessions_root / sid).resolve()
    try:
        path.relative_to(sessions_root)
    except ValueError as exc:
        raise WorkspacePathError(
            f"session workspace escapes sessions root: {path}",
        ) from exc
    try:
        path.relative_to(root)
    except ValueError as exc:
        raise WorkspacePathError(
            f"session workspace escapes DATA_ROOT: {path}",
        ) from exc
    return path


def resolve_managed_session_video(session_id: int, value: object) -> Path | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        path = Path(value).resolve(strict=True)
        path.relative_to(session_dir(session_id))
        if path.suffix.lower() == ".mp4" and path.is_file():
            return path
    except (OSError, ValueError, RuntimeError):
        return None
    return None


def remove_session_workspace(session_id: int | str) -> bool:
    """Remove the session workspace directory if it exists. Returns True if removed."""
    path = session_dir(session_id)
    if not path.is_dir():
        return False
    shutil.rmtree(path)
    return True


_WORKSPACE_SIZE_LEDGER: dict[str, tuple[int, int]] = {}


def _measure_workspace(path: Path) -> int:
    """Pure read/scan: sum managed workspace file sizes.

    Multi-link files (nlink>1) are excluded: once a run video is hard-linked as a workspace alias, its bytes actually
    belong to runs/{id}/; counting them on both sides would over-report the storage page and make auto-cleanup trigger early
    on inflated usage. Shared bytes are counted only once, on the owning side.
    """
    total = 0
    for root, _, files in os.walk(path):
        for name in files:
            try:
                stat_result = (Path(root) / name).stat()
            except OSError:
                continue
            if stat_result.st_nlink > 1:
                continue
            total += stat_result.st_size
    return total


def workspace_size_bytes(session_id: int | str) -> int:
    """Return managed workspace size; the resolved directory must remain under sessions/.

    Ledger: the workspace directory mtime is the change signal; when content is unchanged, the last measurement is reused,
    so /api/storage no longer runs os.walk over every workspace each time. Directory mtime is sensitive to file creation/
    deletion/rename; the tmp→final-name replace at the end of an upload triggers a recompute.
    """
    path = session_dir(session_id)
    if not path.is_dir():
        return 0
    try:
        dir_mtime_ns = os.stat(path).st_mtime_ns
    except OSError:
        return 0
    key = str(path)
    recorded = _WORKSPACE_SIZE_LEDGER.get(key)
    if recorded is not None and recorded[0] == dir_mtime_ns:
        return recorded[1]
    total = _measure_workspace(path)
    _WORKSPACE_SIZE_LEDGER[key] = (dir_mtime_ns, total)
    return total


def copy_path_to_path(source: Path, destination: Path) -> int:
    """Stream a local source into the managed workspace without loading it into memory."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    try:
        with source.open("rb") as src, destination.open("wb") as dst:
            shutil.copyfileobj(src, dst, length=config.UPLOAD_CHUNK_SIZE)
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return destination.stat().st_size
