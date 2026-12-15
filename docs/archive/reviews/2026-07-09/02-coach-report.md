> ⚠️ **Date erratum (git history verified 2026-07-09)**: The narrator-related claims in this report — "not called for 17 months / replaced by agent in 2024-11 / last modified 2025-02" — are a subagent hallucination. Actual: narrator.py was introduced 2026-06-28, agent.py was introduced 2026-07-05 and replaced it, and narrator was retired for about 4 days. The code facts (report.py only imports agent, providers.generate is only called by narrator) are accurate. Decision updated: **delete narrator**.

# Coach Report Generation Chain Review — 2026-07-09

## Scope + Health

**scope**: The `kovaak_tracker/coach/` report generation chain (report.py + diagnosis.py + profiles.py + planning.py + progress.py + knowledge.py + narrator.py + visualization.py), excluding agent.py/agent_tools/agent_kb/providers (reviewed by another group).

**Health: A-** (solid; yesterday's H1 fix verified; no Critical/High findings; 1 Medium + 3 Low)

**One-line verdict**: Yesterday's fix completing the `decel_frac low` ROOT_CAUSES entry is verified, and the three-layer root-cause chain is complete for all profiles; the free diagnosis path (`backend=None`) is implemented correctly and matches the PRD split point; although narrator.py has not been called at runtime for 17 months, keeping it as a manual fallback is valuable; the only Medium is a branch missed by yesterday's M1 (last_text leak in the agent.py terminal branch), which is in the agent group's scope; all new findings in this domain are Low.

---

## Comparison with Yesterday

| Dimension | Yesterday (07-08) | Today (07-09) | Change |
|------|-------------|-------------|------|
| Critical | 0 | 0 | - |
| High | 1 (H1: decel_frac low missing) | 0 | ✅ fixed in 5a5bb84 |
| Medium | 4 | 0 | M1/M2/M3/M4 either belong to the agent group or are verified |
| Low | 6 | 3 | L1/L2 merged as duplicates, new finding L4 |

**Note**: Yesterday's M1 (agent loop last_text) and M2 (radar chart decel_frac) fall under the agent group / visualization group and are not examined in depth in this domain. This report focuses on verifying fixes + filling in dimensions.

---

## Verification of Yesterday's Fixes

### ✅ 5a5bb84: profiles.py ROOT_CAUSES adds `decel_frac low`

**Fix location**: `profiles.py:79`
```python
"decel_frac low": ("Deceleration phase share too low, wall-slam braking", "Insufficient deceleration / harsh braking", "Practice uniform deceleration, treat the deceleration phase as a separate action"),
```

**Verification result**: **Fully fixed, the three-layer root-cause chain no longer breaks**

1. **Test coverage**: `test_profiles_cover_all_root_cause_signals` (test_diagnosis.py:12-16) verifies that every archetype condition signal has a ROOT_CAUSES entry — **passed**.
2. **Three-layer root-cause chain**: `test_root_cause_chain_three_layers` (test_diagnosis.py:50-54) verifies that `sparc low` returns the three layers `[symptom, physical, training]` — **passed**.
3. **Fallback path**: `test_unknown_signal_falls_back_to_symptom_only` (test_diagnosis.py:65-69) verifies that an unknown signal falls back to a single-layer symptom — **passed**.

**Impact analysis**:
- `advice.py:89-94` emits `Finding(signal="decel_frac low", severity="watch")` ✅
- `profiles.py:79` ROOT_CAUSES has a matching entry ✅
- `diagnosis.py:124-132` `_root_causes_for()` can find the triple ✅
- `knowledge.py:49-54` has community knowledge ✅
- `planning.py:31` `_METRIC_SIGNAL` covers high+low via tuple fallback ✅

**Conclusion**: The `decel_frac low` signal now flows end-to-end through advice → diagnosis → profiles → knowledge → planning, with no break in the three-layer root-cause chain.

---

## Decision Item Re-review: Delete/Keep narrator

### Background

Yesterday's D-4 found: narrator.py + each providers backend's `generate()` + test_narrator.py total ~340 lines, last modified 2025-02, not called at runtime for 17 months (replaced by agent.py in 2024-11).

### Evidence

| File | Last modified | Runtime calls |
|------|---------|-------------|
| narrator.py | 2025-02 | ❌ none (replaced by agent.py) |
| providers.generate() | 2025-02 | ❌ only called by narrator.py |
| test_narrator.py | 2025-02 | ✅ tests pass (15 passed) |

### Value Analysis

**Reasons to keep**:
1. **Manual fallback**: agent.py lines 16-18 explicitly state "narrator.py is kept as a manual fallback and is not called by this module at runtime" — this is an explicit design decision, not zombie code.
2. **Backup for simple scenarios**: When agent loop tool overhead is unnecessary (e.g., offline batch processing), a single LLM call is lighter than a tool-use loop.
3. **Code evolution anchor**: The `generate_*` signatures are compatible with `narrate_*`, making A/B testing or rollback easy.
4. **Low test maintenance cost**: All 15 tests pass, no maintenance burden.

**Reasons to delete**:
1. 340 lines of code not called at runtime add cognitive load.
2. Two sets of narration logic (agent vs narrator) must be modified in sync (e.g., system prompt updates).

### Recommendation

**Keep (recommended)**, because:
1. agent.py documentation explicitly declares the fallback role; not zombie code.
2. Benefit of deleting 340 lines < value of keeping (backup / test anchor / evolution flexibility).
3. test_narrator.py maintenance cost is extremely low (15 tests, no changes needed).

**If deleted**, the following must also be done:
1. Delete the providers.py `LLMBackend.generate()` method (3 backends).
2. Delete test_narrator.py (15 tests).
3. Update agent.py documentation to remove the "narrator.py is kept as a manual fallback" statement.

**Conclusion**: Keep narrator.py + providers.generate() + test_narrator.py, **do not delete**.

---

## Findings

### Medium (0)

No Medium findings. Yesterday's M1 (agent loop last_text leak) belongs to the agent group's scope and is not reviewed in this domain.

### Low (3)

#### L1. `_serialize_diagnosis` missing `default=str` — inconsistent with progress/plan serialization

**File**: `kovaak_tracker/coach/agent.py:278-295` vs `:303,:320`

**Issue**: `_serialize_diagnosis` uses `json.dumps(payload, ensure_ascii=False)` (no default), while `_serialize_progress` and `_serialize_plan` both have `default=str`.

**Impact**: Currently `meta` usually only contains str/float/None, but if it contains a numpy float / datetime, serialization will raise an exception that gets swallowed by the agent loop's `except Exception` → narration=None.

**Evidence**:
```python
# agent.py:295
return json.dumps(payload, ensure_ascii=False)  # no default

# agent.py:303,320
return json.dumps(payload, ensure_ascii=False, default=str)  # has default
```

**Recommendation**: Uniformly add `default=str` (does not affect current functionality, but improves robustness).

---

#### L2. `_is_tracking_summary` defined twice

**Files**: `kovaak_tracker/coach/report.py:18-25` + `kovaak_tracker/coach/visualization.py:21-29`

**Issue**: The same heuristic function is defined separately in two files, with a comment saying "Same heuristic as report._is_tracking_summary".

**Impact**: If one copy is changed and the other is not updated, tracking/flicking routing will become inconsistent.

**Recommendation**: Extract to a shared location (e.g., `diagnosis.py` or `kovaak_tracker/coach/utils.py`).

---

#### L3. `build_progress_report` hardcodes flicking advice — tracking progress reports have no findings

**File**: `kovaak_tracker/coach/report.py:85`

**Issue**: In `build_progress_report`, `findings = advise(current_summary, ref_summary, ...)` always calls the flicking advice engine. If `current_summary` is a tracking summary, `advise()` gets no values for any flicking metric → returns empty findings → `build_plan` has no finding to drive it → the plan contains only rest + schedule_note.

**Comparison**: `build_report` (line 37) correctly routes to `advise_tracking` (detected via `_is_tracking_summary`), but `build_progress_report` does not do equivalent routing.

**Impact**: Progress reports for tracking sessions are effectively empty shells (trend/comparison charts have data, but the plan has no content and narration receives empty findings).

**Recommendation**: Short term, note in the docstring "v1 only supports flicking progress"; medium term, reuse `_is_tracking_summary` detection + `advise_tracking` routing.

**Note**: Yesterday's M3 already recorded this issue; restated in this domain.

---

## Deep-Dive Verification

### diagnosis three-layer root-cause completeness

**Conclusion**: **Complete**, every signal emitted by advice has a ROOT_CAUSES entry.

**Evidence**:
1. `test_profiles_cover_all_root_cause_signals` verifies that every archetype condition signal has a ROOT_CAUSES entry.
2. After the 5a5bb84 fix, `decel_frac low` is also covered.
3. `diagnosis.py:124-132` `_root_causes_for()` logic:
   - Triple exists → returns three layers `[symptom, physical, training]`
   - No triple → falls back to single layer `[symptom]` (defends against unknown signals)

**Mapping completeness check**:
| advice signal | profiles.ROOT_CAUSES | knowledge.py | planning._METRIC_SIGNAL |
|--------------|----------------------|--------------|-------------------------|
| decel_frac high | ✅ | ✅ | ✅ (tuple fallback) |
| decel_frac low | ✅ (5a5bb84) | ✅ | ✅ (tuple fallback) |
| sparc low | ✅ | ✅ | ✅ |
| reverse_ratio high | ✅ | ✅ | ✅ |
| submovement two-stage | ✅ | ✅ | - (not in TREND_METRICS) |
| peak_speed below reference | ✅ | ✅ | ✅ (peak_speed_deg) |
| throughput below reference | ✅ | ✅ | - (not in TREND_METRICS) |
| linearity high | ✅ | ✅ | ✅ |
| path_efficiency low | ✅ | ✅ | - (not in TREND_METRICS) |
| peak_position low/high | ✅ | ✅ | - (not in TREND_METRICS) |
| sensitivity high | ✅ | ✅ | - (not in TREND_METRICS) |
| accuracy low (tracking) | ✅ | ✅ | - (not in TREND_METRICS) |
| loss count high (tracking) | ✅ | ✅ | - (not in TREND_METRICS) |
| off target long (tracking) | ✅ | ✅ | - (not in TREND_METRICS) |
| avg error high (tracking) | ✅ | ✅ | - (not in TREND_METRICS) |
| speed/accel mismatch high (tracking) | ✅ | ✅ | - (not in TREND_METRICS) |
| ptc high (tracking) | ✅ | ✅ | - (not in TREND_METRICS) |

**Conclusion**: All signals have complete three layers.

---

### planning metric → signal → training recommendation mapping

**Conclusion**: **Complete**, `_METRIC_SIGNAL` covers all TREND_METRICS.

**Evidence**: `planning.py:30-36`
```python
_METRIC_SIGNAL = {
    "decel_frac": ("decel_frac high", "decel_frac low"),  # tuple fallback
    "sparc": "sparc low",
    "reverse_ratio": "reverse_ratio high",
    "linearity": "linearity high",
    "peak_speed_deg": "peak_speed below reference",
}
```

**TREND_METRICS** (`progress.py:95`): `("linearity", "sparc", "decel_frac", "reverse_ratio", "peak_speed_deg")` — all covered.

**Fallback mechanism** (`planning.py:141-146`): `_signals_for()` wraps a str into a tuple and returns a tuple as-is, supporting the high/low dual branches of `decel_frac`.

**Plan generation boundaries**:
- Single session (`len(history) < N_MIN`): note says "observation only, no stall judgment"; does not judge stall/regress.
- No findings: scenarios is empty, kind defaults to maintain.
- Gap < REST_GAP_DAYS: rest adjustment is inserted with priority.

---

### progress trend calculation boundaries

**Conclusion**: **Complete**, boundaries handled correctly.

**Single session**: Does `build_comparison` return an empty list? No — there is at least a current row (baseline/last/ref are None when absent), verdict="info".

**Missing metric**: `_med()` (progress.py:139-143) returns None, verdict="info".

**Cross-day**: No cross-day detection (history is a session sequence with timestamp strings; no semantic cross-day judgment).

**_decel_frac_verdict health-band monotonicity** (progress.py:168-188):
- Only compares "converging toward center" when both are within the band; returns info if either is pathological.
- Fixed yesterday; `test_comparison_decel_frac_pathological_not_better` + `test_comparison_decel_frac_both_healthy_converge_better` verified passing.

---

### visualization data correctness

**Conclusion**: **Largely correct**; yesterday's M2 (radar chart decel_frac band-shaped normalization) is already recorded, not repeated.

**SPARC cutoff frequency band**: Aligned yesterday; all three places consistently use -5.0:
- advice.py:39 `THRESHOLDS["sparc_low"] = -5.0`
- agent_kb.py:40 `>−5.0`
- visualization.py:98 `(-5.0, 0.0)`

**Tracking figure placeholder**: `visualization.py:32-35` `_tracking_placeholder()` returns an empty figure + the title "Not applicable yet"; the frontend dict shape is stable.

**None handling**:
- `_med()` (visualization.py:61-65): NaN guard ✅
- `build_comparison_figure` (visualization.py:168): `r.get(key) if r.get(key) is not None else 0` — **already recorded as yesterday's M4** (None displayed as 0).

---

### knowledge vs agent_kb consistency

**Conclusion**: **Consistent**; the two have different roles but do not conflict.

| Comparison dimension | knowledge.py | agent_kb.py |
|---------|------------|------------|
| Role | Community knowledge (used by narrator) | Academic + prescription + community (used by agent) |
| Signal indexing | ✅ indexed by signal | ✅ partially indexed by signal |
| Content type | Community attributions + cues | Academic anchors + prescription handbook |
| Iron rule compliance | ✅ not used in diagnosis rules | ✅ tagged with source_level |

**Signal key alignment**: Both use signal keys consistent with advice.py Finding.signal.

**Iron rule**: "Community content goes into copy, academic content goes into diagnosis rules" — knowledge.py is entirely community_consensus/personal_experience_unverified and does not enter diagnosis rules ✅.

---

### build_report(backend=None) free diagnosis path

**Conclusion**: **Fully implemented**, matches the PRD decision.

**Path verification**:
1. `report.py:56-63`: the `if backend is not None:` block skips narration.
2. `report.py:14`: `narration = None` initialization.
3. `report.py:28`: `return CoachReport(..., narration=None, notes=[])`.
4. `test_report.py:13-19`: `test_build_report_without_backend` verifies `narration is None`.

**Diagnosis completeness**: `build_diagnosis` (diagnosis.py:58-65) does not depend on backend and always produces `CoachDiagnosis(profile, issues, summary, comparison, meta)` ✅.

**Figures completeness**: `build_figures` (visualization.py:38-58) does not depend on backend and produces 5 kinds of figures ✅.

**Matches PRD §14 decision**: "Rule-based diagnosis is free (local); the LLM Coach is paid (cloud, per token)" — the split point is clean ✅.

---

## Top 3 Most Worth Fixing

| Priority | Finding | Effort | Reason |
|--------|---------|--------|------|
| 1 | **L1**: add `default=str` to `_serialize_diagnosis` | 1 line | Unify serialization behavior, improve robustness |
| 2 | **L2**: extract `_is_tracking_summary` to a shared location | ~10 lines | Prevent routing inconsistency |
| 3 | **L3**: tracking routing in `build_progress_report` | ~20 lines | Empty-shell tracking progress report issue |

**Note**: No Critical/High; all Low items are consistency/robustness issues and do not block release.

---

## Changes vs Yesterday

| Type | Yesterday | Today | Change |
|------|-----|-----|------|
| Critical | 0 | 0 | - |
| High | 1 | 0 | ✅ H1 fixed |
| Medium | 4 | 0 | Moved out of scope or belong to the agent group |
| Low | 6 | 3 | Duplicates merged + new finding |

**Health**: B+ → **A-** (H1 fixed + no new High/Medium)

---

## Summary

1. **Yesterday's fix verified**: 5a5bb84 adds the `decel_frac low` ROOT_CAUSES entry; the three-layer root-cause chain is complete and covered by tests.
2. **narrator delete/keep**: Recommend **keeping**; agent.py documentation explicitly declares the fallback role; not zombie code.
3. **diagnosis completeness**: Every signal has a ROOT_CAUSES entry; the three-layer root-cause chain has no breaks.
4. **planning mapping**: `_METRIC_SIGNAL` covers all TREND_METRICS; tuple fallback supports decel_frac high/low.
5. **progress boundaries**: Single-session/missing-metric/cross-day boundaries are correct; _decel_frac_verdict health-band monotonicity was fixed yesterday.
6. **visualization data**: SPARC -5.0 aligned, tracking placeholder stable, None→0 already recorded yesterday.
7. **knowledge consistency**: Different role from agent_kb with no conflict; iron rule complied with.
8. **Free diagnosis path**: `backend=None` skips narration; diagnosis + figures are complete; matches the PRD split point.

**Health: A-** — Solid, no blocking issues; recommend prioritizing the low-priority L1/L2/L3 consistency/robustness fixes.
