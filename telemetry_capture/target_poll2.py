# -*- coding: utf-8 -*-
"""target_poll2.py — v3: lock onto targets via the Owner of TargetHudComponent (independent of target class name).

Principle: every training target actor carries a TargetHudComponent (measured on this build: 5 targets → +5 instances).
UObject::OwnerPrivate(+0x20) is the target actor. Per frame read actor → RootComponent → ComponentToWorld.
Usage:
    python target_poll2.py --run [--hz 200] [--wait]

[fix 2026-08-30b] Full rescan moved from inline execution in the sampling loop to a background thread: the old implementation blocked sampling
~3.1s per rescan (full scan of 85k objects); evening 0830 session had 96 rescans/325s (17% duty) → death timestamps shifted earlier in blocks +
respawn jump velocity diluted → cleaner segment split broke down (A2 81.83% FAIL). Rescan semantics preserved item by item (full slot resolution +
cls_seen dynamic family-set rebuild + Package/Default__ CDO exclusion + slot zeroing removal); sampling frame interval no longer
affected by rescans. Cross-thread rationale: kernel32 handles are process-level (no thread affinity), ctypes CDLL calls release the GIL,
tp1.Proc.read has no shared mutable state (new buffer each call).

[spd 2026-10-04] Sampling speedup, measured ≈31Hz → 200Hz+ (zero changes to schema/memory chain/discovery-removal semantics):
1. Root cause of the 31ms inter-frame dt is the 15.625ms timer quantization of Windows time.sleep (nominal 50Hz
   sleep(20ms) actually lands on 2 ticks=31.25ms, matching FORMAT §1.3-1 measured dt median 31.0/p95
   32.0ms), not RPM itself (30 small reads for 5 targets take only ~0.3ms). Switched to winmm
   timeBeginPeriod(1) (process-level, restored in run() finally) + perf_counter absolute pacing + hybrid
   wait (coarse sleep until ~1.5ms remain, then spin to finish). Frame timestamps still use time.time()-t0 (epoch diff, semantics unchanged).
2. 0.5s diff discovery moved from inline in the sampling loop (n%25) to a background thread: 200Hz frame budget is 5ms, full-array chunk
   diff occasionally takes 2~5ms and would periodically blow the budget. State snap/items moved along, private to the diff thread; adding targets still funnels through
   st_lock (same protocol as the rescan thread, and diff only adds, never removes — removal is still handled by per-frame serial check + background
   rescan, smaller concurrency surface). Benign side effect: first frame at startup no longer blocked by seed scan (the 1.05s
   first-frame stall in §1.3-1 is gone); empty frames during seed scan are covered by calibrate targets.
3. Translation x,y,z merged from 3 f32(4B) RPMs into one 12B batch read (FTransform translation is 12B contiguous,
   same address same bytes, struct "<3f" ≡ per-element "<f"; read failure/short read skips the whole point ≡ old skip on any component None;
   NaN path unchanged). RPMs per frame per target 6→3.
4. Diff/liveness probe/flush/scale side paths changed from "frame-count modulo" to "time gating" — old modulo periods were bound to
   50Hz (n%25=0.5s etc.), and would be stretched 4x at 200Hz; with wall-clock gating the 0.5s/2s/1s semantics are preserved.
5. main() default hz 50→200 (overridable via --hz).
Offline self-test: test_poll_perf.py (no game, mock memory layer runs the real sampling loop).
"""
import ctypes
import json
import math
import os
import struct
import sys
import threading
import time
import traceback

import tp1 as t
import names as nm
from offset_resolver import ObjectArrayLayoutError
import camera_probe as cp   # [flags 2026-10-05] reuse is_ptr/fname_of/CHAIN_LAYOUT/anchor_offset_pos

OUT_PATH = t.OUT_PATH

# [flags 2026-10-05] hp value validity domain (same as exp8): non-finite (NaN/Inf) or out of domain is invalid,
# that frame has no flag (does not trigger a death event). Measured alive hp 1.0/54.0; 1e6 upper bound has ample margin.
HP_MAX = 1e6

# [fix 2026-08-30] Full rescan period (seconds): fallback for chunk diff's mechanism blind spots (see discovery comments)
# [fix 2026-08-30b] Period semantics unchanged; execution moved to a background thread, no longer blocks the sampling loop
RESCAN_SECS = 20.0

# [fix 2026-10-09] Blind-window defenses (case 54109: serial read failure caused wrong removal + diff blind to pooled reuse
# → 20.8s blind window lost 3 deaths):
SERIAL_NONE_STREAK = 3         # serial read-failure tolerance in frames (15ms at 200Hz): proposing on None the same as a real
                               # change would wrongly remove targets with transient RPM read failures from the discovery layer;
                               # only consecutive over-limit failures may enter a removal proposal (proposals still go through existing review)
SERIAL_NONE_HARD_DROP_S = 15.0  # forced-removal threshold for consecutive serial read failures (aligned with dead_streak 15s
                               # circuit-breaker semantics): prevents zombie slots, whose proposals keep getting rejected by review,
                               # from busy-spinning forever with 3 invalid RPMs per frame
BLIND_STALE_S = 2.0            # blind-window watchdog blindness threshold: flag target hp/dc both None continuously
                               # for this duration (serial still registered) → trigger out-of-band rescan. Discriminative: a truly dead
                               # corpse has readable hp=0, a dying one stops updating with frozen coords but readable flags; neither triggers
BLIND_RESCAN_COOLDOWN_S = 2.0  # rate limit for watchdog-triggered rescans (recovery upper bound ≈ 2.0s detection + ~2.1s scan)

# [spd 2026-10-04] Windows default timer resolution 15.625ms: time.sleep(5ms) sleeps ~15.6ms,
# sleep(20ms) lands on 2 ticks=31.25ms — this is the root cause of the old "nominal 50Hz, measured 31Hz". During sampling
# raise this process's timer resolution to 1ms (winmm, process-level; restored in run() finally), combined with absolute pacing +
# hybrid wait, frame-interval jitter ≪1ms. On call failure (non-Windows etc.) silently degrade: hybrid wait still works,
# only the sleep segment precision falls back to the system default.
_winmm = None


def _timer_res_begin():
    global _winmm
    try:
        _winmm = ctypes.WinDLL("winmm")
        _winmm.timeBeginPeriod(1)
    except Exception:
        _winmm = None


def _timer_res_end():
    if _winmm is not None:
        try:
            _winmm.timeEndPeriod(1)
        except Exception:
            pass


def _wait_scroll(deadline):
    """Hybrid wait until a perf_counter absolute deadline: with >1.5ms remaining, time.sleep first (yield CPU),
    spin to finish the final ≤1.5ms; error around deadline ≪1ms. The spin is a Python bytecode loop,
    so Ctrl+C interrupts normally; per-frame spin capped at ~1.5ms (30% of the 200Hz 5ms budget,
    acceptable for a dedicated capture process)."""
    while True:
        rem = deadline - time.perf_counter()
        if rem <= 0:
            return
        if rem > 0.0015:
            time.sleep(rem - 0.001)


def nm_subclasses(p, root, cls_set, max_hops=8):
    """[fix 2026-08-30] root class + all subclasses reachable via the SuperStruct(+0x40) chain.
    Exact class-equality matching misses BP/native subclasses — same pitfall as camera_probe's all-null camera
    (when the live instance is a native subclass like MetaGameplayCameraManager, per-frame validation is always False)."""
    out = {root}
    for cls in cls_set:
        if not cls or cls in out:
            continue
        s, hops = cls, 0
        while s and hops < max_hops:
            if s == root:
                out.add(cls)
                break
            s = p.u64(s + 0x40)
            hops += 1
    return out


def find_named_class(p, blocks_rt, obc, meta, name):
    for cp_ in obc:
        if cp_ == meta:
            continue
        c2 = p.u64(cp_ + 0x10)
        if not c2 or p.u64(c2 + 0x10) != meta:
            continue
        fi = p.i32(cp_ + 0x18)
        if fi and nm.read_class_name(p, blocks_rt, fi) == name:
            return cp_
    return None


# ---------------- [flags 2026-10-05] Target death flags (Health/DeathCount) ----------------
# Design and live evidence: see .zcode/anchor-research-1005/REPORT.md FLAGS-FEASIBILITY:
#   The FPSCharacter_C→MetaCharacter class chain carries Health(float, >0 alive) and DeathCount(int, monotonic
#   death counter). Offsets are located by property name via UE4 runtime reflection (same
#   ChildProperties FField chain as camera_probe.walk_fields), pointers cached per UClass -- no hardcoded offsets, not in offsets.json;
#   after a game update, as long as property names are unchanged, they auto-relocate. Class chain without MetaCharacter (timed target/one-shot-kill family)
#   → no flags; that target falls back to coordinate inference, no fail-fast.

FLAG_FIELDS = ("Health", "DeathCount")

# [flags 2026-10-05c] Sane dc upper bound: when field types are misaligned after an identity rebind (float bits read as i32),
# the reading is ≥ 0x3F800000 (=1065353216, i.e. the bits of 1.0f) -- a 1e6 upper bound fully covers this kind of garbage
# (real death counts within a session are far below this). Out-of-range frames are treated as untrusted and frozen (update_flag_state keeps
# freeze semantics for None input). The cleaner-side DC_MAX has the same value (independent modules; do not change one side only).
DC_MAX = 1000000


def sanitize_flags(hp_raw, dc_raw):
    """[flags 2026-10-05] Misread guard ①: hp finiteness/non-negative domain gate + dc non-negative/upper-bound gate.
    NaN/Inf/negative/out-of-domain (hp>HP_MAX, dc>DC_MAX, signatures of free-memory/type-misaligned re-reads) →
    None (no flags for this frame, no death event triggered). Same for negative dc (death count can never be negative)."""
    hp = hp_raw if (hp_raw is not None and math.isfinite(hp_raw)
                    and 0.0 <= hp_raw <= HP_MAX) else None
    dc = dc_raw if (dc_raw is not None and 0 <= dc_raw <= DC_MAX) else None
    return hp, dc


def resolve_flags(p, blocks_rt, offset_pos, owner, cache):
    """Reflect Health/DeathCount offsets by property name along the owner class chain (cached per UClass).
    Returns (hp_off, dc_off, class_name), with None for components not found. offset_pos is
    the position of FField.Offset_Internal within FField (camera_probe.anchor_offset_pos
    anchors it with RootComponent==0x130); None → unavailable outright. Implementation matches the research script
    exp8_flag_watch.resolve_flags (already working on a real machine)."""
    ocls = p.u64(owner + 0x10) if owner else None
    if not ocls or offset_pos is None:
        return (None, None, None)
    if ocls in cache:
        return cache[ocls]
    cn0 = cp.fname_of(p, blocks_rt, ocls)
    offs = {}
    lvl = ocls
    for _ in range(8):          # class chain at most 8 levels deep (measured FPSCharacter_C→Actor: 6 levels)
        if not cp.is_ptr(p, lvl, 0x60):
            break
        name_off, next_off = cp.CHAIN_LAYOUT[0x50]   # ChildProperties FField chain
        cur = p.u64(lvl + 0x50)
        n = 0
        while cp.is_ptr(p, cur, 0x50) and n < 600:
            n += 1
            fi = p.i32(cur + name_off)
            fname = nm.read_class_name(p, blocks_rt, fi) if fi else None
            off = p.i32(cur + offset_pos)
            esize = p.i32(cur + 0x3C)    # ElementSize: float/int32 are both 4
            if fname and off is not None and fname in FLAG_FIELDS \
                    and fname not in offs and (esize or 4) == 4:
                offs[fname] = off
            nxt = p.u64(cur + next_off)
            if not cp.is_ptr(p, nxt, 0x50) or nxt == cur:
                break
            cur = nxt
        if len(offs) == len(FLAG_FIELDS):
            break
        sup = p.u64(lvl + 0x40)          # SuperStruct
        if not cp.is_ptr(p, sup, 0x60) or sup == lvl:
            break
        lvl = sup
    got = (offs.get("Health"), offs.get("DeathCount"), cn0)
    cache[ocls] = got
    return got


def update_flag_state(fstate, idx, hp, dc):
    """Per-target death flag state machine (pure logic, tested directly by test_death_flags).

    Input: this frame's hp/dc that already passed the validity gate (finite/non-negative); None = no flag/read failure/invalid.
    Returns (hp_out, dc_out, death):
      hp_out/dc_out —— frames with doubtful identity (see below) discard this frame's flags and return (None, None);
      death         —— True means this frame produces one death event: primary criterion = dc exactly +1
                       (a single slot physically cannot die twice within one 5ms frame; larger jumps
                       are pooled-slot identity turnover/transient misreads -- reseed the baseline, not a death,
                       preventing the phantom mid-round edge at dc=158 in the 1005 smoke round); secondary criterion = hp == 0 for
                       2 consecutive frames (fallback for flag families without dc, guards against misreads by confirmation).
    dc going backwards (dc<pdc): if hp is valid, treat as a counter reset (map change/restart) -- reseed the baseline;
    if hp is untrusted (None), judge it a free-memory re-read -- discard this frame's flags without updating state (original reading; to avoid
    permanent breakage, only frames with trusted hp pass).
    State fstate[idx] = [prev_dc, zero_streak, fired]; first observation only seeds, never triggers
    (prevents treating pre-attach stale values as an edge on a new attach)."""
    st = fstate.get(idx)
    if hp is None and dc is None:
        return None, None, False
    if st is None:
        fstate[idx] = [dc, 1 if hp == 0.0 else 0, False]
        return hp, dc, False
    pdc, zst, fired = st
    if dc is not None and pdc is not None and dc < pdc:
        if hp is not None:
            fstate[idx] = [dc, 1 if hp == 0.0 else 0, False]
            return hp, dc, False    # counter reset with trusted hp: reseed, not a death
        return None, None, False    # free-memory re-read: this frame's flags untrusted, state not updated
    if dc is not None and pdc is not None and dc - pdc > 1:
        fstate[idx] = [dc, 1 if hp == 0.0 else 0, False]
        return hp, dc, False        # jump >1: identity turnover/transient misread, reseed, not a death
    death = False
    if dc is not None and pdc is not None and dc > pdc:
        death = True                # primary criterion: DeathCount exactly +1
        fired = True
        zst = 0
    if hp == 0.0:
        zst += 1
        if zst >= 2 and not fired:
            death = True                # secondary criterion: hp is 0 for 2 consecutive frames
            fired = True
    elif hp is not None:
        zst = 0                         # hp back to positive: re-arm secondary criterion
        fired = False
    fstate[idx] = [dc, zst, fired]
    return hp, dc, death


def calibrate(p, items, nume):
    # [fix 2026-10-04] Table-driven first + empty-cands guard: previously called find_blocks bare and then directly
    # cands[0][0], raising IndexError when it returned [] -- but the main retry loop only catches
    # (RuntimeError, OSError), so IndexError propagated and killed the process; the first calibration failure crashed
    # immediately with zero retries (cause of death of the target channel in case 1004). Now raise RuntimeError to use the existing retry chain.
    cands = nm.find_blocks_table_first(p)
    if not cands:
        raise RuntimeError("FNamePool Blocks not found (both direct table read and scan failed)")
    blocks_rt = p.base + cands[0][0]
    obc = {}
    for obj in items():
        if not obj:
            continue
        cls = p.u64(obj + 0x10)
        if cls:
            obc[cls] = obc.get(cls, 0) + 1
    meta = None
    best = -1
    for cls, cnt in obc.items():
        if p.u64(cls + 0x10) == cls and cnt > best:
            meta, best = cls, cnt

    hud = find_named_class(p, blocks_rt, obc, meta, "TargetHudComponent")
    if hud is None:
        raise RuntimeError("TargetHudComponent class not found")
    print("[calib] TargetHudComponent = 0x%x" % hud)
    tmt = find_named_class(p, blocks_rt, obc, meta, "TheMetaTrainerTarget")
    print("[calib] TheMetaTrainerTarget = %s" % ("0x%x" % tmt if tmt else None))
    tmt_cdo_off = None
    tmt_cdo = None
    if tmt:
        for off in range(0x80, 0x480, 8):
            v = p.u64(tmt + off)
            if v and p.u64(v + 0x10) == tmt:
                tmt_cdo_off, tmt_cdo = off, v
                break
        print("[calib] its CDO @ UClass+0x%x = %s" % (tmt_cdo_off or 0, hex(tmt_cdo) if tmt_cdo else None))

    # [fix 2026-08-30] Class-family matching + challenge candidate families. Evidence (target_poll_out_0830_043716):
    # round 1: diff found 6 targets normally at t=109.3 and removed them normally at t=220.9; round 2 at t≥304s (challenge restarted via Enter)
    # had 0 additions throughout. The diff is independent of player facing (full-array byte diff), so 'class gate too narrow / target actor
    # pooled reuse produces no array events' is the only self-consistent explanation. extra = native classes of target families already loaded in memory
    # [inferred: challenge/bot target candidates].
    cls_set0 = set(obc.keys())
    hud_set = nm_subclasses(p, hud, cls_set0)
    family_roots = []
    if tmt:
        family_roots.append(tmt)
    for extra in ("TheMetaTrainerTargetPlatform", "TheMetaTrainerReloadTarget",
                  "CTargetNPC", "CSpawnTargetNPC"):
        cls = find_named_class(p, blocks_rt, obc, meta, extra)
        if cls:
            family_roots.append(cls)
    # Note: TheMetaTrainerTargetStart is excluded from the family -- it is a map-resident spawn-point marker; including it would introduce a permanent ghost
    family_set = set()
    for root in family_roots:
        family_set |= nm_subclasses(p, root, cls_set0)
    print("[calib] hud_set=%d family_roots=%d family_set=%d (incl. SuperStruct subclasses)"
          % (len(hud_set), len(family_roots), len(family_set)))

    # Full scan: HUD component instance → owner (target actor)
    targets = {}       # item_index -> owner_ptr
    owner_classes = {}  # owner -> class name
    idx = 0
    for obj in items():
        if obj and p.u64(obj + 0x10) in hud_set:   # [fix 2026-08-30] exact class → family matching
            owner = p.u64(obj + 0x20)
            if owner:
                cls = p.u64(owner + 0x10)
                fi = p.i32(cls + 0x18) if cls else 0
                cn = nm.read_class_name(p, blocks_rt, fi) if (cls and fi) else None
                if cn and cn not in ("Package",):  # exclude stray owners of CDOs
                    targets[idx] = owner
                    owner_classes[owner] = cn
        idx += 1
    # Dedupe (one target may have multiple HUDs? conservatively dedupe by owner, keep the smallest idx)
    seen_owner = {}
    for i in sorted(targets):
        o = targets[i]
        if o in seen_owner.values():
            del targets[i]
        else:
            seen_owner[i] = o
    print("[calib] targets (HUD owner): %d" % len(targets))
    for o, cn in owner_classes.items():
        print("    owner=0x%x class=%s" % (o, cn))
    if len(targets) < 3:
        print("!! fewer than 3 owners (menu/leftover state), waiting for actual scenario entry")
        return None

    # Offsets: constants verified on this build (2026-08-29, validated with two rounds of ground-truth trajectories); no more auto-guessing
    root_off = 0x130
    xform_off = 0x1c0
    tl = list(targets.values())

    print("[calib] using verified offsets: RootComponent=0x130 ComponentToWorld=0x1c0")
    print("[calib] samples:")
    samples = []
    for tt in tl[:6]:
        c2 = p.u64(tt + root_off)
        pos = [p.f32(c2 + xform_off + 16 + i * 4) for i in range(3)] if c2 else None
        samples.append(pos)
        print("    owner=0x%x pos=%s" % (tt, ["%.1f" % v for v in pos] if pos else None))
    # [v2.1] Offset sentinel: sample positions must all fall within the scenario domain (|coord|≤8192, same as the cleaner outlier bound)
    # and at least one must be non-zero. All out of domain/all zero ⇒ a game update likely invalidated 0x130/0x1c0 -- fail-fast
    # and refuse to start (better to stop capture than silently output wrong coordinates).
    ok_samples = [s for s in samples if s and all(v is not None for v in s)]
    if ok_samples and not any(all(abs(v) <= 8192 for v in s) and
                              any(abs(v) > 1.0 for v in s) for s in ok_samples):
        raise RuntimeError(
            "Offset sentinel: ComponentToWorld samples all out of domain or zero -- a game update likely invalidated "
            "0x130/0x1c0, refusing to sample (re-verify offsets after the update)")

    # [flags 2026-10-05] Death flag offset resolution: runtime reflection locates by property name along the class chain
    # (cached per UClass). Failure does not fail-fast (that target falls back to coordinate inference, recording continues);
    # degradation is observable: flag_reflection = ok(≥1 target class resolved both fields) | degraded(anchor
    # mechanism present but zero resolved -- no MetaCharacter in class chain or property names changed) | unavailable(PCM/
    # Offset_Internal anchor mechanism unavailable). Same precedent as camera_probe reflection=degraded.
    flag_offset_pos = None
    try:
        pcm_cls = find_named_class(p, blocks_rt, obc, meta, "PlayerCameraManager")
        if pcm_cls:
            flag_offset_pos = cp.anchor_offset_pos(p, blocks_rt, meta, pcm_cls)
    except Exception as e:
        print("[calib] flag reflection anchoring failed: %s" % e)
        flag_offset_pos = None
    flag_cache = {}     # UClass pointer -> (hp_off, dc_off, class_name), shared across threads, append-only
    n_flagged = 0
    owners0 = set(targets.values())
    if flag_offset_pos is not None:
        for o in owners0:
            hp_o, dc_o, cn = resolve_flags(p, blocks_rt, flag_offset_pos, o,
                                           flag_cache)
            if hp_o is not None and dc_o is not None:
                n_flagged += 1
                print("[calib] flag: %s Health=%s DeathCount=%s"
                      % (cn, hex(hp_o), hex(dc_o)))
    if flag_offset_pos is None:
        flag_reflection = "unavailable"
    elif n_flagged > 0:
        flag_reflection = "ok"
    else:
        flag_reflection = "degraded"
        print("[calib] !! flag_reflection=degraded (target class chain has no MetaCharacter or "
              "Health/DeathCount not reachable via reflection -- signals renamed/refactored properties, needs manual check; "
              "death inference falls back to coordinate path)")
    print("[calib] flag_reflection=%s (%d/%d target classes have flags)"
          % (flag_reflection, n_flagged, len(owners0)))
    return {"targets": targets, "item_addr": t.make_item_addr(p),
            "root_off": root_off, "xform_off": xform_off,
            "hud": hud, "owner_classes": owner_classes, "last_index": idx,
            "tmt": tmt, "tmt_cdo": tmt_cdo,
            "blocks_rt": blocks_rt,   # [fix 2026-08-30] used by family path to read CDO names
            "hud_set": hud_set, "family_roots": family_roots,
            "family_set": family_set,   # [fix 2026-08-30] family set passed down with cal
            "flag_offset_pos": flag_offset_pos, "flag_cache": flag_cache,
            "flag_reflection": flag_reflection}   # [flags 2026-10-05]


def run(p, cal, hz, scale=False, out_dir=None):
    """[v2.1] When scale=True, additionally read FTransform.Scale3D per target per second (within ComponentToWorld
    quat@0x0/translation@0x10/Scale3D@0x20), writing {"ev":"scale","t","addr","s":[sx,sy,sz]}
    side lines -- memory-side verification/fallback route for the target size gap (.sce config route: see sce_bb.py).
    The matching cleaner patch skips non-frame lines; frame schema unchanged."""
    root_off, xo = cal["root_off"], cal["xform_off"]
    item_addr = cal["item_addr"]
    tmt_cdo = cal.get("tmt_cdo")
    blocks_rt = cal["blocks_rt"]     # [fix 2026-08-30] used by family path to read CDO names
    # [fix 2026-08-30] Hot-rebuildable family set (rebuilt dynamically from current in-memory classes on rescan,
    # newly loaded scenario BP subclasses included automatically); exact hud/tmt class pointers no longer used directly for matching
    sets = {"hud": set(cal["hud_set"]), "family": set(cal["family_set"])}
    targets = dict(cal["targets"])   # item_index -> owner
    owners = set(targets.values())   # for dedupe
    serials = {i: p.u32(item_addr(i) + 0x10) for i in targets}
    # [spd 2026-10-04] chunk diff state (snap/items) and layout resolution are private to the diff thread
    # (previously in the main sampling thread); the sampling loop no longer does any full-array work
    # [fix 2026-08-30b] targets/owners/serials are read/written by both the main sampling thread and the background rescan thread;
    # all mutations go under st_lock; sets has a single writer (background thread), readers rely on GIL-atomic reads
    st_lock = threading.Lock()
    stop = threading.Event()
    # [fix 2026-10-09] Blind-window watchdog → out-of-band rescan request: flag target hp/dc both None continuously for
    # BLIND_STALE_S (serial registered = target should be readable) ⇒ 'suspected blind', signal the rescan thread
    # to do an immediate full rescan (recovery bound 2.0s detection + ~2.1s scan ≈ 4s, replacing a 20s blind wait)
    rescan_req = threading.Event()
    # [flags 2026-10-05] Flag offsets and death edge state (same lifecycle as serials:
    # resolved on discovery, cleared on removal):
    #   flg    idx -> (hp_off, dc_off), None component = class has no flag (fall back to coordinate inference)
    #   fstate idx -> [prev_dc, zero_streak, fired] (update_flag_state state machine)
    # Writers: calibrate initial setup (below), diff/rescan threads on discovering new targets (inside st_lock);
    # the sampling thread only reads flg, owns fstate privately (single-thread consumer). Reflection reuses blocks_rt from the function head.
    flag_offset_pos = cal.get("flag_offset_pos")
    flag_cache = cal.get("flag_cache")
    if not isinstance(flag_cache, dict):
        flag_cache = {}
    flg = {}
    fstate = {}
    for _i, _o in targets.items():
        flg[_i] = (resolve_flags(p, blocks_rt, flag_offset_pos, _o, flag_cache)[:2]
                   if flag_offset_pos is not None else (None, None))
    out_path = OUT_PATH.replace(".jsonl", "_" + time.strftime("%m%d_%H%M%S") + ".jsonl")
    if out_dir:
        out_path = os.path.join(out_dir, os.path.basename(out_path))
    print("[run] %dHz → %s (Ctrl+C to stop); chunk diff discovery on; full rescan = background thread"
          % (hz, out_path))
    f = open(out_path, "a", encoding="utf-8")
    # [v2.1] First line clock_map: absolute epoch anchor for this file (previously only filename wall clock ±1s).
    # Write anchor before taking t0 ⇒ frame epoch ≈ clock_map.t + t (<1ms, same ordering convention as camera_probe).
    # cleaner counterpart: skips non-frame lines and passes the anchor through as rounds_index's t0_epoch.
    # [flags 2026-10-05] Attach flag_reflection (ok/degraded/unavailable), for downstream
    # audit and merge manifest pass-through (same precedent as camera reflection=degraded).
    f.write(json.dumps({"ev": "clock_map", "t": time.time(),
                        "note": "epoch anchor; frame t = time.time()-t0, "
                                "t0 taken right after this line",
                        "flag_reflection":
                            cal.get("flag_reflection") or "unavailable"}) + "\n")
    t0 = time.time()
    n = 0
    # [fix 2026-08-31] Process-death circuit breaker: RPM returns None for an exited process instead of raising, so run()
    # used to write empty frames forever and main()'s re-attach loop never triggered (found in the 0831 restart test;
    # FORMAT §1.3-8's "confirmed" only covers deaths that raise). Read the object array header every 0.5s
    # as a liveness probe ([spd 2026-10-04] now time-gated, previously piggybacked on the diff cycle every 25 frames);
    # failing continuously for >15s aborts this segment and hands off to main for re-attach.
    dead_streak = 0
    # [fix 2026-10-09] serial read-failure tolerance + blind-window watchdog state (keyed by idx, cleared on removal)
    none_streak = {}     # idx -> consecutive serial None frame count
    none_since = {}      # idx -> now of first None frame (hard-removal timer)
    blind_since = {}     # idx -> now of first frame with hp/dc both None
    blind_suspect = set()  # idxs already judged suspected-blind that have triggered a rescan
    last_blind_rescan = 0.0

    array_header = t.current_object_array(p).header

    def read_num():
        return p.i32(array_header + 0x14), p.i32(array_header + 0x1C)

    def discover_diff(snap, items, cl, per_chunk, stride):
        """[fix 2026-08-30b] Diff discovery. The force path of the original discovery() was split out into the background
        rescan_worker; the diff path logic matches [fix 2026-08-30] (family match + Package stray
        owner exclusion + Default__ CDO exclusion). Shared-state changes are consolidated inside st_lock at the end of the function.
        [spd 2026-10-04] Changed from inline in the sampling main thread (n%25≈0.5s) to being called by the diff_worker background
        thread; snap/items are held by the caller (private to the diff thread); this function only adds, never removes - removal is still handled by
        the sampling serial check + background rescan."""
        nume, numc = read_num()
        if not nume or not numc:
            return  # game exited/read failed: skip this round
        # [fix 2026-08-30b] The first diff round only seeds the baseline (snap/items), no class judgment:
        # cold-baseline per-slot class reads = ~85k inline RPM calls on the main thread (measured 2.7s gap; the 0830 evening
        # data 0→3.22s shares the same source, the existing 'first-frame full parse' overhead). Discovery of objects already present at attach
        # is covered by calibrate + the first background rescan round; normal diffs afterwards are unaffected.
        seed = not snap
        cand = {}          # idx -> (ptr, cls, sn): slots pending class judgment (handled uniformly in phase two)
        for c in range(numc):
            ca = p.u64(cl + c * 8)
            if not ca:
                continue
            take = min(per_chunk, max(0, nume - c * per_chunk))
            blob = p.read(ca, take * stride)
            if not blob:
                continue
            if snap.get(c) == blob:
                continue
            m = len(blob) // stride
            base_i = c * per_chunk
            for i in range(m):
                off = i * stride
                ptr = struct.unpack_from("<Q", blob, off)[0]
                sn = struct.unpack_from("<I", blob, off + 0x10)[0]
                idx = base_i + i
                if seed:
                    items[idx] = (ptr, sn)
                    continue
                old = items.get(idx, (0, 0))
                if ptr == old[0] and sn == old[1]:
                    continue
                items[idx] = (ptr, sn)
                if ptr == 0:
                    continue   # removal is handled by the sampling loop's serial check + background rescan
                cls = p.u64(ptr + 0x10)
                cand[idx] = (ptr, cls, sn)
            snap[c] = blob
        hud_set, fam_set = sets["hud"], sets["family"]
        adds = []          # (idx, sn, object pointer, whether HUD path)
        for idx, (ptr, cls, sn) in cand.items():
            if cls in hud_set:
                owner = p.u64(ptr + 0x20)
                if not owner:
                    continue
                # [fix 2026-08-30] aligned with calibrate: exclude stray owners whose owner class=Package
                # (rescan testing found the owner of the Default__TargetHudComponent CDO is
                # Package object 0x28031735600, which a full rescan would pick up)
                ocls = p.u64(owner + 0x10)
                fi2 = p.i32(ocls + 0x18) if ocls else None
                ocn = nm.read_class_name(p, blocks_rt, fi2) if fi2 else None
                if ocn == "Package":
                    continue
                adds.append((idx, sn, owner, True))
            elif cls in fam_set and ptr != tmt_cdo:
                # Direct family capture: exclude CDO/subclass CDOs too (name prefix Default__, covers subclass CDOs)
                fi = p.i32(ptr + 0x18)
                nm_ = nm.read_class_name(p, blocks_rt, fi) if fi else None
                if nm_ and nm_.startswith("Default__"):
                    continue
                adds.append((idx, sn, ptr, False))
        if not adds:
            return
        # [flags 2026-10-05] resolve flag offsets for new owners (done outside the lock: chain reflection is dozens of
        # small reads and must not enter st_lock and block sampling snapshots; per-UClass cache hits are near-zero cost)
        flag_new = None
        if flag_offset_pos is not None:
            flag_new = {}
            for _idx, _sn, o, _hud in adds:
                if o not in flag_new:
                    flag_new[o] = resolve_flags(p, blocks_rt, flag_offset_pos,
                                                o, flag_cache)[:2]
        with st_lock:
            for idx, sn, o, is_hud in adds:
                if o in owners:
                    continue
                targets[idx] = o
                serials[idx] = sn
                owners.add(o)
                # [flags] None component = class has no flag; flg lives and dies with targets
                flg[idx] = flag_new.get(o) if flag_new is not None else (None, None)
                if is_hud:
                    print("    +new target(HUD) owner=0x%x (idx=%d)" % (o, idx))
                else:
                    print("    +new target(family) obj=0x%x (idx=%d)" % (o, idx))

    def diff_worker():
        """[spd 2026-10-04] Diff discovery thread: absolute beat 0.5s (same period as the original n%25@50Hz).
        200Hz sampling has a 5ms frame budget; full-array chunk diff (~85k slots, ~3MB read + compare) occasionally takes 2~5ms
        and inside the sampling loop would periodically blow the budget, so it moved to the background. snap/items are private to this thread; adding targets
        goes through st_lock (same protocol as rescan). Exceptions tolerated up to 3 consecutive failures, then the thread exits; the original inline
        implementation would blow up the whole sampling segment on exception and go to re-attach; once threaded, the rescan fallback discovery + sampling liveness circuit breaker
        (aborts this segment within 15s when the process truly dies) converge, with no semantic degradation."""
        try:
            d_cl, d_pc, d_st, _nume0 = t.chunk_layout(p)
        except Exception as e:
            print("    [diff] chunk layout parse failed, diff thread exiting: %s" % e)
            return
        d_snap = {}    # chunk_idx -> bytes
        d_items = {}   # item_index -> (ptr, serial)
        due = 0.0
        fails = 0
        while not stop.wait(max(0.0, due - (time.time() - t0))):
            try:
                discover_diff(d_snap, d_items, d_cl, d_pc, d_st)
                fails = 0
            except Exception as e:
                fails += 1
                print("    [diff] pass failed(%d/3): %s" % (fails, e))
                if fails >= 3:
                    print("    [diff] consecutive failures, diff thread exiting (rescan fallback still active)")
                    return
            # Absolute beat: period stays 0.5s; when overrun, no catch-up back-to-back scans
            due = max(due + 0.5, time.time() - t0)

    def rescan_worker():
        """[fix 2026-08-30b] Background full rescan thread. The original force path was inline in the sampling loop,
        blocking ~3.1s each time (full scan of 85k objects + family chain walk), 96 times a night → A2 81.83% FAIL;
        now moved to a separate thread so sampling frame intervals are no longer affected. Rescan semantics match the [fix 2026-08-30] force
        path item by item: resolve all slots (ignoring the diff snapshot) + cls_seen dynamically rebuilds the family set +
        owner=Package exclusion + Default__ CDO exclusion + zeroed-slot removal + owners dedup.
        Cross-thread basis: kernel32 handles are process-level and usable across threads; ctypes CDLL calls release the GIL;
        tp1.Proc.read allocates a new buffer each time, no shared mutable state.
        Thread-private caches:
          w_prev — idx→ptr (non-zero slots from the previous pass), for 'zeroed-slot removal' proposals (rechecked at apply);
          w_cls  — idx→((ptr,sn),cls), slots with unchanged (ptr,serial) reuse the class pointer read
                   (a UE object's ClassPrivate is fixed after construction; same (ptr,sn) means same class),
                   cutting ~85k class-pointer RPMs per pass down to only new/changed slots."""
        w_prev = {}
        w_cls = {}
        # [spd 2026-10-04] layout parsing moved to each thread privately (previously shared in run() scope;
        # after threading the diff, the rescan thread uses a local copy; values read-only, semantics unchanged)
        try:
            r_cl, r_pc, r_st, _nume0 = t.chunk_layout(p)
        except Exception as e:
            print("    [rescan] chunk layout parse failed, background rescan thread exiting: %s" % e)
            return
        due = 0.0
        fails = 0
        while not stop.is_set():
            # [fix 2026-10-09] wait condition = period due OR blind-window watchdog triggered (0.2s granularity
            # polling). Triggered rescans neither catch up nor reset the period anchor: the due advance formula keeps the absolute beat.
            triggered = rescan_req.is_set()
            if triggered:
                rescan_req.clear()
            wait_s = 0.0 if triggered else max(
                0.0, min(due - (time.time() - t0), 0.2))
            if stop.wait(wait_s):
                break
            if not triggered and (time.time() - t0) < due:
                continue
            tc = time.time()
            try:
                nume, numc = read_num()
                if not nume or not numc:
                    raise RuntimeError("nume/numc read failed (game exited?)")
                cand = {}          # idx -> (ptr, cls, sn)
                cls_seen = set()   # current class set → dynamically rebuild family set
                dead_props = []    # zeroed-slot removal proposals (rechecked at apply)
                for c in range(numc):
                    ca = p.u64(r_cl + c * 8)
                    if not ca:
                        continue
                    take = min(r_pc, max(0, nume - c * r_pc))
                    blob = p.read(ca, take * r_st)
                    if not blob:
                        continue
                    m = len(blob) // r_st
                    base_i = c * r_pc
                    for i in range(m):
                        off = i * r_st
                        ptr = struct.unpack_from("<Q", blob, off)[0]
                        sn = struct.unpack_from("<I", blob, off + 0x10)[0]
                        idx = base_i + i
                        if ptr == 0:
                            if w_prev.pop(idx, None) is not None:
                                dead_props.append(idx)
                            w_cls.pop(idx, None)
                            continue
                        w_prev[idx] = ptr
                        ent = w_cls.get(idx)
                        if ent is not None and ent[0] == (ptr, sn):
                            cls = ent[1]
                        else:
                            cls = p.u64(ptr + 0x10)
                            w_cls[idx] = ((ptr, sn), cls)
                        cls_seen.add(cls)
                        cand[idx] = (ptr, cls, sn)
                # Family-set rebuild (same as original force: based on current in-memory class set; keep the old set when the class set is empty,
                # so a whole pass of read failures can't wipe out a good set — original `if force and cls_seen` semantics)
                if cls_seen:
                    nh = nm_subclasses(p, cal["hud"], cls_seen)
                    fam = set()
                    for root in cal["family_roots"]:
                        fam |= nm_subclasses(p, root, cls_seen)
                else:
                    nh = fam = None
                add_hud = []   # (idx, sn, owner)
                add_fam = []   # (idx, sn, ptr)
                for idx, (ptr, cls, sn) in cand.items():
                    if cls in nh:
                        owner = p.u64(ptr + 0x20)
                        if not owner:
                            continue
                        # Exclude stray owners whose owner class = Package (same as diff path / original force)
                        ocls = p.u64(owner + 0x10)
                        fi2 = p.i32(ocls + 0x18) if ocls else None
                        ocn = nm.read_class_name(p, blocks_rt, fi2) if fi2 else None
                        if ocn == "Package":
                            continue
                        add_hud.append((idx, sn, owner))
                    elif cls in fam and ptr != tmt_cdo:
                        # Direct family capture: exclude CDO/subclass CDO (Default__ prefix)
                        fi = p.i32(ptr + 0x18)
                        nm_ = nm.read_class_name(p, blocks_rt, fi) if fi else None
                        if nm_ and nm_.startswith("Default__"):
                            continue
                        add_fam.append((idx, sn, ptr))
                # sets has a single writer (this thread): key assignment is GIL-atomic, sampling side sees either old or new, both valid
                if nh is not None:
                    sets["hud"], sets["family"] = nh, fam
                # [flags 2026-10-05] Resolve flag fields for new owners (outside the lock, same as diff path)
                flag_new = None
                if flag_offset_pos is not None:
                    flag_new = {}
                    for _idx, _sn, o in add_hud:
                        if o not in flag_new:
                            flag_new[o] = resolve_flags(
                                p, blocks_rt, flag_offset_pos, o, flag_cache)[:2]
                    for _idx, _sn, o in add_fam:
                        if o not in flag_new:
                            flag_new[o] = resolve_flags(
                                p, blocks_rt, flag_offset_pos, o, flag_cache)[:2]
                with st_lock:
                    for idx in dead_props:
                        if idx in targets:
                            owners.discard(targets[idx])
                            del targets[idx]
                            flg.pop(idx, None)      # [flags] clean up in sync with removal
                            fstate.pop(idx, None)
                    for idx, sn, owner in add_hud:
                        if owner in owners:
                            continue
                        targets[idx] = owner
                        serials[idx] = sn
                        owners.add(owner)
                        flg[idx] = flag_new.get(owner) if flag_new is not None \
                            else (None, None)       # [flags]
                        print("    +new target(HUD) owner=0x%x (idx=%d) [background rescan]"
                              % (owner, idx))
                    for idx, sn, ptr in add_fam:
                        if ptr in owners:
                            continue
                        targets[idx] = ptr
                        serials[idx] = sn
                        owners.add(ptr)
                        flg[idx] = flag_new.get(ptr) if flag_new is not None \
                            else (None, None)       # [flags]
                        print("    +new target(family) obj=0x%x (idx=%d) [background rescan]"
                              % (ptr, idx))
                print("    [rescan] background pass done in %.2fs hud candidates=%d family candidates=%d removed=%d"
                      % (time.time() - tc, len(add_hud), len(add_fam),
                         len(dead_props)))
                fails = 0
            except Exception as e:
                fails += 1
                print("    [rescan] pass failed(%d/3): %s" % (fails, e))
                if fails >= 3:
                    print("    [rescan] consecutive failures, background rescan thread exiting")
                    return
            # Absolute beat: keep period at RESCAN_SECS; when a period is overrun, don't catch up with back-to-back scans
            due = max(due + RESCAN_SECS, time.time() - t0)

    worker = threading.Thread(target=rescan_worker, name="rescan-worker",
                              daemon=True)
    worker.start()
    dworker = threading.Thread(target=diff_worker, name="diff-worker",
                               daemon=True)
    dworker.start()

    # [spd 2026-10-04] Absolute beat: deadline based on perf_counter (monotonic, high precision); frame timestamps
    # still use time.time()-t0 (epoch diff, schema semantics unchanged). If a frame falls behind by more than one period, realign;
    # no burst catch-up frames. The three beats (probe 0.5s / flush 2s / scale 1s) changed from "frame-count modulo" to "wall-clock gating",
    # preserving the original 50Hz intent (the old modulo would stretch periods 4x at 200Hz).
    _timer_res_begin()
    period = 1.0 / hz
    next_dl = time.perf_counter() + period
    last_probe = -1.0
    last_flush = 0.0
    last_scale = 0.0
    try:
        while True:
            _wait_scroll(next_dl)
            pc_now = time.perf_counter()
            if pc_now - next_dl > period:
                next_dl = pc_now
            next_dl += period
            now = time.time() - t0
            if now - last_probe >= 0.5:   # [fix 2026-08-31] liveness probe (0.5s unchanged)
                last_probe = now
                nume, numc = read_num()
                if not nume or not numc:
                    dead_streak += 1
                    if dead_streak > 30:   # 30 × 0.5s = 15s
                        print("[run] object array read failed for %.0fs straight (process exited?), "
                              "aborting to wait for re-attach" % (dead_streak * 0.5))
                        break
                else:
                    dead_streak = 0
            with st_lock:            # snapshot; RPM reads happen outside the lock (don't block background merge)
                tg = list(targets.items())
                ser = dict(serials)
            arr = []
            scale_rows = []       # [v2.1] --scale: one side row per target per second
            scale_due = scale and (now - last_scale >= 1.0)
            if scale_due:
                last_scale = now
            dead = []
            death_rows = []   # [flags 2026-10-05] death event rows for this frame (written to disk with the frame)
            flag_rows = []    # [flags 2026-10-05b] flag observation rows for frames missing coordinates (for dc subtraction accounting)
            blind_rows = []   # [fix 2026-10-09] blind-window watchdog side rows (suspect/rescan/recovered)
            for i, owner in tg:
                ia = item_addr(i)
                sn = p.u32(ia + 0x10)
                if sn is None:
                    # [fix 2026-10-09] serial read failure (transient RPM) ≠ slot reuse:
                    # proposing on None just like a real change would wrongly drop transiently-unreadable targets from the discovery layer
                    # (root cause of the 54109 blind window: at 483.23 one frame of hp/dc/serial multi-read failures caused
                    # a wrong removal; the 0.5s diff is structurally blind to pooled reuse, so recovery had to wait for the 20s
                    # rescan). Allow proposing after SERIAL_NONE_STREAK frames of tolerance (goes through the existing
                    # re-check); if stalled beyond SERIAL_NONE_HARD_DROP_S, force removal to prevent zombie
                    # slots busy-spinning. Real changes (int and != expected) still propose immediately.
                    streak = none_streak.get(i, 0) + 1
                    none_streak[i] = streak
                    first = none_since.setdefault(i, now)
                    if streak == SERIAL_NONE_STREAK or (
                            streak > SERIAL_NONE_STREAK
                            and now - first >= SERIAL_NONE_HARD_DROP_S):
                        dead.append(i)
                        if streak > SERIAL_NONE_STREAK:
                            none_streak.pop(i, None)
                            none_since.pop(i, None)
                    continue
                if none_streak.pop(i, None) is not None:
                    none_since.pop(i, None)   # read recovered, reset tolerance counter
                if sn != ser.get(i):
                    dead.append(i)   # slot reused = original object destroyed
                    continue
                comp = p.u64(owner + root_off)
                coord_ok = False
                px = py = pz = None
                if comp:
                    # [spd 2026-10-04] translation is 12B contiguous: one RPM replaces 3 f32 reads.
                    # Same address, same bytes, same decoding ("<3f" ≡ per-component "<f"); read failure/short read skips the whole point
                    # ≡ old behavior of skipping when any component is None; NaN path unchanged (cleaner still strips it).
                    blob = p.read(comp + xo + 16, 12)
                    if blob is not None and len(blob) >= 12:
                        px, py, pz = struct.unpack_from("<3f", blob, 0)
                        coord_ok = True
                # [flags 2026-10-05b] flag/dc reads decoupled from the coordinate branch: death counting doesn't depend on
                # coordinates (slots with dangling RootComponent/failed transform read still count dc),
                # still exactly +2 4B RPMs per target per frame, within the 200Hz frame budget. Validity gate: see
                # sanitize_flags (finite/non-negative); monotonicity/identity change in update_flag_state;
                # pointer validity falls back on read failure→None plus the existing serial check.
                hp = dc = None
                fo = flg.get(i)
                if fo is not None:
                    if fo[0] is not None:
                        d = p.read(owner + fo[0], 4)
                        if d and len(d) >= 4:
                            hp = struct.unpack("<f", d)[0]
                    if fo[1] is not None:
                        d = p.read(owner + fo[1], 4)
                        if d and len(d) >= 4:
                            dc = struct.unpack("<i", d)[0]
                    hp, dc = sanitize_flags(hp, dc)
                hp, dc, died = update_flag_state(fstate, i, hp, dc)
                # [fix 2026-10-09] blind-window watchdog: flag target (dc field registered) with hp/dc both
                # None for BLIND_STALE_S straight and serial registered → mark 'suspected blind', triggering
                # an out-of-band rescan (recovery bound ~4s instead of a 20s blind wait). Discrimination: a truly dead corpse
                # has readable hp=0, a dying target with frozen coordinates still has readable flags, neither triggers; only targets
                # 'registered in the table but completely unreadable' trigger. Side rows go into jsonl (cleaner skips non-
                # frame rows, zero downstream breakage).
                blind = (fo is not None and fo[1] is not None
                         and hp is None and dc is None)
                if blind:
                    first = blind_since.setdefault(i, now)
                    if now - first >= BLIND_STALE_S and i not in blind_suspect:
                        blind_suspect.add(i)
                        blind_rows.append({"ev": "blind_watch",
                                           "t": round(now, 4), "addr": owner,
                                           "phase": "suspect"})
                        if (now - last_blind_rescan
                                >= BLIND_RESCAN_COOLDOWN_S):
                            last_blind_rescan = now
                            rescan_req.set()
                            blind_rows.append({"ev": "blind_watch",
                                               "t": round(now, 4),
                                               "addr": owner,
                                               "phase": "rescan"})
                elif i in blind_since:
                    blind_since.pop(i, None)
                    if i in blind_suspect:
                        blind_suspect.discard(i)
                        blind_rows.append({"ev": "blind_watch",
                                           "t": round(now, 4), "addr": owner,
                                           "phase": "recovered"})
                if coord_ok:
                    arr.append([owner, px, py, pz, hp, dc])
                elif fo is not None and (hp is not None or dc is not None):
                    # Coordinates absent but flag present: emit a flag row to supplement the dc observation (the
                    # basis for the cleaner's deaths_summary subtraction convention being immune to sampling gaps). Coordinate-path
                    # frames are not emitted twice (dc is already in columns 5/6 of the frame entry).
                    flag_rows.append({"ev": "flag", "t": round(now, 4),
                                      "addr": owner, "hp": hp, "dc": dc})
                if died and dc is not None:   # no row when dc was not read (row schema always has int dc)
                    death_rows.append({"ev": "death", "t": round(now, 4),
                                       "addr": owner, "dc": dc})
                if coord_ok and scale_due:
                    s3 = [p.f32(comp + xo + 32 + k * 4) for k in range(3)]
                    if all(v is not None and 0.01 <= abs(v) <= 1000.0 for v in s3):
                        scale_rows.append({"ev": "scale", "t": round(now, 4),
                                           "addr": owner,
                                           "s": [round(v, 4) for v in s3]})
            if dead:
                with st_lock:
                    for i in dead:
                        # [fix 2026-08-30b] Re-check: between snapshot and merge the slot may have been
                        # rebound by diff/background rescan (new object, new serial); re-check avoids wrongful removal
                        if i in targets and serials.get(i) != p.u32(item_addr(i) + 0x10):
                            owners.discard(targets[i])
                            del targets[i]
                            flg.pop(i, None)        # [flags] clean up in sync with removal
                            fstate.pop(i, None)
                            # [fix 2026-10-09] tolerance/watchdog state cleaned up on removal
                            none_streak.pop(i, None)
                            none_since.pop(i, None)
                            blind_since.pop(i, None)
                            blind_suspect.discard(i)
            f.write(json.dumps({"ev": "frame", "t": round(now, 4), "targets": arr}) + "\n")
            for drow in death_rows:   # [flags 2026-10-05] death event rows (consumed by cleaner)
                f.write(json.dumps(drow) + "\n")
            for frow in flag_rows:    # [flags 2026-10-05b] dc observation rows for frames with absent coordinates
                f.write(json.dumps(frow) + "\n")
            for brow in blind_rows:   # [fix 2026-10-09] blind-window watchdog side-line rows
                f.write(json.dumps(brow) + "\n")
            for srow in scale_rows:   # [v2.1] scale side-line (skipped by cleaner)
                f.write(json.dumps(srow) + "\n")
            n += 1
            if now - last_flush >= 2.0:
                last_flush = now
                f.flush()
                print("    t=%6.1fs targets=%d" % (now, len(arr)))
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()          # [fix 2026-08-30b] stop background threads (incl. diff thread) before exiting
        worker.join(timeout=8)
        dworker.join(timeout=2)
        _timer_res_end()
        f.flush(); f.close()
        print("[run] Finished, %d frames total → %s" % (n, out_path))


def main():
    hz = 200    # [spd 2026-10-04] default 200Hz (was 50; --hz overrides)
    wait = False
    scale = False          # [v2.1] --scale: read Scale3D side-line per target once per second
    out_dir = None         # [productization 2026-09-06] --out-dir: write artifacts to session dir (default still script dir)
    args = sys.argv[1:]
    if "--hz" in args:
        hz = int(args[args.index("--hz") + 1])
    wait = "--wait" in args
    scale = "--scale" in args
    if "--out-dir" in args:
        out_dir = args[args.index("--out-dir") + 1]
    run_requested = "--run" in args
    p = None
    attempt = 0
    attach_failures = 0
    rescan_pid = None
    while True:
        try:
            pid = t.find_pid()
            if p is not None and p.pid != pid:
                print("[proc] Original game process exited, waiting to re-attach")
                p = None
            if pid is None:
                time.sleep(10)
                continue
            if p is None:
                p = t.Proc(pid, rescan=pid == rescan_pid)
                rescan_pid = None
                print("[proc] pid=%d base=0x%x" % (pid, p.base))
                attach_failures = 0
        except (OSError, RuntimeError) as e:
            attach_failures += 1
            print("[proc] Attach failed: %s" % e)
            time.sleep(2 if attach_failures < 3 else 10)
            continue
        try:
            items, nume = t.parse_object_array(p)
            cal = calibrate(p, items, nume)
        except ObjectArrayLayoutError as e:
            print("[calib] Failed: %s, re-attaching and self-locating" % e)
            rescan_pid = pid
            p = None
            cal = None
        except (RuntimeError, OSError) as e:
            print("[calib] failed: %s" % e)
            cal = None
        attempt += 1
        if not run_requested and (cal or not wait or attempt >= 40):
            return
        if not cal:
            time.sleep(15 if wait else 10)
            continue
        started = time.monotonic()
        try:
            run(p, cal, hz, scale, out_dir)
        except Exception as e:
            traceback.print_exc()
            print("[run] Sampling interrupted (%s), waiting to re-attach" % e)
        p = None
        time.sleep(20 if time.monotonic() - started < 5 else 10)


if __name__ == "__main__":
    main()
