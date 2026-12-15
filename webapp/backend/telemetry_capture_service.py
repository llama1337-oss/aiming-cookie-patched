"""Desktop-managed KovaaK's target ground-truth telemetry capture (companion-process management for telemetry_capture/).

Diandian's call (2026-09-06): the capture tools ship with the product and run automatically. This service
manages the three capture scripts of the repository's ``telemetry_capture/`` as resident companion child processes of the desktop backend:

- the scripts bring their own ``--wait`` / re-attach loop: they launch when the service starts, capture as soon as the game appears, stop writing when it exits,
  and re-attach automatically when the game is reopened (every attach = new file, new clock_map, FORMAT §2.4-5);
- a monitor thread watches for the falling edge of the game process (present → gone) and finalizes the settled raw JSONL in the session directory:
  ``cleaner.py`` cleans and splits rounds → ``merge_channels.py`` merges the sidecars → managed cleaned root;
- when the user has not configured a watch root, ``ensure_managed_watch_root`` automatically
  points the external telemetry importer at the managed cleaned root (an existing configuration is never overwritten);
- orphaned capture processes and session directories left behind when AC crashes or is killed are reclaimed by the sweep at the next start (orphans
  are terminated only after an exact pid + process-creation-time match, so a recycled pid is never killed by mistake).

Every failure is softened: any capture/finalize failure only goes to the log and the diagnostics snapshot and never affects the main ingestion pipeline.
Safety valve: the environment variable ``AIMING_COOKIE_TELEMETRY_CAPTURE=0`` disables all capture.

Privacy: the input channel (``input_logger.py``) records mouse input from ALL applications
while KovaaK's is running; see the disclosure above ``DISABLE_ENV``.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import ctypes
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from . import config, file_store
from .kovaaks_settings_inject import find_game_processes

log = logging.getLogger(__name__)

# Privacy disclosure: the "input" channel (telemetry_capture/input_logger.py)
# registers a Windows Raw Input sink (RIDEV_INPUTSINK). A sink receives mouse
# movement and button events from ALL applications, not only from KovaaK's.
# input_logger registers it only while FPSAimTrainer-Win64-Shipping.exe is
# running and removes it when the game exits. While the game runs, though, mouse
# input in any other window (browser, chat, desktop) is recorded too. Raw input
# logs (input_log.jsonl) are deleted after 7 days. Setting the environment
# variable AIMING_COOKIE_TELEMETRY_CAPTURE=0 disables ALL telemetry capture
# (target, camera and input channels): start() returns before any capture
# process is spawned.
DISABLE_ENV = "AIMING_COOKIE_TELEMETRY_CAPTURE"
SCRIPTS_DIR_ENV = "TELEMETRY_CAPTURE_DIR"
_MARKER_SCRIPT = "tp1.py"
_RAW_GLOB = "target_poll_out_*.jsonl"
_CAMERA_GLOB = "camera_probe_out_*.jsonl"
_INPUT_NAME = "input_log.jsonl"
_PROCESSED_SUBDIR = "processed"
_PIDS_FILE = "pids.json"
_CHILD_LOG_TAIL_CHARS = 8000
_KNOWN_ATTACH_CAUSES = frozenset({"open_process_denied", "open_process_failed"})
_ATTACH_CAUSE_RE = re.compile(r"cause=([A-Za-z0-9_]+)")
_FINALIZE_TIMEOUT_SECONDS = 300.0
_TERMINATE_TIMEOUT_SECONDS = 5.0
_CUT_RECEIPT_TIMEOUT_SECONDS = 5.0
_CUT_PRE_MARGIN_S = 10.0
_CUT_POST_MARGIN_S = 5.0
_CUT_INPUT_EXTRA_MARGIN_S = 15.0
_INCR_SUBDIR = "incr"

_RESTART_WINDOW_SECONDS = 60.0
_RESTART_MAX_IN_WINDOW = 2

_RUN_CUT_EVENTS: dict[int, threading.Event] = {}
_RUN_CUT_LOCK = threading.Lock()


def run_cut_pending(run_id: int) -> bool:
    """Whether this run's per-run window cut is in flight (analysis-side wait gate, process-level registry)."""
    with _RUN_CUT_LOCK:
        return run_id in _RUN_CUT_EVENTS


def wait_run_cut(run_id: int, timeout: float) -> bool:
    """Block until this run's window cut ends; return whether it is still registered at the end (False = finished/absent)."""
    with _RUN_CUT_LOCK:
        event = _RUN_CUT_EVENTS.get(run_id)
    if event is None:
        return False
    event.wait(timeout)
    with _RUN_CUT_LOCK:
        return run_id in _RUN_CUT_EVENTS


def managed_capture_roots(data_root: Path | None = None) -> tuple[Path, Path]:
    """Return (sessions root, managed cleaned root), both under DATA_ROOT."""
    base = Path(data_root) if data_root else config.DATA_ROOT
    root = base / "external-capture"
    return root / "sessions", root / "cleaned"


def _recording_year(session_dir: Path, raw: Path) -> int:
    try:
        anchor = datetime.strptime(session_dir.name, "session-%y%m%d-%H%M%S")
    except ValueError:
        try:
            anchor = datetime.fromtimestamp(raw.stat().st_mtime)
        except OSError:
            return datetime.now().year

    # Raw filenames contain the local month and day but omit the year. A session
    # can stay open across New Year, and a December file can close in January.
    stamp = raw.stem.removeprefix("target_poll_out_")
    candidates = []
    for year in (anchor.year - 1, anchor.year, anchor.year + 1):
        try:
            candidates.append(datetime.strptime(f"{year}{stamp}", "%Y%m%d_%H%M%S"))
        except ValueError:
            continue
    return min(candidates, key=lambda date: abs(date - anchor)).year if candidates else anchor.year


def resolve_scripts_dir() -> Path | None:
    """Locate the telemetry_capture/ scripts directory (env > bundled data > repository)."""
    candidates: list[Path] = []
    override = os.environ.get(SCRIPTS_DIR_ENV, "").strip()
    if override:
        candidates.append(Path(override))
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass) / "telemetry_capture")
    repo_root = Path(__file__).resolve().parent.parent.parent
    candidates.append(repo_root / "telemetry_capture")
    for candidate in candidates:
        if (candidate / _MARKER_SCRIPT).is_file():
            return candidate
    return None


def _force_utf8_stdio() -> None:
    """Force stdout/stderr to utf-8 (the frozen bootloader initializes stdio from the system locale
    and ignores PYTHONIOENCODING; see the 1013 Brazil bug-report triage). A private copy of
    ``desktop_runtime.force_utf8_stdio``'s logic: desktop_runtime imports this module at module level,
    so a reverse top-level import would be circular, and a function-level import would drag uvicorn/FastAPI into the lightweight
    capture child processes, hence inlined here; keep both copies in sync.
    """
    for stream in (sys.stdout, sys.stderr):
        if stream is not None:
            try:
                stream.reconfigure(
                    encoding="utf-8", errors="replace", line_buffering=True,
                )
            except (AttributeError, OSError, ValueError):
                pass


def run_telemetry_child(script_name: str, argv: list[str]) -> None:
    """desktop-runtime-entry's ``--telemetry-child`` mode.

    When packaged, sys.executable is the frozen runtime itself and cannot run ``python script.py``;
    the main program re-executes itself with the script as the main entry. Script dependencies are resolved
    by file name in the same directory (tp1/names), so the directory goes onto sys.path first.
    """
    _force_utf8_stdio()
    import runpy

    scripts_dir = resolve_scripts_dir()
    if scripts_dir is None:
        raise SystemExit("telemetry capture scripts not found")
    script_path = scripts_dir / script_name
    sys.path.insert(0, str(scripts_dir))
    sys.argv = [str(script_path), *argv]
    runpy.run_path(str(script_path), run_name="__main__")


def _is_managed_cleaned_path(path: Path) -> bool:
    """Whether the path looks like a managed cleaned root (…/external-capture/cleaned)."""
    return path.name == "cleaned" and path.parent.name == "external-capture"


def ensure_managed_watch_root() -> bool:
    """When no watch root is configured, point it at the managed cleaned root; when one is configured, or on failure, leave things as they are.

    The only exception (1.3.2 fix): when the configured pointer "looks managed" but its directory no longer exists
    (a stale leftover after the 1.3.0 storage migration moved DATA_ROOT — the migration did not rewrite this setting)
    and the current managed cleaned root really exists, re-point it to the current managed root. User-defined paths are never touched.
    """
    try:
        from . import external_telemetry_store as store

        _, cleaned_root = managed_capture_roots()
        configured = store.get_watch_root()
        if configured is None:
            store.save_watch_root(str(cleaned_root))
            log.info("external telemetry watch root auto-configured to managed root")
            return True
        if (
            configured != cleaned_root
            and str(configured).casefold() != str(cleaned_root).casefold()
            and _is_managed_cleaned_path(configured)
            and not configured.is_dir()
            and cleaned_root.is_dir()
        ):
            store.save_watch_root(str(cleaned_root))
            log.warning(
                "external telemetry watch root repointed from stale managed "
                "path %s -> %s", configured, cleaned_root,
            )
            return True
        return False
    except Exception:
        log.exception("managed external-telemetry watch root auto-config failed")
        return False


def create_telemetry_capture_service() -> TelemetryCaptureService | None:
    try:
        return TelemetryCaptureService()
    except Exception:
        log.exception("telemetry capture service creation failed")
        return None


def _filetime_of(handle: int) -> int | None:
    """Process creation time (FILETIME, 100ns), used so a recycled pid is never killed by mistake; None when unavailable."""
    class _FT(ctypes.Structure):
        _fields_ = [("lo", ctypes.c_uint32), ("hi", ctypes.c_uint32)]

    kernel32 = ctypes.windll.kernel32
    creation = _FT(); exit_ = _FT(); kernel = _FT(); user = _FT()
    if not kernel32.GetProcessTimes(
        handle, ctypes.byref(creation), ctypes.byref(exit_),
        ctypes.byref(kernel), ctypes.byref(user),
    ):
        return None
    return (creation.hi << 32) | creation.lo


class TelemetryCaptureService:
    """Three resident capture channels + finalization when the game exits. See the module docstring."""

    def __init__(
        self,
        *,
        data_root: Path | None = None,
        scripts_dir: Path | None = None,
        poll_interval: float = 3.0,
        game_processes_fn=None,
        finalize_grace_seconds: float = 8.0,
        finalize_retry_seconds: float = 60.0,
    ) -> None:
        self.data_root = Path(data_root) if data_root else config.DATA_ROOT
        self.sessions_root, self.cleaned_root = managed_capture_roots(self.data_root)
        self.scripts_dir = Path(scripts_dir) if scripts_dir else resolve_scripts_dir()
        self.poll_interval = poll_interval
        self.finalize_grace_seconds = finalize_grace_seconds
        self.finalize_retry_seconds = finalize_retry_seconds
        self._game_processes_fn = game_processes_fn or find_game_processes
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._children: dict[str, subprocess.Popen] = {}
        self._dead_children: set[str] = set()
        self._child_log_tails: dict[str, str] = {}
        self._session_dir: Path | None = None
        self._game_present = False
        self._state = "idle"
        self._last_error: str | None = None
        self._last_finalize: dict[str, object] = {}
        self._next_finalize_retry_epoch = 0.0
        self._run_cuts: dict[int, str] = {}
        self._last_cut: dict[str, object] = {}
        self._last_cut_freeze_ms: float | None = None
        self._run_cut_rejections: dict[str, int] = {}
        self._run_cut_rejection_details: dict[str, str] = {}
        self._restart_epochs: list[float] = []
        self._restarts_total = 0
        self._restart_exhausted = False
        self._last_restart: dict[str, object] | None = None
        self._receipt_loop: asyncio.AbstractEventLoop | None = None

    def set_receipt_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Register the event loop on which window-cut receipts write run meta (called at desktop_runtime startup).

        All other run meta writers of kovaak_run_store run on the runtime event loop thread;
        the only off-loop writer used to be the cut thread's whole-document read-modify-write, whose stale snapshot could overwrite
        new state already persisted on the loop; once registered, receipts are posted back to the loop, restoring the single-writer invariant.
        """
        self._receipt_loop = loop


    def start(self) -> bool:
        """Launch the three resident channels + start the monitor thread. Returns whether it actually started."""
        if os.environ.get(DISABLE_ENV) == "0":
            log.info("telemetry capture disabled via %s", DISABLE_ENV)
            return False
        if self.scripts_dir is None or not (self.scripts_dir / _MARKER_SCRIPT).is_file():
            self._state = "unavailable"
            self._last_error = "scripts_dir_not_found"
            self._persist_diagnostics()
            log.warning("telemetry capture scripts not found; capture stays off")
            return False
        try:
            self.sessions_root.mkdir(parents=True, exist_ok=True)
            self.cleaned_root.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            self._state = "unavailable"
            self._last_error = f"mkdir_failed: {error}"
            self._persist_diagnostics()
            log.warning("telemetry capture session dirs unavailable: %s", error)
            return False

        self._sweep_finished_sessions()
        if self._spawn_session():
            self._state = "capturing"
        self._thread = threading.Thread(
            target=self._monitor_loop, name="telemetry-capture", daemon=True,
        )
        self._thread.start()
        self._persist_diagnostics()
        return True

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=self.poll_interval + 5.0)
            self._thread = None
        self._terminate_children()
        if self._session_dir is not None and any(self._session_dir.glob(_RAW_GLOB)):
            self._state = "pending_finalize"
        else:
            self._state = "idle"
        self._persist_diagnostics()

    def diagnostics(self) -> dict[str, object]:
        session = self._session_dir.name if self._session_dir else None
        child_log_tail = self._collect_child_log_tails()
        return {
            "version": "telemetry_capture.v1",
            "state": self._state,
            "scripts_found": self.scripts_dir is not None
            and (self.scripts_dir / _MARKER_SCRIPT).is_file(),
            "game_present": self._game_present,
            "session": session,
            "children": sorted(self._children),
            "last_error": self._last_error,
            "child_log_tail": child_log_tail,
            "attach_causes": _scan_attach_causes(child_log_tail),
            "session_outputs": self._session_output_counts(),
            "last_finalize": self._last_finalize,
            "last_cut": dict(self._last_cut) if self._last_cut else None,
            "run_cuts_total": len(self._run_cuts),
            "run_cuts_in_flight": sum(
                1 for rid in self._run_cuts if run_cut_pending(rid)
            ),
            "run_cut_rejections": dict(self._run_cut_rejections),
            "run_cut_rejection_details": dict(self._run_cut_rejection_details),
            "freeze_full_scan_fallbacks": _freeze_full_scan_fallbacks(),
            "child_restarts_total": self._restarts_total,
            "last_child_restart": (
                dict(self._last_restart) if self._last_restart else None
            ),
            "restart_exhausted": self._restart_exhausted,
        }

    def _record_run_cut_rejection(self, reason: str) -> None:
        self._run_cut_rejections[reason] = (
            self._run_cut_rejections.get(reason, 0) + 1
        )

    def _session_output_counts(self) -> dict[str, object]:
        counts: dict[str, object] = {
            "target_files": 0,
            "camera_files": 0,
            "input_log": False,
            "input_log_bytes": 0,
        }
        if self._session_dir is not None:
            counts["target_files"] = sum(
                1 for _ in self._session_dir.glob(_RAW_GLOB)
            )
            counts["camera_files"] = sum(
                1 for _ in self._session_dir.glob(_CAMERA_GLOB)
            )
            input_path = self._session_dir / _INPUT_NAME
            counts["input_log"] = input_path.is_file()
            try:
                counts["input_log_bytes"] = input_path.stat().st_size
            except OSError:
                counts["input_log_bytes"] = 0
        return counts

    def _collect_child_log_tails(self) -> dict[str, str] | None:
        tails: dict[str, str] = {}
        if self._session_dir is not None:
            for role in self._children:
                tail = _read_log_tail(self._session_dir / f"{role}.log")
                if tail:
                    tails[role] = tail
        for role, tail in self._child_log_tails.items():
            tails.setdefault(role, tail)
        return tails if tails else None

    def _attach_causes(self) -> dict[str, str]:
        """[fix root cause B 2026-10-06] Stable per-role cause codes for refused attaches (for rejection accounting)."""
        return _scan_attach_causes(self._collect_child_log_tails())


    def _monitor_loop(self) -> None:
        while not self._stop_event.wait(self.poll_interval):
            self._check_children_alive()
            try:
                present = bool(self._game_processes_fn())
            except Exception as error:
                log.exception("telemetry capture game detection failed")
                self._last_error = f"game_detect_failed: {error}"
                self._persist_diagnostics()
                continue
            if present == self._game_present:
                if (not present and self._session_dir is not None
                        and any(self._session_dir.glob(_RAW_GLOB))
                        and time.time() >= self._next_finalize_retry_epoch):
                    self._next_finalize_retry_epoch = time.time() + self.finalize_retry_seconds
                    self._run_finalize()
                continue
            self._game_present = present
            self._persist_diagnostics()
            if not present:
                self._stop_event.wait(self.finalize_grace_seconds)
                self._state = "finalizing"
                self._persist_diagnostics()
                self._run_finalize()
                self._state = "capturing"
                self._persist_diagnostics()

    def _check_children_alive(self) -> None:
        """Capture child death visibility + automatic relaunch (within a sliding-window budget).

        [fix 2026-09-30] Child stdout/stderr are merged into {role}.log in the session directory (previously
        DEVNULL swallowed every uncaught exception and rc=1 could not be traced); on death the tail of that log (≤8000
        characters) goes into the diagnostics' child_log_tail, visible in the settings page diagnostics.
        [rb P1-16 2026-10-11] The restart semantics were decided by product (automatic relaunch, at most 2 per 60s window):
        within budget the same role is relaunched in the same session directory (the scripts bring --wait, so a launch does not need the game
        to be present); an exhausted budget or a failed relaunch → explicit failure (stable restart_exhausted cause
        code + error log + diagnostics projection), which turns the settings page status dot red; never a silent degradation.
        """
        for role, child in self._children.items():
            if role in self._dead_children:
                continue
            returncode = child.poll()
            if returncode is None:
                continue
            self._dead_children.add(role)
            self._last_error = f"child_exited: {role} rc={returncode}"
            tail = (
                _read_log_tail(self._session_dir / f"{role}.log")
                if self._session_dir is not None else None
            )
            if tail:
                self._child_log_tails[role] = tail
            log.error(
                "telemetry capture child exited role=%s pid=%s returncode=%s",
                role, child.pid, returncode,
            )
            self._restart_child(role, returncode)
            self._persist_diagnostics()

    def _restart_child(self, role: str, returncode: int) -> None:
        """Relaunch a dead channel within budget; over budget/failure is folded into a stable cause code (never raises)."""
        if self._restart_exhausted:
            self._last_error = f"restart_exhausted: {role} rc={returncode}"
            return
        now = time.time()
        self._restart_epochs = [
            epoch for epoch in self._restart_epochs
            if now - epoch < _RESTART_WINDOW_SECONDS
        ]
        if len(self._restart_epochs) >= _RESTART_MAX_IN_WINDOW:
            self._restart_exhausted = True
            self._last_error = f"restart_exhausted: {role} rc={returncode}"
            log.error(
                "telemetry capture restart budget exhausted role=%s rc=%s "
                "window_s=%.0f max=%d; channel stays down until next session",
                role, returncode, _RESTART_WINDOW_SECONDS, _RESTART_MAX_IN_WINDOW,
            )
            return
        session_dir = self._session_dir
        if session_dir is None:
            self._record_restart_attempt(role, returncode, now, ok=False,
                                         cause="restart_failed_no_session")
            return
        try:
            child = self._spawn_process(
                self._child_command(role, session_dir),
                session_dir=session_dir, role=role,
            )
        except OSError as error:
            self._record_restart_attempt(
                role, returncode, now, ok=False,
                cause=f"restart_failed: {error}",
            )
            return
        self._children[role] = child
        self._dead_children.discard(role)
        self._child_log_tails.pop(role, None)
        self._record_restart_attempt(role, returncode, now, ok=True, cause=None)
        self._write_pids_file()

    def _record_restart_attempt(
        self, role: str, returncode: int, epoch: float, *, ok: bool, cause: str | None,
    ) -> None:
        """Account for one relaunch attempt (successes and failures both use budget — failed retries must not hot-loop either)."""
        self._restart_epochs.append(epoch)
        self._restarts_total += 1
        self._last_restart = {
            "role": role,
            "epoch_s": epoch,
            "child_returncode": returncode,
            "ok": ok,
            "cause": cause,
        }
        if ok:
            log.info(
                "telemetry capture child restarted role=%s window_used=%d/%d",
                role, len(self._restart_epochs), _RESTART_MAX_IN_WINDOW,
            )
        else:
            self._last_error = cause
            log.error(
                "telemetry capture child restart failed role=%s cause=%s "
                "window_used=%d/%d",
                role, cause, len(self._restart_epochs), _RESTART_MAX_IN_WINDOW,
            )
            if len(self._restart_epochs) >= _RESTART_MAX_IN_WINDOW:
                self._restart_exhausted = True
                self._last_error = f"restart_exhausted: {role} ({cause})"

    def _run_finalize(self) -> None:
        try:
            self._finalize_dir(self._session_dir)
        except Exception as error:
            self._last_error = f"finalize_failed: {error}"
            log.exception("telemetry capture finalize failed")


    def _report_cut_state(
        self, run_id: int, state: str, error: str | None = None,
    ) -> None:
        try:
            from . import kovaak_run_store

            if self._deliver_cut_receipt_on_loop(run_id, state, error, kovaak_run_store):
                return
            kovaak_run_store.set_run_telemetry_cut_state_sync(
                run_id, config.DESKTOP_LOCAL_PROFILE, state, error,
            )
        except Exception:
            log.exception("telemetry cut state writeback failed run=%s", run_id)

    def _deliver_cut_receipt_on_loop(
        self,
        run_id: int,
        state: str,
        error: str | None,
        kovaak_run_store,
    ) -> bool:
        """Post the receipt to the receipt loop and wait with a bound; True means it was handled via the loop
        path, and the caller must not also write directly across threads.

        Single-posting semantics: neither a submission failure (loop closed) nor a wait timeout (the receipt is still queued on the loop and
        runs later) ever falls back to a direct write — that would reintroduce lost updates and late double writes. Failures are logged as
        errors by cause: delivery_loop_unavailable / delivery_pending /
        write_failed (the callback ran but the write failed); never silently pretending all is well.
        """
        loop = self._receipt_loop
        if loop is None:
            return False
        try:
            current: asyncio.AbstractEventLoop | None = (
                asyncio.get_running_loop()
            )
        except RuntimeError:
            current = None
        if current is loop:
            kovaak_run_store.set_run_telemetry_cut_state_sync(
                run_id, config.DESKTOP_LOCAL_PROFILE, state, error,
            )
            return True
        outcome: dict[str, str] = {}
        done: concurrent.futures.Future[None] = concurrent.futures.Future()

        def apply_on_loop() -> None:
            try:
                kovaak_run_store.set_run_telemetry_cut_state_sync(
                    run_id, config.DESKTOP_LOCAL_PROFILE, state, error,
                )
                outcome["result"] = "written"
            except Exception as exc:
                outcome["result"] = "write_failed"
                outcome["cause"] = str(exc)
            finally:
                if not done.done():
                    done.set_result(None)

        try:
            loop.call_soon_threadsafe(apply_on_loop)
        except RuntimeError as exc:
            log.error(
                "telemetry cut receipt NOT written run=%s state=%s "
                "cause=delivery_loop_unavailable (%s)", run_id, state, exc,
            )
            return True
        try:
            done.result(timeout=_CUT_RECEIPT_TIMEOUT_SECONDS)
        except TimeoutError:
            log.error(
                "telemetry cut receipt NOT confirmed run=%s state=%s "
                "cause=delivery_pending; delivery stays queued on the runtime "
                "loop (single posting, no cross-thread fallback write)",
                run_id, state,
            )
            return True
        if outcome.get("result") == "write_failed":
            log.error(
                "telemetry cut state writeback failed on loop run=%s "
                "state=%s cause=write_failed (%s)",
                run_id, state, outcome.get("cause"),
            )
        return True

    def request_run_cut(
        self, run_id: int, window_start_ms: int, window_end_ms: int,
    ) -> bool:
        """Incremental telemetry slice for a stats run window (fire-and-forget, idempotent de-duplication).

        Aligned with the per-run finalization of mp4/raw-input: cut as soon as a run finalizes; the full finalization when the game exits
        remains the fallback (rounds from both overlap and are stored once; round selection prefers the best fit to the challenge window, see
        kovaak_run_store._select_external_telemetry_meta). Skipped when the game is absent
        (the full finalization on exit covers it). Any failure only goes to the log and diagnostics and never affects the main pipeline.
        """
        if not isinstance(run_id, int) or isinstance(run_id, bool):
            return False
        if run_id in self._run_cuts:
            self._record_run_cut_rejection("duplicate")
            return False
        if (self._session_dir is None or not self._game_present
                or not any(self._session_dir.glob(_RAW_GLOB))):
            if self._session_dir is None:
                reason = "session_missing"
            elif not self._game_present:
                reason = "game_absent"
            else:
                reason = "no_session_outputs"
                attach_denied = ",".join(
                    f"{role}:{cause}"
                    for role, cause in sorted(self._attach_causes().items())
                )
                if attach_denied:
                    self._run_cut_rejection_details[reason] = attach_denied
                else:
                    self._run_cut_rejection_details.pop(reason, None)
            self._record_run_cut_rejection(reason)
            self._report_cut_state(run_id, "rejected", reason)
            return False
        try:
            (self._session_dir / "cuts").mkdir(exist_ok=True)
        except OSError as error:
            self._last_error = f"cut_staging_unavailable: {error}"
            self._record_run_cut_rejection("cut_staging_unavailable")
            self._report_cut_state(run_id, "rejected", "cut_staging_unavailable")
            return False
        self._run_cuts[run_id] = "pending"
        self._report_cut_state(run_id, "accepted")
        event = threading.Event()
        with _RUN_CUT_LOCK:
            _RUN_CUT_EVENTS[run_id] = event
        try:
            thread = threading.Thread(
                target=self._cut_run_window,
                args=(run_id, int(window_start_ms), int(window_end_ms), event),
                name=f"telemetry-cut-run{run_id}", daemon=True,
            )
            thread.start()
        except Exception as error:
            self._run_cuts[run_id] = "spawn_failed"
            self._last_error = f"cut_spawn_failed: {error}"
            self._record_run_cut_rejection("cut_spawn_failed")
            self._report_cut_state(run_id, "failed", f"cut_spawn_failed: {error}")
            with _RUN_CUT_LOCK:
                _RUN_CUT_EVENTS.pop(run_id, None)
            event.set()
            log.exception("telemetry run cut thread spawn failed run=%s", run_id)
            return False
        return True

    def _cut_run_window(
        self, run_id: int, window_start_ms: int, window_end_ms: int,
        event: threading.Event,
    ) -> None:
        _lower_current_thread_priority()
        outcome = "error"
        try:
            outcome = self._cut_run_window_inner(run_id, window_start_ms, window_end_ms)
        except Exception as error:
            self._last_error = f"run_cut_failed: {error}"
            log.exception("telemetry run cut failed run=%s", run_id)
        finally:
            self._run_cuts[run_id] = outcome
            self._report_cut_state(
                run_id, "ok" if outcome == "ok" else "failed",
                None if outcome == "ok" else str(outcome),
            )
            self._last_cut = {
                "run_id": run_id,
                "finished_epoch_s": time.time(),
                "outcome": outcome,
                "freeze_ms": self._last_cut_freeze_ms,
            }
            self._persist_diagnostics()
            with _RUN_CUT_LOCK:
                _RUN_CUT_EVENTS.pop(run_id, None)
            event.set()
        if outcome == "ok":
            log.info(
                "telemetry run cut landed run=%s window=[%s,%s] freeze_ms=%.1f",
                run_id, window_start_ms, window_end_ms,
                self._last_cut_freeze_ms or 0.0,
            )

    def _cut_run_window_inner(
        self, run_id: int, window_start_ms: int, window_end_ms: int,
    ) -> str:
        session_dir = self._session_dir
        assert session_dir is not None
        cut_id = f"cut-run{run_id}-{int(time.time() * 1000)}"
        frozen_dir = session_dir / "cuts" / cut_id
        cut_dir = self.cleaned_root / _INCR_SUBDIR / cut_id
        frozen_dir.mkdir(parents=True, exist_ok=True)
        cut_dir.mkdir(parents=True, exist_ok=True)
        lo = window_start_ms / 1000.0 - _CUT_PRE_MARGIN_S
        hi = window_end_ms / 1000.0 + _CUT_POST_MARGIN_S
        input_lo = lo - _CUT_INPUT_EXTRA_MARGIN_S
        input_hi = hi + _CUT_INPUT_EXTRA_MARGIN_S

        frozen_targets: list[Path] = []
        freeze_t0 = time.perf_counter()
        for raw in sorted(session_dir.glob(_RAW_GLOB)):
            dst = frozen_dir / raw.name
            if _freeze_windowed_jsonl(raw, dst, "target", lo, hi) > 0:
                frozen_targets.append(dst)
        if not frozen_targets:
            return "no_target_data"

        frozen_camera = None
        for camera in sorted(session_dir.glob(_CAMERA_GLOB), key=lambda p: p.name):
            dst = frozen_dir / camera.name
            if _freeze_windowed_jsonl(
                    camera, dst, "camera", lo, hi, count_event="cam") > 0:
                frozen_camera = dst
                break
        input_log = session_dir / _INPUT_NAME
        frozen_input = None
        if input_log.is_file():
            dst = frozen_dir / _INPUT_NAME
            if _freeze_windowed_jsonl(input_log, dst, "input", input_lo, input_hi) > 0:
                frozen_input = dst
        self._last_cut_freeze_ms = (time.perf_counter() - freeze_t0) * 1000.0

        with self._cut_finalize_runner(bundle=frozen_camera is not None and frozen_input is not None) as step:
            outcome = step(
                self._child_argv("cleaner.py")
                + [str(f) for f in frozen_targets]
                + ["--outdir", str(cut_dir),
                   "--epoch-min", repr(lo), "--epoch-max", repr(hi),
                   "--carryover-pre-margin", repr(_CUT_PRE_MARGIN_S)],
                label="cleaner.py",
            )
            if outcome != "ok":
                return f"cleaner_{outcome}"
            index_path = cut_dir / "rounds_index.json"
            if not index_path.is_file():
                return "cleaner_no_index"
            try:
                index = json.loads(index_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return "cut_index_unreadable"
            rounds_by_stem = {
                str(source.get("source", "")): source.get("rounds") or []
                for source in index.get("sources", []) or []
                if isinstance(source, dict)
            }
            merged_any = False
            for target in frozen_targets:
                stem = target.stem
                if not rounds_by_stem.get(f"{stem}.jsonl"):
                    continue
                if frozen_camera is None or frozen_input is None:
                    continue
                merge_outcome = step(
                    self._child_argv("merge_channels.py") + [
                        "--round-dir", str(cut_dir / stem),
                        "--camera", str(frozen_camera),
                        "--input", str(frozen_input),
                        "--year", str(_recording_year(session_dir, session_dir / target.name)),
                    ],
                    label="merge_channels.py",
                )
                merged_any = merged_any or merge_outcome == "ok"
        _remove_tree_quietly(frozen_dir)
        any_rounds = any(
            rounds_by_stem.get(f"{t.stem}.jsonl") for t in frozen_targets
        )
        if not any_rounds:
            return "no_rounds"
        return "ok" if merged_any else "merge_unavailable"

    def _spawn_session(self) -> bool:
        session_dir = self.sessions_root / datetime.now().strftime("session-%y%m%d-%H%M%S")
        try:
            session_dir.mkdir(parents=True)
        except OSError as error:
            self._last_error = f"session_mkdir_failed: {error}"
            return False
        spawned: dict[str, subprocess.Popen] = {}
        try:
            for role in ("target", "camera", "input"):
                spawned[role] = self._spawn_process(
                    self._child_command(role, session_dir),
                    session_dir=session_dir, role=role,
                )
        except OSError as error:
            self._last_error = f"spawn_failed: {error}"
            for child in spawned.values():
                self._terminate_process(child)
            return False
        self._children = spawned
        self._dead_children = set()
        self._child_log_tails = {}
        self._restart_epochs = []
        self._restart_exhausted = False
        self._last_restart = None
        self._session_dir = session_dir
        self._write_pids_file()
        log.info(
            "telemetry capture session started dir=%s pids=%s",
            session_dir.name, {role: child.pid for role, child in spawned.items()},
        )
        return True

    def _child_command(self, role: str, session_dir: Path) -> list[str]:
        """Fixed argv of one channel's capture child (the first launch and the restart after death share this assembly)."""
        if role == "target":
            return self._child_argv("target_poll2.py") + [
                "--run", "--wait", "--out-dir", str(session_dir),
            ]
        if role == "camera":
            return self._child_argv("camera_probe.py") + [
                "--run", "--wait", "--out-dir", str(session_dir),
            ]
        if role == "input":
            # All-application mouse input, gated on KovaaK's inside input_logger
            # (see the privacy disclosure above DISABLE_ENV).
            return self._child_argv("input_logger.py") + [
                str(session_dir / _INPUT_NAME),
            ]
        raise ValueError(f"unknown capture role: {role}")

    def _spawn_process(
        self, argv: list[str], session_dir: Path, role: str,
    ) -> subprocess.Popen:
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        if os.name == "nt":
            flags |= subprocess.BELOW_NORMAL_PRIORITY_CLASS
        child_env = dict(os.environ,
                         AIMING_COOKIE_OFFSETS_CACHE=str(config.DATA_ROOT / "offsets.local.json"),
                         PYTHONIOENCODING="utf-8",
                         PYTHONUNBUFFERED="1")
        try:
            log_stream = (session_dir / f"{role}.log").open("a", encoding="utf-8")
        except OSError as error:
            log.warning(
                "telemetry capture role log unavailable role=%s (%s); "
                "falling back to DEVNULL", role, error,
            )
            log_stream = None
        try:
            return subprocess.Popen(  # noqa: S603 - argv is assembled by this module from fixed parts
                argv,
                cwd=str(self.scripts_dir),
                env=child_env,
                stdin=subprocess.DEVNULL,
                stdout=log_stream if log_stream is not None else subprocess.DEVNULL,
                stderr=log_stream if log_stream is not None else subprocess.DEVNULL,
                creationflags=flags,
            )
        finally:
            if log_stream is not None:
                log_stream.close()

    def _child_argv(self, script_name: str) -> list[str]:
        if getattr(sys, "frozen", False):
            return [sys.executable, "--telemetry-child", script_name]
        return [sys.executable, str(self.scripts_dir / script_name)]

    def _terminate_children(self) -> None:
        for child in self._children.values():
            self._terminate_process(child)
        self._children = {}

    @staticmethod
    def _terminate_process(child: subprocess.Popen) -> None:
        if child.poll() is not None:
            return
        child.terminate()
        try:
            child.wait(timeout=_TERMINATE_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            child.kill()
            try:
                child.wait(timeout=_TERMINATE_TIMEOUT_SECONDS)
            except subprocess.TimeoutExpired:
                log.warning("telemetry capture child pid=%s unkillable", child.pid)

    def _write_pids_file(self) -> None:
        if self._session_dir is None:
            return
        entries = {}
        for role, child in self._children.items():
            creation = None
            try:
                creation = _filetime_of(int(child._handle))  # noqa: SLF001 - ctypes handle
            except Exception:
                creation = None
            entries[role] = {"pid": child.pid, "ctime": creation}
        _atomic_write_json(self._session_dir / _PIDS_FILE, entries)

    def _sweep_finished_sessions(self) -> None:
        """Reclaim old sessions: kill orphaned capture processes first (pid + creation time must both match), then finish their finalization."""
        try:
            dirs = [d for d in self.sessions_root.iterdir() if d.is_dir()]
        except OSError:
            return
        for old_dir in dirs:
            self._kill_orphans(old_dir)
        for old_dir in dirs:
            if old_dir == self._session_dir:
                continue
            if any(old_dir.glob(_RAW_GLOB)):
                try:
                    self._finalize_dir(old_dir)
                except Exception:
                    log.exception("telemetry capture sweep finalize failed dir=%s", old_dir.name)

    def _kill_orphans(self, session_dir: Path) -> None:
        pids_path = session_dir / _PIDS_FILE
        if os.name != "nt" or not pids_path.is_file():
            return
        try:
            entries = json.loads(pids_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        kernel32 = ctypes.windll.kernel32
        for role, entry in entries.items():
            try:
                pid = int(entry["pid"])
                ctime = int(entry["ctime"])
            except (KeyError, TypeError, ValueError):
                continue
            if ctime <= 0:
                continue
            handle = kernel32.OpenProcess(0x0001 | 0x0800, False, pid)
            if not handle:
                continue
            try:
                if _filetime_of(handle) == ctime:
                    kernel32.TerminateProcess(handle, 1)
                    log.info("telemetry capture orphan terminated role=%s pid=%s", role, pid)
            finally:
                kernel32.CloseHandle(handle)

    def _finalize_dir(self, session_dir: Path | None) -> None:
        if session_dir is None:
            return
        raw_files = sorted(session_dir.glob(_RAW_GLOB))
        if not raw_files:
            return
        camera = _latest_by_name(session_dir.glob(_CAMERA_GLOB))
        input_log = session_dir / _INPUT_NAME
        use_sidecars = camera is not None and input_log.is_file()
        processed_dir = session_dir / _PROCESSED_SUBDIR
        processed_dir.mkdir(exist_ok=True)
        results: dict[str, str] = {}
        merge_status: dict[str, str] = {}
        outcome = self._run_finalize_step(
            self._child_argv("cleaner.py") + [
                str(f) for f in raw_files
            ] + ["--outdir", str(self.cleaned_root)],
            label="cleaner.py",
        )
        index_path = self.cleaned_root / "rounds_index.json"
        if outcome != "ok" or not index_path.is_file():
            for target_file in raw_files:
                results[target_file.stem] = f"cleaner_{outcome}"
            self._last_finalize = {
                "finished_epoch_s": time.time(),
                "session": session_dir.name,
                "sidecars": use_sidecars,
                "merge": merge_status,
                "results": results,
            }
            return
        for target_file in raw_files:
            stem = target_file.stem
            round_dir = self.cleaned_root / stem
            if use_sidecars:
                outcome = self._run_finalize_step(
                    self._child_argv("merge_channels.py") + [
                        "--round-dir", str(round_dir),
                        "--camera", str(camera),
                        "--input", str(input_log),
                        "--year", str(_recording_year(session_dir, target_file)),
                    ],
                    label="merge_channels.py",
                )
                merge_status[stem] = "ok" if outcome == "ok" else outcome
            else:
                merge_status[stem] = "skipped_missing_channels"
            results[stem] = "ok"
            try:
                os.replace(target_file, processed_dir / target_file.name)
            except OSError as error:
                self._last_error = f"archive_pending: {error}"
                results[stem] = "ok_archive_pending"
        self._last_finalize = {
            "finished_epoch_s": time.time(),
            "session": session_dir.name,
            "sidecars": use_sidecars,
            "merge": merge_status,
            "results": results,
        }
        log.info(
            "telemetry capture finalize session=%s results=%s merge=%s",
            session_dir.name, results, merge_status,
        )

    @contextmanager
    def _cut_finalize_runner(self, *, bundle: bool):
        if not bundle or "_run_finalize_step" in vars(self):
            yield self._run_finalize_step
            return

        command = [sys.executable]
        if not getattr(sys, "frozen", False):
            command.append(str(Path(__file__).resolve().parents[2] / "scripts/desktop-runtime-entry.py"))
        command.extend(["--telemetry-child", "finalize_bundle"])
        try:
            child = subprocess.Popen(
                command, cwd=self.scripts_dir, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                text=True, encoding="utf-8", creationflags=_finalize_creation_flags(),
            )
        except OSError as error:
            log.warning("could not start finalize bundle, using separate steps: %s", error)
            yield self._run_finalize_step
            return

        with child, concurrent.futures.ThreadPoolExecutor(max_workers=1) as reader:
            def step(argv, *, label):
                if child.poll() is not None:
                    return self._run_finalize_step(argv, label=label)
                args = argv[len(self._child_argv(label)):]
                try:
                    child.stdin.write(json.dumps([label, args]) + "\n")
                    child.stdin.flush()
                    line = reader.submit(child.stdout.readline).result(_FINALIZE_TIMEOUT_SECONDS)
                    if not line:
                        rc = child.wait(timeout=_TERMINATE_TIMEOUT_SECONDS)
                        if rc:
                            return self._finalize_result(label, subprocess.CompletedProcess(argv, rc, "", ""))
                        raise OSError(f"finalize bundle exited before {label} receipt")
                    rc, out, err = json.loads(line)
                except (OSError, ValueError, TimeoutError, subprocess.TimeoutExpired) as error:
                    child.kill()
                    child.wait()
                    cause = f"{label} timeout after {_FINALIZE_TIMEOUT_SECONDS}s" if isinstance(error, TimeoutError) else str(error)
                    self._last_error = f"finalize_step_failed: {cause}"
                    return "error"
                return self._finalize_result(label, subprocess.CompletedProcess(argv, rc, out, err))

            try:
                yield step
            finally:
                child.stdin.close()
                if child.poll() is None:
                    try:
                        child.wait(timeout=_TERMINATE_TIMEOUT_SECONDS)
                    except subprocess.TimeoutExpired:
                        child.kill()

    def _run_finalize_step(self, argv: list[str], *, label: str) -> str:
        """Run one finalize step as a child process; stdout/stderr go to the session's finalize.log; failures fold into the return code."""
        try:
            completed = subprocess.run(  # noqa: S603 - argv is assembled by this module from fixed parts
                argv,
                cwd=str(self.scripts_dir),
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=_FINALIZE_TIMEOUT_SECONDS,
                creationflags=_finalize_creation_flags(),
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            self._last_error = f"finalize_step_failed: {error}"
            return "error"
        return self._finalize_result(label, completed)

    def _finalize_result(self, label: str, completed: subprocess.CompletedProcess) -> str:
        self._append_finalize_log(label, completed)
        if completed.returncode != 0:
            self._last_error = f"finalize_step_exit={completed.returncode}"
            return f"exit_{completed.returncode}"
        return "ok"

    def _append_finalize_log(self, label: str, completed: subprocess.CompletedProcess) -> None:
        if self._session_dir is None:
            return
        log_path = self._session_dir / "finalize.log"
        try:
            with log_path.open("a", encoding="utf-8") as stream:
                stream.write(f"===== {label} exit={completed.returncode}\n")
                if completed.stdout:
                    stream.write(completed.stdout[-8000:])
                if completed.stderr:
                    stream.write(completed.stderr[-8000:])
        except OSError:
            pass

    def _persist_diagnostics(self) -> None:
        snapshot = self.diagnostics()
        snapshot.pop("session", None)
        try:
            file_store.write_json("diagnostics/telemetry-capture.json", snapshot)
        except Exception:
            log.exception("telemetry capture diagnostics write failed")


def _finalize_creation_flags() -> int:
    if os.name == "nt":
        return subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS
    return 0


def _lower_current_thread_priority() -> None:
    """Lower the current thread to BELOW_NORMAL ([perf 2026-10-06 A] the cut thread yields to the foreground game).

    A failure is only logged at debug level and never blocks — lowering the priority is an optimization, not a correctness dependency.
    """
    try:
        ok = ctypes.windll.kernel32.SetThreadPriority(
            ctypes.c_void_p(-2), -1)
    except Exception as error:  # noqa: BLE001 - never blocks on non-Windows or missing ctypes
        log.debug("telemetry cut thread SetThreadPriority unavailable: %s", error)
        return
    if not ok:
        log.debug("telemetry cut thread SetThreadPriority returned false")


def _latest_by_name(paths) -> Path | None:
    ordered = sorted(paths, key=lambda p: p.name)
    return ordered[-1] if ordered else None


def _read_log_tail(path: Path, max_chars: int = _CHILD_LOG_TAIL_CHARS) -> str | None:
    """Read the last ≤max_chars characters of {role}.log; None when unavailable (no file / read failure).

    Reads bytes backwards from the end (utf-8 is at most 4B per character); if the start splits a multi-byte character,
    errors="replace" absorbs it as one replacement character."""
    try:
        with path.open("rb") as stream:
            size = stream.seek(0, os.SEEK_END)
            stream.seek(max(0, size - max_chars * 4))
            data = stream.read()
    except OSError:
        return None
    text = data.decode("utf-8", errors="replace")
    return text[-max_chars:] if text else None


def _scan_attach_causes(tails: dict[str, str] | None) -> dict[str, str]:
    """[fix root cause B 2026-10-06] Extract each role's last known cause= code from the child log tails.

    Stateless and bounded (the input is _read_log_tail's tail text, computed on demand for diagnostics). Only
    open_process_denied / open_process_failed are recognized: unknown codes are not collected, and roles without a token
    are absent — no attribution is invented (aligned with the frontend contract "unknown codes are shown verbatim").
    """
    causes: dict[str, str] = {}
    for role, tail in (tails or {}).items():
        tokens = _ATTACH_CAUSE_RE.findall(tail)
        if tokens and tokens[-1] in _KNOWN_ATTACH_CAUSES:
            causes[role] = tokens[-1]
    return causes


class _FreezeState:
    """Bookkeeping for incremental window-cut reads of one capture file (process-level in-memory state; offsets are not persisted).

    Service restart / data directory change → empty dict / different keys → a natural full first scan; no cross-process state.
    """

    __slots__ = ("channel", "offset", "safe_epoch", "clock_lines", "anchor",
                 "first_delta", "poisoned")

    def __init__(self, channel: str) -> None:
        self.channel = channel
        self.offset = 0
        self.safe_epoch: float | None = None
        self.clock_lines: list[tuple[int, str]] = []
        self.anchor: float | None = None
        self.first_delta: float | None = None
        self.poisoned = False

    def reset(self, channel: str) -> None:
        self.channel = channel
        self.offset = 0
        self.safe_epoch = None
        self.clock_lines = []
        self.anchor = None
        self.first_delta = None


_FREEZE_LOCK = threading.Lock()
_FREEZE_STATE: dict[Path, _FreezeState] = {}
_FREEZE_FULL_SCAN_FALLBACKS = 0


def _freeze_full_scan_fallbacks() -> int:
    return _FREEZE_FULL_SCAN_FALLBACKS


def _freeze_safe_epoch_threshold(channel: str, hi_epoch_s: float) -> float:
    """Criterion for advancing the offset after this run's cut: only up to where the first data line has epoch ≥ the threshold.

    As long as the next run's window lo is not earlier than this threshold (otherwise the guard falls back to a full scan), every line it
    needs lies after the recorded position. target/camera use "this run's end" (hi without the post margin); input additionally
    subtracts the extra margin — the effect is symmetric for both channels: when the next run's stats start is ≤10s after this run's end
    it falls back to a full scan (observable, see _FREEZE_FULL_SCAN_FALLBACKS).
    """
    threshold = hi_epoch_s - _CUT_POST_MARGIN_S
    if channel == "input":
        threshold -= _CUT_INPUT_EXTRA_MARGIN_S
    return threshold


def _freeze_windowed_jsonl(
    src: Path, dst: Path, channel: str, lo_epoch_s: float, hi_epoch_s: float,
    *, count_event: str | None = None,
) -> int:
    """Freeze a JSONL that a capture process is still appending to into a copy, by absolute epoch window.

    Per-channel anchor conventions (FORMAT §2.4-5): for target/camera the t of the first clock_map line is the epoch anchor,
    frame epoch = anchor + t; input's clock_map carries t/t_unix (delta = t_unix - t; repeated
    occurrences serve drift monitoring), event epoch ≈ t + the first delta (drift is in milliseconds, far below the cut
    margins). Anchor lines are always kept; a torn trailing line (half written) is dropped. Returns the number of kept records.

    [perf 2026-10-06 C] Incremental read: per-file bookkeeping (_FREEZE_STATE) resumes from the last safe advance point,
    clock_map lines are re-emitted in order from the cache, and the output is byte-identical to a full re-read. The offset only
    advances to "the first data line with epoch ≥ this run's end (input: minus the extra margin)"; a torn
    half line is re-read next time (= equivalent to the current behavior). count_event returns the number of window data lines for the given event.
    Full-scan fallbacks (all observable, counted in the diagnostics'
    freeze_full_scan_fallbacks): first sight of the file (a normal first scan, not counted), a new window lo
    earlier than the recorded safe_epoch (out-of-order stats/replay), a truncated file, a poisoned file (a complete
    bad line — the full read breaks there and never reaches anything after it, the incremental read must never skip past it, so within this session
    it always falls back to a full scan).
    """
    global _FREEZE_FULL_SCAN_FALLBACKS
    key = Path(src)
    kept = 0
    threshold = _freeze_safe_epoch_threshold(channel, hi_epoch_s)
    with _FREEZE_LOCK:
        state = _FREEZE_STATE.get(key)
        use_incremental = bool(
            state is not None
            and not state.poisoned
            and state.channel == channel
            and state.safe_epoch is not None
            and lo_epoch_s >= state.safe_epoch
        )
        if state is None:
            state = _FreezeState(channel)
            _FREEZE_STATE[key] = state
        elif not use_incremental and state.safe_epoch is not None:
            _FREEZE_FULL_SCAN_FALLBACKS += 1
            if not state.poisoned:
                log.warning(
                    "telemetry freeze full-scan fallback path=%s lo=%s "
                    "safe_epoch=%s poisoned=%s",
                    key.name, lo_epoch_s, state.safe_epoch, state.poisoned,
                )
        if not use_incremental:
            state.reset(channel)
        start = state.offset if use_incremental else 0
        try:
            if key.stat().st_size < start:
                _FREEZE_FULL_SCAN_FALLBACKS += 1
                log.warning(
                    "telemetry freeze truncated-file fallback path=%s", key.name)
                state.reset(channel)
                use_incremental = False
                start = 0
        except OSError:
            return 0
        threshold_pos: int | None = None
        last_nl = start
        pos = start
        try:
            with key.open("rb") as source, \
                    dst.open("w", encoding="utf-8") as target:
                if use_incremental:
                    state.clock_lines = [
                        e for e in state.clock_lines if e[0] < start]
                    for _line_pos, stripped in state.clock_lines:
                        target.write(stripped + "\n")
                        if count_event is None or count_event == "clock_map":
                            kept += 1
                source.seek(start)
                for raw_line in source:
                    line_start = pos
                    pos += len(raw_line)
                    complete = raw_line.endswith(b"\n")
                    stripped = raw_line.decode("utf-8", errors="replace").strip()
                    if not stripped:
                        if complete:
                            last_nl = pos
                        continue
                    try:
                        record = json.loads(stripped)
                    except ValueError:
                        if complete:
                            if not state.poisoned:
                                state.poisoned = True
                                log.warning(
                                    "telemetry freeze poisoned file "
                                    "(complete bad line) path=%s", key.name)
                        break
                    if not isinstance(record, dict):
                        if complete:
                            last_nl = pos
                        continue
                    try:
                        ev = record.get("ev")
                        if channel == "input":
                            if ev == "clock_map":
                                if state.first_delta is None:
                                    state.first_delta = (
                                        float(record["t_unix"]) - float(record["t"])
                                    )
                                state.clock_lines.append((line_start, stripped))
                                target.write(stripped + "\n")
                                if count_event is None or count_event == ev:
                                    kept += 1
                                if complete:
                                    last_nl = pos
                                continue
                            if ev != "m":
                                if complete:
                                    last_nl = pos
                                continue
                            base = state.first_delta
                        elif channel in {"target", "camera"}:
                            if ev == "clock_map":
                                if state.anchor is None:
                                    state.anchor = float(record["t"])
                                state.clock_lines.append((line_start, stripped))
                                target.write(stripped + "\n")
                                if count_event is None or count_event == ev:
                                    kept += 1
                                if complete:
                                    last_nl = pos
                                continue
                            if channel == "target" and ev not in (
                                    None, "frame", "death", "flag"):
                                if complete:
                                    last_nl = pos
                                continue
                            if channel == "camera" and ev != "cam":
                                if complete:
                                    last_nl = pos
                                continue
                            base = state.anchor
                        else:
                            if complete:
                                last_nl = pos
                            continue
                        epoch = None
                        if base is not None:
                            epoch = base + float(record["t"])
                            if lo_epoch_s <= epoch <= hi_epoch_s:
                                target.write(stripped + "\n")
                                if count_event is None or count_event == ev:
                                    kept += 1
                        if complete:
                            last_nl = pos
                            if epoch is not None and threshold_pos is None \
                                    and epoch >= threshold:
                                threshold_pos = line_start
                    except (KeyError, TypeError, ValueError):
                        if complete:
                            last_nl = pos
                        continue
        except OSError:
            return kept
        state.offset = threshold_pos if threshold_pos is not None else last_nl
        state.safe_epoch = threshold
        return kept


def _remove_tree_quietly(path: Path) -> None:
    import shutil

    try:
        shutil.rmtree(path, ignore_errors=True)
    except Exception:  # noqa: BLE001 - a cleanup failure does not affect the outputs
        pass


def _atomic_write_json(path: Path, payload: object) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)
