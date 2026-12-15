# -*- coding: utf-8 -*-
"""test_poll_perf.py — offline speed-up self-test for target_poll2.py (no game needs to be running).

Approach: use an in-memory fake process (duck-types tp1.Proc's read interface: read/u8/u32/i32/u64/f32,
with the same 'return None when unreadable' semantics) to build synthetic memory with a GUObjectArray layout; the output of calibrate()
cal is assembled by hand (the calibration phase depends on FNamePool, is not part of the "sampling loop", and is out of mock scope),
then call the real target_poll2.run() sampling loop — including hybrid wait scheduling, background diff/rescan threads,
serial removal, and 12B batched translation reads — run for ~10 seconds, and assert:

  ① frame rate ≥200Hz (run at nominal 220Hz, leaving 10% margin to prove "200Hz+")
  ② output schema is byte-for-byte compatible with the existing format (clock_map + frame lines, json.dumps round-trips identically;
     target line contents match the synthetic memory ground truth, including new targets discovered dynamically at runtime)
  ③ background rescan/diff does not block sampling (20k-slot rescan and diff seeding finish during sampling, no long dt stalls)

Interruption: the fake process raises KeyboardInterrupt the first time the sampler thread reads memory after RUN_SECS,
reusing run()'s native Ctrl+C exit path to finalize cleanly (same exit semantics as production).

Usage: python test_poll_perf.py
"""
import bisect
import json
import os
import struct
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import tp1 as t             # noqa: E402
import target_poll2 as tp2  # noqa: E402

HZ = 220            # nominal 220Hz, assert ≥200Hz (10% margin)
RUN_SECS = 10.2     # sampler thread gets KeyboardInterrupt on its first memory read after this time
NUM_ITEMS = 20000   # object array slot count: gives diff seeding/rescan a realistic workload (~0.5MB/pass)
BASE = 0x7FF600000000
HUD_CLS = 0xAAAA0001
NEUTRAL_CLS = 0xBBBB0002
CHUNK = BASE + 0x200000
NEW_OWNER = BASE + 0x304000
NEW_COMP = BASE + 0x404000
NEW_XYZ = (1960.5, 1320.0, 855.0)


def f32(v):
    """Value under float32 semantics (sampling reads back f32, expected values must be compared in the same domain)."""
    return struct.unpack("<f", struct.pack("<f", v))[0]


class FakeProc:
    """In-memory fake process: sparse segment table + the same read interface semantics as tp1.Proc. A lock protects the segment table
    (diff/rescan/mutator threads access it concurrently with the sampler thread)."""

    def __init__(self):
        self.base = BASE
        self.t0 = time.time()
        self.sampler_ident = None
        self.lock = threading.Lock()
        self.segs = []    # [(start, bytes)] sorted by start, non-overlapping
        self.starts = []

    def _put(self, addr, data):
        i = bisect.bisect_left(self.starts, addr)
        self.starts.insert(i, addr)
        self.segs.insert(i, (addr, bytes(data)))

    def w(self, addr, data):          # new segment (for new objects appearing dynamically at runtime)
        with self.lock:
            self._put(addr, data)

    def w_mut(self, addr, data):      # rewrite bytes in place within an existing segment (simulates game memory writes)
        with self.lock:
            i = bisect.bisect_right(self.starts, addr) - 1
            assert i >= 0, hex(addr)
            s0, b = self.segs[i]
            assert s0 <= addr and addr + len(data) <= s0 + len(b), hex(addr)
            o = addr - s0
            self.segs[i] = (s0, b[:o] + bytes(data) + b[o + len(data):])

    def read(self, addr, n):
        if (self.sampler_ident == threading.get_ident()
                and time.time() - self.t0 > RUN_SECS):
            raise KeyboardInterrupt   # finalize via run()'s native Ctrl+C path
        with self.lock:
            i = bisect.bisect_right(self.starts, addr) - 1
            if i < 0:
                return None
            s0, b = self.segs[i]
            if s0 <= addr and addr + n <= s0 + len(b):
                o = addr - s0
                return b[o:o + n]
        return None

    def u8(self, a):  d = self.read(a, 1);  return d[0] if d else None
    def u32(self, a): d = self.read(a, 4);  return struct.unpack("<I", d)[0] if d else None
    def i32(self, a): d = self.read(a, 4);  return struct.unpack("<i", d)[0] if d else None
    def u64(self, a): d = self.read(a, 8);  return struct.unpack("<Q", d)[0] if d else None
    def f32(self, a): d = self.read(a, 4);  return struct.unpack("<f", d)[0] if d else None


def build_world(p):
    """Lay out the GUObjectArray header + object array chunk + 3 sampled target actors/components.
    Layout detection goes through the real tp1.chunk_layout / tp1.make_item_addr (parsed on fake memory)."""
    guoa = p.base + t.RVA_GUOBJECTARRAY
    chunklist = p.base + 0x100000
    # chunk_layout interprets from guoa+0x10: chunkptr@+0x10, maxe@+0x20, nume@+0x24,
    # maxc@+0x28, numc@+0x2C — the +0x24/+0x2C that read_num reads share these addresses (production code semantics)
    hdr = bytearray(0x30)
    struct.pack_into("<Q", hdr, 0x10, chunklist)
    struct.pack_into("<i", hdr, 0x20, 65536)      # maxe → per_chunk=65536
    struct.pack_into("<i", hdr, 0x24, NUM_ITEMS)  # nume
    struct.pack_into("<i", hdr, 0x28, 1)          # maxc
    struct.pack_into("<i", hdr, 0x2C, 1)          # numc
    p.w(guoa, hdr)
    p.w(chunklist, struct.pack("<Q", CHUNK))

    blob = bytearray(NUM_ITEMS * 0x18)            # item stride 0x18

    def slot(i, ptr, serial):
        struct.pack_into("<Q", blob, i * 0x18, ptr)
        struct.pack_into("<I", blob, i * 0x18 + 0x10, serial)

    # owner/comp segments are 0x140/0x200 bytes long, spaced 0x1000 apart to keep segments non-overlapping
    owners = [BASE + 0x301000, BASE + 0x302000, BASE + 0x303000]
    comps = [BASE + 0x401000, BASE + 0x402000, BASE + 0x403000]
    coords = [(1953.7, 1313.2, 850.2), (1954.7, 1315.2, 853.2),
              (1955.7, 1317.2, 856.2)]
    for k, (ow, cp, xyz) in enumerate(zip(owners, comps, coords)):
        slot(10 + k, ow, 100 + k)
        actor = bytearray(0x140)                  # actor: +0x10 class, +0x130 RootComponent
        struct.pack_into("<Q", actor, 0x10, NEUTRAL_CLS)
        struct.pack_into("<Q", actor, 0x130, cp)
        p.w(ow, actor)
        comp = bytearray(0x200)                   # RootComponent: +0x1c0 FTransform
        struct.pack_into("<4f", comp, 0x1c0, 0.0, 0.0, 0.0, 1.0)  # quat
        struct.pack_into("<3f", comp, 0x1c0 + 16, *xyz)           # translation
        p.w(cp, comp)
    for i in range(NUM_ITEMS):                    # remaining slots: ptr but no segment (class read → None)
        if 10 <= i < 13:
            continue
        obj = BASE + 0x1000000 + i * 0x100
        slot(i, obj, 7)
        if i < 64:
            p.w(obj, bytes(0x30))  # Keep the layout calibration sample readable.
    p.w(CHUNK, bytes(blob))

    item_addr = t.make_item_addr(p)               # real layout parsing (fake memory)
    cal = {"targets": {10: owners[0], 11: owners[1], 12: owners[2]},
           "item_addr": item_addr,
           "root_off": 0x130, "xform_off": 0x1c0,
           "hud": HUD_CLS, "owner_classes": {}, "last_index": NUM_ITEMS,
           "tmt": None, "tmt_cdo": None,
           "blocks_rt": BASE + 0x700000,
           "hud_set": {HUD_CLS}, "family_roots": [], "family_set": set()}
    return cal, owners, coords


def mutate_later(p):
    """t≈4s: slot 5000 is replaced by a new TargetHudComponent (owner=new actor) —
    simulates a new target appearing mid-game, verifying the diff thread's real discovery path (HUD → OwnerPrivate)."""
    obj4 = BASE + 0x500400
    while time.time() - p.t0 < 4.0:
        time.sleep(0.05)
    hud = bytearray(0x30)                         # HUD component: class=HUD_CLS, owner=actor
    struct.pack_into("<Q", hud, 0x10, HUD_CLS)
    struct.pack_into("<Q", hud, 0x20, NEW_OWNER)
    actor = bytearray(0x140)
    struct.pack_into("<Q", actor, 0x10, NEUTRAL_CLS)
    struct.pack_into("<Q", actor, 0x130, NEW_COMP)
    comp = bytearray(0x200)
    struct.pack_into("<4f", comp, 0x1c0, 0.0, 0.0, 0.0, 1.0)
    struct.pack_into("<3f", comp, 0x1c0 + 16, *NEW_XYZ)
    # Order matters: write object segments before changing the slot (objects must be readable when the diff sees the new slot)
    p.w(obj4, hud)
    p.w(NEW_OWNER, actor)
    p.w(NEW_COMP, comp)
    p.w_mut(CHUNK + 5000 * 0x18, struct.pack("<Q", obj4))
    p.w_mut(CHUNK + 5000 * 0x18 + 0x10, struct.pack("<I", 88))


class _Capture:
    """Thread-safe stdout capture (run/diff/rescan threads all print)."""

    def __init__(self):
        self.buf = []
        self.lock = threading.Lock()

    def write(self, s):
        with self.lock:
            self.buf.append(s)

    def flush(self):
        pass

    def text(self):
        with self.lock:
            return "".join(self.buf)


def main():
    # time.time() granularity probe: on some Windows CPython builds time.time has coarse resolution (1/15.6ms),
    # which degrades dt statistics (the real recorder is equally limited); when coarse, only assert frame count/rate/content.
    probe = []
    pc_end = time.perf_counter() + 0.25
    while time.perf_counter() < pc_end:
        v = time.time()
        if not probe or v != probe[-1]:
            probe.append(v)
        time.sleep(0.001)
    dprobe = [b - a for a, b in zip(probe, probe[1:])]
    gran = min(dprobe) if dprobe else 1.0
    fine_clock = gran < 0.002
    print("[test] time.time granularity ≈ %.4f ms → %s"
          % (gran * 1e3, "dt stats valid" if fine_clock else "dt stats degraded, skipping dt assertions"))

    out_dir = tempfile.mkdtemp(prefix="poll_perf_")
    p = FakeProc()
    cal, owners, coords = build_world(p)
    # [flags 2026-10-05] world without flag fields: hp/dc always None (6-column entries)
    expect3 = [[owners[k], f32(coords[k][0]), f32(coords[k][1]), f32(coords[k][2]),
                None, None] for k in range(3)]
    expect4 = expect3 + [[NEW_OWNER, f32(NEW_XYZ[0]), f32(NEW_XYZ[1]),
                          f32(NEW_XYZ[2]), None, None]]

    cap = _Capture()
    result = {}
    old_stdout = sys.stdout
    sys.stdout = cap
    try:
        def sampler_body():
            p.sampler_ident = threading.get_ident()
            try:
                tp2.run(p, cal, HZ, False, out_dir)
            except BaseException as e:            # retrieve unexpected exceptions across threads
                result["err"] = e

        th = threading.Thread(target=sampler_body, name="sampler", daemon=True)
        th.start()
        mut = threading.Thread(target=mutate_later, args=(p,), name="mutator",
                               daemon=True)
        mut.start()
        th.join(timeout=RUN_SECS + 30)
    finally:
        sys.stdout = old_stdout

    assert "err" not in result, "sampling loop raised an unexpected exception: %r" % (result.get("err"),)
    assert not th.is_alive(), "sampler thread timed out without exiting"
    text = cap.text()

    def _fail(msg):
        raise AssertionError(msg + "\n---- output captured during sampling window ----\n" + text)

    if "[rescan] background pass done" not in text:
        _fail("rescan thread did not complete a pass within the sampling window")
    if "+new target(HUD)" not in text:
        _fail("diff thread did not discover the dynamic new target via chunk diff")
    if "aborting to wait for re-attach" in text or "pass failed" in text:
        _fail("background thread hit a failure/circuit breaker")

    out_files = [fn for fn in os.listdir(out_dir) if fn.endswith(".jsonl")]
    assert len(out_files) == 1, out_files
    path = os.path.join(out_dir, out_files[0])
    with open(path, encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    assert lines, "output is empty"

    # ---- ② schema: clock_map + per-frame byte-level check ----
    cm = json.loads(lines[0])
    assert cm["ev"] == "clock_map" and isinstance(cm["t"], float) and "note" in cm
    # [flags 2026-10-05] mock world has no reflection → flag_reflection=unavailable (honest degrade)
    assert cm.get("flag_reflection") == "unavailable"
    assert lines[0] == json.dumps(cm), "clock_map is not in json.dumps canonical form"
    frames = []
    for ln in lines[1:]:
        o = json.loads(ln)
        assert set(o) == {"ev", "t", "targets"}, "frame line key set mismatch: %r" % o
        assert o["ev"] == "frame"
        assert isinstance(o["t"], float)
        assert ln == json.dumps(o), "frame line not in json.dumps canonical form (byte-level incompatible)"
        for tg in o["targets"]:
            # [flags 2026-10-05] targets entries [ptr,x,y,z,hp,dc]; mock has no flag fields
            # → hp/dc are None (fall-back semantics; cleaner/merge only explicitly read e[0..3], so unaffected)
            assert len(tg) == 6, tg
            assert isinstance(tg[0], int) and not isinstance(tg[0], bool)
            for v in tg[1:4]:
                assert isinstance(v, float)
            assert tg[4] is None and tg[5] is None, tg
        frames.append(o)
    assert frames, "no frame lines"

    # ---- Content correctness: per-frame target sets match the synthetic memory ground truth; the switch to 4 targets happens exactly once ----
    n3 = sum(1 for fr in frames if fr["targets"] == expect3)
    n4 = sum(1 for fr in frames if fr["targets"] == expect4)
    assert n3 + n4 == len(frames), "frames that disagree with ground truth exist (misread!)"
    first4 = next(i for i, fr in enumerate(frames) if len(fr["targets"]) == 4)
    assert all(len(fr["targets"]) == 3 for fr in frames[:first4])
    assert all(len(fr["targets"]) == 4 for fr in frames[first4:])
    assert first4 >= 1 and len(frames) - first4 >= 100, (first4, len(frames))

    # ---- ① frame rate + ③ non-blocking ----
    ts = [fr["t"] for fr in frames]
    assert all(b >= a for a, b in zip(ts, ts[1:])), "t not monotonic"
    span = ts[-1] - ts[0]
    rate = (len(frames) - 1) / span
    print("[test] out=%s" % path)
    print("[test] frames=%d (3 targets %d frames + 4 targets %d frames) span=%.3fs"
          % (len(frames), n3, n4, span))
    print("[test] frame rate = %.1f Hz (nominal %dHz, assert ≥200Hz)" % (rate, HZ))
    assert len(frames) >= HZ * 9, "too few frames: %d" % len(frames)
    assert rate >= 200.0, "frame rate %.1fHz < 200Hz" % rate
    if fine_clock:
        d = sorted(b - a for a, b in zip(ts, ts[1:]))
        med, p95, mx = d[len(d) // 2], d[int(len(d) * 0.95)], d[-1]
        print("[test] dt median=%.3fms p95=%.3fms max=%.3fms"
              % (med * 1e3, p95 * 1e3, mx * 1e3))
        assert med <= 1.0 / 200 + 0.0005, "dt median %.3fms — tick rate below 200Hz" % (med * 1e3)
        assert p95 <= 1.0 / 200 + 0.0015, "dt p95 %.3fms" % (p95 * 1e3)
        assert mx <= 0.030, ("max frame stall %.1fms — diff/rescan suspected of blocking sampling"
                             % (mx * 1e3))
    print("[PASS] ① frame rate ≥200Hz ② schema byte-level compatible + content matches ground truth ③ rescan/diff non-blocking —— all passed")


if __name__ == "__main__":
    main()
