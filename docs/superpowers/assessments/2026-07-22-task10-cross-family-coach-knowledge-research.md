# Task 10R Cross-family Coach Knowledge Research

> Status: research assessment completed on 2026-07-22. This document is the evidence input and coverage audit for Task 10; it is not the runtime Knowledge Registry, product scope, or analyzer implementation contract. Product scope is still governed by `docs/PRD.md`, and stable data boundaries are still governed by `docs/ARCHITECTURE.md` and the active Complete Coach spec.

## 1. Conclusion

The old `knowledge/coach/registry.v1.json` is insufficient to directly support a release-grade Coach for dynamic clicking, continuous tracking and target switching. The problem is not just a small number of entries; three layers are missing at the same time:

1. **Missing observation coverage**: dynamic clicking, switching, `reading` and `confirmation` have no formal entries; tracking has only early aggregate/error/mismatch definitions and lacks the conditional interpretations Task 8 needs for lag/gain/change response/correction/coherence/phase, etc.
2. **Missing prescription contract**: the existing entry shape has no separate fields for quality prerequisite, expected direction, dose guardrail, matched retest and near-transfer retest.
3. **Mixed evidence layers**: the product contract can define metrics, community coaches can provide observation vocabulary and cues, and motor-control research can constrain mechanisms and validation; none of the three can substitute for another.

After this round of research, the evidence is sufficient to support a **conservative minimal knowledge system for initial release**, but it does not support absolute thresholds, physical root causes, eye-movement/attention facts, universal training durations or guarantees of transfer to the main game. The Task 10 implementation should write these limits into the schema and into every active entry, rather than relying on prompt reminders.

## 2. Research Method and Evidence Levels

This round uses four classes of evidence separately:

| Level | What it can answer | What it cannot answer |
|---|---|---|
| product contract / current code | What the system actually observed, how metrics are defined, when they are unavailable | Why a person acts this way, which training is guaranteed to work |
| academic peer-reviewed | General motor-control mechanisms, measurement limits, feedback/practice/transfer principles | The sole meaning of FPS community terms, KovaaK-specific absolute thresholds |
| official/community coach | How real coaches observe, name, give cues, break down drills and arrange follow-up | Medical facts, proven causation, universal dosage and transfer guarantees |
| anecdotal/personal | Candidate patterns, testable hypotheses, scenario usage clues | deterministic diagnosis, severity, profile fact |

Community experience is not low-value noise. It is currently the richest source of aiming-specific observation vocabulary and teaching cues; but every item must retain its author, date, applicable scenarios, disagreements and a `community_organization | coach_first_party | community_consensus | personal_experience_unverified` label. A single author's or organization's self-description cannot be automatically upgraded to community consensus.

## 3. Current Observability Boundaries

### 3.1 Can form formal facts

- canonical challenge time and source coverage;
- Raw Input `dx/dy/buttons/timestamp` and the derived movement timing, speed, acceleration, path, direction reversal, correction/submovement and SPARC;
- the aim point at the fixed viewport center in normal KovaaK footage; decorative crosshair graphics must not be re-detected;
- target center, visible radius/hitbox proxy, track identity, visibility, occlusion/re-entry, direction change and confidence obtained from local MP4 preprocessing;
- shot/hit/outcome events, and OutcomeAssociation as `directly_observed | validated_aligned | inferred | unavailable`;
- normalized configuration, kill/outcome timeline and aggregate facts from Stats/Performance;
- the complete ProcessedEventTable, MetricRecord, EvidenceSegment and safe derived SignalWindow of each analyzer.

### 3.2 Currently cannot form formal facts

- the player's gaze position, saccades, peripheral vision use, or whether animations were seen clearly;
- muscle activation, grip force, joint motion, wrist/arm/finger contribution and body tension;
- the player's subjective intent, confidence, attentional focus, prediction strategy or "which target they meant to pick";
- the correct target priority in Workshop scenarios without explicit rules;
- main-game character animation semantics, cover/map constraints, weapon projectile speed/recoil and the player's own movement;
- per-shot-target ground truth derived from low-frequency `.perf` aggregates;
- healthy lines, absolute good/bad thresholds and cross-setting pixel comparisons without a calibration dataset.

### 3.3 Quality Gate

Any target-relative claim requires at least:

- canonical time/alignment available;
- visual producer profile manually reviewed, runtime visual domain compatible;
- center/radius/identity/re-entry/coverage meeting the threshold of the corresponding metric family;
- claims requiring outcome have a directly observed or validated-aligned OutcomeAssociation;
- predictable mechanism claims additionally have segment-level MotionPredictabilityEvidence;
- occlusion, frame gaps, identity crossings, results UI and low-confidence segments are excluded or explicitly marked limited.

## 4. Common Teaching Structure of Real Coaches

Coaches have no unified license or standard curriculum. The only common parts directly supported by public pages are:

```text
intake / goal
  -> benchmark, live observation or VOD assessment
  -> personalized plan / advice
  -> follow-up, adjustment and recap
```

Evidence:

- [Voltaic Amped](https://voltaic.gg/coaching) (Voltaic, no publication date, accessed 2026-07-22) publicly lists onboarding, initial assessment, personalized plan, weekly sessions, follow-up adjustment and post-analysis;
- [KellerFPS](https://metafy.gg/aim-lab/sessions) (KellerFPS's marketplace self-description, dynamic page, accessed 2026-07-22) publicly describes live benchmarks, per-task observation and a simultaneously customized playlist;
- [Rambo](https://www.fpscoach.com/lessons/) (Ron "Rambo" Kim, no publication date, accessed 2026-07-22) requires webcam observation of grip/aiming arm, combined with VOD, recap and an improvement plan;
- [Krascsi](https://krascsi.com/) (brand self-description, no publication date, accessed 2026-07-22) offers live posture/grip/mechanics assessment, an evolving plan, async VOD and periodic follow-up;
- [WizardHyeong curriculum](https://wizardhyeong-coaching.teachable.com/p/the-definitive-aim-guide) (Shrugger / WizardHyeong, continuously updated course catalog, accessed 2026-07-22) splits movement, tracking, speed matching, click timing, confirmation, posture, prediction/reading, VOD review and pro analysis into separate teaching units.

"Repeated pattern -> candidate causes and counterexamples -> single main issue -> isolated cue -> delayed matched/near-transfer retest" is not a standard real-coach process jointly proven by the pages above; it is this product's **product teaching contract**, combining community workflows, motor-learning validation principles and data traceability requirements. Coach must not merely return "metric is high + knowledge paragraph"; it needs to maintain candidate hypotheses, counterexamples, the current main issue, user execution and retest results. The formal profile and plan can still only be updated by deterministic facts and product commands.

## 5. Mapping Core Coaching Terms to Data

| Coaching term | Supportable processed facts | Coach may say | Alternative explanations / counter-evidence | Never say |
|---|---|---|---|---|
| movement reading | validated target change-point; target velocity/acceleration before and after change; crosshair response direction/latency; post-change error/loss/recovery; matched distribution across motion conditions | "You are more likely to lose the target after these validated direction changes/accelerations; reading is a candidate training direction" | alignment/capture latency, visual quality, smaller/faster target, occlusion, prediction strategy, slow motion recovery | "Your reaction nerves are slow" "You weren't looking at the target" "Your eyes didn't keep up" |
| animation reading | Evidence exists only with main-game animation cue annotations, eye-tracking/behavior or reviewable semantics; ordinary spherical aim-trainer targets lack it | Can currently only describe aim-trainer acceleration/change response, not main-game animation reading | Differences in character, skin, FOV, scenario, map and familiarity | Claiming good or bad animation reading from KovaaK sphere trajectories |
| speed matching | target/crosshair relative velocity; signed velocity gain; position error; time in radius; steady-segment coverage | "In these stable long strafes, your relative speed is consistently too fast/too slow" | intentional edge tracking/lead, alignment offset, target depth/size, short segments, reacquisition phase | Inferring tension or visual ability from mismatch alone |
| change response / reactivity | validated direction/speed change; response onset/sign; overshoot/under-response; reacquisition; post-change stability | "The cost of getting back on target and settling after direction changes is high" | change not readable, frame gap, system latency, early prediction, short strafes not allowing stable estimation | Calling total lag human reaction time directly |
| pre-shot confirmation | first entry into hitbox/radius; settle/dwell; relative speed/error at click; shot outcome | "You wait longer/shorter within target range before clicking; whether it is excessive must be judged together with hits and target state" | small target, target accelerating, weapon/shot rule, deliberate pacing, incomplete association | Inferring hesitation, confidence or gaze directly from dwell |
| kill/outcome confirmation | time from previous validated hit/kill/damage to leave/switch; early leave before outcome; post-outcome dwell | "Some chains leave before the outcome is confirmed, or linger long after the outcome" | TTK, projectile delay, reload, continuous fire, outcome not observable | Evaluating kill confirmation without per-event outcomes |
| acquisition | target identity/candidate visible; movement start; first entry; settle/fire; path/distance | "Across the transport, arrival and click phases of acquiring a target, the main cost is in X" | initial viewport geometry, target size/speed, selection unavailable | Calling all acquisition flicks or selection errors |
| reacquisition | loss interval; re-entry; first stable return; post-return error/coverage | Describe "number of times off target" and "slow return each time" separately | occlusion, identity loss, target disappearance, frame gap | Counting visual detector loss as user loss |
| smoothness | versioned SPARC/correction burden, plus error/coverage/path and the same window/filter | "Provided error has not worsened, the motion is more/less continuous" | normal intermittent correction, target direction-change density, sampling/filter, intentional fast correction | Using smoothness alone as an overall score; treating any correction as bad |
| prediction / lead | signed target-frame error/relative velocity; accepted MotionPredictabilityEvidence; repeated/periodic/script fit; outcome | "This predictable segment has a stable lead descriptor which, together with outcomes, supports a candidate predictive strategy" | local velocity extrapolation, alignment bias, target direction bias, random luck | Saying the player is predicting based only on ScenarioProfile `predictable` |
| tension management | only kinematic symptom + user report + one-variable cue experiment + matched retest | "This pattern may also relate to how you apply/release force; you can try one low-risk single-variable experiment" | reading, speed match, friction, sens, fatigue, pressure, posture, measurement noise | "Detected tension too high/too low" "A certain muscle group is locked" |
| selection / roadmapping | simultaneous candidate tracks, chosen next target, distance/layout; selection can be judged only when rules provide an expected target | "Which target you actually chose, the path and subsequent position"; compare to expected only when rules exist | unobserved attention, unknown priority, target viability, boundaries/TTK | The nearest target is not automatically the correct target; do not guess intent |

Community source support for the terms:

- [Voltaic Amped](https://voltaic.gg/coaching) (Voltaic, accessed 2026-07-22) lists target reading, confirmation, acquisition, click timing, reactivity and switching as distinct teaching objects; [Voltaic Season 5](https://blog.voltaic.gg/announcing-the-voltaic-season-5-aiming-benchmarks-beta-for-kovaaks/) (Voltaic, 2024-12-25) uses clicking, tracking, switching and subcategories such as linear/control/stability as its benchmark taxonomy, but explicitly states that raw aim is only part of in-game performance;
- [Movement Reading](https://rawinput.net/resources/reaction-time) (Viscose, 2025-02-08) distinguishes reaction, prediction, animation cue and movement reading;
- [Speed Matching](https://rawinput.net/resources/speedmatching) (MattyOW, 2025-05-23) links relative speed continuity, reading and tension cues, but its tension attribution remains a community hypothesis;
- [Tension Management](https://rawinput.net/resources/tension) (Viscose, 2025-06-16) provides release/lockout/tension-budget teaching language, which does not constitute EMG or grip-force measurement;
- [Smoothness](https://rawinput.net/resources/smoothness) (pinguefy / Viscose, 2024-06-24) treats smoothness as a cross-family community teaching object; its mechanism attribution cannot be separated from error, coverage and task conditions;
- [How to Pasu](https://rawinput.net/resources/pasu) (MattyOW, 2022-08-04) breaks dynamic clicking down into target reading, acquisition-to-click, deliberate click, pacing, leading, target viability and roadmapping;
- [Pure Reactivity vs Reactive Tracking](https://rawinput.net/resources/purreactivity) (MattyOW, 2023-06-25) shows that gradual-acceleration and instant-acceleration conditions require different strategies;
- [One Tip for Every Category](https://rawinput.net/resources/tipforallcats) (MattyOW, 2025-04-13) shows community cue differences across dynamic/linear/elusive clicking, precise/control/reactive tracking and speed/evasive/stability switching.

## 6. Minimal Knowledge Coverage for Dynamic Clicking

### 6.1 Condition Classification

The initial release must distinguish at least:

- `linear/predictable`: longer stable direction or explicit bounce/script;
- `arc/bounce`: speed and vertical state vary with trajectory phase;
- `reactive/evasive`: short strafes, fast or unpredictable changes;
- `unknown`: insufficient profile/evidence; no predictive claim is generated.

### 6.2 Observation coverage matrix

| Observation | Quality prerequisite | Interpretation and direction | Alternatives | Cue / dose guardrail | Retest |
|---|---|---|---|---|---|
| normalized click error / miss vector | center+radius accepted; click time aligned; association available | Use the self distribution only under the same target size/speed/change condition; separate signed error along the motion direction from lateral error | detector error, target change at click, click transport latency, shot rule | Choose larger/slower targets of the same type, first stabilize click error and miss spread, then increase speed; do not chase single-run PBs | matched: same profile; near: unseen size/distance |
| target-state conditioned outcome | direct/validated association; enough events per state | Compare steady/accelerating/decelerating/post-change conditions; do not treat aggregate accuracy as state truth | sampling imbalance, hard-state exposure, target priority | Reduce only one motion dimension at a time; keep the outcome guardrail | matched motion distribution; near: unseen speed/change sequence |
| acquisition-to-click duration | target identity, acquire definition, click event complete | A long duration only indicates observation/waiting cost; combine with error/outcome to judge an over-confirmation candidate | deliberate pacing, small target, change just occurred, target viability | easier dynamic; require clearly reading the direction before clicking; no universal millisecond line | same target condition; near: same motion, different layout |
| relative velocity before click | trajectory quality, unified coordinates, sufficient pre-click window | Persistent signed mismatch supports a speed-matching/lead-lag descriptor | terminal decel, planned lead, edge hit, frame gap | long readable strafe; cue is to complete the click after matching direction and speed | matched speed; near: different target speed |
| post-change error and response | validated change point, alignment separable | Rising error/loss after a change supports a change-reading/response candidate | capture offset, prediction miss, target too small | gradual acceleration/reversal easy variant; first see the change, then complete one continuous response | matched change type; near: unseen sequence/acceleration |
| stable lead/lag | accepted predictability evidence; signed target-frame metric | A successful stable lead can be a valid strategy; without predictability, only describe positional offset | local velocity extrapolation, system bias, random direction bias | predictable linear/bounce conditions; forbidden: "guess the next random direction change" | matched script; near: phase/speed variation |
| repeated click / pacing | shot events complete; reload/scoring rule known | miss burst, re-click recovery, rate/accuracy joint trend describe pacing | weapon rule, reload, spawn drought, selection | Lower condition difficulty, practice deliberate clicks; do not adopt universal 75/80/90% thresholds | same scoring profile; near: different spawn/layout |

### 6.3 Academic boundaries

- In van Donkelaar et al.'s arm moving-target experiments, predictable and unpredictable target velocity elicited different initial responses and subsequent correction strategies: [Control strategies in directing the hand to moving targets](https://pubmed.ncbi.nlm.nih.gov/1301368/).
- In Soechting and Flanders' manual interception paradigm, visual motion extrapolation relies more on local motion cues near movement onset than on a full trajectory model: [Extrapolation of Visual Motion for Manual Interception](https://doi.org/10.1152/jn.90308.2008).
- In Kreyenmeier et al.'s eye-movement, occlusion and manual interception paradigm, people could track accelerating targets but did not necessarily use acceleration accurately to predict future time-to-contact; therefore an acceleration-conditioned miss cannot be attributed to a reading deficit from kinematics alone: [Humans Can Track But Fail to Predict Accelerating Objects](https://pmc.ncbi.nlm.nih.gov/articles/PMC9469915/).

These studies support condition-specific metrics and multiple candidate mechanisms; they do not provide KovaaK absolute thresholds.

## 7. Continuous tracking minimum knowledge coverage

### 7.1 Predictable tracking

| Observation | Interpretation and direction | Alternatives | Cue / verification |
|---|---|---|---|
| position error + time in radius | Only lower error without reduced coverage counts as improvement; edge strategy must be judged by hitbox coverage | target size, intentional edge track, visual domain | matched script; cue is stable adherence rather than chasing center-only |
| lag + velocity gain | Interpret only on long, approximately stationary segments; lag near 0 and gain near a task-appropriate band are not unconditional goals | alignment offset, predictive lead, depth/scale change | constant/slowly varying speed; near retest changes phase/speed |
| coherence / phase | Use only for sufficiently long, approximately stationary, version-fixed windows | nonstationarity, change points, short window | matched periodic script; not usable for reactive random segments |
| loss/reacquisition | Separate loss count, duration and return latency | occlusion, identity failure, radius error | easier/large target; reduce loss and return time separately |

### 7.2 Reactive tracking

| Observation | Interpretation and direction | Alternatives | Cue / verification |
|---|---|---|---|
| direction-change response | Conditional distribution of correct-direction initiation and return to target after a validated change | system latency, anticipation, change magnitude | start with gradual/clear changes; matched random sequence + unseen sequence |
| overshoot / under-response | Interpret target-frame signed error jointly with response gain | target reversed again, edge strategy, alignment | cue is to settle after one continuous response, not to chase the earliest movement onset |
| post-change stability | error/coverage/corrections in a fixed window after the change | window overlap, target size, occlusion | first reduce change density, then gradually restore it |
| premature reversal | Reversing before the target has changed, occurring repeatedly; may only be called a predictive reversal descriptor | track reset, mouse reposition, identity swap | in the unpredictable condition, wait for an observable change; contrast with the predictable condition |

### 7.3 Control / smoothness tracking

| Observation | Interpretation and direction | Alternatives | Cue / verification |
|---|---|---|---|
| correction burden | Correction is normal control behavior; only joint deterioration with error/coverage/energy proxy is a candidate problem | target change density, normal intermittent control, noise | easier continuous target, reduce unnecessary large chases; keep the error guardrail |
| SPARC / continuity | Compare within the same window/filter/sampling/version; smoother but worse error does not count as improvement | temporal scaling, filter, measurement noise | matched smooth condition; near retest changes target size/speed |
| speed/acceleration mismatch | Separate steady and change windows; signed mismatch is more teachable than an absolute aggregate | lag, lead, edge strategy, reacquisition | long strafe speed match; train change cue independently |

### 7.4 Academic boundaries

- Multiple visuo-manual tracking experiments observed intermittent corrections; in this product, the mere presence of correction therefore cannot be used as a defect criterion: [Miall et al. 1993](https://pubmed.ncbi.nlm.nih.gov/12730041/), [visuo-manual intermittent control](https://pmc.ncbi.nlm.nih.gov/articles/PMC5663819/).
- Small-sample joystick/visuomotor experiments show that delayed visual feedback changes correction frequency and tracking behavior; this supports the product separating system alignment from the human-response hypothesis and does not provide a universal human reaction time threshold: [Visuomotor tracking with delayed visual feedback](https://doi.org/10.1016/0306-4522(85)90189-7).
- SPARC is a kinematic smoothness measure, constrained by window, frequency range, filter and task type, and cannot substitute for accuracy: [On the analysis of movement smoothness](https://pmc.ncbi.nlm.nih.gov/articles/PMC4674971/).

## 8. Target switching minimum knowledge coverage

### 8.1 Condition classification

- `speed`: dominated by transport and fast acquisition;
- `evasive`: after arrival, still requires short tracking/change response;
- `stability`: arrival control, stable following and selection/layout are more prominent;
- `unknown/unclassified discrete acquisition`: safe downgrade when identity/outcome/selection is insufficient.

### 8.2 Observation coverage matrix

| Observation | Quality prerequisites | Interpretation and direction | Alternatives | Cue / retest |
|---|---|---|---|---|
| previous outcome -> leave | previous outcome direct/validated; TTK/scoring known | Separate early leave from post-outcome dwell | projectile/damage delay, continuous fire, reload | Large targets/stable TTK to practice leaving continuously after the outcome completes; matched TTK + near different TTK |
| inter-target transition | stable identities, distance/direction, leave/acquire events | Distance-conditioned time jointly with path efficiency; fast but with large arrival error does not count as improvement | layout, mouse reset, target motion | Practice clean transport first, then raise speed; matched layout + near distance/direction |
| arrival / acquire / settle | hitbox accepted, target moving state known | Separate transport from terminal control | target changed direction, small target, occlusion | larger/slower targets; cue is a smooth entry into a followable state |
| first shot/damage | outcome association available | first-shot error jointly with acquire duration | weapon fire rate, spread, damage model | matched weapon/scoring; near target speed/size |
| carry-over overshoot | previous movement direction, next target frame, stable chain | Candidate descriptor for next-target terminal cost caused by continuation of previous momentum | chosen path geometry, next target moved, identity error | alternate direction/distance conditions; observe arrival error, not just switch speed |
| pre-alignment | next target visible, selected identity known | Describes the relation between the aim point and the chosen target before movement start | attention/intent unknown, candidate appeared late | Descriptive only; does not automatically evaluate selection |
| selection / roadmapping | simultaneous candidates + explicit expected rule | Only a rule-defined expected target can count as a selection error | viability, future layout, priority, attention unknown | matched rule/layout; otherwise only display the actual choice |

Target switching cannot be reduced to consecutive flicks. A sensorimotor review indicates that selection among multiple movement goals, action cost and online redirection may interact: [Decision-making in sensorimotor control](https://pmc.ncbi.nlm.nih.gov/articles/PMC6107066/). In Kurtzer et al.'s target-split reaching paradigm, two candidates increased selection time relative to a single replacement, and choice was also biased by nearby options: [Reaching movements are automatically redirected to nearby options](https://doi.org/10.1152/jn.00336.2020). These studies only support treating selection as an independent analysis dimension; they do not provide FPS or in-game correct target priorities.

## 9. Training cue, dose and verification contract

### 9.1 Cue principles

- Give only one primary cue at a time; keep other mechanisms as alternatives;
- Prefer external/task-effect cues, e.g. "keep relative speed stable" or "re-enter the target range after a direction change", rather than unvalidated muscle-group instructions;
- A cue must point to a retestable metric and condition;
- Community cues may be used, but must be labeled with source level, and Coach must be allowed to retract them after a counterexample;
- A 37-participant Aim Lab FPS experiment did not observe a significant immediate performance advantage for external focus; a single study can neither refute external-focus effects in other tasks, and it also shows that it cannot be written as an unconditional law: [Lamers James & O'Connor 2023](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288937).

### 9.2 Difficulty and dose guardrail

No evidence supports a uniform "N minutes per day" or "maintain X% accuracy" applicable to all scenarios, families and levels. The dose guardrail for first-release entries should be rules, not magic numbers:

- Use the user's current sustainable schedule and baseline, and record actual completed volume first;
- Learning blocks use a lower functional difficulty at which the target pattern can be seen clearly and the cue executed; hard variants serve as stress tests and do not replace technique learning;
- Change only one primary variable at a time among target size, speed, change density, distance/layout or exposure duration;
- When quality collapse unrelated to the cue, declining attention or rising subjective fatigue persists, stop the block or lower difficulty;
- Stop immediately on pain, numbness, tingling, weakness or persistent discomfort; never use "finish the dose";
- A score that has not dropped does not prove there is no fatigue. In a study where 20 participants completed six 5-minute Aim Lab bouts, subjective and EMG wrist-extensor fatigue indicators rose while measured aiming performance did not decline significantly: [Impact of repetitive mouse aiming on muscle fatigue](https://doi.org/10.1016/j.jelekin.2025.102992);
- Precision demand and mental pressure can increase muscle activity and grip/click force, but the current product has no EMG/force sensor and cannot infer these backward from kinematics: [Visser et al. 2004](https://doi.org/10.1080/00140130310001617967).

The Challenge Point Framework proposes and predicts that task difficulty and learner skill jointly determine the information content of practice, rather than harder being better; it has not directly validated FPS dose: [Guadagnoli & Lee 2004](https://pubmed.ncbi.nlm.nih.gov/15130871/). The community practice of "easy variant refinement, hard variant stress test" can serve as a community implementation that is compatible with this framework but is not a validated FPS dose formula.

### 9.3 Retest

Every prescription must define all of the following:

1. **delayed matched retest**: same ScenarioProfile, settings, visual/metric version and target condition;
2. **near-transfer retest**: change only one key dimension, e.g. speed, change sequence, target size, distance/direction, layout or TTK;
3. **main-game homework (optional, user-reported)**: serves only as transfer evidence and is not written back into deterministic aim metrics;
4. **stop/adjust rule**: when matched shows no improvement, near-transfer reverses or discomfort rises, lower the claim, switch cue or terminate the experiment.

Motor learning must distinguish acquisition performance, retention and transfer; the average effect of contextual interference on transfer cannot be directly converted into an individual user's prescription: [2024 meta-analysis](https://pmc.ncbi.nlm.nih.gov/articles/PMC11349744/). A pilot with only 10 FPS players and four KovaaK tasks supports test-retest reliability for some tasks but did not measure main-game transfer; therefore it cannot establish "benchmark improvement = in-game improvement": [KovaaK reliability pilot](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2024.1309991/full).

## 10. Candidate diagnosis contract

Each candidate issue requires at least:

```text
observation refs
quality prerequisites and accepted condition refs
expected direction or comparison-only rule
supporting rows
counterexample rows
plausible mechanisms
alternative explanations
forbidden inferences
knowledge refs + source/claim levels
cue
dose guardrail
matched retest
near-transfer retest
stop/adjust rule
```

Coach may accept, downgrade or reject a deterministic candidate issue, but cannot override measured facts. Coach's final interpretation is a revisable hypothesis state; only a subsequent comparable retest can raise or lower the credibility of a candidate mechanism.

Recommended response order:

1. First state the most stable observation in plain language;
2. Give 1 primary interpretation and 1-2 alternatives;
3. Point out which evidence segment/row supports it and which counterexample limits it;
4. Give one cue and a narrow practice condition;
5. Give matched + near-transfer retests;
6. State explicitly what result would overturn the current recommendation.

## 11. Runtime Knowledge structural gaps

Current `coach_knowledge_registry.v1` entries only have generic `text/limitations/counterevidence/supported_uses`, which does not let the validator enforce this research matrix. Because both Python and TypeScript exact-key validate the v1 shape, directly adding required fields is a wire-contract change and cannot be done by changing JSON alone.

The Task 10 implementation should first make a versioning decision; the recommended approach is:

- Keep `registry.v1.json` and the v1 reader to resolve historical refs;
- Create `coach_knowledge_registry.v2` / `registry.v2.json`; active production retrieval uses v2;
- v2 entries add structured fields:
  - `family_scope[]`
  - `observation_refs[]`
  - `quality_prerequisites[]`
  - `expected_direction`
  - `alternative_explanations[]`
  - `forbidden_inferences[]`
  - `cue`
  - `dose_guardrail[]`
  - `matched_retest`
  - `near_transfer_retest`
  - `stop_adjust_rule[]`
- Claim-bearing sections such as `definition`, mechanism, direction, cue, dose and retest each store their own `claim_level` and `source_refs[]`; never use a single entry-level claim ceiling that lumps "academic mechanism" and "community cue" into the same evidence level;
- v2 community sources store at least `title`, `author_or_org`, `published_at?`, `retrieved_at`, `locator`, `applicability[]` and the sections they actually support; material from a single coach themself is labeled `coach_first_party/community_practice` and must not pose as `community_consensus`;
- v1 entry refs remain resolvable but do not masquerade as satisfying the v2 prescription chain;
- The migration audit explains `carry_forward | rewrite | split | retire | reject` entry by entry;
- Active retrieval reads only one canonical v2 Registry; historical traces resolve the corresponding immutable version via `registry_version + entry_ref`;
- Python/TypeScript retrieval and Pi traces continue to store only registry/entry/section/source/claim refs, not full text, in SQLite.

Compatibly extending v1 is also technically feasible, but it would make the same `schema_version` denote two different wire contracts and force all old active entries to be backfilled with fields in place. Not recommended unless the existing stable trace/read contract proves that reading the old shape is entirely unnecessary.

## 12. Frozen inputs for the Task 10 implementation

### 12.1 Must cover

- dynamic clicking: all observations in 6.2;
- predictable/reactive/control tracking: all observations in 7.1-7.3;
- speed/evasive/stability switching: all observations in 8.2;
- Terminology mapping for reading, speed matching, pre-shot confirmation, kill confirmation, acquisition, reacquisition, smoothness, prediction, tension and selection;
- `cue/dose/retest = not_applicable` for movement aiming outcome-only;
- definition/scope/quality/direction/limitations/alternatives/cue/dose/matched/near-transfer/stop rule for every active v2 entry;
- academic/community/personal source claim ceiling;
- exact retrieval, at most 3 entries, no whole-library fallback on zero hits, Python/TS parity and historical refs.

### 12.2 Must not enter first-release deterministic logic

- universal cm/360, FOV, mouse weight, accuracy or session-minute thresholds;
- `reading = reaction time`;
- `smoothness high = accuracy high` or `correction = bad`;
- kinematics -> tension/grip/muscle/posture;
- ScenarioProfile `predictable` -> player uses prediction;
- nearest target -> correct selection;
- benchmark improvement -> main-game transfer;
- score maintained -> no fatigue;
- community top-player technique -> universal optimal technique.

## 13. Remaining Open Questions

The following do not block the minimal Task 10 implementation, but must continue to fail closed in subsequent Tasks/Gates:

- Real Run calibration distribution and absolute severity for each metric;
- Real center/radius/identity/re-entry quality profile of the MP4 visual producer;
- As of 2026-07-22, combined validation of `OutcomeAssociation.association_kind`, availability, outcome kind, refs, confidence and limitations has been completed; counterexamples such as `inferred + available` and shot-as-outcome are rejected by tests. Tasks 7-9/12 must still retain this regression Gate;
- The 2026-07-22 real-run capability audit confirmed that the normal/timescale/restart four-piece set exists, so Task 6 should not wait for capture receipt v2; the current worker's hard dependency on the seven-field `observed_visual_domain` is a provisional contract pending correction. The real remaining Gate is the annotation/producer/quality profile; see [`2026-07-22-real-run-analysis-capability-audit.md`](2026-07-22-real-run-analysis-capability-audit.md);
- animation reading, eye focus, player movement, weapon/TTK and map semantics;
- Product intake and execution records for subjective tension/fatigue/pain/adherence;
- Agreement between Coach recommendations and human coach annotations;
- Whether matched improvement is retained in near-transfer and the main game;
- Minimum effective dose across different families, levels and user schedules.

## 14. Final Gate

This research assessment only proves that "there is sufficient evidence to write a conservative knowledge contract"; it does not prove that the analyzer, Registry v2 or Coach has been implemented. Completion of the Task 10 implementation must separately prove:

- schema/registry validation and migration are complete;
- every launch observation has an active entry;
- each entry's quality, alternatives, cue, dose and retest are machine-verifiable;
- community/personal claims do not overreach their level;
- v1 historical refs are readable;
- Python/TypeScript/Pi parity;
- knowledge does not produce measured facts, absolute severity or automatic physical root causes;
- Tasks 7-9 can cite the corresponding v2 knowledge ref starting from the first formal issue.
