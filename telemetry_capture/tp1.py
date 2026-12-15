# -*- coding: utf-8 -*-
"""target_poll.py — Pure external ReadProcessMemory reading of KovaaK's target telemetry (zero injection, zero crash risk).

Usage (while the game scenario is running, at any time):
    ~/AppData/Local/Programs/Python/Python39/python target_poll.py --calibrate   # one-time self-calibration, prints offsets
    ~/AppData/Local/Programs/Python/Python39/python target_poll.py --run         # sample targets at 50Hz → target_poll_out.jsonl
    ~/AppData/Local/Programs/Python/Python39/python target_poll.py --run --hz 100

How it works: uses the static RVAs left by the UE4SS scan (see ../ue4ss/scan_facts.md) + the runtime module base address
to locate GUObjectArray and each UClass slot; enumerates the object array to find ATheMetaTrainerTarget instances;
the RootComponent offset and ComponentToWorld offset are self-calibrated at runtime using strong signatures
(RootComponent: points to an object with class==USceneComponent; FTransform: unit quaternion + finite translation).
"""
import ctypes
import ctypes.wintypes as wt
import json
import os
import struct
import sys
import time
import weakref

import offset_resolver as orr

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
psapi = ctypes.WinDLL("psapi", use_last_error=True)
k32.OpenProcess.restype = wt.HANDLE
k32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
k32.CloseHandle.argtypes = [wt.HANDLE]
rpm = k32.ReadProcessMemory
rpm.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.c_void_p,
                ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
rpm.restype = wt.BOOL
psapi.EnumProcessModulesEx.argtypes = [wt.HANDLE, ctypes.POINTER(wt.HMODULE), wt.DWORD,
                                       ctypes.POINTER(wt.DWORD), wt.DWORD]
psapi.GetModuleFileNameExW.argtypes = [wt.HANDLE, wt.HMODULE, wt.LPWSTR, wt.DWORD]
k32.CreateToolhelp32Snapshot.restype = wt.HANDLE
k32.CreateToolhelp32Snapshot.argtypes = [wt.DWORD, wt.DWORD]

PROCESS_ALL_ACCESS = 0x1F0FFF
# [fix root issue B 2026-10-06] Read-only mask: OpenProcess requests only QUERY_INFORMATION|VM_READ.
# All reads in this file go through ReadProcessMemory/module enumeration (zero memory writes), so minimal rights suffice;
# PROCESS_ALL_ACCESS is too broad and gets denied in the wild by antivirus/restricted tokens (err=5) → trajectory entirely empty.
# Must use full QUERY_INFORMATION, not QUERY_LIMITED_INFORMATION: _module_base
# depends on EnumProcessModulesEx/GetModuleFileNameExW (docs require full query rights);
# consistent with the read-only Proc precedent in reoffset.py (empirically verified to work).
ACCESS_RO = 0x0400 | 0x0010
TH32CS_SNAPPROCESS = 0x2
TARGET_EXE = "FPSAimTrainer-Win64-Shipping.exe"

# ---- Static facts (analysis/ue4ss/scan_facts.md, permanently valid for the old build copy) ----
# [v3 2026-09-01] RVA_* are no longer hardcoded to one version: at runtime the table is selected from offsets.json by target exe sha256
# (apply_offsets overwrites the globals below; unknown version fails fast). The literals below are only fallback initial values for the old version.
RVA_GUOBJECTARRAY = 0x53B4508
RVA_SLOTTARGET = 0x506FBC8        # ATheMetaTrainerTarget::StaticClass slot (sizeof=0x5e0)
RVA_SLOTS_SCENE = 0x51286A8       # USceneComponent::StaticClass slot (sizeof=0x200)

OFFSETS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "offsets.json")


def apply_offsets(exe_path, proc=None, *, rescan=False):
    """[v4 2026-09-12] Four-level offset table resolution chain: bundled table → user cache → cloud table → runtime self-locate.
    Whole chain unavailable → RuntimeError (fail-fast, never guess offsets). Chain implementation in offset_resolver.py,
    adaptive layer described in RUNBOOK_OFFSETS.md §9. Returns the full sha256."""
    global RVA_GUOBJECTARRAY, RVA_SLOTTARGET, RVA_SLOTS_SCENE, RVA_BLOCKS_EXPECT
    digest, ent, source = orr.resolve(exe_path, proc=proc, rescan=rescan)
    RVA_GUOBJECTARRAY = int(ent["rva_guobjectarray"], 16)
    slot_t = ent.get("rva_slot_target")
    slot_s = ent.get("rva_slot_scene")
    RVA_SLOTTARGET = int(slot_t, 16) if slot_t else None
    RVA_SLOTS_SCENE = int(slot_s, 16) if slot_s else None
    RVA_BLOCKS_EXPECT = int(ent["rva_blocks_expect"], 16) if ent.get("rva_blocks_expect") else None
    print("[offsets] version(%s): %s\n[offsets] GUObjectArray=0x%x SlotTarget=%s SlotScene=%s"
          % (source, ent.get("label", digest[:16]), RVA_GUOBJECTARRAY,
             ("0x%x" % RVA_SLOTTARGET) if RVA_SLOTTARGET else "missing (only for diagnosis calibration, does not affect recording)",
             ("0x%x" % RVA_SLOTS_SCENE) if RVA_SLOTS_SCENE else "missing (only for diagnosis calibration, does not affect recording)"))
    return digest


RVA_BLOCKS_EXPECT = None   # Expected RVA of FNamePool.Blocks (filled by apply_offsets; None = no cross-check)

# Fallback output path: after packaging, the script dir is read-only MEIPASS and writing there fails; the product path always passes
# --out-dir, only manual diagnosis uses the fallback, which goes to the current working directory.
OUT_PATH = os.path.join(os.getcwd(), "target_poll_out.jsonl")


class Proc:
    def __init__(self, pid, access_mask=ACCESS_RO, *, rescan=False):
        self.pid = pid
        self.h = k32.OpenProcess(access_mask, False, pid)
        if not self.h:
            err = ctypes.get_last_error()
            # [fix root issue B 2026-10-06] Stable cause code (machine-readable attribution in server diagnosis bundle):
            # err=5 Access Denied → open_process_denied; otherwise → open_process_failed.
            cause = "open_process_denied" if err == 5 else "open_process_failed"
            raise OSError(
                "OpenProcess(%d) failed err=%d cause=%s" % (pid, err, cause))
        weakref.finalize(self, k32.CloseHandle, self.h)
        self.base = self._module_base()
        self.module_path = self._module_path
        apply_offsets(self.module_path, proc=self, rescan=rescan)

    def _module_base(self):
        need = wt.DWORD(0)
        psapi.EnumProcessModulesEx(self.h, None, 0, ctypes.byref(need), 0x03)
        count = need.value // ctypes.sizeof(wt.HMODULE)
        arr = (wt.HMODULE * count)()
        got = wt.DWORD(0)
        if not psapi.EnumProcessModulesEx(self.h, arr, ctypes.sizeof(arr), ctypes.byref(got), 0x03):
            raise OSError("EnumProcessModulesEx failed")
        name = ctypes.create_unicode_buffer(512)
        for i in range(got.value // ctypes.sizeof(wt.HMODULE)):
            psapi.GetModuleFileNameExW(self.h, arr[i], name, 512)
            if os.path.basename(name.value).lower() == TARGET_EXE.lower():
                self._module_path = name.value
                return ctypes.cast(arr[i], ctypes.c_void_p).value
        raise OSError("module %s not found" % TARGET_EXE)

    def read(self, addr, n):
        buf = ctypes.create_string_buffer(n)
        got = ctypes.c_size_t(0)
        if not rpm(self.h, ctypes.c_void_p(addr), buf, n, ctypes.byref(got)):
            return None
        return buf.raw[:got.value]

    def u8(self, a):  d = self.read(a, 1);  return d[0] if d else None
    def u32(self, a): d = self.read(a, 4);  return struct.unpack("<I", d)[0] if d else None
    def i32(self, a): d = self.read(a, 4);  return struct.unpack("<i", d)[0] if d else None
    def u64(self, a): d = self.read(a, 8);  return struct.unpack("<Q", d)[0] if d else None
    def f32(self, a): d = self.read(a, 4);  return struct.unpack("<f", d)[0] if d else None


def find_pid():
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)

    class PE(ctypes.Structure):
        _fields_ = [("dwSize", wt.DWORD), ("cntUsage", wt.DWORD), ("th32ProcessID", wt.DWORD),
                    ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)), ("th32ModuleID", wt.DWORD),
                    ("cntThreads", wt.DWORD), ("th32ParentProcessID", wt.DWORD),
                    ("pcPriClassBase", ctypes.c_long), ("dwFlags", wt.DWORD),
                    ("szExeFile", wt.WCHAR * 260)]
    e = PE(); e.dwSize = ctypes.sizeof(e)
    pid = None
    if k32.Process32FirstW(snap, ctypes.byref(e)):
        while True:
            if e.szExeFile == TARGET_EXE:
                pid = e.th32ProcessID
                break
            if not k32.Process32NextW(snap, ctypes.byref(e)):
                break
    k32.CloseHandle(snap)
    return pid


def readable_range(p, addr, n=8):
    """Coarse check: address is non-null and n bytes can be read from it."""
    return addr and p.read(addr, n) is not None


def current_object_array(p):
    layout = getattr(p, "object_array", None)
    if layout is None:
        layout = orr.detect_object_array(p, p.base + RVA_GUOBJECTARRAY)
        p.object_array = layout
    return layout


def chunk_layout(p):
    layout = current_object_array(p)
    return layout.chunks, layout.per_chunk, layout.stride, layout.count


def make_item_addr(p):
    layout = current_object_array(p)

    def item_addr(idx):
        chunk = p.u64(layout.chunks + idx // layout.per_chunk * 8)
        return chunk + idx % layout.per_chunk * layout.stride

    return item_addr


def parse_object_array(p):
    layout = orr.detect_object_array(p, p.base + RVA_GUOBJECTARRAY)
    p.object_array = layout
    print("[calib] GUObjectArray header=0x%x chunklist=0x%x item_stride=0x%x objects=%d"
          % (layout.header, layout.chunks, layout.stride, layout.count))
    return lambda: layout.objects(p), layout.count


# ---------------- Class identification + offset self-calibration ----------------

def read_class(p, obj):
    return p.u64(obj + 0x10)  # UObject::ClassPrivate (4.26)


def calibrate(p, items, nume):
    if not RVA_SLOTTARGET or not RVA_SLOTS_SCENE:
        raise RuntimeError("StaticClass slot RVA missing (the adaptive table only contains GUObjectArray, which recording requires; "
                           "class slots are only for diagnosis/calibration; re-fetch per RUNBOOK_OFFSETS.md §3 and register to restore)")
    slot_t = p.u64(p.base + RVA_SLOTTARGET)
    slot_s = p.u64(p.base + RVA_SLOTS_SCENE)
    if not readable_range(p, slot_t, 0x30) or not readable_range(p, slot_s, 0x30):
        raise RuntimeError("StaticClass slot unreadable (it should have a value even at the main menu; check RVA/base address)")
    print("[calib] UClass(ATheMetaTrainerTarget)=0x%x  UClass(USceneComponent)=0x%x"
          % (slot_t, slot_s))

    # Enumerate all objects (new objects are at the array tail, so a full scan is required)
    targets = []
    seen = 0
    for obj in items():
        seen += 1
        if obj:
            cls = read_class(p, obj)  # returns None if unreadable
            if cls == slot_t:
                targets.append(obj)
    print("[calib] scanned=%d, target_instances=%d" % (seen, len(targets)))
    if not targets:
        print("!! No target instances in the current scenario (enter a training scenario, then run --calibrate again)")
        return None

    # RootComponent offset: a pointer at some offset on the target object whose class == USceneComponent
    root_off = None
    for off in range(0x80, 0x240, 8):
        ok = 0
        for t in targets[:16]:
            ptr = p.u64(t + off)
            if ptr and readable_range(p, ptr, 0x30) and read_class(p, ptr) == slot_s:
                ok += 1
        if ok == min(16, len(targets)):
            root_off = off
            break
    if root_off is None:
        raise RuntimeError("RootComponent offset not calibrated")
    print("[calib] RootComponent offset = 0x%x" % root_off)

    # ComponentToWorld (world transform FTransform) offset: unit-quaternion signature on the scene component
    comp = p.u64(targets[0] + root_off)
    xform_off = None
    for off in range(0x40, 0x400, 4):
        q = [p.f32(comp + off + i * 4) for i in range(4)]
        if any(v is None or abs(v) > 1e6 for v in q):
            continue
        n2 = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]
        if 0.98 < n2 < 1.02 and abs(q[3]) < 1.0:  # unit quaternion (x,y,z,w)
            tr = [p.f32(comp + off + 16 + i * 4) for i in range(3)]
            if all(v is not None and abs(v) < 1e9 for v in tr) and any(abs(v) > 1e-3 for v in tr):
                xform_off = off
                break
    if xform_off is None:
        raise RuntimeError("ComponentToWorld offset not calibrated")
    print("[calib] ComponentToWorld offset = 0x%x (q@+0, t@+0x10)" % xform_off)

    # Multi-instance position consistency sampling (only meaningful with moving targets; print only, not enforced)
    sample = {}
    for t in targets[:12]:
        comp2 = p.u64(t + root_off)
        if not comp2:
            continue
        pos = [p.f32(comp2 + xform_off + 16 + i * 4) for i in range(3)]
        sample[t] = pos
    print("[calib] sample positions:")
    for t, pos in list(sample.items())[:6]:
        print("    obj=0x%x pos=%s" % (t, ["%.1f" % v for v in pos]))
    return {"root_off": root_off, "xform_off": xform_off,
            "class_target": slot_t, "class_scene": slot_s}


def run(p, items, cal, hz):
    root_off, xo = cal["root_off"], cal["xform_off"]
    dt = 1.0 / hz
    print("[run] sampling %dHz → %s (Ctrl+C to stop)" % (hz, OUT_PATH))
    f = open(OUT_PATH, "a", encoding="utf-8")
    t0 = time.time()
    n = 0
    try:
        while True:
            now = time.time() - t0
            arr = []
            for obj in items():
                if obj and readable_range(p, obj, 0x30):
                    if read_class(p, obj) == cal["class_target"]:
                        comp = p.u64(obj + root_off)
                        if comp:
                            pos = [p.f32(comp + xo + 16 + i * 4) for i in range(3)]
                            if all(v is not None for v in pos):
                                arr.append([obj, pos[0], pos[1], pos[2]])
            f.write(json.dumps({"ev": "frame", "t": round(now, 4), "targets": arr}) + "\n")
            n += 1
            if n % hz == 0:
                f.flush()
                print("    t=%6.1fs targets=%d" % (now, len(arr)))
            time.sleep(dt)
    except KeyboardInterrupt:
        pass
    finally:
        f.flush(); f.close()
        print("[run] Finished, %d frames written to %s" % (n, OUT_PATH))


def main():
    mode = "--calibrate"
    hz = 50
    args = sys.argv[1:]
    if "--run" in args:
        mode = "--run"
    if "--hz" in args:
        hz = int(args[args.index("--hz") + 1])
    pid = find_pid()
    if not pid:
        print("!! Game copy is not running (launch the Shipping exe first)"); sys.exit(2)
    p = Proc(pid)
    print("[proc] pid=%d base=0x%x" % (pid, p.base))
    items, nume = parse_object_array(p)
    cal = calibrate(p, items, nume)
    if mode == "--run" and cal:
        run(p, items, cal, hz)


if __name__ == "__main__":
    main()
