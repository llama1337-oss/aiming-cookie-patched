"""S3 focused test of the sample-packing seam: wiring tracking kinematics into the payload (player_motion_samples).

Raw input trace angular positions (cm_per_360 + DPI calibration) are converted to px-domain crosshair motion samples and packed into the
continuous_tracking payload (for the analyzer's crosshair_velocity / spectrum / correction linear
interpolation). Trace data source = ``_tracking_frozen_trace_source``: the snapshot's frozen trace
fingerprint takes priority; if missing, fall back to the frozen trace bin in kovaak_run's runs directory. This file verifies:
- data source resolution (runs-directory fallback is the core new path; the snapshot frozen-trace contract is retained);
- degradation on missing pieces (no trace source / no calibration / decode failure / no points in window) → payload lacks the field,
  and analyzer behavior stays byte-for-byte identical to before (does not bring down the whole session);
- with trace + calibration → player_motion_samples appears, timestamps strictly increasing within the window (codec
  permits same-millisecond button-edge collapsing, keeping the last point), px values consistent with the f*tan conversion (direction matches
  the projection: mouse moves right → x increases, mouse moves up → y decreases);
- ``SourceSnapshotChangedError`` is re-raised as-is (fail-closed contract, not swallowed).
"""

from __future__ import annotations

import math
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from kovaak_tracker.input_fusion import deg_per_count
from kovaak_tracker.telemetry_signals import _focal_length_px
from webapp.backend import config, worker_family_analysis
from webapp.backend.kovaak_run_store import write_mouse_snapshot
from webapp.backend.worker_source_validation import SourceSnapshotChangedError

ANALYSIS_ID = 931
ANALYSIS_REF = f"analysis:{ANALYSIS_ID}"
RUN_ID = 42

CM_PER_360 = 27.0
DPI = 800
FOV_DEG = 90.0


def _tan_deg(deg: float) -> float:
    return math.tan(math.radians(deg))


def _window() -> dict:
    return {
        "schema_version": "canonical_time_window.v1",
        "start_ms": 0,
        "end_ms": 1000,
        "duration_ms": 1000,
        "window_semantics": "half_open",
        "timebase_version": "time_alignment.test.v1",
        "start_source": "fixture",
        "end_source": "fixture",
        "warnings": [],
    }


def _resolution() -> dict:
    return {
        "schema_version": "scenario_resolution.v1",
        "aim_family": "continuous_tracking",
        "target_motion": {"model": "unknown", "target_count_model": "unknown"},
    }


def _snapshot(*, with_trace: bool = True) -> dict:
    snapshot = {
        "schema_version": "analysis_input_snapshot.v3",
        "run_id": RUN_ID,
        "canonical_time_window": _window(),
        "scenario_resolution": _resolution(),
        "sources": {},
    }
    if with_trace:
        # raw input trace source (byte reads are patched in the test cases).
        snapshot["trace"] = {
            "artifact_ref": f"run:{RUN_ID}:trace",
            "path": "/db-private/runs/42/trace.bin",
            "availability": "available",
            "format_version": 1,
        }
    return snapshot


def _job(*, with_trace: bool = True, with_calibration: bool = True) -> dict:
    job = {
        "id": ANALYSIS_ID,
        "kovaak_run_id": RUN_ID,
        "input_snapshot": _snapshot(with_trace=with_trace),
    }
    if with_calibration:
        job["calibration_snapshot"] = {
            "cm_per_360": {"value": CM_PER_360, "source": "fixture"},
        }
    return job


def _write_run_trace() -> Path:
    """Create a frozen kovaak_run trace bin under the test DATA_ROOT (runs/{RUN_ID}/)."""
    run_dir = Path(config.DATA_ROOT) / "runs" / str(RUN_ID)
    run_dir.mkdir(parents=True, exist_ok=True)
    trace_path = run_dir / "trace-700dfixture.bin"
    write_mouse_snapshot(trace_path, _trace_points())
    return trace_path


def _crosshair(step_ms: int = 4) -> list[dict]:
    return [
        {"canonical_time_ms": time_ms, "x": 960.0, "y": 540.0, "confidence": 1.0}
        for time_ms in range(0, 1001, step_ms)
    ]


def _tracking_visual() -> dict:
    return {
        "analysis_ref": ANALYSIS_REF,
        "canonical_time_window": _window(),
        "quality": {
            "status": "accepted",
            "enabled_metric_families": ["tracking"],
            "limitations": [],
        },
        "local_samples": {
            "crosshair.position": _crosshair(),
            "target.1.position": [
                {
                    "canonical_time_ms": time_ms,
                    "x": 960.0,
                    "y": 540.0,
                    "visible_radius": 10.0,
                    "confidence": 1.0,
                }
                for time_ms in range(0, 1001, 4)
            ],
        },
        "track_summaries": [
            {"track_ref": f"{ANALYSIS_REF}:target-track:1", "limitations": []},
        ],
        "event_bundle": {
            "schema_version": "event_bundle.v1",
            "analysis_ref": ANALYSIS_REF,
            "events": [],
            "outcome_associations": [],
        },
        "signal_bundle": {"channels": [{"channel_key": "crosshair.position_x"}]},
        "visual_runtime_selector": {
            "resolution": [1920, 1080],
            "fov": FOV_DEG,
        },
    }


def _trace_points() -> list[dict]:
    """Includes in-window movement, same-millisecond button-edge frames (duplicate timestamps), and out-of-window points."""
    return [
        {"timestamp_ms": 0, "dx": 100, "dy": -50, "buttons": 0},
        {"timestamp_ms": 200, "dx": 200, "dy": 0, "buttons": 1},
        # Second point at the same millisecond (button-edge frame): codec only checks non-decreasing, so sample assembly must fold it.
        {"timestamp_ms": 200, "dx": 50, "dy": 10, "buttons": 0},
        {"timestamp_ms": 400, "dx": 0, "dy": 0, "buttons": 0},
        # Out-of-window point: not included.
        {"timestamp_ms": 5000, "dx": 999, "dy": 999, "buttons": 0},
    ]


def _spy_real_analyzer(captured: list):
    """Capture the payload while still calling the real analyzer (assert sample loading + analysis does not raise)."""
    from kovaak_tracker import tracking_analysis

    real = tracking_analysis.analyze_continuous_tracking_v1

    def wrapper(payload):
        captured.append(payload)
        return real(payload)

    return patch.object(tracking_analysis, "analyze_continuous_tracking_v1", wrapper)


def _run(
    job: dict,
    visual: dict,
    *,
    captured: list | None = None,
    decode=None,
    decode_error: Exception | None = None,
    frozen_sources: list | None = None,
):
    from contextlib import ExitStack

    def _capture_read_frozen(kind, source):
        if frozen_sources is not None:
            frozen_sources.append((kind, source))
        return b"trace"

    context_managers = [
        patch(
            "webapp.backend.worker_family_analysis._parse_frozen_stats_for_visual",
            return_value=SimpleNamespace(dpi=DPI),
        ),
        patch(
            "webapp.backend.worker._read_frozen_source_bytes",
            side_effect=_capture_read_frozen,
        ),
        patch(
            "webapp.backend.kovaak_run_store.decode_mouse_snapshot_bytes",
            side_effect=decode_error,
            return_value=_trace_points() if decode is None else decode,
        ),
    ]
    if captured is not None:
        context_managers.append(_spy_real_analyzer(captured))
    with ExitStack() as stack:
        for manager in context_managers:
            stack.enter_context(manager)
        return worker_family_analysis.run_continuous_tracking_analysis(job, visual)


# ---- With trace + calibration: samples present, strictly increasing within window, px values converted via f*tan ----


def test_player_motion_samples_present_in_window_ordered_and_px_converted():
    # New data-source shape: snapshot has no trace; frozen trace bin in the runs directory serves as fallback source.
    trace_path = _write_run_trace()
    job = _job(with_trace=False)
    visual = _tracking_visual()
    captured: list = []
    frozen_sources: list = []

    result = _run(job, visual, captured=captured, frozen_sources=frozen_sources)

    # The data source is indeed the frozen trace bin in the runs directory (fallback path sourcing end-to-end;
    # the sample-loading seam and fusion alignment each read once; the first entry is the sample-loading seam read).
    kind, source = frozen_sources[0]
    assert kind == "raw_input"
    assert source["path"] == str(trace_path)
    assert source["availability"] == "available"

    samples = captured[0]["player_motion_samples"]
    # Timestamps: within window, int, strictly increasing (button-edge frames at the same millisecond are folded).
    times = [sample["canonical_time_ms"] for sample in samples]
    assert times == [0, 200, 400]
    assert all(
        isinstance(time_ms, int) and 0 <= time_ms < 1000 for time_ms in times
    )
    # px values match the f*tan conversion; direction matches projection: mouse right → x increases, mouse up → y decreases.
    dpc = deg_per_count(CM_PER_360, float(DPI))
    focal = _focal_length_px(FOV_DEG)
    assert samples[0]["x"] == pytest.approx(focal * _tan_deg(100 * dpc))
    assert samples[0]["y"] == pytest.approx(focal * _tan_deg(-50 * dpc))
    assert samples[0]["x"] > 0.0
    assert samples[0]["y"] < 0.0
    # Same-millisecond folding keeps the last point: cumulative displacement includes both moves (100+200+50 counts).
    assert samples[1]["x"] == pytest.approx(focal * _tan_deg(350 * dpc))
    assert samples[1]["y"] == pytest.approx(focal * _tan_deg(-40 * dpc))
    # player_motion_status keeps the existing unavailable semantics unchanged.
    assert captured[0]["player_motion_status"] == "unavailable_fixed_viewport_center"
    # The real analyzer accepts this combination and runs to completion.
    assert result["schema_version"] == "continuous_tracking_analysis.v1"


def test_player_motion_still_reads_snapshot_frozen_trace_when_available():
    # Snapshot trace available: frozen fingerprint contract takes priority, path passed through as-is (behavior unchanged).
    job = _job(with_trace=True)
    visual = _tracking_visual()
    captured: list = []
    frozen_sources: list = []

    _run(job, visual, captured=captured, frozen_sources=frozen_sources)

    kind, source = frozen_sources[0]
    assert (kind, source["path"]) == (
        "raw_input",
        "/db-private/runs/42/trace.bin",
    )
    assert captured[0]["player_motion_samples"]


# ---- Core new case: input_snapshot absent but runs directory has trace → still produces output ----


def test_player_motion_inputs_without_input_snapshot_use_run_dir_trace():
    trace_path = _write_run_trace()
    # Queue job shape on the real telemetry path: input_snapshot absent, run identifier on the job.
    job = {
        "id": ANALYSIS_ID,
        "kovaak_run_id": RUN_ID,
        "calibration_snapshot": {
            "cm_per_360": {"value": CM_PER_360, "source": "fixture"},
        },
    }
    frozen_sources: list = []

    with patch(
        "webapp.backend.worker_family_analysis._parse_frozen_stats_for_visual",
        return_value=SimpleNamespace(dpi=DPI),
    ), patch(
        "webapp.backend.worker._read_frozen_source_bytes",
        side_effect=lambda kind, source: (
            frozen_sources.append((kind, source)) or b"trace"
        ),
    ), patch(
        "webapp.backend.kovaak_run_store.decode_mouse_snapshot_bytes",
        return_value=_trace_points(),
    ):
        inputs = worker_family_analysis._tracking_player_motion_inputs(
            job, _tracking_visual(), _window(),
        )

    assert frozen_sources[0][1]["path"] == str(trace_path)
    times = [
        sample["canonical_time_ms"]
        for sample in inputs["player_motion_samples"]
    ]
    assert times == [0, 200, 400]


# ---- Missing-component degrade: payload lacks the field (analyzer behavior byte-identical to existing) ----


def _assert_no_player_motion_samples(captured: list) -> None:
    assert "player_motion_samples" not in captured[0]
    assert captured[0]["player_motion_status"] == "unavailable_fixed_viewport_center"


def test_player_motion_absent_without_any_trace_source():
    # Snapshot has no trace and runs dir has no trace bin: no data source at all → missing-component degrade.
    job = _job(with_trace=False)
    captured: list = []

    _run(job, _tracking_visual(), captured=captured)

    _assert_no_player_motion_samples(captured)


def test_player_motion_absent_without_run_identity():
    # No run identity (neither job nor snapshot has one): cannot locate runs dir → missing-component degrade.
    job = _job(with_trace=False)
    del job["kovaak_run_id"]
    job["input_snapshot"].pop("run_id")
    captured: list = []

    _run(job, _tracking_visual(), captured=captured)

    _assert_no_player_motion_samples(captured)


def test_player_motion_absent_with_ambiguous_run_dir_traces():
    # Multiple trace bins in runs dir (not a unique frozen artifact): don't guess, missing-component degrade.
    _write_run_trace()
    (Path(config.DATA_ROOT) / "runs" / str(RUN_ID) / "trace-second.bin").write_bytes(
        b"not-a-real-trace",
    )
    job = _job(with_trace=False)
    captured: list = []

    _run(job, _tracking_visual(), captured=captured)

    _assert_no_player_motion_samples(captured)


def test_player_motion_absent_without_calibration():
    # runs dir has a trace, only calibration missing → missing-component degrade (calibration data source left unchanged).
    _write_run_trace()
    job = _job(with_trace=False, with_calibration=False)
    captured: list = []

    _run(job, _tracking_visual(), captured=captured)

    _assert_no_player_motion_samples(captured)


def test_player_motion_absent_on_decode_failure():
    _write_run_trace()
    job = _job(with_trace=False)
    captured: list = []

    _run(
        job,
        _tracking_visual(),
        captured=captured,
        decode_error=ValueError("invalid raw input snapshot"),
    )

    _assert_no_player_motion_samples(captured)


def test_player_motion_absent_when_trace_points_outside_window():
    _write_run_trace()
    job = _job(with_trace=False)
    captured: list = []
    outside = [
        {"timestamp_ms": 5000, "dx": 100, "dy": 50, "buttons": 0},
        {"timestamp_ms": 5100, "dx": 100, "dy": 50, "buttons": 0},
    ]

    _run(job, _tracking_visual(), captured=captured, decode=outside)

    _assert_no_player_motion_samples(captured)


# ---- SourceSnapshotChangedError is re-raised as-is (fail-closed contract)----


def test_player_motion_source_snapshot_changed_raises():
    job = _job()

    def _raise_changed(_snapshot):
        raise SourceSnapshotChangedError("stats source changed mid-analysis")

    with patch(
        "webapp.backend.worker_family_analysis._parse_frozen_stats_for_visual",
        side_effect=_raise_changed,
    ):
        with pytest.raises(SourceSnapshotChangedError):
            worker_family_analysis.run_continuous_tracking_analysis(
                job, _tracking_visual(),
            )
