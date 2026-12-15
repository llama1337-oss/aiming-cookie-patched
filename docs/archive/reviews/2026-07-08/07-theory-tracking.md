# Tracking theory debt + claim consistency review

> Date: 2026-07-08 · reviewer: theory-tracking reviewer (read-only)
> scope: tracking theory debt (PTC / speed_mismatch / accel_mismatch implementation vs. claims) + cross-document consistency
> Core files: `kovaak_tracker/analysis.py` / `kovaak_tracker/tracking.py` / `kovaak_tracker/advice_tracking.py` / `kovaak_tracker/coach/knowledge.py` / `kovaak_tracker/coach/agent_kb.py` + claim documents (CLAUDE.md / PRD / README / product-strategy / tracking-coach spec / prescription-manual / theory-foundation)

---

## Overall assessment (conclusion first)

**Tracking theory honesty: upper-middle, but there is one key cross-document contradiction that needs to be resolved.**

- The mainline docs (CLAUDE.md / PRD / README / product-strategy) are **consistent and honest** in their statements that PTC is misleadingly named and that J/E+TBR have been abandoned; nothing is whitewashed.
- The cleanup of J/E Ratio / TBR is a **success story** — no leftover implementation in code, no leftover claims in docs (every mention is in a "abandoned / misjudged in the previous draft" context).
- **However**: CLAUDE.md and tracking-coach spec §1.1-1.3 **directly contradict** each other on whether speed_mismatch / accel_mismatch "only describe target motion" — the spec explicitly marks CLAUDE.md's judgment as "wrong". After reviewing the implementation, **CLAUDE.md is right and spec §1.1-1.3 is wrong** (based on a mathematical misunderstanding of differentiating a constant column).
- The Finding copy at advice_tracking.py L155 honestly acknowledges "v_rel contains crosshair noise; the dominant term is target speed" — this is **consistent with CLAUDE.md and contradicts spec §1.1**. The code layer already does it right; the spec layer's defense does not hold up.

| Dimension | Assessment |
|---|---|
| Acknowledgement of PTC misleading naming | Honest (5 mainstream docs consistently corrected) |
| J/E+TBR leftover cleanup | Clean (0 leftovers in code; docs mention only in historical context) |
| speed_mismatch theory debt | **Contradiction** (CLAUDE.md and spec §1 directly opposed; spec is wrong) |
| Cross-document claim consistency | Medium (1 key contradiction + 1 ambiguity) |
| Blocks v1? | No (all debts are explicitly marked "v2 refactor"; advice_tracking thresholds = None already holds the line) |

---

## Theory debt list

### #1 PTC misleading naming (Pure Tension Coeff ≠ tension measurement)

**Formula** (`analysis.py` L121): `ptc = mean(a_rel | miss) / max(mean(error_px | miss), 1.0)`

**Verification**:
- `a_rel = ‖a_cx − a_tx, a_cy − a_ty‖` (L75) — relative acceleration between crosshair and target in screen space
- `error_px = ‖bx − cx, by − cy‖` (L61) — screen distance from crosshair to target
- miss_mask restricts aggregation to miss frames only (L108, L117)
- **Actual meaning**: on miss frames, the "relative acceleration carried per unit of spatial error" — a screen-space motion density quantity, **not a muscle tension measurement**

**Dimensional derivation**:
- `a_rel` dimension: px/s² (second time derivative of position)
- `error_px` dimension: px
- `ptc` = (px/s²) / px = **1/s² = s⁻²**
- CLAUDE.md says "dimensionally Hz² holds" — **dimensionally correct** (Hz = 1/s, Hz² = 1/s²), but **semantically non-standard**: Hz is the unit of cyclic frequency, and PTC is not a squared frequency. The strict notation is s⁻² or 1/s². code L177 prints "Hz²" directly, and spec §2.1 also says "whether to call it Hz² is a naming choice" — technically correct but an odd convention.
- **Severity**: Trivial (pure naming pedantry)

**Is "Pure Tension Coeff" still misleading**:
- Still misleading. The name PTC implies "measuring tension", but it actually measures acceleration density. "Tension" is a biomechanical quantity that requires EMG / hand camera validation (muscle activation patterns, grip force, micro-tremor); it cannot be inferred directly from a screen-space acceleration-to-error ratio.
- The code still uses this name: `analysis.py` L138 `"ptc"` key / L177 `"Pure Tension Coeff (PTC) ... Hz²"` print / export `"ptc"` (L156)
- **Doc correction status**: 5 mainstream docs **consistently corrected**
  - CLAUDE.md "Theory status": explicitly states "Pure Tension Coeff is a misleading name"
  - PRD §2: explicitly states "does not hold — PTC is actually miss-frame acceleration-error density"
  - README L77: explicitly states "misleading name"
  - product-strategy.md L96: explicitly states "corrected"
  - tracking-coach spec §2.1: explicitly states "rhetorical naming — does not directly measure muscle tension"
- **Code correction status**: unchanged (variable name, key, print label all retained) — this is **explicit v2 debt**, not an oversight

**Severity**: Medium (naming debt, but thoroughly flagged; the underlying algorithm still produces useful numbers)  
**Blocks v1**: No (CLAUDE.md explicitly states "to be handled in the v2 refactor, does not block v1"; advice_tracking L170-177 holds the line with severity="info" + "hypothesis" wording)

---

### #2 speed_mismatch / accel_mismatch + hardcoded cross_pos (**key contradiction**)

#### 2.1 Implementation facts (ground truth)

`tracking.py` L57:
```python
cross_pos = (metadata.width // 2, metadata.height // 2)  # initialized to screen center
```

L72-78: detected and updated only when the user has configured crosshair HSV bounds:
```python
if crosshair_hsv_lo is not None and crosshair_hsv_hi is not None:
    cross_result, _, _ = detect_crosshair_by_color(...)
    if cross_result is not None:
        cross_pos = cross_result
```

L130-131: writes the current value of `cross_pos` to the CSV every frame:
```python
"cross_x": cross_pos[0],
"cross_y": cross_pos[1],
```

**Two run modes**:
- **Default mode** (no HSV crosshair, the typical case): `cross_pos` is never reassigned → the CSV's `cross_x/cross_y` columns are **literal constants** (every row is `width//2, height//2`)
- **HSV mode**: `cross_pos` is updated by per-frame detection, but in KovaaK's the crosshair is **locked to screen center anyway**, so detected position changes are just CV noise (± a few pixels), not real motion

#### 2.2 How analysis.py handles this column

`extract_kinematics` L52-53 reads `cross_x/cross_y`, L69-72 smooths + differentiates:

```python
cx = apply_smoothing(group["cross_x"].values, window_size)  # Savitzky-Golay
v_cx = calc_derivative(cx, fps)  # np.gradient
a_cx = calc_derivative(v_cx, fps)
```

**Mathematical facts**:
- Savitzky-Golay is a linear filter; constant input → the same constant output (edge-padding + polynomial fit of a constant = the constant itself)
- `np.gradient` central difference: adjacent values equal → difference is 0 → strictly returns **0**
- **In default mode `v_cx = v_cy = a_cx = a_cy = 0` holds strictly** (not approximately — exactly zero)

Therefore:
- `v_rel = ‖v_cx − v_tx, v_cy − v_ty‖ = ‖0 − v_tx, 0 − v_ty‖ = ‖v_tx, v_ty‖ = speed_t`
- `speed_mismatch = mean(v_rel | miss) = mean(speed_t | miss)` — **exactly equal to the target's screen speed during miss segments**
- In HSV mode v_c is non-zero at detection-noise level; **the dominant term is still target speed**

**Conclusion**: CLAUDE.md's judgment that "speed_mismatch/accel_mismatch actually only describe target motion, not the player's tracking error" is **literally correct** in default mode.

#### 2.3 Cross-document contradiction

| Document | Position | Right/wrong |
|---|---|---|
| CLAUDE.md L21, L117 | "cross_pos hardcoded to screen center → v_c=0 → only describes target motion, not player tracking error" | ✅ Right (literally holds in default mode) |
| PRD §2 | (follows the CLAUDE.md framing, no independent assertion) | ✅ Right |
| tracking-coach spec §1.1 | Marks this CLAUDE.md judgment as "**wrong**" | ❌ Wrong (based on a mathematical misunderstanding) |
| tracking-coach spec §1.3 | Argues "v_c is usually ≠ 0" | ❌ Wrong (see below) |
| advice_tracking.py L155 | Finding copy: "v_rel contains crosshair noise; the dominant term is target speed" | ✅ Right (consistent with CLAUDE.md) |

**Where the spec §1.3 argument goes wrong**:

> In the CSV `cross_x/y` is sampled per frame (not a constant scalar), **so `v_c` is usually ≠ 0**

This is **logically invalid**: sampling every frame ≠ the value changing every frame. The CSV has N rows of `cross_x` (per-frame sampled), but in default mode every row's value is `width//2` (the same constant) — the column shape is N×1 but rank=1. Differentiation strictly yields 0.

> The previous draft's "the center is a constant" judgment holds for raw data, but the derivative after Savitzky-Golay smoothing + numerical differentiation is non-zero at noise level

This is a **mathematical error**: Savitzky-Golay is a linear filter, constant input → same constant output; np.gradient strictly returns 0 for a constant array. There is no "non-zero noise introduced by smoothing/differentiation" — neither step injects noise into a constant signal.

#### 2.4 Practical impact

- The spec §1.3 defense does not hold, but its **practical conclusion** ("keep speed_mismatch without renaming, as an info/watch-level signal") is defensible — the metric itself is still informative ("you miss when the target's screen speed is X"), it just cannot be read directly as "player tracking error".
- advice_tracking.py already handles it correctly: threshold = None (never triggers) + copy honestly states "the dominant term is target speed".
- **The real problem** is that spec §1 marks CLAUDE.md as wrong — this will leave future reviewers / maintainers confused about which document is authoritative.

**Severity**: High (direct cross-document contradiction + spec reaches a wrong judgment based on a mathematical misunderstanding)  
**Blocks v1**: No (the implementation layer advice_tracking already does it right; thresholds = None ensures it never triggers)

---

### #3 J/E Ratio / TBR — **confirmed no leftovers** (cleanup successful)

#### 3.1 Code search results

| Search term | Code hits | Conclusion |
|---|---|---|
| `TBR` / `tension_balance` / `TensionBalance` / `tension.balance` | 0 | No implementation |
| `J/E` / `J\/E` / `jitter_error` / `JitterError` / `jitter.error` | 0 | No implementation |
| `1.8` / `0.6` (TBR thresholds)| 0 (doc hits are all unrelated numbers such as SPARC threshold -5.0, cm/360 ranges, etc.) | No made-up thresholds |

**Conclusion**: The repo has **no code implementation, variable, key, function or class for J/E Ratio or TBR whatsoever**. CLAUDE.md's claim that "J/E Ratio has no independent implementation in code, and TBR has no computable definition" is **literally true**.

#### 3.2 Doc search results (leftover claim scan)

All doc mentions of J/E+TBR are in a **historical / denial context**:

| Document | How mentioned | Leftover claim? |
|---|---|---|
| CLAUDE.md L20, L118, L129 | "confirmed not to hold", "made up", "source of truth for this file's theory status section" | No (explicitly denied) |
| README L77 | "J/E Ratio / TBR ... confirmed not to hold", "no independent implementation", "made up" | No (explicitly denied) |
| PRD §2 | "PTC... later confirmed not to hold after review" | No (explicitly denied) |
| product-strategy.md L96 | "Corrected — PTC is actually miss-frame acceleration-error density" | No (explicitly denied) |
| product-strategy.md L109 | "PTC/J-E/TBR abandoned" | See #4 (ambiguity) |
| tracking-coach spec §1.1 | "The previous draft judged them mixed together with the algorithm layer; the conclusion to discard them was correct, though" | No (historical context) |
| tracking-coach spec §7.2 | "TBR thresholds have no formula and no calibration — TBR is made up" | No (explicitly denied) |
| tracking-coach spec §8.4 | "J/E Ratio / TBR are core theory... inconsistent with code — documented debt" + "resolved" | No (closed record) |
| PROGRESS.md L585 | "TBR wording cleanup (agent_kb + prescription manual + youtube synthesis)" | No (cleanup record) |
| youtube doc L95 | "PTC (miss-frame acceleration-error density, **often misnamed** J/E Ratio)" | No (actively corrects the misnomer) |

**Conclusion**: **The cleanup of J/E Ratio / TBR is complete and successful**. No document still claims them as core theory.

**Severity**: None (successful cleanup)  
**Blocks v1**: No

---

### #4 product-strategy.md L109 ambiguity (whether PTC is "abandoned")

**Original text** (`docs/product-strategy.md` L109):
```
├── tracking analysis (early, pending v1 refactor) → accuracy, loss_count, off_time (PTC/J-E/TBR abandoned)
```

**Problem**: The literal reading of "PTC/J-E/TBR abandoned" in the parentheses is that PTC is also abandoned.

**Contradiction**:
- `analysis.py` still computes and exports PTC (L121, L138, L156)
- tracking-coach spec §2.1: "v1 handling: keep the algorithm"
- advice_tracking.py keeps the `tracking_ptc_high` threshold (L38, though it is None)
- knowledge.py has a `"ptc high"` entry (L126)
- agent_kb.py has a `tension_budget_tracking` chunk attached to `ptc high` (L501)

**Two readings**:
- **Literal reading**: the PTC algorithm is abandoned → contradicts code/spec/KB
- **Charitable reading**: meaning "PTC as a tension measurement is abandoned, and J-E/TBR are abandoned too" → consistent with spec §2.1

Literally it is a contradiction, and the author's intent is most likely the charitable reading (product-strategy L40 and L96 both state clearly that the PTC algorithm is kept and only the naming is misleading). But the wording should be clarified — to keep future readers from mistakenly thinking the PTC algorithm itself is to be deleted.

**Severity**: Low (wording ambiguity, not a substantive contradiction)  
**Blocks v1**: No

---

### #5 knowledge.py `"ptc high"` community copy is under-hedged

**`kovaak_tracker/coach/knowledge.py` L126-133**:

```python
"ptc high": {
    "community": "Tension budget (Viscose): hand tension is a finite budget; overspending causes tremor and strips away visual reading (lockout)...",
    "cues": [
        "Exposure therapy: high sens + low FOV precision tracking amplifies micro-tremor, forcing the brain to correct its tension allocation",
        "Squeeze the sides of the mouse laterally instead of pressing vertically downward — lateral grip gives pure friction control",
        "(Biomechanical hypothesis, not EMG-validated; use as a suggestive diagnosis, read together with SPARC / reverse corrections)",
    ],
},
```

**Problem**:
- The `community` field directly states "hand tension is a finite budget" — **no hedging**. This is Viscose's genuine community framing (a reasonable citation), but hanging it under the `ptc high` signal implies PTC is a tool for detecting the tension budget.
- Only the last line of the `cues` list says "biomechanical hypothesis, not EMG-validated" — easy to get truncated or ignored when the narrator assembles the prompt.

**Compare agent_kb.py L500-512** (`tension_budget_tracking` chunk, signal="ptc high"):
- States explicitly at the opening: "PTC... translating the number into 'the player's force-exertion state' is a reasonable biomechanical hypothesis... but 'Pure Tension' is a rhetorical name and does not directly measure muscle tension — EMG / hand camera validation is required"
- Reiterates at the end: "(Biomechanical hypothesis, not EMG-validated; narrator wording uses 'may/suggests', no assertions; severity=info)"
- **This chunk is sufficiently hedged**

**Asymmetry**:
- knowledge.py is the narrator's traditional retrieval source (legacy path)
- agent_kb.py is the agent runtime retrieval source (current runtime)
- The current runtime goes agent → agent_kb, so **the actual narrator output is hedged**
- But knowledge.py can still be retrieved directly by the narrator (kept as a manual fallback), so its under-hedged community field is a **latent risk**

**Severity**: Low (runtime path is hedged; legacy path is under-hedged)  
**Blocks v1**: No

---

### #6 advice_tracking.py threshold = None guard (positive finding)

`kovaak_tracker/advice_tracking.py` L30-39:
```python
THRESHOLDS = {
    ...
    "tracking_speed_mismatch_high": None, # uncalibrated
    "tracking_accel_mismatch_high": None, # uncalibrated
    "tracking_ptc_high": None,            # uncalibrated (biomechanics hypothesis)
}
```

L150-151, L161-162, L170-171: all three signals have an `if thresh is not None and ...` double guard; **they never fire when the threshold is None**.

This is **correct engineering handling**: questionable theory debt → off by default → wait for real-data calibration → then enable. Even though the PTC name is misleading and speed_mismatch does not describe player error, these signals will not misdiagnose.

**Severity**: N/A (positive)  
**Blocks v1**: No

---

## Cross-Document Inconsistency List

### Inconsistency #1 (**Critical**): CLAUDE.md vs tracking-coach spec §1.1-1.3 on the nature of speed_mismatch

| Document location | Original wording | Position |
|---|---|---|
| `CLAUDE.md` L21 | "speed_mismatch/accel_mismatch implementation vs naming mismatch (cross_pos hardcoded to screen center → v_c=0 → these two actually only describe target motion, not player tracking error)" | Only describes target motion |
| `CLAUDE.md` L117 | "causing tracking's PTC / speed_mismatch / accel_mismatch to **only describe target motion**, not player tracking error" | Only describes target motion |
| `tracking-coach spec` §1.1 table | Judges "labeling speed_mismatch/accel_mismatch/ptc as bug-shaped, implementation vs naming mismatch, only describing target motion, not player tracking error" as "**wrong**" | Rejects CLAUDE.md |
| `tracking-coach spec` §1.3 | "cross_x/y in the CSV are per-frame samples (not constant scalars), so v_c is usually ≠ 0" | Mathematical error |
| `advice_tracking.py` L155 | Finding copy: "v_rel contains crosshair noise, **the dominant term is target velocity**" | Consistent with CLAUDE.md |

**Ruling**:
- Implementation fact (see §2.2 above): in default mode the `cross_x/cross_y` CSV columns are literal constants → Savitzky-Golay smoothing returns the same constant → np.gradient returns exactly 0 → `v_c = 0` holds strictly → `v_rel = speed_t`
- **CLAUDE.md is correct**
- The "v_c ≠ 0" argument in spec §1.3 rests on a mathematical misunderstanding (a linear filter does not inject noise into a constant; central differencing of a constant is exactly 0)
- The implementation-layer copy at advice_tracking.py L155 is consistent with CLAUDE.md and contradicts spec §1.1 — **the code already does it right; the spec's defense is what's wrong**

**Recommendation**:
- spec §1.1-1.3 needs correcting — at minimum it must acknowledge the implementation fact that "in default mode v_c is strictly 0"
- The practical conclusion (keep the metric as info/watch) can stay, but the rationale must change: not because "v_c ≠ 0", but because "the target's on-screen velocity during miss segments is itself a useful contextual signal"

### Inconsistency #2 (Low): product-strategy.md L109 wording ambiguity

See #4 above. The literal reading of "PTC/J-E/TBR deprecated" contradicts the code/spec. Suggest changing to "(J-E/TBR deprecated; PTC algorithm retained, misleading name pending v2)" or similarly explicit wording.

### Inconsistency #3 (Trivial): Hz² vs s⁻² unit preference

| Document / code | Uses |
|---|---|
| `analysis.py` L177 print | `Hz²` |
| `CLAUDE.md` theory status | `1/s² (dimensionally Hz² holds)` |
| tracking-coach spec §2.1 | `Hz²` (and explicitly states "whether to call it Hz² is a naming choice") |
| advice_tracking.py L174 | `Hz²` |

**Not a contradiction** (all acknowledge the dimension is 1/s²), just a unit-naming preference. Hz² is semantically non-standard (Hz usually denotes cyclic frequency), but non-blocking.

---

## Full Residue Search Results

### Code (Python)

| Search | Hits |
|---|---|
| `TBR` | 0 |
| `tension_balance` / `TensionBalance` | 0 |
| `jitter_error` / `JitterError` | 0 |
| `J/E Ratio` literal | 0 |
| `pure_tension` / `tension_coeff` | 0 |
| `1.8` / `0.6` as TBR thresholds | 0 |

**Code is completely clean.**

### Docs (Markdown)

All J/E+TBR mentions are in a "deprecated/rejected/historical" context; **no residual active claims**. See the #3.2 table for details.

### Narrator copy (knowledge.py + agent_kb.py)

- knowledge.py: no J/E+TBR keys (all keys are signal names)
- agent_kb.py: no J/E+TBR chunks
- The `"ptc high"` entry / `tension_budget_tracking` chunk exist, but both are marked "biomechanical hypothesis, not EMG-validated" (agent_kb sufficiently hedged; knowledge under-hedged, see #5)

---

## Critical Path Index

- Implementation:
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\analysis.py` L121 (PTC formula) / L74-75 (v_rel / a_rel) / L52-72 (cross_x smoothing and differentiation) / L177 (prints "Pure Tension Coeff ... Hz²")
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\tracking.py` L57 (cross_pos initialized to screen center) / L72-78 (HSV detection update) / L130-131 (CSV write)
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\advice_tracking.py` L30-39 (thresholds=None) / L155 ("the dominant term is target velocity") / L170-177 (ptc_high severity=info)
- Claim documents:
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\CLAUDE.md` theory status section (L15-21)
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\docs\PRD.md` §2 (L14-24)
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\README.md` L77
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\docs\product-strategy.md` L40, L96, **L109 (ambiguous)**
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\docs\superpowers\specs\2026-07-05-tracking-coach-design.md` §1.1-1.3 (contradicts CLAUDE.md) / §2.1 (PTC algorithm facts) / §7.1-7.2 (honest PTC/TBR labeling)
- Narrator content:
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\coach\knowledge.py` L126-133 (ptc high, community under-hedged)
  - `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\coach\agent_kb.py` L500-512 (tension_budget_tracking, sufficiently hedged)
