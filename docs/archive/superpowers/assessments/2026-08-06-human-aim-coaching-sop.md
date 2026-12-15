# Human Aim Coach SOP Research and Consensus on Implementing It in Aiming Cookie Coach

> Status: assessment / session decision input
> Date: 2026-08-06
> Purpose: handed to the subsequent Coach agent as research conclusions, product constraints and implementation input
> Boundary: this document does not directly authorize code implementation, and does not modify the PRD, Architecture, active spec or work plan

## 1. Conclusions First

The most important conclusion of this research is not that "human coaches have more data", but rather:

> A human coach's core capability is organizing the user's chief complaint into a verifiable working hypothesis, then progressively narrowing the problem with purposeful probes and retests; it is not translating a set of metrics into a piece of static advice.

Therefore, what Aiming Cookie Coach truly lacks right now is neither more raw data nor more knowledge articles, but a continuously runnable **Coaching Policy / Case State Machine**:

```text
User goals and chief complaint
  -> evidence organization
  -> case formulation (observations, candidate explanations, counter-evidence)
  -> diagnostic probe (purposeful verification)
  -> trainee feedback and new evidence
  -> a small number of high-priority prescriptions
  -> transfer to the main game / target scenario
  -> retest
  -> adjust based on results, how it feels, execution and plateaus
```

This chain must be Coach's default way of working. Data, deterministic diagnosis, the knowledge base and product commands all serve this chain, rather than each outputting a "complete-looking" report to the user on its own.

## 2. Product Consensus from This Session

### 2.1 Do not presuppose that the product has less information than a human coach

The evidence the product can obtain should not be restricted a priori by the product contract to "less than a human coach". If the product can actually obtain camera footage, motion trajectories, raw input data, training results, user self-reports, pain/fatigue or environment settings, they should all be brought into the same evidence system.

But "obtainable" does not mean "already measured", nor does it mean "causality already proven". Every piece of evidence must be labeled with its source and strength:

| evidence kind | Meaning | What Coach may say |
|---|---|---|
| `measured` | Input, event, trajectory, timing or image facts measured directly by the product | "Detected a longer deceleration phase in this run" |
| `self_reported` | Goals, sensations, pain, fatigue, confusion or preferences actively described by the user | "You described your forearm starting to tighten after 10 minutes of training" |
| `observed` | Visible phenomena located from video, screenshots, posture or the interaction process | "In these clips the crosshair keeps correcting back and forth at the target's edge" |
| `inferred` | A candidate explanation derived from multiple pieces of evidence, not a direct measurement | "This looks more like a candidate problem caused jointly by braking timing and target reading" |
| `external` | Research, community practice, coaching experience or external material provided by the user | "One exercise commonly used in the community is..." |

For example, a camera can observe a change in grip, but one frame of posture alone cannot justify asserting that "muscle tension caused the miss"; it must be treated as `observed` and then verified through follow-up questions, control tasks or retests.

Whether a given capture capability is integrated at the current stage is decided separately by the product/implementation contract; this document only freezes the reasoning discipline for consuming such evidence.

### 2.2 Success criteria are defined by the user

Coach does not prescribe in advance that everyone should pursue PBs, benchmark rankings, hit rate or some absolute threshold. When first entering diagnosis, Coach should explicitly ask about and record the outcome the user currently wants to improve, for example:

- Main game transfer: landing the first shot faster in matches, correcting less at the target's edge;
- Consistency: smaller performance swings, not collapsing when fatigued;
- Movement quality: braking earlier, less overshoot, fewer unnecessary submovements;
- Training performance: completing a certain benchmark, raising a PB or shortening the time to reach it;
- Experience and physical state: reducing tension, pain, fatigue or training frustration;
- Other goals explicitly raised by the user that can be observed/retested.

The same metric may have different priority under different goals. Coach's job is to help the user define an observable outcome and a way to verify it, not to decide for the user "what counts as success".

### 2.3 Users are allowed to depend on Coach, but the form of dependence must be right

Aiming Cookie's goal is to build a long-term, ongoing Coach relationship. Users finding Coach useful, being willing to return, and being willing to hand judgments over to Coach is part of the product's value; feedback should not be weakened for the sake of "eventually weaning off Coach".

Two kinds of dependence must be distinguished:

- **Allowed and encouraged**: users relying on Coach for cross-session synthesized judgment, keeping training context, managing plans, explaining plateaus and proposing next steps;
- **Pacing must be controlled**: whether the user waits for a real-time cue before every mouse movement is a matter of feedback latency, training design and interaction strategy; instant cues must not drown out the task itself.

Therefore Coach can maintain high-value ongoing companionship and proactive check-ins, and does not need to deliberately train the user into a state of no longer needing Coach.

### 2.4 The Training Plan is a living plan

A training plan is not a static report generated once and left unchanged for a long time, but a versioned, evidence-backed working hypothesis. Every adjustment should record:

- Reason for adjustment: execution feedback, how it feels, objective change, goal change, plateau or new evidence;
- Basis: references to the relevant Analysis, metric, diagnosis, prescription, knowledge and user feedback;
- What changed: scenarios, cues, dosage, difficulty, order, transfer tasks or rest schedule;
- Verification target: how to compare next time, which direction change is expected, what counts as insufficient evidence;
- Next review time or trigger condition.

Coach should not overhaul the whole plan because of one low score, nor ignore the user's new problems just because a plan has already been saved.

## 3. Research on Public Human Coach SOPs

### 3.1 Research scope and evidence levels

This research reviewed public coaching service pages, course pages, VOD review descriptions, training videos and coaching marketplace pages. Public pages can usually explain the service process, deliverables and how coaches describe problems, but success rates, client testimonials and "suitable for everyone" content in them are marketing claims and are not treated as evidence of effectiveness. Demonstrations in videos/courses are used to extract processes and language, and do not mean their thresholds or prescriptions have been validated by Aiming Cookie.

Sources are grouped by use:

| Source layer | Conclusions it can support | Conclusions it cannot support |
|---|---|---|
| Service pages/course pages | intake fields, delivery format, retraining and follow-up formats | actual effect size, causal proof |
| Coaches' public lessons/VOD reviews | problem breakdown order, observational language, probe and cue examples | diagnostic thresholds universal to all players |
| Coaching marketplace pages | coach types, service packaging, user purchase paths | teaching quality rankings |
| Research/formal measurement | metric definitions and possible mechanisms | directly replacing individual diagnosis |

### 3.2 Public sources

- [Voltaic Amped Coaching](https://voltaic.gg/coaching): packages a long-term coaching service around goals, baselines and personalized training feedback.
- [Rambo Coaching Lessons](https://www.fpscoach.com/lessons): showcases the service entry point for one-on-one FPS lessons, problem identification and training guidance.
- [Rambo Masterclass / Training Video](https://www.fpscoach.com/trainingvideo): public course-style explanations, well suited to observing the "phenomenon -> explanation -> exercise" narrative structure.
- [Sam Coaching](https://bysam.github.io/coaching/): publicly describes a coaching service process of goal collection, analysis and training feedback.
- [Metafy KovaaK's Aim Trainer Coaches](https://metafy.gg/kovaaks-aim-trainer/sessions): session, VOD review and on-demand guidance formats in a coaching marketplace.
- [Krascsi](https://krascsi.com/): coaching services, courses and personalized training messaging aimed at aim/competitive performance.
- [Shotty](https://coachshotty.com/): public packaging of FPS coaching services, VOD analysis and training advice.
- [Petr Coaching](https://www.petr-coaching.com/): service messaging around long-term training, reviews and individualized guidance.
- [MattyOW VOD Review](https://rawinput.net/resources/vod%20review): VOD-centered observation, pausing, problem explanation and exercise transfer.
- [MattyOW / EliGE case](https://www.youtube.com/watch?v=14K94qHO5ww): a public case linking actual match behavior to targeted exercises.
- [Viscose full method](https://www.youtube.com/watch?v=yqyy4j32hWk): a full methodology demonstration, well suited to extracting the order of problem classification, exercises and retests.

### 3.3 SOP stable across sources

#### Step 1: Intake / goals and chief complaint

The coach first asks "what do you want to change", rather than immediately interpreting a score sheet. Common intake fields:

- Main game, character/weapon, rank and typical matches;
- Training goals, time budget, current routine and preferred feedback style;
- The problems the user perceives, when they appear, and under what pressure/fatigue conditions;
- Sensitivity, DPI, cm/360, FOV, display device and other relevant settings;
- VODs, training records, recent changes, physical discomfort and recovery status.

#### Step 2: Dual baselines

Good coaches usually look at two baselines at the same time:

1. **Real game/VOD baseline**: confirm whether the problem transfers to real target reading, movement, positioning, pressure and decision-making.
2. **Isolated task/aim trainer baseline**: use repeatable tasks to observe local abilities such as control, speed, braking, correction, tracking or switching.

Add handcam, posture or settings checks when necessary, but these are evidence sources, not automatic causal conclusions.

#### Step 3: Pattern recognition and problem classification

The coach looks for recurring patterns rather than picking the single most extreme clip. Common categories:

- Mouse control: initiation, acceleration, braking, overshoot/undershoot, correction and path;
- Vision/target reading: confirmation timing, target priority and reaction;
- Movement and shooting coordination: stopping before shooting, counter-strafing, peek timing;
- Decision-making and positioning: angles, exposure, chasing targets, resource management;
- Pressure and state: fatigue, nervousness, rhythm, over-chasing speed;
- Equipment/settings: only enters the candidate explanations when evidence is sufficient and relevant to the user's goals.

#### Step 4: Prioritization

Compress multiple phenomena into a few high-leverage problems. Prioritization criteria usually include:

- Whether it is frequent and recurs in the scenarios the user cares about;
- Its impact on the user's goals;
- Whether an actionable short-term intervention exists;
- Whether a low-cost probe can distinguish between candidate explanations;
- Whether there is pain, overexertion or another risk that must be addressed first.

A single session usually keeps only one main problem and a few secondary problems, to avoid turning the prescription into an exhaustive metrics list.

#### Step 5: On-the-spot verification / Diagnostic probe

The coach pauses, asks about how it feels, changes task difficulty or cue, has the user rerun a short segment, then compares results. The purpose of a probe is not "to collect more data" but to distinguish specific candidate explanations, for example:

- Whether overshoot disappears after lowering speed;
- Whether stopping/settle changes after an explicit "stop first, then click" cue;
- Whether the same task shows different patterns before and after fatigue;
- When isolated practice improves but real matches do not, whether the problem lies in transfer, target reading or the decision layer.

#### Step 6: Prescription

A prescription should specify: which scenario to practice, which cue to focus on, why to practice it, dosage/duration, how to progress, when to stop or adjust, and how to transfer back to the main game. Merely saying "practice braking more", "relax a bit" or "improve accuracy" does not constitute a complete prescription.

#### Step 7: Retest and follow-up

The coach usually checks execution through the next VOD, a weekly/biweekly session, asynchronous feedback or training logs. Retests must keep comparable conditions while allowing the user to report "this cue makes me tenser/slower/easier to understand". Subjective feedback is not noise; it is important evidence for adjusting the prescription.

#### Step 8: Summary, handoff and ongoing relationship

At the end of a session, the coach leaves the current working hypothesis, the next routine, self-observation points and the trigger conditions for the next review. In a long-term relationship, the plan is continuously versioned in response to new evidence, plateaus, goal changes and execution difficulties.

## 4. How human coaches turn data into "plain language"

Human coaches do not hand `decel_frac = 0.42` directly to the user; instead they go through the following transformation:

```text
metric/event/distribution
  -> a concrete phenomenon that can be restated
  -> its impact on the user's task
  -> one or more candidate explanations
  -> explicit limitations and counterevidence
  -> an actionable probe or prescription
  -> what to look at during the retest
```

Recommended Coach expression order:

1. **Respond to the chief complaint first**: "You said you always rush the click on small targets, especially consecutive targets."
2. **Give a locatable observation**: "In these runs, initiation speed shows no obvious problem, but near the target there are two or more reverse corrections."
3. **Give a low-strength diagnosis**: "So right now this looks more like a braking/confirmation rhythm problem; it is not enough to prove that sensitivity or grip is the cause."
4. **Give one action**: "First do 5 minutes of practice where you only allow yourself to click after the crosshair has stabilized."
5. **Give a success signal**: "Next time, don't just look at the score; observe whether corrective count drops, and note whether this cue makes you tenser."
6. **Agree on a retest**: "If corrections drop but real matches are still slow, we'll check target reading and transfer next, rather than keep piling on aim trainer difficulty."

Language requirements: short sentences, concrete, with context, acknowledge uncertainty, push only one next step at a time. Avoid piling up jargon, metric names and source names into a report-like tone.

## 5. Proposed Coach Case State Machine

The following states are logical concepts that future agents should implement or map onto the existing runtime; this is not a requirement to immediately create database tables with the same names.

```text
intake
  -> baseline
  -> formulation
  -> probe
  -> intervention
  -> retest
  -> adjustment
  -> follow_up
       ^       |
       |       +-- new chief complaint/new evidence -> intake or formulation
       +---------- plateau/execution difficulty -> adjustment
```

### 5.1 `intake`

Must answer: what the user wants to change, which phenomenon currently bothers them most, in which scenarios it occurs, how much training time they can invest, and what physical/equipment/environmental constraints exist. Existing profiles or history can be used to prefill, but Coach must let the user correct them.

### 5.2 `baseline`

Select the minimal evidence set relevant to the goal: real game/VOD, native input trace, Stats/Performance, aim trainer tasks, user self-report or camera observation. State the time, source, coverage, quality and comparability of each piece of evidence.

### 5.3 `formulation`

Form a structured working hypothesis rather than directly producing a conclusion:

```text
coach_case_formulation.v1
  player_problem          # user's chief complaint/observable phenomenon
  desired_outcome         # success outcome defined by the user
  relevant_observations[] # metric/event/video/self-report refs
  candidate_explanations[]
  counterevidence[]
  confidence              # indicates only the current hypothesis strength, not diagnostic truth
  priority_problem
```

Candidate explanations must be distinguishable by some probe or subsequent retest; an explanation that merely "looks reasonable but cannot be verified" must not directly become a strong prescription.

### 5.4 `probe`

```text
coach_diagnostic_probe.v1
  probe_id
  question_to_discriminate
  changed_condition       # cue / difficulty / scenario / pacing
  procedure
  expected_signals[]
  stop_or_safety_rule?
  result
  learner_response
```

`learner_response` should at least be able to record: whether execution was completed, what the user felt, whether the cue was easy to understand, whether pain/fatigue/nervousness occurred, how the objective signals changed, and whether the user accepts this training direction. Coach must not interpret "the user did not follow the plan" as "the user lacks self-discipline"; it must first check whether the dosage, understanding, scenario and feedback were appropriate.

### 5.5 `intervention` and `retest`

Each prescription contains at least:

```text
prescription
  scenario
  cue
  purpose
  dosage?
  progression?
  stop_or_adjust_rule?
  target_metrics[]
  expected_direction[]
  transfer_task?
  retest_after
```

A retest must include all of:

- Objective signals: changes in the target metric/event/distribution;
- User goals: whether the main game or the user-defined outcome improves;
- Subjective feedback: understanding, feel, fatigue, pain, willingness to train;
- Comparability: whether scenario, settings, input mode and sample size are sufficient for comparison;
- Insufficient-evidence behavior: when not comparable, say "cannot judge at this time" rather than forcing a success/failure verdict.

### 5.6 `adjustment` and living plan

Adjustment does not silently overwrite the old plan; it generates a new version, saving the adjustment reason, supporting refs and new verification targets. Adjustment triggers include:

- The goal has changed;
- The user has execution difficulty or the cue is not understandable;
- Objective metrics improve but there is no transfer to the main game;
- Objective metrics do not improve;
- The user's feel or physical condition worsens;
- A plateau, new evidence or new candidate explanations appear.

When evidential support is insufficient, Coach should prioritize narrowing the problem, adding a probe or lowering the dosage, rather than automatically increasing training volume or replacing the entire routine.

## 6. Rules for connecting raw data to real problems

Every time Coach uses data, it should internally be able to answer the following four questions:

| Question | Example |
|---|---|
| What did this data observe? | "The number of reverse corrections near the target is high across the 40 events in this session." |
| Which of the user's goals does it relate to? | "You want to reduce the second correction after the first shot in matches." |
| What other possible explanations or counterevidence exist? | "It could also be slow target reading; the current trace has no target visual timestamps." |
| How do we verify it next? | "Use a low-speed confirmation cue in the same scenario, then see whether corrections drop and ask how it feels." |

The recommended way to organize evidence is not "stuff all the data into the prompt", but to retrieve it according to the current case:

```text
player_problem
  -> relevant evidence refs
  -> deterministic observations
  -> candidate explanations / counterevidence
  -> probe or prescription
  -> verification targets
```

The responsibilities of metrics, research, community experience, and user self-reports must be kept separate:

- Metrics explain "what happened";
- Rules explain "which combinations of evidence better match which problem";
- Research/community materials provide mechanisms, cues, or candidate drills;
- User goals and subjective feel determine "why it is worth addressing now" and "whether the result is useful";
- Coach is responsible for organizing all of these into one executable next step.

## 7. Anti-Pattern List

- Deciding whether the user is succeeding based only on PBs, benchmark rankings, or a single high score;
- Sorting all metrics by severity and outputting them all at once;
- Using causal statements that have not been probed, such as "hand tension", "wrong sensitivity", or "posture is causing the problem";
- Automatically generating a fixed routine upon seeing a certain metric, without asking about the user's chief complaint and training time;
- Attributing the user's failure to follow the plan to willpower, without checking dosage, cues, understanding, and physical condition;
- Not recording the version and reason for adjustment after a plan is generated;
- Only retesting aim trainer scores, without checking transfer to the main game or user-defined outcomes;
- Overusing jargon, English abbreviations, and source names, so the user cannot restate the next step;
- Reducing Coach's long-term context and follow-up value in order to "foster independence";
- Treating customer testimonials, success rates, or rankings on marketing pages as proof of effectiveness.

## 8. Implementation Input for Subsequent Agents

Before starting work, subsequent agents should first locate the corresponding context, prompt, plan, and command contracts in the existing code/active plan, and then decide where fields belong. It is recommended to verify in the following order:

1. Whether `desired_outcome` and `player_problem` can be reliably obtained within a Coach turn;
2. Whether measured / self_reported / observed / inferred / external evidence can be kept separate, with refs preserved;
3. Whether a formulation can be generated first, and then a probe proposed when evidence is insufficient, instead of going straight to a prescription;
4. Whether "phenomenon -> impact -> hypothesis -> next step -> retest" can be output in concise plain language;
5. Whether the learner response can be written back to the case and trigger a versioned adjustment of the living plan;
6. Whether automatic hard-pushing can be stopped when user goals change, during plateaus, with non-comparable data, and when there is physical discomfort;
7. Whether Coach can continuously reference the cross-session profile without binding the relationship to a single deletable Analysis.

These are design acceptance conditions, not a replacement for the current work sequence. Any new schema, migration, state, default dosage, threshold, or write command must go back to the corresponding active implementation plan or be explicitly authorized by the product/architecture owner.

## 9. Minimum Acceptance Checklist

- Given the chief complaint "In real matches I often correct after the first shot, but my training scores are still going up", Coach prioritizes discussing the transfer problem instead of just reporting benchmarks;
- Given two different user goals for the same metric, Coach gives different priorities or verification methods;
- When target visual evidence is missing, Coach does not describe the input trace as a direct measurement of target reading;
- When the user reports pain/fatigue, Coach records it and adjusts/pauses, instead of continuing to increase dosage;
- If after a probe the user says the cue made them tenser, the next version of the prescription records that feedback and changes strategy;
- When a retest is not comparable, Coach outputs insufficient evidence and does not fabricate success or failure;
- Plan adjustments retain the old version, the reason, the basis, and new verification targets;
- Cross-session follow-ups can still retrieve the user's goals, main problem, cues already tried, results, and unresolved hypotheses;
- The final reply is short, specific, sounds like a person talking, and clearly states the next action and when to retest.

## 10. Research Materials and Factual Boundaries

This document summarizes common processes found in public services and teaching materials and does not endorse any coach, course, or training method. Public materials often omit failure cases, user selection bias, and long-term effects, so they can only serve as input for SOP design. Aiming Cookie's metric definitions, thresholds, causal explanations, and training dosages still need to be calibrated separately against this product's data and user goals.

