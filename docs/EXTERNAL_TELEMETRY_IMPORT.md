# External Telemetry Import — ExternalTelemetryRun (KovaaK's external memory-read pipeline integration)

> **Positioning: import contract and usage notes for an external data source.** This document defines how external telemetry (external memory reads +
> OS Raw Input capture pipeline, called the "cleaned layer" upstream) enters the Aiming Cookie local data root,
> as well as the `external_run.v1` data contract for the import artifacts. It does not change any behavior of the KovaaKRun main pipeline;
> the two data sources run in parallel and do not depend on each other.
>
> Upstream data format: **External Telemetry FORMAT v2** (`analysis/external/FORMAT.md`, 2026-08-30
> version pinned; this module fails closed on an incompatible major version). Naming correspondence: **one cleaned round
> (round_NN.jsonl) ↔ one ExternalTelemetryRun**, strictly mirroring "one KovaaK Challenge ↔
> one KovaaKRun".

## 1. What it is / what it is not

| It is | It is not |
|---|---|
| **Read-only** watching and import of the `cleaned/` directory (recursively discovers all `rounds_index.json`) | Does not write any file to the upstream directory; does not participate in kovaak_tracker's Stats/.perf ingestion |
| Persisting to disk the **deterministic rollups** of the target channel (channel A) (T2K distribution, spawns/deaths/timeouts, reconciliation against official counts) | Does not compute quiet-RT / firing cadence / flick angular velocity / tracking error (these depend on sensitivity constants, the input channel or fine alignment S; all left to the analysis side) |
| **Proposal-only passthrough** of scenario labels (confidence / tie_group / candidates stored verbatim) | **Never writes `config/scenario-overrides.json`** (that store's semantics = confirmed by user + Coach, valid permanently; writing automatic labels would pollute the scenario recognition chain) |
| Coarse alignment at import time (filename wall-clock anchor ±1s, attaching the round to an existing KovaaKRun's challenge window) | Does not do fine alignment S (click↔death cross-correlation) or event-level pairing |

## 2. How to enable

1. After the desktop app starts, the backend has **no** watch root configured by default (the service runs lazily and does not affect the main pipeline).
2. `PUT /api/external-telemetry` (desktop token) submits an **absolute path** watch root, for example
   `C:\Users\<user>\Desktop\FPSAimTrainer\analysis\external\cleaned`. The config is persisted to
   `{DATA_ROOT}/config/external-telemetry.json`, and the watcher hot-switches immediately (mirroring
   the kovaak-local-directories confirmation flow).
3. The first scan cycle backfills all existing rounds (1s polling; a file is parsed only after its size+mtime is stable for 2 consecutive checks);
   afterwards new rounds are imported incrementally through the same code path. Watch root missing/moved → diagnostic
   `directory_missing`; the backend and main KovaaK ingestion are unaffected.

Related endpoints (all require the desktop token):

| Endpoint | Purpose |
|---|---|
| `GET /api/external-telemetry` | Current config + watcher health (independent of the main KovaaK watcher diagnostics) |
| `PUT /api/external-telemetry` | Set/replace the watch root (`{"watch_root": "<absolute path>"}`) |
| `GET /api/external-runs` | ExternalTelemetryRun list (shallow projection, includes the proposal uncertain state) |
| `GET /api/external-runs/{external_run_id}` | Full meta for a single run |

## 3. Identity, idempotency and frozen copies

```text
dedup_key       = "<source_file>|<round>|<index directory name>"   # path-independent
external_run_id = "ext-" + sha256(dedup_key)[:16]
content_hash    = sha256(round_NN.jsonl bytes)
```

- Ledger: `{DATA_ROOT}/external/_ledger.json` (atomic write). Same key, same hash → skip (idempotent);
  same key, different hash (cleaner re-run) → **content revision**: id unchanged, old hash goes into
  `meta.revisions[]`.
- **Frozen copy**: frame data is copied to `{DATA_ROOT}/external/ext-<id>/round.jsonl`
  (copy-on-import, on the order of ~6MB/35 rounds). Upstream cleaned/ is a derivative of an experimental pipeline and may be
  re-cleaned or purged; AC history does not disappear with the upstream.
- Orphan round files not covered by any `rounds_index.json` (the upstream batch index is **rewritten, not appended**,
  so coverage may be lost wholesale) are also imported: metadata is synthesized from frame statistics, `quality.known_issues` is tagged
  `missing_rounds_index`, and tid/lives are not fabricated (T2K being unavailable is explicitly empty).
- Rejected indexes (unsupported version, etc.) only go into the ledger (`status: rejected`) and produce no meta —
  fail-closed but observable.

## 4. `external_run.v1` meta contract (`external/ext-<id>/meta.json`)

```jsonc
{
  "schema_version": "external_run.v1",
  "external_run_id": "ext-…",
  "user_id": "desktop-local",
  "origin": {                       // identity and upstream provenance (paths relative to the watch root)
    "source_file": "target_poll_out_0830_030352.jsonl",
    "round": 3,
    "round_file": "…/round_03.jsonl",
    "index_file": "…/rounds_index.json | null",
    "generator": "cleaner.py",
    "format_version": 1,
    "params": {…}                   // cleaning thresholds, basis for reproduction
  },
  "fingerprints": {
    "round_sha256": "…", "round_size": 0, "round_mtime_ns": 0,
    "import_parser_version": "external_run_import.v1"
  },
  "time": {
    "t_start": 0.0, "t_end": 76.1, "duration": 76.1, "n_frames": 2075,
    "epoch_anchor": {               // coarse anchor: filename MMDD_HHMMSS local wall clock
      "method": "filename_wallclock", "epoch_start_est": 1788030232.0,
      "precision_s": 1.0, "year_assumed": 2026
    },
    "sampling_note": "~32Hz variable-dt; max gap 1.05s; never assume fixed dt"
  },
  "counts": { "n_targets": 1, "n_moving_targets": 1, "motion_mix": "moving",
              "spawns": 83, "deaths": 82, "timeouts": 1, "timeout_rate": 0.012 },
  "targets": [ {                    // tid identity triple = (source_file, round, tid)
    "tid": 0, "addr_hex": "0x…",   // addr is for audit only, never used as identity (pooled reuse)
    "motion": "moving", "birth": 0.0, "death": 117.86,
    "alive_window": [0.0, 117.86], "n_samples": 3769, "n_lives": 84,
    "target_path_length_cm": 47912.8,   // target path; renamed due to dual semantics with input-side path_length
    "domain": {"x": [436.4, 5013.8], "y": [-1149.9, 1069.9], "z": [660.0, 1300.0]},
    "lives": [ {"t_start": 766.36, "t_end": 766.59, "n": 8, "path_cm": 202.5} ]
  } ],
  "quality": {
    "gates": { "format_version": "pass", "frames_readable": "pass|degraded",
               "target_count": "pass|warn|unknown", "duration_positive": "pass" },
    "discarded": {…}, "per_addr_cut_stats": {…},
    "known_issues": ["cleaner_short_respawn_merge", "missing_rounds_index"]
  },
  "scenario_proposal": {            // proposal-only, field-by-field passthrough + provenance
    "status": "uncertain", "label": "…", "score": 0.573, "margin": 0.005,
    "coverage": 0.74, "score_parts": {…}, "candidates": […], "tie_group": […],
    "generator": "scenario_meta.py label", "generated_at": "…",
    "source": "scenario.json"       // when the sidecar has not arrived = {"source": "pending"}, filled in when it arrives later
  },
  "pairing": {
    "matched_run_ids": [42],        // KovaaKRuns hit by challenge-window intersection (±1s)
    "pair_confidence": "coarse|null",
    "perf_official": {"scenario_name": "…", "kills": 0, "fired": 0} | null,
    "label_agreement": "agree|disagree|unverifiable"   // disagree = high-value QA signal
  },
  "rollups": {
    "t2k": {"n": 82, "p10": 0.436, "p50": 0.5648, "p90": 1.1535, "mean": 0.684,
             "max": 2.217, "over_2s_share": 0.0361,
             "definition": "…lives born and dying strictly inside [t_start, t_end); …"}
  },
  "frames_path": "external/ext-…/round.jsonl",
  "imported_at": "…", "revisions": []
}
```

**Import-side computation boundary** (indicative rule, written into code comments): if a rollup formula references any of
`calibration_profile`, `window_*`, the input trace or camera frames → it is forbidden on the import side.
The T2K definition copies the session_quant series verbatim (already cross-checked): target life duration (birth→death), counting only lives
born within the round and dying inside the window; a life still alive at the last frame counts as a timeout and is excluded from the distribution.

## 5. Known boundaries and deviation log

- **Upstream index batch rewrite**: `cleaned/rounds_index.json` only contains the sources from the most recent cleaning batch,
  so historical rounds disappear from index coverage → orphan round files are imported per §3 with the quality gap explicitly tagged.
- **Same-named source across multiple index directories** (e.g. two cleaned copies of the same source): dedup_key includes the index
  directory name, so two identities coexist, each recording its own metadata.
- **Epoch anchor has no year**: the filename only has MMDD_HHMMSS; on import the current year is assumed and explicitly recorded as
  `year_assumed`; coarse pairing for cross-year imports will mismatch (fail-soft, does not affect the data itself).
- **Propagation of known cleaner defects**: short-distance respawn merging (<2000u) undercounts deaths by 0–2 per run →
  `known_issues: cleaner_short_respawn_merge` is always tagged; downstream reads it to decide the display definition.
- Upstream format version gate: an index with `format_version != 1` is rejected entirely (including orphan import of its round files),
  observable in the ledger; fields added in minor versions are tolerated and ignored.
