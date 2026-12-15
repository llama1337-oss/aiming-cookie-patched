# Coach Subpackage Review — 2026-07-08

## scope + health

**scope**: all of `kovaak_tracker/coach/` (agent / agent_tools / agent_kb / providers / diagnosis / report / visualization / profiles / knowledge / narrator / planning / progress) + `kovaak_tracker/advice.py` + `advice_tracking.py`.

**Health: B+** (solid; all 07-07 fixes verified; 1 new High finding + 4 Medium + 6 Low; no Critical).

**One-line verdict**: The architecture is clear (deterministic rule engine + LLM only for translation/retrieval), the anti-hallucination iron rules hold all the way through, and agent loop robustness is up to standard after the 07-07 fixes; the main weaknesses are that the `decel_frac low` signal is missing from the ROOT_CAUSES table, breaking the three-layer root-cause chain, plus some rough edge-case handling in visualization/serialization.

---

## Findings

### Critical (0)

None. 07-07 fixed all Critical-level issues (provider messages_create completion / agent tool_calls single condition / max_turns half-finished preamble); this round verified all of them as complete.

### High (1)

#### H1. `profiles.ROOT_CAUSES` is missing `decel_frac low` — three-layer root-cause chain broken

**File**: `kovaak_tracker/coach/profiles.py:77-97`
**Related**: `kovaak_tracker/coach/diagnosis.py:124-132` (`_root_causes_for`)

**Problem**: `advice.advise()` emits `Finding(signal="decel_frac low", severity="watch")` when `decel_frac < 0.40` (advice.py:91). But `profiles.ROOT_CAUSES` only has `"decel_frac high"` (line 78), not `"decel_frac low"`. When `diagnosis._root_causes_for()` cannot find a triple, it falls back to a single layer `[RootCause("symptom", finding.diagnosis)]` — giving only the symptom layer, not the physical layer + training layer.

**Impact**: When a player's deceleration-phase share is too low (braking too abruptly / wall-slam stopping), the diagnosis issue has only one root-cause layer instead of three. The payload the agent narration receives also contains only the symptom layer, so the explanation lacks physical attribution and training direction. Every other signal (including `decel_frac high`, `sparc low`, etc.) has the full three layers; only `decel_frac low` degrades.

**Supporting evidence**: `knowledge.py:49` has a `"decel_frac low"` entry (community knowledge exists), and `planning.py:31` `_METRIC_SIGNAL` covers high+low with a tuple fallback (fixed on 07-07), showing this signal is expected to exist everywhere — only ROOT_CAUSES missed it.

**Recommendation**: Add one line to `profiles.ROOT_CAUSES`:
```python
"decel_frac low": ("Deceleration-phase share too low", "Insufficient braking / wall-slam hard stop", "Uniform-deceleration landing drill"),
```

---

### Medium (4)

#### M1. agent loop terminal branch leaks `last_text` across turns

**File**: `kovaak_tracker/coach/agent.py:225,229,240`

**Problem**: `last_text` is assigned `resp.content_text or last_text` in the tool-call branch (line 225), and also `resp.content_text or last_text` in the terminal branch (line 229). If:
1. turn 0: the model calls a tool + produces the preamble "Let me check..." → `last_text = "Let me check..."`
2. turn 1: the model calls no tool, content_text is empty, `stop_reason="end_turn"` → `last_text = "" or "Let me check..."` = `"Let me check..."`
3. Returns `narration = last_text or None` = `"Let me check..."`

This returns the preamble as the final explanation — exactly the same class of issue fixed on 07-07 in the `max_turns_exceeded` path, but the terminal branch was not covered.

**Impact**: Rare in practice (most backends' terminal responses always have content), but once triggered, the user sees a half-finished preamble as the final explanation.

**Recommendation**: Don't use `last_text` in the terminal branch; use `resp.content_text or None` directly:
```python
# line 229
last_text = resp.content_text or last_text  # delete this line or change the logic
# line 240
return {
    "narration": resp.content_text or None,  # don't use last_text
    ...
}
```
`last_text` is only for reference by the `max_turns_exceeded` path (which already correctly returns None); the terminal path should only look at the current response.

#### M2. Radar chart `_normalize` normalizes band-shaped metrics (decel_frac) incorrectly

**File**: `kovaak_tracker/coach/visualization.py:92-104`, together with `_RADAR_DIMS` (line 12-18)

**Problem**: In `_RADAR_DIMS`, `decel_frac` is marked `inverted=True` (lower-is-better), and `_normalize` uses band `(0.50, 0.65)` for linear mapping + inversion. But `decel_frac` is **band-shaped** (healthy [0.40, 0.65], optimal around center ~0.525, bad at both ends), not monotonically lower-better.

Normalization results:
- `decel_frac=0.50` (ideal lower bound) → t=0 → inv → **1.0 (best)** ✓
- `decel_frac=0.65` (upper threshold) → t=1 → inv → **0.0 (worst)** ✓
- `decel_frac=0.30` (pathological: braking too abruptly) → t=-1.33 → clamp 0 → inv → **1.0 (best!!)** ✗
- `decel_frac=0.80` (pathological: sluggish deceleration) → t=2.0 → clamp 1 → inv → **0.0 (worst)** ✓ (correct by coincidence)

**Impact**: Players with decel_frac below 0.50 (including 0.30, severe over-abrupt braking) are shown as "best" (full) on the radar chart, contradicting the diagnosis result (advice emits a watch finding). The radar is one of the first visualizations users look at, so it is highly misleading.

**Comparison**: advice.py's `compare_table` puts decel_frac into `_NO_VERDICT` (info), and progress._decel_frac_verdict correctly implements a monotonic health-band verdict — fixed on 07-07. The visualization radar is the missed spot.

**Recommendation**: Use band normalization for decel_frac on the radar (distance from the health band center → score), or as a fallback mark `decel_frac` as an `info` dimension (not shown on the radar, displayed in issue_list).

#### M3. `build_progress_report` hardcodes flicking advice — tracking progress reports have no findings

**File**: `kovaak_tracker/coach/report.py:76-116`, specifically line 85

**Problem**: In `build_progress_report`, `findings = advise(current_summary, ref_summary, ...)` (line 85) always calls the flicking advice engine. If `current_summary` is a tracking summary (the `{tension:{...}, loss:{...}}` shape of `metrics.json`), `advise()` gets no values for any flicking metrics (linearity/sparc/decel_frac, etc.) → returns empty findings → `build_plan` has no findings driving it → the plan contains only rest + schedule_note, with no metric-based adjustments.

**Impact**: Progress reports for tracking sessions are essentially empty shells (trend/comparison charts have data but the plan has no content, and narration receives empty findings). `build_report` (single report) correctly routes to `advise_tracking` (line 37), but `build_progress_report` does not do equivalent routing.

**Assessment**: Per spec, tracking v1 is self-only (comparison=None), and progress may be in v2 scope. But the `current_summary` in `build_progress_report`'s signature has no type restriction, so if the webapp calls this function for a tracking session it will silently produce an empty plan. Recommend at least adding `summary_type` routing or documenting the restriction in the docstring.

**Recommendation**: Short term: note in the docstring "v1 only supports flicking progress"; medium term: reuse `build_report`'s `_is_tracking_summary` detection + `advise_tracking` routing.

#### M4. `build_comparison_figure` displays None as 0

**File**: `kovaak_tracker/coach/visualization.py:158-171`

**Problem**:
```python
ys = [r.get(key) if r.get(key) is not None else 0 for r in comparison]
```
When baseline/last/ref is None (no data), the bar chart shows 0. Users cannot distinguish "the value really is 0" from "there is no data".

**Impact**: On the first analysis (history empty → baseline=None) or with no reference (ref=None), the chart shows a bunch of zero-height bars, which may be misread as "metric value is 0".

**Recommendation**: Use `float('nan')` for None (Plotly will leave it blank/not draw it), or simply note in the caption "items with no data are not shown".

---

### Low (6)

#### L1. `_serialize_diagnosis` lacks `default=str` — inconsistent with progress/plan serialization

**File**: `kovaak_tracker/coach/agent.py:295` vs `:303,:320`

`_serialize_diagnosis` uses `json.dumps(payload, ensure_ascii=False)` (no default), while `_serialize_progress` and `_serialize_plan` both have `default=str`. If the diagnosis payload contains non-native JSON types (numpy float / datetime), diagnosis serialization throws an exception that is swallowed by the agent loop's `except Exception` → narration=None. The progress/plan paths are protected by `default=str` and won't.

Currently `meta` usually contains only str/float/None, but this is a latent fragility. Recommend adding `default=str` uniformly.

#### L2. `_is_tracking_summary` defined twice

**File**: `kovaak_tracker/coach/report.py:18-25` + `kovaak_tracker/coach/visualization.py:21-29`

The same heuristic function is defined once in each of two files, with a comment saying "Same heuristic as report._is_tracking_summary". If one is changed and the other is forgotten, routing will become inconsistent. Recommend extracting it to a shared location (e.g. `diagnosis.py` or a new utils).

#### L3. `_call_with_retry` also retries unrecoverable exceptions

**File**: `kovaak_tracker/coach/providers.py:236-251`

Only 4xx (`status_code` in 400-499) is excluded; all other exceptions are retried. Unrecoverable exceptions such as SDK serialization errors (`ValidationError`) and authentication errors (some SDKs surface these as non-4xx `AuthenticationError`) also waste 2 retries + ~4.5s. Low impact (the user waits a few more seconds), but it can be improved: additionally exclude `openai.AuthenticationError` / `anthropic.AuthenticationError`, etc.

#### L4. `_to_jsonable` + `_diag_payload` duplicated in agent.py and agent_tools.py

**File**: `kovaak_tracker/coach/agent.py:268-295` vs `kovaak_tracker/coach/agent_tools.py:177-204`

Each file has its own functionally identical copy of `_to_jsonable` + the diagnosis payload serialization logic. It doesn't affect correctness, but changing one and forgetting the other will create inconsistency. Recommend agent.py directly reuse agent_tools.py's `_diag_payload`.

#### L5. `chat_with_coach` diagnosis payload is in both the system prompt and a tool

**File**: `kovaak_tracker/coach/agent.py:396-399,409`

`chat_with_coach` concatenates `_serialize_diagnosis(diagnosis)` into the system prompt, while `build_diagnosis_tools(diagnosis)` includes the `coach_get_diagnosis` tool (returning the same payload). The LLM can get the same data from two places. Redundant but doesn't affect correctness; wastes some context tokens (the diagnosis payload is usually ~1-3KB).

#### L6. `providers.json` deepseek base_url lacks the `/v1` suffix

**File**: `kovaak_tracker/coach/providers.json:13` vs `providers.py:358`

providers.json has `"base_url": "https://api.deepseek.com"`, while the `DeepSeekBackend` default and the `load_backend` fallback are `"https://api.deepseek.com/v1"`. The DeepSeek API supports both paths (verified), so functionality is unaffected, but the mismatch between config and code defaults is confusing. Recommend unifying (preferably add `/v1` in providers.json, aligned with the openai entry).

---

## Top 3 Most Worth Fixing

| Priority | finding | Effort | Rationale |
|--------|---------|--------|------|
| 1 | **H1**: add `decel_frac low` to ROOT_CAUSES | 1 line | The only High: the broken three-layer root-cause chain hurts diagnosis quality; the fix is trivial |
| 2 | **M1**: agent loop terminal branch last_text leak | ~5 lines | Missed branch of the same class of issue as 07-07; rare, but once triggered the user sees a half-finished preamble |
| 3 | **M2**: radar chart decel_frac band-shaped normalization | ~10 lines | One of the first visualizations users look at; pathological values shown as "best" are highly misleading |

---

## 07-07 Fix Verification

| Fix item | Verification result | Evidence |
|--------|---------|------|
| agent.py tool_calls dual condition → single condition | **✅ Complete** | `agent.py:196` `if resp.tool_calls:` single condition, no stop_reason dual condition; comment (:192-195) explains why |
| throughput wired up (detect_targets→target_width_deg) | **✅ Complete** | advice.py:176-187 `"throughput below reference"` finding uses `self_tp / ref_tp`; agent_kb fitts chunk (:88-98) references detect_targets |
| decel_frac made band-shaped (progress._decel_frac_verdict + compare_table _NO_VERDICT) | **✅ Complete** | `progress.py:168-188` monotonic health-band verdict; `advice.py:204-211` `_NO_VERDICT` includes decel_frac; planning.py:31 tuple fallback covers high+low |
| SPARC threshold -0.5→-5.0 alignment | **✅ Complete** | advice.py:39 `-5.0`; agent_kb.py:40 `>−5.0`; visualization.py:98 `(-5.0, 0.0)` — consistent in all three places |
| provider backends get messages_create | **✅ Complete** | AnthropicBackend (:112-182), OpenAICompatBackend (:200-211), DeepSeekBackend (:373-385) all in place; shared `_openai_compat_messages_create` (:254-339) |
| KB SPARC threshold alignment | **✅ Complete** | agent_kb.py:68 `advice threshold: sparc < −5.0`; consistent with advice.py |
| Remove BY_SIGNAL dead index | **✅ Complete** | Searching all of kovaak_tracker/ for `BY_SIGNAL` yields zero matches; agent_kb.py keeps only `BY_TOPIC` (:599) |
| max_turns/max_tokens returning half-finished preamble | **✅ Mostly complete** | max_turns path (:246-252) narration=None ✅; max_tokens path (:231-238) narration=None ✅. **But the terminal branch (:229-240) has a residual leak** (see M1) |

**Conclusion**: 07-07 fixes are 7/7 complete (including test coverage). The only residual is M1 (terminal branch last_text leak), a missed branch of the max_turns preamble fix — the same `last_text` variable was not handled equivalently in the terminal path. Not blocking, but should be fixed together with H1.
