"""[regression 2026-10-05] Degradation log diagnosability + regression lock for removal of the science-stack prewarm gate.

Background correction: the packaged build's outcome_only degradation was once attributed to "prewarm gate dynamic reference failure"; that conclusion
has been disproven - the measured root cause is a conflict between the parent pipe read and SciPy import (fixed on the parent pipe side);
child-process prewarm can only warm caches, it cannot fix the main process DLL lock. The lifespan auto-spawn and the worker's
up-to-1500s prewarm wait gate before claiming analysis have been removed entirely (handle/constant deleted too). This file keeps:
1. Regression lock: process_one must no longer have a prewarm wait or child-process spawn before claiming.
2. Degradation warning must carry the __cause__ type and summary (600s timeout vs. a real analyzer error
   must be distinguishable in the bug-report bundle) - this diagnosis is kept.
3. Telemetry producer logs timing when it actually runs (bug-report bundle timeline).
"""
from __future__ import annotations

import asyncio
import logging
import subprocess

import webapp.backend.config as config
import webapp.backend.worker as worker

_WORKER_LOGGER = "webapp.backend.worker"


async def _no_op_async(*args, **kwargs):
    return None


async def _async_result(value):
    return value


def test_process_one_claims_without_science_prewarm_gate(monkeypatch, caplog):
    """Regression lock (1005 prewarm gate removal): no prewarm wait or child-process spawn before claiming.

    Historical implementation: lifespan spawned a prewarm child process and wrote its handle into config; process_one, before
    queue.claim_next, waited for it to exit (up to 1500s fallback). The gate was removed with the root-cause fix:
    the measured deadlock root cause is a conflict between the parent pipe read and SciPy import (fixed on the parent pipe side); child-process
    prewarm cannot fix the main process DLL lock. This test simulates the worst case - a leftover handle still on config,
    and Popen disabled: if the gate is reintroduced, wait will appear before claim (event-order assertion
    fails), or a spawn happens (recorded by the Popen probe); either makes this test fail.
    """
    events: list[str] = []

    class _PrewarmHandleSpy:
        def wait(self, timeout) -> int:
            events.append(f"prewarm_wait:{timeout}")
            return 0

    # raising=False: the constant was deleted; this specifically simulates "someone in the future writes the handle back into config".
    monkeypatch.setattr(
        config, "SCIENCE_PREWARM_CHILD", _PrewarmHandleSpy(), raising=False,
    )

    def _forbidden_popen(*args, **kwargs):
        events.append("popen")
        raise AssertionError("process_one must not spawn a child process before claiming (science-stack prewarm gate)")

    monkeypatch.setattr(subprocess, "Popen", _forbidden_popen)

    async def _fake_claim_next(worker_id):
        events.append("claim_next")
        return None

    monkeypatch.setattr(worker.queue, "claim_next", _fake_claim_next)

    with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER):
        handled = asyncio.run(asyncio.wait_for(worker.process_one(), timeout=15))

    assert handled is False
    # The only allowed event is the claim itself: no wait blocking, no spawn.
    assert events == ["claim_next"]
    assert "science prewarm gate waited" not in caplog.text


def test_telemetry_visual_producer_logs_timing(monkeypatch, caplog):
    """The telemetry visual producer must log timing when it actually runs (one INFO line)."""
    monkeypatch.setattr(
        worker, "_external_telemetry_source", lambda job: {"availability": "available"},
    )
    monkeypatch.setattr(
        worker, "_build_external_telemetry_visual_result", lambda job: {"safe_summary": {}},
    )

    with caplog.at_level(logging.INFO, logger=_WORKER_LOGGER):
        visual, code = asyncio.run(worker._external_telemetry_visual_or_none({"id": 7}))

    assert visual == {"safe_summary": {}}
    assert code is None
    assert any(
        "external telemetry visual producer" in record.getMessage()
        and "took=" in record.getMessage()
        for record in caplog.records
    )


def test_continuous_tracking_degradation_warning_includes_cause(
    monkeypatch, caplog,
):
    """When the adapter fails and falls to outcome_only degradation, the warning must expose the underlying exception type."""
    job = {
        "id": 101,
        "input_mode": "multimodal",
        "kovaak_run_id": 555,
        "input_snapshot": {
            "schema_version": "analysis_input_snapshot.v1",
            "sources": {},
        },
    }

    async def _fake_telemetry_visual(job_):
        return {"safe_summary": {}}, None

    def _boom(job_, visual_result):
        raise ValueError("simulated cold import wedge")

    # _maybe_commit_analysis_evidence is called via asyncio.to_thread; it is a sync function.
    def _passthrough_commit(job_, result, **kwargs):
        return result

    # Keep only the real logic needed by the path under test; mock out the other side paths (directly related to this branch).
    monkeypatch.setattr(worker, "_heartbeat_loop", _no_op_async)
    # [perf P0-1 2026-10-11] Video contract check seam changed to baseline agreement + stat recheck.
    monkeypatch.setattr(
        worker, "_establish_managed_video_baseline", lambda *a, **k: None,
    )
    monkeypatch.setattr(
        worker,
        "_assert_managed_video_matches_snapshot_with_baseline",
        lambda *a, **k: None,
    )
    monkeypatch.setattr(
        worker,
        "_scenario_dispatch",
        lambda job_, mode: worker.CONTINUOUS_TRACKING_ANALYSIS_VERSION,
    )
    monkeypatch.setattr(
        worker, "_parse_frozen_stats_for_visual", lambda snapshot: object(),
    )
    monkeypatch.setattr(worker, "_external_telemetry_visual_or_none", _fake_telemetry_visual)
    monkeypatch.setattr(worker, "run_continuous_tracking_analysis", _boom)
    monkeypatch.setattr(
        worker,
        "_build_outcome_only_result_v2",
        lambda *a, **k: {"warnings": [], "limitations": []},
    )
    monkeypatch.setattr(worker, "_maybe_commit_analysis_evidence", _passthrough_commit)
    monkeypatch.setattr(worker, "_record_profile_contribution", _no_op_async)
    monkeypatch.setattr(worker.queue, "set_task_phase", _no_op_async)
    monkeypatch.setattr(worker.queue, "mark_done", lambda *a, **k: _async_result(True))
    monkeypatch.setattr(
        worker.analysis_output, "write_progressive_disclosure", lambda *a, **k: None,
    )

    with caplog.at_level(logging.WARNING, logger=_WORKER_LOGGER):
        asyncio.run(worker._execute_claimed_job(job, job["id"]))

    degradation_warnings = [
        record
        for record in caplog.records
        if record.levelno == logging.WARNING
        and "continuous tracking analysis unavailable" in record.getMessage()
    ]
    assert degradation_warnings, "degradation warning missing"
    message = degradation_warnings[0].getMessage()
    assert "continuous_tracking_analysis_unavailable" in message
    assert "ValueError" in message
    assert "simulated cold import wedge" in message
