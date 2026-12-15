# AI Aim Coach Design: Single-Pass Coaching Output Experience

> Date: 2026-06-28 · Status: design draft, pending user review · Author: brainstorming session
> Upgrade the flicking module from "kinematics analyzer + rule-based diagnoser" to a "single-pass coaching output experience": holistic profile diagnosis → visualization → LLM explanation.

---

## 1. Goals and Scope

### What we do
One flicking analysis → one complete `CoachReport`: profile (which style you are) + priority-ordered issues (each with a three-layer root-cause chain + prescription) + visualization charts + LLM Coach explanation.

### What we don't do (explicitly deferred)
- **Progress loop** (history/trends/retests/plan adjustments) → later spec
- **Multi-turn conversation** (form B) → later, and we first need to go to the aiming community to fill in theory
- **Web frontend** → later (this time visualization uses Plotly, a **frontend-agnostic** design, to be embedded in web in the future)
- **Target-detection metrics** (overshoot / reaction / target_selection) → later phase 2
- **streaming / tool use / agent framework** → not needed (one-way explanation is a single generation task)

### Input
Both paths produce an **identically shaped fair summary**, consumed uniformly downstream:
- **reference mode** (no CSV, `analyze_flicking_reference`) — already working end to end
- **CSV mode** (`analyze_flicking_video`) — requires prerequisite **PROGRESS [A]**: make it also output a fair summary (reusing `segment_by_valleys` + `compute_fair_metrics`)

---

## 2. Product Behavior (what the user sees) ★ review focus

After the user runs one analysis, they get a `CoachReport` containing:

1. **Profile card**: "You are **fast-acceleration / long-deceleration / deceleration-jitter type** (match 0.82), secondary trait: underpowered" — know at a glance what type you are
2. **Metric radar chart**: you vs reference, strengths and weaknesses across dimensions at a glance (no piles of numbers)
3. **Deceleration-phase velocity curve**: velocity curve of a typical flick vs ideal min-jerk, to see intuitively whether the deceleration phase is long / jittery
4. **Comparison table**: per-metric better / worse (when a reference exists)
5. **Prioritized issue list**: sorted by priority, each entry = issue + three-layer root-cause chain + prescription
6. **Coach explanation**: the LLM strings the above together into Coach-style commentary (profile → top issue + root cause → how to practice)

**Explanation style**: Coach tone, specific, actionable; based on diagnosis data, no fabricated metrics; in Chinese.

---

## 3. Architecture and Data Flow

Option 2 (layered and independent): create a new `kovaak_tracker/coach/` subpackage that **consumes** advice (advice is left untouched).

```
[reference no CSV] ─┐                     [CSV + PROGRESS A unified] ─┐
                    ├─→ fair summary ──────┘
                                        ▼
                          advice.advise() ──→ list[Finding]   ← untouched, already solid
                                        ▼
                          coach/diagnosis.py
                          · profile archetype matching (C: archetype + rules for deviations)
                          · root-cause chain filling (symptom→physical→training)
                          · priority ordering
                                        ▼
                          ━━━━━━━ CoachDiagnosis ━━━━━━━   ← structured contract
                          │                              │
                ┌─────────┴─────────┐         ┌──────────┴──────────┐
                ▼                   ▼         ▼                     ▼
        visualization.py      report.py    narrator.py        (future: loop)
        Plotly charts         assemble report    LLM explanation
        (frontend-agnostic)            CoachReport (Claude/local,
                                          Pi skeleton)
```

### Module Responsibilities
| Module | Responsibility | Dependencies |
|---|---|---|
| `coach/diagnosis.py` | findings → CoachDiagnosis (profile + root causes + priority) | advice |
| `coach/visualization.py` | CoachDiagnosis + summary → Plotly charts | plotly |
| `coach/narrator.py` | CoachDiagnosis → LLM explanation text | anthropic/openai SDK |
| `coach/report.py` | Assemble CoachReport + end-to-end entry point | the three above |
| `coach/providers.py` | LLM backend abstraction + config/credentials (borrowing the Pi skeleton) | - |

---

## 4. Data Model (CoachDiagnosis Contract)

```python
@dataclass(frozen=True)
class RootCause:
    level: str   # "symptom"(manifestation) | "physical"(physical cause) | "training"(training cause)
    text: str

@dataclass(frozen=True)
class ProfileMatch:
    archetype_id: str          # "long_decel_jitter"
    label: str                 # "fast-acceleration / long-deceleration / deceleration-jitter type"
    confidence: float          # match score 0-1
    secondary_tags: list[str]  # secondary hits (rules for deviations)

@dataclass(frozen=True)
class DiagnosisIssue:
    signal: str                       # from finding, e.g. "sparc low"
    severity: str                     # info/watch/fix
    root_causes: list[RootCause]      # three-layer chain
    prescriptions: list[Prescription]# from advice
    priority: int                     # 1 = highest priority
    priority_reason: str              # why it ranks here

@dataclass(frozen=True)
class CoachDiagnosis:
    profile: ProfileMatch
    issues: list[DiagnosisIssue]       # sorted by priority
    summary: dict                      # raw fair summary (used by visualization)
    comparison: list[dict] | None      # compare_table output (when a reference exists)
    meta: dict                         # cm_per_360 / fps / reference source / timestamp

@dataclass(frozen=True)
class CoachReport:
    diagnosis: CoachDiagnosis
    figures: dict[str, object]         # {chart name: plotly Figure}, frontend-agnostic
    narration: str | None              # LLM explanation (None on failure)
    notes: list[str]                   # degradation/warning notices
```

**Design rationale**: the three-layer root-cause chain is the classic Coach diagnostic model (manifestation→physical→training); `ProfileMatch.secondary_tags` corresponds to profile option C (primary archetype + rules for deviations); `meta` lets the narrator give context like "sens 48cm is on the fast side"; the consumer layer depends only on the single `CoachDiagnosis` object, keeping the interface clean.

---

## 5. Diagnosis Generation (diagnosis.py)

### 5.1 Profile Archetype Set (proposal, adjustable)

Each archetype = a set of signal conditions (signals come from advice findings):

| archetype_id | label | Trigger signals | Physical meaning |
|---|---|---|---|
| `long_decel` | Fast-acceleration / long-deceleration type | `decel_frac high` (+ `peak_position low`) | Dragging through the deceleration phase, braking is not decisive |
| `decel_jitter` | Deceleration-jitter type | `sparc low` or `reverse_ratio high` | Tension release is not smooth |
| `two_stage` | Two-stage type | `submovement_overlap` low + `corrective_count≥1` | corrective separated from primary |
| `underpowered` | Underpowered type | `peak_speed below ref` or `throughput below ref` | Wrist-dominant, weak arm force |
| `inefficient_path` | Inefficient-path type | `path_efficiency low` | flick path is roundabout |
| `fluid_precise` | Fluid-precision type | All metrics healthy (**positive profile/target**) | Reference form |

> The archetype set is content; for theory anchoring see `aim-kinematics-research.md`. Entries can be added/removed/renamed during review.

### 5.2 Matching Mechanism
- Each archetype is defined as a set of signal conditions (with weights)
- For the summary, compute each archetype's **hit score** = conditions hit / total conditions (weighted)
- **Primary archetype** = highest hit score and > 0.5; otherwise mark `unclassified` (secondary tags still listed)
- **secondary_tags** = other hits (below the primary-archetype threshold but with signals)
- Confidence = primary archetype hit score

### 5.3 Root-Cause Chain Filling (signal → three-layer mapping table)

| signal | symptom (manifestation) | physical | training |
|---|---|---|---|
| `decel_frac high` | Deceleration phase takes 75%, dragging | Brake release not decisive | Weak awareness of decelerating in one go |
| `sparc low` | Deceleration-phase jitter | Tension release not smooth (many high-frequency components) | Control stability in the deceleration phase |
| `reverse_ratio high` | Repeated corrections in deceleration phase | Unstable braking direction | Single brake + fluid correction |
| `two_stage` | flick→stop→micro | corrective separated from primary | Switch to fluid style (overlapping) |
| `peak/throughput low` | Flicks on the slow side | Underpowered (wrist-dominant) | arm force + speed scenarios |
| `linearity high` | Uneven braking | Unsteady deceleration rhythm | Constant-rate braking practice |
| `path_efficiency low` | Roundabout path | flick geometry not straight | linetrace straight-line practice |

The mapping table is **data** (dict), not hard-coded if-else — easy to review/adjust. Each finding looks up its signal in the table to fill the three layers.

### 5.4 Priority
```
priority_score = severity_weight × 0.6 + deviation × 0.4
  severity_weight: fix=3, watch=2, info=1
  deviation: normalized degree to which the signal deviates from its threshold (0-1)
Sort issues by priority_score descending; priority starts at 1.
priority_reason = "[fix] severity + X% deviation from threshold"
```

---

## 6. Visualization Layer (visualization.py)

5 chart types, all generated as **plotly Figure objects** (not bound to Streamlit, can `to_html` / embed in web, frontend-agnostic):

1. **Profile card**: primary archetype label + match score + secondary tags (HTML component or annotation)
2. **Metric radar chart**: you vs reference, dimensions = decel_frac / linearity / sparc / reverse / path_eff / peak_speed (normalized to 0-1, linearity/reverse/sparc inverted)
3. **Deceleration-phase velocity curve**: velocity curve of a typical flick (the one with median peak_speed) + ideal min-jerk overlay, with peak position annotated
4. **Comparison bar chart**: self vs ref from compare_table, better/worse color scheme
5. **Prioritized issue list**: issues rendered in order (signal + indented root-cause chain + prescription), text/table component

**Normalization rule** (radar chart): each dimension is mapped to 0-1 by its healthy range (healthy = toward the outside, deviation = toward the center), making the shape difference between you and the reference intuitive.

---

## 7. Narrator LLM Layer (narrator.py)

Borrow Pi's provider skeleton (simplified Python implementation), **without introducing an agent framework**.

### 7.1 Backend Abstraction (split by API protocol, borrowing from Pi)
```python
class LLMBackend(Protocol):
    def generate(self, system: str, user: str) -> str: ...
```
- `AnthropicBackend`: anthropic-messages protocol (anthropic SDK, Claude)
- `OpenAICompatBackend`: openai-completions protocol (local Ollama + future OpenAI-compatible providers)

**Split by protocol, not by vendor** ← Pi's core insight. One protocol adapter covers a whole class of providers.

### 7.2 Configuration and Credentials (borrowing Pi's auth.json)
- `coach/providers.toml` (or json): baseUrl / api_key_env / model / cost for each provider
- Credential resolution priority: env var > config file > CLI (aligned with Pi)
- Default provider is configurable (e.g. `coach.provider = "anthropic"`)

### 7.3 Prompt Structure
- **system**: Coach persona + kinematics knowledge constraints + "Explain based only on the following diagnosis data; do not fabricate metrics/values"
- **user**: structured JSON of `CoachDiagnosis` (profile + issues + root causes + comparison + meta)
- **Output**: one passage of Chinese Coach explanation (profile → top issue + root cause → how to practice, ~150-300 characters)

### 7.4 Anti-Hallucination
Diagnosis lives in the rule engine (deterministic); `CoachDiagnosis` is injected into the prompt as factual constraints. The LLM only handles verbal expression, not diagnostic reasoning — this keeps output stable and reproducible.

---

## 8. Prerequisite: PROGRESS [A] Unified CSV Summary

`analyze_flicking_video` currently goes through the old `run_flicking_analysis` (old segmentation + old deceleration metrics). Change it to:
```
compute_pan_trajectory → segment_by_valleys → compute_fair_metrics → _summarize
```
(reusing the reference-mode logic) output a fair summary with the same shape as reference, feeding into the coaching pipeline.

This is a minimal change and a to-do already recorded in PROGRESS — included in this spec along the way, so the user's own recordings with CSV can enter coaching.

---

## 9. Edge Cases and Degradation

| Case | Behavior |
|---|---|
| flick count < 5 | diagnosis degrades: profile confidence annotated "small sample", narrator explains |
| LLM call fails (network/key/timeout) | report still produces structured output + visualization, narration=None, notes marked "explanation unavailable" |
| No reference (comparison=None) | Skip comparison charts/explanation; profile matching unaffected |
| A metric is NaN (e.g. throughput without target width) | Radar chart skips that dimension; narrator doesn't mention it |
| Profile matches no archetype (confidence<0.5) | Mark `unclassified`, list secondary_tags, narrator explains truthfully |

Degradation principle: **always produce usable structured output + visualization**; the explanation is icing on the cake (failure doesn't block).

---

## 10. Testing Strategy

| Layer | Tests |
|---|---|
| `diagnosis.py` | Synthetic findings → verify profile matching / root-cause chain filling / priority ordering (deterministic, rule engine) |
| `visualization.py` | Synthetic CoachDiagnosis → all 5 chart types generate without errors + key elements present |
| `narrator.py` | mock LLMBackend → verify prompt construction (including CoachDiagnosis JSON) + degradation path; real backend smoke test (optional, requires key) |
| `report.py` end-to-end | Synthetic summary → CoachReport, including degradation scenarios (no reference / LLM failure) |
| PROGRESS [A] | After the rework, `analyze_flicking_video` outputs a fair summary with the same shape as reference |

---

## 11. Follow-ups (not in this spec)

- **Progress loop**: persist summaries to a database + historical trends + retest comparison + plan adjustment (separate spec)
- **Multi-turn conversation (B)**: requires first going to the aiming community to fill in theory (explicitly stated by the user), use Claude's native tool-use, possibly integrate Pi code (TS)
- **Web frontend**: the Plotly chart layer is already frontend-agnostic; embed it when migrating to web
- **Target-detection metrics**: overshoot / reaction / target_selection (phase 2)
- **Profile archetype set calibration**: validate/adjust archetypes and thresholds with real data (as was done for linearity)

---

## Appendix: Review of Key Design Decisions (brainstorming clarification conclusions)

| Dimension | Decision |
|---|---|
| Input | reference + unified CSV (including PROGRESS A) |
| Profile | C: typical-pattern matching + rules to correct deviations |
| Output | structured first-class + plain language (generated from the structured data) |
| Visualization | Plotly, frontend-agnostic, web later |
| Explanation | one-way LLM (A); dialogue B later |
| LLM backend | two backends: Claude + local (C) |
| agent framework | none, plain API + prompt |
| LLM reuse | Python borrows the pi skeleton (protocol classification + config + credentials), without bringing in streaming/tool |
| Scope | single coaching output as one integrated piece; closed loop left for later |
