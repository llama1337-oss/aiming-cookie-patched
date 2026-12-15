# Coach Knowledge Base Consistency Audit Report (registry v7, 2026-08-16)

Read-only audit; no product code, registry, docs or git working tree were modified. This report file is an untracked artifact and is not committed.

## 1. Scope and Method

- **Subject**: `knowledge/coach/registry.v7.json` (27 entries, 46 sources, feat branch `feat/capture-generalization-knowledge-2026-08-15`), cross-checked against `registry.v6.json`, `schema.v3.json`, `migrations/2026-08-15-v6-to-v7-audit.json`.
- **Source-of-truth verification**: `kovaak_tracker/metric_definitions.py`, `advice.py`, `advice_tracking.py`, `advice_dynamic_clicking.py`, `advice_target_switching.py`, `native_flicking_analysis.py`, `flicking.py`, `coach/knowledge_registry.py`, `coach/diagnosis.py`, `coach/agent_tools.py`, `coach/agent_kb.py`, `webapp/backend/worker.py` (tier→analyzer dispatch), `kovaak_tracker/scenario_profiles.py`.
- **Product boundaries**: `docs/PRD.md` §5.7 and the launch family decision, `docs/ARCHITECTURE.md` §2.3 (the multimodal / input_native / video_fallback three tiers and the baseline contract).
- **Method**: First programmatic cross-referencing (building a matrix over signals / metric_refs / claim_level / family_scope / expected_direction / sources, a per-entry JSON diff v6↔v7, and v1→v7 signal-surface lineage tracing), then close semantic reading of candidates for confirmation. Both registry versions pass `validate_registry()` (no violations at the structural contract layer; the validator-enforced source ceiling / applicability / capability ladder all hold).
- **Actual v6→v7 changes** (much smaller than the file size difference suggests — the size difference is mostly formatting): only 2 entries each gained new metric_refs — `tracking.control-smoothness` added `metric:decel_frac`, `metric:path_efficiency`, `metric:reverse_ratio`; `static.flicking-terminal-control` added `metric:decel_frac`, `metric:path_efficiency`. The other 25 entries are byte-for-byte unchanged, and signal_aliases and sources are unchanged. The v7-specific contradictions in this report stem mainly from this small change and its interaction with existing contracts.

**Summary of conclusions**: 7 true contradictions (high 0 / medium 3 / low 4); 7 apparent contradictions clarified; 2 design tensions. Consistency at the content layer (Coach framing, assertion boundaries, claim grading) is good; contradictions are concentrated in the interface layer (naming/existence drift between registry tokens and pipeline tokens, v7 forward-looking wiring with no consumer) and a small number of intra-entry "text vs. structure" misalignments.

---

## 2. Results by the Six Categories

### Category 1: Inter-entry content contradictions — no true contradictions found

Entry combinations sharing a mechanism/signal were checked pair by pair; the following high-risk concepts are framed consistently across all 27 entries (they corroborate each other via forbidden_inferences, and no pair makes opposing assertions):

- **Physical causes cannot be inferred from kinematics**: `static.flicking-terminal-control.forbidden_inferences` ("Do not infer grip, muscle tension, or pain."), `tracking.control-smoothness` ("Do not infer tremor, tension, or muscle activation."), `community.adaptive-mouse-grip`, `community.flick-stopping-strategies`, `community.qiluno.reset-as-continuity`, `hypothesis.tension-management` ("Do not say tension was detected.") — the stance is unified.
- **Must not be called reaction time**: consistent across the four entries `dynamic.click-error-and-acquisition`, `dynamic.speed-matching-and-reading`, `tracking.predictable-speed-matching`, `tracking.reactive-change-response` ("Do not call this reaction time." / "Do not call phase lag reaction time." / "Do not call this slow reflexes.").
- **Prediction/leading requires predictability evidence**: the stop_adjust_rule of `dynamic.speed-matching-and-reading` is consistent with "leading depends on predictability" in `community.linear-clicking-strategy`; `tracking.predictable-speed-matching` MECH[1] ("being ready for a change does not justify turning early") points the same way as `tracking.reactive-change-response` SCOPE ("When the target has not changed, an early turn is not evidence of a successful change response.").
- **Interpretation of shared metrics**: `metric:sparc` is attached to 3 entries (static / control-smoothness / tension-management), `metric:correction_burden` to 2, and after v7 `metric:decel_frac`/`path_efficiency`/`reverse_ratio` to 2 — each entry's interpretation is compatible (static = input-side observation, control = trajectory property with error/coverage guardrails, tension = hypothesis layer), and no group makes opposing assertions.
- **expected_direction on shared metrics**: `metric:tracking_error`/`time_in_radius` are attached to both `tracking.control-smoothness` (comparison_only) and `tracking.predictable-speed-matching` (target_band) — see apparent-contradiction clarification S1; semantically compatible.

One framing tension related to Category 1 is filed under design tension T1 (see §4).

### Category 2: Intra-entry contradictions — 2

**M3 [Low] `hypothesis.tension-management`: stop_adjust_rule references an evidence type this entry does not have**
- Involves: `hypothesis.tension-management.stop_adjust_rule[0]` (section_ref `hypothesis.tension-management.stop_adjust_rule`)
- Original text: "Stop the experiment for discomfort or when matched and near-transfer evidence do not support it."
- Point of contradiction: this entry's supported_uses stop at `candidate_experiment`, and at that tier the schema **forbids** the `near_transfer_retest` field (`schema.v3.json` entry.allOf, 2nd branch); the entry indeed lacks that field. Yet the stop rule requires judging by "near-transfer evidence" — it references evidence that the entry itself neither defines nor commits to obtaining. Control: `static.flicking-terminal-control` also mentions near transfer, but it is backed by a `near_transfer_retest` field (scenario_prescription tier), so it is self-consistent.
- Suggested fix: change the stop rule to depend only on matched retest ("…when matched-retest evidence does not support it"), or raise this entry's capability tier and add near_transfer_retest.

**M5 [Low] `static.flicking-terminal-control`: newly added metric:path_efficiency exceeds the entry's own definitional scope**
- Involves: `static.flicking-terminal-control.definition` + `.metric_refs` (new in v7)
- Original text: definition (section_ref `static.flicking-terminal-control.definition`) — "Input-derived terminal control describes **settling and corrections after** a static flick; it is not target-relative error without a reliable target track."; observation_refs likewise contain only `event.flick` / `metric.terminal_control`.
- Point of contradiction: `path_efficiency` is path geometry of the **entire movement** (`metric_definitions.py`: "ratio of straight-line displacement to actual path length"), including the primary movement phase, not "settling and corrections after the flick". The migration audit's rationale "Terminal control is deceleration control" can only cover `decel_frac`, not `path_efficiency`. The retrieval surface (metric_refs) is larger than the definitional surface (definition/observation_refs).
- Suggested fix: either narrow metric_refs (remove path_efficiency), or explicitly state in definition/alternative_explanations that path geometry serves as indirect evidence of terminal control, along with its boundaries.

### Category 3: Signal and alias layer contradictions — 1 true contradiction + 2 clarifications

**M2 [Medium] Dangling alias: `'throughput low' → 'throughput below reference'`; the target signal has not been declared by any entry since v2, yet the pipeline still emits it**
- Involves: `registry.v7.json.signal_aliases` + signals of all 27 entries + `kovaak_tracker/advice.py`
- Chain of evidence:
  1. The v1 registry declared the signal `throughput below reference`; when v2 (2026-07-22) shrank the signal surface it deleted that entry, but the alias was kept as-is and was not cleaned up across the six versions v2→v7 (confirmed by programmatic lineage).
  2. In v7, no entry's `signals` contains `throughput below reference`; the alias's canonical target is void.
  3. `advice.py` still emits this signal (`advice.py:299` `Finding("throughput below reference", "fix", …)`; `_SIGNAL_METRICS`, `_PLAIN_MEANINGS`, and the archetype conditions in `coach/profiles.py` use the same name).
  4. `coach/agent_tools.py:make_fetch_knowledge` queries by signal: when passed `"throughput below reference"`, which the pipeline actually emits, the alias table finds nothing by key (it is only a value), falls back to the original string, matches no entry → returns `unknown signal`. The only input for which the alias takes effect, `"throughput low"`, is emitted by no one.
- Why it is a contradiction: the alias layer claims a canonical signal exists, yet the knowledge layer does not serve it; and the pipeline's real signal fails to match in both directions. This is an illusory "retrieval will hit" surface.
- Severity: Medium (no crash path currently — `diagnosis._build_issues` resolves knowledge for only 3 static signals, and the throughput finding silently gets no knowledge reference; but any caller fetching knowledge by signal will come away empty-handed).
- Suggested fix: delete the alias, or restore/add a comparison_only outcome-level entry for `throughput below reference` (throughput is a Fitts-normalized composite of speed and accuracy, backed by pipeline facts).

Clarifications (see §3 for details): S2, the merging of `decel jitter → sparc low`, is the product's own metric semantics (`flicking.py:91` states explicitly "sparc … the correct proxy for 'decel jitter / tense release' (§6.1)"), not an erroneous merge; S4, `accel mismatch high` being one signal with two uses (the legacy uncalibrated finding and the comparison candidate each attach different metrics) — both paths route to `tracking.reactive-change-response`, so it does not constitute a knowledge contradiction.

### Category 4: Claim layer contradictions — none found

- Same `source_ref` with different `source_level`: structurally impossible (source_ref is globally unique, enforced by `_normalize_source_v2`).
- claim_level exceeding the source ceiling: enforced by the validator (`_SOURCE_CLAIM_CEILING`); v7 passes entirely.
- Assertion conflicts between research_supported entries and community entries: every entry citing `research.manual-intermittent-control`, `research.sparc-smoothness`, `research.challenge-point`, `research.mouse-shape-ergonomics`, `research.cursor-latency-tracking` was read; wording stays within source boundaries (e.g. mouse-fit's mechanisms state explicitly "the study does not establish an individual fit outcome for an aim player"), with no overreaching assertions and no content mutually exclusive with community entries.
- All five scenario_prescription entries are `experimental`; of these, `switching.transition-and-arrival` cites only the two product_contract sources, while the other four additionally cite `research.scenario-prescription` (experimental, applicability only static/dynamic/predictable, so switching cannot cite it) — conservative and mechanically consistent.

### Category 5: Scope layer contradictions — no true contradictions found

- The family enum (7 values) aligns with PRD/ARCHITECTURE: of the four PRD v1 families, continuous tracking is subdivided in the knowledge layer into predictable/reactive/control; `movement_aiming` is used only by `movement.outcome-only-boundary` (outcome_only), and the schema enforces family_scope == {movement_aiming} for outcome_only entries — consistent with ARCHITECTURE's "movement aiming without player movement telemetry remains outcome-only".
- topics vs. family_scope: the validator enforces entry family ⊆ source applicability; the applicability of all 46 sources covers the entries they support.
- Cross-family entries (friction/sensitivity/grip/score-farm/transfer/accel/practice-intent/difficulty/reset/tension) consistently cover 6 families; the family narrowing of the two hypothesis entries is driven by the research source's applicability (see S5), not arbitrary.
- All 4 scenario profiles referenced by scenario_prescription are in `active_scenario_profile_refs()` (and this is enforced by the loader at load time).

### Category 6: Interface layer contradictions — 3 true contradictions (including the two most important)

**M1 [Medium] The v7-added metric_refs of `tracking.control-smoothness` cannot be satisfied simultaneously with its quality_prerequisites / definition at any evidence tier**
- Involves: `tracking.control-smoothness.metric_refs` (v7 added `metric:decel_frac`, `metric:path_efficiency`, `metric:reverse_ratio`), `.quality_prerequisites`, `.definition`; `migrations/2026-08-15-v6-to-v7-audit.json`; dispatch logic in `webapp/backend/worker.py`.
- Original text excerpts:
  - quality_prerequisites: `visual_profile_accepted, canonical_time_aligned, sparc_version_fixed, matched_filter_window` (isomorphic constraints in section_ref `tracking.control-smoothness.scope`);
  - definition: "Control tracking evaluates smoothness and correction burden **jointly with error and coverage**…";
  - migration audit rationale: "…Coach can now retrieve this entry when a baseline tracking analysis has **no visual-pipeline metrics** to query on."
- Point of contradiction (three-layer cross-validation):
  1. The three new metrics are products of the input-native flick analyzer (`native_flicking_analysis.py`); but the `visual_profile_accepted` this entry requires holds only at the multimodal tier — **the input_native tier cannot obtain the visual gate, and the multimodal tier's continuous_tracking analyzer (`tracking_analysis.py`) does not produce these three metrics** (it produces `continuous_tracking.*` keys).
  2. In the current dispatch contract, the continuous_tracking family has **only a multimodal analyzer** (`worker.py:1366-1372` requires `input_mode == "multimodal"`); the unlisted baseline branch covers only static/dynamic (`worker.py:1393-1399`). That is, the target scenario declared by v7, "a baseline tracking analysis with no visual-pipeline metrics to query on", cannot be produced by the current pipeline at all.
  3. The definition requires joint evaluation with error/coverage, and the input-native metrics contain neither.
  → The retrieval surface (new metric_refs), usage prerequisites (quality_prerequisites) and definition (definition) conflict with one another, and the input described by the migration rationale does not currently exist. This is forward-looking wiring, but no prerequisites were synchronized when it was wired.
- Suggested fix: pick one of three — build an input-native baseline analyzer for continuous_tracking and relax this entry's prerequisites (distinguishing input-only and visual tiers); move these three refs back to the static entry; keep the refs but explicitly declare in scope/limitations that "input-native retrieval supports explanation only, not diagnosis_support".

**M4 [Medium] `metric:settle_time_ms` naming drift + collision with a same-named concept in target_switching**
- Involves: `static.flicking-terminal-control.metric_refs` (`metric:settle_time_ms`) vs. the pipeline static key `settle_duration_ms` (`metric_definitions.py` dual forms `static_clicking.settle_duration_ms` / bare `settle_duration_ms`) vs. `settle_time_ms` in code (`target_switching_analysis.py:516` etc., which is the **capture-confirmation moment field of a switching episode**).
- Point of contradiction: the registry uses `settle_time_ms` to mean the "post-movement duration" of a static flick, but in the pipeline this name belongs to target_switching semantics; the real static key is `settle_duration_ms`. Same token with two meanings + the static-side retrieval key is void (no caller will pass `metric:settle_time_ms`, and the pipeline never emits it). The switching entry itself declares `metric:target_switching.settle_duration_ms`, further confirming the namespace confusion.
- Suggested fix: change to `metric:settle_duration_ms` (or `metric:static_clicking.settle_duration_ms`), and freeze the metric token naming rules in the knowledge contract.

**M7 [Low] Other metric token naming drift / no pipeline counterpart (same class as M4, listed)**
- `metric:click_pacing`, `metric:post_change_stability`: 0 hits across the whole repo; pure registry-abstract tokens with no emitter and no querier.
- `metric:target_state_outcome`: the pipeline key is `dynamic_clicking.target_state_accuracy` (`metric_definitions.py`).
- `metric:selection_error`: the pipeline/test key is `target_switching.selection_error_ratio` (`tests/coach/test_advice_target_switching.py:66`).
- Inconsistent query forms (currently masked by signal matching): `advice_dynamic_clicking.py:108` passes `metric_refs=["dynamic_clicking.normalized_click_error"]` (with family prefix, without `metric:` prefix) vs. the registry's `metric:normalized_click_error` — the intersection is always empty, relying on the signal +16 as fallback; `diagnosis.py:177` passes bare static names (`"sparc"`/`"reverse_ratio"`/`"submovement_overlap"`) vs. the registry's `metric:sparc` — likewise always empty. If any entry in the future drops its signals and keeps only metric_refs, these queries will silently fail.
- Suggested fix: establish a single mapping table of metric token ↔ pipeline key (or a unified prefix convention), and at minimum have both kinds of query callers pass the `metric:`-prefixed form.

**M6 [Low] v7 content changes did not bump entry_version (@2 → @2)**
- Affected: `static.flicking-terminal-control`, `tracking.control-smoothness` (entry_version 2 in both v6 and v7, while metric_refs actually changed); compare with the v5→v6 discipline — when `hypothesis.tension-management` content changed, it went 2→3.
- Point of contradiction: the version-number semantics (same id+version = same content) are broken by v7; the migration audit self-records this breakage as `@2 → @2`. The motive can be inferred: `advice_tracking.py:296` and others hardcode `knowledge:tracking.control-smoothness@2`, and a bump would break existing references — but this makes entry_ref lose its content-addressing meaning.
- Fix suggestion: either restore "content changes means bump" and migrate the hardcoded references, or explicitly define the compatibility semantics of entry_version in the schema/docs (which kinds of changes may skip a bump).

---

## 3. List of Clarified Apparent Contradictions (different wording, compatible semantics)

- **S1** `metric:tracking_error`/`time_in_radius` are attached under both comparison_only (control-smoothness) and target_band (predictable): `expected_direction` is entry-level semantics (the direction of that entry's **core observation**), not a per-metric annotation; the target_band of the predictable entry refers to gain/phase descriptors, and its scope explicitly states "use descriptive error and coverage when this condition is absent", so error/coverage degrade to descriptive/comparison under both entries — no conflict.
- **S2** alias `decel jitter → sparc low`: merging "deceleration jitter" into "low smoothness" looks like a wrong merge (the registry separately has `reverse_ratio high` for reverse corrections), but `flicking.py:88-91` explicitly specifies sparc as the designated proxy metric for "decel jitter / tense release" — this is the product's own metric semantics, so the merge is correct.
- **S3** `static.flicking-terminal-control` cue ("arrive under control, then let the click follow the settled aim point") vs `community.qiluno.confirmation-timing-schools` (two schools coexist, "Do not present either strategy as the only correct technique"): the former is a single-variable experiment prompt at the candidate_experiment level (with dose/matched_retest/stop guardrails), the latter is explanation_only descriptive knowledge; one says "you can try this cue", the other says "there is no single correct school" — they can coexist (the messaging-coordination issue belongs to T1).
- **S4** `accel mismatch high` is one signal used two ways: a legacy uncalibrated finding (metric `accel_mismatch`, near `advice_tracking.py:253`) and a comparison candidate (metric `continuous_tracking.observed_change_response_ms` → `metric:change_response`) share the signal name. Both paths ultimately route to `tracking.reactive-change-response`, so there is no contradiction at the knowledge layer; the differing metric semantics are a known layering on the pipeline side.
- **S5** `hypothesis.mouse-fit-differential-intake` is attached only to static+dynamic, and `hypothesis.input-latency-differential-intake` only to predictable+reactive (excluding control_tracking): this is hard-constrained by the applicability of each one's research source (the validator enforces entry family ⊆ source applicability), so it is source-driven rather than an arbitrary narrowing.
- **S6** `coach_first_party` labels both the Raw Input articles (external authors such as immie/Keeah/MattyOW) and the qiluno/viscose videos: the semantics are "content published first-party by the coach themselves" (vs. organizational releases under `community_organization`), and usage is consistent; moreover, both share the claim ceiling community_practice, so no claim inflation results.
- **S7** The quality_prerequisites of `movement.outcome-only-boundary` is `movement_telemetry_unavailable` (premised on "absence"): this is the opposite of the capability-style prerequisites of other entries, but it is semantically self-consistent for an outcome-only boundary entry (it is a fail-closed gate, not a capability declaration).

## 4. Design Tensions (both sides reasonable, product decision needed)

- **T1 Coach messaging on static confirmation timing**: `static.flicking-terminal-control` (deterministic skeleton + community cue "click after you settle") and `community.qiluno.confirmation-timing-schools` ("click during deceleration" is also a legitimate school) both belong to static_clicking and share topics (the confirmation/terminal_control/click_rhythm neighborhood), so under the current scoring (topic +4) they may be retrieved in the same batch. When Coach receives both, the wording priority is undefined — "follow the entry cue" or "present both schools first"? Suggest adding a sentence in the static entry cue pointing to the alternative school, or having the diagnosis/agent layer define the retrieval-ordering policy.
- **T2 v7 forward-looking wiring has no consumer**: the 5 newly added metric_refs have no query callers on the feat branch (`fetch_knowledge` only accepts signal; `agent_kb` is a v1 compatibility projection; the metric score in `query_registry` has no producer triggering it), and the tests only bumped version-number assertions without adding v7 retrieval tests. Forward-looking design vs. dead retrieval surface — if this paves the way for a future baseline consumer, suggest noting the consumer issue in the migration audit, or adding a "metric retrieval can recall" contract test (pass `metric:decel_frac` and assert the static entry is recalled), to prevent silent loss at the next narrowing.

## 5. Overall Conclusion

The knowledge system has a **high level of content consistency**: the 27 entries are uniform in messaging on all sensitive claims — physical causes, reaction time, predictive evidence, single correct technique, transfer evidence — claim grading and source ceilings are mechanically reliable, the capability ladder (supported_uses ↔ prescription fields) has no violations, and family scopes align with the PRD/ARCHITECTURE contracts. The v6→v7 change itself is minimal, and its direction (input-native retrieval surface) conforms to the ARCHITECTURE baseline contract.

The contradictions are not "knowledge conflicting with itself" but an **interface mismatch between the knowledge layer and the pipeline layer**: all 3 medium-severity issues are at the token level (dangling aliases, naming collisions, prerequisites and retrieval surface that cannot be satisfied simultaneously); the common root cause is that metric/signal tokens have no single source of truth and no naming contract, and registry evolution (v2 signal narrowing, v7 forward-looking wiring) left seams not covered by tests. If left unaddressed, the risk takes the form of "silent failure" (retrieval recalls nothing, fetch_knowledge returns unknown signal, knowledge references dangle) rather than wrong answers — the direct harm to Coach is shrinking explanation coverage, not misleading guidance.

Suggested priority: M1, M2 (medium, affects retrieval usability) → M4+M7 (establish a metric token mapping contract, solving a whole class at once) → M3, M5, M6 (text/metadata fixes, do in passing) → T1, T2 (product messaging decisions).

---

*Reviewer: knowledge system audit subagent (read-only). All verified materials reflect the repository state as of 2026-08-16: registry v7 taken from the feat branch, code and docs taken from the main worktree (no write operations performed).*
