# Aim Community Frontier (Deep Research, 2026-06-29; Raw Input supplement 2026-07-29)

> **Research batch: original deep research cut off 2026-06-29; Raw Input community classics supplement added 2026-07-29. Status: time-sensitive reference.** This document must not be used as a source of truth for product scope, architecture, metric definitions or diagnostic rules; it may only be used for Coach explanation copy, profile labels and prescription rationales. Player rankings, seasons, products or community rules must be re-verified before use.
>
> Second round of deep research, focused on the **community frontier** (academia does not study KovaaK's/aim trainer consumer products; the actual aim frontier lives in the community). 5-angle fan-out → 12-source fetch → 35 claims → 25 adversarial verifications → **6 survived** + 19 refuted (listed transparently).
> 94 agents / 1.69M tokens / ~44 min. Hit 429 rate limiting and some verifications failed, but all 6 surviving claims were confirmed by voting + multiple sources.
> **Key property**: community content is **time-sensitive** (Voltaic season labels, Celestial counts and top-player rankings all shift), and sources are mainly forums/videos (academic peer review is almost entirely absent). This document only provides research input; only uses explicitly granted by an individual Knowledge Registry entry may enter Provider Coach expression. It cannot automatically become a basis for profile facts, diagnostic rules, physical mechanisms, default dosages, scenario prescriptions or Training Plan writes.

## Source Grading (carried over)

[Authoritative community consensus] (large-scale communities such as Voltaic) > [Personal experience/video] (marked "unverified"). Community content mostly falls into these two categories — durability is generally lower than academic theory; label it clearly.

## Relationship to Existing Foundations

- `aim-kinematics-research.md` §3-5: already covers Voltaic schools/scenario prescriptions/sensitivity basics (2026-06-28)
- `coach-theory-foundation.md` §3: community layer marked "prone to becoming outdated"
- This document adds **the latest 2024-2025 community developments** (S5 taxonomy / top players / static clicking three steps, etc.)

---

## §1 Community Consensus (6 survived)

### §1.1 Voltaic Season 5 taxonomy: 3 pillars × 3 subcategories = 9 (including the new third "hybrid" subcategory)
**claim**: S5 standardizes mouse aiming into 3 major categories (clicking / tracking / switching), each split into 3 subcategories, and **adds a third "hybrid" subcategory** (linear=clicking, control=tracking, stability=switching) bridging the traditional subcategories — expanding from the earlier 2 per category (6 total) to 9.
- Full mapping: clicking = dynamic/static/linear; tracking = precise/control/reactive; switching = stability/evasive/speed
- **Sources** [Authoritative community consensus]: Voltaic official S5 blog, r/Voltaic S5 benchmarks, KovaaK's S5 focus playlists
- **Durability**: high (Voltaic's current official taxonomy, stable during S5)
- **System implications**: Provider Coach may use this taxonomy (clicking/tracking/switching + subcategories) within Registry boundaries; profile labels can be aligned

### §1.2 Three pillars + color coding (red/blue/purple)
**claim**: The community-consensus aim skill taxonomy is three pillars (clicking / tracking / target-switching), and Voltaic Weakness-Specific Routines 2.0 is color-coded throughout (red=clicking, blue=tracking, purple=switching). S5 (2024-2025) still uses it, uncontested.
- **Sources** [Authoritative community consensus]: r/Voltaic, Scribd PDF, Voltaic blog S5 announcement
- **Durability**: high (uncontested, still used in S5). Minority dissent: treating "Movement Aiming" as a fourth pillar
- **System implications**: UI / Provider Coach may use the color convention; the three pillars are the community's common vocabulary

### §1.3 Top-player sub-skill differentiation: smoothness/stability vs explosive-speed/reactive rarely peak together
**claim**: The Celestial-level world #1 Voltaic precise-tracking record holder (VT Matty / 'Corporate Serf') describes himself as a smoothness/stability-type player and **explicitly names static clicking as a weakness**. This supports "smoothness/stability aiming vs explosive-speed/reactive aiming are different sub-skills that rarely peak together."
- **Sources** [Personal experience/video]: Corporate Serf YouTube "How to Rank Up in Voltaic"
- **Durability**: medium (single-sample self-report + corroborated by Voltaic category ordering)
- **System implications**: profiles can be split into subtypes (smoothness type vs speed type); explains why it is normal for a user to be strong in some categories and weak in others (no forcing all-roundedness)

### §1.4 Top tracking player list as of mid-2025
**claim** (as of 2025-05, list edited by Corporate Serf, not an official ranking): VT Matty #1 tracking; VT Clover (#2) and Azer Plus (#3) are the only two S5 tracking Celestial Completes; only four people in S4 tracking (Likey, Juicer, etc.).
- **Sources** [Personal experience/video]: Corporate Serf tracking top list YouTube
- **Durability**: low-medium (editorial opinion, not an official ranking; Celestial counts are verifiable but S5 beta is in flux)
- **System implications**: for reference (benchmarking against top players), **not used in logic**; re-review periodically (rank/season changes)

### §1.5 Voltaic's three parallel benchmark tracks
**claim**: Voltaic currently maintains three parallel benchmarks: KovaaK's S5 (flagship), Aimlabs S3 (free secondary), Valorant S1 (game-specific).
- **Sources** [Authoritative community consensus]: app.voltaic.gg/leaderboards (primary source verbatim), Voltaic blog, r/Voltaic
- **Durability**: high (S5 current through mid-2026, no evidence of S6 or track retirement)
- **System implications**: meta context (which track the user runs); note the track when benchmarking against top players

### §1.6 Classic static clicking three steps: big flick → micro-correction → hit-confirm
**claim**: Classic Voltaic static clicking technique breaks each target engagement into three steps: **big flick (arm-driven) → micro-correction (fingertips/wrist) → hit-confirm (click only after the correction lands)**. Micro-correction is the precision key that separates clean vs sloppy.
- **Sources** [Authoritative community consensus]: Voltaic VDIM guide, r/FPSAimTrainer "Proper Static Clicking Form", multiple instructional videos (stable 2022-2026)
- **Durability**: high (stable in teaching for years, not superseded)
- **Dissent**: a minority "one-flick purity" school (HnA scenarios); mainstream consensus is that micro-correction is expected, and only **excessive repeated correction** is a flaw. The community operationalizes "clean vs sloppy" as "one decisive correction vs repeated jitter"
- **System implications**: **directly echoes the corrective submovement in the academic `coach-theory-foundation.md`** — community "micro-correction" = academic "corrective submovement". Provider Coach's technical explanations and prescription rationales may use these three steps; the `two_stage` profile (discrete corrective) has a community counterpart

---

## §2 Community Experience Supplement (19 items, theoretical re-review: retained)

> **Methodology correction (2026-06-29)**: Community content cannot be held strictly to academic standards (peer review / multi-source cross-checking / 2-3 adversarial votes) — the community is inherently forums/videos/personal experience, and its sources are naturally weak. Community content should be judged by **theoretical consistency**: **conflicts** with the academic foundation (`coach-theory-foundation.md` / `aim-kinematics-research.md`) **→ exclude**; **no conflict → retain** (marked community experience/unverified) and enter as Registry candidate material. deep-research's default "elimination by source form (single source/time-sensitive/fewer than 2 votes)" is **too strict** for the community and would crudely exclude valuable practical experience — a theoretical re-review is used here instead.

deep-research's adversarial voting eliminated 19 community claims (most only for **source-form** reasons such as "single source/time-sensitive/fewer than 2 votes"). **Theoretical re-review found: none of the 19 conflicts with the academic foundation** — they are community training methods/techniques/configurations/assessment methods that **complement** academia (more specific, not denying academia). Therefore **all are retained** as community experience material (source grade labeled, available to Provider Coach according to Registry-reviewed uses, **not used in diagnostic rules** — diagnosis uses only the academic foundation):

| # | claim (summary) | Relationship to academia | Retained role |
|---|---|---|---|
| 1 | mattyow #1 S5 1312 + rank list | Fact (no theoretical conflict) | Time-sensitive reference, Coach benchmarking |
| 2 | harmonic mean ranking + ≥1 point per subcategory | Voltaic mechanism design | Confirmed in v0; community mechanism fact |
| 3 | Corporate Serf 3305 runs/55h on a single scenario | In tension with CI but does not refute it (blocked practice also improves, interleaving is better) | Individual case, marked "single-scenario works but CI is better" |
| 4 | VDIM two-day-per-category | **Consistent** with CI (interleaving across days) | Training scheduling experience |
| 5 | tracking reactivity spectrum (7 levels) | Taxonomy refinement, no conflict | Community taxonomy |
| 6 | tracking assessment 3 compound categories | Assessment method, no conflict | Community assessment |
| 7 | S5 consolidate 3 + hybrid | Consistent with §1.1 | Already in §1.1 |
| 8 | S5 dynamic vs linear clicking | Subcategory distinction, no conflict | Community taxonomy |
| 9 | bardozz method + 65-80cm static | Sens values (no conflict with sens-as-amplifier) | Community numeric advice |
| 10 | underflicking dominant in 2025 | **Consistent** with submovement (undershoot then correct = corrective strategy) | Community technique |
| 11 | tracking learning order precise→...→switching | Progressive training, no conflict | Personal training theory |
| 12 | weakness-specific routines split into difficulty tiers | Training design, no conflict | Community design |
| 13 | VDIM static playlist sub-skill progression | Training design, no conflict | Community design |
| 14 | VDIM accuracy 90% ceiling/floor | **Consistent** with the guidance hypothesis (self-adjusting difficulty, not chasing immediate performance) | Community self-adjustment method |
| 15 | deceleration/tension VDIM sub-skill (Pokeball) | **Consistent** with Becker's deceleration-phase focus | Community technique (echoes academia) |
| 16 | FOV 103+ leaderboard requirement | Rule fact, no conflict | Community rule |
| 17 | stair-stepping progression | Training design, no conflict | Personal method |
| 18 | S5 strafe scenarios (bounce aim) | New scenario type, no conflict | New community practice |
| 19 | 4 scenarios most weighted for tracking | Assessment method, no conflict | Community assessment |

**Conclusion**: all 19 items are retained as community experience material. They are not academically validated (weak sources), but **do not conflict with academia** — they are the community's **concrete practice layer** on top of academia. Provider Coach may cite them according to Registry-reviewed uses (marked "community experience/unverified"); diagnostic rules still use only the academic foundation.

> **Exclusion rule**: community content is excluded by theoretical refutation only when it **conflicts with academia** (e.g., denying Fitts' law, claiming "more feedback is always better", or other claims academically disproven). None of the 19 items this round fall into this case — hence zero exclusions.

---

## Community Practical Handbook (how to train — recovering context discarded by deep-research)

> §1/§2 above are claim-level summaries (deep-research synth output, generic). This section recovers the **concrete actionable content** captured during the fetch stage — how the community actually trains, which configurations, which technical key points. This is **practical material** that, after Registry review, may be used for Provider Coach explanations or training rationales.
> Sources: multiple r/FPSAimTrainer posts (Proper Static Clicking Form / how to improve / critique / tension management), Voltaic VDIM guide (Scribd/YouTube, Lowgravity56), Voltaic sensitivity chart (X/Twitter + r/Voltaic).

### Static clicking technique

Concrete technique from community consensus (aggregated across multiple posts):
- **Two-stage motion**: fast flick (arm-driven) → slow micro-correction (wrist/fingertips). **Practice the two motions separately until automatic** first, then combine them
- **Micro with wrist/fingertips** (fine motor) — the arm only gets you into position, the wrist does the fine correction; do not flick with the arm again
- **Click timing**: click only after the micro-correction lands (hit-confirm); **do not click while flicking**
- **Smoothness**: practice it like tracking — approach fast, land slow, then click, smooth throughout ("it's just the same as tracking — speed up to the target quickly then slow down and click, all done smoothly")
- **Lower sens helps micro**: lower sens → smoother stop + faster microing (40+ cm/360 recommended for static, see the configuration section)
- **Tension**: proper form naturally lowers tension over time — not forced relaxation; when the technique is right, tension drops naturally ("focus on proper technique will lower tension over time")
- **School disagreement**: underflick school (undershoot then correct up) vs overflick school (overshoot then pull back) — debated in the community; the mainstream is "get into position + micro-correct", and underflicking is a common practice method
- **Common mistakes**: poor flick preparation + excessive smoothness masking large undershoots ("overly smooth to mask underflicks that miss by large margins")

### VDIM (Voltaic Daily Improvement Method) Training Orchestration

A structured training method created by Lowgravity56 (VT member):
- **Isolate one technique per day**: each day one playlist focuses on one category (clicking/tracking/switching by day), no mixing
- **Playlist structure**: 6-7 playlists (rotated by day), each containing multiple scenarios, **progressing** by sub-skill (fingertip micro-corrections → precision off wide flicks → reactive/unplanned flicking → cluster-speed bursting → benchmark-specific multishot)
- **Skill tiers**: Initiate → Intermediate → Advanced → Advanced Plus, choose a tier by level
- **Purpose**: isolate techniques to build proper mechanics and improve benchmark scores
- **Platforms**: KovaaK's (primary) + Aimlabs (adapted version)
- **Philosophy**: **proactive** (proactively shore up weaknesses, training them before they show up) vs weakness-specific (reactively fixing weaknesses that have already shown up) — VDIM belongs to the proactive school

### Community-Recommended Settings (cm/360)

Voltaic sensitivity chart ([official X/Twitter](https://x.com/VoltaicAim/status/1561917098745630720)) + community consensus:

| Category | Recommended cm/360 | Reason |
|---|---|---|
| static clicking | **40+** | Slow, precise, stable micro |
| dynamic clicking / tracking | **30-** | Fast, reactive |
| General optimum | **28-43** | Balanced (aiming.pro) |

**Boundary**: sens is an amplifier/reducer, **not a root cause**. The community's "force-release asymmetry" can serve as a candidate explanation for braking problems or as a single-variable experiment direction, but cannot be treated as a known root cause; adjusting sens can likewise only be a reversible experiment, and **must be verified by retesting**.

> This specific content may enter Provider Coach explanations or training rationales according to the Registry's reviewed usage, but **does not enter diagnostic rules** (the territory of the academic foundation).

---

### Scenario Design Philosophy (What Each Scenario Trains)

Core community idea: **KovaaK's is essentially pattern learning** — each scenario has a unique target pattern and requires a specific method to score high. It is not about "clicking fast", but about "learning this scenario's pattern" (neural/muscle memory of a specific pattern).

What classic scenarios train (community consensus + S5 classification):

| Scenario | Category (S5) | What it trains |
|---|---|---|
| 1w4ts / 1w6ts | static clicking (multishot) | Multi-target static + route planning (cluster farming) |
| Pasu | dynamic clicking | Flick + click after target pop (complete acceleration→deceleration cycle) |
| Multiclick | static clicking | Landing precision + micro correction (dense small targets) |
| Pokeball | static clicking (fire-held) | **Deceleration/tension release** — holding fire to train landing deceleration (echoes the academic focus on the deceleration phase) |
| Tile Frenzy | static clicking (speed) | Fundamentals + speed/force |
| linetrace | path efficiency | Straight-line flicks (targeted work when path_efficiency is low) |

Voltaic Routines 2.0 weakness framework: smoothness / precision / speed / static / reactivity — choose scenarios by weakness.

### Expert Methods (Corporate Serf, etc.)

Training methods of Corporate Serf (Celestial level, world #1 in Voltaic precise tracking) (widely cited in the community):
- **structured progression**: tiered by rank (Novice→Expert→Master), strictly following the progression order up to Masters before expanding to others
- **click vs hold separation**: train clicking scenarios (flick+click) separately from smoothness/dynamic (sustained)
- **5-10 runs/scenario/session**: 5-10 runs per scenario, daily practice (Corporate Serf self-reports an extreme case of 3305 runs/55h on a single scenario to reach the peak, but **that is an outlier**; the norm is a sustained 5-10 runs/session)
- **Smoothness prioritized early**: smoothness drills (horizontal/vertical smoothness) come early in the progression
- **Personal Best (PB) Method**: grind PBs — keep grinding a single scenario until breaking through a plateau
- **Underflick practice**: deliberately undershoot and then correct, training corrective submovement speed (echoes academic submovement theory)

> These may enter Provider Coach explanations or training rationales according to the Registry's reviewed usage, but do not enter diagnostic rules.

---

## Raw Input Community Classics Supplement (2023-2025; added 2026-07-29)

> **Inclusion rule**: aiming-specific knowledge is mainly produced by the community. Community classics are not discarded because of a single author, video format, lack of peer review or the existence of school-of-thought disagreements; as long as they do not clearly conflict with the existing motor-control foundation, the author, date, applicable conditions, specific numbers and disagreements are kept in full. Evidence levels constrain how Coach cites content and whether it can drive runtime actions; they do not decide whether such content deserves to enter the community knowledge layer.

### Nine Sources and Their Knowledge Positioning

| Article | Author / Date | Internalized community knowledge | Usage boundary |
|---|---|---|---|
| [Friction: the most impactful variable in your setup](https://rawinput.net/resources/padsnskates) | immie / 2025-11-29 | static/dynamic friction, stopping behavior, surface wear and pad/skate combinations jointly shape the feel | Peripherals serve as user-reported context and reversible experiments; specific products, number of skates and lifespan remain the author's experience |
| [You will NEVER find your PERFECT Sensitivity](https://rawinput.net/resources/perfect-sensitivity) | Keeah / 2025-10-07 | There is no single perfect sensitivity independent of task and technique; cm/360 is the common unit of communication; high vs low sens trades off agility/stability | The specific `30-80 cm/360` and muscle-group claims are kept as the author's views, not upgraded to system default ranges or physical facts |
| [How to Aim Train for TacFPS](https://rawinput.net/resources/linear) | MattyOW / 2025-01-24 | linear clicking differs from evasive dynamic; in readable motion, leading, click timing and trailing micro can be combined | Usable as taxonomy, cues and future exact-scenario candidates; do not claim TacFPS crosshair placement or in-game transfer directly from trainer traces |
| [What's the best way to flick?](https://rawinput.net/resources/flick) | pinguefy / Viscose / 2024-08-26 | active lock, pad pressure, finger drag, mouse lift and tension release are different strategies the community discusses for flick braking | Schools and author preferences are kept in full; can only be discussed via user self-report and single-variable experiments, body strategy cannot be auto-identified from kinematics |
| [Does mouse grip actually matter?](https://rawinput.net/resources/mousegrips) | Viscose / 2024-05-13 | palm/claw/fingertip are descriptive categories; real grip varies with task; comfort, fit and pain take priority over imitating a standard posture | Usable for non-prescriptive explanations and safety questions; never write grip, muscle-group contribution or pain as a deterministic profile fact |
| [How Score Farming can help your aim](https://rawinput.net/resources/scorefarm) | MattyOW / 2024-04-21 | score farming, cheesing, technique optimization and general training are not the same goal; FOV, sens, edge tracking and pattern learning may all be within-rules strategies | First clarify the user's goal and keep version/rule context; the author's specific score-farming strategies do not automatically become defaults for transfer training |
| [Did being top 10 in aim trainers help me in-game?](https://rawinput.net/resources/topten) | Viscose / 2024-02-21 | raw mouse control is layered separately from game-specific skill; trainer conditions should be chosen from the main game's recurring movements; lopsided skills and specialization choices affect the transfer experience | The author's long-term case and `20%` time recommendation are kept in full; main-game transfer still requires independent evidence, and the case is not rewritten as a causal law |
| [Muscle memory is a myth (kinda)](https://rawinput.net/resources/muscle-memory) | Viscose / 2024-01-30 | The community's muscle-memory view of aiming is closer to adaptable fine control than to memorizing fixed physical distances; sens can become a variation tool in training | Experiments mentioned in the article without links are kept pending tracing of the original source; the community interpretation is usable, academic mechanisms cite the existing theory foundation |
| [Is mouse accel actually an aiming cheat code?](https://rawinput.net/resources/mouse-accel) | Viscose / 2023-11-21 | An acceleration curve simultaneously changes the input mapping across different speed ranges; it may bring immediate gains, learning costs, adaptation and motivation changes | Keep the author's long-term usage and quitting experience; record as input-configuration context and reversible experiments, not generalized as must-enable or must-disable |

### Internalized Theme 1: Settings Are Not the Answer, but Context for Technique and Task

- **surface stack**: mousepad material/firmness, static friction, dynamic friction, stopping behavior, wear, and skate material and coverage together make up the actual surface conditions; the same pad name cannot stand for a friction state that is unchanged over time.
- **sensitivity**: sens is not a single answer measured once, but a tool that affects agility, stability, usable movement amplitude and training exposure. Different sens recommendations and ranges can all be kept as community practice, but must carry the author, task and date.
- **input mapping**: mouse acceleration is not simply high/low sens, but a mapping that changes with input speed; when comparing Runs, if the user reports changing the curve, it should be treated as a changed variable.
- **grip**: palm/claw/fingertip describe contact and the degrees of freedom of finger movement, not three fixed correct postures. Natural variation, comfort and freedom from pain take priority; never force a fixed hand shape to chase a label.

When used by the system, the above is first and foremost intake context, alternative explanations and single-variable experiment material. The existing TeachingSession `changed_variable`, execution confirmation and matched/near-transfer retest are sufficient to carry experiments; there is no need to build a separate peripheral profile or settings store.

### Internalized Theme 2: Community Technique Includes Multiple Legitimate Strategies

- **Flick braking** is not a single action: active locking, pressing down on the pad, dragging fingers on the pad, lifting the mouse and releasing tension mid-motion are all strategies that actually exist in the community; authors' rankings of their merits are kept together with expert cases, rather than being trimmed down to a single standard action.
- **linear clicking** singles out stable, readable straight-line motion, shot timing and leading, filling in strategy differences within dynamic clicking. Leading is not random guessing: whether it is reasonable depends on motion predictability, target viability, landing point and outcome.
- **trailing micro** describes the community phenomenon of the crosshair persistently landing behind the target's motion and chasing it; it can become an observation term and cue, but main-game crosshair placement, peek semantics and player intent still require main-game evidence.

When used by the system, technique strategies may enter Provider Coach explanations, candidate hypotheses or user-chosen cues only when a single Registry entry explicitly authorizes it; they do not automatically form prescription rationales, default doses, scenario selections or plan writes. Physical execution, intent and merit cannot be automatically determined from Raw Input or ordinary video alone.

### Internalized Theme 3: First Distinguish What the User Is Actually Optimizing

Three Raw Input training-philosophy pieces together show that at least the following must be distinguished:

1. **benchmark / leaderboard score**: allows studying within-rules FOV, sens, edge tracking, pattern, reset and threshold strategies;
2. **aim-trainer technique**: focuses on the movements, reading, pacing, stability and repeatable execution the scenario demands;
3. **main-game transfer**: chooses practice conditions from movements that recur in the main game, and trains and validates game knowledge, weapons, movement, maps and decision-making independently.

The same practice may be effective for one goal and ineffective for another. Coach intake should first clarify the training goal, then explain why benchmark performance, motor learning and main-game transfer cannot pass themselves off as one another. Personal time ratios, PB methods and score-farming workflows are kept in full as community practice, but do not become general-purpose doses.

---

## §3 Open Questions (theoretically anchored but unresolved)

1. **Voltaic official ranking method** (harmonic vs arithmetic vs geometric mean + per-subcategory minimum score threshold) — requires the voltaic.gg/about documentation directly
2. **Top player cm/360 / DPI / sens trends** (by subcategory) — no verifiable benchmark survives
3. **S5 hybrid subcategory (linear/control/stability) scenario design** — what does it train that adjacent subcategories don't? Unverified
4. **VDIM structure / plateau-breaking methods** (two-day-per-category, accuracy ceiling/floor) — unverified; requires targeted direct-source research

---

## §4 Summary Guidance for the System

1. **Community content is research input only**. Only the explicit `supported_uses` of an individual Registry entry may enter Provider Coach; it does not automatically flow into the profile, diagnostic rules, body mechanics, default dosage, scenario prescriptions or Training Plan writes. Community content shifts with versions/KOLs and goes stale easily; the diagnostic foundation uses academic research (`coach-theory-foundation.md`).
2. **Community vocabulary usable directly**: the three pillars (clicking/tracking/switching) + colors, the three steps of static clicking (big flick → micro → confirm), the smoothness vs speed subtypes.
3. **Community ↔ academic correspondence**: community "micro-correction" = academic "corrective submovement" (§1.6 ↔ `coach-theory-foundation.md` §1.7); this is one of the few points where community experience has an academic foundation, and Provider Coach may cite both layers together within Registry boundaries.
4. **Periodically re-review time-sensitive content**: top player names/rank/S5 season/energy numbers (§1.4, etc.) change with versions; the system does not hardcode them, and Provider Coach annotates citations with a timestamp such as "as of 2025-05".
5. **Specific numbers/ranks/methodologies that have been refuted, are disputed, or were proposed by only a single author are still fully archived**; when citing them, include the author, date, applicable conditions, and disagreements or counter-evidence, and do not present them as unconditional default recommendations.

---

## §5 Sources (tiered)

**[Authoritative community consensus]**:
- Voltaic official: [blog.voltaic.gg](https://blog.voltaic.gg) (S5 announcement), [app.voltaic.gg/benchmarks](https://app.voltaic.gg/benchmarks), [app.voltaic.gg/leaderboards](https://app.voltaic.gg/leaderboards)
- r/Voltaic: [Season 5 KovaaK's Benchmarks](https://www.reddit.com/r/Voltaic/comments/1hlqgeq/voltaic_season_5_kovaaks_benchmarks/), [Weakness-Specific Routines 2.0](https://www.reddit.com/r/Voltaic/comments/mmb22c/issuespecific_routines_20/)
- KovaaK's S5 focus playlists (kovaaks.com)
- Weakness-Specific Routines 2.0 (Scribd PDF mirror)

**[Personal experience/videos]** (marked unverified):
- Corporate Serf YouTube: [How to Rank Up in Voltaic](https://www.youtube.com/watch?v=VzNA36hmN1Y), [tracking top list](https://www.youtube.com/watch?v=8Qjrl4hsnSQ)
- Nine author-level Raw Input community classics: see the "Raw Input community classics supplement" source table (immie, Keeah, MattyOW, pinguefy, Viscose, 2023-2025)
- r/FPSAimTrainer (Proper Static Clicking Form and other discussions)
- KovaaK's Steam discussions
- Multiple instructional videos (Voltaic Static Clicking Guide, micro-adjusting, etc.)

(Academic peer review is **almost entirely absent** at the community frontier — this is the very nature of community content, and also why source tiers must be labeled + content goes stale easily)
