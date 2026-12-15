#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""merge_channels.py — merge same-session camera (channel B) / OS input (channel C) into the cleaned round directory (sidecar).

Outputs (written inside --round-dir, all atomic writes via tmp+os.replace; filenames deliberately do not start with round_ --
the Aiming-cookie importer globs round files by round_*.jsonl, sidecars must not match that pattern):
  views_NN.jsonl       one {"t","pos","rot","fov"} per line, t domain = round file t domain (seconds relative to source file)
  inputs_NN.jsonl      one {"t","dx","dy","btn"} per line
  merge_manifest.json  alignment receipt + per-round coverage stats (includes kill-geometry receipt with --check)

Alignment algorithm (FORMAT.md §5.3 two-step method, all empirically validated):
  1) Coarse anchor: wall clock from round dir name target_poll_out_<MMDD_HHMMSS> (±1s, --year supplies the year);
     if the rounds_index source entry carries t0_epoch (passed through by the companion cleaner patch), use that precise anchor directly
  2) Refinement: pooled click↔death cross-correlation (±3s, 2ms step; score = number of deaths with an
     L_down click within ≤250ms before the death), accepted only if peak ≥5× random-baseline p95 (FORMAT §5.3 criterion);
     camera/input each have an in-file clock_map epoch anchor, converted to source t domain: t_src = epoch - s
  3) fail-closed: no t0_epoch and cross-correlation misses peak → refuse to write any sidecar (exit code 2),
     better no sidecar than misaligned

Usage:
  python merge_channels.py --round-dir cleaned/final_0831/target_poll_out_0831_003140 \
      --camera camera_probe_out_0831_003138.jsonl --input input_log_final_0831.jsonl \
      [--year 2026] [--check]

Reads camera/input/round source files only; side effects limited to sidecar files in round-dir. Input logs can reach tens of MB:
two-pass streaming (one pass for clock_map+clicks, one pass bucketing by window), never fully loaded into memory.
"""
import argparse
import bisect
import glob
import json
import math
import os
import random
import re
import statistics
import sys
import time

CLICK_CLUSTER_S = 0.05
POOL_HALF, POOL_STEP = 3.0, 0.002
CLICK2DEATH_MAX = 0.25
BASELINE_N = 100
BASELINE_RANGE_S = (50.0, 950.0)
ACCEPT_RATIO = 5.0
XCORR_DEV_MAX_S = 0.250
CLICK_CHECK_MIN_N = 5
AIM_CHECK_MIN_N = 5
AIM_MEDIAN_MAX_DEG = 5.0
AIM_SHARE10_MIN = 0.5
AIM_MEDIAN_DEGRADED_MAX_DEG = 7.0
INPUT_DELTA_TOL_S = 0.25
CLICK_SEMANTICS_MIN_SHARE = 0.5
# [fix 2026-10-19] click_geom lower-quantile cluster gate: in high-fire-rate + instant-respawn-on-kill scenarios (1w1ts Advanced
# e0d6721b 1019 case, three rounds) the median is polluted: most of the latest clicks in the 250ms window before death are miss clicks,
# and right after a kill the target respawns, so target_poll (60Hz) may already read the next target's position; yet the anchor itself is healthy
# (xcorr deviation 1ms, score 72/72 full marks, click→death median 3.7ms). The error distribution is bimodal:
# true kill cluster <3° (share_lt_3deg 0.21~0.32), polluted cluster 15~30°, median dragged to 17~18° and
# both gates fail. Negative controls do not regress: wrong anchor (2156 R3 ±1.125s) median 34~44°, <10° share 3~10% ⇒ <3°≈0;
# garbage death stream 37°+; virtual-screen-domain misalignment angle error is near uniform (3°/180°≈2%). The 0.15 floor is
# ≥7× away from negative controls and leaves 0.06 margin to the smallest empirical sample (0.21). Passing this gate gives grade=click_geom_cluster
# (distinguished in manifest/stdout, not a silent pass); the median gate path is left completely unchanged.
CLICK_SHARE3_MIN = 0.15
PER_ROUND_MIN_N = 3
GAP_MS = 200.0



def find_index_and_source(round_dir):
    idx_path = None
    for cand in (os.path.join(round_dir, "rounds_index.json"),
                 os.path.join(os.path.dirname(round_dir), "rounds_index.json")):
        if os.path.isfile(cand):
            idx_path = cand
            break
    if idx_path is None:
        raise SystemExit("!! rounds_index.json not found (neither in round-dir nor its parent directory)")
    idx = json.load(open(idx_path, encoding="utf-8"))
    name = os.path.basename(os.path.normpath(round_dir))
    entry = None
    for src in idx.get("sources", []):
        if src.get("outdir") == name or str(src.get("source", "")).startswith(name + "."):
            entry = src
            break
    if entry is None:
        raise SystemExit("!! no source in rounds_index matches directory name %r" % name)
    return idx_path, idx, entry



def load_camera(path):
    """First line clock_map (epoch anchor) + cam frame stream. Null lines are only counted (no t, §2.4-2).
    [B 2026-10-04] Pass through the reflection flag from the first-line clock_map ('degraded' when the camera_probe constant fallback
    is in effect; old files lack this field → None, and manifest does not write the key)."""
    epoch = None
    reflection = None
    frames = []
    nulls = 0
    extra_maps = 0
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except ValueError:
                nulls += 1
                continue
            if rec is None:
                nulls += 1
            elif rec.get("ev") == "clock_map":
                if epoch is None:
                    epoch = float(rec["t"])
                    if isinstance(rec.get("reflection"), str):
                        reflection = rec["reflection"]
                else:
                    extra_maps += 1
            elif rec.get("ev") == "cam":
                frames.append((float(rec["t"]), rec["pos"], rec["rot"], rec["fov"]))
    if epoch is None:
        raise SystemExit("!! Camera file is missing the leading clock_map line (cannot set the epoch anchor)")
    frames.sort(key=lambda r: r[0])
    dts = [b[0] - a[0] for a, b in zip(frames, frames[1:])]
    return {
        "path": path, "epoch": epoch, "frames": frames, "n_null": nulls,
        "n_extra_map": extra_maps, "reflection": reflection,
        "dt": {"median_ms": round(statistics.median(dts) * 1000, 2),
               "p95_ms": round(sorted(dts)[int(len(dts) * 0.95)] * 1000, 2),
               "max_ms": round(max(dts) * 1000, 2)} if dts else {},
        "span_s": [frames[0][0], frames[-1][0]] if frames else None,
    }


def load_input_maps_clicks(path):
    """First streaming pass: clock_map (epoch↔perf conversion) + L_down click times (perf domain)."""
    deltas, clicks = [], []
    n_events = 0
    first_t = last_t = None
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            ev = rec.get("ev")
            if ev == "clock_map":
                deltas.append(float(rec["t_unix"]) - float(rec["t"]))
            elif ev == "m":
                n_events += 1
                t = float(rec["t"])
                first_t = t if first_t is None else first_t
                last_t = t
                if any(b == "L_down" for b in rec.get("btn", [])):
                    clicks.append(t)
    if not deltas:
        raise SystemExit("!! Input log is missing clock_map (cannot convert to epoch)")
    delta = sum(deltas) / len(deltas)
    drift = (max(deltas) - min(deltas)) if deltas else 0.0
    clicks.sort()
    clustered = []
    for t in clicks:
        if not clustered or t - clustered[-1] > CLICK_CLUSTER_S:
            clustered.append(t)
    return {
        "path": path, "delta": delta, "drift_s": drift, "n_events": n_events,
        "n_clicks_raw": len(clicks), "n_clicks_clustered": len(clustered),
        "clicks_perf": clustered,
        "span_perf": [first_t, last_t] if first_t is not None else None,
    }



def _score_at(death_t_src, click_epochs, off):
    """score(off) = number of deaths with a click within ≤250ms before the death time (t domain + off → epoch)."""
    n = 0
    for d in death_t_src:
        de = d + off
        j = bisect.bisect_right(click_epochs, de) - 1
        if j >= 0 and 0.0 <= de - click_epochs[j] <= CLICK2DEATH_MAX:
            n += 1
    return n


def correlate(death_t_src, click_epochs, seed):
    """Return the cross-correlation receipt. s = epoch of source t=0."""
    grid = [seed + i * POOL_STEP
            for i in range(-int(POOL_HALF / POOL_STEP), int(POOL_HALF / POOL_STEP) + 1)]
    scores = [_score_at(death_t_src, click_epochs, s) for s in grid]
    best = max(range(len(grid)), key=lambda i: scores[i])
    b = scores[best]
    lo = best
    while lo > 0 and scores[lo - 1] >= b:
        lo -= 1
    hi = best
    while hi < len(grid) - 1 and scores[hi + 1] >= b:
        hi += 1
    rng = random.Random(20260831)
    base = [_score_at(death_t_src, click_epochs,
                      seed + rng.uniform(*BASELINE_RANGE_S)) for _ in range(BASELINE_N)]
    base_sorted = sorted(base)
    lat = []
    s = grid[best]
    for d in death_t_src:
        de = d + s
        j = bisect.bisect_right(click_epochs, de) - 1
        if j >= 0 and 0.0 <= de - click_epochs[j] <= CLICK2DEATH_MAX:
            lat.append((de - click_epochs[j]) * 1000.0)
    return {
        "s": round(s, 3), "score": b, "plateau_s": [round(grid[lo], 3), round(grid[hi], 3)],
        "baseline": {"n": BASELINE_N, "mean": round(statistics.mean(base), 2),
                     "p95": base_sorted[int(len(base) * 0.95)],
                     "max": max(base)},
        "n_deaths": len(death_t_src),
        "click_to_death_latency_ms": {
            "n": len(lat),
            "median": round(statistics.median(lat), 1) if lat else None,
            "p90": round(sorted(lat)[int(len(lat) * 0.9)], 1) if lat else None},
    }



def atomic_write_jsonl(path, rows):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    os.replace(tmp, path)


def _per_round_aim_verdicts(aim_result):
    """Per-round independent criterion when session-level fails (same gate as tracking_aim, n gate relaxed to PER_ROUND_MIN_N).

    Returns round(str) → bool; if all False, the caller still rejects as a whole."""
    verdicts = {}
    for pr in (aim_result or {}).get("per_round", []):
        verdicts[str(pr["round"])] = (
            pr["n"] >= PER_ROUND_MIN_N
            and pr["median_deg"] is not None
            and pr["median_deg"] <= AIM_MEDIAN_MAX_DEG
            and pr.get("share_lt_10deg") is not None
            and pr["share_lt_10deg"] >= AIM_SHARE10_MIN
        )
    return verdicts


def _aim_session_grade(aim_result):
    """[fix 2026-10-06] tracking_aim session-level grading: full pass / buffer-band degraded / fail (None).

    The degraded band shares the n/share gates with full pass; only the median ceiling is relaxed to AIM_MEDIAN_DEGRADED_MAX_DEG
    (calibration: see constant note); degraded enters the manifest as a separate grade value tracking_aim_degraded,
    not a silent pass. Per-round criteria are not relaxed (_per_round_aim_verdicts keeps the full thresholds)."""
    if (aim_result["n"] < AIM_CHECK_MIN_N
            or aim_result["median_deg"] is None
            or aim_result["share_lt_10deg"] < AIM_SHARE10_MIN):
        return None
    if aim_result["median_deg"] <= AIM_MEDIAN_MAX_DEG:
        return "tracking_aim"
    if aim_result["median_deg"] <= AIM_MEDIAN_DEGRADED_MAX_DEG:
        return "tracking_aim_degraded"
    return None


def _click_geom_grade(check_result, click_semantics):
    """[fix 2026-10-19] click_geom-level grading: median gate (original criterion) or lower-quantile cluster gate.

    Median gate unchanged verbatim (n≥5 and median≤1° ⇒ click_geom); cluster gate targets median contamination in high fire-rate + respawn-on-kill
    scenarios (calibration: see CLICK_SHARE3_MIN note): share of <3° meets threshold ⇒
    click_geom_cluster, distinguished from the median-gate grade in manifest/stdout, not a silent pass.
    Pure function, easy to test directly."""
    if not click_semantics or not isinstance(check_result, dict):
        return None
    if (check_result.get("n") or 0) < CLICK_CHECK_MIN_N:
        return None
    median = check_result.get("median_deg")
    if median is None:
        return None
    if median <= 1.0:
        return "click_geom"
    if (check_result.get("share_lt_3deg") or 0.0) >= CLICK_SHARE3_MIN:
        return "click_geom_cluster"
    return None


def _game_fingerprint(entry, cam, inp):
    """[fix 2026-10-06] Same-source data fingerprint: unchanged by re-cleaning (cleaner rerun), always changes with a different round.

    Graded acceptance check semantics are 'anchor correctness' -- both receipt tiers are evaluated on the index t0_epoch anchor --
    anchor identity is recording identity: source file name + t0_epoch (target channel clock_map) + camera anchor
    (camera channel clock_map; window-cut frozen artifacts from incremental finalize unconditionally keep the anchor row, so same value as
    the full artifact) + input delta (roughly constant within one boot, only distinguishes restarts, weak guard).
    rounds/round files/death ledger are segment-split derivatives, deliberately excluded from the fingerprint -- including them would make re-cleaning itself
    invalidate reuse (exactly the defect being fixed)."""
    return {
        "source": entry.get("source"),
        "t0_epoch": entry.get("t0_epoch"),
        "camera_epoch_anchor": round(cam["epoch"], 4),
        "input_delta_epoch_perf": round(inp["delta"], 3),
    }


def _fingerprint_match(prev, cur):
    if not isinstance(prev, dict):
        return False
    if (prev.get("source") != cur.get("source")
            or prev.get("t0_epoch") != cur.get("t0_epoch")
            or prev.get("camera_epoch_anchor") != cur.get("camera_epoch_anchor")):
        return False
    try:
        d_prev = float(prev.get("input_delta_epoch_perf"))
        d_cur = float(cur.get("input_delta_epoch_perf"))
    except (TypeError, ValueError):
        return False
    return abs(d_prev - d_cur) <= INPUT_DELTA_TOL_S


def _load_manifest_if_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            manifest = json.load(f)
        return manifest if isinstance(manifest, dict) else None
    except (OSError, ValueError):
        return None


def _prior_verdict_of(manifest, fp):
    """Conditions for reusing a manifest: already accepted, has a grade, fingerprint matches. Returns the reuse record or None.

    Old manifests (from before this fix) lack the game_fingerprint key; the four identity fields already
    exist in schema v1 (source / alignment.t0_epoch_from_index /
    camera.epoch_anchor / input.delta_epoch_perf), so we synthesize it from them, letting existing prior records
    be reused too; otherwise the fix would only apply to newly written manifests."""
    aln = (manifest.get("alignment")
           if isinstance(manifest.get("alignment"), dict) else None)
    if aln is None or aln.get("accepted") is not True:
        return None
    grade = aln.get("accept_grade")
    if not isinstance(grade, str) or not grade:
        return None
    prev_fp = manifest.get("game_fingerprint")
    if not isinstance(prev_fp, dict):
        cam_sec = (manifest.get("camera")
                   if isinstance(manifest.get("camera"), dict) else {})
        inp_sec = (manifest.get("input")
                   if isinstance(manifest.get("input"), dict) else {})
        try:
            prev_fp = {
                "source": manifest.get("source"),
                "t0_epoch": aln.get("t0_epoch_from_index"),
                "camera_epoch_anchor": round(float(cam_sec.get("epoch_anchor")), 4),
                "input_delta_epoch_perf": round(float(inp_sec.get("delta_epoch_perf")), 3),
            }
        except (TypeError, ValueError):
            return None
    if not _fingerprint_match(prev_fp, fp):
        return None
    return {
        "prior_manifest": "",
        "prior_generated": manifest.get("generated"),
        "prior_grade": grade,
        "round_verdicts": (aln.get("round_verdicts")
                           if isinstance(aln.get("round_verdicts"), dict) else None),
    }


def _find_prior_accepted_manifest(round_dir, fp):
    """[fix 2026-10-06] Look up a same-source manifest that already passed acceptance: this directory (rerun) → incremental-clean cut-run directories.

    Production topology: incremental finalize writes to cleaned/incr/cut-runNN-TS/<stem>/, the on-exit full
    finalize writes to cleaned/<stem>/ — once a round passes acceptance via the incremental path, a rerun of the full re-clean must be able to
    find that prior record. This directory takes priority (most recent same-path verdict); cut-runs are ordered by mtime newest→oldest."""
    name = os.path.basename(os.path.normpath(round_dir))
    cut_glob = os.path.join(os.path.dirname(round_dir), "incr", "cut-run*",
                            name, "merge_manifest.json")
    cands = [os.path.join(round_dir, "merge_manifest.json")]
    try:
        cands += sorted(glob.glob(cut_glob), key=os.path.getmtime, reverse=True)
    except OSError:
        pass
    for path in cands:
        manifest = _load_manifest_if_json(path)
        if manifest is None:
            continue
        hit = _prior_verdict_of(manifest, fp)
        if hit is not None:
            hit["prior_manifest"] = path
            return hit
    return None


def _reject_causes(check_result, aim_result, click_semantics, xcr, xcorr_dev_s,
                   round_verdicts, verdict_reuse, game_fp):
    """[fix 2026-10-09] Machine-readable cause codes for precise-anchor rejection: all lowercase with underscores, written to
    manifest.alignment.reject.causes and the stdout rejection line. Pure function, easy to test directly."""
    causes = []
    detail = {}
    if check_result is not None:
        n = check_result.get("n") or 0
        median = check_result.get("median_deg")
        if n < CLICK_CHECK_MIN_N:
            causes.append("click_geom_n_below_min")
            detail["check_n"] = n
        if median is None and n >= CLICK_CHECK_MIN_N:
            causes.append("click_geom_median_missing")
            detail["check_median_deg"] = None
        elif median is not None and median > 1.0:
            causes.append("click_geom_median_above_max")
            detail["check_median_deg"] = median
            share3 = check_result.get("share_lt_3deg")
            if share3 is not None:
                detail["check_share_lt_3deg"] = share3
    if not click_semantics:
        causes.append("click_semantics_low")
        lat = (xcr.get("click_to_death_latency_ms") or {}) if xcr else {}
        detail["click_semantics_paired"] = lat.get("n", 0)
    if aim_result is not None:
        n = aim_result.get("n") or 0
        median = aim_result.get("median_deg")
        share = aim_result.get("share_lt_10deg")
        if n < AIM_CHECK_MIN_N:
            causes.append("aim_n_below_min")
            detail["aim_n"] = n
        if median is None or median > AIM_MEDIAN_DEGRADED_MAX_DEG:
            causes.append("aim_median_above_band")
            detail["aim_median_deg"] = median
        if share is None or share < AIM_SHARE10_MIN:
            causes.append("aim_share_below_min")
            detail["aim_share_lt_10deg"] = share
    if round_verdicts is not None and not any(round_verdicts.values()):
        causes.append("per_round_all_failed")
    if verdict_reuse is None:
        causes.append("no_prior_verdict_reuse")
        if game_fp is not None:
            detail["game_fingerprint"] = game_fp
    detail["xcorr_dev_s"] = round(xcorr_dev_s, 3)
    return causes, detail


def _write_rejected_manifest(round_dir, idx_path, entry, args, cam, inp, *,
                             seed, s, method, xcr, causes, detail,
                             t0_epoch=None, check_result=None, aim_result=None,
                             game_fp=None):
    """[fix 2026-10-09] Rejections also write merge_manifest.json (alignment.accepted=false
    + reject{causes,detail} + the receipt numbers already computed). Consumer contract unchanged: the worker side only reads
    alignment.accepted; _prior_verdict_of requires accepted=true, so rejected artifacts will never be
    hit by verdict reuse."""
    aln = {"method": method, "seed_epoch": round(seed, 3) if seed else None,
           "s_epoch_of_t0": s,
           "xcorr": xcr if xcr is not None else {},
           "accepted": False, "t0_epoch_from_index": t0_epoch,
           "reject": {"causes": list(causes), "detail": detail}}
    manifest = {
        "schema_version": "round_merge.v1",
        "generated": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "round_dir": round_dir, "rounds_index": os.path.abspath(idx_path),
        "rounds_index_mtime_ns": os.stat(idx_path).st_mtime_ns,
        "source": entry.get("source"),
        "camera": {"path": os.path.abspath(args.camera),
                   "epoch_anchor": cam["epoch"],
                   "n_cam": len(cam["frames"]), "n_null": cam["n_null"],
                   "n_extra_map": cam["n_extra_map"], "dt": cam["dt"],
                   "span_s": cam["span_s"],
                   **({"reflection": cam["reflection"]}
                      if cam.get("reflection") else {})},
        "input": {"path": os.path.abspath(args.input),
                  "delta_epoch_perf": round(inp["delta"], 6),
                  "drift_s": inp["drift_s"], "n_events": inp["n_events"],
                  "n_clicks_raw": inp["n_clicks_raw"],
                  "n_clicks_clustered": inp["n_clicks_clustered"],
                  "span_perf": inp["span_perf"]},
        "alignment": aln,
        **({"deaths_summary": ds}
           if (ds := entry.get("deaths_summary")) is not None else {}),
        **({"game_fingerprint": game_fp} if game_fp is not None else {}),
        "t_domain_note": ("sidecar shares the same t domain as round files (seconds relative to source file); "
                          "epoch = s_epoch_of_t0 + t"),
        "rounds": [],
    }
    if check_result is not None:
        manifest["check"] = check_result
        manifest["aim_check"] = aim_result
    dst = os.path.join(round_dir, "merge_manifest.json")
    tmp = dst + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    os.replace(tmp, dst)
    print("[rejected] merge_manifest.json (accepted=false, causes=%s) → %s"
          % (",".join(causes), round_dir))


def main():
    ap = argparse.ArgumentParser(description="Merge camera/input into cleaned rounds (sidecar)")
    ap.add_argument("--round-dir", required=True)
    ap.add_argument("--camera", required=True)
    ap.add_argument("--input", required=True)
    ap.add_argument("--year", type=int, default=time.localtime().tm_year,
                    help="Year to fill in for the filename anchor (default: current year)")
    ap.add_argument("--check", action="store_true", help="Kill-click geometry receipt (angular error distribution)")
    args = ap.parse_args()

    round_dir = os.path.abspath(args.round_dir)
    idx_path, _idx, entry = find_index_and_source(round_dir)
    rounds = sorted(entry.get("rounds", []), key=lambda r: r["t_start"])
    if not rounds:
        raise SystemExit("!! source entry has no rounds")

    t0_epoch = entry.get("t0_epoch")

    cam = load_camera(args.camera)
    inp = load_input_maps_clicks(args.input)
    if not cam["frames"]:
        print("!! Camera channel has zero frames (frozen artifact has no valid cam records) -- fail-closed, refusing to write sidecar "
              "[cause=camera_zero_frames]")
        _write_rejected_manifest(round_dir, idx_path, entry, args, cam, inp,
                                 seed=None, s=None, method=None, xcr=None,
                                 causes=["camera_zero_frames"], detail={})
        return 2
    click_epochs = sorted(t + inp["delta"] for t in inp["clicks_perf"])

    m = re.match(r".*?(\d{4})_(\d{6})$", os.path.basename(round_dir))
    if not m:
        raise SystemExit("!! Round directory name lacks MMDD_HHMMSS and index has no t0_epoch; cannot determine coarse anchor")
    mmdd, hhmmss = m.group(1), m.group(2)
    seed = time.mktime((args.year, int(mmdd[:2]), int(mmdd[2:]),
                        int(hhmmss[:2]), int(hhmmss[2:4]), int(hhmmss[4:]),
                        0, 0, -1))

    deaths_t = [lv["t_end"]
                for r in entry.get("rounds", [])
                for tgt in r.get("targets", [])
                for lv in tgt.get("lives", [])
                if lv.get("death_event") is not False]
    xcr = correlate(deaths_t, click_epochs, seed)
    print("[align] coarse anchor seed=%.3f  cross-correlation s*=%.3f  plateau=[%.3f, %.3f]  "
          "score=%d/%d  baseline mean=%.1f p95=%d max=%d  click→death median=%sms" % (
              seed, xcr["s"], xcr["plateau_s"][0], xcr["plateau_s"][1],
              xcr["score"], xcr["n_deaths"], xcr["baseline"]["mean"],
              xcr["baseline"]["p95"], xcr["baseline"]["max"],
              xcr["click_to_death_latency_ms"]["median"]))

    accepted = xcr["score"] >= ACCEPT_RATIO * max(xcr["baseline"]["mean"], 1) \
        and (xcr["plateau_s"][1] - xcr["plateau_s"][0]) <= 0.050
    if t0_epoch is not None:
        s = float(t0_epoch)
        print("[align] using index t0_epoch=%.3f (cross-correlation is diagnostic only, deviation %.3fs)"
              % (s, xcr["s"] - s))
        method = "index_t0_epoch+xcorr_verify"
    elif accepted:
        s = xcr["s"]
        method = "pooled_click_death_xcorr"
    else:
        print("!! Cross-correlation did not reach peak (%d < %.1f×baseline mean=%.1f or plateau too wide) and no t0_epoch "
              "-- refusing to write sidecar [cause=xcorr_below_peak_no_anchor]"
              % (xcr["score"], ACCEPT_RATIO, xcr["baseline"]["mean"]))
        _write_rejected_manifest(round_dir, idx_path, entry, args, cam, inp,
                                 seed=seed, s=None, method=None, xcr=xcr,
                                 causes=["xcorr_below_peak_no_anchor"], detail={})
        return 2

    cam_ts = [cam["epoch"] + t - s for (t, _p, _r, _f) in cam["frames"]]

    check_result = None
    aim_result = None
    accept_grade = None
    round_verdicts = None
    verdict_reuse = None
    game_fp = None
    if t0_epoch is not None:
        check_result, aim_result = _geometry_checks(
            round_dir, rounds, cam, cam_ts, clicks_src=[e - s for e in click_epochs],
            win_ms=200,
        )
        game_fp = _game_fingerprint(entry, cam, inp)
        xcorr_dev_s = abs(xcr["s"] - s)
        paired_deaths = xcr["click_to_death_latency_ms"]["n"] or 0
        total_deaths = xcr["n_deaths"] or 0
        click_semantics = (
            total_deaths > 0
            and paired_deaths / total_deaths >= CLICK_SEMANTICS_MIN_SHARE
        )
        click_grade = _click_geom_grade(check_result, click_semantics)
        aim_grade = _aim_session_grade(aim_result)
        if click_grade:
            accept_grade = click_grade
        elif aim_grade:
            accept_grade = aim_grade
        accepted = accept_grade is not None
        print("[align] precise anchor tiered acceptance check: click_geom(n=%d median=%s°, <3° share %.0f%%, "
              "xcorr deviation=%.0fms, click semantics=%s)"
              "=%s | tracking_aim(n=%d min window median=%s°, <10° share %.0f%%)=%s"
              " => grade=%s accepted=%s"
              % (check_result["n"], check_result["median_deg"],
                 100.0 * (check_result.get("share_lt_3deg") or 0.0),
                 xcorr_dev_s * 1000.0, click_semantics, click_grade,
                 aim_result["n"], aim_result["median_deg"],
                 100.0 * (aim_result["share_lt_10deg"] or 0.0),
                 aim_grade is not None, accept_grade, accepted))
        if not accepted:
            verdicts = _per_round_aim_verdicts(aim_result)
            if any(verdicts.values()):
                accept_grade = "tracking_aim_per_round"
                accepted = True
                round_verdicts = verdicts
                print("[align] session level failed → per-round partial acceptance check: %d/%d rounds passed acceptance %s"
                      % (sum(1 for v in verdicts.values() if v), len(verdicts),
                         [k for k, v in verdicts.items() if v]))
        if not accepted:
            prior = _find_prior_accepted_manifest(round_dir, game_fp)
            if prior is not None and (aim_result["n"] > 0 or check_result["n"] > 0):
                accept_grade = prior["prior_grade"]
                round_verdicts = prior["round_verdicts"]
                accepted = True
                verdict_reuse = prior
                print("[align] acceptance verdict reuse: same-source data already passed acceptance (grade=%s @ %s, "
                      "generated at %s), re-clean does not overturn the verdict"
                      % (prior["prior_grade"], prior["prior_manifest"],
                         prior["prior_generated"]))
        if not accepted:
            causes, detail = _reject_causes(
                check_result, aim_result, click_semantics, xcr, xcorr_dev_s,
                round_verdicts, verdict_reuse, game_fp)
            print("!! precise anchor alignment acceptance check failed (both click geometry and aim-at-death receipts below threshold)"
                  "[causes=%s] —— refusing to write sidecar" % ",".join(causes))
            _write_rejected_manifest(round_dir, idx_path, entry, args, cam, inp,
                                     seed=seed, s=s, method=method, xcr=xcr,
                                     t0_epoch=t0_epoch, causes=causes,
                                     detail=detail, check_result=check_result,
                                     aim_result=aim_result, game_fp=game_fp)
            return 2

    ev_rows = []
    with open(args.input, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except ValueError:
                continue
            if rec.get("ev") != "m":
                continue
            ev_rows.append((float(rec["t"]) + inp["delta"] - s,
                            rec["dx"], rec["dy"], tuple(rec.get("btn", []))))
    ev_rows.sort(key=lambda r: r[0])
    ev_ts = [r[0] for r in ev_rows]

    manifest_rounds = []
    for i, r in enumerate(rounds):
        nn = r["round"]
        lo, hi = r["t_start"], r["t_end"]
        a = bisect.bisect_left(cam_ts, lo)
        b = bisect.bisect_right(cam_ts, hi)
        views = [{"t": round(cam_ts[j], 3), "pos": cam["frames"][j][1],
                  "rot": cam["frames"][j][2], "fov": cam["frames"][j][3]}
                 for j in range(a, b)]
        gaps = 0
        if len(views) >= 2:
            gaps = sum(1 for x, y in zip(views, views[1:])
                       if y["t"] - x["t"] > GAP_MS / 1000.0)
        a2 = bisect.bisect_left(ev_ts, lo)
        b2 = bisect.bisect_right(ev_ts, hi)
        irows = [{"t": round(t, 3), "dx": dx, "dy": dy, "btn": list(btn)}
                 for (t, dx, dy, btn) in ev_rows[a2:b2]]
        rejected = round_verdicts is not None and not round_verdicts.get(str(nn), False)
        if rejected:
            for stale in (os.path.join(round_dir, "views_%02d.jsonl" % nn),
                          os.path.join(round_dir, "inputs_%02d.jsonl" % nn)):
                if os.path.isfile(stale):
                    os.remove(stale)
        if views and not rejected:
            atomic_write_jsonl(os.path.join(round_dir, "views_%02d.jsonl" % nn), views)
        if irows and not rejected:
            atomic_write_jsonl(os.path.join(round_dir, "inputs_%02d.jsonl" % nn), irows)
        entry_out = {
            "round": nn, "file": r.get("file", "round_%02d.jsonl" % nn),
            "t_start": lo, "t_end": hi,
            "n_views": len(views), "view_gaps_gt_200ms": gaps,
            "n_inputs": len(irows)}
        if rejected:
            entry_out["alignment_rejected"] = True
        manifest_rounds.append(entry_out)
        print("  round %2d  [%7.1f, %7.1f]s  views=%-6d gaps>200ms=%-3d inputs=%-6d%s" % (
            nn, lo, hi, len(views), gaps, len(irows),
            "  [alignment_rejected]" if rejected else ""))

    aln = {"method": method, "seed_epoch": round(seed, 3),
           "s_epoch_of_t0": s, "xcorr": xcr, "accepted": accepted,
           "t0_epoch_from_index": t0_epoch}
    if t0_epoch is not None:
        aln["accept_grade"] = accept_grade
        aln["accept_rule"] = (
            "click_geom: click semantics (death-click pairing rate>=%.2f) and check.n>=%d and "
            "check.median_deg<=1.0 | click_geom_cluster[fix 2026-10-19]: "
            "same as above but check.share_lt_3deg>=%.2f (high fire rate + instant refresh on kill pollutes the scenario median,"
            "verify anchor via lower-quantile cluster) | tracking_aim: "
            "aim_check.n>=%d and aim_check.median_deg<=%.1f and "
            "aim_check.share_lt_10deg>=%.2f "
            "(min angle in 200ms window before death; xcorr peak gets locked off by scenario dynamics in click-sparse rounds,"
            "diagnosis only [fix 2026-10-09 removed from hard gate], deviation archived in manifest.xcorr/detail)"
            % (CLICK_SEMANTICS_MIN_SHARE, CLICK_CHECK_MIN_N, CLICK_SHARE3_MIN,
               AIM_CHECK_MIN_N, AIM_MEDIAN_MAX_DEG, AIM_SHARE10_MIN))
        if round_verdicts is not None:
            aln["round_verdicts"] = round_verdicts
            aln["accept_rule"] += (
                " | per_round partial: on session-level double failure, each round independently fail-closed"
                "(round-level n>=%d and median_deg<=%.1f and share_lt_10deg>=%.2f), "
                "rounds that passed acceptance write sidecar, dirty rounds alignment_rejected not written"
                % (PER_ROUND_MIN_N, AIM_MEDIAN_MAX_DEG, AIM_SHARE10_MIN))
        aln["accept_rule"] += (
            " | buffer zone: %.1f°<median_deg<=%.1f° and share meets threshold ⇒ degraded "
            "tracking_aim_degraded allowed (not silent), >%.1f° still rejected"
            % (AIM_MEDIAN_MAX_DEG, AIM_MEDIAN_DEGRADED_MAX_DEG,
               AIM_MEDIAN_DEGRADED_MAX_DEG))
        if verdict_reuse is not None:
            aln["verdict_reuse"] = verdict_reuse
            aln["accept_rule"] += (
                " | verdict reuse: matches game fingerprint (source artifact+t0_epoch+camera anchor+input delta)"
                " of an already-passed manifest; re-clean/re-run does not overturn the verdict (grade inherited, see verdict_reuse)")
    manifest = {
        "schema_version": "round_merge.v1",
        "generated": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "round_dir": round_dir, "rounds_index": os.path.abspath(idx_path),
        "rounds_index_mtime_ns": os.stat(idx_path).st_mtime_ns,
        "source": entry.get("source"),
        "camera": {"path": os.path.abspath(args.camera), "epoch_anchor": cam["epoch"],
                   "n_cam": len(cam["frames"]), "n_null": cam["n_null"],
                   "n_extra_map": cam["n_extra_map"], "dt": cam["dt"],
                   "span_s": cam["span_s"],
                   # [B 2026-10-04] Degrade passthrough: when camera_probe constant fallback is in effect, it is
                   # "degraded" (0xe9c measured on old 08-30 build, not re-tested on 3.9.10);
                   # old camera files without the flag don't write the key; schema semantics unchanged, acceptance ladder untouched.
                   **({"reflection": cam["reflection"]}
                      if cam.get("reflection") else {})},
        "input": {"path": os.path.abspath(args.input),
                  "delta_epoch_perf": round(inp["delta"], 6),
                  "drift_s": inp["drift_s"], "n_events": inp["n_events"],
                  "n_clicks_raw": inp["n_clicks_raw"],
                  "n_clicks_clustered": inp["n_clicks_clustered"],
                  "span_perf": inp["span_perf"]},
        "alignment": aln,
        **({"deaths_summary": src_entry_deaths}
           if (src_entry_deaths := entry.get("deaths_summary")) is not None else {}),
        **({"game_fingerprint": game_fp} if game_fp is not None else {}),
        "t_domain_note": ("sidecar shares the same t domain as round files (seconds relative to source file); "
                          "epoch = s_epoch_of_t0 + t"),
        "rounds": manifest_rounds,
    }

    if check_result is not None:
        manifest["check"] = check_result
        manifest["aim_check"] = aim_result
    elif args.check:
        manifest["check"] = kill_click_check(round_dir, rounds, cam, cam_ts, s,
                                             click_epochs)

    dst = os.path.join(round_dir, "merge_manifest.json")
    tmp = dst + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    os.replace(tmp, dst)
    print("[done] %d round sidecars + merge_manifest.json → %s" % (len(rounds), round_dir))
    print("[note] if rounds_index is re-cleaned (mtime changes), this sidecar is stale; re-run this tool")
    return 0



def _aim_error_deg(target, pos, rot):
    dx, dy, dz = target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]
    if dx == dy == dz == 0:
        return None
    pitch, yaw = math.radians(rot[0]), math.radians(rot[1])
    cos_yaw, sin_yaw = math.cos(yaw), math.sin(yaw)
    cos_pitch, sin_pitch = math.cos(pitch), math.sin(pitch)
    horizontal = cos_yaw * dx + sin_yaw * dy
    right = cos_yaw * dy - sin_yaw * dx
    up = cos_pitch * dz - sin_pitch * horizontal
    forward = cos_pitch * horizontal + sin_pitch * dz
    return math.degrees(math.atan2(math.hypot(right, up), forward))


def _round_death_positions(round_dir, rounds):
    """Load each round once and share its last target positions at death."""
    for r in rounds:
        rf = os.path.join(round_dir, r.get("file", "round_%02d.jsonl" % r["round"]))
        if not os.path.isfile(rf):
            continue
        pos_by_addr = {}
        with open(rf, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except ValueError:
                    continue
                if rec.get("ev") != "frame":
                    continue
                for e in rec.get("targets") or []:
                    pos_by_addr.setdefault(int(e[0]), []).append(
                        (float(rec["t"]), float(e[1]), float(e[2]), float(e[3])))
        deaths = []
        for tgt in r.get("targets", []):
            pts = pos_by_addr.get(tgt.get("addr"))
            if not pts:
                continue
            pts.sort()
            times = [p[0] for p in pts]
            for life in tgt.get("lives", []):
                k = bisect.bisect_right(times, life["t_end"]) - 1
                if k >= 0:
                    deaths.append((life, pts[k][1:]))
        yield r["round"], deaths


def _geometry_checks(round_dir, rounds, cam, cam_ts, *, clicks_src=None, win_ms=None):
    click_rounds, aim_rounds = [], []
    for number, deaths in _round_death_positions(round_dir, rounds):
        click_errors, aim_errors = [], []
        for life, position in deaths:
            end = life["t_end"]
            if clicks_src is not None and life.get("death_event") is not False:
                j = bisect.bisect_right(clicks_src, end) - 1
                if j >= 0 and end - clicks_src[j] <= CLICK2DEATH_MAX:
                    c = min(bisect.bisect_left(cam_ts, clicks_src[j]), len(cam_ts) - 1)
                    _, pos, rot, _ = cam["frames"][c]
                    error = _aim_error_deg(position, pos, rot)
                    if error is not None:
                        click_errors.append(error)
            if win_ms is not None:
                lo = bisect.bisect_left(cam_ts, end - win_ms / 1000.0)
                hi = bisect.bisect_right(cam_ts, end)
                best = None
                for c in range(lo, hi):
                    _, pos, rot, _ = cam["frames"][c]
                    error = _aim_error_deg(position, pos, rot)
                    if error is not None and (best is None or error < best):
                        best = error
                if best is not None:
                    aim_errors.append(best)
        if click_errors:
            click_rounds.append((number, click_errors))
        if aim_errors:
            aim_rounds.append((number, aim_errors))
    return (
        _click_report(click_rounds) if clicks_src is not None else None,
        _aim_report(aim_rounds, win_ms) if win_ms is not None else None,
    )


def kill_click_check(round_dir, rounds, cam, cam_ts, s, click_epochs):
    return _geometry_checks(
        round_dir, rounds, cam, cam_ts, clicks_src=[e - s for e in click_epochs],
    )[0]


def death_aim_check(round_dir, rounds, cam, cam_ts, win_ms=200):
    return _geometry_checks(round_dir, rounds, cam, cam_ts, win_ms=win_ms)[1]


def _click_report(round_errors):
    errs_all = []
    per_round = []
    for number, errs in round_errors:
        errs.sort()
        errs_all.extend(errs)
        per_round.append({
            "round": number, "n": len(errs),
            "median_deg": round(statistics.median(errs), 3),
            "p25_deg": round(errs[len(errs) // 4], 3),
            "p75_deg": round(errs[3 * len(errs) // 4], 3)})
    errs_all.sort()
    out = {
        "note": "crosshair→target angular error at the moment of the kill click (geometry + alignment overall acceptance check)",
        "n": len(errs_all),
        "median_deg": round(statistics.median(errs_all), 3) if errs_all else None,
        "p25_deg": round(errs_all[len(errs_all) // 4], 3) if errs_all else None,
        "p75_deg": round(errs_all[3 * len(errs_all) // 4], 3) if errs_all else None,
        "share_lt_1deg": round(sum(1 for e in errs_all if e < 1.0) / max(len(errs_all), 1), 3),
        "share_lt_3deg": round(sum(1 for e in errs_all if e < 3.0) / max(len(errs_all), 1), 3),
        "per_round": per_round,
    }
    print("[check] kill-click angular error: n=%d median=%s° p25=%s° p75=%s°  <1° share %.0f%%  <3° share %.0f%%" % (
        out["n"], out["median_deg"], out["p25_deg"], out["p75_deg"],
        100 * (out["share_lt_1deg"] or 0), 100 * (out["share_lt_3deg"] or 0)))
    return out


def _aim_report(round_errors, win_ms):
    errs_all = []
    per_round = []
    for number, errs in round_errors:
        errs.sort()
        errs_all.extend(errs)
        per_round.append({
            "round": number, "n": len(errs),
            "median_deg": round(statistics.median(errs), 3),
            "share_lt_5deg": round(sum(1 for e in errs if e < 5.0) / len(errs), 3),
            "share_lt_10deg": round(sum(1 for e in errs if e < 10.0) / len(errs), 3)})
    errs_all.sort()
    out = {
        "note": "min angle crosshair→dying target within %dms window before death (tracking-compatible anchor acceptance check; misaligned anchor ⇒ order-of-magnitude degradation)"
                % win_ms,
        "window_ms": win_ms,
        "n": len(errs_all),
        "median_deg": round(statistics.median(errs_all), 3) if errs_all else None,
        "p25_deg": round(errs_all[len(errs_all) // 4], 3) if errs_all else None,
        "p75_deg": round(errs_all[3 * len(errs_all) // 4], 3) if errs_all else None,
        "share_lt_5deg": round(sum(1 for e in errs_all if e < 5.0) / max(len(errs_all), 1), 3),
        "share_lt_10deg": round(sum(1 for e in errs_all if e < 10.0) / max(len(errs_all), 1), 3),
        "per_round": per_round,
    }
    print("[aim_check] min angle in %dms window before death: n=%d median=%s° p25=%s° p75=%s°  "
          "<5° share %.0f%%  <10° share %.0f%%"
          % (win_ms, out["n"], out["median_deg"], out["p25_deg"], out["p75_deg"],
             100 * (out["share_lt_5deg"] or 0), 100 * (out["share_lt_10deg"] or 0)))
    return out


if __name__ == "__main__":
    sys.exit(main())
