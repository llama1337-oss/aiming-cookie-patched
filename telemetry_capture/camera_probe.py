# -*- coding: utf-8 -*-
"""camera_probe.py — Purely external RPM read of the KovaaK's player camera pose (position + rotation, 50Hz).

Approach (see event_layer_notes.md §1):
  1) Enumerate GUObjectArray and find the PlayerCameraManager instance by class name (names.py resolves UClass names);
  2) Runtime reflection self-calibration: walk the UClass FField property chain reading Offset_Internal --
     anchor = AActor.RootComponent == 0x130 (a constant for this build, verified by two rounds of target_poll2 trajectories);
     once the CameraCachePrivate offset is known, POV = PCM + CameraCachePrivate + 4 (+0 is TimeStamp);
  3) Location/Rotation/FOV inside FMinimalViewInfo are verified via UScriptStruct("MinimalViewInfo") reflection;
     on failure, fall back to the 4.26 standard layout Location=0x0 / Rotation=0xC(Pitch,Yaw,Roll) / FOV=0x18;
  4) --scan provides a backup approach: time-diff the PCM object memory to find regions that "change every frame" for manual confirmation.

Usage:
    python camera_probe.py --calibrate            # only print calibration results
    python camera_probe.py --run [--hz 50]        # sample → camera_probe_out_*.jsonl
    python camera_probe.py --run --wait           # wait for the game to enter a match (retry every 15s)
    python camera_probe.py --scan [--secs 10]     # diff-scan PCM memory (use when calibration fails)

Read-only memory: all reads go through RPM, no injection, no memory writes. Any read failure/out-of-bounds returns None and the frame is skipped.
"""
import argparse
import ctypes
from contextlib import contextmanager
import json
import os
import struct
import sys
import time
import traceback

import tp1 as t
import names as nm

OUT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "camera_probe_out")

# 4.26 standard layout (engine source convention), fallback values when reflection fails [inferred]
MVI_LOCATION = 0x0
MVI_ROTATION = 0xC   # FRotator: Pitch, Yaw, Roll (degrees)
MVI_FOV = 0x18
POV_TO_POV_FIELD = 0x4   # FCameraCacheEntry {float TimeStamp; FMinimalViewInfo POV;}
# Candidate positions of Offset_Internal in the FField chain (measured 0x4C on this build: ArrayDim@0x38/ElementSize@0x3C/
# PropertyFlags@0x40(u64); anchored by RootComponent=0x130, old candidates kept as fallback after game updates)
OFFSET_CANDIDATES = (0x4C, 0x40, 0x44, 0x3C, 0x2C)

MAX_FIELDS = 500


def is_ptr(p, v, n=0x30):
    return v and 0x10000 < v < 0x7FFFFFFFFFFF and t.readable_range(p, v, n)


def fname_of(p, blocks_rt, obj):
    """Object/field +0x18 (int32 FName idx) → name string."""
    if not obj:
        return None
    fi = p.i32(obj + 0x18)
    if fi is None or fi <= 0 or fi >= (1 << 22):
        return None
    return nm.read_class_name(p, blocks_rt, fi)


def find_meta(p, obc):
    best = None
    for cp, cnt in obc.items():
        if p.u64(cp + 0x10) == cp and (best is None or cnt > best[1]):
            best = (cp, cnt)
    return best[0] if best else None


def find_named_class(p, blocks_rt, obc, meta, name):
    out = []
    for cp in obc:
        if cp == meta or p.u64(cp + 0x10) != meta:
            continue
        fi = p.i32(cp + 0x18)
        if fi and nm.read_class_name(p, blocks_rt, fi) == name:
            out.append(cp)
    return out


# The two chains have different layouts in this build (verified on the running process 2026-08-31; old code name@+0x20/next@+0x18
# matched neither chain, so reflection always failed and fell back to constants):
#   Children(+0x48) = UFunction chain (UObject layout): Name@+0x18, Next@+0x28
#   ChildProperties(+0x50) = FField chain (FFieldVariant Owner takes 16B): Name@+0x28, Next@+0x20
CHAIN_LAYOUT = {0x50: (0x28, 0x20), 0x48: (0x18, 0x28)}


def walk_fields(p, blocks_rt, uobj, offset_pos=None):
    """Walk the ChildProperties(+0x50) and Children(+0x48) chains of a UClass/UStruct.
    Returns [(name, offset_or_None)]; when offset_pos=None only names are returned (used for anchoring)."""
    out = []
    for head_off in (0x50, 0x48):
        name_off, next_off = CHAIN_LAYOUT[head_off]
        cur = p.u64(uobj + head_off)
        n = 0
        while is_ptr(p, cur, 0x48) and n < MAX_FIELDS:
            n += 1
            fi = p.i32(cur + name_off)
            fname = nm.read_class_name(p, blocks_rt, fi) if fi else None
            off = None
            if offset_pos is not None:
                off = p.i32(cur + offset_pos)
            out.append((fname, off))
            nxt = p.u64(cur + next_off)
            if not is_ptr(p, nxt, 0x48) or nxt == cur:
                break
            cur = nxt
    return out


def anchor_offset_pos(p, blocks_rt, meta, pcm_cls):
    """Follow PCM's SuperStruct chain to the Actor class and use RootComponent==0x130 to anchor
    the position of FField.Offset_Internal. Returns offset_pos or None."""
    cls = pcm_cls
    actor_cls = None
    for _ in range(8):
        if not is_ptr(p, cls, 0x60):
            break
        cn = fname_of(p, blocks_rt, cls)
        if cn == "Actor":
            actor_cls = cls
            break
        sup = p.u64(cls + 0x40)
        if not is_ptr(p, sup, 0x60):
            break
        cls = sup
    if actor_cls is None:
        print("[calib] !! Actor base class not found, falling back to default Offset_Internal=0x40")
        return 0x40
    for pos in OFFSET_CANDIDATES:
        flds = walk_fields(p, blocks_rt, actor_cls, pos)
        for fnm, off in flds:
            if fnm == "RootComponent":
                if off == 0x130:
                    print("[calib] FField.Offset_Internal @ +0x%x (anchored by RootComponent=0x130)" % pos)
                    return pos
                break
    print("[calib] !! RootComponent anchoring failed, falling back to default 0x40")
    return 0x40


def reflect_struct_fields(p, blocks_rt, obc, meta, struct_name, offset_pos):
    """Find UScriptStruct(name) and reflect its field offsets → {name: off}."""
    for cp in find_named_class(p, blocks_rt, obc, meta, struct_name):
        flds = walk_fields(p, blocks_rt, cp, offset_pos)
        d = {fnm: off for fnm, off in flds if fnm and off is not None}
        if d:
            return d
    return {}


def calibrate(p):
    # [fix 2026-10-04] Table-driven first: read rva_blocks_expect from offsets.json directly (same sha256
    # verified scan artifact, RVA is machine-independent) → if validation fails → fall back to find_blocks scan →
    # raise only if that also fails. Insensitive to both scan failure causes: '1TB heap value-range gate vs 4MB chunked RPM jitter'.
    cands = nm.find_blocks_table_first(p)
    if not cands:
        raise RuntimeError("FNamePool Blocks not found")
    blocks_rt = p.base + cands[0][0]
    # [B 2026-10-04] Observable degradation: if any constant fallback is in effect (cache_off=0xe9c or MVI 4.26
    # standard layout) then reflection=degraded, passed down with cal → run's clock_map line and
    # output flag, passed through to the merge manifest camera section (distinguishes reflected vs constant values).
    reflection_degraded = False
    items, nume = t.parse_object_array(p)

    obc = {}
    for obj in items():
        if not obj:
            continue
        cls = p.u64(obj + 0x10)
        if cls:
            obc[cls] = obc.get(cls, 0) + 1
    meta = find_meta(p, obc)
    print("[calib] objects=%d classes=%d" % (nume, len(obc)))

    pcm_classes = find_named_class(p, blocks_rt, obc, meta, "PlayerCameraManager")
    if not pcm_classes:
        raise RuntimeError("PlayerCameraManager UClass not found (game not yet past the main menu?)")
    pcm_cls = pcm_classes[0]
    print("[calib] UClass(PlayerCameraManager)=0x%x" % pcm_cls)

    offset_pos = anchor_offset_pos(p, blocks_rt, meta, pcm_cls)

    # PCM reflected property table
    flds = walk_fields(p, blocks_rt, pcm_cls, offset_pos)
    pcm_props = {fnm: off for fnm, off in flds if fnm and off is not None}
    for k in ("CameraCachePrivate", "LastFrameCameraCachePrivate", "DefaultFOV",
              "CameraStyle", "ViewTarget", "PendingViewTarget"):
        print("[calib] PCM.%-28s = %s" % (k, hex(pcm_props[k]) if k in pcm_props else "(not reflected)"))

    cache_off = pcm_props.get("CameraCachePrivate")
    if cache_off is None:
        # Value verified by 2026-08-30 --scan diff (POV=cache+4, includes two historical copies 0x1aec/0x20ec);
        # note this value comes from the old 08-30 build, not re-tested on 3.9.10 (second safety net = merge geometry acceptance check)
        cache_off = 0xe9c
        reflection_degraded = True
        print("[calib] Reflection failed, using measured constant CameraCachePrivate=0xe9c"
              " (measured on old 08-30 build, not re-tested on 3.9.10)")

    mvi = reflect_struct_fields(p, blocks_rt, obc, meta, "MinimalViewInfo", offset_pos)
    loc_off = mvi.get("Location", MVI_LOCATION)
    rot_off = mvi.get("Rotation", MVI_ROTATION)
    fov_off = mvi.get("FOV", MVI_FOV)
    if not mvi:
        reflection_degraded = True
    print("[calib] MinimalViewInfo: Location=%s Rotation=%s FOV=%s  %s"
          % (hex(loc_off), hex(rot_off), hex(fov_off),
             "(reflection)" if mvi else "(4.26 standard fallback)"))

    # PCM instances (exclude Default__ CDO; include BP subclasses — counted if reachable via SuperStruct chain)
    pcm_set = set([pcm_cls])
    for cp in obc:
        if cp in pcm_set:
            continue
        s, hops = cp, 0
        while s and hops < 8:
            if s == pcm_cls:
                pcm_set.add(cp)
                break
            s = p.u64(s + 0x40)
            hops += 1
    insts = []
    for obj in items():
        if obj and p.u64(obj + 0x10) in pcm_set:
            nm_ = fname_of(p, blocks_rt, obj)
            if nm_ and nm_.startswith("Default__"):
                continue
            insts.append(obj)
    print("[calib] PCM instances=%d: %s" % (len(insts), [hex(x) for x in insts[:4]]))
    if not insts:
        raise RuntimeError("No PlayerCameraManager instance currently")

    # [fix 2026-08-31] Reflected CameraCachePrivate must pass the measured POV sentinel: in this build the reflected value 0x1ae0
    # disagrees with the runtime-measured 0xe9c (engine modifications make PCM reflected offsets stale; Actor-level RootComponent=0x130
    # reflection matches measurement, so only the PCM cache offset is gated; failing the sentinel falls back to the measured constant).
    # [fix 2026-10-04] Sentinel criterion upgraded from 'readability' to 'value range': reflected offset 0x1ae0 is misaligned but
    # readable and yields dead values (pos=0,0,0 / yaw out of range / fov=13.1); the old 'is None' check let it through, causing a whole round
    # of dead camera data (confirmed on real-machine round 1004, rejected by merge acceptance check → that round's telemetry file entirely lost).
    if insts and not _pov_sane(read_pov(p, insts[0] + cache_off + POV_TO_POV_FIELD,
                                        loc_off, rot_off, fov_off)):
        print("[calib] !! Reflected CameraCachePrivate=%s failed POV sentinel, falling back to measured constant 0xe9c"
              " (measured on old 08-30 build, not re-tested on 3.9.10)"
              % hex(cache_off))
        cache_off = 0xe9c
        reflection_degraded = True
    pov0 = insts[0] + cache_off + POV_TO_POV_FIELD
    sample = read_pov(p, pov0, loc_off, rot_off, fov_off)
    print("[calib] POV@0x%x sample: %s" % (pov0, sample))
    if not _pov_sane(sample):
        # Still untrustworthy after falling back to the measured constant (PCM not ready / layout changed again): refuse to record bad data,
        # let the outer lost-contact re-attach path recalibrate. Bad data = whole round's telemetry file lost.
        raise RuntimeError("POV sample untrustworthy (pos/rot/fov out of range), refusing to record with suspicious offsets")
    ok = True
    print("[calib] Value sanity: OK")
    if reflection_degraded:
        print("[calib] reflection=degraded (camera offsets include constant fallback; 0xe9c is the old 08-30 "
              "build measured value, not re-tested on 3.9.10; second safety net = merge geometry acceptance check)")

    return {"blocks_rt": blocks_rt, "pcm_cls": pcm_cls,
            "pcm_set": pcm_set,   # [fix 2026-08-30] class family passed down with cal, used by check_serial
            "cache_off": cache_off,
            "loc_off": loc_off, "rot_off": rot_off, "fov_off": fov_off,
            "insts": insts, "offset_pos": offset_pos, "item_addr": t.make_item_addr(p),
            "reflection_degraded": reflection_degraded}   # [B 2026-10-04] degradation flag


def _pov_sane(sample):
    """POV value-range sentinel: pos/rot all non-None, |yaw| ≤190°, fov within physical range.

    [fix 2026-10-04] Reflected offset 0x1ae0 is misaligned but readable and yields dead values (pos=0,0,0, yaw=-672,
    fov=13.1); the old sentinel only checked read_pov is None (readability) and let it through, causing a whole round of dead camera data.
    KovaaK FOV measured at 103, slider range about 60~140; 20~170 taken as a conservative range."""
    if not sample:
        return False
    if any(v is None for v in sample["pos"] + sample["rot"]):
        return False
    if abs(sample["rot"][1]) > 190.0:
        return False
    fov = sample.get("fov")
    return fov is not None and 20.0 <= fov <= 170.0


def read_pov(p, pov_addr, loc_off, rot_off, fov_off):
    """Read POV: pos[3] rot[3](Pitch,Yaw,Roll) fov. Returns None if any step fails."""
    n = max(loc_off, rot_off, fov_off) + 12
    blob = p.read(pov_addr, n)
    if not blob or len(blob) < n:
        return None
    def f3(off):
        return list(struct.unpack_from("<3f", blob, off))
    try:
        pos = f3(loc_off)
        rot = f3(rot_off)
        fov = struct.unpack_from("<f", blob, fov_off)[0]
    except struct.error:
        return None
    if any(abs(v) > 1e9 for v in pos + rot + [fov]) or fov != fov or not (1.0 < fov < 179.0):
        return None
    return {"pos": [round(v, 3) for v in pos],
            "rot": [round(v, 3) for v in rot],
            "fov": round(fov, 3)}


def check_serial(p, cal, known):
    """Coarse guard against slot reuse: the instance's ClassPrivate still belongs to the PCM class family.
    [fix 2026-08-30] The original implementation only compared against the native UClass(pcm_cls), but in this build the live instance is the native subclass
    MetaGameplayCameraManager (reachable in one hop via SuperStruct+0x40; live-process diagnosis
    runtime_dump_0830/diag_pipeline_0830_stdout.log measured: current check False, family check True,
    the only non-CDO instance 0x2804f352ae0 has ClassPrivate=MetaGameplayCameraManager) —
    discovery succeeded but per-frame check was always False → entire file null (the pitfall in FORMAT.md §2.4-1).
    Now compares against cal["pcm_set"] (the class family reachable via the same SuperStruct chain as discovery)."""
    pset = cal.get("pcm_set") or {cal["pcm_cls"]}
    return all(p.u64(o + 0x10) in pset for o in cal["insts"][:2])


@contextmanager
def _sampling_timer():
    timer = None
    if sys.platform == "win32":
        try:
            winmm = ctypes.WinDLL("winmm")
            if winmm.timeBeginPeriod(1) == 0:
                timer = winmm
            else:
                print("[run] timeBeginPeriod(1) failed; using default timer resolution")
        except OSError as error:
            print("[run] winmm unavailable: %s" % error)
    try:
        yield
    finally:
        if timer is not None:
            timer.timeEndPeriod(1)


@_sampling_timer()
def run(p, cal, hz, secs=0.0, out_dir=None):
    """[fix 2026-08-30] Added secs parameter: when >0, sampling stops automatically after secs seconds (for --run --secs N
    fixed-length verification); 0 = original behavior, run until Ctrl+C."""
    loc_off, rot_off, fov_off = cal["loc_off"], cal["rot_off"], cal["fov_off"]
    pov = [o + cal["cache_off"] + POV_TO_POV_FIELD for o in cal["insts"]]
    out_path = OUT_PATH + "_" + time.strftime("%m%d_%H%M%S") + ".jsonl"
    if out_dir:
        out_path = os.path.join(out_dir, os.path.basename(out_path))
    print("[run] %dHz → %s (%s) (Ctrl+C to stop)"
          % (hz, out_path, ("time limit %.0fs" % secs) if secs > 0 else "no time limit"))
    f = open(out_path, "a", encoding="utf-8")
    clock_map = {"ev": "clock_map", "t": time.time(),
                 "povs": [hex(x) for x in pov],
                 "offsets": {"cache": cal["cache_off"], "loc": loc_off,
                             "rot": rot_off, "fov": fov_off}}
    if cal.get("reflection_degraded"):
        # [B 2026-10-04] Degrade observability: when the constant fallback is in effect, mark reflection=degraded
        # (0xe9c is the value measured on the old 08-30 build, not re-measured on 3.9.10); the merge manifest
        # camera section passes this field through. The normal reflection path does not write it (existing schema semantics unchanged).
        clock_map["reflection"] = "degraded"
        print("[run] reflection=degraded (camera offsets include constant fallback, not fully reflection-verified)")
    f.write(json.dumps(clock_map) + "\n")
    dt = 1.0 / hz
    t0 = time.time()
    n = 0
    fail_streak = 0
    try:
        while True:
            if secs > 0 and time.time() - t0 >= secs:
                print("[run] reached --secs=%.0fs, stopping" % secs)
                break
            now = time.time() - t0
            rec = None
            if check_serial(p, cal, None):
                for i, pa in enumerate(pov):
                    d = read_pov(p, pa, loc_off, rot_off, fov_off)
                    if d:
                        rec = {"ev": "cam", "t": round(now, 4), "i": i,
                               "pos": d["pos"], "rot": d["rot"], "fov": d["fov"]}
                        break   # with multiple instances take the first valid one (single-player has only 1)
            f.write(json.dumps(rec) + "\n")
            n += 1
            # [v2.1] Sustained lost-contact circuit breaker: all null for >15s straight (game exited/PCM instance invalid) →
            # abort this segment and hand over to main's re-attach loop. Previously it wrote null forever (FORMAT §2.4-5).
            fail_streak = fail_streak + 1 if rec is None else 0
            if fail_streak > hz * 15:
                print("[run] PCM lost contact for %.0fs, aborting to wait for re-attach" % (fail_streak / hz))
                break
            if n % (hz * 2) == 0:
                f.flush()
                print("    t=%6.1fs %s" % (now, ("" if rec is None else
                      "pos=%s rot=%s fov=%s" % (rec["pos"], rec["rot"], rec["fov"]))))
            time.sleep(dt)
    except KeyboardInterrupt:
        pass
    finally:
        f.flush(); f.close()
        print("[run] finished, %d frames → %s" % (n, out_path))


def scan(p, cal_cache_off_missing=True, secs=10.0):
    """Fallback route: diff PCM object memory to find float ranges that change over time (manually confirm POV)."""
    # [fix 2026-10-04] Table-driven first + empty cands guard (previously took cands[0] bare; scan failure meant IndexError)
    cands = nm.find_blocks_table_first(p)
    if not cands:
        raise RuntimeError("FNamePool Blocks not found")
    blocks_rt = p.base + cands[0][0]
    items, nume = t.parse_object_array(p)
    obc = {}
    for obj in items():
        if obj:
            cls = p.u64(obj + 0x10)
            if cls:
                obc[cls] = obc.get(cls, 0) + 1
    meta = find_meta(p, obc)
    pcm_classes = find_named_class(p, blocks_rt, obc, meta, "PlayerCameraManager")
    if not pcm_classes:
        raise RuntimeError("PlayerCameraManager UClass not found")
    native_pcm = pcm_classes[0]
    # Subclass extension: classes whose SuperStruct(+0x40) chain reaches the native PCM (e.g. BP_PlayerCameraManager_C)
    pcm_set = set([native_pcm])
    for cp in obc:
        if cp in pcm_set:
            continue
        s, hops = cp, 0
        while s and hops < 8:
            if s == native_pcm:
                pcm_set.add(cp)
                break
            s = p.u64(s + 0x40)
            hops += 1
    insts = []
    for obj in items():
        if obj and p.u64(obj + 0x10) in pcm_set:
            nm_ = fname_of(p, blocks_rt, obj)
            if nm_ and not nm_.startswith("Default__"):
                insts.append(obj)
    if not insts:
        raise RuntimeError("No PCM instance")
    inst = insts[0]
    N = 0x8000
    print("[scan] PCM=0x%x reading 0x%x bytes, every 0.5s, for %.0fs (rotate the view/move in game)"
          % (inst, N, secs))
    snaps = []
    t0 = time.time()
    while time.time() - t0 < secs:
        blob = p.read(inst, N)
        if blob:
            snaps.append(blob)
        time.sleep(0.5)
    if len(snaps) < 3:
        print("[scan] Not enough samples"); return
    ref = snaps[0]
    changing = []
    for off in range(0, N - 4, 4):
        vals = [struct.unpack_from("<f", s, off)[0] for s in snaps]
        if any(v != v or abs(v) > 1e12 for v in vals):
            continue
        if len(set(vals)) > 1:
            changing.append((off, vals))
    print("[scan] %d changing float ranges; likely POV (rotation adjacent + plausible fov):" % len(changing))
    byoff = dict(changing)
    for off, vals in changing:
        # Guess POV start: combined signature pos=off-4? rot=pos+0xC fov=+0x18
        cand_pov = None
        for pov in range(max(0, off - 0x18), off + 4, 4):
            try:
                rot = [struct.unpack_from("<f", snaps[0], pov + 0xC + k * 4)[0] for k in range(3)]
                fov = struct.unpack_from("<f", snaps[0], pov + 0x18)[0]
                rv = [[struct.unpack_from("<f", s, pov + 0xC + k * 4)[0] for k in range(3)] for s in snaps]
                fv = [struct.unpack_from("<f", s, pov + 0x18)[0] for s in snaps]
                rot_ch = any(any(a != b for a, b in zip(r1, r2)) for r1, r2 in zip(rv, rv[1:]))
                fov_ok = all(1.0 < v < 179.0 for v in fv) and len(set(fv)) >= 1
                if rot_ch and fov_ok:
                    cand_pov = pov
                    break
            except struct.error:
                continue
        if cand_pov is not None and abs(off - cand_pov) < 0x1C:
            cache = cand_pov - POV_TO_POV_FIELD
            print("  → likely POV=0x%x (CameraCachePrivate=0x%x)  first-frame pos/rot: %s"
                  % (cand_pov, cache, byoff.get(cand_pov + 0xC, byoff.get(off))))
    print("[scan] Hint: the real CameraCachePrivate offset = POV - 4; compare it against the reflection value from --calibrate.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--calibrate", action="store_true")
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--scan", action="store_true")
    ap.add_argument("--hz", type=int, default=50)
    ap.add_argument("--secs", type=float, default=0.0,
                    help="[fix 2026-08-30] --run time limit in seconds (0=no limit); --scan falls back to 10s if not given explicitly")
    ap.add_argument("--wait", action="store_true", help="Wait in a loop (retry every 15s)")
    ap.add_argument("--out-dir", default=None,
                    help="[productization 2026-09-06] output directory (default is still the script directory)")
    args = ap.parse_args()

    # [fix 2026-09-30] Harden the initial path: find_pid / Proc construction were unguarded - there is a race between getting the pid and
    # OpenProcess/module enumeration/apply_offsets (game exiting/permission window),
    # and any raise made the subprocess die silently with rc=1. Proc attach retries 3 times x 2s; if all fail,
    # --wait falls back to the wait-for-game loop to self-heal; without --wait, print a clear reason and exit.
    pid = None
    try:
        pid = t.find_pid()
    except Exception as e:
        print("[pid] process enumeration failed: %s" % e)
    p = None
    if pid is not None:
        for attempt in range(3):
            try:
                p = t.Proc(pid)
                break
            except Exception as e:
                print("[proc] attach failed (%d/3): %s" % (attempt + 1, e))
                if attempt < 2:
                    time.sleep(2)
    if p is None:
        if not args.wait:
            if pid is None:
                print("!! Game instance not running (start FPSAimTrainer-Win64-Shipping.exe first)")
                sys.exit(2)
            print("!! Attach failed 3 times in a row (pid=%d, see reasons above), exiting" % pid)
            sys.exit(1)
        # [v2.1] With --wait, also wait for the game initially (previously only retried calibration, did not wait for the process)
        print("[wait] Game not running or initial attach failed, checking every 10s (Ctrl+C to exit)...")
        while p is None:
            time.sleep(10)
            try:
                pid = t.find_pid()
            except Exception:
                pid = None
            if pid is None:
                continue
            try:
                p = t.Proc(pid)
            except Exception as e:
                print("[wait] attach failed: %s" % e)
    print("[proc] pid=%d base=0x%x" % (pid, p.base))

    scan_secs = args.secs if args.secs > 0 else 10.0
    if args.scan:
        scan(p, True, scan_secs)
        return

    cal = None
    attempts = 40 if args.wait else 1
    for i in range(attempts):
        try:
            cal = calibrate(p)
        except (RuntimeError, OSError) as e:
            print("[calib] failed: %s" % e)
            cal = None
        if cal:
            break
        if args.wait and i < attempts - 1:
            print("[wait] retrying in 15s...")
            time.sleep(15)
    if not cal:
        sys.exit(3)
    if args.scan:
        scan(p, True, scan_secs)
    elif args.run:
        # [v2.1] Re-attach loop (aligned with target_poll2 main; previously exited when sampling was interrupted, FORMAT §2.4-5).
        # Each re-attach = new file with new clock_map; --secs>0 fixed-length verification mode does not loop.
        while True:
            # [fix 2026-09-30] Guard against uncaught exceptions in run(): print a traceback summary, then fall into
            # the wait-for-game → re-attach loop (run's finally already finalized the output file). Only catch
            # Exception; KeyboardInterrupt and other BaseException propagate as usual.
            seg_t0 = time.time()
            try:
                run(p, cal, args.hz, args.secs, args.out_dir)
            except Exception:
                traceback.print_exc()
            if args.secs > 0:
                break
            # [fix 2026-09-30] Hot-spin guard: this segment's sampling lived <5s (crash on attach/instant drop) →
            # force sleep ≥10s before the next retry, to prevent 'attach→sample→instant crash→tight loop frantically calibrating'
            # producing a junk jsonl + a full calibration every lap.
            seg_alive = time.time() - seg_t0
            if seg_alive < 5.0:
                print("[wait] This segment only lived %.1fs, re-attaching in 10s (hot-spin guard)" % seg_alive)
                time.sleep(10)
            cal = None
            while cal is None:
                pid = None
                while pid is None:
                    print("[wait] Waiting for game process (checking every 10s, Ctrl+C to exit)...")
                    time.sleep(10)
                    try:
                        pid = t.find_pid()
                    except Exception:
                        pid = None
                try:
                    p = t.Proc(pid)
                    print("[proc] re-attached pid=%d base=0x%x" % (pid, p.base))
                    cal = calibrate(p)
                except Exception as e:
                    print("[wait] re-attach failed: %s" % e)
    else:
        print("[done] Calibration complete (--run to sample / --scan for diff re-check)")


if __name__ == "__main__":
    main()
