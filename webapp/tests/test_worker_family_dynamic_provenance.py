"""Focused test: cross-layer propagation of dynamic clicking telemetry provenance tags (mouse_trajectory_*).

Without a native Raw trace, the dynamic path synthesizes equivalent click inputs from telemetry inputs and gets a provenance
tag; this file uses the real pipeline (temp DATA_ROOT with frozen inputs/meta/manifest, no
adapter/analyzer/projection stubs) to verify the tag is preserved through the family → worker projection (including
overview):

① Trajectory synthesized from telemetry inputs → every metric and every deterministic/scenario/overview
   surface carries the provenance tag, and existing quality limitations are not overwritten;
② Bad lines/backward-jump records in the frozen sidecar are skipped → besides the provenance tag, the bad-line skip tag is also preserved across layers;
③ Native raw trace present → takes the trace branch (points come from the trace), with no telemetry tags added.

The fixture reuses the frozen ext directory from test_telemetry_input_adapter.
"""

from __future__ import annotations

import json

import pytest

from webapp.backend import worker as worker_mod
from webapp.backend import worker_family_analysis
from webapp.backend.analysis_output import _build_overview
from webapp.backend.telemetry_input_adapter import (
    MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY,
    MOUSE_TRAJECTORY_TELEMETRY_RECORDS_SKIPPED,
)
from webapp.tests.test_telemetry_input_adapter import (
    CANONICAL_WINDOW,
    START_MS,
    _sha256,
    _snapshot,
    _write_frozen_external_run,
)

ANALYSIS_ID = 4242
ANALYSIS_REF = f"analysis:{ANALYSIS_ID}"

# The telemetry sidecar L_down edge lands at window start +650ms (per test_telemetry_input_adapter's
# _input_records convention); native trace cases use +700ms instead to distinguish the point-list source.
TELEMETRY_CLICK_MS = START_MS + 650
RAW_TRACE_CLICK_MS = START_MS + 700

_RESOLUTION = {
    "schema_version": "scenario_resolution.v1",
    "scenario_hash": "unreviewed-hash",
    "display_name": "Review Fixture Dynamic",
    "registry_version": "scenario_registry.test.v1",
    "manifest_version": "scenario_manifest.test.v1",
    "scenario_profile_ref": None,
    "classification_source": "local_scenario_definition",
    "classification_confidence": "confirmed",
    "profile_status": "unknown",
    "reviewed_at": None,
    "source_refs": [],
    "supersedes": [],
    "manifest_status": "unlisted",
    "fixture_ref": None,
    "review_source_ref": None,
    "manifest_reviewed_at": None,
    "family_gate_refs": [],
    "aim_family": "dynamic_clicking",
    "subdomains": ["reactive", "control"],
    "target_motion": {"model": "reactive", "target_count_model": "concurrent"},
    "allowed_analyzers": ["dynamic_clicking.baseline.v1", "dynamic_clicking.v1"],
    "allowed_metric_families": ["outcome", "input_kinematics", "dynamic_clicking"],
    "claim_ceiling": "descriptive_only",
    "family_analyzer_dispatch": "allowed",
    "limitations": [
        "exact_visual_profile_unavailable",
        "target_relative_facts_unavailable",
    ],
}


def _dynamic_job(ext_dir) -> dict:
    """Telemetry-only job: no raw trace, a usable external telemetry source + dynamic resolution."""
    snapshot = _snapshot(ext_dir)
    snapshot["scenario_resolution"] = dict(_RESOLUTION)
    return {
        "id": ANALYSIS_ID,
        "user_id": "local",
        "analysis_type": "dynamic_clicking",
        "input_mode": "multimodal",
        "kovaak_run_id": 42,
        "input_snapshot": snapshot,
    }


def _visual() -> dict:
    """Fixed crosshair + single-target track (sampled at +500/+650/+800ms, crosshair inside the target circle)."""
    crosshair = [
        {"canonical_time_ms": time_ms, "x": 960.0, "y": 540.0, "confidence": 1.0}
        for time_ms in (START_MS + 500, START_MS + 650, START_MS + 800)
    ]
    target = [
        {
            "canonical_time_ms": time_ms,
            "x": 940.0,
            "y": 540.0,
            "visible_radius": 20.0,
            "confidence": 1.0,
        }
        for time_ms in (START_MS + 500, START_MS + 650, START_MS + 800)
    ]
    return {
        "analysis_ref": ANALYSIS_REF,
        "canonical_time_window": dict(CANONICAL_WINDOW),
        "quality": {
            "status": "accepted",
            "enabled_metric_families": ["dynamic_clicking"],
            # Producer's existing quality limitation (fallback radius for missing bb): merging provenance markers
            # must not overwrite/replace it.
            "limitations": ["bb_missing_default_radius"],
        },
        "local_samples": {
            "crosshair.position": crosshair,
            "target.1.position": target,
        },
        "track_summaries": [
            {"track_ref": f"{ANALYSIS_REF}:target-track:1", "limitations": []},
        ],
        "signal_bundle": {"channels": [{"channel_key": "crosshair.position_x"}]},
    }


def _run_real_chain(job: dict, visual: dict) -> tuple[dict, dict]:
    """Real family adaptation (incl. real adapter/analyzer) + real worker result projection."""
    family_result = worker_family_analysis.run_dynamic_clicking_analysis(
        job, visual, None,
    )
    result = worker_mod._build_dynamic_result_v2(
        job,
        family_result,
        visual,
        created_at="2026-10-17T00:00:00Z",
        completed_at="2026-10-17T00:00:01Z",
    )
    return family_result, result


def _limitation_surfaces(family_result: dict, result: dict) -> dict[str, set]:
    """Surfaces carrying non-metric-level limitations (incl. overview)."""
    overview = _build_overview(ANALYSIS_ID, result)
    return {
        "family": set(family_result["limitations"]),
        "deterministic": set(result["deterministic"]["limitations"]),
        "scenario": set(result["scenario"]["limitations"]),
        "overview_scenario": set(overview["scenario_info"]["limitations"]),
        "overview_data_quality": set(overview["data_quality"]["limitations"]),
    }


def _assert_marker_everywhere(family_result: dict, result: dict, marker: str) -> None:
    """marker must appear on every carrying surface, and each metric must carry it individually (no union-based missed detection)."""
    for name, limitations in _limitation_surfaces(family_result, result).items():
        assert marker in limitations, name
    assert family_result["metrics"], "expected family metric records"
    for key, metric in family_result["metrics"].items():
        assert marker in (metric.get("limitations") or []), f"family metric {key}"
    for key, metric in result["deterministic"]["metrics"].items():
        assert marker in (metric.get("limitations") or []), f"deterministic metric {key}"


def _assert_no_telemetry_marker(family_result: dict, result: dict) -> None:
    """No mouse_trajectory_* marker may appear on any carrying surface or any metric."""
    def offending(limitations) -> list[str]:
        return [
            item for item in (limitations or [])
            if isinstance(item, str) and item.startswith("mouse_trajectory_")
        ]

    for name, limitations in _limitation_surfaces(family_result, result).items():
        assert not offending(limitations), name
    for key, metric in family_result["metrics"].items():
        assert not offending(metric.get("limitations")), f"family metric {key}"
    for key, metric in result["deterministic"]["metrics"].items():
        assert not offending(metric.get("limitations")), f"deterministic metric {key}"


# ---------------------------------------------------------------- ① Provenance marker


def test_telemetry_provenance_marker_survives_to_result_and_overview():
    ext_dir = _write_frozen_external_run()
    job = _dynamic_job(ext_dir)
    visual = _visual()

    family_result, result = _run_real_chain(job, visual)

    # Real-chain anchor: adapter synthesizes a click (+650ms) → analyzer produces a computable row.
    assert family_result["analysis_version"] == "dynamic_clicking.v1"
    assert family_result["support_status"] == "supported"
    row = family_result["processed_rows"][0]
    assert row["click_time_ms"] == TELEMETRY_CLICK_MS
    assert row["normalized_click_error"] == pytest.approx(1.0)

    _assert_marker_everywhere(
        family_result, result, MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY,
    )
    # Merging appends rather than overwrites: producer's existing quality limitation is preserved as-is.
    assert "bb_missing_default_radius" in family_result["limitations"]
    assert "bb_missing_default_radius" in result["deterministic"]["limitations"]


# ---------------------------------------------------------------- ② Bad-row skip


def test_bad_row_skip_annotation_survives_to_result():
    ext_dir = _write_frozen_external_run()
    inputs_path = ext_dir / "inputs_01.jsonl"
    lines = inputs_path.read_text(encoding="utf-8").splitlines()
    # Sidecar contains bad JSON and a time-rewind record; this case only verifies propagation of the skip annotation.
    lines.append("{not-json")
    lines.append(json.dumps({"t": 1.0, "dx": 9, "dy": 9, "btn": []}))
    inputs_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    job = _dynamic_job(ext_dir)
    visual = _visual()

    family_result, result = _run_real_chain(job, visual)

    assert family_result["processed_rows"][0]["click_time_ms"] == TELEMETRY_CLICK_MS
    _assert_marker_everywhere(
        family_result, result, MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY,
    )
    _assert_marker_everywhere(
        family_result, result, MOUSE_TRAJECTORY_TELEMETRY_RECORDS_SKIPPED,
    )


# ---------------------------------------------------------------- ③ Native raw


def test_native_raw_trace_path_carries_no_telemetry_marker(tmp_path):
    from webapp.backend.kovaak_snapshot_codec import write_mouse_snapshot

    ext_dir = _write_frozen_external_run()
    job = _dynamic_job(ext_dir)
    snapshot = job["input_snapshot"]

    trace_path = tmp_path / "trace.bin"
    write_mouse_snapshot(trace_path, [
        {"timestamp_ms": START_MS + 500, "dx": 5, "dy": 0, "buttons": 0},
        {"timestamp_ms": RAW_TRACE_CLICK_MS, "dx": 3, "dy": 4, "buttons": 1},
        {"timestamp_ms": START_MS + 800, "dx": 0, "dy": 0, "buttons": 0},
    ])
    trace_bytes = trace_path.read_bytes()
    stat = trace_path.stat()
    snapshot["trace"] = {
        "artifact_ref": "run:42:trace",
        "path": str(trace_path),
        "availability": "available",
        "format_version": 2,
        "fingerprint": {
            "sha256": _sha256(trace_bytes),
            "size": stat.st_size,
            "mtime_ns": stat.st_mtime_ns,
        },
    }
    visual = _visual()

    family_result, result = _run_real_chain(job, visual)

    # The point series comes from the trace (click +700ms), not the telemetry sidecar (+650ms).
    assert family_result["processed_rows"][0]["click_time_ms"] == RAW_TRACE_CLICK_MS
    _assert_no_telemetry_marker(family_result, result)
