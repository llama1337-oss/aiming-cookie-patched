# Flicking Prescription Manual (Diagnosis → Training Prescription Mapping)

> **Status and boundaries**: Prescription evidence and content reference only; this is not product scope, an architecture contract, current implementation status, or an active implementation plan. Actual diagnoses, thresholds and prescription outputs are governed by the current code and tests; community and time-sensitive content must be re-verified before being enabled.

> Date 2026-06-29 · Output of the prescription-layer deep research. Turns "diagnostic signal → specific training scenario + scheduling + execution cues" into actionable prescriptions, and labels the source level of each entry.
> Upstream: `docs/coach-theory-foundation.md` (mechanism layer: CI/Ericsson/guidance/KR-KP/Socratic), `docs/coach-community-frontier.md` (map layer: Voltaic S5/top players/static clicking three steps). This document is the **prescription layer**; it cites the two above and does not overwrite them.
> research workflow: `wf_7793cb5f-265` (105 agents, 97 claims → 25 verified → 22 confirmed / 3 rejected → 14 synthesized).

## 0. Source Levels and Judgment Rules

Each prescription carries a `source_level`:

| Level | Meaning | Can enter diagnostic logic? |
|---|---|---|
| `academic_peer_reviewed` | Peer-reviewed primary source + multi-source replication | ✅ Can enter advice/diagnosis rules |
| `community_consensus` | Consensus of sizable communities such as Voltaic/r/FPSAimTrainer/KovaaK | ❌ Only enters narrator copy + profile tags + prescription rationale (**does not enter diagnostic rules**, to avoid going stale across versions) |
| `personal_experience_unverified` | Personal experience/videos, unverified | ❌ Same as above, and wording must be weak ("you could try") |

**Community judgment = theoretical consistency** (not source form): a community claim is kept as long as it does not conflict with the academic foundation; only a "direct conflict" excludes it. All 3 rejections in this round were **overly strong academic claims** (see §6); zero exclusions in the community experience layer.

## 1. Core Mapping: Diagnostic Signal → Prescription

### 1.1 High decel_frac / irregular deceleration phase = "braking cost" rather than pure overshoot correction

`academic_peer_reviewed` · 3-0 · Fradet, Lee & Dounskaia 2008 (*Acta Psychologica*, [PMC2600723](https://pmc.ncbi.nlm.nih.gov/articles/PMC2600723/))

**Mechanism**: Motion termination is a control component separate from deceleration itself — after rapidly approaching the target, negative acceleration must be quickly brought to zero and the limb stabilized; in high-speed, high-negative-acceleration movements, this stabilization process produces spiky velocity fluctuations (Type 1 submovements, velocity zero-crossings). **A long, irregular deceleration phase is partly the "braking cost" of a high-speed approach.**

> Original text: "the limb stabilization may be accompanied with small fluctuations, specifically during fast movements that require high negative acceleration while approaching the target and quick reduction of this acceleration to zero when the target has been achieved."

**Prescription**:
- Scenarios: 1wall 6targets small (small targets train fine braking), Multiclick (continuous brake-and-restart), Tile Frenzy (short-distance rapid braking)
- Execution cues: train **controlled braking** rather than more force; braking is a one-shot return to zero, not "scraping to a slowdown"
- Scheduling: interleaved (see §4.1)

### 1.2 Two-stage submovements must be classified first (Type 1 vs Type 2/3)

`academic_peer_reviewed` · 2-1 · Fradet et al. 2008 + Exp Brain Res 2024 "Type 1 Submovement Conundrum" + elderly study PMC2628348

**Mechanism**: There are at least three classes of submovements with different causes:
- **Type 1** (velocity zero-crossing, gross) = motion termination/stabilization, **not accuracy correction**; enriched in discrete movements, rare in reciprocal movements
- **Type 2** (acceleration zero-crossing) + **Type 3** (jerk zero-crossing, fine) = related to accuracy demands and low speed

**Diagnostic implication**: These cannot be read generically as "too much correction". The irregularity type must be classified first — poor braking control (termination problem, Type 1) or speed-accuracy tradeoff fluctuation (correction problem, Type 2/3) — otherwise slow flicks will be misdiagnosed as ataxic.

**Prescription (branched)**:
- Termination type (Type 1 dominant) → Multiclick / Tile Frenzy braking control
- Correction type (Type 2/3 dominant) → 1w6ts small-target precision submovements

> ⚠️ **Prerequisite for rollout**: Reliable Type 1/2/3 classification on <300ms flick signals is unsolved (see §9 open question Q1). The current `submovement_overlap` in advice.py is a trough-depth ratio proxy, not literal temporal overlap, and can only provide a coarse experimental/info classification of "two-stage vs fluid"; branched prescriptions must wait until the classification algorithm lands.

### 1.3 Low SPARC / deceleration jitter = force-control problem at low speed

`academic_peer_reviewed` · 3-0 · Fradet et al. 2008

**Mechanism**: The incidence of fine submovements (Type 2/3) is **strongly negatively correlated** with peak velocity (Type 2: R²=0.71; Type 3: R²=0.75, p<0.05) — the lower the speed, the more irregularity; Type 1 shows no correlation with speed (R²=0.10). The mechanism is motor-unit firing variability at low speed (not necessarily correction attempts).

**Prescription**: Deceleration jitter in low-speed scenarios (1w6ts, Tile Frenzy short-distance) may be a **force-control** problem; the prescription should shift to "force control + external focus" rather than "more correction training".

### 1.4 High reverse_ratio / high submovement count — ⚠️ duration-bias trap

`academic_peer_reviewed` · 2-0 · Cornec et al. 2024 (*J NeuroEng Rehabil*, [PMC11134951](https://pmc.ncbi.nlm.nih.gov/articles/PMC11134951/))

**Trap**: Time-domain submovement metrics (nSUB, NARJ) are **strongly correlated** with movement duration (r_Spearman>0.8) but **not significantly correlated** with movement straightness — high submovement counts/high reversal counts are largely an **artifact of slower/longer movements** rather than a pure correction signal.

**Prescription implication**: Before diagnosing reverse_ratio, movement duration **must be normalized**, otherwise slow flicks will be misdiagnosed as ataxic.

> ⚠️ **advice.py improvement point**: The current `reverse_ratio` threshold (0.20) is not duration-normalized. Ideally use `reverse_ratio / duration` or restrict comparisons to same-speed segments. However, flicking.py already segments by valley, so duration differences are limited — marked as a follow-up calibration item, not blocking ④.

### 1.5 peak_speed / throughput below reference = insufficient force (Fitts' law arises from kinematic structure)

`academic_peer_reviewed` · 2-0/2-0 · Hoffmann 2016 (*J Motor Behavior*, DOI:10.1080/00222895.2015.1092939)

**Mechanism**: Fitts' law can produce a linear MT-ID relationship from as few as 2 submovements (a primary ballistic + one correction). The ballistic phase determines movement time, and the corrective submovement produces the observed speed-accuracy tradeoff (ID-dependent).

**Prescription**: Throughput can be improved from either the **ballistic distance-covering phase** (force/peak speed → pasu, speed-type) or the **correction phase** (precision → 1w6ts); the mixed scenario Multiclick covers both.

### 1.6 SPARC as the primary deceleration-phase quality metric (basis for diagnostic signal selection)

`academic_peer_reviewed` · 2-1 · Cornec et al. 2024 + Balasubramanian 2012/2015 + Bayle 2023

**Conclusion**: For reaching with uncontrolled duration, SPARC outperforms time-domain metrics (LDLJ, nSUB, NARJ) — best reliability with ICC>0.9, smallest measurement error with CoV<10%, and far less contamination by movement duration than TDSM. **advice.py already prefers SPARC, which is correct.**

> ⚠️ **Scope warning**: The original studies were on stroke-rehabilitation populations (~2-2.6s self-paced reaches), whereas a KovaaK flick is a <300ms ballistic movement by healthy people, and frequency-domain estimation may degrade on extremely short signals — **reliability figures cannot be transferred directly; the old unversioned `-5.0` is retained only for legacy experimental/info compatibility, `native_flicking.sparc.v2` and `flicking_fair_summary.sparc.v2` do not trigger absolute-threshold issues until calibrated on real product data, and old and v2 values are not directly comparable**.

### 1.7 High linearity / path inefficiency — independent construct

`academic_peer_reviewed` · rejected strong SPARC↔IoC correlation version (0-3, see §6)

**Conclusion**: Deceleration-phase smoothness (SPARC) and path efficiency (path_efficiency) are **two independent constructs**. There was an attempt to use "strong SPARC↔IoC correlation (r=0.64)" to treat SPARC as a path-efficiency metric — **rejected 0-3**; path_efficiency must be measured independently. advice.py currently handles SPARC and path_efficiency separately, which is correct.

## 2. Execution Cue Layer

### 2.1 External focus of attention (external focus)

`academic_peer_reviewed` · 2-1/3-0 · Wulf 2013 review + Wulf et al. 2010 ([PMC3153799](https://pmc.ncbi.nlm.nih.gov/articles/PMC3153799/)) + Zachry 2005 + Vance 2004

**Mechanism**: Effect focus (on movement effects: crosshair/target/hit point), compared with internal focus (on hand/wrist/forearm movement), reduces antagonist co-contraction and EMG while improving accuracy and peak force/speed — **more economical movement with less wasted tension**. Constrained action hypothesis: external focus promotes automatic control, while internal focus triggers conscious intervention and produces extraneous muscle activity.

**Prescription implication**: Diagnoses of high acceleration density in miss segments / interpreted as elevated tension (hypothetical) / high decel_frac / over-gripping should be given external-focus cues — "lock onto the target", "flow through that point" — which can reduce extraneous tension while preserving peak speed and throughput.

> ⚠️ **Task dependence**: External focus is robust for discrete/aiming movements, but **attenuates for pure ballistic movements <~200ms** (consciousness has no time to modulate an already-launched motor program) — cues should be applied in the **preparation/setup phase**; do not expect them to rescue an already-launched ballistic phase.

### 2.2 Counter metacognitive overconfidence (mandatory when recommending interleaving)

`academic_peer_reviewed` · 3-0 · Simon & Bjork 2001 (cited via Lee 2004)

**Mechanism**: Learners are systematically poor judges of their own learning state — blocked-practice learners feel "overconfident" about retention, misattributing "the feeling of improved performance" to "the feeling of learning progress".

**Prescription implication**: Users who grind a single KovaaK scenario will **feel they are progressing rapidly and resist interleaving**, but this feeling overestimates real learning. **The AI Coach must actively counter this bias when recommending interleaving prescriptions** — explicitly stating "feeling of fast progress ≠ long-term retention". This is mandatory wording in the reason of the `interleave` adjustment in the ④ plan.

## 3. Community Experience Layer (`community_consensus`, theoretically consistent, enters narrator + prescription rationale, not diagnostic rules)

| Community claim | Prescription implication | Theoretical consistency |
|---|---|---|
| VDIM static clicking playlist progressive tiers (fingertip/precision → wide-flick+decel → reactive) | Beginners build patterns in this order | Corresponds to §1.2 submovement classification + §4 progressive hybrid |
| Top-level static clicking is determined by per-target efficiency (micro-correction + confirmation + fluency into the next flick), not flick speed or raw accuracy | Advanced criterion: fluid inter-target transition | Corresponds to the Fitts correction phase (§1.5) |
| Simultaneous wrist/arm control = multitasking cost (jack of both, master of neither) | Isolate one effector (blocked) then combine | Consistent with §4.2 hybrid (blocked first, then interleaved) |
| Over-reliance on corrective micro (flick overshoot then correct) = initial flick too fast | Prescription: don't two-stage B-pill, land directly on the target | Corresponds to §1.1 braking cost + §1.2 correction type |
| Micro clicking is an independent sub-skill (KovaaK official "Just The Micro Clicking" playlist) | Micro can be its own block | Consistent with weakness-specific |
| VDIM isolates one technique per day (block scheduling) | One pillar per day | **Note: this is blocked scheduling, in tension with §4.1 interleaving — see §4.3 reconciliation** |
| Voltaic weakness-specific four categories (smoothness/precision, speed, static clicking, reactivity) | Community version of diagnosis→category mapping | Complementary to advice signal classification |

## 4. Orchestration Layer (Strongest Evidence)

### 4.1 Interleaved > Blocked (Long-Term Retention/Transfer) [Core Finding]

`academic_peer_reviewed` · 3-0 ×4 · Lee & Simon 2004 + Schorn & Knowlton 2021 ([PMC8476370](https://pmc.ncbi.nlm.nih.gov/articles/PMC8476370/)) + Nature Sci Rep 2024 three-level meta-analysis + Dang/Parvin/Ivry 2023 + Shea & Morgan 1979

**Conclusion**: Interleaved (interleaved/random) practice consistently outperforms blocked practice in long-term retention and transfer, and this holds even when learning is entirely implicit (no conscious awareness). Blocked practice yields better performance during acquisition and feels like faster progress, but learning is less flexible and fails under interleaved test conditions.

**Prescription**: Interleaving multiple clicking scenarios within a single session (pasu → 1w6ts → Multiclick → Tile Frenzy) is expected to produce better long-term retention/transfer than grinding a single scenario, **even though the latter feels more effective in the moment**.

### 4.2 Progressive Hybrid (Not Either/Or) [④ Orchestration Basis]

`academic_peer_reviewed` · 3-0 · Lee & Simon 2004 + Al-Ameer & Toole 1993 + Simon et al. 2002

**Conclusion**: Hybrid schedules exist (switching to random after a number of blocked trials; or switching contingent on performance) that combine the acquisition benefits of blocked practice with the retention benefits of interleaving. **Best practice is a progression from blocked (new skill acquisition/warm-up) → increasing interleaving (retention/transfer).**

**Prescription**: When first encountering a scenario, use a few blocked runs to establish the pattern, then move to cross-scenario interleaving. **④ plan-adjustment's scenario interleaving schedule should progress accordingly** — not mindless full interleaving; beginners/new scenarios start blocked.

> Wording qualification: hybrid is "promising", not "proven" (original text: "show promise"); the switching threshold (switch after how many runs?) has no direct evidence in aim training and requires empirical tuning (§9 Q4).

### 4.3 Reconciling VDIM "Daily Isolation" vs "Interleaving"

`community_consensus` VDIM's isolating one technique per day (blocked) appears to conflict with §4.1 interleaving. Reconciliation:
- **Across sessions**: isolating one technique per day (VDIM-style) = reasonable blocked acquisition
- **Within a session**: interleaving multiple scenarios (§4.1) = retention/transfer
- The two do not contradict — blocked practice serves "pattern establishment" when first acquiring a technique, interleaving serves "consolidation and transfer". ④ plan's `interleave` adjustment targets **within-session** scheduling.

### 4.4 KovaaK Falls in the CI Laboratory Domain (Interleaving Prescription Is Grounded)

`academic_peer_reviewed` · 3-0/3-0 · Nature Sci Rep 2024 three-level meta-analysis (54 studies, 2068 participants)

The CI effect is large and significant in the laboratory domain (pooled SMD=0.92, p<0.001) and negligible in the applied/field domain (SMD=0.23, p=0.24). KovaaK discrete clicking scenarios are controlled, simple discrete stimulus-response tasks (laboratory domain), exactly the range where CI is robust. **The interleaving prescription is theoretically grounded for this use case.**

> Qualification: if interleaved scenarios share the same GMP (generalized motor program), CI benefits shrink (Magill & Hall 1990). pasu (ballistic) vs 1w6ts (precision) vs Tile Frenzy (grid) span different GMPs, satisfying the conditions for CI benefits.

## 5. Feedback Layer

### 5.1 Guidance Hypothesis: Reduced KR / Summary Feedback Promotes Retention

`academic_peer_reviewed` · 3-0 ×3 · Salmoni, Schmidt & Walter 1984 (PMID 6399752) + Marschall/Bund/Wiemeyer 2007 meta-analysis + 2022 J Sports Sci meta-analysis

Frequent/immediate KR improves performance during practice but weakens long-term retention when feedback is absent (guidance effect). Reducing KR frequency (feedback only every several shots, or summary KR) promotes more robust retention.

**Prescription**: real-time per-shot feedback ≠ learning; prescriptions should schedule **feedback-free retention/transfer tests** to verify genuine acquisition; after blocked practice, summary feedback is better than per-shot feedback.

> Task dependence: robust for discrete clicking tasks (pasu/1w6ts/Tile Frenzy); may be harmful for complex/continuous tasks and for some beginners.

### 5.2 External-Focus KR Can Be High-Frequency (Exception)

`academic_peer_reviewed` · 3-0 · Wulf et al. 2010 (PMC3153799)

When feedback induces an external focus of attention, high-frequency feedback (100% of trials) actually promotes learning of **movement form** better than low-frequency feedback (33%). This is a documented exception to the guidance hypothesis.

> ⚠️ Single study, children's soccer throw-ins, N=48; the benefit is in movement form rather than accuracy; should not be taken as conclusive for 100% frequency.

## 6. Rejected Claims (Must Be Excluded from advice.py)

| Rejected claim | Votes | Reason for exclusion |
|---|---|---|
| SPARC↔IoC strongly correlated (r=0.64) → SPARC can serve as a path efficiency metric | 0-3 | path_efficiency must be measured independently (§1.7) |
| External focus is superior to internal focus with **almost no exceptions** (~80 experiments) | 0-3 | Too strong; external focus is task-dependent (decays <200ms, §2.1) |
| distal > proximal distance effect (distal focus better than proximal) | 1-2 | Insufficient evidence; treat as a tendency, not absolute |

## 7. Caveats (External Validity Boundaries)

1. **External validity gap**: all academic sources use arm pointing/digitizing tablets/stroke populations (~2-2.6s reach), not healthy players' <300ms mouse flicks. Submovement kinematic effects are general (extrapolatable), but **absolute SPARC reliability values cannot be transferred directly** — advice.py thresholds should be parameterized and require real calibration.
2. **Application-layer extrapolation**: CI/orchestration evidence is a theoretically consistent laboratory → KovaaK extrapolation, not directly tested. If scenarios share the same GMP, CI benefits shrink.
3. **Task dependence**: the guidance hypothesis (reduced KR) is robust for discrete clicking and may be harmful for complex/continuous/beginner cases; external focus decays at <~200ms.
4. **Single-study risk**: the external focus + high-frequency KR exception (§5.2) is a single study, children, N=48.
5. **Time sensitivity**: community frontier (Voltaic S5, top-player methods) falls under `coach-community-frontier.md`, goes stale easily, and needs independent refreshing. This report's community layer (§3) is tagged `community_consensus` and reviewed periodically.

## 8. Implementation Recommendations (advice.py / narrator / ④)

### advice.py Prescription Table
- ✅ Current SPARC primary metric + independent path_efficiency — correct (§1.6/§1.7)
- 🔧 `reverse_ratio` should ideally be duration-normalized before diagnosis (§1.4) — marked for later calibration, does not block ④
- 🔧 Branch submovement prescriptions (terminating Type 1 vs corrective Type 2/3, §1.2) — requires a classification algorithm, marked for later
- ➕ Prescription rationale can cite external focus (§2.1) + metacognitive countering (§2.2)

### narrator Knowledge Base
- ➕ SYSTEM_PROMPT additions: external-focus cue phrasing ("lock onto the target", "glide through that point"), metacognitive-countering phrasing ("feeling fast progress ≠ long-term retention"), progressive logic of interleaved vs blocked
- ➕ Community layer (§3) as narrator content, tagged community_consensus

### ④ plan-adjustment (Research Backfill for ④ Spec Open Questions)
- **Q2 stall semantics**: using verdict (objective metrics vs baseline) is theoretically supported — user perception is unreliable (blocked overconfidence, §2.2), so stall is judged by objective metrics rather than user perception. Default verdict stands.
- **Orchestration**: upgrade ④'s `interleave` adjustment to "progressive hybrid" (§4.2) — beginners/new scenarios get a few blocked runs first, then interleaving; reason must include metacognitive-countering wording (§2.2)
- **Q3 REST_GAP_DAYS / Q6 prescription pool**: the prescription pool comes from the §1 mapping (select scenarios by diagnostic signal); research provides no specific number for REST_GAP_DAYS, so keep the empirical default + annotate as needing calibration

## 9. Open Questions (Left by Research)

1. **How can Type 1/2/3 submovement classification be reliably implemented on <300ms flick signals?** Velocity/acceleration/jerk zero-crossings depend on signal quality and sampling rate — is 60fps screen recording sufficient resolution? This determines whether advice.py can implement classification-based diagnosis (§1.2).
2. **What is SPARC's actual reliability on healthy individuals' <300ms ballistic flicks?** Existing evidence comes from ~2-2.6s stroke reaches; a KovaaK dataset is needed to validate measurement properties (ICC/CoV/duration correlation), otherwise thresholds lack empirical calibration (§1.6).
3. **Community "per-scenario technique essentials + progression criteria + common mistakes"** (pasu usage, 1w6ts grip, Tile Frenzy rhythm, Multiclick deceleration essentials, speed-type force application) were not independently claim-validated in this batch — the other half of the prescription layer's "execution essentials", requiring a separate deep research pass to populate the narrator knowledge base to the community_consensus standard.
4. **Hybrid schedule switching threshold** (switch after how many runs? performance-contingent criteria?) has no direct evidence in aim training; ④ scenario interleaving scheduling requires empirical tuning, possibly inferred backward from retention test data (§4.2).

## 10. Sources

**Academic primary (peer-reviewed)**:
- Fradet, Lee & Dounskaia 2008, *Acta Psychologica* — [PMC2600723](https://pmc.ncbi.nlm.nih.gov/articles/PMC2600723/) (submovement origins / Type 1/2/3 / SPARC↔velocity)
- Exp Brain Res 2024 "Type 1 Submovement Conundrum" — [Springer](https://link.springer.com/article/10.1007/s00221-024-06784-0)
- Hoffmann 2016, *J Motor Behavior* — DOI:10.1080/00222895.2015.1092939 (Fitts' law arises from kinematic structure)
- Cornec et al. 2024, *J NeuroEng Rehabil* — [PMC11134951](https://pmc.ncbi.nlm.nih.gov/articles/PMC11134951/) (SPARC vs time-domain metrics / duration bias)
- Salmoni, Schmidt & Walter 1984 — PMID 6399752 (guidance hypothesis)
- Wulf 2013 review + Wulf et al. 2010 [PMC3153799](https://pmc.ncbi.nlm.nih.gov/articles/PMC3153799/) (external focus)
- Lee & Simon 2004 + Schorn & Knowlton 2021 [PMC8476370](https://pmc.ncbi.nlm.nih.gov/articles/PMC8476370/) + Nature Sci Rep 2024 [s41598-024-65753-3](https://www.nature.com/articles/s41598-024-65753-3) (CI / interleaved vs blocked)
- Simon & Bjork 2001 (metacognitive overconfidence)

**Community (consensus/experience)**: VDIM guide (Lowgravity56, Scribd), Voltaic weakness-specific routines (Scribd), multiple r/FPSAimTrainer posts, YouTube instructional videos, official KovaaK playlists.
