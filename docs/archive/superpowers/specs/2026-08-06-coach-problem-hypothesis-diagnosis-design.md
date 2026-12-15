# Coach Problem-Hypothesis Diagnosis Design

> **Status: active.** Diandian confirmed this contract on 2026-08-06 and authorized completion of the corresponding functionality.

## 1. Purpose

Analysis remains responsible for traceable measurement, rule-based observations and evidence localization; Coach is responsible for organizing one or more observations into a single functional main problem the user can understand, and for progressively ruling out candidate causes through follow-up questions, low-risk experiments and retests. Coach must not stop at restating metrics, and must not present unmeasured physical state, cognitive causes or device fit as fact.

This contract fills in the missing problem compilation and soft start in the existing `Knowledge Registry -> Coach context -> TeachingSession -> Training Plan -> retest` chain, without building a second Registry, session, plan, message routing or diagnosis store.

## 2. Responsibility Boundary

| Layer | Responsible for | Not responsible for |
|---|---|---|
| Analysis | Measurement, quality status, rule-based observations, issues, metrics, evidence and limitations | Final attribution, user questioning, device recommendations, training relationships |
| Problem compiler | Combining signals that support the same functional problem within the same family, selecting one main problem, retaining counterexamples and missing evidence | Cross-family total scores, body/reading/device causal determinations, writing user facts |
| Coach | Explaining the main problem in natural language, stating uncertainty, giving at most two candidate causes and asking one discriminating question | Exposing internal schema/scores, advancing multiple problems at once, fabricating user answers |
| TeachingSession | Storing the teaching phase of the current main problem, user-confirmed candidates, practice and retest status | Inferring state back from Provider text, replacing Profile or Training Plan |
| Knowledge Registry | Providing versioned mechanisms, alternative explanations, counterevidence, cues, experiments, retests and sources | Automatically proving any user's cause |

## 3. Functional Problem Groups

The compiler aggregates only within comparable, same-family Analysis contexts; explicitly selected issues still take priority. The first-version functional problem groups are:

- Arrival and finish control;
- Confirmation timing for dynamic clicking;
- Slow target acquisition;
- Speed matching and movement reading;
- Direction-change response and reacquisition;
- Correction burden in sustained following;
- Switching transfer and arrival.

Problem groups are not new metrics or new diagnostic rules. Each group only lists mappings to existing issue signals / observations / metrics; without a grounded issue, no problem is generated from raw values, user free text or model guesses. Across multiple Analyses, same-group problems that recur and have supporting evidence take priority; without repeated evidence, sort by existing explicit selection, teachable scenario and issue priority. Different families are not combined into an "aim total score".

## 4. Compiled Problem Contract

Only one main problem is compiled at a time, and the output includes at least:

- `problem_id` and a user-facing `problem_label`;
- `evidence_strength`: `limited | supported | repeated`;
- 1-4 `supporting_evidence` items, each retaining its context/analysis/issue/metric source;
- 0-2 `counterevidence` items; when no usable counterexample exists, `counterevidence_status=not_observed` must be stated explicitly, and it must not imply a check was already performed;
- One `primary_hypothesis` and at most two `alternative_hypotheses`;
- One `discriminator_question` or one reversible, single-variable `discriminator_experiment`;
- References to existing Registry, cue, dose, matched/near-transfer retest (only when supported by current knowledge and scenario contracts).

`limited` means only a single or descriptive sign; `supported` means multiple mutually supporting grounded observations within the same Analysis, or one observation that also has a qualified counterexample check; `repeated` means at least two comparable Analyses support the same functional problem and it has not been overturned by counterevidence. Evidence strength is not clinical confidence and does not prove a cause.

## 5. Coach Conversation Contract

Coach's first-turn order is fixed as:

1. State in one sentence the functional problem most worth addressing first;
2. Explain in 1-2 sentences which observations jointly support it, and state the evidence strength;
3. State explicitly "this cannot yet determine the cause";
4. Propose one main possibility and at most two alternative explanations;
5. Ask only one question that can discriminate between the candidates.

Only after the user answers may Coach advance candidates within the existing TeachingSession. When the user's answer cannot be uniquely mapped, continue by asking one narrower question, and do not mistake synonyms or negative answers for confirmation. When the user asks for an explanation, explain directly first; only after the user explicitly continues or accepts the experiment may it proceed to cue, single-variable practice, execution confirmation and retest. When the retest does not support it, the original hypothesis must be downgraded or overturned.

## 6. Body, Reading, And Peripheral Boundaries

- "Gripping too tightly" may only be a candidate after user self-report or a reversible experiment; the trace cannot measure grip force, muscle activation, posture or pain.
- "Slow reaction" must distinguish response after target change, visual/system latency, target acquisition and reacquisition, and must not present a single latency metric as general reaction ability.
- `reading` refers to continuously extracting direction, speed, acceleration/deceleration and direction-change cues; it is a candidate only when the corresponding target-relative data and quality gate are available, and it is not equivalent to reaction time.
- "Unsuitable mouse" may only be a deferred device-fit hypothesis. First ask about comfort, self-reported hand shape/grip, current device characteristics, whether symptoms appear across tasks, and whether system latency exists; first offer free, reversible, single-variable troubleshooting, and do not proactively recommend purchases or specific models.
- Pain, numbness, weakness or persistent discomfort stops the experiment immediately; Coach does not provide medical diagnoses.

## 7. Analysis Soft Start

When the Provider status is `ready`, the user opens a completed Analysis for the first time, and that Analysis can produce a grounded problem:

- The frontend expands the existing Coach;
- The backend atomically attaches that Analysis context and creates an existing agent run with `initiator=system` and `trigger_ref=analysis:<id>`;
- The same owner + trigger is successfully created only once; refreshes, retries and multi-window concurrency must never cause duplicate messages;
- The system run writes no user message and never fabricates anything the user said; it only writes the Coach assistant message and the existing run/event;
- The first turn presents only the problem, evidence, uncertainty and one discriminating question, and does not advance the TeachingSession phase;
- Only after the user answers or explicitly continues may an ordinary user-initiated run advance the TeachingSession.

Fail closed when the Provider is unavailable, the Analysis is incomplete, there is no grounded problem, the context is unavailable or an active Teaching run already exists; Analysis and History remain available.

## 8. Data And Privacy

The problem compiler consumes only the existing bounded Coach context, Registry entries and owner-scoped Profile snapshot. It does not receive Raw traces, MP4, raw CSV/protobuf, paths, credentials or cross-owner data. The compiled problem is a turn-local derived contract; long-term state continues to be carried by TeachingSession, Profile and Training Plan, with no parallel problem database added.

## 9. Verification

- Unit tests cover each functional problem group, no cross-family merging, explicit issue priority, evidence strength, counterevidence and fail closed when there is no problem;
- Python/TypeScript strictly validate the same TeachingTurn fields; the Provider cannot expand evidence, causes, problem count or question count;
- Registry Python/Node parity, readability of historical versions and new-version source/claim/experiment constraints pass;
- Concurrent soft starts produce only one run, zero user messages and one assistant message, and preserve the session phase;
- Frontend tests prove that completing an Analysis triggers one soft start, ordinary opens/refreshes do not repeat it, and it is not triggered when the Provider is not ready;
- Real Provider/Tauri, real KovaaK and hardware performance remain independent field/release Gates, and must not be disguised as closed by automated tests.
