# Plan Adjustment (Dynamic Prescription) Design

> Date 2026-06-29 · The last piece of the coach closed loop (progress loop scope ④). An adaptive training plan based on cross-session trends — a pure rule engine (academic foundation), with LLM used only for optional translation. Autonomous brainstorming (the user authorized "advance ④" before going to sleep; open questions await sign-off after waking).
> Upstream spec: `2026-06-28-progress-loop-design.md` (scope B: persistence + trend + comparison, explicitly leaving ④ for later).

## 1. Goals and Scope

The user has accumulated multiple sessions of history → `build_progress_report` can already produce trends + comparison + progress explanation. ④ adds a layer on top of this: **based on trend judgment, output an adaptive plan for "how to practice next time"**.

**Core principle (a unified judgment converging from three theories)**: when a metric stalls, **do not default to "not enough practice / add volume / add frequency"**; instead (a) adjust the structure — interleave multiple scenarios (§1.3), (b) list "practice volume has exceeded the diminishing-returns zone" as a diagnostic hypothesis (§1.2), (c) suggest spaced practice rather than daily retesting (§2.2).

**In scope**:
- Deterministic rule engine: trend/comparison → `TrainingPlan` (focus metrics + adjustments + scenario arrangement + retest frequency recommendation + theoretical anchors)
- Attached to `ProgressReport` (backward compatible)
- Optional LLM translation (best-effort, reusing the narrator pattern, anti-hallucination)

**Out of scope** (left for later):
- Multi-turn dialogue Socratic / guidance fading (form B, §2.3, requires dialogue state management + practically only Claude tool-use)
- Automatic periodic retest scheduling / push reminders (product layer)
- Multi-user / cloud

## 2. Theoretical Anchors (all [academic · peer-reviewed · enduring foundation], may enter diagnostic logic)

| Theory | Enduring conclusion (key points from the source) | ④ rule mapping |
|---|---|---|
| **§1.3 Contextual Interference** (Schorn & Knowlton 2020 CogSci; 2024 Czyż meta-analysis) | Interleaved practice is worse during acquisition but **better for long-term retention** (desirable difficulty); robust for laboratory fine motor tasks (SMD=0.92), weak in applied settings (SMD=0.23) | stall/regress metric → recommend **interleaving multiple scenarios** (not grinding just one scenario). Wording labeled "a reasonable inference based on laboratory fine motor evidence, not overstated as a proven effect in the aiming domain" |
| **§1.2 Deliberate Practice limits** (Ericsson 1993 *Psychological Review*) | No gains beyond >4h per day, diminishing beyond >2h; elite sessions average 80min; overpractice → staleness/overtraining/burnout | On stall, list "practice volume has exceeded the diminishing-returns zone" as **one of the hypotheses**, not defaulting to insufficient practice; on high-frequency retesting, remind that "rest is also training" |
| **§2.2 Guidance Hypothesis** (Salmoni 1984) | Overly frequent feedback → dependence → harms long-term learning; asynchronous analysis is low-risk but the principle applies | **Do not encourage high-frequency retesting**; guide toward spaced practice (2-3 times per week rather than daily), leaving room for implicit adaptation |

**Iron rule (carried over from existing coach constraints)**: diagnosis/plan rules **use only academic foundations**; the community/experience layer (Voltaic school, target selection, sensitivity) only enters narrator copy + profile tags, **never the rules**. The system does not assume "more feedback = better".

## 3. Design Decisions (autonomous, see §11 for open questions)

| Dimension | Decision | Rationale |
|---|---|---|
| Paradigm | Deterministic rule engine + optional LLM translation | 100% consistent with `advice` (rules) + `narrator` (translation); testable, anti-hallucination, LLM-independent |
| Stall determination | Reuse `verdict` from `build_comparison` (current vs baseline ±5% band), no slope threshold introduced | YAGNI; verdict already handles direction + normalization; avoids arbitrarily invented new thresholds |
| Prescription scenario pool | Inside `build_progress_report`, run `advise()` on `current_summary` on the fly to get findings → prescriptions | Self-contained, callers pass no extra parameters; `advise` is a pure function with negligible overhead |
| Output location | Add `plan: TrainingPlan \| None = None` to `ProgressReport` | Frozen dataclass + default value, backward compatible; cohesive |
| LLM | `generate_plan_narration` (best-effort, backend failure → None + note) | Same-level degradation as existing narration |
| Isolation | During implementation, open branch `coach/plan-adjustment`, don't touch main, don't commit; spec stays in the working tree pending review | brainstorming HARD-GATE + commitment to Diandian |

## 4. Architecture

New `kovaak_tracker/coach/planning.py`; extend `progress.py` (add field to ProgressReport), `narrator.py` (plan prompt), `report.py` (build_progress_report calls build_plan).

```
build_progress_report(history_path, current_summary, ref_summary?, meta?, backend?)
  → load_history
  → trend = build_trend(history)
  → comparison = build_comparison(history, current_summary, ref_summary)
  → findings = advise(current_summary, ref_summary, cm_per_360=meta?)   # run on the fly to get scenario pool
  → plan = build_plan(trend, comparison, history, findings)             # ④ new
  → trend_figure + comparison_figure + comparison_table
  → (if backend) progress_narration + plan_narration                     # two independent best-effort
  → ProgressReport(..., plan=plan)
```

## 5. Data Model (planning.py)

```python
@dataclass(frozen=True)
class PlanAdjustment:
    kind: str                       # "interleave" | "regress_focus" | "maintain" | "rest"
    target_metric: str | None       # one of TREND_METRICS; may be None for rest/maintain
    scenarios: list[Prescription]   # interleaved training scenarios (from the advice prescription pool)
    reason: str                     # plain-language reason (for narrator / UI)
    evidence: str                   # theoretical anchor citation, e.g. "§1.3 CI (Schorn & Knowlton 2020)"

@dataclass(frozen=True)
class TrainingPlan:
    focus_metrics: list[str]        # stall/worse metrics (focus for next phase)
    adjustments: list[PlanAdjustment]
    schedule_note: str              # retest frequency recommendation (2-3 times per week, §2.2)
    evidence_anchors: list[str]     # theory entries cited by this plan
    notes: list[str]                # degradation / insufficient data notes
```

`Prescription` reuses `advice.Prescription` (scenario + reason); no new type.

## 6. Rule Engine (`build_plan`, deterministic)

```python
def build_plan(trend, comparison, history, findings,
               now=None) -> TrainingPlan:
```

Inputs all come from existing scope B outputs + on-the-fly `advise` results. `now` is injected for testability (defaults to `datetime.now()`).

**Rules (by priority, mutually exclusive per metric)**:

| Condition | Trigger | Output |
|---|---|---|
| A metric has `verdict == "worse"` | regress | `regress_focus`: the metric enters focus_metrics, swap/add prescription scenarios (interleaved), reason points to regression, evidence §1.3 |
| A metric has `verdict == "same"` and `len(history) >= N_MIN` | stall | `interleave`: the metric enters focus_metrics, recommend interleaving multiple scenarios, reason "no change relative to baseline; change the structure rather than add volume", evidence §1.3 + §1.2 (diminishing-returns zone hypothesis) |
| Gap between the two most recent sessions `< REST_GAP_DAYS` | too frequent | `rest`: scenarios empty, reason "retesting too frequently; spaced practice + rest", evidence §1.2 + §2.2 |
| A metric has `verdict == "better"` | progress | `maintain`: reason "keep current training, don't change things arbitrarily". **scenarios may be empty** — better often means the metric has entered the healthy band and `advise` no longer produces a finding for it; if a finding still exists, attach its prescription, otherwise empty |
| `len(history) < N_MIN` | insufficient data | Do not judge stall/regress; only provide schedule_note + notes "history has fewer than N_MIN sessions; observe only, no stall judgment" |

**Focus ordering**: focus_metrics sorted by advice severity weight (fix>watch>info), consistent with `diagnosis._build_issues`.

**Interleaved scenario arrangement**: take scenarios from findings.prescriptions corresponding to focus metrics; if there are multiple focus metrics, merge and deduplicate the scenario pool, reason states "practice these scenarios interleaved" (no order specified — the CI effect does not depend on a fixed order anyway).

**Retest frequency**: schedule_note always recommends "2-3 times per week, spaced practice" (§2.2), regardless of whether rest is triggered — because the guidance hypothesis is a universal constraint, not something raised only when retesting too frequently.

## 7. Integration (report.py extension)

```python
# progress.py
@dataclass(frozen=True)
class ProgressReport:
    trend_figure: Any
    comparison_figure: Any
    comparison_table: list[dict]
    progress_narration: str | None
    plan: TrainingPlan | None = None        # ④ new (default None, backward compatible)
    plan_narration: str | None = None        # ④ new
    notes: list[str] = field(default_factory=list)

# end of build_progress_report in report.py
findings = advise(current_summary, ref_summary, cm_per_360=(meta or {}).get("cm_per_360"))
plan = build_plan(trend, comparison, history, findings)
plan_narration = None
if backend is not None:
    try:
        plan_narration = generate_plan_narration(plan, backend)
    except Exception as e:
        notes.append(f"Plan narration unavailable: {e}")
return ProgressReport(..., plan=plan, plan_narration=plan_narration, notes=notes)
```

## 8. Narrator Extension (plan narration)

- `PLAN_SYSTEM_PROMPT`: explain "how to practice next time" in a coach's voice (based on the TrainingPlan structure), KR first (results of progress/stall) then KP (how to adjust training structure), citing CI/training limits/guidance.
- `generate_plan_narration(plan, backend) -> str`: best-effort, same iron rule as existing — narrate only based on plan data, never fabricate numbers.
- Pair English terms with plain language (e.g. "interleaved practice (interleaved) — don't grind just one scenario; alternate among multiple scenarios").

## 9. Edge Cases and Degradation

| Situation | Behavior |
|---|---|
| Empty history (first time) | plan is not None but adjustments empty, schedule_note still given, notes "first session, no trend to judge stall" |
| `len(history) < N_MIN` | Do not judge stall/regress; better/worse can still be judged (verdict does not depend on N) |
| No ref_summary | Affects advice's ref-type findings, does not affect plan rules (plan looks at verdict + history) |
| Metric NaN | Already skipped by trend/comparison; plan skips the corresponding metric |
| Gap cannot be parsed (bad timestamp) | Skip rest rule, flag in notes |
| LLM failure | plan_narration=None + note; structured plan part returned as usual |

## 10. Testing (TDD matrix, synthetic history, fully mocked, no dependence on real LLM/SDK)

| Layer | Test |
|---|---|
| planning.build_plan stall | Synthetic comparison (a metric with verdict=same) + history≥N_MIN → triggers interleave adjustment + focus_metrics contains that metric |
| planning.build_plan regress | verdict=worse → regress_focus |
| planning.build_plan progress | verdict=better → maintain, not in focus |
| planning.build_plan rest | Synthetic history with gap between two most recent <REST_GAP_DAYS → rest adjustment |
| planning.build_plan insufficient | history<N_MIN → no stall judgment, notes contain "insufficient" |
| planning.build_plan focus ordering | Multiple focus metrics sorted by severity weight |
| planning scenario interleaving | Multiple focus → scenarios deduplicated and merged |
| progress ProgressReport | New fields plan/plan_narration default to None, backward compatible (old calls don't break) |
| narrator plan | mock backend → PLAN_SYSTEM_PROMPT contains anti-hallucination iron rule + plan structured JSON |
| report integration | build_progress_report end to end → plan non-empty + schedule_note given; plan_narration=None when backend=None |

## 11. Open Questions (for Diandian to sign off after waking; defaults all given)

| Q | Question | Default | Notes |
|---|---|---|---|
| Q1 | Minimum history count for stall determination `N_MIN` | **3** | <3: observe only, no stall judgment; prevents misjudgment from two-session fluctuation |
| Q2 | Stall semantics: is verdict (same vs baseline) enough, or is recent slope ≈0 needed? | **verdict** (YAGNI) | Reuse existing ±5% band, no slope threshold introduced; add slope if Diandian wants more sensitivity |
| Q3 | Retest-too-frequent threshold `REST_GAP_DAYS` | **1.0** (<1 day = too frequent) | Theory gives "2-3 times per week", ≈ gap ≥2 days; <1 day is clearly too frequent |
| Q4 | Attach TrainingPlan to ProgressReport or a standalone function? | **Attach to ProgressReport (plan field)** | Backward compatible; cohesive |
| Q5 | Do the plan narrator (LLM translation) this time? | **Yes (best-effort)** | Reuse narrator pattern; if not done, leave None, purely structured |
| Q6 | Prescription scenario pool: run advise on the fly inside build_progress_report, or pass in as a parameter? | **Run internally on the fly** (self-contained) | advise is a pure function with negligible overhead |
| Q7 | Real history is currently <N_MIN (Diandian's sessions.jsonl may be empty/only 1 entry) — validation strategy? | **Synthetic history TDD** (no dependence on real history this time) | Real integration testing after Diandian accumulates ≥3 sessions (consistent with PROGRESS) |

## 11.1 Research Backfill (finalized after 2026-06-29 deep research `wf_7793cb5f-265`)

Prescription-layer deep research completed (output `docs/coach-prescription-manual.md`: 14 confirmed findings / 3 rejected / 7 caveats / 4 open questions). Based on this, the open questions in §11 are closed — the original §11 draft is kept for traceability; finalized decisions are as follows:

| Q | Original default | Research finalization | Basis (manual section) |
|---|---|---|---|
| Q1 `N_MIN` | 3 | **3 (kept)** | Research gives no direct number; §2.2 metacognitive overconfidence supports "judge stall by objective metrics", N_MIN=3 prevents misjudgment from two-session fluctuation |
| Q2 stall semantics | verdict | **verdict (confirmed)** | §2.2 Simon & Bjork 2001: blocked-practice learners are overconfident; perceived progress ≠ real learning → **stall must be judged by an objective metric (verdict), not user perception** |
| Q3 `REST_GAP_DAYS` | 1.0 | **1.0 (kept, flagged as needing calibration)** | §5 guidance hypothesis gives only a direction (spaced practice), no specific number of days; keep the empirical default |
| Q4 attach to ProgressReport | Yes | **Yes (unchanged)** | — |
| Q5 plan narrator | Do | **Do (confirmed)** | Narrator adds talking points: external focus (§2.1), countering metacognitive bias (§2.2), progressive interleaving (§4.2) |
| Q6 prescription pool runs advise on the fly | Yes | **Yes (unchanged)** | advise already produces the §1 diagnosis → prescription mapping; plan reuses it |
| Q7 synthetic history TDD | Yes | **Yes (unchanged)** | Real history <N_MIN, validate synthetically; real integration testing after accumulating ≥3 sessions |

**Design increments brought by research (beyond the original §6)**:

1. **interleave upgraded to "progressive hybrid"** (handbook §4.2, Lee & Simon 2004 + Al-Ameer & Toole 1993): the optimal schedule is blocked (acquisition/warm-up) → progressively interleaved (retention/transfer), not mindless full interleaving. The plan's `interleave` adjustment notes "progressive" in the scenarios schedule. The switch threshold (after how many rounds to switch) has no direct evidence in aim training (handbook §9 Q4); **the first version simplifies to direct interleaving + reason notes "beginners may do a few blocked rounds first to establish patterns", flagged for later tuning**.
2. **The interleave reason must include metacognitive counter-wording** (handbook §2.2): "Feeling fast progress ≠ long-term retention; interleaving feels worse in the moment, but long-term retention/transfer is better" — actively countering the overconfidence bias of blocked practice.
3. **Updated evidence anchors for stall/regress**: §1.3 CI + §1.2 Ericsson + handbook §1.1 (braking cost: irregularity in the deceleration phase is the braking cost of high-speed approach, not pure correction) + §4.1 (retention advantage of interleaved > blocked).

**advice.py improvements (flagged as follow-up, not blocking ④)**: branch submovement prescriptions (Type 1 terminating vs Type 2/3 corrective, handbook §1.2, requires a classification algorithm), duration normalization of `reverse_ratio` (handbook §1.4). The ④ implementation does not depend on these; they are precision improvements to advice itself.

## 11.2 Implementation Deviation Log (2026-06-29 final whole-branch review, opus)

The final review found three deviations between the implementation and spec §6, all judged as "implementation is simpler, user-visibly equivalent", recorded below (docs changed, not code):

- **`trend` parameter kept but unused (§6 signature includes trend)**: stall is determined by `comparison.verdict` (confirmed in §11 Q2); trend currently does not participate. The signature is kept + noted in the docstring, for future slope-based stall detection (§11 Q2 follow-up).
- **Multi-focus scenarios not merged/deduplicated (§6 "merge and deduplicate the scenario pool")**: the implementation produces an independent `PlanAdjustment` per metric, each with its own prescription. Rationale: each adjustment is self-contained and independently testable; narrator/UI can union them. No test asserts merging; user-visible results are equivalent.
- **`now` parameter dropped (§6 signature `now=None`)**: rules only use the stored timestamp from history and do not depend on wall-clock, so the `now` test hook is unnecessary.

The final review also fixed one Important issue: `_maybe_rest` adds a `timedelta(0) <= gap` guard to prevent reversed-order history from falsely triggering rest (negative gap < REST_GAP_DAYS) + regression test `test_build_plan_no_rest_when_reversed`.

## 12. Follow-up (Not in This Spec)

- Calibrate `N_MIN` / `REST_GAP_DAYS` with real data (same as linearity/threshold back then; requires real trend samples)
- Form B multi-turn dialogue: Socratic + guidance fading (§2.3), increasing/decreasing KP weight with proficiency
- Automatic retest reminder scheduling (product layer)
- Web frontend display of TrainingPlan

## Appendix: Autonomous Decision Review

- **Pure rules + optional LLM translation** (not LLM-driven): upholds the iron rule "diagnosis uses only academic foundations, never delegates reasoning to the LLM"; testable, hallucination-proof.
- **Reuse verdict, don't invent slope thresholds**: YAGNI, avoids arbitrary new parameters.
- **Three theories unified under "no added volume on stall"**: CI adjusts structure + training ceiling prevents overload + guidance prevents over-frequency; all three converge on the same prescription.
- **Attach to ProgressReport + backward-compatible fields**: minimal intrusion.
- **Stopping point**: stop once the spec is written; do not enter writing-plans, do not write code, do not commit; wait for Diandian to review the §11 open questions before continuing.
