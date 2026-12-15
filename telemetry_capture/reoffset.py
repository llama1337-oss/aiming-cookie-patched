# -*- coding: utf-8 -*-
"""reoffset.py — One-click re-verification of the offset anchor chain after a game update (pure RPM read-only, zero writes, zero injection).

Purpose: "ten-minute recovery" after a game update, replacing "a whole night of archaeology". Verifies item by item, against the running game,
the entire anchor chain the external capture pipeline (target_poll2 / camera_probe / shot_probe) depends on,
per-item PASS/FAIL + measured values (for manual comparison with baselines; when an item FAILs, backfill the new measured value into each script's baseline):

  1. Process + module base      process name wildcard FPSAimTrainer* (or specify via --pid)
  2. FNamePool content anchor   'None' + property-name chain 4/4 ⇒ Blocks slot RVA (expected 0x5387350)
  3. GUObjectArray parse        parse with the RVA layout from offsets.json table selected by process exe hash + FName probe readable rate
  4. Class name resolution      TheMetaTrainerTarget / TargetHudComponent / PlayerCameraManager
                            / SceneComponent resolvable by name
  5. RootComponent=0x130    full wide object pool: +0x130 → USceneComponent-family root component
                            (AActor engine-level offset, verifiable on any placed actor;
                            instance discovery includes BP subclasses, Default__ CDO / /Script package objects excluded)
  6. ComponentToWorld=0x1c0 unit quaternion + translation domain sentinel (|v|≤8192, not all zero) + distinct positions ≥2
                            (actors at the same position (pawn/controller/component) are normal; criterion uses deduplicated position count)
  7. Camera POV=0xea0         PCM-family instance +0xea0 numeric sentinel (fov∈(1,179)/finite/in domain)
  8. POV mirror isomorphism   dynamically scan the latter part of the PCM instance for the LastFrame cached copy (this build's baseline
                            0x1af0/0x20f0, measured by camera_probe 0830 --scan) — fov matches
                            and translation is close ⇒ POV structure fits, not a single isolated evidence

  Note: FField/UField property-name reflection cross-validation (camera_probe.walk_fields route) is
  unavailable in this build — its property chain node names are resolvable on Children(+0x48) (e.g. WasRecentlyRendered)
  but properties are incomplete (Actor chain has 131 nodes with no RootComponent), so camera_probe itself also falls back to
  the measured constant 0xe9c. Hence item 8 uses POV mirror-copy isomorphism for cross-validation instead.

Domain sentinel: sample coordinates all out of domain/all zero ⇒ that item FAILs (fail-fast: better to error than accept silently wrong coordinates).

Usage (under analysis/external/, with py -3.9):
    py -3.9 reoffset.py                # auto-find process FPSAimTrainer*
    py -3.9 reoffset.py --pid 18068    # specify PID
Exit codes: 0=all PASS, 1=some FAIL/SKIP, 2=process not found or cannot be opened.

Read-only statement: all reads go through ReadProcessMemory; OpenProcess only requests
PROCESS_QUERY_INFORMATION|PROCESS_VM_READ. No memory writes, no injection, no process state changes.
"""
import argparse
import ctypes
import ctypes.wintypes as wt
import fnmatch
import os
import struct
import sys
import time

import tp1 as t
import names as nm
from camera_probe import find_meta, find_named_class, fname_of, is_ptr

PROC_PAT = "fpsaimtrainer*"     # family pitfall lesson: process lookup must support wildcards
PROC_EXACT = "fpsaimtrainer-win64-shipping.exe"
# [v3] Expected Blocks slot RVA moved into offsets.json (keyed by exe hash, loaded via t.apply_offsets)
POV_EXPECT = 0xea0              # PCM + CameraCachePrivate(0xe9c) + 4 (TimeStamp)
MIRROR_BASELINE = (0x1af0, 0x20f0)   # POV LastFrame mirror-copy baseline (measured by camera_probe 0830)
MIRROR_SCAN = (0xf00, 0x2800)   # mirror dynamic scan window (avoids the POV itself, covers both historical copies)
ROOT_OFF, XFORM_OFF = 0x130, 0x1c0
DOMAIN = 8192.0                 # scenario domain bound (same as target_poll2 offset sentinel / cleaner outlier bound)
ACCESS_RO = 0x0400 | 0x0010     # PROCESS_QUERY_INFORMATION | PROCESS_VM_READ (read-only handle)


class Proc:
    """Read-only tp1.Proc: OpenProcess requests only QUERY|VM_READ; read interface identical to tp1.Proc,
    so tp1.parse_object_array / names.* can be used directly."""

    def __init__(self, pid):
        self.pid = pid
        self.h = t.k32.OpenProcess(ACCESS_RO, False, pid)
        if not self.h:
            raise OSError("OpenProcess(%d) failed err=%d" % (pid, ctypes.get_last_error()))
        self.base = self._module_base()
        # [v3] Select offset table by exe hash (same source as tp1.Proc); [v4] pass proc=self to enable tier-4
        # runtime self-locate — "ten-minute recovery after a game update" is exactly where self-locate helps most; reoffset's
        # read-only Proc already satisfies locate_guoa's read interface.
        t.apply_offsets(self.module_path, proc=self)

    def _module_base(self):
        need = wt.DWORD(0)
        t.psapi.EnumProcessModulesEx(self.h, None, 0, ctypes.byref(need), 0x03)
        count = need.value // ctypes.sizeof(wt.HMODULE)
        arr = (wt.HMODULE * count)()
        got = wt.DWORD(0)
        if not t.psapi.EnumProcessModulesEx(self.h, arr, ctypes.sizeof(arr),
                                            ctypes.byref(got), 0x03):
            raise OSError("EnumProcessModulesEx failed")
        name = ctypes.create_unicode_buffer(512)
        fallback = None
        for i in range(got.value // ctypes.sizeof(wt.HMODULE)):
            t.psapi.GetModuleFileNameExW(self.h, arr[i], name, 512)
            bn = os.path.basename(name.value).lower()
            if bn == PROC_EXACT:
                self.module_path = name.value
                return ctypes.cast(arr[i], ctypes.c_void_p).value
            if fallback is None and fnmatch.fnmatch(bn, PROC_PAT):
                self.module_path = name.value
                fallback = ctypes.cast(arr[i], ctypes.c_void_p).value
        if fallback:
            return fallback
        raise OSError("module %s not found" % PROC_EXACT)

    def read(self, addr, n):
        buf = ctypes.create_string_buffer(n)
        got = ctypes.c_size_t(0)
        if not t.k32.ReadProcessMemory(self.h, ctypes.c_void_p(addr), buf, n,
                                       ctypes.byref(got)):
            return None
        return buf.raw[:got.value]

    def u8(self, a):  d = self.read(a, 1);  return d[0] if d else None
    def u32(self, a): d = self.read(a, 4);  return struct.unpack("<I", d)[0] if d else None
    def i32(self, a): d = self.read(a, 4);  return struct.unpack("<i", d)[0] if d else None
    def u64(self, a): d = self.read(a, 8);  return struct.unpack("<Q", d)[0] if d else None
    def f32(self, a): d = self.read(a, 4);  return struct.unpack("<f", d)[0] if d else None


def find_pid():
    """Wildcard process lookup (tp1.find_pid is exact-match; this supports FPSAimTrainer*;
    with multiple matches, prefer the exact Shipping name). Returns (pid, exe) or (None, None)."""
    snap = t.k32.CreateToolhelp32Snapshot(0x2, 0)

    class PE(ctypes.Structure):
        _fields_ = [("dwSize", wt.DWORD), ("cntUsage", wt.DWORD), ("th32ProcessID", wt.DWORD),
                    ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)), ("th32ModuleID", wt.DWORD),
                    ("cntThreads", wt.DWORD), ("th32ParentProcessID", wt.DWORD),
                    ("pcPriClassBase", ctypes.c_long), ("dwFlags", wt.DWORD),
                    ("szExeFile", wt.WCHAR * 260)]
    e = PE(); e.dwSize = ctypes.sizeof(e)
    exact = wild = None
    if t.k32.Process32FirstW(snap, ctypes.byref(e)):
        while True:
            low = e.szExeFile.lower()
            if low == PROC_EXACT and exact is None:
                exact = (e.th32ProcessID, e.szExeFile)
            elif wild is None and fnmatch.fnmatch(low, PROC_PAT):
                wild = (e.th32ProcessID, e.szExeFile)
            if not t.k32.Process32NextW(snap, ctypes.byref(e)):
                break
    t.k32.CloseHandle(snap)
    return exact or wild or (None, None)


def super_family(p, root, cls_set, max_hops=8):
    """The root class + all subclasses reachable via the SuperStruct(+0x40) chain (same logic as
    target_poll2.nm_subclasses: exact class-equality matching misses BP/native subclasses)."""
    out = {root}
    for cp in cls_set:
        if not cp or cp in out:
            continue
        s, hops = cp, 0
        while s and hops < max_hops:
            if s == root:
                out.add(cp)
                break
            s = p.u64(s + 0x40)
            hops += 1
    return out


def read_pov(p, pov):
    """Read FMinimalViewInfo: pos@0 / rot@0xC(Pitch,Yaw,Roll) / fov@0x18 (4.26 layout,
    same as camera_probe). Returns None on read failure, NaN, or out-of-range values."""
    pos = [p.f32(pov + i * 4) for i in range(3)]
    rot = [p.f32(pov + 0xC + i * 4) for i in range(3)]
    fov = p.f32(pov + 0x18)
    vals = pos + rot + [fov]
    if any(v is None or v != v or abs(v) > 1e9 for v in vals):
        return None
    return pos, rot, fov


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pid", type=int, default=0,
                    help="Specify process PID (default: auto-find FPSAimTrainer*)")
    args = ap.parse_args()

    rows = []

    def rec(name, status, detail):
        rows.append((name, status, detail))
        print("[%d/%d] %-24s %-4s %s" % (len(rows), 8, name, status, detail))

    t0 = time.time()

    # ---- 1. Process + module base address ----
    if args.pid:
        pid, exe = args.pid, "(specified via --pid)"
    else:
        pid, exe = find_pid()
    if not pid:
        rec("Process+module base", "FAIL", "%s process not found" % PROC_PAT)
        _summary(rows, t0); sys.exit(2)
    try:
        p = Proc(pid)
    except (OSError, RuntimeError) as e:
        # RuntimeError: unknown exe version and the four-level chain (incl. self-locate) all failed. A clean FAIL row
        # instead of a bare traceback crash.
        rec("Process+module base", "FAIL", str(e))
        _summary(rows, t0); sys.exit(2)
    rec("Process+module base", "PASS", "pid=%d base=0x%x (%s)" % (pid, p.base, exe))

    # ---- 2. FNamePool content anchor ('None' + property-name chain 4/4) ----
    blocks_rt = None
    cands = nm.find_blocks(p)
    if not cands:
        rec("FNamePool content anchor", "FAIL", "No 'None'+property-name chain 4/4 candidate (name table layout changed?)")
    else:
        rva = cands[0][0]
        blocks_rt = p.base + rva
        expect = t.RVA_BLOCKS_EXPECT   # [v3] from offsets.json (None = no reference value for this version)
        rec("FNamePool content anchor", "PASS" if expect in (None, rva) else "FAIL",
            "Blocks slot RVA=0x%x%s chain 4/4"
            % (rva, "" if expect is None else " (expected 0x%x)" % expect))

    # ---- 3. GUObjectArray parse + one full traversal (class counts + (obj,cls) reuse) ----
    items = None
    nume = 0
    probes, obc, pairs = [], {}, []
    try:
        items, nume = t.parse_object_array(p)
        for obj in items():
            if not obj:
                continue
            cls = p.u64(obj + 0x10)
            if not cls:
                continue
            obc[cls] = obc.get(cls, 0) + 1
            pairs.append((obj, cls))
            if len(probes) < 200:
                fi = p.i32(obj + 0x18)
                if fi and fi < (1 << 22):
                    probes.append(fi)
    except Exception as e:
        rec("GUObjectArray parse", "FAIL", "RVA=0x%x layout mismatch: %s"
            % (t.RVA_GUOBJECTARRAY, e))
    if items is not None:
        ratio = 0.0
        if blocks_rt and probes:
            ratio = sum(1 for i in probes if nm.read_class_name(p, blocks_rt, i)) \
                / float(len(probes))
        rec("GUObjectArray parse", "PASS" if ratio >= 0.6 else "FAIL",
            "RVA=0x%x nume=%d FName probe readable rate %.0f%%"
            % (t.RVA_GUOBJECTARRAY, nume, ratio * 100))

    # ---- 4. Class name resolution ----
    named = {}
    scene_fam = set()
    pcm_inst = None
    ok4 = False
    if blocks_rt is None or items is None:
        rec("Class name resolution", "SKIP", "prior step FAIL, skipped")
    else:
        meta = find_meta(p, obc)
        if meta is None:
            rec("Class name resolution", "FAIL", "Metaclass (UClass::StaticClass self-reference) not found")
        else:
            want = ("TheMetaTrainerTarget", "TargetHudComponent",
                    "PlayerCameraManager", "SceneComponent")
            for w in want:
                lst = find_named_class(p, blocks_rt, obc, meta, w)
                named[w] = lst[0] if lst else None
            missing = [w for w in want if not named[w]]
            ok4 = not missing
            if ok4:
                cls_set = set(obc)
                scene_fam = super_family(p, named["SceneComponent"], cls_set)
                pcm_fam = super_family(p, named["PlayerCameraManager"], cls_set)
                for obj, cls in pairs:      # PCM instance (incl. BP/native subclasses, excluding CDO)
                    if cls in pcm_fam:
                        nm_ = fname_of(p, blocks_rt, obj)
                        if nm_ and not nm_.startswith("Default__"):
                            pcm_inst = obj
                            break
            rec("Class name resolution", "PASS" if ok4 else "FAIL",
                " ".join("%s=0x%x" % (w, named[w]) if named[w] else "%s=×" % w
                         for w in want)
                + ("  missing:" + ",".join(missing) if missing else ""))

    # ---- 5. RootComponent=0x130 (wide pool: all objects +0x130 → SceneComponent family) ----
    # Note: owner/object-name filtering must check both: class name=Package (target_poll2's stray-owner exclusion)
    # and own name Default__//Script (CDOs and package objects). 0x130/0x1c0 are AActor/USceneComponent
    # engine-level offsets; any placed actor can verify them, no dependency on a specific target class being present.
    roots = []          # [(obj, comp)]
    if not ok4:
        rec("RootComponent=0x130", "SKIP", "prior step FAIL, skipped")
    else:
        for obj, cls in pairs:
            comp = p.u64(obj + ROOT_OFF)
            if not (comp and is_ptr(p, comp, XFORM_OFF + 0x20)):
                continue
            if p.u64(comp + 0x10) not in scene_fam:
                continue
            nm_ = fname_of(p, blocks_rt, obj)
            if nm_ and (nm_.startswith("Default__") or nm_.startswith("/Script/")):
                continue
            roots.append((obj, comp))
        rec("RootComponent=0x130", "PASS" if len(roots) >= 3 else "FAIL",
            "Scanned %d objects → +0x130 hit SceneComponent family %d"
            % (len(pairs), len(roots)))

    # ---- 6. ComponentToWorld=0x1c0 (unit quaternion + domain sentinel + distinct positions ≥2) ----
    if not ok4:
        rec("ComponentToWorld=0x1c0", "SKIP", "prior step FAIL, skipped")
    elif not roots:
        rec("ComponentToWorld=0x1c0", "FAIL", "No samplable components (see previous item)")
    else:
        unit, positioned, uniques = 0, [], []
        for obj, comp in roots:
            q = [p.f32(comp + XFORM_OFF + i * 4) for i in range(4)]
            if all(v is not None and v == v and abs(v) <= 1e6 for v in q) \
                    and 0.98 < sum(v * v for v in q) < 1.02:
                unit += 1
            tr = [p.f32(comp + XFORM_OFF + 0x10 + i * 4) for i in range(3)]
            if not all(v is not None and v == v and abs(v) <= DOMAIN for v in tr) \
                    or not any(abs(v) > 1.0 for v in tr):
                continue    # out of domain/all zero: unpositioned object (pooled/default position), just excluded, not FAIL
            positioned.append(tr)
            if all(max(abs(tr[k] - u[k]) for k in range(3)) > 1.0 for u in uniques):
                uniques.append(tr)
        ok6 = (unit == len(roots) and len(uniques) >= 2)
        rec("ComponentToWorld=0x1c0", "PASS" if ok6 else "FAIL",
            "quat unit %d/%d positioned samples %d distinct positions %d (co-located actors are normal)"
            % (unit, len(roots), len(positioned), len(uniques)))

    # ---- 7. Camera POV=0xea0 (numeric sentinel) ----
    pov_data = None
    if not ok4:
        rec("Camera POV=0xea0", "SKIP", "prior step FAIL, skipped")
    elif pcm_inst is None:
        rec("Camera POV=0xea0", "FAIL", "No PlayerCameraManager family instance")
    else:
        pov_data = read_pov(p, pcm_inst + POV_EXPECT)
        if pov_data is None:
            rec("Camera POV=0xea0", "FAIL",
                "POV@+0x%x read failed/out of range (instance 0x%x)" % (POV_EXPECT, pcm_inst))
        else:
            pos, rot, fov = pov_data
            ok7 = (1.0 < fov < 179.0 and abs(rot[1]) <= 190.0
                   and all(abs(v) <= DOMAIN for v in pos)
                   and any(abs(v) > 1.0 for v in pos))
            rec("Camera POV=0xea0", "PASS" if ok7 else "FAIL",
                "pos=%s rot=%s fov=%.1f"
                % ([round(v, 1) for v in pos], [round(v, 1) for v in rot], fov))

    # ---- 8. POV mirror isomorphism (LastFrame cached copy, dynamic scan) ----
    if pov_data is None:
        rec("POV mirror isomorphism", "SKIP", "no valid POV from prior step, skipped")
    else:
        pos_ref, _, fov_ref = pov_data
        hits = []
        for off in range(MIRROR_SCAN[0], MIRROR_SCAN[1], 4):
            d = read_pov(p, pcm_inst + off)
            if d is None:
                continue
            if abs(d[2] - fov_ref) <= 0.5 \
                    and max(abs(a - b) for a, b in zip(d[0], pos_ref)) <= 1000.0:
                hits.append(off)
        ok8 = len(hits) >= 2
        rec("POV mirror isomorphism", "PASS" if ok8 else "FAIL",
            "Mirror hits %s (baseline 0x%x/0x%x) ⇒ POV struct aligned%s"
            % ([hex(o) for o in hits], MIRROR_BASELINE[0], MIRROR_BASELINE[1],
               "" if all(h in MIRROR_BASELINE for h in hits) else ", mirror baseline has drifted"))

    _summary(rows, t0)
    sys.exit(0 if all(s == "PASS" for _, s, _ in rows) else 1)


def _summary(rows, t0):
    print("-" * 78)
    for name, status, detail in rows:
        print("  %-4s %-24s %s" % (status, name, detail))
    npass = sum(1 for _, s, _ in rows if s == "PASS")
    fails = [n for n, s, _ in rows if s != "PASS"]
    print("Overall: %d/%d PASS, took %.1fs%s"
          % (npass, len(rows), time.time() - t0,
             "" if not fails else "  failed items: " + ", ".join(fails)))


if __name__ == "__main__":
    main()
