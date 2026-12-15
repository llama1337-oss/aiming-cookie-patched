# Versioned Coach Knowledge Registry Design

> **Status: active.** On 2026-07-14, Diandian explicitly authorized prioritizing completion of the backend Knowledge Registry, and required that Flicking, Tracking, body/tension and settings experiments all be included together; on 2026-07-22, a cross-family v2 and v1 historical compatibility contract were added. This document only freezes the source-of-truth, versioning, retrieval, claim and audit contracts for Knowledge; it does not authorize a formal frontend.

## 1. Goals and Non-Goals

The goal is to consolidate the runtime knowledge currently scattered across Python, TypeScript and research documents into a single canonical Registry that ships with product versions and is reviewable and reproducible:

```text
Analysis facts / deterministic diagnosis
              ↓ signal / metric / topic / use
Versioned Knowledge Registry
              ↓ bounded deterministic retrieval
get_coach_knowledge
              ↓ selected entry/version/source refs
Pi Coach explanation + training + verification
```

Non-goals:

- Do not put knowledge body text into the system prompt; the system prompt keeps only behavior and claim discipline;
- Do not let the model directly read Markdown, arbitrary files, databases or directories;
- Do not use the knowledge layer to recompute metrics, rewrite Analysis or produce deterministic diagnosis;
- The first version does not introduce embeddings, a vector database, online search or LLM auto-indexing;
- Do not implement a formal frontend, a knowledge management UI or a Coach sidebar;
- Do not write body, tension, grip, sensitivity or hardware candidate explanations as measured facts.

## 2. Single Source of Truth and Data Ownership

The canonical asset is fixed as a static Registry that lives in the repository, is packaged with each release, and is subject to Git review:

```text
knowledge/coach/
  schema.v1.json
  registry.v1.json
  migration-audit.v1.json
  schema.v2.json
  registry.v2.json
  migration-audit.v2.json
```

- v1 is the released legacy wire contract; its three assets remain immutable after v2 goes live, continue to serve historical refs/traces and the compatibility adapter, and do not carry new cross-family production entries.
- After v2 goes live, `registry.v2.json` is the sole source of truth for knowledge body text and indexes for active production retrieval; Python and TypeScript may only read the same active asset and must not each maintain their own copies of the body text.
- `schema.v1.json` is the complete Draft 2020-12 structural wire contract (entry properties, enums, lengths, uniqueness and source/claim conditions); the Python/TypeScript loaders continue to layer on fail-closed rules such as unsafe sentinels, alias chains and duplicate active versions, with consistency guaranteed by standard schema validation and parity tests.
- `schema.v2.json` uses the new `coach_knowledge_registry.v2` schema name; never add required fields under the `coach_knowledge_registry.v1` name or let the same schema name represent two shapes.
- `migration-audit.v1.json` records the `migrate | rewrite | merge | experimental_only | reject` disposition and target entry refs for every old Python chunk, legacy signal and TS seed.
- `migration-audit.v2.json` records, entry by entry, the `carry_forward | rewrite | split | retire | reject` disposition of each v1 entry and points to v2 entry/section refs; unaudited entries must not enter v2 active retrieval.
- Markdown research, theory, community and prescription documents remain source evidence and review material, not runtime retrieval sources.
- SQLite only stores the registry/entry/version/section/source/claim refs actually used by Coach; it does not copy Registry body text and does not dual-write with the Git asset.
- The Registry is a product-level read-only asset that does not vary by owner; user data, Analysis, Training Plan and conversations remain isolated per local owner.

## 3. Registry and Entry Contract

Top level:

```text
coach_knowledge_registry.v1
  registry_version
  signal_aliases
  entries[]
```

Each entry contains at least:

```text
entry_id
entry_version
status = active | retired
category
  = metric_definition
  | kinematic_mechanism
  | diagnostic_scope
  | research
  | training_cue
  | prescription_verification
  | practice_structure
  | body_tension_hypothesis
  | settings_experiment
  | limitation_counterevidence
topics[]
signals[]
metric_refs[]
text
sources[]
  source_ref
  source_level
max_claim_level
limitations[]
counterevidence[]
supported_uses[]
```

Rules:

- `entry_id` is stable and namespaced; when the body text or boundaries change semantically, increment `entry_version`; never overwrite historical meaning.
- The same `entry_id` has at most one active version; retired versions remain resolvable by ref but cannot enter default retrieval.
- `signal_aliases` only performs explicit canonical normalization; the model and similarity matching must not guess aliases on their own.
- `source_level` allows `product_contract | academic_peer_reviewed | community_consensus | personal_experience_unverified | experimental`.
- `max_claim_level` allows `deterministic_rule | research_supported | community_consensus | experimental`, and must not be `measured`.
- `product_contract` may only explain frozen metric/diagnosis contracts; it cannot upgrade thresholds or external causation into product facts.
- The maximum claim of a community entry must not exceed `community_consensus`; the maximum claim of personal/experimental, body/tension and settings entries must be `experimental`.
- limitations are required; body/tension entries must explicitly state "no body sensors/EMG/grip strength measurement"; uncalibrated metrics must explicitly state that absolute health lines must not be used.
- Single body text, array length, nesting depth and total Registry size all have caps; absolute paths, secrets, raw traces, URL payloads and arbitrary raw data must not enter the Registry.

Stable references:

```text
knowledge:<entry_id>@<entry_version>
registry:<registry_version>
```

### 3.1 Cross-family v2 entry and claim contract

v2 does not treat one large block of body text as complete teaching knowledge. Each active entry must be a verifiable observation-to-teaching closed loop, containing at least:

```text
entry identity/status/category/topics/signals/metric refs
family_scope[] / observation_refs[]
definition / scope / quality_prerequisites[]
expected_direction
mechanisms[] / alternative_explanations[] / forbidden_inferences[]
limitations[] / counterevidence[]
cue / dose_guardrail[]
matched_retest / near_transfer_retest / stop_adjust_rule[]
sources[] / supported_uses[]
```

Rules:

- `expected_direction` can only be `lower_better | higher_better | target_band | descriptive_only | comparison_only`; metrics that require joint conditions must not be collapsed into an unconditional one-directional score.
- Claim-bearing sections such as definition, mechanism, direction, cue, dose and retest each store a stable section ref, `claim_level` and `source_refs[]`. The same entry may contain both a research-supported mechanism and a community-practice cue, but Coach must state their evidence levels separately.
- A v2 source stores at least a stable `source_ref`, `source_level`, `title`, `author_or_org`, optional `published_at`, `retrieved_at`, `locator`, `applicability[]` and `supports_sections[]`.
- v2 adds source levels `coach_first_party | community_organization`; they can support at most `community_practice`. Material from a single author/organization must not be labeled `community_consensus`; marketing/service pages can only prove their self-described process and taxonomy, not effectiveness.
- Product contract, academic, community practice and experimental claims must not substitute for one another. Body/tension, intent, eye movement, attention and selection without rule-based ground truth can still only be candidates or unobservable boundaries.
- A v2 active entry missing any required section, section provenance or counterevidence must not enter the formal diagnosis -> prescription chain.
- The historical resolution key for v1 and v2 is `registry_version + entry_ref`; never guess the version across Registries from `entry_ref` alone. A single turn may only reference one registry version.
- A tool result may return at most three complete bounded v2 entries; the SQLite trace only stores registry/entry/section/source/claim refs and does not copy body text.

## 4. Content Scope and Evidence Discipline

The first version covers all of the following:

- Flicking: movement timing, peak/time-to-peak, decel fraction, linearity, SPARC, stopping/settle, reverse, corrective/submovement, path geometry, speed–precision, distribution/history comparability;
- Dynamic clicking: covers only the relative motion, acquisition, click timing and outcome conditions observable under existing analyzer/evidence contracts; when validated target association or visual quality is missing, only outcome-only statements are allowed;
- Tracking: on-target, loss/off-target/reacquisition, average error, speed mismatch, acceleration mismatch, PTC scope, smooth/reactive/control tracking cues;
- Switching: covers only the observed leave/transition/acquire/settle and outcome chain; when target identity or selection is unobservable, never generate selection explanations or prescriptions;
- Body/tension: only as candidate hypotheses and single-variable cue experiments; cannot produce measured/deterministic root causes;
- Settings/hardware: only as reversible single-variable experiments; do not generate universal best sensitivity/FOV/hardware conclusions;
- Practice/prescription: external focus, contextual interference, feedback fading, dose limits, training target, comparability, retest and insufficient-evidence behavior;
- limitations/counterevidence: extrapolation from research tasks and populations, the calibration gap for short mouse flicks, community school-of-thought disputes, metric duration/task dependence.

The knowledge layer may explain deterministic rules that already exist in Analysis, but must not trigger severity, issues or formal prescriptions on the basis of a knowledge entry alone. Body/tension content may offer candidate experiments; experiment results are still judged by subsequent comparable Analysis and cannot be automatically confirmed as root causes.

## 5. Deterministic Retrieval

`get_coach_knowledge` queries allow:

```text
topic?
issue_signal?
metric_refs[]?
supported_use?
```

At least one retrieval condition must be provided. The first-version order and scoring are fixed:

1. canonical signal exact match;
2. exact match after explicit signal alias normalization;
3. metric ref intersection;
4. topic exact match;
5. supported use exact match;
6. filter out retired/unsafe/claim-discipline-invalid entries;
7. stable sort by score descending, `entry_id` ascending, `entry_version` descending;
8. return at most 3 entries; if fewer, return them truthfully; zero hits do not fall back to the whole library.

The model must not set an arbitrary return cap, source level or claim cap to elevate weak knowledge. Every entry is returned together with its own `max_claim_level`, limitations and counterevidence.

## 6. Pi, Python Compatibility and Auditing

- Every `coach_runtime_turn.v1` registers `get_analysis_summary` and `get_coach_knowledge`; `run_product_command` is additionally registered only when a fixed loopback product bridge exists.
- The Knowledge tool reading a fixed Registry asset does not equal giving the model a filesystem tool; the model cannot submit paths or choose Registry files.
- The tool result returns the complete bounded selected entries; the tool event stores only safe references: registry version, entry refs, entry versions, source refs/levels, max claim levels, topic/signal.
- Python legacy Coach tools become a Registry compatibility adapter; `knowledge.py` and `agent_kb.py` no longer maintain independent body text.
- Historical Coach message traces retain the registry/entry/version/section/source/claim refs actually used at the time; Registry updates do not rewrite historical traces. Verification or replay loads the exact immutable Registry by `registry_version`; new turns use only the active production Registry.
- Analysis facts and Knowledge refs are kept separate: an entry cannot impersonate a metric/event/evidence ref.

## 7. Migration audit

Must cover item by item:

- the 37 topic chunks in `kovaak_tracker/coach/agent_kb.py`;
- the 19 signal entries in `kovaak_tracker/coach/knowledge.py`;
- the 11 TS seed topics in `webapp/coach-runtime/src/knowledge-tools.ts`.

Disposition definitions:

- `migrate`: semantics and claims can be structured as-is;
- `rewrite`: keep the topic but correct overly strong, outdated or mixed claims;
- `merge`: multiple duplicate sources are merged into the same canonical entry;
- `experimental_only`: kept only as a candidate hypothesis/experiment;
- `reject`: false, unverifiable, dangerous or outside the product knowledge boundary.

Every source asset must have an audit row; every non-reject row must point to at least one existing Registry entry.

## 8. Tests / Gate

- The Draft 2020-12 schema must accept the canonical Registry/valid fixtures and reject unknown fields, invalid enums, empty limitations and source/claim conflicts; size, duplicate IDs/versions, signal alias chains and unsafe sentinels continue to fail closed via the runtime validator;
- v1 assets and existing historical traces remain resolvable; v2 active retrieval does not modify the v1 shape and prevents cross-version mix-ups via `registry_version + entry_ref`;
- For every v2 active entry, complete sections, field-level claim/source provenance, community ceiling, matched/near-transfer retest and stop rule are all enforced by the schema/runtime validator;
- Python/TS return the same entry refs, versions and order for the same query;
- 37 + 19 + 11 migration audit coverage is complete;
- Each of the 19 Flicking canonical signals has at least one entry; Dynamic clicking, Tracking, Switching, body/tension, settings and verification all have coverage;
- body/tension/settings can only be experimental; community must not be deterministic; Knowledge must not be measured;
- All v1 turns without a bridge still have the knowledge tool; v0 has no knowledge/product tools;
- At most 3 entries per call; unknown conditions do not fall back to the whole library;
- Traces store registry/entry/version/section/source/claim refs and contain no body text, paths, secrets or raw payloads;
- Real Analysis signal/metric → retrieval → Pi tool event E2E;
- Python full suite, Pi runtime tests, strict TypeScript and diff/sentinel checks pass.

## 9. Stop rules

- Requires the model to directly read/parse Markdown or arbitrary files;
- Requires writing Registry body text into SQLite and dual-writing with the Git asset;
- Requires using LLM/embedding results to trigger deterministic diagnosis or severity, or to automatically confirm body root causes;
- Migration requires retaining unreviewed absolute health thresholds, medical advice or mandatory sensitivity values;
- Python and TypeScript cannot be made to share the same Registry or pass the parity test;
- Requires expanding to a formal frontend, an online knowledge service or user-editable knowledge.
