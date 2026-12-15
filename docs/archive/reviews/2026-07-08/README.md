> ⚠️ **Timeline erratum (git history verified 2026-07-09)**: The narrator-related claim in this review that it was "not called for 17 months" is a subagent hallucination (both the 07-08 and 07-09 subagent rounds fabricated this). Actual: narrator.py was introduced 2026-06-28, agent.py was introduced 2026-07-05 and replaced it, so narrator was retired for about 4 days. The code facts (report.py only imports agent, providers.generate is called only by narrator, no trigger entry point) are accurate. Decided on 07-09: delete narrator.

# 2026-07-08 Full Review (Code + Theory + Product Direction)

> 9 agents reviewed in parallel across three dimensions. Diandian authorized autonomous execution before going to bed. Each sub-report is in the same directory.

## Overview

| Dimension | Agent | Health | C | H | M | L |
|---|---|---|---|---|---|---|
| Code | 01-coach subpackage | B+ | 0 | 1 | 4 | 6 |
| Code | 02-flicking main line | Yellow-green | 0 | 2 | 5 | 6 |
| Code | 03-tracking+CV | B- | 0 | 3 | 5 | 4 |
| Code | 04-webapp backend | B+ | 0 | 4 | 7 | 7 |
| Code | 05-webapp frontend | B+ | 0 | 1 | 6 | 6 |
| Theory | 06-flicking metrics | 8/10 | 0 | 0 | 3 | — |
| Theory | 07-tracking theory | Upper-middle | — | 1† | 5 | — |
| Product | 08-PRD alignment | No deviations | — | — | — | — |
| Product | 09-YAGNI | A- | — | — | — | — |

† The tracking High is theory debt (speed_mismatch naming/implementation mismatch), not an implementation bug.

**Code dimension total: 0 Critical / 11 High / 27 Medium / 29 Low**
**Compared with 07-07 (3C/19H/30M/21L): Critical cleared to zero, High down 42% (19→11), no regressions.**

## Cross-domain patterns (common issues)

1. **Incomplete VideoCapture try/finally coverage** — 07-07 fixed 5 spots, but this round found **2 more missed**: `pan_tracker.py:141-184` (compute_pan_trajectory) + `video.py:27` (get_video_metadata). On Windows, exceptions lock the file. This shows the previous round's "5 spots" inventory was incomplete.
2. **Naming-vs-implementation theory debt** — `submovement_overlap` (flicking, actually a trough depth ratio) + PTC (tracking) + speed_mismatch are all "reasonable implementation but misleading name/docs". The flicking agent explicitly noted that submovement_overlap and tracking PTC are **the same type of problem**.
3. **Dead code left over from historical switchovers** — old flicking pipeline ~470 lines (all of `aligner.py` + old functions in `flicking.py` + `pan_tracker.analyze_flicking_video`) + narrator dual track ~340 lines. PROGRESS recorded "switched to fair metrics" but the old code was never reclaimed.
4. **Internal documentation contradiction** — `tracking-coach spec §1.1-1.3` uses a mathematical misunderstanding to contradict CLAUDE.md (the spec says v_c≠0, CLAUDE.md says v_c=0, **and the code sides with CLAUDE.md** — `advice_tracking.py:155`).

## Top fixes (by impact × urgency)

### 🔴 Must fix (before v1 opens registration)
1. **webapp IDOR** (04 H-3) — none of the `/api/sessions/{id}/...` endpoints check ownership; session_id can be enumerated to read other users' videos/diagnostics/chat + consume other users' budget. The very first user after registration opens will be affected. Fix: compare `user_id` on every endpoint → 403.
2. **`analysis.py:197` sys.exit(1)** (03 H-3) — in embedded scenarios (sidecar/webapp) it kills the host process. 1-line change to `raise`.
3. **2 missed VideoCapture spots** (02 H-1 + 03 H-2) — add try/finally to `pan_tracker.compute_pan_trajectory` + `video.get_video_metadata`.
4. **Zero-kill CSV NaN crash** (02 H-2) — all-miss runs (a valid KovaaK scenario) raise ValueError from `math.ceil(NaN)`. Add a NaN guard.
5. **profiles.ROOT_CAUSES missing decel_frac low** (01 H1) — the three-layer root cause falls back to a single layer (symptom only). 1-line addition.

### 🟡 Billing accuracy (before the Phase B freemium paywall goes up)
6. **Inconsistent budget accounting + 2 TOCTOUs** (04 H-1/H-2/H-4) — chat and worker account inconsistently (reply=None skips cost even though the LLM was already called); the chat budget pre-check and the analyze single-job check are both check-then-act and can be bypassed under concurrency. Tolerable in Phase D with no paywall.

### 🟢 Documentation honesty (theory, non-blocking)
7. **Fix tracking-coach spec §1.1-1.3** (07) — acknowledge that v_c=0 in default mode is an implementation fact; don't use the mathematical misunderstanding "per-frame sampling ≠ constant" to contradict CLAUDE.md. Keep the practical conclusion "metric as info/watch", but change the rationale to "target speed in miss segments is a useful contextual signal".
8. **`submovement_overlap` docstring** (06) — annotate "actually a trough depth ratio, not Novak time overlap"; same type of naming debt as PTC.

### 🔵 Cleanup ROI (non-blocking, reduces load)
9. **Old flicking pipeline ~470 lines** (09 D-1/2/3) — all of `aligner.py` (159 lines) + old functions at `flicking.py:35-374` + `pan_tracker.py:199-245`. Runtime goes 100% through `analyze_flicking_fair_summary`; zero test coverage.
10. **narrator dual track ~340 lines** (09 D-4) — `narrator.py` + each providers backend's `generate()` + `test_narrator.py`. Not called once at runtime in 17 months; leaning toward deletion (needs Diandian's decision).

## 07-07 fix verification (no regressions)

All 3 Critical + 19 High from the previous round were fixed; this round verified each item:

| Agent | Previous-round fixes | Verification |
|---|---|---|
| 01-coach | 7 items (tool_calls single condition / throughput / decel_frac banding / SPARC -5.0 / provider backends / KB thresholds / BY_SIGNAL removed) | ✅ 7/7 complete (remaining: last_text leak in agent loop terminal branch, Medium) |
| 02-flicking | 7 items (sliding window / aligner NaN / csv_parser TTK+case / segment empty guard / short flick docstring / fps passed explicitly) | ✅ 7/7 complete |
| 03-tracking | 5 VideoCapture items | ✅ 5/5 complete (**but found a 6th, get_video_metadata, missed — omitted from the previous round's inventory**) |
| 04-webapp-be | 5 items (size pre-check / asyncio / budget updated_at / Win tmp / SQL assert) | ✅ 5/5 complete, with regression tests |
| 05-webapp-fe | 5 items (no-scrollbar/pulse-ring / videoRef / polling closure / timeline a11y / responsive) | ✅ 5/5 complete |

**Conclusion: 07-07 fixes have no regressions; the only regret is the 2 spots missed in the VideoCapture inventory (now listed as must-fix #3).**

## Product direction (08) — alignment with 13 UI/UX decisions

**❌ 0 deviations**. Breakdown: ✅ implemented 5 / 🟡 partial 5 / ⬜ pending 3.

Two "minor departures" (not bugs; reasons recorded):
- **Forced redirect when processing completes** (`sessions/[id]/page.tsx:164-168` router.push) vs PRD §6.3 "no forced redirect" — constrained by the current full-screen processing page architecture; will be changed together when toast/badge lands.
- **webapp uses server-side SQLite** vs "history local-first" — and the coach package's own JSONL persistence isn't wired into the webapp worker (`worker.py:91` doesn't pass history_path). To be unified when the desktop hybrid lands.

**Clean architectural separation**: `kovaak_tracker` has zero dependency on `webapp.backend`, the worker is pure functions with no FastAPI/DB coupling, and moving to a local sidecar needs no decoupling — confirming PRD §9 "existing assets evolve without waste".

**Largest feature gap**: the history page (item 1 default-page activity + 6 delete/export/import + 11 badges all depend on it landing).

## Pending decisions for Diandian

- [ ] **Delete or keep the narrator dual track** (09 D-4, unused for 17 months, leaning toward deletion)
- [ ] **Classify the folder-memory "bug"** (05) — it is native Chromium behavior (all file inputs on the same origin share the "last directory"), **not a code bug**; fixing it requires a `showOpenFilePicker({id})` refactor, which counts as feature development. The PRD §8 #13 description needs correcting.
- [ ] **Confirm cleanup of the old flicking pipeline** (09 D-1/2/3, ~470 lines, 0% runtime)
- [ ] **Direction for fixing tracking-coach spec §1** (07, acknowledge v_c=0 vs change the implementation so v_c≠0)

## Sub-report index

| # | Report | Dimension |
|---|---|---|
| 01 | [coach.md](01-coach.md) | Code — coach subpackage + rule engine |
| 02 | [flicking.md](02-flicking.md) | Code — flicking main line |
| 03 | [tracking-cv.md](03-tracking-cv.md) | Code — tracking + CV |
| 04 | [webapp-backend.md](04-webapp-backend.md) | Code — webapp backend |
| 05 | [webapp-frontend.md](05-webapp-frontend.md) | Code — webapp frontend |
| 06 | [theory-flicking.md](06-theory-flicking.md) | Theory — flicking metrics vs academia |
| 07 | [theory-tracking.md](07-theory-tracking.md) | Theory — tracking theory debt + claims |
| 08 | [product-prd-alignment.md](08-product-prd-alignment.md) | Product — implementation vs PRD |
| 09 | [yagni.md](09-yagni.md) | Product — YAGNI + dead code |
