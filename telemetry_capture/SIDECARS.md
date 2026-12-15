# cleaned Per-Round Sidecar Contract v1 (SIDECARS)

> Purpose: contract for the **auxiliary
> data artifacts** (sidecars) in a `cleaned/<source>/` directory beyond `round_NN.jsonl` + `rounds_index.json`. Goal: make a round directory a self-contained analysis unit (target trajectory + view +
> input + target size + alignment receipt), consumed by the Aiming-cookie import side/analysis side per the contract.
> Naming iron rule: **sidecar filenames must not start with `round_`** — the Aiming-cookie importer globs round files by `round_*.jsonl`
> and a sidecar matching that pattern would be wrongly imported as an orphan round.

## 0. Artifact List

| File | Producer | Content |
|---|---|---|
| `views_NN.jsonl` | merge_channels.py | Each line `{"t", "pos":[x,y,z], "rot":[pitch,yaw,roll], "fov"}` |
| `inputs_NN.jsonl` | merge_channels.py | Each line `{"t", "dx", "dy", "btn":[...]}` |
| `bb.json` | sce_bb.py from-crosscheck | Challenge window → per-target hitbox (MainBB*) |
| `merge_manifest.json` | merge_channels.py | Alignment receipt + per-round coverage stats (+ optional geometry receipt) |
| `scenario.json` | scenario_meta.py label (existing) | Trajectory-signature scenario label proposal (unchanged) |

## 1. Time Domain (Important)

- Sidecar `t` is in the **same domain** as round file `t`: seconds relative to the source recording file (the `t` field of `round_NN.jsonl`,
  not `tr`). Consumers join directly on t.
- Absolute time: `epoch = merge_manifest.alignment.s_epoch_of_t0 + t`.
- The `t0_epoch` of a source entry in `rounds_index.json` (passed through by the cleaner, present only for new recording files)
  is an equivalent precise anchor; when present, merge_channels adopts it directly and cross-correlation is only used for verification.
- Old recording files (no clock_map): `s_epoch_of_t0` comes from a coarse filename wall-clock anchor + pooled
  click↔death cross-correlation refinement (±5ms level, see FORMAT §5.3/§5.4).

## 2. views_NN.jsonl (Camera Channel Windowing)

- Source: `ev:"cam"` frames from `camera_probe_out_*.jsonl` (null lines dropped, count recorded in manifest).
- Field semantics same as FORMAT §2.2: `pos` UE4 world cm, `rot` FRotator degrees (Pitch/Yaw/Roll),
  `fov` degrees. Round window = that round's `t_start..t_end` in `rounds_index`; **round windows may overlap**
  (the cleaner splits by spawn events, long-lived targets can span rounds) — an overlapping segment belongs to every round containing it,
  with the same semantics for views and inputs.
- dt characteristics: ~32Hz variable interval; `merge_manifest.rounds[].view_gaps_gt_200ms` marks gaps.

## 3. inputs_NN.jsonl (OS Input Windowing)

- Source: `ev:"m"` lines from `input_log*.jsonl`: `dx/dy` raw device counts, `btn` button edges
  (`L_down`, etc.). Time has been converted from the QPC domain to the round t domain (via clock_map's epoch↔perf conversion
  + the s from §1). **Do not** use weapon channel D's ±50ms level as clicks (FORMAT §4.4-5).
- Click clustering convention: consecutive clicks within 50ms are merged into a cluster (consistent with the crosscheck series); per-shot edges are kept in the sidecar,
  and clustering is done by consumers as needed.

## 4. bb.json (Target Hitboxes)

- `schema_version: round_bb.v1`; `challenges[]`: per challenge window
  `{perf_file, scenario, rounds[], window_t:[lo,hi] (round t domain), timescale, bots[]}`.
- `bots[].character.bb = {type, radius, height, has_head, head_radius}` — from the local machine's
  `.sce` `[Character Profile].MainBB*` (parsed at runtime, new scenarios covered naturally, zero prebuilt tables).
- **Consumption red line**: bb.radius is the collision box radius (cm); angular radius = atan(radius / viewpoint-to-target distance),
  with distance computed from views' pos and the round frame target coordinates (same UE4 world domain). **bb is the authority on target size**
  (static .sce MainBB). ~~For variable-size scenarios, the .perf targetSize event stream takes precedence~~
  **[Revised 2026-09-02] The .perf targetSize channel is empirically always empty**: the schema has field 16 (both
  parsers perf_probe.py / AC performance_parser.py map it), but this build never emits it
  — a full-library scan of 202 .perf files (133 on drive E + 69 repo copies, including 4 pasu variants and SuperbAim)
  found zero events; "the parser has a mapping" ≠ "the data exists". If a truly variable-size scenario appears in the future (TargetSize modifier
  type), it will need a separate in-memory collision radius probe (Scale3D is a proven dead end, §8) or video-based measurement, and a
  size-timeline sidecar contract will be established then.
- Challenge window pairing (crosscheck_session.pair_members, revised 2026-09-02): prefer rounds that **fully
  cover the challenge window** (covering rounds that absorb freeplay long-lived targets are legitimate; pasu round_04 case: round window starts
  44s before the challenge window); when no covering round exists, fall back to stitching window-intersecting rounds (6targets 1+2 precedent). After pairing, anchor_check
  score verification: the window is rejected only if official kills>0 and score=0 at the anchor; excess deaths do not cause rejection (official kills
  are authoritative, deaths are diagnostic only; for the pasu +64% anomaly see §9).
- mega-round (one round spanning multiple challenges): segment by `window_t` and take each segment's own bb.

## 5. merge_manifest.json (Alignment Receipt)

- `alignment`: `{method, seed_epoch, s_epoch_of_t0, xcorr{score,n_deaths,plateau_s,
  baseline{mean,p95,max}, click_to_death_latency_ms}, accepted, t0_epoch_from_index}`.
  **[fix 2026-10-09]** The rejection path also writes this manifest (`accepted=false` +
  `reject{causes[], detail{}}` machine-readable cause codes; still no sidecar data artifacts are written; exit code still 2).
  Cause code enum: `camera_zero_frames / xcorr_below_peak_no_anchor /
  click_semantics_low / click_geom_n_below_min / click_geom_median_above_max /
  aim_n_below_min / aim_median_above_band / aim_share_below_min /
  per_round_all_failed / no_prior_verdict_reuse`.
- Acceptance criterion (as implemented by this tool): peak ≥5× baseline mean **and** plateau width ≤50ms. FORMAT §5.3's
  "≥5× baseline p95" was calibrated on sparse sessions; in dense continuous-click sessions (pasu/rapid-click types) the random baseline p95 can reach
  1/3 of the peak (collision rate of a 250ms window × ~1 click/sec), so peak sharpness is the discriminating quantity (measured plateau 4ms).
- **[fix 2026-09-01]** With a **precise index t0_epoch anchor** (from clock_map), the criterion switches to
  **two-grade acceptance** (self-described via `alignment.accept_grade` / `accept_rule`):
  - `click_geom` (click-rich runs): `check.n≥5 and check.median_deg≤1°` — the 0901 validation run
    had median 0.233° / 98% <1°, consistent with the 0831 golden receipt; **[fix 2026-10-09] the xcorr peak−anchor
    deviation is removed as a hard gate** (aligning words with behavior: on this path cross-correlation was already "diagnostic only", and when the peak in click-sparse runs is
    biased by scenario dynamics, a self-declared diagnostic quantity would wrongly kill runs with healthy geometry receipts; the deviation is kept as a diagnostic value
    archived in manifest.xcorr / reject.detail. A truly wrong anchor is still caught by n≥5 + median≤1° — when the crosshair
    is not on target this receipt is bound to blow up);
  - `tracking_aim` (tracking/hold-fire runs): `aim_check.n≥5 and median_deg≤5° and
    share_lt_10deg≥0.5`. When clicks are sparse, the cross-correlation peak is biased by scenario dynamics (peak offset ≈ −mean kill latency;
    2156 TileFrenzy tracking measured +1.125s, while dual recording target_poll2×2 + camera yaw↔input
    magnitude + target azimuth↔camera yaw three-way reconciliation empirically showed the three channel clocks differ by ≤±40ms — the peak offset is unrelated to the clocks),
    so xcorr is downgraded to pure diagnostic at this grade; `aim_check` (minimum crosshair→dying-target angle in the 200ms window before death,
    click-independent) is evaluated on the index anchor, and degrades by orders of magnitude when the anchor is truly misaligned (2156 negative control: correct anchor median
    1.75° / 56% <10° vs misaligned ±1.125s → 34°/10% and 44°/3%), so a bad anchor will never silently pass.
    If neither grade passes ⇒ refuse to write sidecars (exit code 2).
  - **[fix 2026-10-04] `click_geom` scenario guard**: death-click pairing rate
    (`xcorr.click_to_death_latency_ms.n / n_deaths`) < 0.5 ⇒ tracking/hold-fire semantics,
    where the kill-click geometry receipt has no discriminating power (production evidence: a tracking run's 43° median is semantic noise, while the same run's
    tracking_aim of 1.23° is a healthy true value); this grade evaluates to False but is not used as grounds for sidecar rejection, diagnostic only.
  - **[fix 2026-10-04] Per-round partial acceptance**: session-level failure of both grades is often caused by a few dirty rounds (positions frozen during death
    animations in thick-HP scenarios, mixed multi-target rounds) blowing up the aggregate distribution, while the other rounds' receipts are actually healthy (zxldewil 1003
    case: the only session that made it to evaluation was killed by a mixed 4-target round, taking 3 clean runs down with it). In that case, rounds are independently
    fail-closed: round-level criterion `aim_check.per_round[].n≥3 and median_deg≤5° and
    share_lt_10deg≥0.5`; if any round passes ⇒ `alignment.accept_grade="tracking_aim_per_round"`,
    and `alignment.round_verdicts` (round string → bool) goes into the manifest; passing rounds write
    views/inputs as usual, dirty rounds are **not written** and get `rounds[].alignment_rejected=true` (old copies are cleared on rerun);
    if all fail, exit code is still 2. The consumer side (worker projection) rejects rejected rounds per `round_verdicts` →
    `telemetry_alignment_round_rejected`. Note that short tail rounds with round-level n=3 (flicking off target at the moment of death)
    can have a median of 5°+; their rejection is fail-closed conservative behavior on small samples, not data corruption.
  - **[fix 2026-10-06] tracking_aim buffer band**: `5° < aim_check.median_deg ≤ 7°` with
    share meeting the threshold ⇒ passed as `accept_grade="tracking_aim_degraded"` (grade value + full aim_check
    figures go into the manifest; not a silent downgrade). Calibration: healthy anchor 0.7~2.5° (0901 validation run 0.233°,
    2156 correct anchor 1.75°), measured drift on rounds_index re-cleaned sample sets 5.95~6.58° (1.3.9
    cut-run51, same data, two different results across three runs), wrong-anchor negative control/garbage death streams 34°+ — the 7° upper bound covers measured drift
    and is ~5× away from the bad regime; >7° or insufficient share is still rejected (virtual display cases 7.5~14.7°
    still rejected), and the per-round criterion is not relaxed. Attribution of large-angle samples (per-sample review of real runs): among samples >10°,
    "dying target position frozen" accounts for 69~100% and "already turned to the next target" 14~36%, with no stable positive correlation with peak flick speed
    within the window (median 0~60°/s; at 48-50Hz camera sampling, phase luck contributes at most 1~2°) —
    the gray zone is a mixed state of death-window artifacts (this metric is anchored on the death timestamp rather than the kill click; the knowledge base's canonical metric
    first_shot_error is click/input-anchored), not the player failing to aim.
  - **[fix 2026-10-06] Same-source verdict reuse**: graded acceptance means "anchor correctness" (both receipts
    are evaluated on the index t0_epoch anchor). When a rerun triggered by re-cleaning fails at both session level and per-round,
    look up an already-passed manifest with a matching game fingerprint — `manifest.game_fingerprint`: source file name +
    t0_epoch + camera clock_map anchor + input delta (±0.25s tolerance; when an old manifest lacks this key,
    it is synthesized from existing fields source / t0_epoch_from_index / camera.epoch_anchor /
    input.delta_epoch_perf, so existing prior records are equally reusable) — on a hit, with the new receipt still having samples
    (n>0, excluding structural damage to round files) ⇒ inherit the prior grade and pass, with `alignment.
    verdict_reuse` recording the prior record's source and generation time. Lookup scope: this directory →
    `cleaned/incr/cut-run*/<stem>/` (prior records from incremental cleaning). Fail-closed is preserved: fingerprint mismatch
    (truly new data/different run) goes through full acceptance, and zero-sample receipts are not reused. Replay evidence (152319, same recording
    with 4 historical cleanings): the 7-target cleaning passed click_geom at 0.487°, the 1+1-target degraded cleaning had samples collapse to n=3
    and exited 2 before the fix — overturned; with the prior record carried in, it passes via reuse.
  - The old criterion without a precise anchor and fail-closed are unchanged.
- Peak not reached and no t0_epoch ⇒ **refuse to write any sidecar** (exit code 2, fail-closed).
- `rounds[]`: per-round `{n_views, view_gaps_gt_200ms, n_inputs}` coverage stats.
- `check` (with --check): crosshair→dying-target angular error distribution at the moment of the kill click. **Overall geometry + alignment acceptance**:
  measured reference final_0831 (596 kills) median 0.466°, p25 0.229°, 66% <1°, 71% <3°.
  Significantly worse than this level = a problem in the alignment or geometry chain; refuse to consume. **[fix 2026-10-09]** End-of-run surviving
  lives (`death_event=false`, t_end=window end) do not participate in cross-correlation deaths, click pairing, or
  kill_click sampling (a non-death t_end falsely pairs with end-of-window clicks; compatibility: old indexes without this key are still counted as before).
- `aim_check` (always present on the precise-anchor path): distribution of the **minimum** crosshair→dying-target angle in the 200ms window before death
  (`{n, median_deg, p25/p75_deg, share_lt_5deg, share_lt_10deg, window_ms, per_round}`).
  Acceptance evidence for the tracking_aim grade; reference 2156 tracking median 2.48° / 56% <10° (misaligned control 34°/10%).
  Consumer note: in tracking runs, fragment rounds (lives ending at scenario transitions) can have p75 of tens of degrees; interpret by median and share.
- Staleness check: `rounds_index_mtime_ns` not matching the current index mtime ⇒ sidecars are stale; rerun
  merge_channels (round windows may shift after the cleaner re-cleans). For rerun acceptance stability, see the §5
  verdict reuse entry: same-source data is not overturned.

## 6. Companion recorder/cleaner changes (2026-08-31, landed in this batch)

1. `target_poll2.py`: first line `clock_map` (epoch anchor); `--scale` reads, once per second per target,
   the Scale3D (+0x20) of the `ComponentToWorld` FTransform and writes an `ev:"scale"` side line (the memory-side
   fallback route for the size gap, value range pending real-machine verification); calibrate adds an offset sentinel (samples all out of range/
   all zero ⇒ fail-fast, to prevent silently wrong coordinates after a game update).
2. `camera_probe.py`: circuit breaker on sustained disconnection >15s + main reattach loop (new process, new file);
   `--wait` also waits for the game process initially.
3. `cleaner.py`: `load_frames` skips lines whose `ev` is neither frame nor None (clock_map/scale),
   the clock_map anchor is passed through as `rounds_index.sources[].t0_epoch` (old input files lack this key, output
   unchanged — verified by regression). **Note: an old cleaner consuming new recording files will treat the clock_map epoch
   as t and sort it to the end; the two patches must be upgraded together.**

## 7. Acceptance baseline (final_0831 measured, 2026-08-31)

- All 13 rounds produced sidecars; views cover 401~9152 frames/round, >200ms gaps **0**;
- Alignment: s*=1788107500.368, plateau 4ms, 596/833 deaths have an associated click,
  click→death median 56.2ms (includes the convolution of 31ms death quantization + 50ms clustering);
- Geometry receipt: see §5;
- bb: all 6 challenge windows parsed (1wall6ts r=60 / pasu r=60 / Controlsphere r=20 /
  Humanoid Cylindrical r=37 h=185, etc.).

## 8. Items pending real-machine verification (Diandian)

- ~~`target_poll2.py --scale`~~ **Verified (2026-08-31 evening)**: 31 addresses × two scenarios all read [1.0,1.0,1.0] — actor scale does not encode size, **the memory route is closed; the .sce config route (sce_bb.py) is the only answer**.
- ~~Camera circuit breaker/reattach~~ **Verified (0831 evening, two full cycles)**: exit → 15s circuit break stops writing → 10s polling → reopen auto-reattaches and opens a new file.
- ~~Process-death circuit breaker (target_poll2)~~ **Testing found a real bug, now fixed**: RPM returns None for an exited process instead of throwing → run() writes empty frames forever and the main reattach loop never triggers (the "confirmed" in §1.3-8 only covered the throw-an-exception death mode). Fix = liveness probe piggybacked on the diff cycle (object array header, circuit break after 15s of consecutive failures). Measured: precise circuit break at 19:41:26 + reattach to a new file at 19:44:02 (first real run of that main loop).
- ~~t0_epoch end-to-end~~ **Verified (0831 evening verify0831 session)**: recorder first-line clock_map → cleaner pass-through → merge takes the exact-anchor path; differs from the anchor independently derived by cross-correlation **by only 65ms** (two independent methods corroborate each other).
- Offset sentinel: passive item, to be naturally tested when KovaaK updates.
- verify0831 session geometry receipt: 170 kills, median **0.231°**, 87% <1° (better than final_0831's 0.466°/66%; that run's rounds were cleaner).
- Side finding: all three recorders can be launched by a background process (aligned with a future supervisor controller).

## 9. Known anomaly: pasu challenge window deaths≫kills (non-kill target replacement, pending dedicated investigation)

- session_0901_2132 (2026-09-01), 1wall5targets_pasu challenge window [411.052, 497.249]:
  cleaner deaths **156** vs official kills **95** (+64%); in the same session 1wall 6targets small
  was 114 vs 112 (normal, ±2 is alignment jitter) — ruling out systematic alignment/clustering bias.
- This is another form of the red line "death channel ≠ official kills, so it cannot be the alignment authority": the death stream is contaminated with
  **non-kill target disappearances**. Mechanism unknown: the .sce has no field that could implement it (§4 revision re-checked the same day),
  suspected to be a scenario-built-in target replacement/respawn policy (0.1s instant-respawn scenarios); the poller records death from pointer lifecycle
  events and cannot distinguish "killed" from "recycled by the scenario".
- Handling (landed): official kills are the pairing/acceptance authority; death count is downgraded to a diagnostic metric —
  score_offset per-tick min(kills, deaths) is naturally robust to excess deaths; the only pairing rejection condition is
  "kills>0 and score=0 at the anchor" (§4).
- Follow-up investigation (unscheduled): compare against actor lifecycle on the memory side to separate "kill deaths" from "recycle deaths"
  (e.g., read Health or the despawn reason); only then can the death channel be re-promoted to alignment evidence.
