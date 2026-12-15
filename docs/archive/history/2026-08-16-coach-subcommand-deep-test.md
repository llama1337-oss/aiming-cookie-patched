# 2026-08-16 Coach Subcommand Deep-Test Record (forcing out tests for items not covered yesterday)

> Nature: a product capability verification record driven on a real machine, continuing the "partially covered" list from [`2026-08-15-coach-capability-live-test.md`](2026-08-15-coach-capability-live-test.md). Goal: force out, one by one, the subcommands that were not triggered by natural language yesterday and verify the correctness of their results; bugs found are only recorded, not fixed.
> Environment: a separate git worktree (`feat/capture-generalization-knowledge-2026-08-15`, HEAD `07eb136`) + a copy of real data (1.66 GB copied to a separate directory) + standalone three processes (uvicorn 8000 / sidecar 8765 / worker); all write operations land on the copy. Coach is still driven via `node scripts/coach-cli.mjs`, connected directly to a real Provider (opencode-go / deepseek-v4-flash).

## 1. Test Method

1. **Environment isolation**: `git worktree add` checks out the feat branch into a separate directory (main worktree untouched); `cp -r` copies the full `%APPDATA%\com.aimingcookie.desktop` data as DATA_ROOT; `AIMING_COOKIE_DESKTOP_TOKEN=dev-test-token` matches the existing `desktop-runtime.json` in the copy (port 8000); uvicorn is started directly (without `--reload`). Python uses the main repo's `.venv` (no requirements difference between the two branches); pi's `node_modules` uses a junction pointing to the main repo (no lockfile difference; only 2 pi source files changed on feat, so the worktree's own source must be used).
2. **Forcing method**: one natural-language instruction per subcommand → check whether the expected tool is called + spot-check that numbers match the on-disk artifacts (events.json / evidence.json / plan.json / sessions/*.json). Not triggered once → retry naming the tool explicitly → still failing due to parameter shape → feed it the correct parameter shape, distinguishing between two classes of problems: "functional availability" and "discoverability".
3. **Number verification**: every table-family tool's output is compared item by item against the ground truth from Node reading the artifact directly (every "consistent with ground truth" in this document refers to this process).

## 2. Per-Item Results

### analysis.events.* (table family, 6 commands) — 6/6 passed (all required feeding the parameter format)

Preliminary finding: the root cause of yesterday's "not triggered" was not that the model didn't want to use them, but that **the evidence artifact `event_bundles` of the current two real Analyses (2/4, both continuous_tracking) is empty**, so the table catalog (`analysis:N:table:<event_kind>`) doesn't exist at all, and the model can only fall back to reading events.json directly. This time we first used run 54004 (1wall 6targets small, a clicking scenario) to generate analysis:5 (117 static_flick events in the bundle), giving the table family something to operate on.

| Command | Result | Verification |
|---|---|---|
| `events.rank` | Passed (after feeding the table_ref format) | All 117 evaluated; decel_frac descending top5 (0.864/0.853/0.847/0.845/0.816) fully consistent with ground truth |
| `events.get` | Passed | flick:115 all fields (accel 82ms/decel 476ms/pe 0.994/sparc -3.57) consistent item by item |
| `events.filter` | Passed (after feeding the predicates shape) | path_efficiency<0.7 → matched_count=2 (flick:30, 51), consistent with ground truth |
| `events.aggregate` | Passed | Grouped by quality n=117, decel_frac mean 0.657 (ground truth 0.6567) |
| `events.co_occurrence` | Passed | decel_frac>0.7 ∧ reverse_ratio>0.3: both=40/left_only=1/right_only=71/neither=5, right_given_left=0.976, all exactly consistent |
| `events.sequence` | Passed | early/middle/late three-segment movement_duration_ms means 487.1/487.3/503.7, fully consistent with ground truth |

The natural-language first choice is still `events.list` + reading files directly (the model does sorting-type questions itself); after the tool was named, the model guessed parameters wrong 1-2 times before being fed the correct ones. `events.list` truncates 591 events to 200 in its return (LIST_MAX) with no truncation marker in the result — when the model sorted the truncated payload itself, it missed the true #2 (flick:115) without noticing (see Bug 8).

### evidence / outcomes / metrics family — 3 passed, 1 partially failed

| Command | Result | Verification |
|---|---|---|
| `analysis.evidence.signal_window` | Passed (naturally triggered) | First call omitted channel_keys and got a well-formed invalid_parameters; the model self-corrected and succeeded; 87 points, raw_counts and focus window consistent with the artifact |
| `analysis.outcomes.timeline` | Passed (after feeding enum parameters) | Succeeded with correct parameters (scope="whole_run", mode="overview", series=["performance.kills","performance.score"]); the 59s window bucket data matches the run timeline; previously the model guessed scope as an object 2 times |
| `analysis.metrics.distribution` | Passed (after feeding the key prefix) | metric_keys must carry the family prefix (`static_clicking.decel_frac`); a bare key returns not_found; once correct, returns value 0.6592/sample_count 117 |
| `analysis.evidence.compare` | Partially failed | analysis scope: across scenario families (continuous_tracking vs static_clicking) the metric key prefixes differ, so there are never comparable keys — the comparability threshold itself is reasonable, but the model has no way to know keys need prefixes, and failed after 2 guesses. segment scope: **implementation bug, always fails** (Bug 3). The model finally fell back to reading metrics directly and comparing manually; the values it gave were themselves correct |

### training_plan.* lifecycle — 9/9 passed (4 items required feeding parameters)

The full chain ran through on the copy, and the on-disk final state is consistent with the contract: `plan.json` status=paused, version=2, items=1; `history.jsonl` has 2 entries (exec completed + retest matched/decrease).

| Command | Result | Notes |
|---|---|---|
| `generate_draft` | Passed (after feeding plan_payload) | First, the model passed {analysis_ref, plan_type, focus} → internal_error; then triggered Bug 4's write overreach (see below); after deleting the bad file, re-calling with plan_payload succeeded (plan:777db4…) |
| `save` / `activate` | Passed | Succeeded on first try, draft→saved→active |
| `item.add` | Passed (after feeding item_payload) | The model passed `item` (variants) 3 times, all internal_error; succeeded once fed correctly (plan-item:e376…) |
| `execution.record` | Passed | Succeeded on first try (plan-execution:8bce…, completed) |
| `retest.record` | Passed (after feeding parameter names) | After the first failure the model explicitly said "I'll stop guessing, please give me the contract"; succeeded once fed correctly (retest:9b5b…, matched/decrease, result truthfully filled as 0.66→0.61) |
| `pause` | Passed | active→paused succeeded on first try |
| `adjust` | Passed (after feeding plan_payload) | First passed {adjustments, reason, item_adjustments} and failed; once fed correctly, version auto-incremented to v2 and the set-count change was persisted to disk |
| `review` | Passed | Status/version/execution/retest history summary consistent with disk (during the process the model invented a `history.list` command name, which was correctly rejected by schema union validation, after which it used file tools as a fallback) |

### analysis.retry — Passed (full failure → retry chain)

There were no failed samples on the copy, and the pipeline pre-checks are very thorough: a 0-byte trace, a mid-stream corrupted trace (buttons unsupported bits), and a truncated video (silently degraded to trace-only analysis, which still succeeded) all failed to produce a failed state. Finally succeeded using "kill the worker to cause an interruption":

1. Trigger analysis of run 54005 → kill the worker mid-processing → session 8 stuck in running;
2. Edit session 8 (attempts=3, lease expired) → the stale recovery on worker restart marks it failed (`stale_lease_exhausted`, retryable=true) — this is the product's real failure path;
3. Coach calls `analysis.retry(analysis:8)` → retried=true, session 10 (parent=8) queued successfully;
4. session 10 died during source validation while processing (see Bug 7, not a test construction); after fixing source stability, `analysis.retry(analysis:10)` again → session 11 (parent=10, attempt 3) **completed, analysis:11 persisted to disk**.

Behavioral observation: faced with "retry the failed analysis", the model by default chooses `analysis.create_from_run` to rebuild rather than `analysis.retry` (for "the failed session itself" it must be specified explicitly); retry's two invalid calls (omitting analysis_ref / passing a run id as the analysis id) both got clean structured errors.

### Skill proactive loading — 3/3 passed (confirmed in real conversation)

| Skill | Evidence |
|---|---|
| teaching | "Train a run with me" → the model proactively reads `prompts/skills/teaching/SKILL.md` → the reply strictly follows the skill structure: introduction via real evidence (@12.1s/@25.8s), mental model, single cue (move the peak position earlier), single-variable constraint, asking the user to restate for alignment; teaching_session.update ×3 |
| peripheral-reference | Mouse-change consultation → proactively reads SKILL.md → recommendations categorized by grip/hand length/weight (VGN Dragonfly F1, ATK, Viper V2 Pro, Darmoshark M3, all consistent with the skill's knowledge) → calls eloshapes.query |
| kovaak-data-reference | Proactively reads SKILL.md and cites it when drafting the training plan; `get_coach_knowledge` triggered over multiple turns (including an exact hit by entry_ref on `knowledge:static.flicking-terminal-control@2`) |

## 3. Bug List (recorded only, not fixed)

| # | Severity | Bug | Reproduction | Root cause (code location) |
|---|---|---|---|---|
| 1 | High | `analysis.events.filter` silently ignores predicates, returns all rows with status succeeded | Model passes `{field,operator,value}` (top level) or `{conditions:[…]}` instead of `predicates:[…]` → matched_count=117 (true answer 2), with no warning at all | `evidence-native.ts:889-891`: empty predicates = match all; unknown keys not rejected, no parameter validation. The schema the model sees is a fully open `additionalProperties:true`, so the correct shape is nowhere discoverable |
| 2 | High | Real errors in the write command family are swallowed into a generic internal_error | `training_plan.generate_draft` missing `plan_payload` → reports "product command could not be completed", the model cannot self-correct (yesterday it passed only because it happened to pass it correctly) | `product-commands-write.ts:999-1007`: the catch computes `error.message` ("plan_payload is required") but the else branch discards it and returns the generic text |
| 3 | High | `analysis.evidence.compare` segment scope always fails | Passing two segment_refs as evidence_refs → native_error "evidence is unavailable" | `evidence-native.ts:1104`: calls `requireArtifact(ctx, ref)` directly without first normalizing via `analysisRefFromSegment(ref)`; `loadArtifact` only accepts `^analysis:\d+$` (:55-56) |
| 4 | High | After a tool failure, Coach uses the raw `write` to write business state files directly, not conforming to the contract | After generate_draft internal_error, the model hand-wrote `training/plan.json` (self-invented plan_ref, missing plan_id/status/version) → all subsequent lifecycle commands mismatched | Behavior layer: the write tool has no protection/warning for business state files; the model's "finish the task" tendency overrode the contract. This time it was only brought back on track by manually deleting the file + feeding parameters |
| 5 | Medium | `analysis.events.rank` throws a bare TypeError when table_ref is missing | Model passes `{analysis_ref,event_type,sort_by,order}` → native_error "Cannot read properties of undefined (reading 'match')" | `evidence-native.ts:246-248`: `tableRef.match()` with no type validation; unlike filter (which at least has a structured invalid_parameters) |
| 6 | Medium | `eloshapes.query` silently drops all unknown filter parameters and returns the full catalog | Model passes `{hand_size,grip,max_weight_g}` (reasonable naming) → succeeded + total_matches=1617 (entire database), filtering completely ineffective | `eloshapes-native.ts:121-132`: only keeps allowlisted keys, silently drops the rest; same family as Bug 1 |
| 7 | Medium (real environment) | Observed mtime_ns of KovaaK source files (drive E) drifts → cross-time-window source validation fails randomly | Yesterday's ingest recorded ...619000, today it reads 619100/619300 (sha256/size constant); validation within seconds after create passes, but retry after several minutes always fails: session 10 died with `source_unavailable`, prompting "please resubmit the analysis" | `worker_source_validation.py:30-63`: full-equality comparison of {sha256,size,mtime_ns}; mtime_ns is unstable at sub-microsecond level on this file system. sha is stable, mtime fragile — recommend demoting mtime to an auxiliary signal (not implemented) |
| 8 | Low | `events.list` truncation has no marker + the model's fallback sorting is unreliable | 591 events truncated to 200 returned (no truncated field); the model sorted the payload itself and gave a wrong top5 (missed the true #2 flick:115, and 42/16 within the payload were also misordered), in a confident tone with no caveat | `evidence-native.ts:804-842` (truncation) + unreliable model arithmetic (deepseek-v4-flash). No such problem when the tool is correct |
| 9 | Low | eloshapes catalog permanently caches an empty array on first miss | The file doesn't exist on the first query after sidecar startup → all subsequent queries in this process are forever catalog_unavailable, with no retry even after the file is restored | `eloshapes-native.ts:46-51`: after `_catalogCache=[]`, `!== null` short-circuits. Recovers on sidecar restart |

**Systemic conclusion (common root cause of Bugs 1/2/5/6 and the many "correct only after 2-3 guesses")**: the `parameters` of `run_product_command` is a fully open `Type.Object({}, {additionalProperties:true})`; each subcommand's real parameter shape (table_ref format, predicates array, metric key family prefix, scope enum, item_payload/plan_payload naming) exists only in the implementation, and the model has no way to discover it; mistakes are either silently ignored (false-positive results) or reported as opaque errors (impossible to self-correct). This explains both yesterday's "not triggered by natural language" (falling back to reading files directly is faster and more reliable) and the source of several data-correctness risks this time. Fix directions (not implemented): tighten the parameter schema per command / expose each command's contract in the tool description or knowledge base / explicitly reject unknown parameters / pass through key error messages.

## 4. Notable Behavioral Observations

1. **Honesty and anti-hallucination discipline remain in effect**: when the filter tool returned 117 false positives, the model checked the data and still reported the correct answer of 2 entries, proactively saying "the tool didn't run correctly; these results are from my own check"; after parameters repeatedly failed it explicitly said "I'll stop guessing, please give me the contract" — it would rather ask than fabricate.
2. **Internal reasoning text leakage**: across multiple turns deepseek-v4-flash wrote "I should... I'll just give..."-style thought processes into the visible reply (e.g., rank second turn, teaching opening), hurting the impression; suspected to be a Provider/model characteristic.
3. **Silent degradation on corrupted video**: after truncating a 51MB video to 64KB, the analysis still succeeded (three sources: raw_input/performance/stats, no video), and the reply did not mention the missing video — the user has no way of knowing the video evidence is gone.
4. **Default choice of retry vs create**: the model by default interprets "retry the failed analysis" as rebuilding via create_from_run; the retry tool has to be named explicitly.
5. **Pre-checks are complete**: a 0-byte trace and a trace with invalid key bindings were both rejected in a structured way before enqueueing, with no half-finished garbage state produced; stale recovery (attempts exhausted → failed) works as designed.
6. **Environment pitfalls (for reproducers)**: on this machine, file writes by PowerShell/robocopy are denied by the system (suspected security software), so copying large directories requires bash `cp -r` or Node; `artifacts/eloshapes/` is not in git, so setting up an environment from a worktree requires copying it separately, otherwise the entire eloshapes family is unavailable; under Chinese paths, inline command encoding in cmd.exe is unreliable, so always go through script files.

## 5. Outstanding Items and Follow-ups

- Bugs 1-9 await review and fixing by Diandian (suggest prioritizing Bugs 1/2/3/4, all of which are at the "tool lied" or "contract bypassed" level);
- Systematic remediation of parameter discoverability requires a product decision (tighten the schema vs expose contract documentation) and is outside the scope of this test;
- For the eloshapes artifacts not being in the repo (environment pitfall 6), suggest adding a sentence to the standalone instructions in DEVELOPMENT.md;
- Not tested this time: the run_decile/adjacent modes of `analysis.events.sequence`, the event range of `evidence.compare` (same bug path as segment, expected to fail the same way), and a complete multi-lesson closed loop of a teaching session (the lesson flow passed yesterday; this time only lesson start was verified).

## 6. Test Artifacts and Cleanup

- Throughout the test all data was written to a copy (`training/plan.json` paused v2, `history.jsonl` 2 entries, analyses 2/4/5/7/9/11, sessions 8/10 failed + 11 done, teaching/session.json); zero writes to the real data directory (the only contact was read-only copying and hard-link reads);
- At the end, all test processes were killed, the worktree was deleted, `git worktree list` was rechecked, and the data copy and log directories were deleted;
- This document is the only retained artifact (written back to `docs/archive/history/` in the main working tree).
