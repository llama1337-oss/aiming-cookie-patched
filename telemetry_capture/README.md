# telemetry_capture — KovaaK's target ground-truth capture tool

> Status: **in the repo and wired up (2026-09-06)**. This directory was copied in its entirety from the research workspace
> `Desktop\FPSAimTrainer\analysis\external\` (signed off by Diandian: the capture tool ships with the product;
> copied rather than moved, so the research workspace workflow and the RUNBOOK's original paths are unaffected).
> The desktop backend `webapp/backend/telemetry_capture_service.py` launches the three channels as resident processes alongside the runtime
> (the scripts have built-in --wait/re-attach, so capture starts as soon as the game appears); after the game exits it automatically runs cleaner to split rounds +
> merges the sidecars into the managed cleaned root; when the watch root is not configured it automatically points to that root. Safety valve:
> `AIMING_COOKIE_TELEMETRY_CAPTURE=0` disables it entirely; the diagnostics snapshot is at
> `diagnostics/telemetry-capture.json`.

## What it is

Purely external `ReadProcessMemory` reading of KovaaK's target/camera telemetry (zero injection, zero writes to the game,
zero crash risk), paired with an OS Raw Input recorder, producing the cleaned
round directories consumed by the Aiming Cookie external telemetry importer (the ExternalTelemetryRun pipeline described in `EXTERNAL_TELEMETRY_IMPORT.md`).
Windows only, Python 3.9+, **standard library dependencies only**.

## Pipeline and entry points

```text
target_poll2.py --run    target telemetry (channel A, ~50Hz) → target_poll_out_<ts>.jsonl
camera_probe.py --run    camera/POV (channel B)          → camera_probe_out_<ts>.jsonl
camera_probe.py --calibrate   L2 runtime self-calibration (run this first after a version change)
input_logger.py          OS Raw Input (channel C, ≥500Hz) → input_log*.jsonl
cleaner.py               cleaning and round splitting → cleaned/<source>/round_NN.jsonl + rounds_index.json
merge_channels.py        merge camera/input sidecars into round directories → views_NN.jsonl / inputs_NN.jsonl / merge_manifest.json
reoffset.py              8-item offset health check (the diagnostic tool after a game update)
```

Upstream format contracts: `FORMAT.md` (cleaned v2), `SIDECARS.md` (sidecars).
Version offset recovery manual: `RUNBOOK_OFFSETS.md`.

## Version maintenance obligations (important)

`offsets.json` selects the offset table by the sha256 of the KovaaK's main exe. Resolution goes through a four-level chain
(`offset_resolver.py`, since 2026-09-12):

1. Bundled table `offsets.json` (manually curated, distributed with the repo/packaging);
2. User cache `offsets.local.json` (written after successful auto-location; the desktop service uses
   `AIMING_COOKIE_OFFSETS_CACHE` to point it at DATA_ROOT, since the table embedded in the packaged build is read-only);
3. Cloud table `https://offsets.aimingcookie.com` (ac-offsets worker, read-only, manually curated,
   table embedded in the script, update = redeploy; on a 3-second timeout failure it silently yields; `AIMING_COOKIE_OFFSETS_URL=0`
   disables it explicitly);
4. Runtime self-location of GUObjectArray (main-menu-state signature scan + FName probe readability ≥60% acceptance,
   writes the user cache once passed).

**Invariant: never silently guess offsets** — if level 4 fails the acceptance criteria, or the whole chain fails (e.g. the game is not running),
it still fails fast and points to `RUNBOOK_OFFSETS.md`. The auto-derived table only contains GUObjectArray, which recording requires
(class slots are not on the recording main path); when missing, `tp1.calibrate` errors and points back to the manual. Major engine-level updates
(where L1/L2 self-scanning also fails) still require manual re-acquisition per `RUNBOOK_OFFSETS.md` §3 (target ≤30 minutes,
proven in practice twice: 2026-09-01 / 2026-09-12).

## Content deliberately not copied

- All capture artifacts (`*_out_*.jsonl`, `input_log*.jsonl`, `rec_cam*.log`, `cleaned/`,
  `validation_*`, etc.) — runtime data, not included in the product repo;
- Research snapshots (`_a2_calib_*`, `_a2_watch_anchors.json`, `thunk_map.json`,
  `_fix0830_snapshot/`) — not referenced by any runtime code;
- Offline research tools (`restart_marker.py` and its `analysis/perf/perf_probe` dependency,
  `sce_bb.py` and `scenario_meta/`, `target_poll.py` v1, the `ai_input.py` SendInput
  test injector, census/dump/enum/gvas and other archaeology scripts).
