# Making Peripheral Recommendation Capability Explicit and Interview Input

> Status: 2026-08-01 assessment / interview input. This document organizes the signals the current project can actually see into a starting point for round-by-round interviews. It is not a PRD, Architecture, active spec or implementation plan, and it does not authorize directly implementing a product catalog or recommendation API.

## 1. Purpose

The end goal is for Coach, when evidence and user context are sufficient, to give multiple specific peripheral models with explanations, and to open purchase links after the user explicitly requests them.

For now, do not ask about models. The first step is to extract the peripheral judgment knowledge Diandian already has into reusable knowledge cards:

```text
Aim diagnosis and training advice -> user's explicit peripheral intent -> possible peripheral feature needs -> user confirms the problem -> low-cost validation -> snapshot spec filtering -> verified models -> purchase links
```

Here, "possible peripheral feature needs" is not a causal diagnosis. Only when user reports, single-variable experiments and comparable retests jointly support it may Coach raise the credibility of that candidate.

## 2. Facts actually visible in the current project

### 2.1 Deterministic inputs and metrics

- Windows Raw Input records relative `dx/dy`, timestamps and mouse buttons only within the KovaaK process gate; it describes input kinematics, not mouse model, weight, shape, friction or grip.
- Stats / Performance provide the scenario, challenge time window, kill/hit events and available configuration; MP4 mainly provides visual replay, problem localization and visual evidence.
- Current analysis can expose motor performance such as speed, correction count, settle time, `reverse_ratio`, SPARC and tracking error. These are evidence of "what happened in the movement", not evidence of "which hardware caused it".
- The local calibration profile actually stores `cm_per_360` and `fov`. `dpi` and `sensitivity` are currently only output compatibility fields and do not form usable persisted device-setting facts.

### 2.2 Facts the user must supply

The current system cannot reliably obtain the following information from Raw Input or traces; it can only be provided by user reports or later experiments:

- Current mouse, mousepad, mouse feet and settings;
- Hand length/width, actual grip, and whether finger and wrist space is constrained;
- Where the user feels "something is off", and whether there are changes in friction or sense of control;
- Safety-related feedback such as fatigue, pain, numbness or weakness;
- Budget, region, weight preference, wireless/wired trade-off and purchase channel.

### 2.3 Available validation methods

- Keep the scenario, sensitivity and other conditions unchanged, and change only one peripheral feature or setting;
- First do an immediate same-condition retest, then a delayed same-condition retest;
- Record near transfer and main-game transfer separately; never treat a trainer score improvement directly as proof the purchase worked;
- When the user reports discomfort, stop the related experiment first, and do not automatically interpret it as a particular hardware or physical cause.

## 3. Actual boundaries of current peripheral knowledge

Knowledge Registry v4 already has peripheral-related sources and boundaries, but they are not a product catalog:

| Knowledge entry | Currently allowed use | What it explicitly cannot do |
|---|---|---|
| `community.friction-and-surface` | Explain friction and mousepad/mouse feet differences; run single-variable experiments after the user raises it | Cannot infer pad or feet problems from Raw Input; cannot make a purchase a prerequisite for training; no friction coefficient measurement |
| `community.task-specific-sensitivity` | Explain task-related sensitivity trade-offs; run user-chosen settings experiments | Cannot claim a perfect sensitivity exists; cannot infer muscle usage from `cm/360` |
| `community.adaptive-mouse-grip` | Explain grip and comfort topics | Explanation only; cannot infer grip, posture, force application or medical state from traces |
| `community.mouse-acceleration-context` | Explain acceleration mapping; run reversible settings experiments after user confirmation | Cannot modify settings automatically, and does not read or verify the actual acceleration curve |
| `hypothesis.tension-management` | Only after a user report, run an experiment around one cue with matched retests | Cannot say the system "detected tension" or diagnose causes in muscles, joints, grip or pain |

## 4. How far existing Coach behavior can go

- When the user proactively asks "should I switch mouse/peripherals", Coach can first ask what specific problem the user wants to solve.
- Without repeatable observations or user context, the current safe answer is "not enough to support switching mice", and it will not proactively insert product suggestions.
- With a user report and a suitable Registry entry, it can explain a possible feature and suggest reversible validation.
- Existing `TeachingSession`, confirmation, execution records and retest records can carry the factual boundary of training experiments; the existing formal Training Plan compilation chain is mainly bound to reviewed scenario prescriptions, and there is not yet a fact contract dedicated to peripheral products or peripheral experiments.
- Current business code still has no product candidate ranker, regional price/stock facts, affiliate fields or purchase link UI; however, the repository already has a one-time mouse spec snapshot that can serve as the product fact input for a later knowledge contract.

### 4.1 Situations that should not proactively trigger peripheral recommendations

Based solely on the following analysis phenomena, never proactively list a mouse, mousepad or mouse feet as the solution:

- Multiple corrections needed after reaching the target;
- Slower landing, high correction count, or insufficiently smooth trajectory;
- Persistently poor `reverse_ratio`, `corrective_count`, settle time or SPARC;
- The user has not proactively reported device problems, comfort problems or settings changes.

These phenomena by default belong to aiming hand control, movement strategy or training issues. At most they help Coach choose training observations and retests; they do not constitute evidence of a hardware limitation.

### 4.2 Mouse product fact layer and usage boundaries

The mouse product facts already connected to the knowledge contract have two layers, both local one-time snapshots, not live inventory or auto-updating sources:

- `artifacts/eloshapes/snapshots/eloshapes_mouse_catalog_2026-07-31T211736Z.json`: 1,617 unique mouse records with 65 fields, scraped on 2026-07-31. It can be used to check static specs such as brand, model, variant, dimensions, weight, shape, hump, front flare, side curvature, left/right-hand compatibility, connectivity, sensor, switches and encoder; every use must retain the snapshot date and source.
- `artifacts/eloshapes/marketplace-mapping/marketplace-mapping.json`: 171 JD `identity_verified_candidate` entries. Each must have EloShapes ID, brand, model, variant, numeric SKU, canonical product URL, product title, evidence URL and verification time all checked before it can enter purchase candidates. It does not prove current stock, nor is it an affiliate link.

| Layer | Usable fields/states | What Coach can say or do | Content that must stay within the layer and cannot be treated as Coach recommendation facts |
|---|---|---|---|
| Coach conversation and advice | User-reported current device and experience; snapshot specs after exact matching, such as brand/model/variant, dimensions, weight, shape, hump, side curvature, grip compatibility and connectivity; same-condition retest results | Explain relative features in plain language, e.g. "you want a slightly lighter option"; compare static specs of the current device and candidates; state that this is only an option pending validation, without presenting it as the cause of the problem | EloShapes ID/handle, search aliases, SKU, canonical URL, evidence URL, store, verification time, stock or price claims; cannot assume the specs of the current model when it has not been checked |
| Retrieval and matching | EloShapes ID/handle; brand, model, variant; Chinese names, abbreviations and community nicknames in `catalog-aliases.json`; full-catalog pending/research status and snapshot source | Normalize the device name reported by the user to one exact snapshot record, then filter candidates by confirmed features | Aliases and search results only aid retrieval and cannot prove product identity; `jd_unresolved` and `taobao_not_verified` only indicate insufficient review evidence and must not be described as "not sold" or "not found" |
| Operations and purchase | `identity_verified_candidate` in the mapping, JD `product_id`, `canonical_url`, `listing_title`, `seller/store`, `availability`, `match_confidence`, `evidence_url`, `checked_at`, `reason`; later affiliate conversion results | After the product backend re-converts the link and confirms it is clickable, provide a purchase entry for the selected model | Raw `canonical_url` cannot be used directly as a promotional link; historical `availability` cannot be treated as live stock; Taobao `item_id=0` must remain `not_verified` and must never be guessed or fabricated |

This current batch of data covers only mice. Mousepad glide, mouse feet (skates) and friction do not yet have an equivalent fact layer usable for model filtering and purchase identity verification; even if the user confirms they "want something faster/slower", we can currently only discuss characteristics and single-variable experiments, and cannot use that to give mousepad or mouse feet models, stock or links.

### 4.3 Admission order from performance to purchase entry point

1. **Complete the aim diagnosis first.** By default Coach gives training or retest suggestions and does not proactively promote peripherals. This path is entered only when the user proactively asks about peripherals, or explicitly agrees to continue after the diagnosis ends.
2. **Write performance as a candidate direction, not a hardware conclusion.** For example, a confirmed "slow to start and slow to brake" can lead to "you may want to try a lighter mouse"; competing explanations such as training, settings and fatigue must still be kept. When there is no user-reported device problem, phenomena such as repeated corrections or slower landing stay within training analysis.
3. **Collect the facts that can change the judgment and run a retest.** First ask about the current mouse and mousepad, and what the user feels is off; then confirm subjective feel, hand length, grip style and sense of support as needed. Keep the scenario, sensitivity and other conditions unchanged, change only one variable at a time, and confirm that this characteristic direction is worth pursuing.
4. **Filter the snapshot by relative characteristics.** Only after the current model is exactly matched can its weight, dimensions and shape be used as the baseline; candidates must first satisfy the confirmed feel/characteristics, then be compared against snapshot specs. When the current model cannot be exactly matched, do not fabricate a baseline; only continue clarifying or stop at characteristic suggestions.
5. **Model and purchase entry point each pass their own gate.** Only when a candidate both exists in the mouse snapshot and has a JD `identity_verified_candidate` mapping whose brand/model/variant match exactly does it become a specific model candidate. Without an exact mapping, discuss only characteristics and give no model or purchase link. Even when a mapping exists, only the purchase/affiliate layer may convert the canonical URL into a final link usable for that session; if conversion fails, the product is delisted or its status is invalid, the link is not clickable.

3D shape does not enter the above gates for now: there is currently no verified, redistributable GLB artifact. It may become a future shape-viewing capability, but cannot be a dependency for current model comparison or purchase recommendations.

## 5. Interview knowledge card format

Handle only one peripheral question at a time; Diandian's answers are first recorded as interview sources and are not directly promoted to general rules. Each card contains:

1. **What the user would say**: without metric names or jargon;
2. **Minimum facts to follow up on**: ask only questions that can change the judgment;
3. **Possibly involved peripheral characteristics**: e.g. size, shape, weight, balance, surface, mouse feet or settings;
4. **Competing explanations**: the same performance may also come from training, sensitivity, visual conditions or fatigue;
5. **Low-cost validation to do first**: change only one variable at a time;
6. **What results allow entering model filtering**;
7. **Unsuitable model characteristics, exceptions and counterexamples**;
8. **Evidence level and scope of applicability**: personal experience, community practice, experimental results or product facts.

### 5.1 Interview card: user proactively asks to switch mice

> Source: Diandian peripheral recommendation interview, 2026-08-01. This is currently a user-experience rule, not a verified general product rule.

Trigger condition: the user proactively says they want to switch mice but provides no other context.

The first round collects only two things:

1. The mouse and mousepad currently in use;
2. What the user feels is the main problem with the current mouse.

The recommended natural phrasing is:

> What mouse and mousepad are you using now? What do you feel is the main problem with your current mouse?

Until these two facts are obtained, do not move on to size, weight, grip style, surface or specific model recommendations.

### 5.2 Interview card: sustained tracking performance and peripheral candidates

> Source: Diandian peripheral recommendation interview, 2026-08-04. This is currently a user-experience rule, not a verified general product rule.

Sustained tracking can be described in finer detail as: consistently lagging or leading, only catching up after direction changes, persistent speed mismatch, excessive off-target count/duration/time to reacquire, back-and-forth correction, and a trajectory that is not smooth enough.

The user might say: "The mouse feels a bit sticky and jerky when moving."

- Consistently lagging/leading, following direction changes, speed matching, going off-target and reacquiring, back-and-forth correction: by default these remain aim control, movement strategy, training or settings topics, and peripherals are not listed as candidates because of these performances.
- Trajectory persistently not smooth enough: once the user has proactively agreed to discuss peripherals and the current mousepad information has been obtained, the candidate direction "try a slightly faster mousepad" may be kept.

This is not asserting "the mousepad is too slow" directly from the smoothness field. Until the user's subjective feel of the current surface and a same-condition single-variable retest are filled in, Coach can only present it as a direction to try; the mousepad product fact layer has not yet been built, so no specific model or link can currently be given.

## 6. Interview rules

- Ask only one question at a time, generating the next question from the previous answer;
- First describe the situation in plain user language, then give metric explanations when necessary;
- Do not rewrite "poor performance" as "caused by hardware";
- Do not require the user to first understand internal names such as `reverse_ratio` or SPARC;
- Multiple possibilities may be kept as multiple candidates, but each candidate must have a corresponding follow-up question and validation method;
- Specific models and links come only after the characteristic rules are stable: models additionally require a corresponding snapshot and exact identity mapping, and purchase links additionally require conversion by the purchase/affiliate layer for that session; if any condition is not met, stop at the characteristic and experiment layer.
