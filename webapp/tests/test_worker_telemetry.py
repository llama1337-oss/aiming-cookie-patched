"""Behavior contract for the worker consuming an external telemetry producer (telemetry_multimodal slice).

Covers telemetry projection, alignment receipts, degrade reasons for missing inputs, and analysis results without video. Sidecar data is a hand-built minimal 1-round fixture
(does not depend on real large files; the real data pipeline is covered by kovaak_tracker/test_telemetry_signals).
"""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from webapp.backend import file_store, worker
from webapp.backend.contracts import ANALYSIS_RESULT_V2_SCHEMA_VERSION


def _data_root() -> Path:
    """Isolated test data root from conftest (reset per test)."""
    return file_store._data_root()


CANONICAL_WINDOW = {
    "schema_version": "canonical_time_window.v1",
    "timebase_version": "time_alignment.v2",
    "start_ms": 1_000,
    "end_ms": 2_000,
    "duration_ms": 1_000,
    "start_source": "test_start",
    "end_source": "test_end",
    "stats_anchor_status": "missing",
    "stats_time_of_day_ms": None,
    "stats_local_to_utc_mapping": None,
    "warnings": [],
    "window_semantics": "half_open",
}

EXTERNAL_RUN_ID = "ext-workerfix01"


def _sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def _scenario_resolution() -> dict:
    """Active dispatch resolution for continuous_tracking (copied verbatim from the test_worker fixture convention)."""
    return {
        "schema_version": "scenario_resolution.v1",
        "scenario_hash": "fixture-hash",
        "display_name": "Fixture Tracking",
        "registry_version": "scenario_registry.test.v1",
        "manifest_version": "scenario_manifest.test.v1",
        "scenario_profile_ref": "scenario:tracking.fixture@1",
        "classification_source": "reviewed_registry",
        "classification_confidence": "confirmed",
        "profile_status": "active",
        "reviewed_at": "2026-07-20T00:00:00Z",
        "source_refs": ["review:fixture"],
        "supersedes": [],
        "manifest_status": "active",
        "fixture_ref": "fixture:scenario",
        "review_source_ref": "review:scenario",
        "manifest_reviewed_at": "2026-07-20T00:00:00Z",
        "family_gate_refs": ["gate:family"],
        "aim_family": "continuous_tracking",
        "subdomains": ["precision"],
        "target_motion": {"model": "predictable", "target_count_model": "single"},
        "allowed_analyzers": ["continuous_tracking.v1"],
        "allowed_metric_families": ["continuous_tracking"],
        "claim_ceiling": "family_specific",
        "family_analyzer_dispatch": "allowed",
        "limitations": [],
    }


def _sidecar_payloads() -> dict[str, bytes]:
    """Minimal 1-round sidecar: a single static target fixed dead-center in the viewport, one click, 0.5s @~60Hz."""
    views = b"".join(
        (
            '{"t": %.3f, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": 103.0}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(0, 500, 16)
    )
    frames = b"".join(
        (
            '{"ev": "frame", "t": %.3f, "targets": [[0, 4000.0, 0.0, 0.0]]}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(0, 500, 16)
    )
    inputs = b'{"t": 0.200, "btn": ["L_down"]}\n'
    bb = (
        b'{"challenges": [{"window_t": [0.0, 1.0], '
        b'"bots": [{"character": {"bb": {"radius": 60.0}}}]}]}\n'
    )
    return {
        "round.jsonl": frames,
        "views_01.jsonl": views,
        "inputs_01.jsonl": inputs,
        "bb.json": bb,
    }


def _write_frozen_external_run(
    tmp_data_root: Path,
    *,
    alignment_accepted: bool = True,
    round_verdicts: dict | None = None,
) -> Path:
    """Write a frozen ext directory + meta.json under DATA_ROOT (alignment receipt is switchable)."""
    ext_dir = tmp_data_root / "external" / EXTERNAL_RUN_ID
    ext_dir.mkdir(parents=True)
    payloads = _sidecar_payloads()
    for name, payload in payloads.items():
        (ext_dir / name).write_bytes(payload)
    index = {
        "format_version": 1,
        "generator": "fixture",
        "params": {},
        "sources": [{
            "source": "upstream/fixture/round_01.jsonl",
            "outdir": str(ext_dir),
            "rounds": [{
                "round": 1,
                "file": "round_01.jsonl",
                "t_start": 0.0,
                "t_end": 0.5,
                "duration": 0.5,
                "n_frames": 32,
                "n_targets": 1,
                "n_moving_targets": 0,
                "targets": [{
                    "tid": 0,
                    "addr": 0,
                    "addr_hex": "0x0",
                    "motion": "static",
                    "n_lives": 1,
                    "lives": [{"t_start": 0.0, "t_end": 0.5, "n": 32}],
                }],
            }],
        }],
    }
    (ext_dir / "rounds_index.json").write_text(
        json.dumps(index, ensure_ascii=False), encoding="utf-8",
    )
    manifest = {
        "schema_version": "merge_manifest.v1",
        "generated": "2026-08-31T00:00:00",
        "round_dir": str(ext_dir),
        "rounds_index": str(ext_dir / "rounds_index.json"),
        "alignment": {"method": "fixture", "accepted": alignment_accepted},
        "check": {"median_deg": 0.4, "n": 1},
    }
    if round_verdicts is not None:
        manifest["alignment"]["round_verdicts"] = round_verdicts
    (ext_dir / "merge_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False), encoding="utf-8",
    )
    meta = {
        "schema_version": "external_run.v1",
        "external_run_id": EXTERNAL_RUN_ID,
        "user_id": "u1",
        "origin": {
            "source_file": "fixture_0831_000000.jsonl",
            "round": 1,
            "round_file": "upstream/fixture/round_01.jsonl",
            "index_file": "upstream/fixture/rounds_index.json",
            "generator": "fixture",
            "format_version": 1,
            "params": {},
        },
        "fingerprints": {
            "round_sha256": _sha256(payloads["round.jsonl"]),
            "round_size": len(payloads["round.jsonl"]),
            "round_mtime_ns": 0,
            "import_parser_version": "external_run_import.v1",
        },
        "time": {"t_start": 0.0, "t_end": 0.5, "duration": 0.5},
        "targets": [{
            "tid": 0,
            "addr_hex": "0x0",
            "motion": "static",
            "n_lives": 1,
            "lives": [{"t_start": 0.0, "t_end": 0.5, "n": 32, "path_cm": 0.0}],
        }],
        "scenario_proposal": {"source": "pending"},
        "pairing": {
            "matched_run_ids": [42],
            "pair_confidence": "coarse",
        },
        "sidecars": {
            "views": {
                "present": True,
                "sha256": _sha256(payloads["views_01.jsonl"]),
                "size": len(payloads["views_01.jsonl"]),
            },
            "inputs": {
                "present": True,
                "sha256": _sha256(payloads["inputs_01.jsonl"]),
                "size": len(payloads["inputs_01.jsonl"]),
            },
            "bb": {
                "present": True,
                "sha256": _sha256(payloads["bb.json"]),
                "size": len(payloads["bb.json"]),
            },
            "merge_manifest": {
                "present": True,
                "sha256": _sha256(
                    (ext_dir / "merge_manifest.json").read_bytes(),
                ),
                "size": (ext_dir / "merge_manifest.json").stat().st_size,
            },
        },
        "frames_path": f"external/{EXTERNAL_RUN_ID}/round.jsonl",
        "imported_at": "2026-08-31T00:00:00Z",
        "revisions": [],
    }
    (ext_dir / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False), encoding="utf-8",
    )
    return ext_dir


def _telemetry_source(ext_dir: Path) -> dict:
    return {
        "artifact_ref": f"external:{EXTERNAL_RUN_ID}",
        "availability": "available",
        "external_run_id": EXTERNAL_RUN_ID,
        "round": 1,
        "frames_path": str(ext_dir / "round.jsonl"),
        "sidecars": {},
        "pairing_confidence": "coarse",
        "reason": None,
    }


def _snapshot(ext_dir: Path, *, with_telemetry: bool = True) -> dict:
    sources: dict = {
        "stats": {
            "artifact_ref": "run:42:stats",
            "availability": "available",
        },
        "performance": {
            "artifact_ref": "run:42:performance",
            "availability": "available",
        },
    }
    if with_telemetry:
        sources["external_telemetry"] = _telemetry_source(ext_dir)
    return {
        "schema_version": "analysis_input_snapshot.v3",
        "run_id": 42,
        "canonical_time_window": dict(CANONICAL_WINDOW),
        "scenario_resolution": _scenario_resolution(),
        "sources": sources,
    }


def _telemetry_job(ext_dir: Path, *, with_telemetry: bool = True) -> dict:
    return {
        "id": 901,
        "user_id": "u1",
        "analysis_type": "continuous_tracking",
        "input_mode": "telemetry_multimodal",
        "kovaak_run_id": 42,
        "input_snapshot": _snapshot(ext_dir, with_telemetry=with_telemetry),
        "video_path": None,
        "csv_path": "",
        "cm_per_360": 30.0,
        "fov": 90.0,
        "created_at": "2026-08-31 12:00:00",
    }


def _telemetry_visual_stub(*, enabled_families=("tracking",)) -> dict:
    """Minimal projected telemetry for family dispatch tests."""
    return {
        "schema_version": "visual_signal_artifact.v1",
        "analysis_ref": "analysis:901",
        "canonical_time_window": dict(CANONICAL_WINDOW),
        "visual_quality_profile_ref": "visual-quality:telemetry-fixture@1",
        "quality": {
            "status": "accepted",
            "enabled_metric_families": list(enabled_families),
            "limitations": [],
        },
        "limitations": [],
        "safe_summary": {
            "schema_version": "visual_signal_summary.v1",
            "status": "available",
            "producer_version": "telemetry_fixture.v1",
            "quality_status": "accepted",
            "enabled_metric_families": list(enabled_families),
            "track_count": 1,
            "observation_count": 3,
            "target_coverage": 1.0,
            "crosshair_coverage": 1.0,
            "completeness": "complete",
            "event_counts": {},
            "limitations": [],
        },
    }


def _family_fixture() -> dict:
    metric_key = "continuous_tracking.target_relative_error_px"
    return {
        "schema_version": "continuous_tracking_analysis.v1",
        "analysis_version": "continuous_tracking.v1",
        "analysis_ref": "analysis:901",
        "analysis_type": "continuous_tracking",
        "support_status": "supported",
        "scenario_motion_class": "predictable",
        "metrics": {
            metric_key: {
                "schema_version": "metric_record.v1",
                "metric_key": metric_key,
                "metric_version": f"{metric_key}.v1",
                "value": 8.0,
                "unit": "px",
                "availability": "available",
                "classification": "deterministic",
                "provenance": {"kind": "derived", "source_refs": []},
                "population": {"sample_count": 3, "valid_count": 3, "excluded_count": 0},
                "distribution": None,
                "condition_refs": [],
                "event_refs": [],
                "evidence_segment_refs": [],
                "coverage": 1.0,
                "confidence": 1.0,
                "limitations": [],
            },
        },
        "processed_rows": [],
        "comparison": None,
        "limitations": [],
    }


async def _run_process_one(
    job: dict,
    *,
    telemetry_builder=None,
    tracking_analysis=None,
    native_analysis=None,
    dynamic_analysis=None,
):
    """Run process_one once, returning result and the mocks. The queue and heavy work are fully isolated;
    analysis functions passed as None are not patched (they use the real implementation)."""
    from contextlib import ExitStack

    completed: list[dict] = []

    async def mark_done(_sid, result, _cost, *, worker_id):
        completed.append(result)
        return True

    def identity_evidence_commit(_job, result, **_kwargs):
        return result

    always = {
        "claim_next": patch(
            "webapp.backend.queue.claim_next", new=AsyncMock(return_value=job),
        ),
        "heartbeat": patch(
            "webapp.backend.queue.heartbeat", new=AsyncMock(return_value=True),
        ),
        "mark_done": patch(
            "webapp.backend.queue.mark_done",
            new=AsyncMock(side_effect=mark_done),
        ),
        "parse_stats": patch(
            "webapp.backend.worker._parse_frozen_stats_for_visual",
            return_value=MagicMock(cm_per_360=None, fov=None),
        ),
        "video_contract": patch(
            "webapp.backend.worker._establish_managed_video_baseline",
            return_value=None,
        ),
        "video_contract_recheck": patch(
            "webapp.backend.worker._assert_managed_video_matches_snapshot_with_baseline",
            return_value=None,
        ),
        "evidence_commit": patch(
            "webapp.backend.worker._maybe_commit_analysis_evidence",
            side_effect=identity_evidence_commit,
        ),
        "spawn": patch("asyncio.create_subprocess_exec"),
    }
    conditional = []
    if tracking_analysis is not None:
        conditional.append(("tracking", patch(
            "webapp.backend.worker.run_continuous_tracking_analysis",
            side_effect=tracking_analysis,
        )))
    if native_analysis is not None:
        conditional.append(("native", patch(
            "webapp.backend.worker.run_native_analysis",
            side_effect=native_analysis,
        )))
    if dynamic_analysis is not None:
        conditional.append(("dynamic", patch(
            "webapp.backend.worker.run_dynamic_clicking_analysis",
            side_effect=dynamic_analysis,
        )))
    if telemetry_builder is not None:
        conditional.append(("builder", patch(
            "webapp.backend.worker._build_external_telemetry_visual_result",
            side_effect=telemetry_builder,
        )))
    mocks: dict = {}
    with ExitStack() as stack:
        for name, patcher in [*always.items(), *conditional]:
            mocks[name] = stack.enter_context(patcher)
        assert await worker.process_one() is True
    assert len(completed) == 1
    return {"result": completed[0], **mocks}


@pytest.mark.asyncio
async def test_available_telemetry_uses_producer_without_cv():
    """① Telemetry source available: the producer emits visual_result, the CV subprocess is not triggered,
    and the tracking family adapter consumes the producer output and yields real metric records."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)

    real_builder = worker._build_external_telemetry_visual_result
    builder_jobs: list[dict] = []

    def spy_builder(spy_job):
        builder_jobs.append(spy_job)
        return real_builder(spy_job)
    real_adapter = worker.run_continuous_tracking_analysis
    adapter_visuals: list[dict] = []

    def spy_adapter(spy_job, visual):
        adapter_visuals.append(visual)
        return real_adapter(spy_job, visual)

    mocks = await _run_process_one(
        job,
        telemetry_builder=spy_builder,
        tracking_analysis=spy_adapter,
    )

    assert len(builder_jobs) == 1
    mocks["spawn"].assert_not_called()

    visual = adapter_visuals[0]
    assert visual["analysis_ref"] == "analysis:901"
    assert visual["canonical_time_window"] == job["input_snapshot"]["canonical_time_window"]
    assert visual["safe_summary"]["producer_version"] == "telemetry_signals.v1"
    assert set(visual["local_samples"]) == {
        "crosshair.position", "target.0.position",
    }

    result = mocks["result"]
    assert result["schema_version"] == ANALYSIS_RESULT_V2_SCHEMA_VERSION
    assert result["analysis_version"] == "continuous_tracking.v1"
    metrics = result["deterministic"]["metrics"]
    assert any(
        key.startswith("continuous_tracking.") and metric.get("availability") == "available"
        for key, metric in metrics.items()
    ), f"available tracking metrics missing: {sorted(metrics)}"
    assert (
        result["deterministic"]["visual_validation"]["producer_version"]
        == "telemetry_signals.v1"
    )
    assert result["deterministic"]["visual_quality_profile_ref"] == (
        "visual-quality:external_telemetry@telemetry_signals.v1:fov103"
    )
    assert not [
        warning for warning in result["warnings"]
        if str(warning.get("code", "")).startswith("external_telemetry_unavailable")
    ]


@pytest.mark.asyncio
async def test_producer_failure_with_video_still_lands_outcome_only():
    """② producer raises + video available: CV is retired (2026-10-24), no longer falls back to CV,
    goes straight to outcome_only + external_telemetry_unavailable:<code>."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)
    job["video_path"] = "managed.mp4"

    def _boom(_job):
        raise worker.TelemetryPipelineError("telemetry_projection_failed")

    mocks = await _run_process_one(
        job,
        telemetry_builder=_boom,
        tracking_analysis=lambda _job, _visual: _family_fixture(),
    )

    mocks["spawn"].assert_not_called()
    mocks["builder"].assert_called_once()
    result = mocks["result"]
    assert result["analysis_version"] == "scenario_outcome_only.v1"
    assert result["deterministic"]["support_status"] == "outcome_only"
    marker = "external_telemetry_unavailable:telemetry_projection_failed"
    assert {"code": marker} in result["warnings"]
    assert marker in result["deterministic"]["limitations"]


@pytest.mark.asyncio
async def test_alignment_rejected_manifest_lands_outcome_only():
    """③merge_manifest.alignment.accepted=false: the real producer gate rejects;
    CV is retired, so go straight to outcome_only + degraded marker."""
    ext_dir = _write_frozen_external_run(_data_root(), alignment_accepted=False)
    job = _telemetry_job(ext_dir)
    job["video_path"] = "managed.mp4"

    real_builder = worker._build_external_telemetry_visual_result
    builder_calls: list[dict] = []

    def spy_builder(spy_job):
        builder_calls.append(spy_job)
        return real_builder(spy_job)

    mocks = await _run_process_one(
        job,
        telemetry_builder=spy_builder,
        tracking_analysis=lambda _job, _visual: _family_fixture(),
    )

    assert len(builder_calls) == 1
    mocks["spawn"].assert_not_called()
    marker = "external_telemetry_unavailable:telemetry_alignment_not_accepted"
    result = mocks["result"]
    assert result["analysis_version"] == "scenario_outcome_only.v1"
    assert {"code": marker} in result["warnings"]
    assert marker in result["deterministic"]["limitations"]


@pytest.mark.asyncio
async def test_round_rejected_verdict_lands_outcome_only():
    """③b [fix 2026-10-04] Per-round partial acceptance check: manifest.alignment.accepted=true but this round's
    round_verdicts=false (session-level dual attach on merge side, this round's stream dirty) → rejected before projection;
    CV is retired, so go straight to outcome_only + telemetry_alignment_round_rejected."""
    ext_dir = _write_frozen_external_run(
        _data_root(), round_verdicts={"1": False})
    job = _telemetry_job(ext_dir)
    job["video_path"] = "managed.mp4"

    real_builder = worker._build_external_telemetry_visual_result
    builder_calls: list[dict] = []

    def spy_builder(spy_job):
        builder_calls.append(spy_job)
        return real_builder(spy_job)

    mocks = await _run_process_one(
        job,
        telemetry_builder=spy_builder,
        tracking_analysis=lambda _job, _visual: _family_fixture(),
    )

    assert len(builder_calls) == 1
    mocks["spawn"].assert_not_called()
    marker = "external_telemetry_unavailable:telemetry_alignment_round_rejected"
    result = mocks["result"]
    assert result["analysis_version"] == "scenario_outcome_only.v1"
    assert {"code": marker} in result["warnings"]
    assert marker in result["deterministic"]["limitations"]


@pytest.mark.asyncio
async def test_producer_failure_without_video_lands_outcome_only():
    """producer raises and no video: no busy-spin CV, go straight to outcome_only + degraded marker."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)

    def _boom(_job):
        raise worker.TelemetryPipelineError("telemetry_projection_failed")

    mocks = await _run_process_one(job, telemetry_builder=_boom)

    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == "scenario_outcome_only.v1"
    assert result["deterministic"]["support_status"] == "outcome_only"
    marker = "external_telemetry_unavailable:telemetry_projection_failed"
    assert result["deterministic"]["limitations"] == [marker]
    assert {"code": marker} in result["warnings"]


@pytest.mark.asyncio
async def test_without_telemetry_source_lands_outcome_only():
    """④ No telemetry source: don't touch producer; CV is retired (2026-10-24), go straight to outcome_only
    + telemetry_source_unavailable degraded marker."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir, with_telemetry=False)
    job["video_path"] = "managed.mp4"

    mocks = await _run_process_one(
        job,
        telemetry_builder=MagicMock(),
        tracking_analysis=lambda _job, _visual: _family_fixture(),
    )

    mocks["builder"].assert_not_called()
    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == "scenario_outcome_only.v1"
    assert result["deterministic"]["support_status"] == "outcome_only"
    marker = "external_telemetry_unavailable:telemetry_source_unavailable"
    assert marker in result["deterministic"]["limitations"]
    assert {"code": marker} in result["warnings"]


def test_history_trends_treats_telemetry_and_cv_profiles_incomparable():
    """After tier normalization, telemetry and CV don't mix tiers: differing producer profile refs mean incomparable;
    when both are telemetry (same ref), the profile layer doesn't block."""
    from webapp.backend.history_trends import _family_comparability_reason

    metric = {"condition_refs": ["c1"]}
    missing = "continuous_tracking_comparability_missing"

    def _result(profile_ref: str) -> dict:
        return {
            "deterministic": {
                "visual_quality_profile_ref": profile_ref,
                "scenario_motion_class": "predictable",
            },
        }

    telemetry = _result("visual-quality:external_telemetry@telemetry_signals.v1")
    cv = _result("visual-quality:reviewed_tracking@cv.v1")
    reason = _family_comparability_reason(
        telemetry, cv, metric, dict(metric), missing,
    )
    assert reason == "visual_quality_profile_mismatch"

    same_ref = _result("visual-quality:external_telemetry@telemetry_signals.v1")
    assert _family_comparability_reason(
        telemetry, same_ref, metric, dict(metric), missing,
    ) is None


def _static_scenario_resolution() -> dict:
    """Active dispatch resolution for native_flicking.v1 (static_clicking family)."""
    resolution = _scenario_resolution()
    resolution.update({
        "aim_family": "static_clicking",
        "display_name": "Fixture Static",
        "allowed_analyzers": [worker.NATIVE_ANALYSIS_VERSION],
        "allowed_metric_families": ["static_clicking"],
        "target_motion": {"model": "static", "target_count_model": "single"},
    })
    return resolution


def _native_result_stub() -> dict:
    """Minimal stub for run_native_analysis: deterministic available (prerequisite for the partial verdict)."""
    return {
        "status": "available",
        "analysis_type": "flicking",
        "deterministic": {"metrics": {}, "timeline": []},
        "evidence": {
            "sources": {},
            "alignment": {
                "status": "aligned",
                "challenge_start_epoch_ms": CANONICAL_WINDOW["start_ms"],
                "challenge_end_epoch_ms": CANONICAL_WINDOW["end_ms"],
            },
            "coverage": 1.0,
            "warnings": [],
        },
    }


@pytest.mark.asyncio
async def test_telemetry_without_video_records_missing_mp4_and_partial_outcome():
    """P1-2: native branch of the telemetry_multimodal tier + no video attached + producer succeeds --
    evidence mp4 must not be falsely marked available (record missing per the actual state, same vocabulary as the artifact manifest),
    so the queue's partial_outcome verdict (which reads evidence mp4) correctly lands on partial."""
    from webapp.backend import queue

    ext_dir = _write_frozen_external_run(_data_root())
    sid = await queue.enqueue("u1", "", "", input_mode="telemetry_multimodal")
    session_path = file_store._data_root() / "sessions" / f"{sid}.json"
    session = json.loads(session_path.read_text(encoding="utf-8"))
    session["kovaak_run_id"] = 42
    session_path.write_text(json.dumps(session), encoding="utf-8")
    assert await queue.claim_next(worker.WORKER_ID) is not None
    job = _telemetry_job(ext_dir)
    job["id"] = sid
    job["input_snapshot"]["scenario_resolution"] = _static_scenario_resolution()

    def identity_evidence_commit(_job, result, **_kwargs):
        return result

    with patch(
        "webapp.backend.queue.claim_next", new=AsyncMock(return_value=job),
    ), patch(
        "webapp.backend.queue.heartbeat", new=AsyncMock(return_value=True),
    ), patch(
        "webapp.backend.worker._establish_managed_video_baseline",
        return_value=None,
    ), patch(
        "webapp.backend.worker._assert_managed_video_matches_snapshot_with_baseline",
        return_value=None,
    ), patch(
        "webapp.backend.worker.run_native_analysis",
        return_value=(_native_result_stub(), None),
    ), patch(
        "webapp.backend.worker._maybe_commit_analysis_evidence",
        side_effect=identity_evidence_commit,
    ):
        assert await worker.process_one() is True

    result = file_store.read_json(f"sessions/{sid}.json")["result"]
    assert result["evidence"]["availability"]["mp4"] == "missing"
    assert result["evidence"]["sources"]["mp4"]["availability"] == "missing"
    assert result["artifact_manifest"] is not None
    session = file_store.read_json(f"sessions/{sid}.json")
    assert session["partial_outcome"] == {
        "status": "partial",
        "native_preserved": True,
        "visual_status": "unavailable",
        "reason_code": "video_unavailable",
    }


@pytest.mark.asyncio
async def test_tracking_adapter_timeout_falls_back_to_outcome_only():
    """When tracking analysis exceeds the time limit, keep outcome_only along with an explicit degrade reason."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)

    def slow_adapter(_job, _visual):
        time.sleep(0.3)
        return _family_fixture()

    with patch.object(worker, "FAMILY_ANALYSIS_TIMEOUT_SECONDS", 0.05):
        mocks = await _run_process_one(job, tracking_analysis=slow_adapter)

    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == "scenario_outcome_only.v1"
    assert result["deterministic"]["support_status"] == "outcome_only"
    assert result["deterministic"]["limitations"] == [
        "continuous_tracking_analysis_unavailable",
    ]
    assert {"code": "continuous_tracking_analyzer_unavailable"} in result["warnings"]


def _baseline_scenario_resolution(aim_family: str) -> dict:
    """Baseline-tier resolution (telemetry_observed classification, unlisted -- matching the 0901 real-device 33/34
    session snapshot basis): dispatch lands on {family}.baseline.v1."""
    resolution = _scenario_resolution()
    resolution.update({
        "aim_family": aim_family,
        "display_name": f"Fixture {aim_family}",
        "scenario_profile_ref": None,
        "classification_source": "telemetry_observed",
        "classification_confidence": "candidate",
        "profile_status": "unknown",
        "reviewed_at": None,
        "source_refs": [],
        "supersedes": [],
        "manifest_status": "unlisted",
        "fixture_ref": None,
        "review_source_ref": None,
        "manifest_reviewed_at": None,
        "family_gate_refs": [],
        "allowed_analyzers": [f"{aim_family}.baseline.v1"],
        "allowed_metric_families": ["outcome", "input_kinematics"],
        "claim_ceiling": "descriptive_only",
        "target_motion": {"model": "static", "target_count_model": "concurrent"},
        "limitations": ["exact_visual_profile_unavailable"],
    })
    return resolution


def _dynamic_family_fixture() -> dict:
    """Minimal stub for run_dynamic_clicking_analysis (shape aligned with _family_fixture)."""
    metric_key = "dynamic_clicking.normalized_click_error"
    fixture = _family_fixture()
    fixture.update({
        "schema_version": "dynamic_clicking_analysis.v1",
        "analysis_version": "dynamic_clicking.v1",
        "analysis_type": "dynamic_clicking",
    })
    metric = next(iter(fixture["metrics"].values()))
    metric.update({
        "metric_key": metric_key,
        "metric_version": f"{metric_key}.v1",
    })
    fixture["metrics"] = {metric_key: metric}
    return fixture


@pytest.mark.asyncio
async def test_baseline_dispatch_with_telemetry_uses_producer():
    """baseline tier + telemetry source: producer is called (ground truth projected into the evidence chain),
    CV subprocess is not triggered, result stays at baseline tier with no degraded flag (regression of 0901 real-machine 33/34
    silently skipping telemetry)."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)
    job["input_snapshot"]["scenario_resolution"] = _baseline_scenario_resolution(
        "dynamic_clicking",
    )

    mocks = await _run_process_one(
        job,
        telemetry_builder=MagicMock(return_value=_telemetry_visual_stub()),
        native_analysis=lambda *_args, **_kwargs: (_native_result_stub(), None),
    )

    mocks["builder"].assert_called_once()
    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == "dynamic_clicking.baseline.v1"
    assert result["analysis_type"] == "dynamic_clicking"
    assert not [
        warning for warning in result["warnings"]
        if str(warning.get("code", "")).startswith("external_telemetry_unavailable")
    ]


@pytest.mark.asyncio
async def test_baseline_producer_failure_lands_outcome_only_with_marker():
    """baseline tier + producer failure + video available: CV has been retired (2026-10-24),
    no longer fall back to the CV subprocess; the result carries the external_telemetry_unavailable degraded marker
    (_mark_telemetry_fallback), and baseline input kinematics are still produced as usual."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)
    job["input_snapshot"]["scenario_resolution"] = _baseline_scenario_resolution(
        "continuous_tracking",
    )
    job["video_path"] = "managed.mp4"

    def _boom(_job):
        raise worker.TelemetryPipelineError("telemetry_projection_failed")

    mocks = await _run_process_one(
        job,
        telemetry_builder=_boom,
        native_analysis=lambda *_args, **_kwargs: (_native_result_stub(), None),
    )

    mocks["builder"].assert_called_once()
    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == "continuous_tracking.baseline.v1"
    marker = "external_telemetry_unavailable:telemetry_projection_failed"
    assert {"code": marker} in result["warnings"]
    assert marker in result["deterministic"]["limitations"]


@pytest.mark.asyncio
async def test_baseline_without_telemetry_keeps_previous_path():
    """baseline tier without telemetry source: touches neither the producer nor the CV visual pipeline; behavior is identical to before
    the change (the generic visual path is out of scope for this test)."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir, with_telemetry=False)
    job["input_snapshot"]["scenario_resolution"] = _baseline_scenario_resolution(
        "dynamic_clicking",
    )

    mocks = await _run_process_one(
        job,
        telemetry_builder=MagicMock(),
        native_analysis=lambda *_args, **_kwargs: (_native_result_stub(), None),
    )

    mocks["builder"].assert_not_called()
    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == "dynamic_clicking.baseline.v1"
    assert "external_telemetry_unavailable" not in str(result["warnings"])


@pytest.mark.asyncio
async def test_static_native_without_telemetry_degrades_visual_without_cv():
    """static (native_flicking.v1) without telemetry source: producer is not called; CV is retired
    (2026-10-24), visual validation degrades with telemetry_source_unavailable,
    native input kinematics are still produced as usual."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir, with_telemetry=False)
    job["input_snapshot"]["scenario_resolution"] = _static_scenario_resolution()
    job["video_path"] = "managed.mp4"

    mocks = await _run_process_one(
        job,
        telemetry_builder=MagicMock(),
        native_analysis=lambda *_args, **_kwargs: (_native_result_stub(), None),
    )

    mocks["builder"].assert_not_called()
    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == worker.NATIVE_ANALYSIS_VERSION
    marker = "external_telemetry_unavailable:telemetry_source_unavailable"
    assert marker in str(result["warnings"])


@pytest.mark.asyncio
async def test_static_native_with_telemetry_uses_producer():
    """static (native_flicking.v1) + telemetry source: producer is called, CV subprocess is not triggered
    (branch-level regression anchor for existing wiring)."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)
    job["input_snapshot"]["scenario_resolution"] = _static_scenario_resolution()

    mocks = await _run_process_one(
        job,
        telemetry_builder=MagicMock(return_value=_telemetry_visual_stub()),
        native_analysis=lambda *_args, **_kwargs: (_native_result_stub(), None),
    )

    mocks["builder"].assert_called_once()
    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == worker.NATIVE_ANALYSIS_VERSION
    assert not [
        warning for warning in result["warnings"]
        if str(warning.get("code", "")).startswith("external_telemetry_unavailable")
    ]


@pytest.mark.asyncio
async def test_dynamic_dispatch_with_telemetry_uses_producer():
    """dynamic (dynamic_clicking.v1) + telemetry source: producer is called, CV subprocess is not
    triggered, family adapter consumes the producer artifact (branch-level regression anchor for existing wiring)."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)
    resolution = _static_scenario_resolution()
    resolution.update({
        "aim_family": "dynamic_clicking",
        "display_name": "Fixture Dynamic",
        "allowed_analyzers": [worker.DYNAMIC_CLICKING_ANALYSIS_VERSION],
        "allowed_metric_families": ["dynamic_clicking"],
        "claim_ceiling": "family_specific",
        "target_motion": {"model": "reactive", "target_count_model": "concurrent"},
    })
    job["input_snapshot"]["scenario_resolution"] = resolution

    async def _no_baseline(*_args, **_kwargs):
        return {"comparable": False, "reason": "no_baseline"}

    with patch(
        "webapp.backend.history_trends.matched_dynamic_baseline_for_user",
        new=AsyncMock(side_effect=_no_baseline),
    ):
        mocks = await _run_process_one(
            job,
            telemetry_builder=MagicMock(
                return_value=_telemetry_visual_stub(enabled_families=("dynamic_clicking",)),
            ),
            dynamic_analysis=lambda _job, _visual, _bundle: _dynamic_family_fixture(),
        )

    mocks["builder"].assert_called_once()
    mocks["spawn"].assert_not_called()
    result = mocks["result"]
    assert result["analysis_version"] == worker.DYNAMIC_CLICKING_ANALYSIS_VERSION
    assert result["analysis_type"] == "dynamic_clicking"
    assert not [
        warning for warning in result["warnings"]
        if str(warning.get("code", "")).startswith("external_telemetry_unavailable")
    ]


def test_replay_ignores_overwritten_shared_rounds_index():
    """Product-level regression for cross-round contamination: when replaying a frozen run, the shared
    rounds_index pointed to by merge_manifest has been overwritten by a later import (same round number, same file name, different t_start and
    targets). Producer identity must come only from this round's meta -- identical bit-for-bit to the
    normalized JSON output produced when the shared index file does not exist."""
    ext_dir = _write_frozen_external_run(_data_root())
    shared_index = _data_root() / "external" / "shared-rounds-index.json"
    shared_index.write_text(json.dumps({
        "format_version": 1,
        "generator": "later-import",
        "params": {},
        "sources": [{
            "source": "later_session/round_01.jsonl",
            "outdir": "E:/ACData/later_session",
            "rounds": [{
                "round": 1,
                "file": "round_01.jsonl",
                "t_start": 55.5,
                "t_end": 56.0,
                "n_targets": 1,
                "targets": [{
                    "tid": 7,
                    "addr": 4294967295,
                    "addr_hex": "0xffffffff",
                    "n_lives": 1,
                    "lives": [{"t_start": 55.5, "t_end": 56.0, "n": 32}],
                }],
            }],
        }],
    }), encoding="utf-8")
    manifest_path = ext_dir / "merge_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["rounds_index"] = str(shared_index)
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    job = _telemetry_job(ext_dir)
    visual_polluted = worker._build_external_telemetry_visual_result(job)

    assert set(visual_polluted["local_samples"]) == {
        "crosshair.position", "target.0.position",
    }
    assert visual_polluted["video_time_mapping"]["source_pts_origin_ms"] == 0.0
    assert visual_polluted["safe_summary"]["track_count"] == 1
    assert visual_polluted["safe_summary"]["event_counts"]["kill"] == 1

    shared_index.unlink()
    visual_clean = worker._build_external_telemetry_visual_result(job)
    assert json.dumps(visual_clean, sort_keys=True) == json.dumps(
        visual_polluted, sort_keys=True,
    )


def test_frozen_origin_t_anchor_corrected():
    """[fix 2026-10-05e] Pre-padded scenario origin_t anchor correction: frame-domain round window start = canonical
    window start − epoch anchor. Anchor prefers alignment.t0_epoch_from_index (exact); if missing, falls back to
    meta.time.epoch_anchor.epoch_start_est (filename est ±1s); if both missing → don't write
    origin_t (producer falls back to the old t_start semantics). The old semantics took the rounds_index round start
    (including capture pre-padding) as the origin, so the canonical window was shifted early overall (run 54095 measured 7.88s early:
    cut in the pre-round junk segment, dropped end-of-round kills, and mixed in the natural ending segment, which was misjudged as a kill)."""
    ext_dir = _write_frozen_external_run(_data_root())
    job = _telemetry_job(ext_dir)
    window = dict(CANONICAL_WINDOW)
    window["start_ms"] = 1_000_000
    window["end_ms"] = 1_001_000
    window["duration_ms"] = 1_000
    job["input_snapshot"]["canonical_time_window"] = window

    def set_manifest_anchor(anchor):
        manifest_path = ext_dir / "merge_manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if anchor is None:
            manifest["alignment"].pop("t0_epoch_from_index", None)
        else:
            manifest["alignment"]["t0_epoch_from_index"] = anchor
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    def set_meta_est(est):
        meta_path = ext_dir / "meta.json"
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if est is None:
            meta["time"].pop("epoch_anchor", None)
        else:
            meta["time"]["epoch_anchor"] = {
                "method": "filename_wallclock",
                "epoch_start_est": est,
                "precision_s": 1.0,
                "year_assumed": 2026,
            }
        meta_path.write_text(json.dumps(meta), encoding="utf-8")

    set_manifest_anchor(999.74)
    visual = worker._build_external_telemetry_visual_result(job)
    assert visual["video_time_mapping"]["source_pts_origin_ms"] == pytest.approx(260.0)
    kills = [e["start_ms"] for e in visual["event_bundle"]["events"]
             if e["event_kind"] == "kill"]
    assert kills == [1000240]

    set_manifest_anchor(None)
    set_meta_est(999.75)
    visual_est = worker._build_external_telemetry_visual_result(job)
    assert visual_est["video_time_mapping"]["source_pts_origin_ms"] == pytest.approx(250.0)
    assert [e["start_ms"] for e in visual_est["event_bundle"]["events"]
            if e["event_kind"] == "kill"] == [1000250]

    set_meta_est(None)
    visual_legacy = worker._build_external_telemetry_visual_result(job)
    assert visual_legacy["video_time_mapping"]["source_pts_origin_ms"] == 0.0
