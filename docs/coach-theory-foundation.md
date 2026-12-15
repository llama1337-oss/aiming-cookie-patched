# AI Aim Coach Theoretical Foundation

> **Status and boundaries**: Research evidence for the Coach mechanism; this is not product scope, an architecture contract, current implementation status or an active implementation plan. Current Coach behavior is governed by the code, tests and the approved contracts in the PRD/Architecture; this document only provides design rationale and traceable evidence.

> Date: 2026-06-29
> Purpose: The **foundational system theory** for the AI aim coach system (`kovaak_tracker/coach/`). This document is not kinematic metric theory (see `aim-kinematics-research.md` §2/§6); rather, it covers the cross-domain classic theories that underpin **how the Coach teaches, how feedback is designed, and how training is orchestrated**.
> Source grading standard: **[Academic · Peer-reviewed]** > **[Thesis/Conference]** > **[Authoritative community consensus]** (large-scale communities such as Voltaic) > **[Personal experience/Video]** (marked "unverified").
> Durability labeling: each theory is labeled "durable foundation / may change across versions". **Only classic theories with an academic foundation may serve as the foundation for system design**; practical community experience is used only as content filler and does not enter the logical backbone.

---

## 0. Relationship to the Existing Foundation (reference only, no duplication)

Kinematic foundations already established in `aim-kinematics-research.md` §6 (**this document only references them, without duplication**):
- min-jerk (Flash & Hogan 1985) — ideal curve for the deceleration phase
- Becker 2020 — the aiming deceleration phase is the strongest signal of success or failure
- submovement lineage (Woodworth 1899 / Meyer 1988 / Novak 2002) — two-phase vs fluid
- Fitts 1954 — speed-accuracy tradeoff, throughput normalization across distances
- SPARC (Balasubramanian 2012) — frequency-domain gold standard for movement smoothness
- Schwartze/Rouse 2024 — differences in neural encoding of corrective vs initial submovements

What this document adds is **motor learning science + feedback design theory + training orchestration theory** — answering not "how to quantify the aiming movement itself", but "how the system should teach the user, how feedback should be given, and how training should be scheduled".

---

## 1. Motor Skill Acquisition: Learning Mechanisms (supporting "how the system should understand progress")

### 1.1 Fitts & Posner Three-Stage Model (classic baseline) + Taylor & Ivry 2012 Dual-Process Revision

**Fitts & Posner three stages** [Academic · Peer-reviewed · Durable foundation] (Fitts & Posner 1967, *Human Performance*):
- **Cognitive stage (cognitive)**: the learner consciously understands the task and builds strategies; many errors, unstable movements.
- **Associative stage (associative)**: strategies solidify, errors decrease, movements become gradually more fluid, but adjustments are still conscious.
- **Autonomous stage (autonomous)**: movements are automated; attention can be freed for strategy/situational judgment.

**Controversy/Dissent (important)**: Taylor & Ivry 2012 [Academic · Peer-reviewed · Durable foundation] proposed a **dual-process parallel model**, challenging the "serial view" of the three stages. Core argument: motor learning is driven by **two functionally independent parallel processes**, rather than a serial switch in which "the strategy stage gives way to the automatic stage":

> "Whereas traditional approaches have favored serial models in which an initial strategy-based phase gives way to more automatized forms of control, it now seems that strategic and adaptive processes operate with considerable independence throughout learning, although the relative weight given the two processes will shift with changes in performance."
> — Taylor & Ivry 2012, *Annals of the NY Academy of Sciences* 1251:1-12 ([PMC4330992](https://pmc.ncbi.nlm.nih.gov/articles/PMC4330992/))

| Process | Error signal | Nature |
|---|---|---|
| **Explicit strategy (explicit strategy)** | Goal/outcome error (goal error) | Fast, flexible, cognitively controllable, conscious |
| **Implicit adaptation (implicit adaptation)** | Prediction/aiming error (aiming error → internal model recalibration) | Slow, automatic, cerebellum-dependent, unconscious |

The two processes **always run in parallel**; their weights shift with proficiency, but there is no "handover". Subsequent work by McDougle, Bond & Taylor 2015 (J Neurophysiol) reinforces this framework.

**Implications for this system**:
- The "metric improvement" seen in long-term progress tracking is a **composite of the two processes** — explicit strategy improvement (the user changes aiming awareness/posture) may be fast but fragile, while implicit adaptation improvement is slow but robust. **The slope of a trend line cannot simply be attributed to "practicing correctly"**.
- In system design, Coach explanations (`narrator.py`) provide feedback at the explicit strategy level (KP/KR, see §2), while progress may simultaneously come from implicit adaptation — the latter requires no verbal feedback and relies on repetition volume itself.
- The three-stage model can still serve as a **coarse framework for layered user profiling** (beginners in the cognitive stage vs veterans in the associative stage), but it should not be assumed that veterans "no longer need strategy-level feedback".

**Conservative handling**: this document cites the three stages as a coarse framework and presents the dual-process parallel model alongside it as a revision, without forcing a unification — the two explain different levels (stages = macro behavioral description; dual process = micro learning mechanism).

---

### 1.2 Deliberate Practice and Training Volume Limits

**Durable conclusions usable as a system foundation** from **Ericsson, Krampe & Tesch-Römer 1993** [Academic · Peer-reviewed · Durable foundation] (*Psychological Review* 100:363-406, [PDF](https://graphics8.nytimes.com/images/blogs/freakonomics/pdf/DeliberatePractice(PsychologicalReview).pdf), 10000+ citations):

- **Effective deliberate practice has an empirical daily volume limit**: skill learning literature shows **no clear benefit beyond 4 hours per day, and diminishing returns beyond 2 hours** (Welford 1968; Woodworth & Schlosberg 1954). During the diary week, elite violinists' **practice sessions averaged 80 minutes**.
- **Excessive practice carries negative risks**: "staleness" (dulled condition), "overtraining", and ultimately "burnout". Optimal long-term practice requires balancing effort and recovery (sleep, naps, leisure).

> Original text (p.368): "These studies show essentially no benefit from durations exceeding 4 hr per day and reduced benefits from practice exceeding 2 hr (Welford, 1968; Woodworth & Schlosberg, 1954)... The mean duration of practice sessions during the diary week... averaged 80 min."

**Controversy/Dissent**:
- **Macnamara & Hambrick critique** (2014, *Psychological Science*): deliberate practice explains only 14-26% of variance (vs the higher proportion claimed by the Ericsson camp), emphasizing factors such as genetics/working memory. **However, this critique targets "the importance of practice vs talent"**, not the descriptive finding of a "training volume limit" — the specific numbers for the training limit still hold.
- **Wording correction**: "biologically limited" (a hard biological limit) is an overstatement. Ericsson positions 4hr/2hr as an **empirically observed optimal limit** (from Welford 1968 skill learning literature + self-selected behavior of elite musicians), not a proven hard biological boundary. In his 2019 Frontiers rebuttal, Ericsson himself warned against extrapolating hard limits from a single metric.
- In some domains, **intensity may matter more than duration** (MacInnis & Gibala 2017 interval training).

**Implications for this system**:
- Long-term progress tracking **should not encourage "the more practice the better"**. If trend explanations show a user's metric stagnating, "practice volume has exceeded the diminishing-returns zone" should be one of the diagnostic hypotheses, rather than defaulting to "not enough practice".
- The narrator for single-session analysis (`build_report`) can draw on this theory to suggest "rest is part of training too" when it detects frequent retesting by the user (e.g., multiple times in one day).
- This theory is **durable** (the 1993 original + continued confirmation from 2013-2024 sports science overtraining literature, e.g., the Meeusen 2013 ECSS/ACSM consensus) and can serve as a foundation for system design.

---

### 1.3 Contextual Interference: Interleaved Practice Beats Blocked Practice (Long-Term Retention)

**Core finding** [Academic · Peer-reviewed · Durable foundation]: high contextual interference (interleaved) practice yields **worse performance during acquisition** but **better long-term retention**. Classic experiment (Schorn & Knowlton 2020/2021, [CogSci 2020 PDF](https://cognitivesciencesociety.org/cogsci20/papers/0469/0469.pdf), n=83, two-day SRT task):

- Day 1: the interleaved group's accuracy was significantly **lower** (M=92.34) vs the blocked group (M=94.22; t(81)=2.013, p=.047).
- Day 2 difference score: the interleaved group improved (M=−0.313, negative = less forgetting) vs the blocked group forgot (M=0.726); F(1,75)=39.539, p<.001, h²=0.274.

**Theoretical explanation** ("desirable difficulty" framework): interleaving forces the learner to **reconstruct the motor plan from memory** each time, strengthening retrieval pathways; blocked practice permits rote repetition without deep processing.

**Controversy/Dissent (important, must not be over-extrapolated)**:
- **The 2023 Ammar et al. systematic review + 2024 Czyż et al. meta-analysis** (*Scientific Reports*, [PMC11237090](https://pmc.ncbi.nlm.nih.gov/articles/PMC11237090/)) found that in **applied/sports settings** the CI effect is **weak and highly heterogeneous** (SMD=0.23, p=0.24, I²≈90%; only 3 of 59 studies were rated moderate-to-high quality).
- However, **the same meta-analysis confirms that CI is a robust phenomenon in laboratory fine motor tasks** (pooled SMD=0.92, p<.001) — SRT falls exactly into this category. **The existence of the effect is not falsified; only applied settings require caution**.
- The Schorn & Knowlton paper's Discussion states that it "does not provide a definitive conclusion" (small sample limitation), so "empirically demonstrated" is slightly stronger than the authors' original wording.

**Implications for this system**:
- Training orchestration recommendations can cite CI: **do not grind only one scenario** (blocked); interleaving multiple scenarios/distances/directions (high CI) feels "worse" short-term but yields better long-term retention. This is the **theoretical backing** for Voltaic's weakness-specific playlist design (though Voltaic itself is community consensus, see §3).
- **Caution boundary**: evidence for the CI effect is weak in "real game/complex skill" settings. The system's "interleave multiple scenarios" recommendation should be limited to "a reasonable inference based on laboratory fine motor evidence", not exaggerated into a proven effect in the aiming domain.
- This theory is **durable** (proposed in the 1980s → 2020s meta-analyses still debate its boundary conditions); the core phenomenon is robust, and applied extrapolation is the point of contention.

---

## 2. AI Coach Feedback Design Theory (supporting "how feedback should be given")

### 2.1 KR vs KP Taxonomy (foundation for feedback content design)

**Gentile 1972 + subsequent standardization** [Academic · Peer-reviewed · Durable foundation] (Gentile 1972, *Quest* 17(1):3-23; review in [PMC8681883](https://pmc.ncbi.nlm.nih.gov/articles/PMC8681883/)):

Augmented feedback falls into two categories, forming the **basic taxonomy** for designing Coach feedback:

> "The two key variants of AF are knowledge of results (KR), which gives information about the desired outcome (success/failure), and knowledge of performance (KP), which informs the learner about the movement characteristics and its quality... if a golf instructor tells his student that his shot went straight into the right rough, it is KR; however, if he says that the student is short on his backswing, that is KP."
> — [PMC8681883](https://pmc.ncbi.nlm.nih.gov/articles/PMC8681883/)

| Type | Content | Mapping in this system |
|---|---|---|
| **KR (Knowledge of Results)** | Outcome success/failure | Hit rate, accuracy, whether the flick hit |
| **KP (Knowledge of Performance)** | Movement quality characteristics | linearity, sparc, peak_position, reverse_ratio, deceleration-phase shape |

**Durability**: a 50+ year teaching classic, **textbook-level standardized** (uniformly adopted by the Schmidt & Lee textbook and UBC/Physiopedia courses), with no "outdated" criticism. It is the **most stable foundation** for Coach feedback design.

**Implications for this system**:
- The three-layer root-cause chain in `coach/diagnosis.py` (symptom→physics→training) maps naturally: **symptom layer = KR** ("75% of your deceleration phase is creeping" is an outcome description), **physics layer = KP** ("tension release is not smooth" is a movement-quality diagnosis). The system effectively **gives both KR and KP**, a design superior to pure KR (such as a game's built-in hit rate).
- The explanations in `narrator.py` should **cover both**: first KR (outcomes the user can perceive), then KP (movement quality the user cannot perceive). This is the feedback structure supported by motor learning theory.
- **Controversy**: there is applied-level debate about how to present KP content (descriptive vs prescriptive KP), but **the taxonomy itself is uncontroversial**.

---

### 2.2 Guidance Hypothesis: overly frequent feedback actually harms learning

**Salmoni, Schmidt & Walter 1984** [Academic · peer-reviewed · durable foundation] (*J Exp Psychol* / *Canadian J Psychology* 38(3):225-260, [PubMed 6399752](https://pubmed.ncbi.nlm.nih.gov/6399752/); review at [PMC1780106](https://pmc.ncbi.nlm.nih.gov/articles/PMC1780106/)):

> "According to the guidance hypothesis, augmented information can have negative effects on motor skill learning if it is provided too frequently or in a form that is too easy to use... the learner becomes dependent on KR when it is presented too frequently... the learner performs effectively when KR is available but not when it is removed."
> — [PMC1780106](https://pmc.ncbi.nlm.nih.gov/articles/PMC1780106/)

**Core argument**: augmented feedback (KR) **improves performance** during acquisition, but **too much frequency harms long-term learning/retention**, because learners develop **dependence** and stop processing task-intrinsic feedback (proprioception, vision).

**Mechanism**: KR is treated as a "required part" of the task; learners **perform well when KR is present and collapse when KR is removed** — because they have not developed an internal error-detection mechanism.

**Controversy/dissent**:
- **The Marschall, Bund & Wiemeyer 2007 meta-analysis** (*Bewegung und Training*) warns that the guidance hypothesis may be "over-interpreted based on single results". But **the meta-analysis itself confirms the core effect exists**: "increased feedback frequency results in immediate benefits during acquisition performance and decrements in performance during delayed retention tests" — the criticism targets **magnitude/over-interpretation**, not **existence**.
- This system's scenario is **asynchronous analysis** (user finishes practice → upload → analysis → explanation), not real-time accompanying feedback. Real-time feedback (such as an in-game HUD showing sparc live) is what most easily triggers dependence; asynchronous feedback carries lower risk. **But the principle still applies**: if the system gives exhaustive KP on every retest, users may come to depend on the system's diagnosis instead of developing self-awareness.

**Implications for this system**:
- **Feedback frequency design**: long-term progress tracking should not encourage high-frequency retesting. **Guiding users toward spaced practice** (e.g., 2-3 times per week rather than daily) is both a requirement of the §1.2 training volume cap and consistent with the guidance hypothesis — leaving room for implicit adaptation and self-awareness.
- **Feedback fading**: in the long-term design, the system should **gradually reduce exhaustive KP and increase "what did you notice yourself" prompts** (Socratic-style, see §2.3). This is a direct application of the guidance hypothesis — but the current system is one-way explanation (Form A); fading design belongs to the later multi-turn dialogue (Form B).
- This theory is **durable** (proposed in 1984, continuously cited in 2023-2025 literature) and is **one of the most stable foundations of feedback design**.

---

### 2.3 Socratic / dialogic coaching (theoretical support for multi-turn dialogue B)

**Cross-domain motor learning + HCI** [Authoritative community consensus (coaching science) / no single classic academic source · medium durability]:

The core idea of Socratic coaching (Socratic questioning) in a motor learning context: **the Coach uses questions to guide learners to notice problems and build strategies themselves**, rather than one-way delivery of answers. This corresponds to:
- **The fading extension of the guidance hypothesis** (§2.2): reduce direct KP → increase questioning.
- **The explicit strategy layer of the dual-process model (§1.1)**: questioning activates the explicit strategy process, whereas directly giving the answer skips strategy construction.

**Durability and sources**:
- The Socratic method itself is **durable** (millennia of philosophical roots), but **"how to design dialogic motor coaching" lacks a single classic academic paradigm** — it is mostly scattered across coaching (pedagogy) literature and HCI dialogue system research.
- This system's multi-turn dialogue (Form B) design is **not yet implemented** (spec notes "aiming community theory must be filled in first"). This document does not go deep into design, only marks the theoretical anchor: **Socratic coaching + guidance hypothesis fading** is the theoretical foundation of Form B.

**Implications for this system**:
- The current Form A (one-way explanation) is the **starting point**, matching the need for explicit guidance in the novice cognitive stage (§1.1).
- Form B (multi-turn dialogue) should **increase the Socratic share as user proficiency grows** — consistent with the dual-process model's "weights shift with proficiency": novices need explicit KP, while experienced players benefit more from being guided toward self-awareness (activating the metacognitive monitoring of implicit adaptation).
- **Controversy**: some coaching schools advocate "always give the answer directly" (efficiency first), while the Socratic school advocates "asking beats telling" (depth of learning first). This system does not force a single approach; **adapting by proficiency** is a reasonable compromise (consistent with the §1.1 dual-process weight shift).

---

## 3. Practical aiming experience theory (Direction 1: primarily community-sourced, marked "prone to becoming outdated")

> **Source-level statement**: the theories in this section have **almost no hard academic support**; they come from the **consensus** of sizable communities such as Voltaic, r/FPSAimTrainer and the KovaaK community. Marked [Authoritative community consensus · prone to becoming outdated as game versions change] or [Personal experience/video · unverified]. **They do not enter the core system logic**; they serve only as content sources for narrator explanations and diagnostic profile labels (the typical set in `coach/profiles.py`).

### 3.1 Voltaic style taxonomy

[Authoritative community consensus · prone to becoming outdated] Sources: Voltaic VDIM guide, r/FPSAimTrainer style discussions, YouTube tutorial videos.

| Style | Characteristics | Academic mapping (§1.1 `aim-kinematics-research.md` §6.2) |
|---|---|---|
| **Bardpill (two-stage)** | flick→stop→micro correction, discrete corrective submovements | discrete corrective submovements (primary and corrective velocity peaks are separable, with a clear trough) |
| **Zeonlo (fluid style)** | corrective merged with primary, continuous deceleration, single peak | overlapping submovements (Novak 2002); the deceleration phase is the micro-adjustment |

**Durability assessment**: the style terms (Bardpill/Zeonlo) are **community labels that may disappear as KOLs change**; but the kinematic phenomena they describe (two-stage vs fluid) have academic mappings (submovement theory) — **the phenomena are durable, the labels are prone to becoming outdated**. This is exactly why this system uses academic wording (`two_stage` / `fluid`) rather than community terms in `coach/profiles.py`.

**Controversy**: each style has its own followers in the community, with no consensus on which is better. Academically, Novak 2002 shows overlapping (fluid) movements are more common in fast movements, but **does not falsify the two-stage style** — both are legitimate motor control strategies, depending on the trade-off between precision demands and speed.

### 3.2 Target selection strategy / reaction / causes of overshoot

[Authoritative community consensus + personal experience · unverified · prone to becoming outdated]:

- **1w6ts route planning / cluster farming** [Personal experience · unverified]: target-selection priority strategies summarized by community players (e.g., "near first, then far", "clusters first, then scattered targets"). **No academic validation**; varies with scenario design.
- **Reaction / anticipation training** [Personal experience · unverified]: the community believes reaction speed is trainable, but **the trainability of reaction time has an academic ceiling** (most studies show reaction time training yields small gains with a ceiling).
- **Causes of overshoot/undershoot** [Authoritative community consensus]: the community attributes them to sens too fast / insufficient braking / visual-motor latency. **Partially mapped academically** (§1.1 Fitts' law speed-accuracy trade-off; §6.2 insufficient corrective submovements), but community attributions are often **oversimplified** (e.g., "lower sens by 5-10%" as a universal prescription, ignoring the root cause of force-release asymmetry — see the §4 sensitivity decision framework in `aim-kinematics-research.md`).

**Implications for this system**:
- This content serves **only as the "community view citation" layer of narrator explanations**, marked "unverified/community consensus", and is not used as diagnostic rules (`advice.py` rules use only the §1-§2 academic theories + the §2 gold standard in `aim-kinematics-research.md`).
- **The target_selection / reaction / overshoot metrics are not currently implemented** (they belong to PROGRESS [C] and require target detection); the spec explicitly lists them as follow-up phase 2.

### 3.3 Advanced basis for sensitivity (cm/360) decisions

[Authoritative community consensus + partial biomechanical reasoning · medium durability]:

The general community recommendation is **28-43 cm/360** (aiming.pro), with tracking faster at 20-25, arm flicking ~45, wrist ~24. **Advanced basis** (community + biomechanics, not purely academic):
- **Wrist vs arm force generation**: low sens (high cm/360) relies on large muscle groups (arm) for force, with high fatigue but high control precision; high sens relies on the wrist, faster but with amplified hand tremor. This is **biomechanical common sense** (lever principle + muscle activation), but **"which is optimal" has no hard academic answer** — it depends on individual anatomy, game genre and habits.
- **Sens is an amplifier/attenuator, not a root cause** (already established in `aim-kinematics-research.md` §4): the root cause of loss of braking control is the technical problem of force-release asymmetry; adjusting sens is an auxiliary experiment and **must be verified by retesting**.

**Durability**: biomechanical reasoning (leverage, muscle activation) is **durable**; specific recommended values (28-43) **change with the game/peripheral ecosystem** and belong to the community consensus layer. This system's `meta.cm_per_360` serves only as context (the narrator says "sens 48cm is on the fast side") and is not used as a diagnostic root cause.

---

## 4. Integrated Theory Genealogy Map

```
Motor learning mechanisms (§1)
├── Fitts & Posner three stages [macro behavior]  ←—— revised by ——→  Taylor & Ivry 2012 parallel dual process [micro mechanism]
│                                                       ├── Explicit strategy (goal error, fast, driven by KP/KR)
│                                                       └── Implicit adaptation (aiming error, slow, automatic)
├── Deliberate Practice (Ericsson 1993)
│   └── Training volume ceiling (4hr/2hr/80min) → the progress loop should not encourage excessive practice
└── Contextual Interference (1980s→2024)
    └── Interleaved > blocked (long-term retention; robust in the lab / disputed in applied settings)

Feedback design (§2)
├── KR vs KP taxonomy (Gentile 1972) ──→ this system's three-layer root-cause chain = KR (symptom) + KP (physics)
├── Guidance Hypothesis (Salmoni 1984)
│   └── Overly frequent feedback harms learning → spaced practice in the progress loop + future fading
└── Socratic coaching (cross-domain, no single classic) ──→ theoretical anchor for Form B multi-turn dialogue (increase the share of questions with proficiency)

Aiming practice (§3, easily outdated, kept out of the logic backbone)
├── Voltaic schools (community labels, phenomena have academic mappings) ──→ profiles.py uses academic wording
├── Target selection/reaction/overshoot (unverified) ──→ narrator citation layer, not diagnosis rules
└── Sensitivity decisions (biomechanical reasoning + community values) ──→ meta context, not a root cause

Kinematic foundations (existing, aim-kinematics-research.md §6, cited here)
├── min-jerk / Becker 2020 / SPARC / submovement / Fitts / Schwartze-Rouse 2024
└── → metric design and diagnostic signals → advice.py rules → coach/diagnosis.py root-cause chain population
```

---

## Refuted claims (transparent, all 18, eliminated by adversarial voting, not included in the document body)

deep-research's 3-vote adversarial verification (survival requires ≥2 confirming votes; <2 votes means elimination) eliminated 18 claims. **Full list** (each entry = Chinese summary / vote / reason for exclusion) — this theoretical knowledge does have sources, but did not meet the threshold for the system's foundations:

| # | claim (summary) | Vote | Reason for exclusion |
|---|---|---|---|
| 1 | Explicit strategy perfectly canceling error does not stop implicit adaptation (producing paradoxical drift) | 1-0 | Did not reach the 2-vote threshold; narrow finding, no direct mapping to system diagnosis |
| 2 | Strategy vs adaptation use different error signals (strategy = goal error, adaptation = prediction error) | 1-0 | Did not reach threshold; theoretical mapping (→KR/KP), not an actionable rule |
| 3 | **Monotonic benefit assumption** (practice time is monotonically positively correlated with performance) | 1-0 | Overly strong claim; Macnamara 2014 critique (variance only 14-26%) |
| 4 | Definition of the 4 elements of deliberate practice (design/focus/immediate feedback/repeated correction) | 1-0 | Definitional description, not an actionable rule |
| 5 | **10-year rule** + violin 7410h/5301h/3420h tiers | 0-1 | Overly strong + old data; Ericsson 2019 himself warns against extrapolation |
| 6 | Deliberate practice explains 29% of variance (61% corrected) | 0-1 | Precise percentage is overly strong, highly disputed |
| 7 | Four-way distinction: deliberate vs purposeful vs structured vs naive | 0-2 | Conceptual distinction, not actionable |
| 8 | CI retention effect also holds for implicit learners | 1-0 | Did not reach threshold; CI refinement (§1.3 already includes the main conclusion) |
| 9 | Frequent KR → ignoring kinesthetic feedback | 1-0 | Did not reach threshold; mechanistic refinement of the guidance hypothesis (§2.2) |
| 10 | Reduced/delayed KR → worse during practice but better long-term retention | 0-1 | Directionally supported but did not reach threshold |
| 11 | **Multimodal > unimodal feedback** | **0-3** | **Unanimously refuted**; overly strong claim, contradicted by evidence |
| 12 | **Real-time feedback reduces cognitive overload → enhances learning** | **0-3** | **Unanimously refuted**; conflicts with the guidance hypothesis (real-time is most likely to cause dependency) |
| 13 | Pluralistic skill training communication model (Otte, coach as facilitator) | 1-0 | Did not reach threshold; coaching-science model, can be referenced for Form B multi-turn |
| 14 | novice: KR + prescriptive KP > KR alone | 0-1 | Directionally supported but did not reach threshold |
| 15 | descriptive KP < KR alone (KP content is the key) | 0-0 | No consensus reached; KP design (descriptive vs prescriptive) is unsettled |
| 16 | Augmented feedback constrains perceptual-motor workspace search | 0-1 | Theoretical framework, not actionable |
| 17 | motor-neuron CV 10-25% (physiological root of speed-accuracy) | 1-2 | Did not reach threshold; physiological detail, far from application |
| 18 | Fitts's Law is a derived prediction of signal-dependent noise | 1-0 | Did not reach threshold; theoretical derivation (§1.6 already includes the min-jerk derivation) |

> **Lesson**: In feedback theory, "more / real-time / multimodal feedback is always better" (#11/#12) is an overly strong claim and was unanimously refuted — the system **does not assume "more feedback = better" by default**. Ericsson's strong claims (#3/#5/#6) were also eliminated — deliberate practice is useful, but "the more the better / 10 years / precise variance" is overly strong. System design is based only on the surviving §1-§2 academic foundations.

---

## 5. Summary Table of Sources and Durability

| Theory | Source tier | Durability | Disputes | System use |
|---|---|---|---|---|
| Fitts & Posner three stages | [Academic · peer-reviewed] | Durable foundation | Dual-process model challenges the serial view | Coarse user tiering (cognitive/associative/autonomous) |
| Taylor & Ivry 2012 parallel dual process | [Academic · peer-reviewed] (PMC4330992) | Durable foundation (reinforced 2015) | Serial vs parallel | Cautious progress attribution, feedback layer design |
| Ericsson 1993 training volume ceiling | [Academic · peer-reviewed] (Psych Review, 10k+ citations) | Durable foundation | Macnamara criticizes "importance," not the "ceiling" | Progress loop does not over-encourage practice volume |
| Contextual Interference | [Academic · peer-reviewed] (CogSci 2020 + 2024 meta-analysis) | Core is robust, applied extrapolation disputed | Strong in lab / weak in applied settings | Training sequencing (interleaving multiple scenarios) |
| KR vs KP (Gentile 1972) | [Academic · peer-reviewed] | Durable foundation (50+ year classic, no critiques) | None (the application layer debates descriptive vs prescriptive) | Three-layer root-cause chain = KR+KP |
| Guidance Hypothesis (Salmoni 1984) | [Academic · peer-reviewed] | Durable foundation (40+ years, continuously cited) | Marschall 2007 critiques magnitude, not existence | Feedback frequency/fading design |
| Socratic coaching | [Cross-domain · no single classic] | Medium durability (philosophy is durable, sports coaching paradigms are scattered) | Direct telling vs question-guided | Form B multi-turn dialogue anchor |
| Voltaic schools | [Authoritative community consensus] | Labels easily outdated, phenomena durable | No consensus between the two schools | profiles.py uses academic wording |
| Target selection/reaction/overshoot | [Personal experience · unverified] | Easily outdated | No academic verification | narrator citation layer |
| Sensitivity decisions | [Community consensus + biomechanics] | Values easily outdated, principles durable | No consensus | meta context |

---

## 6. Sources

### Academic (peer-reviewed)

- **Taylor & Ivry 2012** "The role of strategies in motor learning," *Annals NY Acad Sci* 1251:1-12: [PMC4330992](https://pmc.ncbi.nlm.nih.gov/articles/PMC4330992/) · [Ivry Lab PDF](https://ivrylab.berkeley.edu/files/organized_pubs_pdfs/2012_taylor_ivryannals_of_the_.pdf) · DOI 10.1111/j.1749-6632.2011.06430.x
  - Reinforcement: McDougle, Bond & Taylor 2015, *J Neurophysiol* (explicit/implicit fast/slow process)
- **Ericsson, Krampe & Tesch-Römer 1993** "The Role of Deliberate Practice in the Acquisition of Expert Performance," *Psychological Review* 100:363-406: [NYTimes PDF](https://graphics8.nytimes.com/images/blogs/freakonomics/pdf/DeliberatePractice(PsychologicalReview).pdf)
  - Critique: Macnamara, Hambrick & Oswald 2014, *Psychological Science* (deliberate practice explains 14-26% of variance)
  - Rebuttal: Ericsson 2019, *Frontiers in Psychology*: [doi.org/10.3389/fpsyg.2019.02396](https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2019.02396/full)
  - Overtraining corroboration: Meeusen 2013 ECSS/ACSM consensus; Kreher & Schwartz 2012 [PMC review](https://pmc.ncbi.nlm.nih.gov/articles/PMC3295983/)
- **Schorn & Knowlton 2021** (CogSci 2020 → *Memory & Cognition* 49:1436-1452): [CogSci 2020 PDF](https://cognitivesciencesociety.org/cogsci20/papers/0469/0469.pdf) · DOI 10.3758/s13421-021-01168-z
  - Applied-setting dispute: Czyż et al. 2024 *Scientific Reports* [PMC11237090](https://pmc.ncbi.nlm.nih.gov/articles/PMC11237090/); Ammar et al. 2023 *ScienceDirect*
- **Gentile 1972** "A Working Model of Skill Acquisition," *Quest* 17(1):3-23 (origin of the KR/KP taxonomy)
  - Review: [PMC8681883](https://pmc.ncbi.nlm.nih.gov/articles/PMC8681883/)
- **Salmoni, Schmidt & Walter 1984** "Knowledge of results and motor learning: A review and critical reappraisal," *Canadian J Psychology* 38(3):225-260: [PubMed 6399752](https://pubmed.ncbi.nlm.nih.gov/6399752/)
  - Review: [PMC1780106](https://pmc.ncbi.nlm.nih.gov/articles/PMC1780106/)
  - Critique (magnitude, not existence): Marschall, Bund & Wiemeyer 2007, *Bewegung und Training*
- **Fitts & Posner 1967** *Human Performance* (classic origin of the three-stage model)
- Harris & Wolpert 1998 "Signal-dependent noise determines motor planning," *Nature* 394:780-784 (min-jerk is a derived consequence, not a CNS organizing principle; minimizing endpoint variance under signal-dependent noise) — theoretical deepening supplementing `aim-kinematics-research.md` §6.1

### Community consensus (easily outdated, labeled)

- [Voltaic VDIM Guide](https://www.youtube.com/watch?v=pOSQt1UEybM) (schools / clean lines)
- [r/FPSAimTrainer](https://www.reddit.com/r/FPSAimTrainer/) (causes of target selection / overshoot)
- [Aiming.Pro – Best Sensitivity](https://aiming.pro/best-sensitivity-for-aiming) (cm/360 recommendations)
- See `aim-kinematics-research.md` §7 community consensus sources for details

### Personal experience/videos (weakest sources, unverified)

- YouTube aiming tutorial videos (Fluidity Ep.6, Give me 12 Minutes, Aim Basics #13, etc.) — see `aim-kinematics-research.md` §7
