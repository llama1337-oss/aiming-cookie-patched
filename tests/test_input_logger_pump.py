# -*- coding: utf-8 -*-
"""Behavior lock for input_logger message-pump event waiting ([perf D3] 2026-10-06).

Background: the main loop used to busy-spin on a 0.5ms ``time.sleep`` (~2000 idle wakeups/sec), so with AC in the background it
competed with the foreground game for CPU. Switched to ``MsgWaitForMultipleObjectsEx(0, None, 250, QS_ALLINPUT,
0)`` event waiting: wakes immediately when the queue has input (including QS_RAWINPUT WM_INPUT); the 250ms timeout
is a fallback for clock_map's 10s cadence. WM_INPUT is a queued message; when not pumped it accumulates in the queue and is not lost.

Verification design (two layers):
1. Unit test: inside a harness subprocess, create a window + PostMessage(WM_APP), assert the wait function wakes within <100ms
   and returns WAIT_OBJECT_0.
2. Smoke + anti-busy-spin: inside a harness subprocess, run the real run_raw loop for 2s, assert it produces valid
   JSONL and process_time is far below wall clock (a busy-spin pump / pathological immediate return would burn a full core; event
   waiting stays ≪ budget on CPU even under a ~1kHz real mouse flood).

Why a separate harness subprocess instead of creating the window directly in the pytest process: make_wnd's window, in
a "non-production host process" (the pytest process, or any process importing this test module), intermittently triggers
a DispatchMessageW access violation while draining a real mouse WM_INPUT flood (the production-form
standalone input_logger subprocess runs for hours without issue, behavior is identical before and after this change; it is a pre-existing environmental
fragility). The harness only creates the window + pre-posts a message + waits once (no draining), or uses run_raw's own loop as in production;
the real input queue is never drained by test code.
"""
import json
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPT = REPO_ROOT / "telemetry_capture" / "input_logger.py"

# Inside the harness process: create window → pre-post WM_APP → single wait_input_event → report.
# Never drain with PeekMessageW: real mouse WM_INPUT just stays in the queue until the process exits (see
# the environmental fragility note in the module docstring). Exit code 0 = this check passed.
_WAKE_HARNESS = r"""
import sys, time
sys.path.insert(0, sys.argv[1])
from telemetry_capture import input_logger as il

logger = il.Logger(None)
hwnd, _proc = il.make_wnd(logger)
assert il.u32.PostMessageW(hwnd, 0x8000, 0, 0)  # WM_APP: any QS_POST message
t0 = time.perf_counter()
ret = il.wait_input_event(250)
elapsed = time.perf_counter() - t0
print("RET %s ELAPSED %.6f" % (ret, elapsed), flush=True)
sys.exit(0 if (ret == 0 and elapsed < 0.100) else 1)
"""

# Inside the harness process: run the production-identical real run_raw loop for 2s, report process_time share.
_RUN_RAW_HARNESS = r"""
import sys, time
sys.path.insert(0, sys.argv[1])
from telemetry_capture import input_logger as il

cpu0 = time.process_time()
il.run_raw(seconds=2.0, path=sys.argv[2], game_running=lambda: True)
cpu = time.process_time() - cpu0
print("CPU %.6f" % cpu, flush=True)
"""

# Even under a ~1kHz real mouse flood (GetRawInputData×2 + json per packet), event waiting
# should use far less CPU than this budget over 2s wall clock; a 0.5ms busy-spin pump or pathological immediate return ≈ wall clock.
_CPU_BUDGET_S = 0.5


def test_wait_wakes_on_posted_message_within_100ms():
    proc = subprocess.run(  # noqa: S603 - fixed argument assembly
        [sys.executable, "-c", _WAKE_HARNESS, str(REPO_ROOT)],
        capture_output=True, text=True, timeout=60,
    )
    assert proc.returncode == 0, (
        f"harness(wake) check failed rc={proc.returncode}\n"
        f"stdout={proc.stdout}\nstderr={proc.stderr}")
    ret = int(proc.stdout.split("RET ")[1].split()[0])
    elapsed = float(proc.stdout.split("ELAPSED ")[1])
    assert ret == 0, "Should return WAIT_OBJECT_0 (0 handles) when a message is queued"
    assert elapsed < 0.100, f"Wait function took {elapsed*1000:.1f}ms to wake (required <100ms)"


def test_run_raw_no_busy_spin_and_valid_jsonl(tmp_path):
    out = tmp_path / "input_smoke.jsonl"
    proc = subprocess.run(  # noqa: S603 - fixed argument assembly
        [sys.executable, "-c", _RUN_RAW_HARNESS, str(REPO_ROOT), str(out)],
        capture_output=True, text=True, timeout=60,
    )
    assert proc.returncode == 0, (
        f"run_raw harness check failed rc={proc.returncode}\n"
        f"stdout={proc.stdout}\nstderr={proc.stderr}")
    cpu = float(proc.stdout.split("CPU ")[1])
    assert cpu < _CPU_BUDGET_S, (
        f"run_raw used {cpu:.3f}s CPU over 2s wall clock ≥ budget {_CPU_BUDGET_S}s: "
        "suspected regression of busy-spin pump / pathological immediate return")
    # Output validity
    lines = out.read_text(encoding="utf-8").splitlines()
    assert lines, "run_raw should write at least the first clock_map line"
    first = json.loads(lines[0])
    assert first["ev"] == "clock_map"
    n_clock = 0
    for line in lines:
        rec = json.loads(line)
        if rec["ev"] == "clock_map":
            n_clock += 1
            assert isinstance(rec["qpc"], int)
            assert isinstance(rec["t"], float)
            assert isinstance(rec["t_unix"], float)
        elif rec["ev"] == "m":
            assert isinstance(rec["dx"], int) and isinstance(rec["dy"], int)
            assert isinstance(rec["btn"], list)
        else:
            raise AssertionError(f"Unknown event type: {rec['ev']}")
    assert n_clock >= 1
