# 2026-07-09 Full Review (Code + Tests + Theory + Product)

> 9 agents reviewed in parallel. Only 1 day since the last review (07-08), and the code changed by only 1 fix commit (5a5bb84, 4 low-risk spots). So this review is positioned ≠ repeating yesterday's, but rather: **verify yesterday's fixes / re-check must-fix items still unfixed / dig into omissions / fill in dimensions missing yesterday (test quality + security in depth)**. Sub-reports are in the same directory.

## Overview

| # | Agent | Health | C | H | M | L |
|---|---|---|---|---|---|---|
| 01 | coach runtime | B+ | 0 | 0 | 3 | 4 |
| 02 | coach report chain | A- | 0 | 0 | 0 | 3 |
| 03 | flicking main line | Yellow-green | 0 | 3 | 3 | 3 |
| 04 | tracking+CV+CLI | B- | 0 | 3 | 4 | 4 |
| 05 | webapp backend + security | **C** | 2 | 4 | 7 | 6 |
| 06 | webapp frontend | B+ | 1 | 1 | 6 | 4 |
| 07 | test quality + regression | C | 1 | 3 | 6 | 4 |
| 08 | theory consistency | 8.5/10 | 0 (implementation bugs) | — | — (4 naming debts) | — |
| 09 | product/PRD/YAGNI | A | 0 deviations | — | — | — |

**Code + test dimensions total: ~4C / 14H / 29M / 28L** (theory/product dimensions have no C/H, non-blocking)

## ⚠️ Core conclusion: not a regression, but "yesterday's must-fixes not finished + deeper review"

Compared with 07-08 (0C/11H/27M/29L) → 07-09 (~4C/14H/29M/28L), C/H appear to rise, but the root cause is three things, **not code deterioration**:

1. **Of yesterday's "5 must-fix items", only 2 were done** (5a5bb84 fixed the low-risk sys.exit + profiles ROOT_CAUSES). The truly high-risk **IDOR / pan_tracker try/finally / CSV NaN were never touched** — reconfirmed and escalated this time.
2. **Several of yesterday's tracking-domain Ms were escalated to H after deeper analysis** (VideoWriter leak / cross_x NaN propagation / HSV wraparound failure); 07-08 fixed the one in video.py, but these 3 were rated M yesterday and H today.
3. **Two new dimensions** (07 test quality, 05 security in depth) are agents that didn't exist yesterday, exposing blind spots not reviewed yesterday (IDOR without tests, TOCTOU, rate limit, stale job, etc.).

**No regressions**: all 4 fixes from yesterday (5a5bb84) verified; the 07-07 fixes are all still in place; baseline tests/ 127 + webapp/ 47 passed.

## Status of yesterday's 5 must-fix items (key signal)

| # | Yesterday's (07-08) must-fix item | Today's status | Notes |
|---|---|---|---|
| 1 | webapp IDOR (H-3, must-fix #1) | ❌ **Unfixed → escalated to C-1** | Clear blocker: `queue.py` doesn't return user_id |
| 2 | analysis.py sys.exit(1) (H-3) | ✅ **Fixed** (5a5bb84) | Verified |
| 3 | VideoCapture 2 missed spots (H-1/H-2) | 🟡 **Half fixed** | video.py ✅; **pan_tracker.py:141-184 still unfixed** (03 H-1) |
| 4 | Zero-kill CSV NaN crash (H-2) | ❌ **Unfixed** (03 H-2) | `math.ceil(NaN)` ValueError, crashes on valid scenarios |
| 5 | profiles ROOT_CAUSES missing decel_frac low (H1) | ✅ **Fixed** (5a5bb84) | Three-layer root-cause chain complete |

**2/5 must-fix items completed (40%)**, and the unfinished ones are all high-risk. This is the signal from this review that most demands action.

## Cross-domain patterns (common issues)

1. **Resource management (VideoCapture/VideoWriter) has never been closed out** — 07-07 fixed 5 spots, 07-08 found 2 missed (pan_tracker + video), 07-08 fixed video, and today found **pan_tracker.compute_pan_trajectory (03 H-1, still unfixed) + calibration_cli VideoWriter (04 H-1, newly found) + app.py:85 (04 L-1)**. "Full VideoCapture coverage" hasn't been fully achieved across three review rounds; recommend switching to a unified `_open_video` context manager to close it out in one go (yesterday's README already proposed this).

2. **Test blind spots coincide exactly with unfixed must-fix items** — IDOR has no tests (07 C), CSV all-miss has no tests (07 H), pan_tracker try/finally has no tests (07 H). Of the 4 fixes in 5a5bb84, only 1 has indirect tests. **The test suite failed to expose any bug marked must-fix yesterday**, meaning the test strategy needs three added dimensions: "cross-user privilege escalation / boundary conditions / resource management". CV/vision/analysis/pan_tracker have almost no unit tests.

3. **Budget billing mechanism is inconsistent in multiple places** — the chat path misses recording cost when `reply=None` but the LLM was already called (05 H-1) + hardcoded DeepSeek unit price becomes inaccurate when switching provider (05 M-4) + long history underestimates input tokens (05 L-4) + TOCTOU in both chat/analyze (05 H-2/H-3). The billing wall must be fixed as a whole before Phase B freemium, not patched.

4. **The 4 naming debts are well marked and diagnostic rules are safe** — submovement_overlap (fixed) / PTC / speed_mismatch / accel_mismatch, all threshold=None or severity=info/watch, never triggering hard diagnoses (08). The theory layer has 0 implementation bugs; all 8 flicking fairness metrics verified to match academic anchors.

5. **Architectural separation remains clean** — kovaak_tracker has zero dependency on webapp.backend, worker is pure functions with no FastAPI/DB coupling, all dependencies are actually used with no redundancy, no dead parameters (09). Confirms PRD §9 "evolve existing assets without waste".

## Top items to fix (by impact × urgency)

### 🔴 Must fix (before v1 open registration)
1. **webapp IDOR** (05 C-1) — no `/api/sessions/{id}/...` endpoint has an ownership check; session_id can be enumerated to read others' videos/diagnoses/chat + consume others' budget. **Blocker: the SELECT at `queue.py:111-112` doesn't include the user_id column**; first change queue.py to return user_id, then add `if s["user_id"] != x_user_id: raise 403` to each endpoint.
2. **pan_tracker try/finally** (03 H-1, yesterday's must-fix #3) — `compute_pan_trajectory` locks the file on Windows exceptions. 5-line fix.
3. **CSV all-miss NaN crash** (03 H-2, yesterday's must-fix #4) — `math.ceil(NaN)` ValueError, crashes on valid KovaaK scenarios. 6-line fix.
4. **calibration_cli VideoWriter leak** (04 H-1) — `writer.release()` is outside finally; on exception it locks calibration_check.mp4. 2-line fix.

### 🟡 Billing/concurrency (before Phase B freemium wall goes up)
5. **Budget accounting inconsistency** (05 H-1) — change the chat path to "record cost whenever backend is not None".
6. **TOCTOU ×2** (05 H-2/H-3) — add a per-user `asyncio.Lock` to chat; wrap check+enqueue in `BEGIN IMMEDIATE` for analyze.
7. **DB_PATH defaults to a relative path** (05 H-4) — web/worker started from different directories connect to different DBs; switch to an absolute path.
8. **Worker stale job + no timeout** (05 M-1/M-2) — after a crash the job stays stuck in running and permanently locks the user; a bad video hangs the entire worker. Add timeout + stale reclamation.

### 🟠 Defensive (newly found H, low cost)
9. **analysis.py cross_x NaN propagation** (04 H-2) — `load_tracking_data` only filters ball_x; when cross_x is None all metrics are polluted by NaN. 1-line fix (add `& df["cross_x"].notna()`).
10. **vision.py HSV wraparound failure** (04 H-3) — `get_hsv_range` never produces a wraparound range, the wraparound branch of `_make_mask` is dead code, and red target detection has low recall. 5-line fix.
11. **flicking peak_v=0 division by zero** (03 H-3) — `peak_v <= 0` guard. 1-line fix.

### 🟢 Documentation honesty (non-blocking)
12. **Correct tracking-coach spec §1.1-1.3** (04 M-3 + 08) — the spec uses "per-frame sampling ≠ constant" to deny CLAUDE.md's v_c=0, but 08 disproves it mathematically (Savitzky-Golay doesn't inject noise into constants, `np.gradient` strictly returns 0 for constants, and the comment at `advice_tracking.py:155` also admits the dominant term of v_rel is target velocity). **CLAUDE.md is right, spec §1 is wrong**.
13. **5a5bb84 submovement_overlap docstring** — verified accurate and sufficient (08).

### 🔵 Cleanup ROI (non-blocking, removes ~470 lines)
14. **Old flicking pipeline ~280 lines + aligner.py 159 lines + analyze_flicking_video 50 lines** (03 + 09 D-1/2/3) — 0% runtime, 0% tests, zero API exposure. Highest ROI.
15. **Miscellaneous**: `direction_deg` (computed but never read, 6 lines), `save_uploaded_video` (5 lines), orphan .pyc files.

## ⚠️ Pending decisions (including 2 conflicting agent conclusions, needs Diandian's sign-off)

### Conflicting items (two agents gave opposite recommendations)

- [x] **narrator dual track → decided: delete**. ⚠️ Timeline correction: 02/09's claims of "not called for 17 months / replaced 2024-11 / modified 2025-02" are subagent hallucinations — verified via git: narrator introduced 6-28, replaced by agent 7-5, retired for only ~4 days. The code facts hold (report.py only imports agent, providers.generate is only called by narrator, no trigger entry point), so delete. **Executed (07-09)**: narrator.py + test_narrator.py removed, providers dropped generate + LLMBackend Protocol + narrowed return types, docstrings cleaned up; tests 116 + webapp 47 passed. The 7 KB text references in agent_kb are kept.
- [x] **Forced redirect on processing completion → ruling: leave as-is for now (changing it now is worse)**. 06 rated it Critical vs 09 rated it a minor deviation; adopted 09 and added the key point: the toast/badge components aren't built yet (PRD item 11 pending), so removing `router.push` now leaves users with no feedback on completion (worse than now). Recorded as "when the toast/badge components + background processing land, replace the redirect with a toast at the same time", **not Critical**.

### Consensus items (no disagreement among agents, ready to execute once confirmed)

- [x] **IDOR fix timing → do A (ownership) before v1, B waits for Clerk**. Diandian confirmed v1 open registration is near: before opening, the minimal ownership fix is mandatory (queue.py returns user_id + 403 check on each endpoint, prevents enumeration); Clerk signature verification (prevents forged user_id) waits for slice 3.
- [x] **Old flicking pipeline → delete**. 03 + 09 agree (0% runtime/0% tests/zero calls): the entire aligner.py + ~280 lines of old functions in flicking.py + ~50 lines of pan_tracker.analyze_flicking_video. Execution: first precisely delineate old vs. active function boundaries, then delete + verify with tests.
- [x] **spec §1 → revise spec to acknowledge v_c=0**. 04+08 agree (CLAUDE.md is right, spec §1's mathematical argument is wrong). Diandian confirmed that the crosshair being fixed at screen center is an implementation fact. Revise spec §1.1-1.3 to align with CLAUDE.md, keep the metric as info/watch, and change the rationale to "target velocity is a useful contextual signal". Docs only, no code changes.
- [x] **Folder memory → not a bug, correct the PRD §13 description**. 06+09 confirm Chromium shares directory memory across the same origin (browser behavior, not a code bug); ⚠️ 06's "naturally separate" vs 09's "shared" contradict each other and weren't tested. **Diandian's addition: the app will later be packaged as a desktop app without a browser, so this issue won't reproduce in the target form**. Annotate PRD §13 with "browser behavior in the web form; does not reproduce in the desktop form".
- [ ] **Add evolution notes to outdated specs** (09) — annotate the top of `2026-06-28-ai-aim-coach-design.md` + `progress-loop-design.md` with what superseded them.

## 5a5bb84 fix verification (no regressions)

| Fix | Domain | Verification | Regression test |
|---|---|---|---|
| analysis.py sys.exit→raise + remove import | 04 | ✅ | ❌ None (07) |
| profiles.py ROOT_CAUSES add decel_frac low | 02 | ✅ Three-layer root-cause chain complete | ✅ Indirect (07) |
| video.py get_video_metadata try/finally | 04 | ✅ | ❌ None (07, bypassed by mock) |
| flicking.py submovement_overlap docstring | 03/08 | ✅ Accurate and sufficient | N/A |

**All 4 fixes are correct with no regressions. But 3 of the 4 have no regression test coverage** (07 H), and the profiles one is only indirectly covered. Future fixes should come with tests.

## Positive findings (worth keeping)

- **All 8 flicking fairness metrics match academic anchors** (03/08): SPARC (Balasubramanian 2012), Fitts throughput, linearity, decel_frac, path_efficiency, reverse_ratio, peak_position are implemented correctly.
- **Zero architectural dependency** (09): kovaak_tracker has zero dependency on webapp.backend, worker is pure functions, moving to a local sidecar requires no decoupling.
- **Strict frontend typing + strong a11y awareness** (06): types.ts consistent with schemas.py, AbortController used correctly, elegant timestamp linking.
- **Honest theory layer** (08): PTC/J-E/TBR naming debts are all honestly annotated in docs, and J/E+TBR code was cleaned up with no leftovers.
- **No flaky tests, no dead tests** (07), unit/integration ratio ~40/60 is healthy.

## Sub-report index

| # | Report | Dimension | Health |
|---|---|---|---|
| 01 | [coach-runtime.md](01-coach-runtime.md) | Code — agent loop/tool/KB/providers | B+ |
| 02 | [coach-report.md](02-coach-report.md) | Code — report/diagnosis/plan/visualization/narrator | A- |
| 03 | [flicking.md](03-flicking.md) | Code — flicking main line + fairness metrics | Yellow-green |
| 04 | [tracking-cv.md](04-tracking-cv.md) | Code — tracking + CV + CLI | B- |
| 05 | [webapp-backend.md](05-webapp-backend.md) | Code — webapp backend + security in depth | C |
| 06 | [webapp-frontend.md](06-webapp-frontend.md) | Code — webapp frontend | B+ |
| 07 | [tests.md](07-tests.md) | Tests — quality + regression coverage | C |
| 08 | [theory.md](08-theory.md) | Theory — metric anchors + naming debt | 8.5/10 |
| 09 | [product-yagni.md](09-product-yagni.md) | Product — PRD alignment + YAGNI + dead code | A |
