# 2026-08-15 Coach Capability Live Test Record (CLI Connected Directly to Real Provider)

> Nature: a product capability verification record driven on a real machine. The test environment is the standalone backend (no Tauri, no browser); Coach connects directly to a real LLM Provider (opencode-go / deepseek-v4-flash) via the Node sidecar (`http://127.0.0.1:8765`), and asks questions about the day's real capture data under `%APPDATA%\com.aimingcookie.desktop` (91 Runs, multiple Analyses).
> Tool: `scripts/coach-cli.mjs` (a command-line Coach client added this time, `node scripts/coach-cli.mjs "message" [--session N]`, outputs the reply and the list of tool calls for this turn).

## 1. Test Method

1. **Environment**: standalone three processes — FastAPI (uvicorn, port 8000), Coach sidecar (port 8765), analysis worker, all pointed at real desktop data via `DATA_ROOT=%APPDATA%\com.aimingcookie.desktop`.
2. **Approach**: drive Coach with one natural-language instruction per capability, and check two things — whether the expected tool was called; (b) whether the call succeeded and the result is correct. Each time either a new session or an existing session is reused.
3. **Fix and retest as soon as a bug is found**: 3 bugs were found in this round (see below); after fixing, the capability was retested, and a full regression was done at the end.

## 2. The 3 Bugs Found and Fixed

| # | Bug | Root Cause | Fix | Verification |
|---|---|---|---|---|
| A | `scenario_memory.set` cannot write scenario memory | Hash validation hardcoded to 64-digit hex, but the real KovaaK scenario_hash is a 32-digit MD5 | Changed validation to 32 digits on both TS/Python sides (`product-commands-write.ts` / `analysis_service.py`) | Retest successfully wrote `config/scenario-overrides.json` |
| B | Coach calling backend commands reports "desktop runtime token invalid" | Test environment mismatch: `desktop-runtime.json` retained a dead port from the previous Tauri session; `uvicorn --reload` lost the `AIMING_COOKIE_DESKTOP_TOKEN` environment variable | Refresh the runtime config + start uvicorn directly (not a product bug; a pitfall of the standalone test environment) | `/api/storage` authentication passed |
| C | 500 when re-analyzing an already analyzed Run | `analysis_service.py` `os.link(video, workspace/video.mp4)` is not idempotent; on the second analysis the target already exists → FileExistsError | Made idempotent: if the target exists and the fingerprint matches, reuse the hard link; otherwise delete first, then link | Retest successfully produced a new tracking analysis (session 4) |

## 3. Per-Capability Test Results

### Passed (verified with real model and real data)

| Capability | Verification Method and Observations |
|---|---|
| `run.list` / `run.get` | Listed all 14 runs of the day (with scenario names and times), accurate |
| `history.list` / `history.trend` | Trend comparison of two Ascended Tracking runs, called correctly |
| `analysis.get` / `analysis.compare` | Read real metrics of the tracking analysis (SPARC -3.18, decel_frac 0.134, etc.); comparison of two runs succeeded |
| `analysis.evidence.list` | Successfully returned the list of evidence clips |
| `analysis.events.list` | Successfully returned the event sequence |
| `analysis.run_facts.get` | Succeeded (called multiple times during the scenario correction flow) |
| `profile.aiming.snapshot` | Succeeded (truthfully reported the profile as empty — a data fact) |
| `product.readiness.get` | Succeeded |
| `analysis.create_from_run` | Re-analysis after scenario correction succeeded (after fixing Bug C) |
| `analysis.delete` | Deleting the mislabeled analysis (session 1) succeeded; directory check consistent |
| `training_plan.generate_draft` | Drafting a plan based on the tracking analysis succeeded (also called the knowledge base) |
| `teaching_session.update` | The guided-lesson flow successfully created a teaching session |
| `scenario_memory.set` | Wrote "Air Angelic = continuous_tracking" (after fixing Bug A) |
| `peripheral_profile.get` / `.update` | Reading and updating grip both succeeded |
| `navigation.open` | Video timestamp navigation instruction called successfully |
| `eloshapes.query` | "Mice under 60 g" returned real database data (1617 models, listed the 20 lightest) |
| `kovaak_scores.lookup` | Lookup with a real Steam profile link succeeded (returned two-stage completion and rank) |
| `kovaak_scores.refresh_connected` | Correctly returned the "account not connected" prompt; the call itself succeeded |
| `get_coach_knowledge` | Triggered over multiple turns; after one miss it truthfully said "nothing found, interpreting based on measured data" — anti-hallucination discipline in effect |
| Scenario correction → memory → re-analysis loop | Fully worked end to end: user correction → write memory → trigger re-analysis → new tracking analysis persisted to disk (two analyses coexist for the same Run; the old analysis can be deleted) |
| New-user cold start ("What can you do") | Self-introduction covered analysis/guided training/review/score lookup, proactively guided "go play a run first", zero tool calls, no piled-up disclaimers |

### Partially Covered (commands within the group not each triggered)

- `analysis.events.*`: only `events.list` was triggered; `events.get/rank/filter/aggregate/co_occurrence/sequence` were not triggered by natural language (Coach often achieves the same goal via `read` on files);
- `analysis.evidence.signal_window` / `compare`, `analysis.outcomes.timeline`, `analysis.metrics.distribution`: not triggered individually;
- `training_plan.*`: only `generate_draft` was triggered; `save/activate/pause/adjust/review/item.add/execution.record/retest.record` were not triggered.

### Not Tested (lacking real material / requires frontend)

- `analysis.retry`: no failed Analysis available locally to retry;
- Auto-start lecture: triggered by the frontend observation path, cannot be tested from CLI (one success was previously observed on a real machine);
- Proactive Skill loading: unit tests prove all three Skills can be loaded, but it was not confirmed in a real conversation that Coach proactively loads and cites them.

## 4. Behavioral Observations Worth Recording

1. **Coach can recognize contradictions between data and labels**: for Air Angelic mislabeled as static_clicking, it proactively pointed out from the data shape (continuous firing, no flick segmentation) that the label was suspicious and asked the user to confirm — exactly the interaction the scenario memory design intends.
2. **Honestly reports failures without fabricating**: before the bug fixes, it truthfully reported "memory can't be written (hash length mismatch, I won't make it up)" and "re-analysis trigger failed", and did not falsely report completion.
3. **Phrasing convergence in effect**: no "this doesn't prove anything"-style piled-up disclaimers across the entire test round.
4. **Known minor flaw**: Coach occasionally hits `read [failed]` — exploratory reads of nonexistent paths (e.g., the first read of teaching state). This is normal probe behavior under the direct-file-read architecture and does not affect results.

## 5. Full Regression After Fixes (Zero Regressions)

| Suite | Result |
|---|---|
| Python full (`tests` + `webapp/tests`) | 1155 passed / 5 skipped / 0 failed |
| Coach runtime TS full | 190 passed / 2 skipped (existing live skip) / 0 failed |
| Frontend unit + contracts + type-check | 149 passed / 0 failed |

## 6. Leftovers and Follow-ups

- For the list of untriggered subcommands, see "Partially Covered" above; later, more explicit instructions can be used to force out tests one by one;
- `analysis.retry` requires constructing a failure sample;
- Changes made during testing (hash length, idempotent freeze, CLI) have been committed on the `feat/capture-generalization-knowledge-2026-08-15` branch (commit `07eb136`);
- The two pitfalls of the standalone test environment (runtime config port, reload losing the token) are worth capturing in the standalone testing notes in DEVELOPMENT.md (not written this time).
