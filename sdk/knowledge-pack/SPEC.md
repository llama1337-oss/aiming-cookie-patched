# Aiming Cookie Knowledge Pack Specification (SPEC)

> English version: [SPEC.en.md](SPEC.en.md)
> Version: 2026-09-20 (frozen with the product v1 contract) · Applies to: `coach_knowledge_pack.v1` / `coach_knowledge_registry.v3` / `coach_mapping.v1`
> Audience: third-party authors (coaches / content creators / top players) who want to build a knowledge base for Aiming Cookie. **No programming required** — you only write JSON text files; the product does the execution.
> All code paths cited in this document are relative to the Aiming Cookie repository; validator code lives in `kovaak_tracker/coach/knowledge_pack.py` (pack level), `kovaak_tracker/coach/knowledge_registry.py` (registry layer), and `kovaak_tracker/coach/mapping_rules.py` (mapping layer).

---

## Table of Contents

1. [Quick start: from zero to import](#1-quick-start-from-zero-to-import)
2. [Pack format and directory layout](#2-pack-format-and-directory-layout)
3. [manifest.json field-by-field reference](#3-manifestjson-field-by-field-reference)
4. [knowledge/registry.json: knowledge-layer entry quick reference](#4-knowledgeregistryjson-knowledge-layer-entry-quick-reference)
5. [Six pack-level narrowing rules (violation codes and fixes)](#5-six-pack-level-narrowing-rules-violation-codes-and-fixes)
6. [mapping.json: mapping-layer rule reference (coach_mapping.v1)](#6-mappingjson-mapping-layer-rule-reference-coach_mappingv1)
7. [Install, activate, switch and roll back: what happens after installing](#7-install-activate-switch-and-roll-back-what-happens-after-installing)
8. [Import validation flow](#8-import-validation-flow)
9. [Evidence tiers: claim_level and source_level](#9-evidence-tiers-claim_level-and-source_level)
10. [scenario_prescription: official scenario reference constraints](#10-scenario_prescription-official-scenario-reference-constraints)
11. [Vocabulary freeze commitment](#11-vocabulary-freeze-commitment)
12. [Validator CLI usage](#12-validator-cli-usage)
13. [Common errors quick reference](#13-common-errors-quick-reference)

---

## 1. Quick start: from zero to import

A piece of knowledge in Aiming Cookie is split into two layers:

- **Knowledge layer (registry)**: for each phenomenon, "what it is, why it happens, how to train it, how much to train, how to retest, when to stop" — long-form text.
- **Mapping layer (mapping, optional)**: "value-to-phenomenon" rules, e.g. "SPARC below -5 counts as sparc low" — only keys, values and a short line of copy.

Full workflow:

```text
Step 1  Copy the sdk/knowledge-pack/template/ directory and rename it my-kb/
Step 2  Edit manifest.json: replace with your pack_id / author name / version number
Step 3  Edit knowledge/registry.json: set registry_version to "<pack_id>@<pack_version>",
         and replace the 3 example entries with your own (follow the field structure)
Step 4  (Optional) Edit mapping.json: adjust trigger rules; if you don't want to touch the rules, delete this file
Step 5  Validate locally:
         python -m kovaak_tracker.coach.knowledge_pack validate my-kb
         Seeing "OK <pack_id>@<version>" means it is valid
Step 6  Distribute: zip the directory and send it to your readers (one wrapping folder level is allowed inside the zip)
Step 7  The user imports the zip under "Knowledge Base" in the Aiming Cookie settings page; it is activated after passing validation
```

The best reference is the official pack in the repository: `knowledge/mapping/official.v1.json` (23 mapping rules) and the official knowledge registry (current active version `knowledge/coach/registry.v13.json`, 118 knowledge entries). The 3 example entries in this template cover the three most commonly used capability tiers.

---

## 2. Pack format and directory layout

A pack is **a directory or a zip** containing at most four files; any extra file causes rejection (error code `pack_unknown_file`):

```text
my-kb/
  manifest.json            # Required. Pack identity and compatibility declaration
  knowledge/
    registry.json          # Required. Knowledge layer (schema v3 registry)
  mapping.json             # Optional. Mapping layer; absent = pure knowledge-replacement pack
  README.md                # Optional. Notes for users; not fed into product context
```

**Zip packaging rules**: entry paths must be relative (no absolute paths, `..`, or backslashes — error code `zip_unsafe_entry`); one wrapping folder of the same name is allowed (e.g. right-click compressing the whole `my-kb/` directory); empty archives are not allowed (`pack_empty_archive`).

**Size limits** (over-limit error codes `pack_file_too_large` / `pack_too_large`):

| File | Limit |
|---|---|
| `manifest.json` | 64 KB |
| `knowledge/registry.json` | 1 MiB (and entry count ≤ 512) |
| `mapping.json` | 256 KB |
| `README.md` | 256 KB |
| Whole pack (zip) | 8 MiB |

A single registry body paragraph (a section's `text`) additionally has a 1200-character limit; see Section 4.

---

## 3. manifest.json field-by-field reference

See `template/manifest.json` for a complete example.

| Field | Required | Constraint | Description |
|---|---|---|---|
| `schema_version` | Yes | Fixed `"coach_knowledge_pack.v1"` | Version of the pack format. A wrong value reports `manifest_schema_version_invalid` |
| `pack_id` | Yes | Regex `^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$` (lowercase letters/digits/dots/hyphens; cannot start or end with a dot or hyphen) | **Install key; cannot be changed after release**. It is also the directory name of the user data directory `DATA_ROOT/knowledge-packs/<pack_id>`, so dangerous values like `.` / `..` are not allowed. Error code `manifest_pack_id_invalid` |
| `display_name` | Yes | Non-empty text, ≤120 characters | Name shown in the settings page |
| `author` | Yes | Non-empty text, ≤120 characters | Author/organization name |
| `homepage` | No | Starts with `http(s)://`, ≤300 characters | Homepage link, display only |
| `pack_version` | Yes | semver string, e.g. `1.2.0` (may have a `-beta` / `+build` suffix) | Your pack version. **Must be bumped whenever content changes substantively** (see version linkage below). Error code `manifest_pack_version_invalid` |
| `license` | Yes | Non-empty text, ≤120 characters | License of the pack content (e.g. `CC-BY-4.0`, `MIT`) |
| `ac_compat` | Yes | Object, see below | Compatibility declaration |

`ac_compat` fields:

| Field | Required | Constraint |
|---|---|---|
| `knowledge_schema` | Yes | Non-empty list; currently only `["coach_knowledge_registry.v3"]` is accepted |
| `mapping_schema` | Required only when the pack contains `mapping.json` | Non-empty list; currently only `["coach_mapping.v1"]` is accepted |

**Declaration and files must match**: the pack has `mapping.json` but does not declare `mapping_schema` → `ac_compat_mapping_mismatch`; `mapping_schema` is declared but there is no `mapping.json` → likewise `ac_compat_mapping_mismatch`. If you don't want a mapping layer, delete both.

**Version linkage (hard constraint)**: the top-level `registry_version` in `knowledge/registry.json` must exactly equal the string `"<pack_id>@<pack_version>"`, e.g. `com.example.my-kb@1.0.0`. The `@` guarantees that third-party pack version spaces never collide with official ones (date versions like `2026-09-12.v12`) — every historical analysis of the user records the knowledge version used at the time, and this enables precise backtracking. A mismatch reports `registry_version_mismatch`.

**Manifest content safety** (error code `manifest_unsafe_content`): the manifest must not contain path-like text (starting with `/`, `\`, `~/`, `drive letter:`, `file://`), secret-like text (api key / password / bearer token, etc.), nor instruction-type field names (`command`, `exec`, `shell`, `prompt`, `instruction`, etc.) or sensitive field names (`apikey`, `password`, `secret`, `payload`, `rawtrace`, etc.). Pack content may only be knowledge data and must not carry any behavioral instructions.

---

## 4. knowledge/registry.json: knowledge-layer entry quick reference

The authoritative schema is `knowledge/coach/schema.v3.json` in the repository (JSON Schema, machine-readable); validation is implemented in `kovaak_tracker/coach/knowledge_registry.py`. This section is a table of common fields from the author's perspective.

### 4.1 Top-level structure

```jsonc
{
  "schema_version": "coach_knowledge_registry.v3",   // fixed
  "registry_version": "com.example.my-kb@1.0.0",     // "<pack_id>@<pack_version>", see Section 3
  "signal_aliases": { },                             // optional: custom synonym → official signal, e.g. {"sparc smoothness": "sparc low"}
  "sources":  [ ... ],                               // source declarations, 1-512, no duplicates allowed
  "entries":  [ ... ]                                // knowledge entries, 1-512
}
```

### 4.2 sources[]: source declarations

Every paragraph of every entry must be attached to a source; this is the mechanism for "what the Coach may say, and with what authority".

| Field | Constraint |
|---|---|
| `source_ref` | token format (≤160 characters, letters/digits/`.` `_` `:` `/` space `-`), e.g. `src.my-kb.author` |
| `source_level` | See Section 9; **third-party packs are forbidden from using `product_contract` and `coach_first_party`** |
| `title` / `author_or_org` / `locator` | Text ≤1200 characters; `locator` states "where this source can be found" |
| `retrieved_at` | `YYYY-MM-DD` |
| `published_at` | Optional, ≤32 characters or null |
| `applicability` | Applicable family scope; writing `["all_families"]` is simplest |
| `supports_sections` | Which paragraphs this source can serve as evidence for (a list of names such as `definition`, `cue`, `scenario_prescription`) |

### 4.3 entries[]: common knowledge-entry fields

| Field | Constraint | Description |
|---|---|---|
| `entry_id` | Regex `^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$` (lowercase, at least two segments), e.g. `kb.my-kb.explanation.sparc` | Entry name. By convention, entries with the `prescription.*` prefix are treated as a "training recommendation pool" and given to the Coach with priority; use this prefix for prescription entries |
| `entry_version` | Integer ≥1 | **Bump the version whenever content changes**; an entry has only one effective version at any time |
| `status` | `"active"` or `"retired"` | Retired entries are kept for historical traceability and do not participate in matching |
| `category` | Enum: `observation_definition` / `mechanism` / `training_cue` / `prescription_verification` / `limitation` / `outcome_only` | Nature of the entry |
| `topics` | 1-64 tokens | Topic tags for retrieval |
| `signals` | 0-64, **must be within the official vocabulary `signals`** (narrowing rule 4) | Which signals this knowledge explains, e.g. `["sparc low"]` |
| `metric_refs` | 0-64, **must be within the official vocabulary `metric_keys`** | Associated metrics, e.g. `["sparc"]` |
| `family_scope` | 1-8, enum: `static_clicking` / `dynamic_clicking` / `predictable_tracking` / `reactive_tracking` / `control_tracking` / `target_switching` / `movement_aiming` | Note: in the registry, tracking is split into three branches; there is no `continuous_tracking` value (that is a mapping-side family key) |
| `observation_refs` | 0-64 | Associated observation objects (e.g. `metric.terminal_control`). **If the entry supports `diagnosis_support`, at least 1 is required** |
| `quality_prerequisites` | 0-64 | Data quality prerequisites that must be met before citing this entry's conclusions. **At least 1 when `diagnosis_support` is supported** |
| `sources` | 1-64, must point to a `source_ref` that exists in the top-level `sources` | Sources attached to the entry |
| `supported_uses` | Strict prefix ladder, see below | How deeply this knowledge is allowed to be used |

**`supported_uses` capability ladder** (pick exactly one of four; escalates step by step, no skipping levels):

1. `["explanation_only"]` — pure explanation. **Forbidden** from carrying any training field: `cue` / `dose_guardrail` / `matched_retest` / `near_transfer_retest` / `stop_adjust_rule` / `scenario_prescription`.
2. `["explanation_only", "diagnosis_support"]` — may participate in diagnosis. Training fields still forbidden; requires at least 1 each of `observation_refs` and `quality_prerequisites`.
3. `["explanation_only", "diagnosis_support", "candidate_experiment"]` — may give experiment suggestions. **Must** carry `cue` + `dose_guardrail` + `matched_retest` + `stop_adjust_rule`; `near_transfer_retest` and `scenario_prescription` are forbidden.
4. `["explanation_only", "diagnosis_support", "candidate_experiment", "scenario_prescription"]` — full prescription. On top of tier 3, **must** additionally add `near_transfer_retest` + `scenario_prescription`.

### 4.4 section: body fields

`definition`, `scope`, `expected_direction`, `cue`, `matched_retest`, `near_transfer_retest` are single section objects; `mechanisms`, `dose_guardrail`, `stop_adjust_rule` are section arrays (at least 1 item). `alternative_explanations` / `forbidden_inferences` / `limitations` / `counterevidence` are plain string arrays (at least 1 item each, each ≤500 characters).

Section structure:

```jsonc
{
  "section_ref": "kb.my-kb.explanation.sparc.definition",  // must start with "<entry_id>."
  "claim_level": "community_practice",                      // evidence tier, see Section 9
  "source_refs": ["src.my-kb.author"],                      // must be ⊆ the entry's sources,
                                                            // and the source's supports_sections must include this paragraph name
  "text": "..."                                              // ≤1200 characters
}
```

`expected_direction.text` is an enum: `lower_better` / `higher_better` / `target_band` / `descriptive_only` / `comparison_only`.

**Claim ceiling**: a section's `claim_level` must not exceed the cap allowed by its sources' `source_level`; otherwise `claim_level exceeds its source ceiling` is reported. Mapping table:

| source_level | Highest allowed claim_level |
|---|---|
| `experimental` / `personal_experience_unverified` | `experimental` |
| `community_organization` / `coach_first_party` | `community_practice` |
| `community_consensus` | `community_consensus` |
| `academic_peer_reviewed` | `research_supported` |
| `product_contract` (forbidden for third parties) | `deterministic_rule` |

---

## 5. Six pack-level narrowing rules (violation codes and fixes)

The pack validator adds six pack-level rules on top of schema v3 (implementation: `kovaak_tracker/coach/knowledge_pack.py`). If any one fails, the entire pack is rejected.

| # | Rule | Violation error code | Common causes and fixes |
|---|---|---|---|
| 1 | **Scale follows v3**: ≤512 entries / registry ≤1 MiB / single body paragraph ≤1200 characters | `registry_invalid`, `pack_file_too_large` | Too many entries: split the pack; body too long: split into multiple mechanisms paragraphs |
| 2 | **Source ceiling**: `sources[].source_level` forbids `product_contract` and `coach_first_party`. Third-party maximum is `community_organization` / `community_consensus` | `source_level_forbidden` | These two levels are exclusive to the product/official; change your sources to an honest level such as `community_consensus` |
| 3 | **Prescriptions open but scenario references official-only**: both `prescription.*` entries and the `scenario_prescription` capability are allowed, but `scenario_prescription.scenario_profile_ref` must hit a reviewed scenario in the **official** `knowledge/scenarios/registry.v1.json`. You cannot invent your own scenario profiles | `scenario_ref_not_official`, `scenario_registry_unavailable` | Pick reviewed entries from the official scenario registry; refs look like `scenario:static.1wall_6targets_small@1`. The scenario registry itself is never replaced by a pack |
| 4 | **Vocabulary boundary**: entry `signals` / `metric_refs` must fall within the official vocabulary (`knowledge/mapping/vocabulary.v1.json`); `signal_aliases` may freely extend synonyms | `signal_out_of_vocabulary`, `metric_out_of_vocabulary` | Put custom phrasings into `signal_aliases` pointing to official signals; metric names can only be chosen from the official `metric_keys` |
| 5 | **Mapping cross-validation**: when `mapping.json` exists, it goes through full `coach_mapping.v1` validation, and every `expected_entry_ref` must resolve to an **active** entry in **this pack's** registry | `mapping_invalid`, `ac_compat_mapping_mismatch` | Moves the runtime behavior "drop the whole rule if its reference dangles" forward into an import-time error; the ref format is `knowledge:<entry_id>@<entry_version>`, pointing to an entry in this pack |
| 6 | **Full unsafe-shape checks**: path/secret regexes, field-name blacklist, depth/size limits, covering manifest, registry, mapping and zip layout | `manifest_unsafe_content`, `zip_unsafe_entry`, `pack_unknown_file`, etc. | Pack content may only be knowledge data and must not contain behavioral instruction fields; do not bundle other files in the pack |

---

## 6. mapping.json: mapping-layer rule reference (coach_mapping.v1)

Validation and evaluation are implemented in `kovaak_tracker/coach/mapping_rules.py`. The mapping carries only **keys, numeric values and short copy** (diagnostic sentences ≤600 characters); long explanatory body text must go in registry entries.

### 6.1 Top-Level Structure (all five keys required)

```jsonc
{
  "schema_version": "coach_mapping.v1",
  "static_clicking": [ /* StaticRule, ≤32 rules */ ],
  "families": {
    "continuous_tracking": [ /* FamilyRule, ≤32 rules */ ],
    "dynamic_clicking":    [ /* FamilyRule, ≤32 rules */ ],
    "target_switching":    [ /* FamilyRule, ≤32 rules */ ]
  },
  "archetypes":  [ /* Archetype, ≤32 */ ],
  "root_causes": { /* "<signal>": ["symptom-layer copy","physical-layer copy","training-layer copy"], ≤64 keys */ }
}
```

If there are no rules, write an empty array/empty object, but none of the five keys may be omitted. Total rule count (static + all families) ≤128, file ≤256 KB, nesting depth ≤6.

### 6.2 StaticRule: Static Clicking Trigger Rules

Evaluation inputs are this analysis's metric summary `summary` (shaped like `{metric name: {med: median, metric_version: version}}`), an optional reference comparison `reference` (same shape), and optional settings `settings` (e.g. `{"cm_per_360": 23.5}`).

| Field | Required | Constraint | Description |
|---|---|---|---|
| `signal` | Yes | Official vocabulary `signals` | Signal name emitted when triggered, i.e. this rule's "phenomenon" |
| `severity` | Yes | `info` / `watch` / `fix` | Intended to express severity (see 6.7 for the current runtime finalization note) |
| `text` | Yes | ≤600 characters | Chinese diagnostic sentence; may contain interpolation slots, see 6.7 |
| `plain_language_meaning` | No | ≤400 characters | Plain-language description of the phenomenon |
| `expected_result` | No | ≤400 characters | Expected direction of improvement |
| `claim_level` | Yes | 5-level enum, see Section 9 | This rule's evidence level |
| `metric_refs` | Yes | Non-empty, official vocabulary `metric_keys` | Metrics involved in the rule |
| `limitations` | No | Official vocabulary `limitation_tokens` | Limitation annotations |
| `observation_ref` | No | Official vocabulary `observation_refs` | Associated observation object |
| `conditions` | Yes | 1-4 Conditions, combined with AND | Triggers only if all hold; missing data = does not hold |
| `prescriptions` | No | ≤8 Prescriptions | Training recommendations |

### 6.3 Condition and Operators

```jsonc
{ "input": "self_summary", "metric": "decel_frac", "stat": "med", "op": ">", "value": 0.65 }
```

- `input` (value channel): `self_summary` (this run) / `reference_summary` (reference comparison, e.g. your historical baseline) / `settings` (settings value channel; `metric` is the key name directly, e.g. `cm_per_360`, without the `{med:...}` wrapper).
- `stat`: fixed to `med` (median) in v1; may be omitted.
- `metric`: official vocabulary `metric_keys`.

| Operator | `value` shape | Semantics (engine definition) |
|---|---|---|
| `>` `<` `>=` `<=` | Number | Compared against the channel value. **Channel value missing → condition does not hold** (no error, no guessing) |
| `in_band` | `[lo, hi]`, must have lo < hi | **Open interval**: holds only if lo < value < hi (boundary values do not trigger). Use the `±1e308` sentinel for an unbounded side, e.g. `[60.0, 1e308]` means ">60" |
| `ratio_to_ref_lt` | Positive number | `self_summary[metric].med / reference_summary[metric].med < value`. **Either side missing or 0 → silent** (no signal produced; never outputs misleading ratios like 0%) |
| `metric_version_not_in` | String array (≤16) | Holds only if the metric's `metric_version` is missing or not in the list. Used as a version gate for "trigger only on old algorithm versions" |

### 6.4 Prescription: Training Recommendations

| Field | Required | Constraint |
|---|---|---|
| `scenario` | Yes | ≤120 characters, which scenario/method to practice |
| `reason` | Yes | ≤400 characters, why |
| `cue` / `purpose` / `stop_or_adjust_rule` | No | Each ≤400 characters, how to do it / why it works / when to stop |
| `retest_after` | No | ≤200 characters, how to retest |
| `target_metrics` / `expected_direction` | Yes | String list (≤16 items; empty list allowed, auto-completed during finalization) |
| `source_level` | No | Defaults to `community_consensus` |

### 6.5 FamilyRule: Candidate Observation Rules for the Three Families (Tracking / Dynamic Clicking / Target Switching)

Family rules have different semantics from StaticRule: they do not use "threshold triggering" but instead **compare against your historical baseline** — a candidate observation is produced only when the current value is worse than the baseline, and then the corresponding explanation entry is looked up in the registry and attached.

| Field | Required | Constraint | Description |
|---|---|---|---|
| `signal` | Yes | Vocabulary `signals` | Signal of the candidate observation |
| `metric` | Yes | Vocabulary `metric_keys` (family key, e.g. `continuous_tracking.sparc`) | Metric used in the comparison |
| `row_field` | Yes | Vocabulary `row_fields` | Which field splits "supporting rows / counterexample rows" (per-event evidence rows) |
| `direction` | Yes | `higher` / `lower` / `absolute_higher` | Which side counts as worse. `higher`/`lower` compare signed values, `absolute_higher` compares absolute values (for phase-type metrics); **equal to baseline does not count as worse** |
| `knowledge_metric_ref` | Yes | Vocabulary `knowledge_metric_tokens` (shaped like `metric:sparc`) | Metric token used to look up explanation entries in the registry |
| `expected_entry_ref` | No | `knowledge:<entry_id>@<entry_version>` | Specifies the explanation entry. **If given, it narrows + fails closed**: lookup results do not contain it → the entire rule is discarded (import validation requires it to point to an active entry in this pack) |
| `observation_ref` | Yes | Vocabulary `observation_refs` | Associated observation object |
| `requires_metric_availability` | No | Only accepts `"available"` (default) | Rule does not trigger when the metric is unavailable |
| `blocking_limitations` | No | Vocabulary `limitation_tokens` | **Deny list**: if the metric's own limitations intersect it → rule does not trigger. Used for "don't draw conclusions when visual evidence quality is insufficient" |
| `guardrails` | No | `{"all": [{"metric", "op"}]}`, `op ∈ {"<=baseline", ">=baseline"}` | Precondition gate: continue only if all hold (e.g. "only allow a smoothness conclusion if error did not grow and time-on-target did not shrink"). Cannot gate the rule's own metric |
| `row_filter` | No | v1 only `"observable_switch_chain"` | Named row filter: take evidence only from observable target-switching chain rows; no supporting rows after filtering → rule does not trigger |
| `claim_level` | No | Defaults to `deterministic_rule` | Evidence level |
| `requested_knowledge_sections` | No | Defaults to 7 sections: `definition`, `mechanisms`, `alternative_explanations`, `cue`, `dose_guardrail`, `matched_retest`, `stop_adjust_rule` | Which sections of the entry Coach is asked to read once triggered (full optional set is 11 sections, including `scope`, `expected_direction`, `forbidden_inferences`, `near_transfer_retest`) |

### 6.6 Archetype and root_causes

- **Archetype** (profile, ≤32): `{"id", "label", "conditions": {"<signal>": weight}, "positive"}`. Keys of `conditions` are official signals, weights 0 < w ≤ 1; the product tags players with type labels via "signals → weighted profile matching". `positive: true` denotes a positive fallback profile (in which case `conditions` must be empty); empty conditions and positive must correspond one-to-one.
- **root_causes** (≤64 keys): keys are official signals, values are **exactly three** pieces of copy `[symptom layer, physical layer, training layer]`, each ≤400 characters. The product retrieves the three-layer attribution copy by signal and gives it to Coach.

### 6.7 Runtime Engine Semantics (required reading for authors, faithfully describing the current code)

Passing validation is only the admission ticket; the runtime also has a set of **hard-coded** evaluation semantics that do not change with pack content:

1. **Missing data does not trigger**. If any condition, family metric or baseline is missing or unavailable, the rule is silently skipped. Better to say nothing than to say something without grounds.
2. **`text` slot interpolation**. Diagnostic sentences may contain `{slot name:format}` (Python `str.format` style); at runtime the current values are substituted per signal, and the format spec is written in your data. **Currently supported slots are fixed per signal**:
   - `decel_frac high` / `decel_frac low` → `{decel_frac_pct}`
   - `linearity high` → `{linearity_med}`
   - `sparc low` → `{sparc_med}`
   - `reverse_ratio high` → `{reverse_ratio_pct}`
   - `peak_position low` / `peak_position high` → `{peak_position_pct}`
   - `path_efficiency low` → `{path_efficiency}`
   - `peak_speed below reference` → `{self_peak}` `{ref_peak}` `{ratio_pct}`
   - `throughput below reference` → `{self_throughput}` `{ref_throughput}` `{throughput_ratio_pct}`
   - `sensitivity high` → `{cm_per_360}`
   - Other signals do not support slots (just write plain copy in text). **Using an unsupported slot → the rule is discarded at runtime** (analysis continues, does not fail).
3. **Unified calibration finalization for static signals**. The current product treats all static clicking signals as "thresholds not calibrated by the product": regardless of the `severity` / `claim_level` / `limitations` a static rule declares, its evaluation result is uniformly changed during finalization (`advice._finalize_uncalibrated_findings`) to `severity=info`, `claim_level=experimental`, `limitations=[threshold_requires_product_calibration]`. **You must still fill in your declared fields truthfully** — validation constraints are unchanged, and they will only take effect in the output once calibration is opened up in the future. Family rules' `claim_level` and other fields are not affected by this finalization and are output as declared.
4. **Family precondition**: if the family's `support_status == "outcome_only"` in this analysis (only outcome data, no mechanism data) or the two runs are not comparable (`comparable != true`) → that family's candidate observations are empty.
5. **Knowledge resolution fails closed**: after a family rule triggers, the explanation entry must be resolved from the current registry. For rules with `expected_entry_ref`, resolution results do not contain it → **the entire rule is discarded**; for rules without `expected_entry_ref`, resolution results are empty → **the entire rule is discarded** (all three families share these semantics; a trigger without an explanation does not count as a diagnosis).
6. **blocking_limitations intersect → does not trigger** (see 6.5).
7. **Rule-level exceptions only drop the rule**: if a rule errors during evaluation → that rule is discarded and a diagnostic is recorded; the analysis completes as usual.
8. **Global fallback**: when a pack is active and mapping.json is missing (registry-only pack), corrupted or fails validation → **fall back to the product's built-in frozen official rules**; analysis does not fail. If a family has no rules → that family falls back to the built-in rules. Note one asymmetry: if the `static_clicking` array exists but is empty, the static path yields "zero signals" (it does not fall back to the 12 built-in rules) — authors who don't want to touch static rules should simply not ship a mapping.json.
9. **The official tier uses the same engine**: official rules have been converted to data as `knowledge/mapping/official.v1.json`, with the same format and engine as your pack; the built-in Python rules are only a frozen fallback.

---

## 7. Install, activate, switch and roll back: what happens after installing

Implementation: `kovaak_tracker/coach/knowledge_pack.py` (storage), `kovaak_tracker/coach/knowledge_active.py` (activation resolution).

**Install layout** (under the user data directory `DATA_ROOT`):

```text
DATA_ROOT/
  config/knowledge.json          # activation state (knowledge_config.v1)
  knowledge-packs/<pack_id>/     # install directory: flat overwrite; re-importing the same pack_id overwrites directly
    manifest.json | knowledge/registry.json | mapping.json? | README.md?
```

`config/knowledge.json`:

```jsonc
{ "schema_version": "knowledge_config.v1",
  "active": "official",            // "official" or an installed pack_id
  "installed": [ { "pack_id", "pack_version", "display_name", "author",
                   "installed_at", "has_mapping" }, ... ] }
```

**Behavior from the user's perspective**:

- **What happens on install**: after an import passes validation, the pack goes into `knowledge-packs/<pack_id>/` and is registered in `installed`. **Install ≠ activate**: after installation the official tier remains the default; the user must click Activate on the settings page.
- **Whole-library replacement**: when a pack is activated, the official knowledge registry and official mapping are **not loaded at all** — no layering, no mixing, no namespace isolation. Coach's explanations, theory and training recommendations all come solely from that pack. Only one tier is active at any time.
- **Switching takes effect**: switching = writing `config.active` + the backend immediately calls the sidecar's `POST /knowledge/rematerialize` to rebuild the knowledge materialization directory, taking effect from the next conversation after switching; when the sidecar is unreachable it degrades to "takes effect after restarting the app", and the switching UI says so truthfully.
- **The scenario registry is always official**: scenario profiles (`knowledge/scenarios/`) are measurement contracts and are **never replaced by a pack**; your `scenario_prescription` may only reference officially reviewed scenarios (Section 10).
- **What happens when it breaks (fail closed back to official)**: missing config / corrupted config / `active` pointing to an uninstalled pack / pack files corrupted after activation → automatically falls back to the official tier, analysis completes as usual, and the fallback reason is recorded (Python side `knowledge_active.last_fallback_reason()`; sidecar side console.error plus a user-visible notice). **You will never fail to get analysis results because of a bad pack.**
- **Historical analyses are unaffected**: each historical analysis records the `knowledge_registry_version` at the time and is read back exactly by version number. After you upgrade a pack (re-importing the same `pack_id` with a new `pack_version`, overwrite install), old analyses still point to the old version string. **Note**: v1 flat overwrite installs do not keep old version files; once overwritten, the old version's original text cannot be reread, and historical entries are displayed as "knowledge base has been updated".
- **Uninstall**: deletes the install directory and unregisters it; if the uninstalled pack was active → automatically switches back to `official`. After uninstalling, historical analyses that referenced the pack are retained, and knowledge references are shown as "from a removed knowledge base" (display-only, no data deleted).

---

## 8. Import validation flow

**CLI validation** (Section 12) and in-product import share the same Python validation core, in the following order:

```text
1. Layout check    directory/zip → whitelisted files → size limits → zip path safety
2. manifest    JSON parsing → fields/format/unsafe-shape → ac_compat consistency
3. registry    read + size gate → narrowing rules 2/3/4 (source ceiling, scenario ref, vocabulary)
               → full v3 validator check (structure, claim ceiling, fail-closed reference contract)
               → registry_version == "<pack_id>@<pack_version>"
4. mapping     (optional file) read → ac_compat declaration check → full coach_mapping.v1 validation
               → cross-validation: every expected_entry_ref must resolve to an active entry in this pack's registry
5. Verdict        any step fails → entire pack rejected, each error output as {code, message, path}
```

In-product import adds two more steps on top of this (not done by the CLI): **TS dual-side consistency validation** (the same registry is run through the TS validator again; it is only allowed through if both sides accept it) and **installation registration** (written to `DATA_ROOT` and registered in config). When the official scenario registry is unavailable, scenario reference validation is handled as fail-closed (reporting `scenario_registry_unavailable`).

---

## 9. Evidence tiers: claim_level and source_level

Aiming Cookie's principle: **the Coach may talk about anything, but must declare "on what authority it speaks"**. Based on this, the product decides how deeply a piece of knowledge can be used, and players can also see the evidence quality of every statement.

**claim_level (the evidence tier of a conclusion, 5 tiers)**:

| Tier | Meaning |
|---|---|
| `deterministic_rule` | Deterministic rule: derived directly from the measurement definition (product/official-exclusive tier) |
| `research_supported` | Supported by peer-reviewed research |
| `community_consensus` | Broad consensus among the community/coaches |
| `community_practice` | Common community practice, with less consensus than the previous tier |
| `experimental` | Personal hypothesis/experimental claim, requires validation by controlled experiments |

**source_level (the qualification level of a source, 7 tiers)**:

| Tier | Usable by third parties? |
|---|---|
| `product_contract` | **Forbidden** (product-contract exclusive) |
| `coach_first_party` | **Forbidden** (official first-party exclusive) |
| `academic_peer_reviewed` | Usable (ceiling `research_supported`) |
| `community_organization` | Usable (ceiling `community_practice`) |
| `community_consensus` | Usable (ceiling `community_consensus`) |
| `personal_experience_unverified` | Usable (ceiling `experimental`) |
| `experimental` | Usable (ceiling `experimental`) |

The hard constraint is one-directional: **a section's claim_level must not exceed the ceiling of its source** (see the mapping table in 4.4). Third-party authors cannot elevate personal experience into a deterministic rule by declaration — this is precisely the point of narrowing rule 2.

---

## 10. scenario_prescription: official scenario reference constraints

`scenario_prescription` binds a training prescription to a **specific scenario profile** (including the measurement contract specifying which analysis pipelines are allowed to run). Because the scenario profile directly determines "which conclusions are allowed to be generated", it is a product measurement fact and **cannot be customized by third-party packs**:

- The scenario registry (`knowledge/scenarios/registry.v1.json`) is always official and is never replaced by a pack;
- In your entries, `scenario_prescription.scenario_profile_ref` may only reference officially reviewed entries, in the format `scenario:<scenario entry_id>@<version>`, e.g. the currently officially reviewed `scenario:static.1wall_6targets_small@1` (1wall 6targets small). The list of available options is defined by the official registry, and import validation checks each one (rule 3);
- Self-made `scenario:xxx` references are rejected (`scenario_ref_not_official`).

---

## 11. Vocabulary freeze commitment

The official vocabulary is `knowledge/mapping/vocabulary.v1.json` (`coach_mapping_vocabulary.v1`); both mapping validation and pack narrowing are based on it. The commitment to authors comes in two strength levels:

**Author hard contract (add-only, no changes, no deletions)**:

- `signals` — all valid signal names (e.g. `sparc low`, `tracking lag high`);
- `metric_keys` — metric keys that conditions and rules may reference (e.g. `sparc`, `continuous_tracking.sparc`);
- `observation_refs` — valid observation targets (e.g. `metric.terminal_control`, `event.switch_chain`).

Product upgrades will only **append** to these three sections; renaming or deletion constitutes a breaking change and will not happen without a major schema version bump. References within these sets in your pack remain valid long-term.

**Product-owned (authors reference read-only)**:

- `limitation_tokens` (limitation annotation terms, e.g. `threshold_requires_product_calibration`), `row_fields`, `row_classifications`, `row_filters`, `knowledge_metric_tokens`;
- `enums` (the full value sets of `severity` / `direction` / `claim_level` / `op` / `input`).

These terms are owned by the evolution of the measurement side of the product; **if the product renames or deletes them, it constitutes a breaking change and will be explicitly announced with the product version**, at which point the validator will clearly indicate which reference has become invalid. Authors should avoid hardcoding them into reader-facing descriptions.

---

## 12. Validator CLI usage

From the Aiming Cookie repository root (or any directory with access to this repository's Python environment):

```bash
# Validate a pack directory
python -m kovaak_tracker.coach.knowledge_pack validate <pack directory or zip path>

# Windows venv environment
.venv/Scripts/python.exe -m kovaak_tracker.coach.knowledge_pack validate my-kb
```

- Exit codes: `0` = valid (outputs `OK <pack_id>@<pack_version> has_mapping=<true/false>`); `1` = invalid.
- When invalid, errors are output one by one in the format `ERROR <error code> [file path]: <reason>`, with the last line being `FAILED with N error(s)`.
- The validator only reads your pack; it does not write anything and does not access the network.

Example:

```text
$ python -m kovaak_tracker.coach.knowledge_pack validate my-kb
OK com.coachwang.static-kb@1.0.0 has_mapping=True

$ python -m kovaak_tracker.coach.knowledge_pack validate my-broken-kb
ERROR signal_out_of_vocabulary [knowledge/registry.json]: entries[0].signals item 'my custom signal' is not in the frozen official vocabulary (signals); extend signal_aliases instead
FAILED with 1 error(s)
```

---

## 13. Common errors quick reference

| Error code | Meaning | Fix |
|---|---|---|
| `manifest_missing` | manifest.json is missing | Add it |
| `pack_invalid_json` | JSON syntax error | Use a JSON validation tool to check commas/quotes/comments (JSON does not allow comments or trailing commas) |
| `pack_unknown_file` | The pack contains files outside the whitelist | Keep only the four valid files; exclude `.DS_Store`, desktop shortcuts, etc. when packaging |
| `zip_unsafe_entry` | The zip contains absolute paths or `..` | Re-compress: select the contents from inside the pack directory and zip them, or allow a single wrapping folder level |
| `pack_file_too_large` / `pack_too_large` | File/entire pack exceeds the limit | See the limits table in Section 2 |
| `manifest_field_missing` / `manifest_field_unknown` | manifest is missing a required field / has an unknown field | Check against the field table in Section 3 |
| `manifest_pack_id_invalid` | Invalid pack_id format | Lowercase letters/digits/dots/hyphens; must not start or end with a dot or hyphen |
| `manifest_pack_version_invalid` | Version number is not semver | Use the three-part `1.0.0` format |
| `manifest_schema_version_invalid` | schema_version is wrong | Must be fixed as `coach_knowledge_pack.v1` |
| `ac_compat_invalid` | Invalid ac_compat field | knowledge_schema can only be `["coach_knowledge_registry.v3"]` |
| `ac_compat_mapping_mismatch` | mapping.json is inconsistent with the mapping_schema declaration | Keep both in sync: declare it if the file exists, remove the declaration if it doesn't |
| `manifest_unsafe_content` | manifest contains path-like/secret-like text or instruction-type field names | Remove the relevant content; the manifest should only contain the fields from Section 3 |
| `registry_version_mismatch` | registry_version ≠ `<pack_id>@<pack_version>` | Update the registry's registry_version accordingly |
| `source_level_forbidden` | An official-exclusive source level was used | Change to a usable level such as `community_consensus` (Section 9) |
| `signal_out_of_vocabulary` / `metric_out_of_vocabulary` | signals / metric_refs fall outside the official vocabulary | Use official vocabulary; put self-made synonyms in `signal_aliases` |
| `scenario_ref_not_official` | The scenario reference is not an officially reviewed entry | Pick a ref from the official scenario registry (Section 10) |
| `scenario_registry_unavailable` | The official scenario registry could not be loaded; validation rejects as fail-closed | The product installation is corrupted; reinstall the product and try again |
| `registry_invalid` | registry failed v3 validation (with specific reason) | Fix according to the message; check against `knowledge/coach/schema.v3.json` and the template |
| `mapping_invalid` | mapping failed coach_mapping.v1 validation (with specific reason); includes expected_entry_ref dangling/pointing to a retired entry | Fix according to the message; expected_entry_ref must point to an active entry in this pack |

---

## Appendix: Correspondence Between This Specification and the Implementation Contracts

- Pack format, narrowing rules, installation layout and rollback semantics correspond to engineering contracts C1/C2/C3 (`.zcode/kb-sdk-impl-plan-2026-09-20.md` §2);
- The vocabulary freeze scope corresponds to C7;
- Official pack instance: `knowledge/mapping/official.v1.json`; official scenario registry: `knowledge/scenarios/registry.v1.json`;
- Template pack: `sdk/knowledge-pack/template/` (guarded by automated tests, always passes validation).
