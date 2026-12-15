# x76 wiki Knowledge Base Review Report (2026-08-16)

Subject of evaluation: `x76-wiki-markdown-2026-08-16/` (x76.gg wiki export snapshot).
Comparison baseline: registry v7 (27 entries, exists only on the `feat/capture-generalization-knowledge-2026-08-15` branch, read via `git show`, working tree not touched).
This report is a read-only review artifact; all recommendations are for decision-making and do not constitute a to-do contract. The snapshot is for local reference only and is not distributed with the repository; any knowledge ingestion must be paraphrased and rewritten with the source cited, never copying body text verbatim.

## 1. Wiki Overview

- 101 articles (plus INDEX.md and CRAWL_NOTES.md; 2 pages returned 404 during crawling: `practice-improvement`, `half-sideways-strafing`).
- Cluster statistics (by crawled category + content semantics):

| Cluster | Article count | Volume | Content |
| --- | --- | --- | --- |
| Glossary concepts/theory | 86 | ~9.3K words | Term definitions, 50–150 words each, two-sentence pattern (definition + overview) |
| Strafe Guide training/movement | 8 (including 4 language variants) | ~17.5K words | Four substantive guides: Strafe Aim, Dodge, Angles, Geometric Positioning |
| Settings game-specific settings | 5 | ~2.4K words | BO4/GMod/NS2/Quake Live/CS2 skins, per-game configuration |
| Meta / Getting started | 2 | ~0.4K words | Server rules, welcome page |

Substantive knowledge density is concentrated in the four Strafe Guides; the value of the Glossary lies in terminology alignment and a few fragments of community consensus (bardpill, hit confirming, acc-based scoring, edge tracking, tensing).

Guide-level external acknowledgments: Shwill (view angle/velocity angle decoupling), Sam (Fundamentals of Strafe), Aimer7 (geometric positioning heuristics), bardOZ (bardpill training method).

## 2. Summary of Comparison Findings

Of the 27 entries in registry v7, 15 are community.* family entries, already covering: sensitivity/peripherals/grip/acceleration/transfer/score-farming context/practice intent/difficulty control/efficiency framework/confirmation-timing schools/reset continuity, etc. The wiki's conceptual core (aim taxonomy, tracking/clicking/switching family definitions, smoothness/speed/precision) overlaps heavily in semantics with our existing entries; most of it is "renamed terminology" rather than new knowledge.

The real gaps are concentrated in four categories:

1. **Named training method** (bardpill) — the registry has a difficulty-control framework but not this specific method;
2. **Internal subtype structure of the switching family** (speed vs evasive) — v7's target_switching has no subtype distinction, so prescriptions cannot be targeted;
3. **"Reading vs execution" capability decomposition + trainer boundary** — directly constrains diagnostic reasoning for the reactive/dynamic families;
4. **Scoring-system semantics** (acc-based scoring) — community consensus on jointly interpreting score/accuracy, usable with baseline Stats alone.

There is also a batch of "fold-in level" fragments suitable for merging into existing entries as minor version upgrades, as well as parts that should clearly be skipped.

## 3. Gap List and Proposed Skeletons (sorted by value)

### Tier 1: Directly strengthens diagnosis/prescription, supportable with baseline (Raw+Stats+Performance) data

#### 3.1 `community.bardpill-accuracy-anchored-progression` (proposed new)

- Source: articles/bardpill.md (named method, originating from player bardOZ)
- One-line summary: a training method anchored on accuracy with speed as the only knob — first play cleanly at slow speed, and only increase speed gradually while hit rate holds; a concrete routine for "building speed on top of control".
- topics: `static_clicking, accuracy_anchored_progression, speed_control`; family_scope: `static_clicking` (the wiki explicitly frames it as a static training method)
- category: training_cue; claim_level: `community_practice` (community_organization source ceiling)
- Data prerequisites: no extra requirements — the acc series + score/pacing all belong to Stats/Performance, and the matched retest mechanism already exists
- supported_uses: `explanation_only, candidate_experiment, scenario_prescription`
- Note: complementary to `community.difficulty-refinement-and-stress-test` (framework level); because the prescription form is concrete (a single actionable knob), it is recommended as a standalone entry rather than merged

#### 3.2 `community.speed-vs-evasive-switching` (proposed new)

- Source: articles/speed-switching.md, articles/switching.md
- One-line summary: switching splits into two subtypes — speed switching (low-TTK rapid consecutive kills, challenging transition rate rather than sustained tracking) and evasive switching (high-health erratically moving targets, closer to a target_switching×tracking hybrid); the subtype determines which scenarios to practice.
- topics: `target_switching, switching_subtype, transition_rate`; family_scope: `target_switching`
- category: mechanism; claim_level: `community_consensus` candidate, conservatively `community_practice`
- Data prerequisites: transition/settle metrics (`metric:target_switching.transition_time_ms`, `metric:target_switching.settle_duration_ms`, etc., already in v7) + outcome are enough to distinguish subtype performance
- Value: prescription targeting — "slow transition but accurate on arrival" and "fast transition but poor landing" map to different scenario variants; also fills in TTK→family classification logic (low TTK rewards clicking/switching, high TTK rewards tracking)
- supported_uses: `explanation_only, diagnosis_support, scenario_prescription`

#### 3.3 `community.reading-vs-execution-decomposition` (proposed new, or extend `community.aim-trainer-transfer`)

- Source: articles/dodge-guide.md §2.2–2.4 ("Reading Solves Half Your Aim", "Improving Reading")
- One-line summary: tracking/aiming = reading (knowing where to move the mouse) + execution (getting there) as two halves; trainer bots do not react or adapt to you, so only execution can be trained — "reading" cannot be isolated from trainer data, which is often why strong trainer players fall apart in real games.
- topics: `movement_reading, execution_split, trainer_boundary`; family_scope: `reactive_tracking, dynamic_clicking` (most relevant to reasoning limits)
- category: limitation; claim_level: `community_practice`
- Data prerequisites: no new metrics needed; the value lies precisely in limiting reasoning — poor post-change performance in the reactive family must not be directly attributed to mouse control
- Value: diagnostic guardrail (isomorphic to the existing forbidden_inferences mechanism) + strengthens the community framing of the transfer entry
- Note: semantically overlaps with `dynamic.speed-matching-and-reading` (whose topics already include movement_reading); at ingestion, choose one positioning: extend the old entry or create a new limitation entry

#### 3.4 `community.accuracy-multiplied-scoring` (proposed new)

- Source: articles/acc-based-scoring.md
- One-line summary: under a scoring system where score = hits × accuracy, a run with high volume but collapsed accuracy loses to a slow, clean run; optimal pacing keeps accuracy pressed near its ceiling.
- topics: `scoring_semantics, score_farming, pacing`; family_scope: all families (scoring systems are cross-family)
- category: mechanism; claim_level: `community_practice` (the formula itself is verifiable, but it lands at this level per source ceiling)
- Data prerequisites: score + accuracy both belong to Stats — baseline can directly detect the "score up accuracy down" pattern
- Proposed signals: `score up accuracy down` (consistent with signal_aliases style, can be hit by query_registry)
- Value: concrete detection semantics for score-farming contexts; provides an observable signal for `community.score-farming-context`

### Tier 2: Valuable, but dependent on user verbal reports or explanation layer only

#### 3.5 `community.edge-tracking-underaim` (proposed new)

- Source: articles/edge-tracking.md
- One-line summary: on targets that reverse back and forth, deliberately hugging the trailing edge of the hitbox (underaiming) makes the correction needed at the reversal smaller and reacquisition faster — it is a strategy, not purely an error.
- topics: `trailing_edge, deliberate_underaim, reacquisition`; family_scope: `predictable_tracking, reactive_tracking`
- category: limitation (as an alternative explanation); claim_level: `community_practice`
- Data prerequisites: **requires target-relative geometry (edge position), which baseline lacks** — must carry quality_prerequisites restrictions, supporting only explanation_only + user-verbal-report triggering; it is forbidden to automatically treat "lagging behind the target" as a defect
- Value: supplies counterexamples for tracking lag/trailing signals, preventing over-diagnosis

#### 3.6 `community.overshoot-sensitivity-trigger` (proposed new, or merge into `community.task-specific-sensitivity`)

- Source: articles/over-flicking.md
- One-line summary: persistent overshoot with sensitivity unchanged for a long time → a community rule-of-thumb trigger that "sens may be too high to control", leading into a single-variable experiment of lowering sens.
- topics: `sensitivity, overspeed_flick, settings_experiment`; family_scope: `static_clicking`
- category: mechanism; claim_level: `community_practice`
- Data prerequisites: **overshoot itself requires visual judgment and cannot be labeled from input only** (consistent with the existing "Do not label input-only corrections as visual overshoot" prohibition) — it can only be triggered by user verbal report; experiment validation can use matched retest Stats
- Value: adds a high-frequency trigger condition to the sensitivity experiment entry; incidentally absorbs the under-flicking dual ("not committing enough" → cue to commit more fully)

#### 3.7 `community.vrt-response-floor` (proposed new)

- Source: articles/vrt.md, articles/reactivity.md
- One-line summary: visual reaction time is a hard floor for reactivity; change response/reacquisition cannot be infinitely fast; when interpreting reactive family metrics, a physiological floor on the order of human VRT should be reserved.
- topics: `reactivity, response_floor`; family_scope: `reactive_tracking`
- category: limitation; claim_level: `community_practice` (glossary level; if attached at ingestion to academic sources we already have, it can be upgraded separately)
- Data prerequisites: no new metrics needed; this is expectation management
- Value: prevents treating a reacquisition_time near the physiological floor as a trainable gap

### Tier 3: Mechanism/normalization value, deferred or low priority

#### 3.8 `community.target-angular-demand-math` (recommend deferring ingestion, keep as reference for now)

- Source: articles/angles-guide.md §7 (complete mathematical derivation)
- One-line summary: target motion is decomposed by view angle/velocity angle into a lateral component (must be tracked) and a radial component (free): `v_lateral = v·cosθ`, angular velocity `ω = v·cosθ/r`, required hand speed `= cm/360 / 360° × ω` — "angles don't slow targets down, they only change the projection".
- Value: a normalization theory for tracking demand across scenarios/sensitivities (required hand speed for the same target at different cm/360 can be converted directly); diagnostic application requires target geometry (absent in baseline), but hand-speed/sensitivity conversion depends only on input + settings
- claim_level: the math is deterministic geometry, but ingested via a community_organization source it can only land at `community_practice`; a separate product contract path via independent derivation can be discussed separately
- Data prerequisites: `quality_prerequisites: input_kinematics_available + settings(cm/360)`; the target angular velocity part is marked as limitation

#### 3.9 `community.strafe-relative-speed-ladder` (recommend deferring; limited value during the movement_aiming outcome-only stage)

- Source: articles/strafe-aim-guide.md §4–6
- One-line summary: relative speed ladder of strafe forms — mirroring 0.00v / HSW mirroring 0.29v / HSW anti-mirroring 1.71v / anti-mirroring 2.00v; forms can be switched freely (movement-aim independence).
- Value: if strafe/movement scenarios are supported in the future, or a user asks "why is this strafe scenario harder", this is a ready-made difficulty ladder; currently movement_aiming is outcome-only, so it can only serve as an explanation layer
- Data prerequisites: movement telemetry unavailable — attach to the existing outcome-only boundary

### 3.10 Fold-in fragments (no new entries; minor upgrades to existing entries with entry_version+1)

| Fragment | Source | Target entry |
| --- | --- | --- |
| Brief bursts of exertion are themselves part of aiming (fast flicks need momentary tension); the skill is "tense when needed, relax otherwise" | tensing.md | hypothesis.tension-management |
| hit confirming (briefly focusing to confirm lock before clicking) as a named school | hit-confirming.md | community.qiluno.confirmation-timing-schools |
| Conditions for resetting: frequent resets only at low cm/360, do it at natural pauses, hitting the edge at low sens is a real risk | mouse-resetting.md | community.qiluno.reset-as-continuity |
| chasing / trailing / leading terminology mapping (user verbal terms ↔ lagging correction / phase lag / lead) | chasing.md, trailing.md, leading.md | dynamic.speed-matching-and-reading, tracking.predictable-speed-matching |
| Three-way grip spectrum (palm = stable ↔ fingertip = agile, claw in between; adapt to hand shape/mouse shape/sens) | mouse-grip.md, claw/palm/fingertip-grip.md | community.adaptive-mouse-grip |
| Adjusting difficulty via timescale (slow down to learn patterns, speed up to pressure reactions) + farming scores via timescale counts as cheesing | timescale.md, cheesing.md | community.difficulty-refinement-and-stress-test, community.score-farming-context |
| Bot parameters (size/health/count/dodge pattern) determine what a scenario trains | bot.md, scenario.md | Explanatory material for scenario_prescription in each family entry |
| "LG duels are one of the best forms of tracking training" | ql-startup.md | community.aim-trainer-transfer |

## 4. Skip List and Rationale

| Skipped content | Article count/scope | Rationale |
| --- | --- | --- |
| Game-specific settings guides | bo4-guide, gmod-config, ns2-settings-guide, ql-startup (main body), skz-skins-guide | Per-game configuration and skin operations, no generalizable training knowledge |
| Main body of PvP adversarial strategy | Most of dodge-guide (reading intent, conditioning, feints, control, positioning library), main body of geometric-positioning-guide | PRD boundary: we analyze trainer data and have no data source for opponents/positioning/health; conclusions cannot be turned into diagnoses or prescriptions |
| Settings-style correlations (aggressive = high sens + high FOV, etc.) | dodge-guide §6.1 | Correlational statements that depend on match style data; no data source |
| Game mechanics vocabulary | hitscan, projectile, leading, travel, arc, trajectory, recoil, spread, rof, ttk, utility, crosshair, reticle, fov, verticality, third-person-shooter, counter-strafe, gamesense, map, mechanical-skill, crosshair-placement, target-acquisition | Educational glossary; no data interface with the kinematic diagnosis of the 7 major families (TTK→family logic already absorbed into 3.2 via fold-in) |
| CPS | cps.md | Anti-metric positioning ("accurate, rhythmic clicking beats frequency"); one-line fold-in value, not ingested separately |
| blink (Overwatch teleporting targets) | blink.md | Single-game mechanic; the reacquisition concept is already covered by reactive entries |
| Language variants | The fr/ja/ko/zh four versions of strafe-aim-guide | Already covered by the EN version, no independent increment |
| Community governance and meta pages | meta--server-rules, getting-started--welcome | Server rules/welcome page, not training knowledge |
| coach, vod entries | coach.md, vod.md | Belong to our product's own domain (Coach video explanations), not external knowledge to be ingested |
| 404 missing pages | practice-improvement, half-sideways-strafing | Crawl failed; the practice-improvement guide referenced by dodge-guide is missing, so be aware the reference chain is broken |

Items that duplicate the existing 27 entries and are therefore not listed as gaps: sensitivity/cm-360/dpi/edpi/acceleration (already covered by task-specific-sensitivity and mouse-acceleration-context), aim-types/aim/aim-theory/mouse-control/pathing/speed/smoothness/precision/accuracy (covered by the family definitions and the efficiency framework), deliberate-practice/cheesing (covered by practice-intent and score-farming), flicking/micro-correction (covered by flick-stopping-strategies and flicking-terminal-control), strafing/strafe-aiming/mirroring/anti-mirroring/movement-aim-independence/strafe-scenarios (the movement family boundary is already defined; for the theory layer see 3.9).

## 5. Ingestion implementation notes (for the knowledge base file-based refactor)

1. **Source registration**: register the x76 wiki as a whole as a single `community_organization` source (suggested source_ref `community.x76-wiki`), retrieved_at 2026-08-15, locator using the wiki URL + the SHA-256 of INDEX.md; the claim ceiling is then capped at community_practice by the schema's `_SOURCE_CLAIM_CEILING` — unless we separately attach academic sources, it is recommended that this entire batch start at community_practice; err low rather than high.
2. **File-based adaptation**: the four Tier 1 items (3.1–3.4) and three Tier 2 items (3.5–3.7) are suitable as standalone knowledge files (each a complete claim unit, including a cue/dose_guardrail/matched_retest skeleton, with signals attached to observable Stats/Performance items); the two Tier 3 items are better suited as mechanism-type reference files, with supported_uses to be upgraded once target geometry or strafe scenario support is in place.
3. **Retrieval alignment**: query_registry scores by signal(+16)/metric(+8)/topic(+4)/use(+2) — new entries must attach existing v7 metric_refs (e.g. `metric:target_switching.transition_time_ms`) and family topics, otherwise they will not be recalled; signals such as `score up accuracy down` should also be registered in signal_aliases.
4. **Fold-ins go through minor versions**: fragments from section 3.10 upgrade existing entries via entry_version+1, without creating new files, to avoid registry bloat.
5. **Citation discipline**: robots declares `ai-train=no, use=reference` — all ingested text must be paraphrased and rewritten, never copied verbatim; recording URL + SHA-256 in the source block is sufficient for traceability.
6. **Suggested implementation order**: 3.1→3.4→3.2→3.3 (sorted by prescription value density); Tier 2 follows once the data-prerequisite annotation mechanism is ready.

## 6. Review process notes

- registry v7 was read via `git show feat/capture-generalization-knowledge-2026-08-15:knowledge/coach/registry.v7.json`, the schema follows `knowledge/coach/schema.v3.json` (already on main), and consumption logic references `kovaak_tracker/coach/knowledge_registry.py` (v3 validation + query_registry scored recall).
- All 101 articles were read in full (about 29.5K words in total; the four substantive guides were read closely in full, and the glossary was reviewed in its entirety).
- No product code, registry, documentation system or git working tree was modified; this report is a new untracked file at the repository root.
