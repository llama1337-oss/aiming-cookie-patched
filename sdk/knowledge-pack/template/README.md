# My Aim Knowledge Base (SDK Template Pack)

This is a **minimal valid knowledge base pack that passes Aiming Cookie's import validation as-is**. Copy this directory and replace the placeholder content with your own knowledge to get a distributable pack.

## What's in this pack

| File | Purpose | Do you need to change it? |
|---|---|---|
| `manifest.json` | Pack identity: ID, name, author, version, compatibility declaration | **Must change** (at least `pack_id` and `author`) |
| `knowledge/registry.json` | Knowledge layer: long-form body text such as explanations, mechanisms, cues, doses, retests, stop-training rules | **Must change** (replace the 3 example entries with your content) |
| `mapping.json` | Mapping layer (optional): rules for "which values count as which signal" | Optional: if you don't want to touch the rules, delete this file (and also delete `ac_compat.mapping_schema` from the manifest) |
| `README.md` | This file: instructions for whoever receives the pack | Recommended to change |

## The four minimum steps

1. **Change `pack_id`** (`manifest.json`): replace `com.example.my-kb` with your own reverse-domain-style ID (lowercase letters, digits, dots, hyphens), e.g. `com.coachwang.static-kb`. **Never change the ID once published** — it is the user's install key.
2. **Keep versions in sync**: `registry_version` in `knowledge/registry.json` must be strictly equal to `<pack_id>@<pack_version>`. If you change `pack_version`, you must update it accordingly, otherwise validation fails.
3. **Replace the example entries**: `knowledge/registry.json` contains three examples (explanation-only / experimental / prescription); write your entries following their field structure. The `signals` (e.g. `sparc low`) and `metric_refs` (e.g. `sparc`) in entries **may only be taken from the official vocabulary**, see `knowledge/mapping/vocabulary.v1.json`; put any self-made synonyms in `signal_aliases`.
4. **Validate locally**: in the Aiming Cookie repository root, run

   ```
   python -m kovaak_tracker.coach.knowledge_pack validate <your-pack-directory>
   ```

   Output of `OK ...` means it is valid; errors give an error code and reason — fix them using the quick reference in Section 13 of `../SPEC.md`.

## What each of the three example entries demonstrates

- `kb.my-kb.explanation.sparc` — `explanation_only`: the shallowest tier; provides explanation only, does not participate in diagnosis, and cannot carry training fields such as cue/dose.
- `kb.my-kb.experiment.sparc` — `candidate_experiment`: can participate in diagnosis and experiment suggestions, so it must carry `observation_refs`, `quality_prerequisites` and `cue`/`dose_guardrail`/`matched_retest`/`stop_adjust_rule`.
- `prescription.sparc.smoothness` — a `prescription.*` prescription entry (highest tier): additionally carries `near_transfer_retest` and `scenario_prescription`. **Note**: `scenario_profile_ref` may only reference officially reviewed scenarios (this example references `scenario:static.1wall_6targets_small@1`); you cannot invent your own scenario profiles.

## Further reading

- `../SPEC.md` — full format specification: field tables, the 6 narrowing rules, mapping rule reference, activation and rollback semantics.
- `../docs/data-reference.md` — data reference: where each type of data comes from, what it reflects, and how the analysis pipeline uses it.
- `knowledge/mapping/official.v1.json` (in the repository) — the official pack is the best reference; all 23 rules can be compared against and imitated.
