"""1.3.10 hotfix regression: three-way consistency of static_clicking request type with dispatch/write-to-disk.

1.3.9 P0 (convicted by bug report bundle 20261005-191602): family type resolution mapped the request type of static_clicking scenarios
to "static_clicking", but the worker dispatch side's static native branch unconditionally
goes first (curated archive layer retired 2026-10-04), and the native analyzer always outputs "flicking" →
mark_done write-to-disk validation comparing analysis_result.v2 analysis_type against the request always blows up →
results never get written to disk, and a new user's cold-start first analysis is stuck at "queued" forever.

The regression locks three-way consistency: request type (analysis_service mapping) == dispatch engine (worker
_scenario_dispatch) actual output (native flicking) == write-to-disk validation expectation; it also locks
the pairing of "native_flicking.v1" and "flicking" (the dispatch key of the read_models family detail projection)
so it is not broken apart. Retries of poisoned sessions must correct the inherited type (queue.requeue_for_retry).
"""

from __future__ import annotations

import pytest

from webapp.backend import analysis_service, config, queue
from webapp.backend.contracts import validate_scenario_resolution_v1
from kovaak_tracker.scenario_profiles import _family_baseline_resolution


def _static_clicking_resolution() -> dict:
    resolution = _family_baseline_resolution(
        scenario_hash="hotfix-hash",
        display_name="1wall 6targets small",
        registry_version="test",
        manifest_version="test",
        aim_family="static_clicking",
        classification_source="name_heuristic",
        classification_confidence="candidate",
        target_motion={"model": "static", "target_count_model": "concurrent"},
        # limitations must not be empty for unlisted scenarios (contracts allow_empty applies only to active).
        limitations=["hotfix_regression_candidate"],
    )
    assert "static_clicking.baseline.v1" in resolution["allowed_analyzers"]
    validate_scenario_resolution_v1(resolution)
    return resolution


def _snapshot(resolution: dict) -> dict:
    return {
        "schema_version": "analysis_input_snapshot.v3",
        "scenario_resolution": resolution,
    }


def test_static_clicking_family_resolution_requests_flicking():
    # The 1.3.9 mapping returned "static_clicking" when allowed_analyzers contained baseline,
    # but that baseline branch is unreachable on the worker dispatch side → cold start always blows up. The request type must
    # match the dispatch engine's real output (native flicking → "flicking").
    snapshot = _snapshot(_static_clicking_resolution())
    assert analysis_service._analysis_type_for_snapshot(snapshot) == "flicking"


def test_static_clicking_dispatch_is_native_flicking_and_keypair_intact():
    from webapp.backend import worker

    resolution = _static_clicking_resolution()
    job = {
        "analysis_type": "flicking",
        "input_snapshot": _snapshot(resolution),
    }
    # The native branch unconditionally goes first; baseline is unreachable for static_clicking.
    assert worker._scenario_dispatch(job, "multimodal") == worker.NATIVE_ANALYSIS_VERSION
    assert worker._scenario_dispatch(job, "input_native") == worker.NATIVE_ANALYSIS_VERSION
    # The read_models family detail projection dispatches by (analysis_type, analysis_version);
    # if this pairing is broken apart, the whole family detail for static rounds becomes unsupported.
    assert worker.NATIVE_ANALYSIS_VERSION == "native_flicking.v1"
    assert analysis_service._analysis_type_for_snapshot(job["input_snapshot"]) == "flicking"


@pytest.mark.asyncio
async def test_retry_coerces_poisoned_static_clicking_request(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_ROOT", tmp_path / "managed")
    video = tmp_path / "v.mp4"
    video.write_bytes(b"video")
    sid = await queue.enqueue(
        "poison-owner", str(video), "",
        analysis_type="static_clicking",
        input_mode="multimodal",
        input_snapshot=_snapshot(_static_clicking_resolution()),
    )
    await queue.claim_next("retry-worker")
    await queue.mark_failed(sid, "analysis_result.v2 analysis_type must match", worker_id="retry-worker")

    retried = await queue.requeue_for_retry(sid)
    assert retried is not None
    # Inheriting the poisoned type as-is would make post-hotfix retries keep blowing up; it must be corrected to the dispatch engine's output.
    assert retried["analysis_type"] == "flicking"
