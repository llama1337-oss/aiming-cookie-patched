"""Task-level analysis deadline and phase zombie sweep ([fix 2026-10-04] item A).

Covers three things:
1. process_one's wait_for total budget: a hung analysis coroutine is cancelled, the job is marked
   analysis_deadline_exceeded (retryable), and the consumer loop keeps running unaffected;
2. queue.expire_stalled_analyses: running jobs whose phase start exceeds the budget are swept out-of-band as
   analysis_stalled (retryable); after the lease is cleared, the original worker's late terminal-state write cannot land;
3. recover_stale_jobs resets the phase/total clocks on requeue, so the sweep won't use the old attempt's
   start time to wrongly kill the healthy attempt just restarted after requeue.
"""

from __future__ import annotations

import threading
from datetime import datetime, timedelta, timezone

import pytest

from webapp.backend import queue, worker

TEST_WORKER = "test-worker:deadline"


def _iso(seconds_ago: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds_ago)).strftime(
        "%Y-%m-%dT%H:%M:%SZ",
    )


@pytest.mark.asyncio
async def test_process_one_enforces_total_budget_and_loop_survives(monkeypatch):
    """Analysis coroutine hangs past total budget: mark analysis_deadline_exceeded, consumer loop continues."""
    release = threading.Event()

    def _hanging_analysis(*args, **kwargs):
        # Simulate evidence write-to-disk/analysis hanging (runs in the thread pool; the event loop stays idle so the budget timer
        # can fire). The event is released in finally, so the thread pool doesn't wait the full
        # sleep duration when the event loop closes.
        release.wait(timeout=10)
        return None

    monkeypatch.setattr(worker, "ANALYSIS_TOTAL_BUDGET_SECONDS", 0.2)
    # CV retired (2026-10-24): run_analysis is no longer launched; the hang point moves to the video
    # baseline establishment, which every job runs in the thread pool at start.
    monkeypatch.setattr(worker, "_establish_managed_video_baseline", _hanging_analysis)

    sid = await queue.enqueue("u-deadline", "/tmp/v.mp4", "/tmp/s.csv")
    try:
        handled = await worker.process_one()
        # True=handled (success or failure): TimeoutError is contained inside process_one, not leaked.
        assert handled is True
        session = await queue.get_session(sid)
        assert session["status"] == "failed"
        assert session["error"]["code"] == "analysis_deadline_exceeded"
        assert session["error"]["retryable"] is True
        # Lease cleared: user can retry, and the original worker's late terminal-state write cannot land.
        assert session["worker_id"] is None
        assert session["lease_expires_at"] is None
        assert session["failure_domain"] == "kinematics"
        # Queue empty; consumer loop makes a normal idle pass and exits this round.
        assert await worker.process_one() is False
    finally:
        release.set()


@pytest.mark.asyncio
async def test_expire_stalled_analyses_fails_phase_expired_and_blocks_late_write():
    """Running jobs whose phase start exceeds budget are swept as analysis_stalled; late terminal state is blocked."""
    sid = await queue.enqueue("u-stalled", "", "")
    job = await queue.claim_next(TEST_WORKER)
    assert job is not None and job["id"] == sid
    session = queue._load_session(sid)
    assert isinstance(session, dict)
    # analyzing_video budget is 900s: set the phase start back to 901s ago to simulate this phase hanging.
    session["task_phase"] = "analyzing_video"
    session["phase_started_at"] = _iso(901)
    queue._save_session(session)

    assert await queue.expire_stalled_analyses() == {"stalled": 1}
    swept = await queue.get_session(sid)
    assert swept["status"] == "failed"
    assert swept["error"]["code"] == "analysis_stalled"
    assert swept["error"]["retryable"] is True
    assert swept["worker_id"] is None
    assert swept["lease_expires_at"] is None
    # Lease already cleared by the sweep: the original worker's late mark_failed must be blocked by the lease check.
    assert await queue.mark_failed(sid, "late zombie", worker_id=TEST_WORKER) is False


@pytest.mark.asyncio
async def test_expire_stalled_analyses_spares_fresh_and_sweeps_total_budget():
    """Within budget is untouched; live zombies with fast-rotating phases are swept by the started_at total-budget fallback."""
    fresh = await queue.enqueue("u-fresh", "", "")
    fresh_job = await queue.claim_next(TEST_WORKER)
    assert fresh_job is not None and fresh_job["id"] == fresh

    zombie = await queue.enqueue("u-zombie", "", "")
    zombie_job = await queue.claim_next(TEST_WORKER)
    assert zombie_job is not None and zombie_job["id"] == zombie
    # Phase clock keeps getting reset by set_task_phase (seemingly progressing), but total task duration has blown past the limit.
    session = queue._load_session(zombie)
    assert isinstance(session, dict)
    session["phase_started_at"] = _iso(10)
    session["started_at"] = _iso(1900)
    queue._save_session(session)

    assert await queue.expire_stalled_analyses() == {"stalled": 1}
    # Healthy jobs within budget are unaffected; the live zombie is swept by the total-budget fallback.
    assert (await queue.get_session(fresh))["status"] == "running"
    assert (await queue.get_session(zombie))["status"] == "failed"
    assert (await queue.get_session(zombie))["error"]["code"] == "analysis_stalled"


@pytest.mark.asyncio
async def test_recover_stale_requeue_resets_attempt_clocks():
    """requeue resets phase_started_at/started_at: the new attempt doesn't inherit the old start times."""
    sid = await queue.enqueue("u-requeue", "", "")
    job = await queue.claim_next(TEST_WORKER)
    assert job is not None and job["id"] == sid
    session = queue._load_session(sid)
    assert isinstance(session, dict)
    # Lease expired + attempts not exhausted → requeue path.
    session["lease_expires_at"] = _iso(1)
    session["phase_started_at"] = _iso(1200)
    session["started_at"] = _iso(1900)
    queue._save_session(session)

    result = await queue.recover_stale_jobs()
    assert result == {"requeued": 1, "failed": 0}
    requeued = await queue.get_session(sid)
    assert requeued["status"] == "queued"
    assert requeued["phase_started_at"] is None
    assert requeued["started_at"] is None
    # Next claim rebuilds both clocks, so the sweep won't misjudge it as a zombie using the old attempt's start time.
    claimed = await queue.claim_next(TEST_WORKER)
    assert claimed is not None and claimed["id"] == sid
    reclaimed = await queue.get_session(sid)
    assert reclaimed["started_at"] is not None
    assert reclaimed["phase_started_at"] is not None
    assert await queue.expire_stalled_analyses() == {"stalled": 0}
