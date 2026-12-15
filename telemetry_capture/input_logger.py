# -*- coding: utf-8 -*-
"""input_logger.py — OS-level raw input recorder (route B, purely external, never touches the game process).

Windows Raw Input (WM_INPUT) records relative mouse motion and left/right button
down/up at ≥500Hz (in practice = the mouse report rate; gaming mice report at
1000Hz), with high-resolution QueryPerformanceCounter timestamps.
It registers RIDEV_INPUTSINK → input arrives even while the game is in the
foreground/fullscreen (no conflict with the game's own Raw Input registration:
Raw Input lets several windows receive the same device stream at the same time).

Privacy scope: RIDEV_INPUTSINK delivers mouse input from ALL applications, not only
the game. Capture is therefore gated on KovaaK's: the sink is registered only while
FPSAimTrainer-Win64-Shipping.exe is running (checked every 2s) and is removed as
soon as the game exits; the logger then waits for the next launch. input_log.jsonl
files older than 7 days are deleted at startup and after every capture period
(see cleanup_old_input_logs).

Output JSONL (~.jsonl):
  {"ev":"clock_map","qpc":..,"t":<perf_counter seconds>,"t_unix":<time.time()>}   # first line + every 10s
  {"ev":"m","t":..,"qpc":..,"dx":..,"dy":..,"btn":["L_down",..]}            # one line per input packet
Every capture period appends to the same file and starts with its own clock_map line.

Boundary (measured 2026-08-29): Raw Input only reports input streams from real
hardware devices; moves/clicks synthesized with SendInput produce no WM_INPUT (they
are visible to a WH_MOUSE_LL low-level hook, flagged LLMHF_INJECTED).
→ This recorder naturally records only real human hardware input, and it does not
affect or interfere with the game's own Raw Input registration (Raw Input lets
several windows receive the same device). With no real mouse activity, a --test
event count of 0 is expected.

Usage (every mode records only while KovaaK's is running):
    python input_logger.py out.jsonl            # record continuously, Ctrl+C to stop
    python input_logger.py --test               # 30-second self-test: print event rate statistics
    python input_logger.py --poll out.jsonl     # fallback: GetAsyncKeyState 500Hz polling
                                                #   (loses raw delta precision: uses GetCursorPos differences)
Alignment with target_poll2.py's time.time(): t_unix in the records is the
time.time() reference; convert with Δ = t_unix - t (perf_counter seconds), and
target_poll's t_direct = the line's t + Δ.
"""
import argparse
import ctypes
import ctypes.wintypes as wt
import json
import sys
import time
from pathlib import Path

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
u32 = ctypes.WinDLL("user32", use_last_error=True)
u32.DefWindowProcW.restype = ctypes.c_longlong
u32.DefWindowProcW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
u32.MsgWaitForMultipleObjectsEx.restype = wt.DWORD
u32.MsgWaitForMultipleObjectsEx.argtypes = [
    wt.DWORD, ctypes.c_void_p, wt.DWORD, wt.DWORD, wt.DWORD]
k32.CreateToolhelp32Snapshot.restype = wt.HANDLE
k32.CreateToolhelp32Snapshot.argtypes = [wt.DWORD, wt.DWORD]
k32.Process32FirstW.argtypes = [wt.HANDLE, ctypes.c_void_p]
k32.Process32NextW.argtypes = [wt.HANDLE, ctypes.c_void_p]
k32.CloseHandle.argtypes = [wt.HANDLE]

QPF = wt.LARGE_INTEGER()
k32.QueryPerformanceFrequency(ctypes.byref(QPF))
QPF = float(QPF.value)

# ---- Raw Input constants ----
WM_INPUT = 0x00FF
QS_ALLINPUT = 0x04FF             # includes QS_RAWINPUT: a queued WM_INPUT wakes the wait
RIDEV_REMOVE = 0x00000001
RIDEV_INPUTSINK = 0x00000100
RID_INPUT = 0x10000003
RAWINPUTHEADER_SIZE = 24          # x64: {DWORD dwType; DWORD dwSize; HANDLE hDev; WPARAM wp;}
MOUSE_MOVE_RELATIVE = 0
RI_MOUSE_LEFT_DOWN = 0x0001
RI_MOUSE_LEFT_UP = 0x0002
RI_MOUSE_RIGHT_DOWN = 0x0004
RI_MOUSE_RIGHT_UP = 0x0008
RI_MOUSE_MIDDLE_DOWN = 0x0010
RI_MOUSE_MIDDLE_UP = 0x0020
BTN_MAP = [(RI_MOUSE_LEFT_DOWN, "L_down"), (RI_MOUSE_LEFT_UP, "L_up"),
           (RI_MOUSE_RIGHT_DOWN, "R_down"), (RI_MOUSE_RIGHT_UP, "R_up"),
           (RI_MOUSE_MIDDLE_DOWN, "M_down"), (RI_MOUSE_MIDDLE_UP, "M_up")]

# RAWMOUSE offsets inside the buffer (x64): after the 24-byte header
OFF_FLAGS, OFF_BTN, OFF_X, OFF_Y = 24, 28, 36, 40

WND_CLASS_NAME = "ZCInputLoggerCls"

# ---- KovaaK's gate + retention ----
# RIDEV_INPUTSINK receives mouse input from every application, so the sink may only
# exist while the game runs. Detection uses a Toolhelp32 process snapshot (no child
# process spawned on every check).
KOVAAK_EXE = "FPSAimTrainer-Win64-Shipping.exe"
KOVAAK_POLL_S = 2.0
INPUT_LOG_NAME = "input_log.jsonl"
INPUT_LOG_MAX_AGE_S = 7 * 24 * 3600.0
TH32CS_SNAPPROCESS = 0x00000002
INVALID_HANDLE_VALUE = wt.HANDLE(-1).value
_KOVAAK_EXE_LOWER = KOVAAK_EXE.lower()


class RAWINPUTDEVICE(ctypes.Structure):
    _fields_ = [("usUsagePage", wt.USHORT), ("usUsage", wt.USHORT),
                ("dwFlags", wt.DWORD), ("hwndTarget", wt.HWND)]


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [("dwSize", wt.DWORD), ("cntUsage", wt.DWORD),
                ("th32ProcessID", wt.DWORD), ("th32DefaultHeapID", ctypes.c_size_t),
                ("th32ModuleID", wt.DWORD), ("cntThreads", wt.DWORD),
                ("th32ParentProcessID", wt.DWORD), ("pcPriClassBase", wt.LONG),
                ("dwFlags", wt.DWORD), ("szExeFile", wt.WCHAR * 260)]


def kovaak_running():
    """True while FPSAimTrainer-Win64-Shipping.exe is in the running process list.

    Fails closed: if no snapshot can be taken, the game counts as not running and
    nothing is captured.
    """
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if not snap or snap == INVALID_HANDLE_VALUE:
        return False
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(entry)
        ok = k32.Process32FirstW(snap, ctypes.byref(entry))
        while ok:
            if entry.szExeFile.lower() == _KOVAAK_EXE_LOWER:
                return True
            ok = k32.Process32NextW(snap, ctypes.byref(entry))
        return False
    finally:
        k32.CloseHandle(snap)


def wait_for_kovaak(deadline=None, game_running=kovaak_running):
    """Re-check every KOVAAK_POLL_S until the game runs.

    ``deadline`` is a perf_counter value (None = wait forever). Returns False when
    the deadline passes first.
    """
    announced = False
    while not game_running():
        now = time.perf_counter()
        if deadline is not None and now >= deadline:
            return False
        if not announced:
            print("[gate] waiting for %s (checking every %.0fs)"
                  % (KOVAAK_EXE, KOVAAK_POLL_S))
            announced = True
        pause = KOVAAK_POLL_S if deadline is None else min(KOVAAK_POLL_S, deadline - now)
        time.sleep(pause)
    return True


def cleanup_old_input_logs(path, max_age_s=INPUT_LOG_MAX_AGE_S, now=None):
    """Delete input_log.jsonl files whose mtime is older than ``max_age_s`` (7 days).

    Raw all-application mouse input is kept for at most a week. Scope: in the
    capture service layout (<sessions root>/session-YYMMDD-HHMMSS/input_log.jsonl)
    every ``session-*`` directory next to the one holding ``path``, including
    frozen cut copies (cuts/<id>/input_log.jsonl); otherwise only
    ``input_log.jsonl`` in the directory of ``path``. Files that cannot be removed
    (in use, already gone) are skipped. Returns the number of deleted files.
    """
    if not path:
        return 0
    session_dir = Path(path).resolve().parent
    if session_dir.name.startswith("session-"):
        candidates = [log_file
                      for directory in session_dir.parent.glob("session-*")
                      if directory.is_dir()
                      for log_file in directory.rglob(INPUT_LOG_NAME)]
    else:
        candidates = [session_dir / INPUT_LOG_NAME]
    cutoff = (time.time() if now is None else now) - max_age_s
    removed = 0
    for log_file in candidates:
        try:
            if log_file.stat().st_mtime < cutoff:
                log_file.unlink()
                removed += 1
        except OSError:
            continue
    if removed:
        print("[retention] deleted %d %s file(s) older than %.0f days"
              % (removed, INPUT_LOG_NAME, max_age_s / 86400.0))
    return removed


class Logger:
    def __init__(self, path=None):
        self.t0_perf = time.perf_counter()
        self.t0_unix = time.time()
        qpc = wt.LARGE_INTEGER()
        k32.QueryPerformanceCounter(ctypes.byref(qpc))
        self.t0_qpc = qpc.value
        self.lines = []
        self.n_move = 0
        self.n_btn = 0
        self.last_map = 0.0
        self.path = path
        # Write-failure ledger (robustness audit P1-15): cause code for a zombie
        # channel (process alive, zero output). write_failures>0 = this logger's
        # channel is disabled.
        self.write_failures = 0
        self.write_error = None
        self.f = open(path, "a", encoding="utf-8") if path else None
        self.map_line()

    def now(self):
        qpc = wt.LARGE_INTEGER()
        k32.QueryPerformanceCounter(ctypes.byref(qpc))
        return qpc.value, qpc.value / QPF

    def map_line(self, force=False):
        qpc, perf = self.now()
        self.last_map = perf
        rec = {"ev": "clock_map", "qpc": qpc, "t": perf,
               "t_unix": self.t0_unix + (perf - (self.t0_qpc / QPF))}
        if force:
            print("[clock] %r" % rec)
        if self.f:
            self.lines.append(json.dumps(rec))

    def emit(self, dx, dy, btn):
        qpc, perf = self.now()
        if dx or dy:
            self.n_move += 1
        if btn:
            self.n_btn += len(btn)
        # Buffer only while the channel is alive (P1-15: buffering after the
        # channel is disabled = unbounded growth).
        if self.f:
            self.lines.append(json.dumps({"ev": "m", "t": perf, "qpc": qpc,
                                          "dx": dx, "dy": dy, "btn": btn}))
            if len(self.lines) >= 200:
                self.flush()

    def flush(self):
        if self.f and self.lines:
            try:
                self.f.write("\n".join(self.lines) + "\n")
                self.f.flush()
                self.lines = []
            except OSError as exc:
                # P1-15 zombie-channel guard: on a full disk or an antivirus file
                # lock the exception used to escape through the wndproc ctypes
                # callback and get swallowed ("Exception ignored"); the buffer grew
                # without bound, the is_file() fingerprint stayed true and the UI
                # kept showing capturing. Disable the channel in place: clear the
                # buffer, close the handle, keep the cause — channel death becomes
                # visible in stats and in the service-side fingerprint.
                self.lines = []
                self.write_failures += 1
                self.write_error = "io_error:%s" % exc.__class__.__name__
                try:
                    print("[input] write failed, channel disabled: %r" % exc,
                          file=sys.stderr)
                except OSError:
                    pass
                try:
                    self.f.close()
                except OSError:
                    pass
                self.f = None


def make_wnd(logger):
    """Hidden window + WM_INPUT handling. Returns (hwnd, WNDPROC reference); keep
    the reference alive until close_wnd(hwnd)."""
    WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_longlong, wt.HWND, wt.UINT,
                                 wt.WPARAM, wt.LPARAM)

    def wndproc(hwnd, msg, wparam, lparam):
        if msg == WM_INPUT:
            size = wt.UINT(0)
            # The first call gets the required buffer size
            u32.GetRawInputData(ctypes.c_void_p(lparam), RID_INPUT, None,
                                ctypes.byref(size), RAWINPUTHEADER_SIZE)
            if size.value == 0:
                return 0
            buf2 = ctypes.create_string_buffer(max(size.value, 48))
            sz = wt.UINT(len(buf2))
            got = u32.GetRawInputData(ctypes.c_void_p(lparam), RID_INPUT, buf2,
                                      ctypes.byref(sz), RAWINPUTHEADER_SIZE)
            if got and got >= OFF_Y + 4:
                raw = buf2.raw
                us_flags = raw[OFF_FLAGS] | (raw[OFF_FLAGS + 1] << 8)
                btn_bits = raw[OFF_BTN] | (raw[OFF_BTN + 1] << 8)
                dx = int.from_bytes(raw[OFF_X:OFF_X + 4], "little", signed=True)
                dy = int.from_bytes(raw[OFF_Y:OFF_Y + 4], "little", signed=True)
                btns = [name for bit, name in BTN_MAP if btn_bits & bit]
                if dx or dy or btns:
                    if us_flags & 1:   # MOUSE_MOVE_ABSOLUTE: skipped (rare devices)
                        if btns:
                            logger.emit(0, 0, btns)
                    else:
                        logger.emit(dx, dy, btns)
            return 0
        return u32.DefWindowProcW(hwnd, msg, wparam, lparam)

    proc = WNDPROC(wndproc)

    class WNDCLASSW(ctypes.Structure):
        _fields_ = [("style", wt.UINT), ("lpfnWndProc", WNDPROC),
                    ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
                    ("hInstance", wt.HINSTANCE), ("hIcon", wt.HANDLE),
                    ("hCursor", wt.HANDLE), ("hbrBackground", wt.HBRUSH),
                    ("lpszMenuName", wt.LPCWSTR), ("lpszClassName", wt.LPCWSTR)]

    hinst = k32.GetModuleHandleW(None)
    wc = WNDCLASSW(0, proc, 0, 0, hinst, None, None, None, None, WND_CLASS_NAME)
    if not u32.RegisterClassW(ctypes.byref(wc)) and ctypes.get_last_error() != 0:
        # Already registered is OK too
        pass
    hwnd = u32.CreateWindowExW(0, WND_CLASS_NAME, "zc_input_logger",
                               0, 0, 0, 0, 0, None, None, hinst, None)
    if not hwnd:
        raise OSError("CreateWindowExW failed err=%d" % ctypes.get_last_error())

    rid = RAWINPUTDEVICE(0x01, 0x02, RIDEV_INPUTSINK, hwnd)  # usagePage=1 usage=2: mouse
    if not u32.RegisterRawInputDevices(ctypes.byref(rid), 1, ctypes.sizeof(rid)):
        raise OSError("RegisterRawInputDevices failed err=%d" % ctypes.get_last_error())

    return hwnd, proc


def close_wnd(hwnd):
    """Stop capturing: remove the Raw Input sink, destroy the hidden window and
    unregister its class, so the next capture period registers the class again
    with a WNDPROC bound to its own Logger."""
    rid = RAWINPUTDEVICE(0x01, 0x02, RIDEV_REMOVE, None)
    u32.RegisterRawInputDevices(ctypes.byref(rid), 1, ctypes.sizeof(rid))
    u32.DestroyWindow(hwnd)
    u32.UnregisterClassW(WND_CLASS_NAME, k32.GetModuleHandleW(None))


def wait_input_event(timeout_ms=250):
    """Block until an input event shows up in the message queue (including WM_INPUT
    via QS_RAWINPUT); return on timeout.

    [perf 2026-10-06] Replaces the main loop's old 0.5ms ``time.sleep`` busy pump
    (~2000 empty wakeups per second, competing with the foreground game for CPU
    while AC runs in the background). WM_INPUT is a queued message: while we wait
    it only piles up in the queue and is not lost, and the PeekMessage drain loop
    takes it after waking as before. Known, accepted behavior change: in
    interactive mode (run directly from the command line) Ctrl+C latency goes from
    ~0.5ms to ≤timeout_ms; the capture service stops this script by terminating
    the daemon child process, not through Ctrl+C, so it is unaffected.
    timeout_ms=250 backs the 10s clock_map cadence check.
    """
    wait = u32.MsgWaitForMultipleObjectsEx(0, None, timeout_ms, QS_ALLINPUT, 0)
    if wait == 0xFFFFFFFF:  # WAIT_FAILED: if the wait itself fails, nap briefly so the busy pump cannot return
        time.sleep(0.005)
    return wait


def _run_gated(capture, seconds, path, game_running):
    """Run capture periods only while KovaaK's is running, until ``seconds`` have
    passed (None = forever) or Ctrl+C. ``capture(path, deadline, game_running)``
    returns False when it was stopped by Ctrl+C."""
    deadline = None if seconds is None else time.perf_counter() + seconds
    try:
        while deadline is None or time.perf_counter() < deadline:
            cleanup_old_input_logs(path)
            if not wait_for_kovaak(deadline, game_running):
                return
            if not capture(path, deadline, game_running):
                return
    except KeyboardInterrupt:
        pass


def run_raw(seconds=None, path=None, game_running=kovaak_running):
    _run_gated(_capture_raw, seconds, path, game_running)


def _capture_raw(path, deadline, game_running):
    """One Raw Input capture period: register the sink, pump until the game exits
    (re-checked every KOVAAK_POLL_S) or the deadline passes, then remove the sink."""
    logger = Logger(path)
    hwnd, proc = make_wnd(logger)
    print("[raw] recording (Raw Input, RIDEV_INPUTSINK; Ctrl+C to stop)"
          + (" → %s" % path if path else " → stdout (--test statistics only)"))
    msg = wt.MSG()
    t0 = time.perf_counter()
    nmsg = 0
    next_gate_check = t0 + KOVAAK_POLL_S
    interrupted = False
    try:
        while deadline is None or time.perf_counter() < deadline:
            # Event wait instead of a busy pump: wakes at once when input is queued;
            # the 250ms timeout backs the clock_map cadence check (see
            # wait_input_event). The PeekMessage drain loop is unchanged.
            wait_input_event(250)
            while u32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
                u32.TranslateMessage(ctypes.byref(msg))
                u32.DispatchMessageW(ctypes.byref(msg))
                nmsg += 1
            now = time.perf_counter()
            if logger.f and now - logger.last_map > 10.0:
                logger.map_line()
            if now >= next_gate_check:
                if not game_running():
                    print("[gate] %s exited; capture stopped" % KOVAAK_EXE)
                    break
                next_gate_check = now + KOVAAK_POLL_S
    except KeyboardInterrupt:
        interrupted = True
    finally:
        logger.flush()
        if logger.f:
            logger.f.close()
        close_wnd(hwnd)
    stats(logger, time.perf_counter() - t0, nmsg)
    return not interrupted


def stats(logger, dur, nmsg=0):
    print("[stats] %.1fs move_packets=%d (%.0f/s) button_events=%d (%.0f/s) jsonl_lines=%d"
          % (dur, logger.n_move, logger.n_move / max(dur, 1e-9),
             logger.n_btn, logger.n_btn / max(dur, 1e-9),
             logger.n_move + logger.n_btn))
    if logger.write_failures:
        # P1-15 cause code: the channel was disabled after a write failure (the
        # service side reconciles the zero-output fingerprint against it).
        print("[stats] cause=input_channel_dead %s write_failures=%d"
              % (logger.write_error, logger.write_failures))
    if logger.n_move / max(dur, 1e-9) < 400:
        print("[stats] note: rate <400/s. Raw mouse report rates are usually 125/500/1000Hz; "
              "if far below that, check power-saving settings / the Bluetooth connection.")


# ---- Fallback: GetAsyncKeyState + GetCursorPos polling ----
def run_poll(seconds=None, path=None, hz=500, game_running=kovaak_running):
    _run_gated(lambda p, deadline, running: _capture_poll(p, deadline, running, hz),
               seconds, path, game_running)


def _capture_poll(path, deadline, game_running, hz):
    """One polling capture period; stops when the game exits (re-checked every
    KOVAAK_POLL_S) or the deadline passes."""
    user32 = u32
    logger = Logger(path)
    class PT(ctypes.Structure):
        _fields_ = [("x", wt.LONG), ("y", wt.LONG)]
    pt = PT()
    user32.GetCursorPos(ctypes.byref(pt))
    px, py = pt.x, pt.y
    l_prev = bool(user32.GetAsyncKeyState(0x01) & 0x8000)
    r_prev = bool(user32.GetAsyncKeyState(0x02) & 0x8000)
    print("[poll] fallback recording at %dHz (precision loss: no raw deltas, click "
          "edges quantized to the polling period)" % hz)
    t0 = time.perf_counter()
    dt = 1.0 / hz
    next_gate_check = t0 + KOVAAK_POLL_S
    interrupted = False
    try:
        while deadline is None or time.perf_counter() < deadline:
            now = user32.GetAsyncKeyState(0x01) & 0x8000
            nowl = bool(now)
            nowr = bool(user32.GetAsyncKeyState(0x02) & 0x8000)
            user32.GetCursorPos(ctypes.byref(pt))
            dx, dy = pt.x - px, pt.y - py
            px, py = pt.x, pt.y
            btn = []
            if nowl and not l_prev: btn.append("L_down")
            if not nowl and l_prev: btn.append("L_up")
            if nowr and not r_prev: btn.append("R_down")
            if not nowr and r_prev: btn.append("R_up")
            l_prev, r_prev = nowl, nowr
            if dx or dy or btn:
                logger.emit(dx, dy, btn)
            time.sleep(dt)
            tick = time.perf_counter()
            if tick >= next_gate_check:
                if not game_running():
                    print("[gate] %s exited; capture stopped" % KOVAAK_EXE)
                    break
                next_gate_check = tick + KOVAAK_POLL_S
    except KeyboardInterrupt:
        interrupted = True
    finally:
        logger.flush()
        if logger.f:
            logger.f.close()
    stats(logger, time.perf_counter() - t0)
    return not interrupted




def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("path", nargs="?", default=None)
    ap.add_argument("--test", action="store_true", help="30-second self-test (writes no file, prints statistics only)")
    ap.add_argument("--poll", action="store_true", help="fallback: GetAsyncKeyState polling")
    ap.add_argument("--hz", type=int, default=500, help="polling rate for --poll")
    ap.add_argument("--secs", type=float, default=None)
    args = ap.parse_args()
    secs = args.secs if args.secs is not None else (30.0 if args.test else None)
    path = None if args.test else (args.path or "input_log.jsonl")
    if args.test and args.path:
        path = args.path   # --test can optionally write a file too
    if args.poll:
        run_poll(secs, path, args.hz)
    else:
        run_raw(secs, path)


if __name__ == "__main__":
    main()
