"""Automatically enable KovaaK's stats export (Challenge Completion) at desktop startup.

Aiming Cookie's data ingestion depends on KovaaK writing a stats CSV + .perf file to
disk after every run; that is controlled by two keys in PUS
(PrimaryUserSettings.json, located in <install root>/FPSAimTrainer/Saved/SaveGames/):
SaveStatistics=true + StatsExportLevel=1 (Challenge Completion). If the user has not
turned it on, History stays empty forever — so this module enables it automatically
as a safety net at moments such as watcher startup (Diandian's call: just turn it on
for the user).

All injection semantics come from the vendored kovaaks_settings_inject.py in the same
directory (source: the Desktop/FPSAimTrainer repository's analysis/migration_tool/, a
zero-dependency single file; it brings its own game-process detection, pre-write
backup, atomic write + lossless-structure assertion, and idempotent no-op). This
module is only a thin wrapper:

- every failure is fail-soft (never blocks/interrupts AC startup); the result and the
  reason go to backend.log;
- when the game is not running, write directly (the injector brings backup + atomic
  write + idempotent no-op);
- when the game is running and PUS is not at target, hard-restart KovaaK (Diandian's
  call: kill the game process → write PUS → relaunch, no confirmation dialog). During
  a session and on exit the game writes the whole file back from in-memory values, so
  the game has to exit before we write; we cannot write while the process is alive;
- skip when PUS does not exist (not installed / never started) or lacks the target
  keys (cross-version PUS);
- stdout is captured throughout: in the desktop runtime stdout is Tauri's ready
  protocol channel, so the injector's print output always goes to the log and must
  never leak.

Process detection/kill/relaunch for the hard restart all go through this module's
injectable seams (``_find_game_processes`` / ``_kill_game_processes`` /
``_launch_kovaak``), so tests never touch real processes; the process-name source is
the same as the injector's ``find_game_processes`` (FPSAimTrainer prefix), and only
the game's own processes are killed. A restart opens a backoff window: if a re-check
within N minutes finds the settings still wrong, only log and never restart a second
time, to prevent a "cannot write → restart over and over" loop.
"""

from __future__ import annotations

import contextlib
import io
import logging
import os
import subprocess
import threading
import time
from pathlib import Path

from . import kovaaks_settings_inject as injector

log = logging.getLogger(__name__)

# Target values for the two keys, consistent with kovaaks_settings_inject.PRESET_AIMINGCOOKIE.
_TARGET_BOOLEAN_KEY = "EBooleanSettingId::SaveStatistics"
_TARGET_INTEGER_KEY = "EIntegerSettingId::StatsExportLevel"
_TARGET_EXPORT_LEVEL = 1  # Challenge Completion (None=0, or Reset=2, Always=3)

_SAVEGAMES_RELATIVE = Path("FPSAimTrainer") / "Saved" / "SaveGames"

# Result categories (used by callers and logs; kept as flat strings so backend.log is easy to grep).
RESULT_ALREADY_OK = "already_ok"                    # both keys already at target, nothing written
RESULT_FIXED = "fixed"                              # fixed by this injection (written + backed up)
RESULT_HARD_RESTARTED = "hard_restarted"            # game was running: kill/write/relaunch done
RESULT_RESTART_BACKOFF = "restart_backoff"          # inside the backoff window, second restart suppressed
RESULT_RESTART_FAILED = "restart_failed"            # kill or relaunch failed (fail-soft)
RESULT_SKIPPED_GAME_RUNNING = "skipped_game_running"  # KovaaK running, skipped without a hard restart
RESULT_FILE_MISSING = "file_missing"                # PUS does not exist
RESULT_KEYS_MISSING = "keys_missing"                # PUS lacks the target keys (cross-version)
RESULT_NO_INSTALL = "no_install"                    # KovaaK install root could not be located
RESULT_ERROR = "error"

# Hard-restart parameters.
_HARD_RESTART_BACKOFF_SECONDS = 120.0   # no second hard restart within N seconds of a restart (prevents a loop)
_GAME_EXIT_TIMEOUT_SECONDS = 10.0       # upper bound for waiting until the killed game has fully exited and flushed
_GAME_EXIT_POLL_SECONDS = 0.5
# Steam app ID (KovaaK's); matches backend.config._STEAM_APP_ID and is used only for
# the steam:// deep-link fallback when the exe is missing.
_STEAM_APP_ID = "824270"

# Time of the most recent hard restart (time.monotonic); None = this process has not hard-restarted yet.
_restart_state_lock = threading.Lock()
_last_hard_restart_monotonic: float | None = None


def _pus_path(install_root: Path) -> Path:
    return install_root / _SAVEGAMES_RELATIVE / injector.PUS_NAME


def _at_target(pus_path: Path) -> tuple[bool, bool, bool]:
    """Return (at target, SaveStatistics key present, StatsExportLevel key present)."""
    text, _ = injector.read_text(pus_path)
    data = injector.parse_pus(text)
    booleans = data.get("booleanSettings", {})
    integers = data.get("integerSettings", {})
    save_ok = booleans.get(_TARGET_BOOLEAN_KEY) is True
    level_ok = integers.get(_TARGET_INTEGER_KEY) == _TARGET_EXPORT_LEVEL
    return (save_ok and level_ok), _TARGET_BOOLEAN_KEY in booleans, (
        _TARGET_INTEGER_KEY in integers
    )


def _run_injector(savegames_parent: Path) -> None:
    """Inject with the aimingcookie preset (stdout captured, the injector's SystemExit semantics mapped)."""
    output = io.StringIO()
    try:
        with contextlib.redirect_stdout(output):
            injector.run([
                "--preset", "aimingcookie",
                "--install", str(savegames_parent),
            ])
    except SystemExit as exit_error:
        # Injector convention: exit 2 = write refused because the game is running (the
        # game can still start in a narrow window after this wrapper's pre-check; it is
        # treated as the same kind of skip); any other non-zero exit is an error.
        if exit_error.code == 2:
            raise _GameRunningError(output.getvalue()) from exit_error
        raise InjectorError(exit_error.code, output.getvalue()) from exit_error
    log.info(
        "KovaaK stats export enabled (SaveStatistics=true, StatsExportLevel=%d "
        "Challenge Completion); injector: %s",
        _TARGET_EXPORT_LEVEL,
        " | ".join(output.getvalue().splitlines()),
    )


# ---------------------------------------------------------------------------
# Hard-restart seams (injectable/mockable; process-name semantics shared with the injector's find_game_processes)
# ---------------------------------------------------------------------------


def _find_game_processes() -> list[tuple[int, str]]:
    """The game's own processes; same source as the injector (FPSAimTrainer prefix)."""
    return injector.find_game_processes()


def _kill_game_processes(processes: list[tuple[int, str]]) -> None:
    """Kill only the game's own processes (by PID; no /T, so child processes and other programs are untouched).

    taskkill is the Windows built-in command, launched by its absolute System32 path so
    that a taskkill.exe planted on PATH or in the working directory is never run in its
    place. Failures do not raise; ``_wait_for_game_exit`` re-checks that the game
    really exited (if it is still alive, this write is aborted).
    """
    for pid, name in processes:
        if not isinstance(pid, int) or pid <= 0:
            continue
        try:
            subprocess.run(
                [r"C:\Windows\System32\taskkill.exe", "/F", "/PID", str(pid)],
                capture_output=True,
                timeout=20,
            )
        except (OSError, subprocess.SubprocessError):
            log.warning("KovaaK process kill failed: %s(PID %s)", name, pid)


def _wait_for_game_exit(timeout_seconds: float | None = None) -> bool:
    """Poll until every game process has exited; return False on timeout (the write must then be abandoned).

    The timeout defaults to the module constant, read at call time (so tests can override it).
    """
    if timeout_seconds is None:
        timeout_seconds = _GAME_EXIT_TIMEOUT_SECONDS
    deadline = time.monotonic() + timeout_seconds
    while True:
        if not _find_game_processes():
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(_GAME_EXIT_POLL_SECONDS)


def _launch_kovaak(install_root: Path) -> None:
    """Relaunch KovaaK: prefer starting FPSAimTrainer.exe under the install root directly.

    The install layout measured on this machine is ``<install_root>/FPSAimTrainer.exe``
    (the installdir of Steam appmanifest_824270); only when the exe is missing does it
    fall back to the steam:// deep link. os.startfile is Windows ShellExecute: it does
    not block and produces no stdout.
    """
    exe = Path(install_root) / "FPSAimTrainer.exe"
    try:
        if exe.is_file():
            os.startfile(str(exe))  # noqa: S606 - Windows ShellExecute
            return
        os.startfile("steam://rungameid/%s" % _STEAM_APP_ID)  # noqa: S606
    except OSError:
        log.warning("KovaaK relaunch failed for %s", exe, exc_info=True)


def _hard_restart_allowed(now: float) -> bool:
    with _restart_state_lock:
        last = _last_hard_restart_monotonic
    return last is None or (now - last) >= _HARD_RESTART_BACKOFF_SECONDS


def _note_hard_restart(now: float) -> None:
    """Record the time of this hard restart (recorded before acting; a failed kill still counts, so there is no tight loop)."""
    global _last_hard_restart_monotonic
    with _restart_state_lock:
        _last_hard_restart_monotonic = now


def _hard_restart_kovaak(
    install_root: Path,
    pus_path: Path,
    processes: list[tuple[int, str]],
) -> str:
    listing = ", ".join("%s(PID %s)" % (name, pid) for pid, name in processes)
    log.warning(
        "KovaaK stats export not enabled but the game is running (%s); "
        "hard-restarting KovaaK (kill -> write PUS -> relaunch)", listing,
    )
    _note_hard_restart(time.monotonic())
    try:
        _kill_game_processes(processes)
    except Exception:
        log.exception("KovaaK game process termination failed")
        return RESULT_RESTART_FAILED
    if not _wait_for_game_exit():
        log.warning(
            "KovaaK game process still alive after termination; aborting the "
            "stats export write (no settings touched)",
        )
        return RESULT_RESTART_FAILED
    try:
        # --install needs "the directory that contains Saved/SaveGames/", i.e. <install_root>/FPSAimTrainer.
        _run_injector(pus_path.parents[2])
    except _GameRunningError:
        log.warning(
            "KovaaK restarted while the stats export write was prepared; "
            "skipping the write.",
        )
        return RESULT_SKIPPED_GAME_RUNNING
    try:
        _launch_kovaak(install_root)
    except Exception:
        log.exception("KovaaK relaunch failed")
        return RESULT_RESTART_FAILED
    log.info(
        "KovaaK restarted and stats export enabled (SaveStatistics=true, "
        "StatsExportLevel=%d Challenge Completion)",
        _TARGET_EXPORT_LEVEL,
    )
    return RESULT_HARD_RESTARTED


def _ensure(install_root: Path | str | None) -> str:
    if install_root is None:
        log.info("KovaaK stats export check skipped: no install dir resolved")
        return RESULT_NO_INSTALL
    pus_path = _pus_path(Path(install_root))
    if not pus_path.is_file():
        log.info(
            "KovaaK stats export check skipped: %s not found (game not installed "
            "or never started)", pus_path,
        )
        return RESULT_FILE_MISSING
    try:
        at_target, has_boolean, has_integer = _at_target(pus_path)
    except FileNotFoundError:
        log.info("KovaaK stats export check skipped: %s disappeared", pus_path)
        return RESULT_FILE_MISSING
    except (OSError, ValueError):
        log.warning(
            "KovaaK stats export check skipped: %s is unreadable or not valid JSON",
            pus_path,
        )
        return RESULT_ERROR
    if at_target:
        log.info(
            "KovaaK stats export already enabled (SaveStatistics=true, "
            "StatsExportLevel=%d Challenge Completion)",
            _TARGET_EXPORT_LEVEL,
        )
        return RESULT_ALREADY_OK
    if not (has_boolean and has_integer):
        log.warning(
            "KovaaK stats export check skipped: %s lacks SaveStatistics/"
            "StatsExportLevel keys (unsupported PUS version); not writing new keys",
            pus_path,
        )
        return RESULT_KEYS_MISSING
    install = Path(install_root)
    processes = _find_game_processes()
    if processes:
        # Game running + settings not at target: hard restart (Diandian's call: whatever
        # the timing, no confirmation dialog). Inside the backoff window only log, to
        # avoid a "cannot write → restart over and over" loop.
        if not _hard_restart_allowed(time.monotonic()):
            log.warning(
                "KovaaK stats export not enabled and the game is running, but a "
                "hard restart happened within the last %.0fs; suppressing another "
                "restart (will not write while the game runs).",
                _HARD_RESTART_BACKOFF_SECONDS,
            )
            return RESULT_RESTART_BACKOFF
        return _hard_restart_kovaak(install, pus_path, processes)
    try:
        # --install needs "the directory that contains Saved/SaveGames/", i.e. <install_root>/FPSAimTrainer.
        _run_injector(pus_path.parents[2])
    except _GameRunningError:
        log.warning(
            "KovaaK started while the stats export write was prepared; "
            "skipping the write. Will retry on next app start.",
        )
        return RESULT_SKIPPED_GAME_RUNNING
    return RESULT_FIXED


class _GameRunningError(Exception):
    """The injector saw the game start within the narrow window and refused to write (internal mapping of SystemExit(2))."""


class InjectorError(Exception):
    """The injector exited on a validation/write failure (internal mapping of a SystemExit other than 2/0)."""


def ensure_kovaak_stats_export(install_root: Path | str | None) -> str:
    """Ensure SaveStatistics=true + StatsExportLevel=1 (Challenge Completion).

    Idempotent; never raises (every failure is folded into a result category and
    logged), so the desktop startup flow can call it in a thread. ``install_root`` is
    the KovaaK install root containing the ``FPSAimTrainer/`` subdirectory (the return
    value of ``config.resolve_kovaak_install_dir()``).
    """
    try:
        result = _ensure(install_root)
    except InjectorError as error:
        log.error("KovaaK stats export injection failed: %r", error)
        return RESULT_ERROR
    except Exception:
        log.exception("KovaaK stats export check failed unexpectedly")
        return RESULT_ERROR
    log.info("KovaaK stats export auto-enable result: %s", result)
    return result
