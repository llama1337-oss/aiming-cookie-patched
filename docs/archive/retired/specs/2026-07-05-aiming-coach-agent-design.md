# Aiming Coach Agent Design: From Single-Shot LLM Translation to a Tool-Use Agent

> Date: 2026-07-05 · Status: historical design draft, superseded by the 2026-07-11 Agent-first / Pi-reuse-first direction · Author: design session
>
> **Execution status (2026-07-11)**: This file retains the background and existing implementation leads of the old Python tool-use loop; it no longer authorizes extending `agent.py`, `chat_with_coach`, the Python tool registry, or building per Phase 2.1–2.9. The runtime selection, persistence, events and migration of the final Coach must first complete the adoption assessment and minimal Spike in `2026-07-11-pi-agent-coach-runtime-design.md`, and then be frozen by a replacement implementation plan.
> Upstream specs: `2026-06-28-ai-aim-coach-design.md` (single-shot Coach output), `2026-06-29-plan-adjustment-design.md` (dynamic prescriptions)
> Replacement target: the three parallel prompts of single-shot `generate_narration` / `generate_progress_narration` / `generate_plan_narration` in `kovaak_tracker/coach/narrator.py`
> In one sentence: **Upgrade "rule engine computes the diagnosis → LLM translates it in one shot into Chinese Coach speech" to "the LLM uses tool use to decide on its own which knowledge tools to call and progressively generates the explanation", but the diagnosis remains a product of the rule engine; the LLM does not take part in diagnostic reasoning.**

---

## 1. Goals and Non-Goals

### 1.1 What We Do

Upgrade the "single LLM call" in `narrator.py` to a "tool use agent loop". The agent receives the structured diagnosis produced by the rule engine (`CoachDiagnosis` / trend data / `TrainingPlan`), uses tool calls to query the knowledge base on demand (5 documents + the existing `KNOWLEDGE` dict), and finally produces a Chinese Coach explanation.

Core motivation: the current narrator preloads the `KNOWLEDGE` for all relevant signals into the system prompt in one shot (`build_system_prompt`), but once the knowledge base expands to 5 documents (kinematics/theory/community/prescription/YouTube), full preloading is impractical, and slicing a single document fragments the context. Agent mode lets the LLM decide on its own "to explain this sparc low, should I look up the SPARC chapter of the prescription manual, should I check community creator experience on deceleration jitter" — **progressive knowledge disclosure**.

All three narration entry points become agent-based (keeping the same agent, different entry functions):
1. **Single-analysis explanation** `generate_narration(diagnosis, ...)` — profile + top issue + root causes + training recommendations
2. **Progress explanation** `generate_progress_narration(trend, comparison, ...)` — trends + multi-baseline comparison + next-phase focus
3. **Plan explanation** `generate_plan_narration(plan, ...)` — explanation of interleaved scheduling / regression / maintenance / rest

### 1.2 What We Do Not Do

- **Do not let the LLM do diagnostic reasoning**. Diagnosis goes through `advice.advise()` (rule engine, deterministic, thresholds from `docs/aim-kinematics-research.md`). The agent receives an already finalized `CoachDiagnosis`.
- **Do not let the LLM fabricate metric values**. All values (decel_frac=0.75, SPARC=-6.2, etc.) come from the payload passed in by the rule engine.
- **Do not let the LLM freely generate "knowledge"**. Knowledge tools only return prepared document fragments (slices + metadata); the LLM quotes rather than rewrites.
- **Historical technical conclusion, revoked**: the original text excluded the Pi runtime here in favor of direct anthropic / openai SDK connections. Building must no longer continue from that conclusion; the final Coach prioritizes evaluating maximum reuse of Pi, with the concrete path to be decided by the subsequent assessment and Spike.
- **No multi-turn dialogue / user follow-up questions**. This work only does one-way "diagnosis → explanation" generation; the agent's multiple steps happen only inside the model's tool use loop, with no dialogue with the user.
- **Do not touch `advice.py` / `diagnosis.py` / `profiles.py` / `planning.py`** (these are the rule layer; the agent adds a narrate layer on top of them).
- **Do not replace `providers.py`** (it continues to serve as the LLM client factory; the agent adds a tool use loop on top of it).
- **No vector embeddings / RAG** (see §4; the simplest approach is a structured dict index).

### 1.3 Relationship to Existing Code

| Module | Status |
|---|---|
| `advice.py` | **Unchanged**. Ground truth rule engine. |
| `coach/diagnosis.py` | **Unchanged**. `CoachDiagnosis` data contract. |
| `coach/profiles.py` | **Unchanged**. Profile + three-layer root-cause mapping. |
| `coach/knowledge.py` | **Kept**. Its `KNOWLEDGE` dict is the core signal→{community,cues} index and serves as one of the data sources of the `fetch_knowledge` tool. |
| `coach/planning.py` | **Unchanged**. `TrainingPlan` data contract. |
| `coach/providers.py` | **Unchanged**. Continues to provide `LLMBackend`, but needs an added tool-use capable client (see §7). |
| `coach/report.py` | **Changed**. `build_report` / `build_progress_report` switch narration calls from `narrator.generate_*` to `agent.narrate_*`. |
| `coach/narrator.py` | **Deleted**. The three `generate_*` functions are replaced by the agent; prompt assembly logic such as `build_system_prompt` / `build_user_prompt` migrates to the agent module (the user prompt serialization logic can be largely reused). |

---

## 2. Architecture Overview

### 2.1 Layers

```
┌─────────────────────────────────────────────────────────────┐
│ Rule layer (deterministic, unchanged)                        │
│   advice.advise() → list[Finding]                          │
│   diagnosis.build_diagnosis() → CoachDiagnosis             │
│   planning.build_plan() → TrainingPlan                     │
│   progress.build_trend/comparison() → trend + comparison     │
└─────────────────────────────────────────────────────────────┘
                            │
                            ▼ (structured data payload, finalized)
┌─────────────────────────────────────────────────────────────┐
│ Agent layer (new, tool use loop)                             │
│   Entry: narrate_diagnosis / narrate_progress / narrate_plan │
│   loop:                                                     │
│     1. Assemble initial messages (system + user payload)    │
│     2. call LLM with tools definitions                      │
│     3. If stop_reason == "tool_use" → execute tool calls    │
│        → put tool_result back into messages → back to 2     │
│     4. If stop_reason == "end_turn" → return final text     │
│   Safeguards: max_turns=8, token budget, timeout            │
└─────────────────────────────────────────────────────────────┘
                            │   ▲
              tool calls    │   │ tool results
                            ▼   │
┌─────────────────────────────────────────────────────────────┐
│ Tool layer (deterministic Python functions, return prepared fragments) │
│   get_diagnosis() / get_meta()                              │
│   fetch_knowledge(signal)   ← coach/knowledge.py KNOWLEDGE  │
│   fetch_kinematics(topic)   ← docs/aim-kinematics-research  │
│   fetch_coaching_theory(topic) ← docs/coach-theory          │
│   fetch_prescription(topic) ← docs/coach-prescription       │
│   fetch_community_example(topic) ← docs/coach-community +   │
│                                     youtube doc             │
│   list_signals() / list_topics()                            │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 Key Constraint: How advice Serves as Ground Truth

- **The diagnosis payload is given in full, in one shot, in the user message**. Before the agent entry, `CoachDiagnosis` is serialized to JSON (largely reusing the logic of `narrator.build_user_prompt`); what the LLM sees is "the diagnosis is settled; please explain based on it".
- **The diagnosis cannot be modified by the LLM**. The agent has no "modify diagnosis" tool and no "compute metrics" tool.
- **Knowledge tools only supply background**. When the LLM calls `fetch_prescription(topic="sparc_low")` to get the SPARC chapter of the prescription manual, it is so that it can "cite Wulf's external focus / Fradet Type 2/3 submovements in the explanation", not so that it can judge for itself whether SPARC is low — that judgment has already been made by advice.
- **The iron rules are written into the system prompt + tool descriptions** (see §6).

### 2.3 Why Not Just Stuff All Documents into the System Prompt

The current narrator's `build_system_prompt` concatenates the `KNOWLEDGE` for triggered signals into the system prompt — this is reasonable, because `KNOWLEDGE` has only 12 entries and each is short. But after expanding to 5 documents (each 200-500 lines of markdown):

- Stuffing everything into the system prompt: token explosion (roughly 30k+ tokens), and most of the content is irrelevant to the current diagnosis
- Stuffing slices by signal: each document's description of the same signal is scattered across multiple chapters, so the slicing logic must be hand-written and is easy to miss things

The benefit of agent mode: the model looks at which signals are in the payload and decides on its own which chapters to consult. **This amounts to changing the "signal → relevant document chapters" retrieval logic from hard-coded (easy to miss) to model-driven (more complete and flexible)**.

---

## 3. Tool List

All tools are deterministic Python functions that return **prepared fragments** (never LLM-generated text). The namespace prefix is uniformly `coach_`, to avoid confusion with other future agents.

### 3.1 Data Tools (return substructures of the current diagnosis, so the LLM doesn't miss fields)

#### `coach_get_diagnosis`

- **Purpose**: fetch the full JSON payload of the current diagnosis (the agent has already seen it in the user message, but the tool provides a structured lookup to avoid the model missing fields).
- **Input**: none (bound to the current session's diagnosis context)
- **Output schema**:
  ```json
  {
    "profile": {"archetype_id": "...", "label": "...", "confidence": 0.82, "secondary_tags": [...]},
    "issues": [
      {"priority": 1, "signal": "...", "severity": "...",
       "root_causes": [{"level": "symptom|physical|training", "text": "..."}],
       "prescriptions": [{"scenario": "...", "reason": "..."}]}
    ],
    "comparison": [{"metric": "...", "self": ..., "ref": ..., "verdict": "..."}],
    "meta": {...}
  }
  ```
- **Source**: `CoachDiagnosis` dataclass (`coach/diagnosis.py`)

#### `coach_get_meta`

- **Purpose**: fetch the meta information of the current analysis (cm_per_360, fps, reference player label, recording time, etc.)
- **Input**: none
- **Output**: `{"cm_per_360": ..., "fps": ..., "reference_label": "...", "recorded_at": "..."}`
- **Source**: `diagnosis.meta`

#### `coach_list_signals` / `coach_list_topics`

- **Purpose**: let the LLM know which signal keys / topic keys are available (to avoid it guessing keys and failing tool calls)
- **Input**: none
- **Output**: `{"signals": ["sparc low", "decel_frac high", ...], "topics": {"prescription": [...], "theory": [...], ...}}`
- **Source**: `KNOWLEDGE.keys()` + document index (see §4)

### 3.2 Knowledge Tools (fetch document fragments by signal or topic)

Every tool has a uniform input shape: `signal` or `topic` (string key).

#### `coach_fetch_knowledge(signal: str)`

- **Purpose**: fetch the "community attribution + actionable cues" for a signal. This is the current content of `KNOWLEDGE[signal]`; the agent almost always calls it in the first turn (replacing the old narrator's preloading).
- **Output schema**:
  ```json
  {"signal": "sparc low",
   "community": "MattyOW/Viscose tension budget...",
   "cues": ["Exposure therapy...", "Lateral squeeze...", "..."]}
  ```
- **Source**: the `KNOWLEDGE` dict in `coach/knowledge.py`
- **Contract**: `signal` must be one of the `Finding.signal` values output by `advice.advise()` (see the anti-hallucination iron rules in §6)

#### `coach_fetch_kinematics(topic: str)`

- **Purpose**: fetch a chapter fragment of kinematics theory. `topic` values: `"thresholds"` (metric healthy ranges + thresholds, the knowledge foundation of advice.py), `"min_jerk_vs_uniform_decel"` (linearity vs SPARC distinction), `"sparc"` (SPARC frequency-domain theory), `"submovement"` (Type 1/2/3 + overlap), `"fitts"` (throughput cross-distance normalization), `"sensitivity"` (cm/360 decision framework), `"scenarios"` (Voltaic scenario prescription library)
- **Output**: `{"topic": "...", "content": "...", "source_ref": "docs/aim-kinematics-research.md §X"}`
- **Source**: `docs/aim-kinematics-research.md` sliced by chapter (see §4)

#### `coach_fetch_prescription(topic: str)`

- **Purpose**: fetch prescription manual chapters. `topic` values: `"external_focus"` (external focus), `"submovement_types"` (Type 1/2/3 branch prescriptions), `"sparc_low"` (low-SPARC prescription), `"reverse_ratio"` (high reverse + duration-normalization trap), `"interleaving"` (interleaved scheduling), `"meta_cognition"` (metacognitive countermeasures)
- **Output**: `{"topic": "...", "content": "...", "source_level": "academic_peer_reviewed", "source_ref": "docs/coach-prescription-manual.md §X"}`
- **Source**: slices of `docs/coach-prescription-manual.md`

#### `coach_fetch_coaching_theory(topic: str)`

- **Purpose**: fetch coaching theory chapters. `topic` values: `"fitts_posner"` (three stages + Taylor&Ivry dual process), `"deliberate_practice"` (Ericsson training volume ceiling), `"contextual_interference"` (interleaved vs blocked), `"kr_kp"` (KR/KP feedback classification), `"guidance_hypothesis"` (overly frequent feedback impairs learning), `"socratic"` (Socratic method)
- **Output**: `{"topic": "...", "content": "...", "source_level": "academic_peer_reviewed", "source_ref": "docs/coach-theory-foundation.md §X"}`
- **Source**: slices of `docs/coach-theory-foundation.md`

#### `coach_fetch_community_example(topic: str)`

- **Purpose**: fetch community frontier + YouTube creator experience fragments. `topic` values: `"voltaic_s5"` (S5 classification), `"static_clicking_three_step"` (big flick→micro→confirm three steps), `"bardoz_method"` (bardOZ three-stage rebuild + underflick), `"tension_management"` (MattyOW tension budget), `"vod_review"` (VOD review methodology)
- **Output**: `{"topic": "...", "content": "...", "source_level": "community_consensus | personal_experience_unverified", "source_ref": "..."}`
- **Source**: `docs/coach-community-frontier.md` + `youtube doc/YouTube Aim Training Content Synthesis.md`

> **Key**: the `content` field in all `coach_fetch_*` outputs is a **verbatim document slice** (with the original markdown), not LLM-generated. The `source_level` field must carry the source tier (academic_peer_reviewed / community_consensus / personal_experience_unverified), so the LLM can calibrate the strength of its wording when citing.

### 3.3 Tool List Summary

| Tool | Data source | Anti-hallucination property |
|---|---|---|
| `coach_get_diagnosis` | current `CoachDiagnosis` | direct ground truth read |
| `coach_get_meta` | `diagnosis.meta` | direct ground truth read |
| `coach_list_signals` / `coach_list_topics` | `KNOWLEDGE.keys()` + document index | static key list |
| `coach_fetch_knowledge` | `KNOWLEDGE` dict | prepared community+cues |
| `coach_fetch_kinematics` | `aim-kinematics-research.md` slices | prepared document fragments |
| `coach_fetch_prescription` | `coach-prescription-manual.md` slices | prepared document fragments |
| `coach_fetch_coaching_theory` | `coach-theory-foundation.md` slices | prepared document fragments |
| `coach_fetch_community_example` | `coach-community-frontier.md` + YouTube synthesis slices | prepared document fragments |

---

## 4. Knowledge Base Indexing Scheme

### 4.1 Recommended: Minimum Viable = Module-Level Python Dict Index + Static Slices

Do not introduce SQLite FTS / vector embeddings / any external retrieval system. Maintain directly in `kovaak_tracker/coach/agent_kb.py` (new module):

```python
# Shape illustration (not the final implementation)
KINEMATICS_TOPICS = {
    "thresholds": {
        "content": "...markdown of the table in aim-kinematics-research.md §2...",
        "source_ref": "aim-kinematics-research.md §2",
        "source_level": "academic_peer_reviewed",
    },
    "min_jerk_vs_uniform_decel": {...},
    "sparc": {...},
    ...
}
PRESCRIPTION_TOPICS = {...}
THEORY_TOPICS = {...}
COMMUNITY_TOPICS = {...}  # spans two documents
```

Slicing approach: **manual slicing** (no automatic splitter). For each document, manually pick 5-8 topics; each topic maps to a 200-600 character markdown fragment, stored directly in `agent_kb.py` as Python string literals.

#### Why Not SQLite FTS / Vectors

| Approach | Pros | Cons | When to upgrade |
|---|---|---|---|
| **Python dict (recommended)** | Zero dependencies, readable, diff-reviewable, changing docs = changing source | Slices must be hand-written; hard to maintain beyond 50+ topics | When topic count >30 or full-library search is needed |
| SQLite FTS | Full-text search, cross-document queries | Needs a preprocessor to load markdown into the DB; extra layer of I/O at runtime; hard to test | When a "fuzzy keyword search" need arises (e.g. user types "my wrist is tired" → find relevant fragments) |
| Vector embeddings | Semantic search | Introduces embedding dependencies (openai/local model), vector storage, not explainable (why did this one match?) | **Not recommended**. This project's knowledge base is small and structured (every passage has a clear signal/topic label); vector search is overkill, and its lack of explainability breaks the anti-hallucination iron rules |

#### Slicing Conventions

- Keep each topic snippet within 200-600 characters (to prevent token bloat)
- Every snippet must carry a `source_ref` (precise down to the document's § section) + `source_level` (source credibility level)
- Every signal must have at least two corresponding snippets findable in `KNOWLEDGE` (core index) + `prescription` (prescription handbook) — so there is a minimum guarantee even if the LLM makes no calls
- `agent_kb.py` is a **write-only, not read** source module; when the documents change, change the source (the same pattern as the current `knowledge.py`)

### 4.2 Slicing Effort Estimate

5 documents × an average of 6 topics/document = ~30 slices. Manually picking snippets + writing metadata per slice ≈ 5-10 minutes, 3-5 hours total. Can be an independent subtask of the Phase 2 implementation.

---

## 5. Agent Loop Pseudocode

Python-style pseudocode (**not the final implementation**, just a structural sketch):

```python
# kovaak_tracker/coach/agent.py (new module)

def narrate_diagnosis(diagnosis: CoachDiagnosis, backend: ToolUseBackend,
                      *, max_turns: int = 8) -> str:
    """Agent entry point: diagnosis → Chinese Coach explanation."""
    system = _build_diagnosis_system_prompt()
    user_payload = _serialize_diagnosis(diagnosis)  # reuses narrator.build_user_prompt logic
    messages = [
        {"role": "user", "content": user_payload},
    ]
    tools = _build_tool_definitions([
        coach_get_diagnosis_binder(diagnosis),
        coach_get_meta_binder(diagnosis.meta),
        coach_list_signals_binder(),
        coach_list_topics_binder(),
        coach_fetch_knowledge,
        coach_fetch_kinematics,
        coach_fetch_prescription,
        coach_fetch_coaching_theory,
        coach_fetch_community_example,
    ])

    for _ in range(max_turns):
        resp = backend.messages_create(
            system=system, messages=messages, tools=tools, max_tokens=2048,
        )
        # handle tool_use blocks
        if resp.stop_reason == "tool_use":
            messages.append({"role": "assistant", "content": resp.content})
            tool_results = []
            for block in resp.content:
                if block.type == "tool_use":
                    result = _dispatch_tool(block.name, block.input, tools)
                    tool_results.append({
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": json.dumps(result, ensure_ascii=False),
                    })
            messages.append({"role": "user", "content": tool_results})
            continue
        # end_turn / stop / max_tokens
        if resp.stop_reason == "end_turn":
            return _extract_text(resp.content)
        # other stop_reason (max_tokens / stop_sequence) → truncation protection
        return _extract_text(resp.content) + "\n[Explanation truncated due to length limit]"

    return "[Explanation exceeded max turns, not generated]"


def _dispatch_tool(name: str, input_: dict, tools: list) -> dict:
    """Call the corresponding Python function by tool name. tools is a list of callables already bound to context."""
    fn = {t["name"]: t["fn"] for t in tools}[name]
    return fn(**input_)


def _build_diagnosis_system_prompt() -> str:
    """Replaces narrator.BASE_SYSTEM_PROMPT. Iron rules + explanation rules + tool usage guidance."""
    return """You are a KovaaK's flicking Coach...
    [Explanation rules: same as old narrator]
    [Anti-hallucination iron rules: see §6]

    [Tool usage guidance]
    The user message you receive is a structured diagnosis payload (finalized, must not be modified).
    Before explaining, use tool calls to retrieve knowledge as needed:
    - For each priority=1 issue: call coach_fetch_knowledge(signal) to get the community attribution
    - To cite theoretical support: call coach_fetch_kinematics / coach_fetch_prescription / coach_fetch_coaching_theory
    - To give a concrete example: call coach_fetch_community_example
    Do not call every tool — only call the ones your explanation needs.
    After calling tools, based on the diagnosis payload + the snippets returned by the tools, write a Chinese explanation (150-400 characters).
    """
```

#### Key Design Points

- **`backend.messages_create` is a new tool-use capable backend** (see §7), not the existing `LLMBackend.generate` (that one is single-shot text-in text-out)
- **Tool functions bind context**: `coach_get_diagnosis` needs a reference to the current `diagnosis`, bound via closure / functools.partial (the LLM is not allowed to pass the diagnosis as an argument, to prevent it from tampering with it)
- **max_turns = 8** is a fallback — the typical flow needs only 1-2 turns of tool use (get knowledge + get prescription)
- **The three entry points share the loop, with different system prompts + different tool subsets**:
  - `narrate_diagnosis`: full tool set
  - `narrate_progress`: remove `coach_get_diagnosis` (progress does not consume diagnosis), add `coach_get_trend` (fetch trend data) + `coach_get_comparison`
  - `narrate_plan`: remove `coach_get_diagnosis`, add `coach_get_plan`; the key tools are `coach_fetch_coaching_theory("contextual_interference")` / `("deliberate_practice")` / `("guidance_hypothesis")`

---

## 6. Anti-Hallucination Iron Rules

### 6.1 Three Layers of Guards

**Layer 1: Diagnosis goes through the rule engine**
- `CoachDiagnosis` is produced by `advice.advise()` + `diagnosis.build_diagnosis()`, pure Python rules
- The Agent has no tool to "modify the diagnosis / compute metrics / set thresholds"
- The LLM is explicitly told in the system prompt: "The diagnosis payload is ground truth; your task is to explain, not to re-judge"

**Layer 2: The LLM only describes / reasons / cites, it does not generate numbers**
- All specific numbers (decel_frac=0.75, SPARC=-6.2, cm/360=23.5) must come from the payload or document snippets returned by tools
- System prompt iron rule: "Never fabricate any number that has not appeared in the payload or tool returns; if data is missing, skip that diagnostic point"
- This rule is inherited directly from the "iron rules" of `narrator.BASE_SYSTEM_PROMPT` and has already been validated in practice

**Layer 3: Knowledge tools return prepared snippets**
- Everything returned by `coach_fetch_*` is verbatim document slices (with `source_ref`), not LLM-generated paraphrases
- The LLM may cite them and reword them, but **must not fabricate causal chains the documents do not state**
- Example: `fetch_prescription("submovement_types")` returns the Fradet 2008 Type 1/2/3 description; the LLM may only say "According to Fradet et al.'s classification, Type 2/3 submovements are associated with accuracy", and must not add on its own "so you should practice Multiclick for 4 hours" (the 4-hour figure is only legitimate if it comes from the deliberate_practice section)

### 6.2 Tool Result Failure Modes

- **Unknown signal key**: the tool returns `{"error": "unknown signal", "valid_keys": [...]}`; after seeing valid_keys, the LLM retries or gives up
- **Unknown topic key**: same as above, returns the list of valid topics
- **Tool timeout / exception**: returns `{"error": "tool unavailable"}`, and the agent loop continues (the LLM explains without that snippet; quality degrades but nothing crashes)

### 6.3 Explicitly Rejecting the "Free Generation" Mode

- There are no tools like `coach_generate_knowledge` or `coach_synthesize_theory` that let the LLM generate freely
- All knowledge enters the LLM's view in the form of "verbatim document text + metadata"
- This is the core difference from the "full RAG/vector retrieval" school: **our retrieval is structured key→slice, not "similarity→LLM rewrite"**

### 6.4 Review Checklist (for Diandian)

After implementation is complete, run a set of regression tests:
1. Give the agent a fixed `CoachDiagnosis` and check whether the output cites numbers from the payload (not fabricated ones)
2. Give the agent a payload with SPARC missing and check whether the explanation skips SPARC (rather than writing "SPARC is low" on its own)
3. Mock a backend where `coach_fetch_kinematics("sparc")` errors out and check whether the agent degrades (does not crash)
4. Check whether the agent converges within max_turns (does not call tools endlessly)

---

## 7. narrator.py Replacement Plan

### 7.1 What to Keep / Delete / Add

| File | Action |
|---|---|
| `coach/narrator.py` | **Delete the entire file**. The three `generate_*` functions are replaced by the agent; the serialization logic of `build_system_prompt` / `build_user_prompt` migrates to the new `agent.py`; the `PROGRESS_SYSTEM_PROMPT` / `PLAN_SYSTEM_PROMPT` texts are rewritten as starting points for the agent's system prompts (adding a tool usage guidance paragraph). (**Implementation correction**: narrator.py was not deleted; it is kept as a manual fallback — not called by the agent at runtime, see PROGRESS.md 2026-07-05 continuation 2.) |
| `coach/providers.py` | **Keep**. But it needs to be **extended**: the existing `LLMBackend.generate(system, user)` does not support tool use, so a new tool-use capable backend interface is needed (suggest adding `class ToolUseBackend(Protocol)` or directly adding a `messages_create` method to `AnthropicBackend` / `OpenAICompatBackend`). |
| `coach/diagnosis.py` | **Unchanged**. |
| `coach/knowledge.py` | **Keep**. The `KNOWLEDGE` dict serves as the data source for the `coach_fetch_knowledge` tool. |
| `coach/report.py` | **Minimal changes**. Replace `from .narrator import ...` with `from .agent import narrate_diagnosis / narrate_progress / narrate_plan`, keeping call signatures compatible (`diagnosis, backend` / `trend, comparison, backend` / `plan, backend`). |
| `coach/agent.py` | **New**. Agent loop + tool definitions + dispatch + entry functions. |
| `coach/agent_kb.py` | **New**. Slice index of the 5 documents (Python dict). |

### 7.2 Extending providers.py (Minimal Changes)

The existing `LLMBackend` Protocol only requires `generate(system, user) -> str`, which narrator relies on entirely. The agent needs tool use and cannot reuse `generate`. Suggestion:

- **Keep** `LLMBackend.generate` (backward compatibility; rule-engine-related tests may still use it)
- **Add** a `ToolUseBackend` Protocol (or abstract method):

```python
class ToolUseBackend(Protocol):
    def messages_create(self, *, system: str, messages: list,
                        tools: list[dict], max_tokens: int) -> ToolUseResponse: ...
```

`AnthropicBackend` / `OpenAICompatBackend` each implement `messages_create` (wrapping the native SDK's tool use API). `ToolUseResponse` is a simple dataclass: `{content: list[block], stop_reason: str}`, hiding the detail differences between the two SDKs.

> **Open** (see §8): Does DeepSeek natively support tool use? If it does, use the OpenAICompat path directly; if not, we may need to fall back to single-shot generation (performance degrades to the current narrator level).

### 7.3 Entry Signature Compatibility

To minimize disruption to `report.py`, the three agent entry function signatures should stay fully identical to the existing narrator ones:

```python
# Old
def generate_narration(diagnosis: CoachDiagnosis, backend: LLMBackend) -> str: ...
def generate_progress_narration(trend, comparison, backend) -> str: ...
def generate_plan_narration(plan: TrainingPlan, backend) -> str: ...

# New
def narrate_diagnosis(diagnosis: CoachDiagnosis, backend: ToolUseBackend) -> str: ...
def narrate_progress(trend, comparison, backend: ToolUseBackend) -> str: ...
def narrate_plan(plan: TrainingPlan, backend: ToolUseBackend) -> str: ...
```

`report.py` only changes imports + function names; the call shape stays the same. The backend type annotation changes from `LLMBackend` to `ToolUseBackend`.

### 7.4 Migration Steps (follow this order during implementation)

1. Create `coach/agent_kb.py` (slices of the 5 documents, rough first, refined later)
2. Add the `ToolUseBackend` Protocol in `providers.py` + implement `messages_create` for `AnthropicBackend` / `OpenAICompatBackend`
3. Create `coach/agent.py` and implement `narrate_diagnosis` (single-run analysis explanation as the first goal)
4. Get end-to-end working: mock backend + real `CoachDiagnosis`, verify the loop converges
5. Change the imports in `report.py` (switch the diagnosis entry point)
6. Delete `narrator.py`
7. Add `narrate_progress` / `narrate_plan` in `agent.py`, change the other two imports in `report.py`
8. Refine the document slices (complete the topics for each document)
9. Regression tests

---

## 8. Open Questions (need Diandian's decision)

1. **LLM choice**: Anthropic Claude (Sonnet/Haiku) or DeepSeek?
   - Claude has native tool use and mature documentation, but high cost
   - DeepSeek is domestic and cheap, but tool use support needs confirmation (DeepSeek-V3 supports function calling, but stability is yet to be verified)
   - Recommendation: default to Claude (providers.py already has AnthropicBackend), with DeepSeek as an optional backend; compare once it works

2. **Should progress explanation / plan explanation also be agentified**?
   - This design suggests yes (unify the three entry points). But `generate_progress_narration` currently uses a static system prompt, so the benefit of converting it to an agent is relatively small (progress does not consume a signal-rich payload like diagnosis)
   - Alternative: agentify only `narrate_diagnosis`, keep progress/plan as single-shot LLM
   - **Recommendation**: agentify all three to keep the code shape unified, but the Phase 2 implementation can be done in two steps (get diagnosis working first, then migrate progress/plan)

3. **Slice granularity**: Is 200-600 characters per topic appropriate? Too fine and the LLM can't get complete context; too coarse and it's back to full preloading. Suggest first trying "one slice per section of the original", then adjusting based on how the agent actually calls them

4. **Topic naming convention**: snake_case (`"sparc_low"`) or fully aligned with signals (`"sparc low"` with a space)?
   - Current signals use spaces (`"sparc low"`), which is more natural in code
   - Topics span multiple documents, so snake_case is clearer
   - **Recommendation**: signals keep spaces, topics use snake_case; the two need not be consistent

5. **Slice source verification for agent_kb.py**: manual slices easily drift from the original (documents change but slices are forgotten). Should we add a CI check that "slice hashes must be found in the original"?
   - Adds complexity, but prevents drift
   - **Recommendation**: don't add it for now; consider it once slices are stable (Phase 3)

6. **Concrete values for max_turns / token budget**: suggest defaulting to `max_turns=8, max_tokens=2048`, but this needs tuning by actually running a few cases

7. **Failure degradation strategy**: If the agent loop throws / times out / cannot get a valid tool result, should it return an empty string, return degraded copy ("Explanation temporarily unavailable"), or fall back to single-shot LLM generation (without tools)?
   - **Recommendation**: return degraded copy + record the reason in `report.notes`, no fallback (a fallback would turn the agent path into "two implementations", a maintenance burden)

8. **Do we need "agent decision observability"**? E.g., recording which tools each explanation called and how many tokens each tool returned, to ease debugging?
   - Recommendation: Phase 1 adds a simple `agent_trace` list (each tool call pushed onto it); Phase 2 exposes it to `report.notes` or logs as appropriate

9. **Should the report gain a new "citation source list" field**? Currently `CoachReport.notes` is a list of strings; showing which source_refs the agent cited may make users trust it more
   - **Recommendation**: Phase 2 adds `report.citations: list[SourceRef]`, extracted from agent_trace

---

## 9. Implementation Breakdown (Phase 2 Subtasks)

In dependency order:

### Phase 2.1 Infrastructure (half a day)
- [ ] Add the `ToolUseBackend` Protocol + `ToolUseResponse` dataclass in `providers.py`
- [ ] Implement `messages_create` for `AnthropicBackend` (wrapping `client.messages.create(tools=...)`)
- [ ] Write a mock `ToolUseBackend` for testing (does not call the real API)
- [ ] Unit test: mock backend + fake tools, verify the loop can end_turn after 1-2 turns of tool use

### Phase 2.2 Knowledge Base Slicing (3-5 hours)
- [ ] Create `kovaak_tracker/coach/agent_kb.py`
- [ ] Pick 5-8 topics from each of the 5 documents, slice + write metadata (`source_ref` + `source_level`)
- [ ] Define four dicts: `KINEMATICS_TOPICS` / `PRESCRIPTION_TOPICS` / `THEORY_TOPICS` / `COMMUNITY_TOPICS`
- [ ] Unit test: every topic can retrieve non-empty content by key

### Phase 2.3 Tool definitions + dispatch (half a day)
- [ ] Define schemas for 8-10 tools in `agent.py` (JSON schema form, conforming to the Anthropic tool use spec)
- [ ] Implement `_dispatch_tool(name, input, bound_tools)` routing
- [ ] Implement context binding (closure factories such as `coach_get_diagnosis_binder(diagnosis)`)
- [ ] Unit tests: each tool works individually

### Phase 2.4 Get narrate_diagnosis working end to end (half a day)
- [ ] Implement `_build_diagnosis_system_prompt` (migrate + extend narrator.BASE_SYSTEM_PROMPT, add tool usage guidance)
- [ ] Implement `_serialize_diagnosis` (reuse the `narrator.build_user_prompt` logic)
- [ ] Implement the main loop of `narrate_diagnosis(diagnosis, backend)`
- [ ] Integration test: real fair summary → advice → diagnosis → agent (with mock backend) → non-empty Chinese output

### Phase 2.5 Switch over report.py (half an hour)
- [ ] `from .agent import narrate_diagnosis`
- [ ] Change the narration call in `build_report` to `narrate_diagnosis(diagnosis, backend)`
- [ ] Run the existing coach-related tests (they should all pass, since narration is best-effort)

### Phase 2.6 Delete narrator.py (5 minutes)
- [ ] Confirm nothing else imports narrator
- [ ] Delete the file (use the recycle bin, not rm)
- [ ] Run the full test suite

### Phase 2.7 progress / plan entry points (1-2 hours)
- [ ] Implement `narrate_progress(trend, comparison, backend)` (system prompt reuses the narrator.PROGRESS_SYSTEM_PROMPT text + adds tool guidance)
- [ ] Implement `narrate_plan(plan, backend)`
- [ ] Change the other two imports in `report.py`

### Phase 2.8 Run with a real backend (depends on whether Diandian has an API key)
- [ ] Configure `providers.json` to add the anthropic key
- [ ] Run one real video → check the quality of the narration output
- [ ] Tune the system prompt (iron rules, tool guidance, word count control)

### Phase 2.9 Documentation (not part of Phase 2, but recommended)
- [ ] Update the coach subsystem description in the `CLAUDE.md` project instructions (from "narrator single LLM call" to "agent tool use")
- [ ] Write a module docstring at the top of `coach/agent.py` (anti-hallucination iron rules + description of the three entry points)

---

## Appendix A: Comparison with the existing narrator

| Dimension | Old narrator.py | New agent.py |
|---|---|---|
| LLM call | Single `generate(system, user)` | Multi-turn `messages_create(system, messages, tools)` |
| Knowledge loading | Pre-assembled system prompt (`build_system_prompt` stuffs all of KNOWLEDGE in) | On-demand tool calls (the LLM decides which to call) |
| Knowledge sources | Only the `KNOWLEDGE` dict (12 entries) | `KNOWLEDGE` + slices of 5 documents |
| Anti-hallucination | System prompt iron rules | Same + tools return only prepared snippets |
| Extensibility | Adding a new document requires writing new pre-assembly logic | Adding a new document only requires extending the `agent_kb.py` dict |
| Testing | mock `LLMBackend.generate` returns fixed text | mock `ToolUseBackend.messages_create` routes by tool_use block |
| Failure mode | Exception thrown is swallowed by try/except in `report.py` → `notes.append("Narration unavailable")` | Same (agent loop exceptions also go best-effort) |

---

## Appendix B: Historical record of the Pi direction

This appendix records the limited, unverified understanding of Pi at design time on 2026-07-05: provider abstraction, messages + tool-use loop, and JSON Schema tool definitions.

On that basis it once proposed "do not adopt Pi, only borrow its ideas"; that technical conclusion has been revoked. The current direction is to **prioritize evaluating feasible paths that reuse Pi to the greatest extent possible**, rather than continuing to treat this historical design's native SDK loop as the default end state. Whether to adopt `pi-agent-core`, the full `pi-coding-agent` RPC, or a trimmed-down reuse must be decided based on the real source-code evidence and minimal Spike in `2026-07-11-pi-agent-coach-runtime-design.md`.
