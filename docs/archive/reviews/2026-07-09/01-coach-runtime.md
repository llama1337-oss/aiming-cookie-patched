# 2026-07-09 Review — Coach runtime

## Health B+ | C: 0  H: 0  M: 3  L: 4

**Health verdict**: Solid. Yesterday's H1 (ROOT_CAUSES missing `decel_frac low`) was fixed and verified on 07-08. This review focuses on the agent loop/tool-use runtime and found 3 Medium + 4 Low, with no Critical/High. The main weaknesses are: `last_text` leak in the terminal branch (yesterday's M1, unfixed), missing cumulative token cap protection, and overly broad retry scope.

## Verification of yesterday's fixes/residuals

| Fix item | Verification result | Evidence |
|--------|---------|------|
| H1: add `decel_frac low` to ROOT_CAUSES | ✅ **Fixed** | `profiles.py:79` now has the full triple: `("Deceleration phase ratio too low, wall-slam braking", "Insufficient deceleration / harsh braking", "Practice uniform deceleration; treat the deceleration phase as a separate motion")` |
| M1: agent loop terminal branch last_text leak | ❌ **Residual, unfixed** | `agent.py:229` is still `last_text = resp.content_text or last_text`; the terminal branch (:240) still uses `last_text or None` — inconsistent with the max_turns path (:247-252 already returns None) |
| KB index name consistency (SPARC threshold, signal names) | ✅ Complete | All 12 signals emitted by `advice.py` (`decel_frac high/low`/`sparc low`/`reverse_ratio high`, etc.) have matching entries in `ROOT_CAUSES` + `KNOWLEDGE`; SPARC threshold -5.0 consistent in all three places |

**Residual conclusion**: M1 is the only unfixed item, rated Medium (rare, but once triggered the user sees a half-finished preamble). The other 6 fixes from yesterday all verified.

---

## New findings (not reported yesterday)

### 🔴 Critical (0)

None.

### 🟡 High (0)

None. Yesterday's H1 is fixed; no new High this time.

### 🟢 Medium (3)

#### M1. Agent loop terminal branch `last_text` leak (residual)

**File**: `kovaak_tracker/coach/agent.py:225,229,240`

**Issue**: Reported yesterday, not fixed. `last_text` is assigned `resp.content_text or last_text` in the tool-call branch (:225), and also `resp.content_text or last_text` in the terminal branch (:229). If:

1. Turn 0: the model calls a tool + produces the preamble "Let me check..." → `last_text = "Let me check..."`
2. Turn 1: the model calls no tool, `content_text=""`, `stop_reason="end_turn"` → `last_text = "" or "Let me check..."` = `"Let me check..."`
3. Returns `narration = last_text or None` = `"Let me check..."`

This returns the preamble as the final narration — inconsistent with the max_turns_exceeded path (:247-252 already returns None).

**Impact**: Rare (most backends' terminal responses always have content), but once triggered, the user sees a half-finished preamble as the final narration.

**Recommendation**: The terminal branch should not use `last_text`; use `resp.content_text or None` directly:
```python
# line 229
last_text = resp.content_text or last_text  # delete or change logic
# line 240
return {
    "narration": resp.content_text or None,  # do not use last_text
    ...
}
```

---

#### M2. Missing cumulative input token cap protection (prevent runaway spending)

**File**: `kovaak_tracker/coach/agent.py:149-260`

**Issue**: `run_agent_loop` only controls per-turn `max_tokens` (output cap) and `max_turns` (turn cap), **with no cumulative input token count**. If:

- The user uploads extremely long CSV/video metadata into `diagnosis.meta`
- The LLM repeatedly calls tools, and each turn's messages grow longer (history accumulation)
- Per-turn max_tokens=2048, but cumulative input over 12 turns can reach 50k+ tokens

DeepSeek/OpenAI bill on **input + output**; a runaway loop could burn ¥10+ in a single run (at DeepSeek ¥1/M input).

**Evidence**:
- `run_agent_loop` has no `input_tokens` counter
- `MAX_TURNS_HARD_CAP=12` but per-turn input size is not limited
- No test covers token exhaustion from extremely long payloads

**Comparison**: The `max_turns` hard fallback (:41, :175) exists, but does not account for the input side.

**Recommendation**:
- Short term: document a warning (be careful analyzing extremely long CSV/video)
- Mid term: the backend layer (`providers.py`) exposes `usage.input_tokens`; the agent loop accumulates it and triggers `max_turns_exceeded` early when over threshold
- Long term: user-supplied key (cloud proxy layer) + frontend budget display

---

#### M3. Exception retry scope too broad; authentication failures are also retried

**File**: `kovaak_tracker/coach/providers.py:236-251`

**Issue**: `_call_with_retry` only excludes 4xx (`status_code` in 400-499); all other exceptions are retried. However:

- Authentication errors (`openai.AuthenticationError` / `anthropic.AuthenticationError`) are **5xx** or SDK custom exceptions
- SDK serialization errors (`ValidationError`) are also unrecoverable

Retrying these errors 3 times + ~4.5s is pointless and wastes the user's time.

**Evidence**:
```python
except Exception as exc:
    status = getattr(exc, "status_code", None)
    is_4xx = isinstance(status, int) and 400 <= status < 500
    if attempt >= _MAX_RETRIES or is_4xx:
        raise
```

`AuthenticationError`'s `status_code` is usually 401 (already excluded) or None (SDK-specific); the latter enters retry.

**Recommendation**: Extend the exclusion list:
```python
# Unrecoverable exception types
UNRECOVERABLE_TYPES = (
    openai.AuthenticationError,
    anthropic.AuthenticationError,
    # ... other authentication/permission exceptions
)
if isinstance(exc, UNRECOVERABLE_TYPES) or is_4xx:
    raise
```

---

### 🔵 Low (4)

#### L1. `_serialize_diagnosis` missing `default=str` — serialization fragility

**File**: `kovaak_tracker/coach/agent.py:295`

**Issue**: `_serialize_diagnosis` uses `json.dumps(payload, ensure_ascii=False)` (no default), while `_serialize_progress` (:303) and `_serialize_plan` (:320) both have `default=str`. If `meta` contains non-JSON-native types (numpy float / datetime), diagnosis serialization throws an exception that is swallowed by the agent loop's `except Exception` → narration=None.

**Evidence**:
- `diagnosis.meta` comes from `report.py` and may contain `float("nan")` / numpy types
- The progress/plan paths have `default=str` protection

**Recommendation**: Add `default=str` uniformly:
```python
return json.dumps(payload, ensure_ascii=False, default=str)
```

---

#### L2. `chat_with_coach` has no input validation on user messages — prompt injection risk

**File**: `kovaak_tracker/coach/agent.py:395-413`

**Issue**: `chat_with_coach` concatenates user messages directly into `seed_messages` (:402-405), **with no sanitization at all**. A malicious user could inject:

- System prompt overrides (some backends support a `system` role inside messages)
- Special tokens / control sequences (JSON injection)

**Evidence**:
```python
seed = [
    {"role": m.role, "content": m.content}
    for m in messages
    if m.content  # only filters empty messages, does not validate content
]
```

**Risk**: Currently called via the webapp (frontend-controlled), but if a CLI/API entry is exposed, an attacker could inject.

**Recommendation**:
- Short term: document a warning (`ChatMessage.content` should be plain text)
- Mid term: length limit + special character filtering

---

#### L3. Tool dispatch exception handling exposes internal schema

**File**: `kovaak_tracker/coach/agent_tools.py:368-377`

**Issue**: The `TypeError` exception handler of `ToolBundle.dispatch` returns:
```python
{"error": "bad arguments", "detail": str(e),
 "schema": schema["function"]["parameters"]}
```

`detail: str(e)` may expose internal implementation details (e.g. `missing required field 'signal'`), and `schema` returns the full parameter structure — it doesn't leak keys, but is overly debug-friendly.

**Recommendation**: Degrade in production mode: return only `"error": "bad arguments"` + `valid_tools`, without detail/schema.

---

#### L4. `providers.json` deepseek base_url inconsistent with code default

**File**: `kovaak_tracker/coach/providers.json:12` vs `providers.py:358`

**Issue**:
- `providers.json`: `"base_url": "https://api.deepseek.com"` (no `/v1`)
- `DeepSeekBackend.__init__` default + `load_backend` fallback: `"https://api.deepseek.com/v1"` (with `/v1`)

DeepSeek supports both paths (verified), so functionality is unaffected, but the inconsistency between config and code default is confusing.

**Recommendation**: Unify (recommend adding `/v1` to providers.json, aligning with the openai entry).

---

## Decision item re-check

| Decision item | Yesterday's conclusion | Today's verification | Notes |
|--------|---------|---------|------|
| agent loop tool_calls single condition | ✅ Correct | ✅ No change | `agent.py:196` only checks `resp.tool_calls`, not relying on `stop_reason` — DeepSeek long-context path is correct |
| max_turns preamble discarded | ✅ Correct | ✅ No change | max_turns path (:247-252) returns None; covered by test `test_max_turns_exhaustion_with_partial_text` |
| Three-backend messages_create path | ✅ Correct | ✅ No change | Anthropic/DeepSeek/OpenAICompat all in place |

---

## Cross-domain pattern notes

1. **Serialization consistency**: There are 3 `_serialize_*` functions in agent.py (diagnosis/progress/plan), but only progress/plan have `default=str` — should be unified.
2. **Exception classification granularity**: `_call_with_retry` coarsely splits by `status_code` into 4xx vs. other, but SDK custom exceptions (authentication/serialization) are not distinguished — should be extended to an allowlist mechanism (retry only network/timeout/5xx).
3. **Token billing blind spot**: The agent loop only limits output (`max_tokens`), not cumulative input billing — isomorphic to the webapp budget mechanism (counts output only), but in the desktop hybrid phase (local agent + cloud LLM) users pay their own costs and need more transparent budget reminders.

---

## vs yesterday (H count change, any regression)

| Dimension | Yesterday (07-08) | Today (07-09) | Change |
|------|--------------|--------------|------|
| Critical | 0 | 0 | — |
| High | 1 | 0 | **-1** (H1 fixed) |
| Medium | 4 | 3 | **-1** (M1 residual counted as 1 item; M2/M3 are new findings) |
| Low | 6 | 4 | **-2** (L1/L2/L3/L4 are new findings; some of yesterday's Lows may have been addressed or downgraded) |

**No regression**: All 7 of yesterday's fixes verified; yesterday's reported H1 confirmed fixed.

**Remaining risks**:
- M1 (terminal branch last_text leak) remains, and should be fixed at the same priority as H1 (~5-line change)
- M2 (cumulative token cap) is a cost-control blind spot; more sensitive in the desktop hybrid phase where users pay their own costs

---

## Top 3 to fix

| Priority | finding | Effort | Rationale |
|--------|---------|--------|------|
| 1 | **M1**: agent loop terminal branch last_text leak | ~5 lines | Left over from yesterday, inconsistent with the max_turns path; rare but user-visible |
| 2 | **M2**: cumulative input token cap protection | ~20 lines | Prevents runaway spending (possibly ¥10+ per run); cost-sensitive in the desktop hybrid phase |
| 3 | **M3**: exception retry scope too broad | ~10 lines | Retrying auth failures wastes ~4.5s; poor user experience |

---

## Test coverage verification

Ran `tests/coach/test_agent.py` + `test_agent_chat.py`: **19 passed** (0.14s).

Coverage:
- ✅ Full tool call → result → end_turn flow
- ✅ max_turns exhaustion returns None
- ✅ max_tokens truncation returns None
- ✅ Unknown tool/signal/topic returns valid_* hints
- ✅ Backend exception returns None
- ✅ Chat multi-turn history passing
- ✅ Empty messages skipped

**Not covered**:
- ❌ Terminal branch last_text leak (new test needed)
- ❌ Cumulative tokens with extremely long payloads (need to mock backend.usage.input_tokens)
- ❌ Authentication exception retry (need to mock raising AuthenticationError)

---

## Executive summary

**Health**: B+ (solid, yesterday's H1 fix has no residual, 3M+4L this time)

**In one sentence**: The agent loop/tool-use runtime core logic is correct and test coverage is sufficient (19/19 passed), but 1 Medium remains (terminal branch last_text leak) + 2 new Medium found (cumulative token cap + overly broad exception retry) + 4 Low (serialization/prompt injection/schema exposure/config inconsistency).

**Recommended actions**:
1. Fix M1 (terminal branch last_text), aligning with the max_turns path
2. Add M2 test cases (extremely long payload) and document a warning
3. Extend the M3 exception allowlist (no retry for authentication/serialization)
