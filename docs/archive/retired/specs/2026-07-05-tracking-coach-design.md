# Tracking Coach Design Draft

> Date: 2026-07-05 · Status: design draft (v2, framework-corrected revision), pending review by Diandian · Author: research session
> Scope: layer a coaching layer (signal → diagnosis → prescription) on top of the **existing tracking algorithm (implemented, running)**. **This only produces this document; no code changes.**
> Upstream contracts: `kovaak_tracker/advice.py` (flicking rule-engine paradigm), `kovaak_tracker/analysis.py` (tracking metric output), `kovaak_tracker/flicking.py` L4-5 (crosshair/view framework), `docs/coach-theory-foundation.md` / `docs/coach-community-frontier.md` / `youtube doc/YouTube Aim Training Content Synthesis.md` (theoretical foundation)

---

## 1. Framework Correction (three-layer model, replacing the flawed framework of the previous spec)

### 1.1 Where the previous spec went wrong

> ⚠️ **2026-07-09 erratum (review §08 ruling)**: This section and §1.3 previously argued `v_c ≠ 0` on the grounds that "Savitzky-Golay smoothing + numerical differentiation turns a constant cross_pos into noise-level non-zero values", and labeled the `v_c=0` in CLAUDE.md a "previous-draft error". **That mathematical argument does not hold**: Savitzky-Golay is a linear filter (constant in = constant out), and `np.gradient` returns exactly 0 for a constant. On the app.py path, cross_pos is hardcoded to the screen center by default (a constant), so **`v_c = 0` holds literally** — the judgment in the "theory status" section of CLAUDE.md is correct. Only when calibration_cli enables crosshair HSV detection can v_c be ≠ 0. Wherever the table below treats `v_c=0` as a "previous-draft error", this erratum takes precedence; §1.3 line 64 has been corrected. The metric is still kept as info/watch (§3), but the rationale is "target speed during miss segments is a useful contextual signal", not "it describes the player's tracking error".

The previous draft treated **two different layers** of the project as a single layer, and examined them with the wrong attitude:

| Previous draft's incorrect judgment | Actual situation |
|---|---|
| Labeled `speed_mismatch`/`accel_mismatch`/`ptc` as "bug-shaped", "implementation vs. naming mismatch", "only describes target motion, not the player's tracking error" | **Wrong**. The algorithm computes and persists to disk `speed_c / accel_c / v_rel / a_rel` together in frame_errors.csv (`analysis.py` L74-75, 86-90); the previous draft mistakenly assumed `v_c = a_c = 0` and concluded it "only reflects target motion" — see the rebuttal in §1.3. |
| Treated "crosshair hardcoded to screen center" as the root bug of tracking, claiming it invalidates all player kinematic metrics | **Wrong**. The `flicking.py` L4-5 docstring already states explicitly: in KovaaK's the crosshair is **locked to screen center**, and moving the mouse = **view translation**. The crosshair being at screen center is **the correct design**, not a bug — the target screen coordinates seen by CV already implicitly encode the player's view control. |
| Labeled PTC / speed_mismatch as "aspirational (claimed but not implemented)" | **Wrong**. The algorithm is 100% running; every `run_analysis` writes real numbers for them into `metrics.json`. "Aspirational" should only describe **interpretation-layer hypotheses** (e.g. claims like "high PTC = high tension" that translate numbers into the player's force-exertion state), not the algorithm itself. |
| Examined "J/E Ratio / TBR" as independent metrics | Partially right. These two names indeed have no separate algorithm in the repo (J/E is literally ≈ PTC, TBR has no formula); they are **interpretation-layer labels**, not independent algorithms. The previous draft judged them mixed together with the algorithm layer; the conclusion to discard them was not wrong, but the reasoning does not hold up. |
| Concluded with the recommendation "rename `speed_mismatch` → `target_speed_on_miss`" | **Wrong**. It was based on the incorrect "v_c=0" premise; since the premise does not hold, the rationale for renaming does not hold. The original name "mismatch" is accurate in the sense of v_rel (the difference between the player's crosshair speed and the target speed). |

### 1.2 New framework: clean separation into three layers

```
┌──────────────────────────────────────────────────────────────┐
│ Algorithm layer (implemented, running)                       │
│ analysis.py.evaluate_mechanics writes real numbers to metrics.json on every run │
│ Output: ptc / speed_mismatch / accel_mismatch / on_target_pct / │
│       loss_count / avg_error_px / total_off_time              │
│ Full-frame time series (frame_errors.csv): error_px / v_rel / a_rel / ... │
└──────────────────────────────────────────────────────────────┘
                            ↓ feeds numbers
┌──────────────────────────────────────────────────────────────┐
│ Interpretation layer (hypotheses, not made up)               │
│ Plausible biomechanical intuitions translating numbers into "player force-exertion state". │
│ e.g.: high PTC = high acceleration density in miss segments = possibly high tension │
│ e.g.: TBR > 1.8 = gripping too tightly                       │
│ Nature: plausible hypotheses, may need EMG / hand-camera validation, but do not conflict with the algorithm. │
└──────────────────────────────────────────────────────────────┘
                            ↓ uses hypotheses to diagnose
┌──────────────────────────────────────────────────────────────┐
│ Coaching layer (to be built, scope of this spec)             │
│ Consumes algorithm output, gives advice via signal → threshold → diagnosis → prescription rules. │
│ Each rule is tagged with source_level + the honesty level of its interpretation hypothesis. │
└──────────────────────────────────────────────────────────────┘
```

**What this spec does: add the coaching layer. What it does not do: redo the algorithm, delete interpretation hypotheses, or rename metrics.**

### 1.3 Crosshair/view framework (key fact, not a bug)

Quoted from `kovaak_tracker/flicking.py` L4-5 (module docstring):

> In KovaaK's the crosshair is locked to screen center, so moving the mouse
> translates the whole view. The tracked target's screen-space velocity **is** the
> flick motion.

Applied to tracking scenarios:

- The crosshair is visually locked to screen center (`tracking.py` L56 defaults to `(width//2, height//2)`; L70-73 optionally override it with HSV detection, but it is usually still the center)
- Player moves the mouse → KovaaK's translates the view → CV sees the target move on screen
- `analysis.py` L52-53 reads the `cross_x / cross_y` columns and smooths them; L69-72 differentiate them to get `v_cx / v_cy / a_cx / a_cy`
- Key point: **on the app.py path, `cross_pos` is hardcoded to the screen center by default (`tracking.py` L57 `(width//2, height//2)`, a constant), and crosshair HSV detection is not enabled → `cross_x/y` are the same constant**. Savitzky-Golay is a linear filter (constant in = constant out), and `np.gradient` returns exactly 0 for a constant, **so on the app.py path `v_c = 0` holds literally** (CLAUDE.md's judgment is correct, see the §1.1 erratum); only when `calibration_cli` enables crosshair HSV detection is cross_pos updated per frame and v_c can be ≠ 0. In tracking scenarios, the player's view translation makes changes in target screen coordinates dominant while the crosshair's screen coordinates stay near-constant, but at the algorithm level the v_rel formula (`analysis.py` L74) `v_rel = ‖v_c − v_t‖` is correct — it measures, in screen space, "how fast the crosshair and the target separate/converge".
- Therefore, in tracking scenarios `v_rel ≈ speed_t` (target screen speed) is a **physically correct** interpretation, not a bug — the effect of moving the mouse is to make the target move on screen, and the player keeping the target inside a small box = small v_rel.
- This is consistent with flicking (`flicking.py` likewise uses the target's screen speed as the flick speed).

### 1.4 Continuity between this spec and the previous draft

Kept: the idea of the candidate signal list (accuracy / loss / off_time / avg_error), the standalone `advice_tracking.py` module, the contract of routing by `meta["summary_type"]`, and the narrate entry point that coexists with the flicking coach.

Replaced: Chapter 2 is fully rewritten (no longer examining "solidity"; instead it lists algorithm facts + interpretation hypotheses + evidence levels); the handling of PTC/speed_mismatch changes from "rename / deprecate" to "keep, with interpretation hypotheses attached"; the handling of J/E+TBR changes from "aspirational, delete entirely" to "honestly labeled at the interpretation layer, not emitted by v1 rules".

---

## 2. Existing tracking algorithm (running) + interpretation hypotheses

Each item lists: **algorithm facts** (formula, source, unit), **interpretation hypothesis** (translating numbers into player state), and the **evidence level of the hypothesis**.

### 2.1 `ptc` (Pure Tension Coefficient)

- **Algorithm fact** (`analysis.py` L121): `ptc = mean(a_rel on miss frames) / max(mean(error_px on miss frames), 1.0)`
- **Dimensions**: `(px/s²) / px = 1/s² = Hz²` (the dimensional derivation holds; whether to call it "Hz²" is a naming choice)
- **Aggregated over miss frames only**: `miss_mask = kdf["is_miss"]`, computed only on off-target frames (L108, L117)
- **Interpretation hypothesis**: "relative acceleration carried per unit of spatial error; high = target accelerates sharply during miss segments / yet error is small = player is chasing with a lot of force = **possibly high tension**"
- **Evidence level**: ⚠️ **biomechanical hypothesis / empirically unvalidated**
  - The physical intuition is plausible (the player exerts force to chase during miss segments; high acceleration density implies dense braking effort)
  - But "Pure Tension Coefficient" is a rhetorical name — **it does not directly measure muscle tension**. Validation requires EMG or a hand camera (extended value of product B in `docs/product-strategy.md`).
  - No peer-reviewed literature defines this metric; "speed-accuracy tradeoff (Fitts)" can be cited as a distant relative.
- **v1 handling**: keep the algorithm; use as an optional signal (§3 `ptc_high`); narrator copy labels it "hypothesis/possibly" rather than asserting it.

### 2.2 `speed_mismatch`

- **Algorithm fact** (`analysis.py` L118): `mean(v_rel on miss frames)`, `v_rel = ‖v_cx − v_tx, v_cy − v_ty‖` (L74)
- **Dimensions**: px/s
- **Interpretation hypothesis**: "high = target screen speed is fast during miss segments = player misses a lot during high-speed segments"
- **Evidence level**: ✅ **direct algorithm fact** / the interpretation "misses during high-speed segments" is a **reasonable inference** (small leap: miss frames sample "target screen speed", but v_rel also contains v_c noise; the dominant term is target speed)
- **Theoretical anchor**: speed matching is an established motor-control concept (Kowler, Murphy & Steinman 1978; Lisberger 2015 smooth pursuit — verified in `youtube doc §4.4`).
- **v1 handling**: used as signal `speed_mismatch_high` (§3).

### 2.3 `accel_mismatch`

- **Algorithm fact** (`analysis.py` L119): `mean(a_rel on miss frames)`
- **Dimensions**: px/s²
- **Interpretation hypothesis**: "high = target accelerates sharply / changes direction during miss segments = player struggles to handle instantaneous acceleration"
- **Evidence level**: ✅ **direct algorithm fact** / interpretation is reasonable.
- **Theoretical anchor**: same as §2.2; "reactive tracking handles instantaneous acceleration" is a Voltaic community classification (`youtube doc §4.1`).
- **v1 handling**: used as signal `accel_mismatch_high` (§3).

### 2.4 `on_target_pct` (accuracy)

- **Algorithm fact** (`analysis.py` L115): `(1 − miss_frames / total_frames) × 100`
- **Dimensions**: %
- **Interpretation hypothesis**: "accuracy = the gold-standard measure of overall tracking control"
- **Evidence level**: ✅ **solid / industry gold standard** (Voltaic tracking scores are essentially = accuracy + time-on-target).
- **v1 handling**: used as signal `accuracy_low` (§3).

### 2.5 `loss_count`

- **Algorithm fact** (`analysis.py` L127): `sum(is_miss.diff() > 0)` (number of off-target→on-target edges, i.e. "loss count")
- **Dimensions**: count
- **Interpretation hypothesis**: "high = tracking breaks frequently (speed matching can't keep up with target direction changes / slow visual reading)"
- **Evidence level**: ✅ **solid / community consensus**.
- **v1 handling**: used as signal `loss_count_high` (§3).

### 2.6 `avg_error_px`

- **Algorithm fact** (`analysis.py` L136): `mean(error_px)` over all frames
- **Dimensions**: px
- **Interpretation hypothesis**: "high = crosshair is on the target but with large offset, many borderline hits / insufficient precision"
- **Evidence level**: ✅ **algorithm fact**. But it is **not comparable across resolutions/target sizes** — normalization is needed (`avg_error_px / ball_w`).
- **v1 handling**: used as signal `avg_error_high` (§3); the summary layer needs to add the `ball_w`-derived ratio.

### 2.7 `total_off_time`

- **Algorithm fact** (`analysis.py` L129): `total_miss_frames / inferred_fps`
- **Dimensions**: s
- **Interpretation hypothesis**: "high = long cumulative deviation / slow recovery after each off-target episode"
- **Evidence level**: ✅ **algorithm fact**.
- **v1 handling**: used as a derivative of signal `off_target_long` (`total_off_time / loss_count` = average recovery time per episode) (§3).

### 2.8 Full-frame time series (`frame_errors.csv`)

`extract_kinematics` (`analysis.py` L44) outputs per frame `error_px / is_miss / speed_t / accel_t / speed_c / accel_c / v_rel / a_rel / ball_w / ball_h`. These are **raw material available to the rule engine** that goes far beyond the 7 miss-frame-aggregated scalars. v1 of this spec does not consume the time series (it uses only summary scalars); v2 can derive SPARC / directional bias, etc.

### 2.9 metrics.json schema

`export_analysis` (`analysis.py` L142-160) writes to `output/metrics.json`:

```json
{
  "tension": {"avg_error_px", "speed_mismatch", "accel_mismatch", "ptc"},
  "loss":    {"on_target_pct", "loss_count", "total_off_time"}
}
```

Note: **summary is a flat scalar dict**, unlike the flicking summary's per-flick distribution `{metric: {med, p75, p90}}` (§5).

---

## 3. Tracking coaching rules (signal → threshold → diagnosis → prescription)

Modeled on the `advice.Finding` structure (`advice.py` L25-31). **All thresholds are marked "requires calibration with real data"** — give conservative initial values, do not fabricate precise numbers. Each signal is tagged with a source_level (per the iron rule in `coach-theory-foundation.md`: diagnostic rules use only academic foundations / community consensus; personal experience goes into narrator copy, not into rules).

Full set of candidate signals (v1 implements a subset):

### 3.1 v1 candidate signals

#### A. `accuracy_low` (low accuracy)

- **Algorithm**: `on_target_pct < THRESHOLDS["tracking_accuracy_low"]`
- **Threshold**: `70.0` % (Voltaic tracking benchmark healthy line; **initial empirical value, requires calibration with real data**)
- **source_level**: `community_consensus` (Voltaic benchmarks)
- **Diagnosis**: `f"Accuracy {on_target_pct:.1f}% (healthy >70%) — overall tracking control is insufficient."`
- **Prescription**:
  - `Prescription("pasu", "Continuous tracking fundamentals, speed matching")`
  - `Prescription("VT Multiclick 30% larger", "Landing precision + micro-adjustment")`
- **Theoretical anchor**: speed-accuracy tradeoff + Voltaic tracking subcategory assessment.

#### B. `loss_count_high` (high off-target frequency)

- **Algorithm**: `loss_count > THRESHOLDS["tracking_loss_count_high"]`
- **Threshold**: `60` times / 60s recording (**initial empirical value, requires calibration with real data** — 50/60s ≈ 1 per second already means severely broken tracking)
- **source_level**: `personal_experience_unverified` (initial value pending calibration; the rule's own premise "frequent off-target = speed matching can't keep up" is community_consensus)
- **Diagnosis**: `f"Off target {loss_count} times (frequently broken tracking), {total_off_time/max(loss_count,1):.2f}s to recover each time — tracking is discontinuous, possibly speed matching can't keep up with target direction changes."`
- **Prescription**:
  - `Prescription("VT reactive tracking", "Handle instantaneous acceleration")`
  - `Prescription("Clover Raw Control", "Speed matching + lateral squeeze to stabilize the crosshair")`
- **Theoretical anchor**: smooth pursuit speed matching (Kowler 1978) + community "reactive tracking" (`youtube doc §4.1`).

#### C. `off_target_long` (slow recovery per off-target event)

- **Algorithm**: `total_off_time / max(loss_count, 1) > THRESHOLDS["tracking_off_target_long_s"]`
- **Threshold**: `0.05` s (about 3 frames @ 60fps — **initial empirical value, requires calibration with real data**)
- **source_level**: `personal_experience_unverified`
- **Diagnosis**: `f"Each off-target event takes {off_per:.2f}s on average to recover — slow at re-reading the target (possibly visual lock-on / reaction delay)."`
- **Prescription**:
  - `Prescription("VT evasive tracking", "Evasive targets, trains visual reading")`
  - `Prescription("Clover Raw Control", "Lock onto the target, reduce losses")`
- **Theoretical anchor**: smooth pursuit reacquisition (catch-up saccade literature).

#### D. `avg_error_high` (large average error)

- **Algorithm**: `avg_error_px / ball_w > THRESHOLDS["tracking_avg_error_ratio"]` (**requires normalization**, summary layer adds `ball_w`)
- **Threshold**: `0.5` (error exceeds half the target width — **initial empirical value, requires calibration with real data**)
- **source_level**: `community_consensus`
- **Diagnosis**: `f"Average error {avg_error_px:.1f}px ({avg_error_px/ball_w:.0%}% of target width) — the crosshair is on the target but with a large offset, many borderline hits."`
- **Prescription**:
  - `Prescription("VT precise tracking", "Precision tracking focus")`
  - `Prescription("focus on crosshair gap", "Center-gap crosshair, lock attention on the center")`
- **Theoretical anchor**: Fitts (precision = 1/target width) + Bardoz gap crosshair (community).

#### E. `speed_mismatch_high` (many misses in high-speed segments)

- **Algorithm**: `speed_mismatch > THRESHOLDS["tracking_speed_mismatch_high"]`
- **Threshold**: **to be calibrated** (depends on the absolute magnitude of target speed; observe the distribution first, then decide)
- **source_level**: `community_consensus` (speed matching concept is academic + "misses in high-speed segments" is empirical)
- **Diagnosis**: `f"Target screen speed in miss segments {speed_mismatch:.0f} px/s — many misses in high-speed segments, speed matching can't keep up."`
- **Prescription**:
  - `Prescription("VT control tracking", "Sustained medium-speed tracking")`
  - `Prescription("Clover Raw Control", "Lateral squeeze to stabilize the crosshair")`
- **Theoretical anchor**: speed matching (Kowler 1978) + `youtube doc §4.1`.
- **Note**: if this threshold fires together with `loss_count_high`, raise severity (high speed + frequent losses = weak reactive tracking).

#### F. `accel_mismatch_high` (many misses in instantaneous-acceleration segments)

- **Algorithm**: `accel_mismatch > THRESHOLDS["tracking_accel_mismatch_high"]`
- **Threshold**: **to be calibrated**
- **source_level**: `community_consensus`
- **Diagnosis**: `f"Target acceleration in miss segments {accel_mismatch:.0f} px/s² — struggling with direction changes."`
- **Prescription**:
  - `Prescription("VT reactive tracking", "Handle instantaneous acceleration")`
- **Theoretical anchor**: reactive tracking (`youtube doc §4.1`).

#### G. `ptc_high` (high PTC = high-tension hypothesis)

- **Algorithm**: `ptc > THRESHOLDS["tracking_ptc_high"]`
- **Threshold**: **to be calibrated** (the previous spec mentioned values like 1364 with no reference — must run real data first to see the distribution)
- **source_level**: `personal_experience_unverified` (**biomechanical hypothesis**, requires EMG validation)
- **Diagnosis** (**use hypothetical/possible wording**, no assertions):
  - `f"Acceleration density in miss segments PTC={ptc:.0f} Hz² — possibly high tension (biomechanical hypothesis, not EMG-validated). Reading it together with sparc / reverse corrections is more reliable."`
- **Prescription**:
  - `Prescription("Exposure therapy: high sens + low FOV precise tracking", "Amplify micro-tremors, force the brain to correct tension allocation")`
- **Theoretical anchor**: tension budget (Viscose, `youtube doc §3`). **This rule is a hypothetical signal**; severity may be downgraded to "info" (suggestive rather than diagnostic).
- **Honesty note**: see §7.

### 3.2 v2 candidate signals (require deriving new metrics; this spec only lists them)

| signal | Algorithm | Prerequisite |
|---|---|---|
| `tracking_sparc_low` | Compute SPARC (Balasubramanian 2012) on full-frame `v_rel`, over the whole segment or a sliding window | Full-frame time series already in frame_errors.csv, can be derived directly; threshold needs population calibration |
| `trailing_micros` | A large mean of the angle time series between `v_target` and the `crosshair→target` vector = "trailing" | Time-series data already available; community anchor (`youtube doc §6.2`) |
| `directional_bias` | Aggregate `error_dx, error_dy` by direction | Time-series data already available; ulnar deviation ROM + intrinsic/extrinsic muscle synergy (`youtube doc §6.3`) |

### 3.3 Diagnoses not included in v1 rules (moved to narrator)

- **"Overgripping"**: the TBR threshold has no formula and no calibration (§7), so v1 does not emit an `overgripping` signal. When `ptc_high` + `tracking_sparc_low` fire together, the narrator may **suggestively** mention "possibly tension lock", but rules do not assert it directly.
- **"Reaction lag"**: requires the leading-vs-trailing ratio (§3.2 `trailing_micros`); not done in v1.

---

## 4. profiles / knowledge / agent_kb integration

### 4.1 `profiles.ARCHETYPES` additions (tracking archetypes)

Follow the style of the existing flicking archetypes (`profiles.py` L10-44). Signal keys must match §3 Finding.signal exactly.

```python
# profiles.py additions (implemented in v2; design only at the spec stage)
ARCHETYPES += [
    {
        "id": "tension_locked",      # Tension-locked type
        "label": "Tension-locked type",
        "conditions": {"ptc high": 1.0, "accuracy low": 0.5},
    },
    {
        "id": "reactive_loser",      # Reaction-lag type
        "label": "Reaction-lag type",
        "conditions": {"loss count high": 1.0, "off target long": 0.7},
    },
    {
        "id": "precision_borderline",  # Borderline-precision type
        "label": "Borderline-precision type",
        "conditions": {"avg error high": 1.0},  # accuracy not necessarily low but large offset
    },
    {
        "id": "speed_overmatched",   # Speed-overmatched type (target too fast to keep up)
        "label": "Speed-overmatched type",
        "conditions": {"speed mismatch high": 1.0, "accel mismatch high": 0.7},
    },
    {
        "id": "fluid_tracker",       # Fluid tracker type (positive)
        "label": "Fluid tracker type",
        "conditions": {},  # matched when no negative signals fire
    },
]
```

Note: signal labels are space-separated (aligned with the existing `"decel_frac high"` / `"sparc low"` style).

### 4.2 `profiles.ROOT_CAUSES` additions (three-layer root causes)

Follow the existing format (`profiles.py` L48-60):

```python
ROOT_CAUSES.update({
    "accuracy low":          ("Low accuracy",         "Insufficient overall speed matching + micro-adjustment precision", "pasu + VT Multiclick landing"),
    "loss count high":       ("Frequent off-target",         "Reading target direction changes / speed matching can't keep up", "VT reactive tracking"),
    "off target long":       ("Slow recovery after off-target",     "Visual re-lock delay", "VT evasive + Clover Raw Control"),
    "avg error high":        ("Large error",           "Crosshair is on target but with a large offset", "VT precise tracking + crosshair gap awareness"),
    "speed mismatch high":   ("Misses in high-speed segments",       "speed matching ceiling", "VT control tracking"),
    "accel mismatch high":   ("Misses in direction-change segments",       "reactive tracking limit", "VT reactive tracking"),
    "ptc high":              ("Possibly high tension",     "Hypothesis: dense force output (not EMG-validated)", "Exposure therapy + lateral squeeze"),
})
```

### 4.3 `knowledge.KNOWLEDGE` additions (community experience → narrator)

Follow the existing 12 flicking knowledge entries (`knowledge.py` L19-99):

```python
KNOWLEDGE.update({
    "accuracy low": {
        "community": "Voltaic tracking benchmark healthy line is 70%+; accuracy is the gold-standard measure for tracking.",
        "cues": ["pasu for continuous tracking fundamentals", "VT Multiclick 30% larger for landing precision"],
    },
    "loss count high": {
        "community": "Frequently broken tracking = speed matching can't keep up with target direction changes (MattyOW reactive tracking concept).",
        "cues": ["VT reactive tracking to handle instantaneous acceleration", "Clover Raw Control for speed matching + lateral squeeze to stabilize the crosshair"],
    },
    "off target long": {
        "community": "Slow recovery after off-target = visual re-lock delay (catch-up saccade literature).",
        "cues": ["VT evasive tracking to train visual reading", "Lock onto the target's overall motion vector, don't get distracted by small local movements"],
    },
    "avg error high": {
        "community": "Borderline hits (Fitts: precision = 1/target width). bardOZ recommends a gap crosshair with attention locked on the center.",
        "cues": ["VT precise tracking focus", "Use a gap crosshair, focus attention on the center of the gap"],
    },
    "speed mismatch high": {
        "community": "smooth pursuit speed matching (Kowler 1978) — more misses when target screen speed is high.",
        "cues": ["VT control tracking for sustained medium-speed tracking", "Large smooth forearm displacement + wrist to cancel small errors"],
    },
    "accel mismatch high": {
        "community": "reactive tracking (Voltaic S5 subcategory) — misses when the target changes direction instantaneously.",
        "cues": ["VT reactive tracking to handle instantaneous acceleration", "Very short tension bursts to handle direction changes, then release immediately"],
    },
    "ptc high": {
        "community": "Tension budget (Viscose): hand tension is a finite budget; overspending causes tremor and robs visual reading (lockout).",
        "cues": [
            "Exposure therapy: high sens + low FOV precise tracking amplifies micro-tremors, forcing the brain to correct tension allocation",
            "Squeeze the sides of the mouse laterally rather than pressing vertically downward — lateral pressure gives pure frictional control",
            "(Biomechanical hypothesis, not EMG-validated; use as a suggestive diagnosis, read together with SPARC / reverse corrections)",
        ],
    },
})
```

### 4.4 Hooking up existing tracking material in `agent_kb.py`

`agent_kb.py` currently has 4 tracking-related topics (`signal=None`, not hooked up):

| topic | Current signal | Suggested hook |
|---|---|---|
| `tracking_three_kinds` (`youtube doc §4.1-4.3`) | None | Shared by multiple signals — when split into sub-topics, hook `speed mismatch high` / `accel mismatch high` / `loss count high`; or keep None and let the narrator retrieve by topic (topic-based rather than signal-based) |
| `fluidity` (`youtube doc §5.3`) | None | Positive profile, hook to `fluid_tracer` (not in BY_SIGNAL, retrieved via topic index) |
| `vod_review` (`youtube doc §6`) | None | Contains trailing micros / directional bias; in v2 hook `trailing micros` / `directional bias` |
| `tension_budget` (`youtube doc §3`) | `"sparc low"` (already hooked for flicking) | Reuse in tracking scenarios — can also hook `ptc high` (hooking multiple signals to one chunk requires extending BY_SIGNAL to a multi-value mapping, or duplicating the chunk) |

**v1 minimal change**: `agent_kb._build_indexes` already indexes by signal; once the new §4.3 signals are in KNOWLEDGE, tracking is automatically covered when the narrator retrieves KnowledgeChunks by signal. `agent_kb.py`'s BY_SIGNAL does not need tracking signals added immediately — its chunks are advanced narrator material, not required by the rules.

---

## 5. Implementation plan

### 5.1 New module `kovaak_tracker/advice_tracking.py`

**Why not extend `advice.py`**:

- The flicking summary is a per-flick distribution dict `{metric: {med, p75, p90}}` (`advice._med` L51-61 is adapted to this shape)
- The tracking summary is a **single-segment scalar aggregate** (`analysis.evaluate_mechanics` L131-139 outputs scalars directly; `export_analysis` L148-160 splits into `tension` / `loss` groups but they are still scalars)
- Unifying would cause if-else branching inside `advise()` + `_med` adapting to two shapes + two sets of THRESHOLDS keys contaminating each other — breaking single responsibility (the previous spec was right on this point).

**Module contract** (symmetric with `advice.advise`):

```python
# kovaak_tracker/advice_tracking.py (spec stage, not implemented)
from dataclasses import dataclass, field
from typing import Optional
from .advice import Prescription, Finding  # reuse dataclasses

THRESHOLDS = {
    "tracking_accuracy_low": 70.0,         # %
    "tracking_loss_count_high": 60,        # times / 60s (needs calibration)
    "tracking_off_target_long_s": 0.05,    # s (needs calibration)
    "tracking_avg_error_ratio": 0.5,       # error_px / ball_w (needs calibration)
    "tracking_speed_mismatch_high": None,  # to be calibrated
    "tracking_accel_mismatch_high": None,  # to be calibrated
    "tracking_ptc_high": None,             # to be calibrated
}

def advise_tracking(
    self_summary: dict,
    reference_summary: dict | None = None,
    cm_per_360: float | None = None,
) -> list[Finding]:
    """Tracking summary (scalar dict) → diagnosis + prescriptions.

    self_summary is shaped like metrics.json:
        {"tension": {avg_error_px, speed_mismatch, accel_mismatch, ptc},
         "loss":    {on_target_pct, loss_count, total_off_time}}
    or the flattened {"on_target_pct", "loss_count", ...} (normalized by report.py before calling).
    """
    ...
```

### 5.2 `report.build_report` routing contract

**Two options**:

**Option A (recommended): explicit `meta["summary_type"]` marker**

```python
def build_report(summary, reference_summary=None, meta=None, ...):
    meta = meta or {}
    st = meta.get("summary_type")
    if st == "flicking":
        findings = advise(summary, reference_summary, cm_per_360=meta.get("cm_per_360"))
        comparison = compare_table(summary, reference_summary) if reference_summary else None
    elif st == "tracking":
        findings = advise_tracking(summary, reference_summary, cm_per_360=meta.get("cm_per_360"))
        comparison = None  # v1 self-only (§8.3)
    else:
        # Fallback: detect summary shape (less-ambiguous fallback)
        if any(k in summary for k in ("tension", "loss")) or any(
            k in summary for k in ("on_target_pct", "ptc")
        ):
            findings = advise_tracking(summary, reference_summary, ...)
        else:
            findings = advise(summary, reference_summary, ...)
    diagnosis = build_diagnosis(findings, summary, comparison, meta)
    ...
```

**Option B: pure key detection** — saves 1 line of meta setup, but if flicking/tracking summary keys ever overlap (e.g. both add `ptc` in the future), it will misclassify.

**Choose A**: explicit > implicit, less ambiguity. Flicking callers add `meta={"summary_type": "flicking"}`, tracking callers add `"tracking"` — information the caller already has on hand.

### 5.3 summary normalize (recommended)

The two-level nesting of `metrics.json` (`tension / loss`) is unfriendly to `advise_tracking`. Recommend flattening before calling build_report:

```python
def _flatten_metrics(metrics_json: dict) -> dict:
    return {**metrics_json.get("tension", {}), **metrics_json.get("loss", {})}
```

Output: `{"avg_error_px", "speed_mismatch", "accel_mismatch", "ptc", "on_target_pct", "loss_count", "total_off_time"}` — `advise_tracking` reads these 7 scalars directly.

### 5.4 Phased implementation

| Phase | Scope | Prerequisite |
|---|---|---|
| **v1.0** | §3.1 A-D four signals (accuracy / loss_count / off_time / avg_error) | Add `advice_tracking.py`; add `summary_type` routing to `report.build_report`; normalize analysis output (or flatten on the report side) + put `ball_w` into summary |
| **v1.1** | §3.1 E-G (speed_mismatch / accel_mismatch / ptc_high) + §4 profiles/knowledge integration | Calibrate thresholds with real data |
| **v2.0** | §3.2 SPARC / trailing / directional_bias | Time-series derivation + threshold calibration |

---

## 6. Coexistence with the flicking coach

### 6.1 The agent narrate entry point is unchanged

`narrate_diagnosis` in `coach/agent.py` (`agent.py` L278) is generic — it consumes the `CoachDiagnosis` dataclass (`diagnosis.py` L36-41) and does not distinguish flicking/tracking. The dataclasses for profile / issues / root-cause chain / prescription list are shared.

### 6.2 Branching happens at the build_report layer

`report.build_report` branches on `meta["summary_type"]` (§5.2) to `advise` / `advise_tracking`, producing a `list[Finding]`. Then:

- `diagnosis.build_diagnosis(findings, ...)` (`diagnosis.py` L58) already consumes any Finding list; no change needed.
- `profiles.ROOT_CAUSES` / `profiles.ARCHETYPES` need tracking signals added (§4.1, §4.2) — `diagnosis._root_causes_for` (L111) will find them automatically.
- `knowledge.KNOWLEDGE` needs tracking signals added (§4.3) — the narrator's per-signal lookup covers them automatically.
- `agent_kb.BY_SIGNAL` can optionally attach tracking signals (§4.4); not blocking for v1.

### 6.3 Return value of the diagnosis tool `coach_get_diagnosis`

The agent tool returns `CoachDiagnosis` — where `meta["summary_type"]` marks flicking/tracking, and the agent uses it to choose the narrator copy template (e.g. tracking does not discuss submovement / path_efficiency, flicking does not discuss loss_count / accuracy). The narrator does not need to be split into two modules; **use the same narrate_diagnosis + choose the prompt template by signal vocabulary**.

### 6.4 The narrator does not distinguish

The prompt of `narrate_diagnosis` (`agent.py` L278) is assembled dynamically from the signal vocabulary of the findings — tracking signals naturally go through tracking knowledge lookup (§4.3), flicking signals go through flicking knowledge. Two narrators are not needed.

---

## 7. Honest labeling of interpretation-layer hypotheses

**Iron rule**: narrator copy must use "hypothesis / possibly / speculatively" for interpretive hypotheses rather than assertions; the rule layer must not directly emit hypothetical signals with "fix" severity (use "info" / "watch").

### 7.1 PTC = tension

- **Nature of the hypothesis**: a biomechanical hypothesis — "high acceleration density in miss segments" → "player applies force densely" → "high tension". Each step is a reasonable inference but not a direct measurement.
- **Validation path**: EMG or a hand camera (`docs/product-strategy.md` Product B).
- **Narrator wording**: "tension may be on the high side", "suggestive diagnosis", "more reliable when read together with SPARC / reverse corrections" — rather than "your tension is too high".
- **Rule handling**: `ptc_high` signal severity defaults to "info" (§3.1 G).

### 7.2 TBR 1.8 / 0.6 thresholds

- **Nature of the hypothesis**: no formula, no norms, no citations in the repo. The previous spec was right on this point — TBR came out of thin air.
- **v1 handling**: **not implemented**. `profiles.ROOT_CAUSES` / `knowledge.KNOWLEDGE` do not attach a TBR signal; it does not go into `advice_tracking`.
- **Future path**: if it is to be done, there must first be a computable definition (e.g. some ratio like `ptc / mean(error_px)`?) + calibration on real data of whether 1.8/0.6 is meaningful for people. It should not enter the rules before the v2 hand camera lands.
- **CLAUDE.md / AGENTS.md wording**: the claim "J/E Ratio / TBR is the core theory" does not match the code (the existing memory `tracking-tbr-not-implemented.md` records this debt). **This spec is read-only and does not change it** — this is a to-do for Diandian (§8.4). (**Update**: AGENTS.md was deleted on 2026-07-07; CLAUDE.md has been updated as the authoritative source with the J/E Ratio / TBR wording corrected, see the "Theory status" section of CLAUDE.md.)

### 7.3 Interpretive leap in speed_mismatch

- **Algorithmic fact**: `mean(v_rel on miss)` = target screen speed in miss segments (the difference from the player's crosshair screen speed; the crosshair is near-constant).
- **Interpretive leap**: "many misses in high-speed segments" — high v_rel with many misses ⇒ the player misses when the target is fast. **Reasonable but with leaps**:
  - Leap 1: miss-frame sampling bias — only miss segments are examined; high target speed may be either the cause or the result of the miss.
  - Leap 2: v_rel contains v_c noise (introduced by smoothing/differentiation).
- **Narrator wording**: "target speed in miss segments is X px/s, suggesting possibly more misses in high-speed segments" — rather than "you miss in high-speed segments".
- **Rule handling**: `speed_mismatch_high` severity defaults to "watch".

### 7.4 Summary: what is algorithmic fact vs hypothesis

| Item | Algorithmic fact (recomputable) | Interpretive hypothesis (needs validation) |
|---|---|---|
| `ptc` value | ✅ | "high PTC = high tension" ❌ pending EMG |
| `speed_mismatch` value | ✅ | "many misses in high-speed segments" ⚠️ reasonable leap |
| `on_target_pct` value | ✅ | "insufficient overall tracking control" ✅ gold standard |
| `loss_count` value | ✅ | "can't keep up with speed matching" ⚠️ reasonable inference |
| `avg_error_px` value | ✅ | "many borderline hits" ✅ direct |
| `total_off_time` value | ✅ | "slow to return on target" ✅ direct |

---

## 8. Open questions (need Diandian's decision)

### 8.1 Real-data calibration (v1 blocking)

None of the four initial values `tracking_accuracy_low=70` / `tracking_loss_count_high=60` / `tracking_off_target_long_s=0.05` / `tracking_avg_error_ratio=0.5` **are backed by Diandian's own real data**. For the three speed/accel/ptc thresholds, not even initial values can be given.

- **Option a (recommended)**: Diandian provides several of his own VT tracking recordings (one pass each of precise / control / reactive), runs `analysis.run_analysis`, looks at his own metric distributions, and calibrates the initial thresholds using "subjective feel + recording playback".
- **Option b**: ship v1 first with conservative thresholds + explicit "info" severity (no diagnosis, hints only), and tune after accumulating data.
- **memory**: Diandian has a DPI1600/48cm360/FOV103 config (`memory/user-aim-config.md`); VT recordings should be runnable.

### 8.2 SPARC and other time-series derivations (v2)

`tracking_sparc_low` / `trailing_micros` / `directional_bias` are all based on the full-frame time series in frame_errors.csv — the data already exists, no new CSV needed. The only prerequisites are threshold calibration + derivation functions. Can be done in the v1.1 / v2.0 stage.

### 8.3 Tracking reference mode (self-only vs cross-person)

Flicking has a pro reference summary (`memory/ref-trajectory-csv-convention.md`). Should tracking introduce the same comparison table?

- **Challenge**: the tracking summary is scalar, not a distribution. A point comparison like "hit rate vs pro hit rate" has limited value as a reference (pro hit rate 95%, player 75% — a known gap that needs no system computation).
- **Potentially more valuable comparison**: compute the gap against an "ideal speed-matching model" (e.g. deviation of v_rel across target speed ranges), rather than cross-person.
- **Ask Diandian**: does v1 need a reference? Or self-only first? **Recommend self-only**.

### 8.4 CLAUDE.md / AGENTS.md documentation alignment (resolved)

The claim "J/E Ratio / TBR is the core theory" in CLAUDE.md / AGENTS.md does not match the code — a recorded debt (`memory/tracking-tbr-not-implemented.md`, README L77 self-disclaimer). **Resolved**: AGENTS.md was deleted on 2026-07-07 (outdated twin); CLAUDE.md has been updated as the authoritative source with the wording corrected (see the "Theory status" section of CLAUDE.md: the PTC naming is misleading, J/E Ratio / TBR confirmed invalid).

### 8.5 dashboard.py has been deleted

dashboard.py was deleted in Phase 1B, and scope has been expanded to the dual flicking + tracking main lines. Tracking coach v1 output goes through the webapp frontend / coach Plotly figures + agent narrator, not Streamlit.

---

## Appendix: Corrections vs the previous draft (one-line summary)

| Previous draft's judgment | New draft's correction |
|---|---|
| `speed_mismatch` is "bug-shaped" and should be renamed `target_speed_on_miss` | The algorithm runs and the name is accurate (v_rel is the mismatch); keep the original name |
| Crosshair hardcoded to screen center is the "root bug" | It is by design — flicking.py L4-5 explicitly states the KovaaK view-translation model |
| PTC / speed_mismatch are "aspirational" | The algorithms run and write real numbers; "aspirational" only describes the interpretation layer ("high PTC = high tension") |
| TBR / J-E "completely removed from v1" | TBR not implemented in v1 but kept as an interpretation-layer hypothesis (§7.2); J-E = PTC alias |
| `tracking_sparc_low` prerequisite is "real crosshair trajectory" | The frame_errors.csv time series is sufficient; the prerequisite is threshold calibration |
| 4 candidate signals (accuracy/loss/off_time/avg_error) | Expanded to 7 (adding speed/accel/ptc), consistent pacing |

---

## Effort estimate

| Stage | Effort (person-hours) | Notes |
|---|---|---|
| v1.0 implementation (advice_tracking + report branching + summary normalize + 4 signals) | 4-6h | Includes THRESHOLDS dict + advise_tracking function + report change to summary_type branching + unit tests |
| v1.0 testing (construct fake tracking summary, verify 4 signals trigger + don't trigger) | 2-3h | Mirror the testing style of advice.py |
| v1.1 profiles + knowledge integration (archetype + root_causes + knowledge dict) | 2-3h | Data additions to profiles.py / knowledge.py |
| Real-data calibration (run own VT recordings + tune thresholds) | 2-4h | Depends on number of recordings |
| **v1 total** | **10-16h** | Excludes narrator copy polishing (counted separately) |

Narrator copy polishing + adapting the agent prompt to the tracking signal vocabulary: another 4-6h (in the v1.1 / v1.2 stage).
