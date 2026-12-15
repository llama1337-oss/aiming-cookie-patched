# -*- coding: utf-8 -*-
"""names.py — externally resolve FName names (FNamePool traversal) and produce a class list.

Principle:
- UObject +0x18 = NamePrivate (FName: int32 index + int32 number)
- 4.23+ all names live in FNamePool: Entry = Blocks[index>>16] + (index&0xFFFF)*2
- Blocks[] is a pointer array in .data; adjacent blocks differ by 1<<GNameBlockBits (default 64KB) —
  scan .data with this ironclad signature to locate Blocks[], then resolve any index.
- UClass objects = objects "whose ClassPrivate equals the modal class pointer"; resolve a name for each UClass.

Usage: python names.py [--find keyword]   # by default prints the class list + classes containing the keyword
"""
import struct
import sys

import tp1 as t

GNAME_BLOCK_BITS_CANDIDATES = (16, 13, 14, 15)
SCAN_LO, SCAN_HI = 0x3800000, 0x5A8D000   # module tail (.data/.rdata region)


def read_class_name(p, blocks_addr, fname_idx):
    block_i = fname_idx >> 16
    off = (fname_idx & 0xFFFF) * 2
    if blocks_addr == BLOCK0_DIRECT:          # single-block degraded mode: only block0 is resolvable
        if block_i != 0:
            return None
        block = blocks_addr
    else:
        block = p.u64(blocks_addr + block_i * 8)
        if not block:
            return None
    return read_entry(p, block, off)


BLOCK0_DIRECT = "BLOCK0_DIRECT"


def read_entry(p, block, off):
    hdr_raw = p.read(block + off, 2)
    if not hdr_raw:
        return None
    h = struct.unpack("<H", hdr_raw)[0]
    wide = h & 1
    ln = (h >> 6) & 0x3FF
    if ln <= 0 or ln > 96:
        return None
    raw = p.read(block + off + 2, ln + (ln + 1))  # read a bit extra
    if not raw:
        return None
    if wide:
        try:
            return raw[: ln * 2].decode("utf-16-le", errors="replace")
        except Exception:
            return None
    try:
        s = raw[:ln].decode("ascii")
    except Exception:
        return None
    return s if all(32 <= ord(c) < 127 for c in s) else None


# [fix 2026-10-04] Block pointer lower bound: the old 1TB (0x10000000000) was a machine-dependent heuristic, not a guarantee —
# on machines where FName blocks sit below 1TB (case 1004 4080) every candidate was wrongly rejected. 64KB alignment
# (VirtualAlloc granularity) + module image exclusion + full None/four-chain verification is enough to filter garbage.
BLOCK_PTR_MIN = 0x10000


def is_block_ptr(p, v):
    return BLOCK_PTR_MIN < v < 0x7FFFFFFFFFFF and (v & 0xFFFF) == 0 \
        and not (p.base <= v < p.base + SCAN_HI)


def _block_ptr_gates(p, v):
    """Per-gate verdict text for is_block_ptr (diagnosis logging only; criteria must stay consistent with is_block_ptr)."""
    return "lower(>0x%x)=%s upper=%s 64KB-aligned=%s non-module=%s" % (
        BLOCK_PTR_MIN, BLOCK_PTR_MIN < v, v < 0x7FFFFFFFFFFF,
        (v & 0xFFFF) == 0, not (p.base <= v < p.base + SCAN_HI))


# FName index = 2-byte slot number within the block, distinct from EName enum values: None occupies slots 0-2,
# hence ByteProperty=3, IntProperty=10, BoolProperty=17, FloatProperty=24
_FNAME_CHAIN = ((3, "ByteProperty"), (10, "IntProperty"),
                (17, "BoolProperty"), (24, "FloatProperty"))


def _check_fname_chain(p, v0):
    """Four-property chain verification starting from Blocks[0]; returns [(expect, got)]."""
    return [(expect, read_entry(p, v0, idx * 2)) for idx, expect in _FNAME_CHAIN]


def find_blocks_at(p, rva):
    """[fix 2026-10-04] Table-driven direct read: rva_blocks_expect in offsets.json is exactly
    the Blocks[0] slot RVA that find_blocks looks for (output of a verified scan on the same sha256 binary;
    the RVA is an offset within the module image, machine-independent). After the direct read, reuse exactly the same
    verification criteria as find_blocks (Blocks[0]='None' + four-property chain); 2-byte small reads also avoid 4MB chunked
    RPM jitter. Returns None if verification fails — the table value may false-negative due to a transient small-read failure, so the caller must
    fall back to scanning; it cannot be a one-vote veto. On success returns [(rva, run_len, bits)], isomorphic to find_blocks."""
    print("[names] table direct read Blocks @ RVA 0x%x (rva_blocks_expect)" % rva)
    v0 = p.u64(p.base + rva)
    if not v0:
        print("[names] table direct read failed: no pointer readable at this RVA (stale table value/transient read failure)")
        return None
    if not is_block_ptr(p, v0):
        print("[names] table direct read failed: Blocks[0]=0x%x not a block pointer (%s)"
              % (v0, _block_ptr_gates(p, v0)))
        return None
    e0 = read_entry(p, v0, 0)
    if e0 != "None":
        print("[names] table direct read failed: Blocks[0]=0x%x first entry=%r ≠ 'None'" % (v0, e0))
        return None
    chain = _check_fname_chain(p, v0)
    ok = sum(1 for expect, got in chain if got == expect)
    if ok != 4:
        detail = " ".join("%s=%r" % (e, g) for e, g in chain if g != e)
        print("[names] table direct read failed: 'None' passed, chains %d/4 (%s)" % (ok, detail))
        return None
    # run length: count consecutive block pointers along the table (stop at null/bad pointer/read failure; capped at 2^16 = table capacity)
    run_len = 1
    while run_len < 0x10000:
        v = p.u64(p.base + rva + run_len * 8)
        if v is None or not is_block_ptr(p, v):
            break
        run_len += 1
    print("[names] table direct read hit! Blocks[0] slot RVA = 0x%x (chain length %d)" % (rva, run_len))
    return [(rva, run_len, 16)]


def find_blocks_table_first(p):
    """[fix 2026-10-04] Table-driven-first Blocks location (shared by camera_probe/target_poll2 calibration):
    table direct read (skipped when t.RVA_BLOCKS_EXPECT is None) → verification fails → fall back to find_blocks
    scan → if that fails too, return [] (caller raises). Table value may transiently false-negative; it cannot veto the scan."""
    if t.RVA_BLOCKS_EXPECT:
        cands = find_blocks_at(p, t.RVA_BLOCKS_EXPECT)
        if cands:
            return cands
    return find_blocks(p)


def find_blocks(p):
    """Locate FNamePool.Entries.Blocks (a pointer array in .data):
    - entries are all 64KB-aligned heap pointers (VirtualAlloc granularity), ≥3 consecutive;
    - the block pointed to by Blocks[0] must start with index0='None' (len=4, non-wide; note the header contains a 5-bit probe hash);
    - chain verification index1..4 = ByteProperty/IntProperty/BoolProperty/ObjectProperty.
    [fix 2026-10-04] ① is_block_ptr lower bound 1TB→0x10000 (BLOCK_PTR_MIN, machine-dependent
    heuristic relaxed; garbage filtered by 64KB alignment + module exclusion + full chain verification); ② candidates no longer truncated to the first
    12 — with the relaxed bound, low-address garbage chains sort before real candidates by ascending RVA, and truncation could
    push the real one out of the top 12 (window ~35MB, runs on the order of dozens, full verification cost negligible); ③ one
    diagnosis log line per gate (candidate pointer value + per-gate verdict), so a failure bundle pins the cause in one line."""
    runs = []
    chunk = 4 * 1024 * 1024
    overlap = 64
    for lo in range(SCAN_LO, SCAN_HI, chunk - overlap):
        blob = p.read(p.base + lo, min(chunk, SCAN_HI - lo))
        if not blob:
            print("[names] scan window RVA 0x%x..0x%x read failed, skipping (RPM jitter/unmapped)"
                  % (lo, lo + chunk))
            continue
        n = len(blob) // 8
        if n < 4:
            continue
        vals = struct.unpack_from("<%dQ" % n, blob, 0)
        i = 0
        while i < n - 3:
            if is_block_ptr(p, vals[i]) and is_block_ptr(p, vals[i + 1]) \
                    and is_block_ptr(p, vals[i + 2]):
                j = i
                while j < n and is_block_ptr(p, vals[j]):
                    j += 1
                if j - i >= 3:
                    runs.append((lo + i * 8, j - i))
                i = j
            else:
                i += 1
    print("[names] 64KB-aligned heap pointer chain candidates: %d" % len(runs))

    for rva, run_len in runs:
        v0 = p.u64(p.base + rva)
        if not v0:
            print("[names] candidate @ RVA 0x%x: no pointer readable at Blocks[0] slot, rejected" % rva)
            continue
        e0 = read_entry(p, v0, 0)
        if e0 != "None":
            print("[names] candidate @ RVA 0x%x: v0=0x%x first entry=%r ≠ 'None', rejected"
                  % (rva, v0, e0))
            continue
        chain = _check_fname_chain(p, v0)
        ok = sum(1 for expect, got in chain if got == expect)
        detail = " ".join("%s=%r" % (e, g) for e, g in chain if g != e)
        print("[names] candidate Blocks @ RVA 0x%x: v0=0x%x 'None'=%r chain %d/4%s"
              % (rva, v0, e0, ok, (" (" + detail + ")") if ok < 4 else ""))
        if ok == 4:
            print("[names] hit! Blocks[0] slot RVA = 0x%x (chain length %d)" % (rva, run_len))
            return [(rva, run_len, 16)]
    return []


def main():
    keyword = ""
    if "--find" in sys.argv:
        keyword = sys.argv[sys.argv.index("--find") + 1].lower()
    pid = t.find_pid()
    if not pid:
        print("!! game not running"); sys.exit(2)
    p = t.Proc(pid)
    print("[proc] pid=%d base=0x%x" % (pid, p.base))

    cands = find_blocks(p)
    print("[names] Blocks[] candidates (addr, run, bits):", [(hex(a + p.base), r, b) for a, r, b in cands][:8])
    if not cands:
        print("!! FNamePool Blocks chain not found"); sys.exit(3)

    # Verify each candidate: resolve a few object names, pick the one with the highest "readable name ratio"
    items, nume = t.parse_object_array(p)
    probes = []
    for obj in items():
        if not obj:
            continue
        idx = p.i32(obj + 0x18)
        if idx and idx < (1 << 22):
            probes.append(idx)
        if len(probes) >= 200:
            break
    best = None
    for addr, run, bits in cands:
        ok = sum(1 for i in probes if read_class_name(p, p.base + addr, i))
        ratio = ok / max(1, len(probes))
        if best is None or ratio > best[0]:
            best = (ratio, addr, run, bits)
    ratio, blocks_addr, run, bits = best
    print("[names] selected Blocks @ RVA 0x%x (run=%d, %dKB blocks, probe readable rate %.0f%%)"
          % (blocks_addr, run, 1 << bits >> 10, ratio * 100))
    if ratio < 0.6:
        print("!! readable rate too low, candidate suspicious"); sys.exit(4)
    blocks_rt = p.base + blocks_addr

    # Full stats: instance count per class pointer
    objects_by_class = {}
    seen = 0
    for obj in items():
        seen += 1
        if not obj:
            continue
        cls = p.u64(obj + 0x10)
        if cls:
            objects_by_class[cls] = objects_by_class.get(cls, 0) + 1

    # Metaclass: UClass::StaticClass self-references (ClassPrivate==itself) and is pointed to by every UClass
    meta = None
    meta_best = -1
    for cls_ptr, cnt in objects_by_class.items():
        if p.u64(cls_ptr + 0x10) == cls_ptr and cnt > meta_best:
            meta, meta_best = cls_ptr, cnt
    print("[names] %d objects total; UClass metaclass pointer=0x%x (inst=%d)" % (seen, meta, meta_best))

    classes = []
    for cls_ptr, cnt in objects_by_class.items():
        if cls_ptr == meta:
            continue
        if p.u64(cls_ptr + 0x10) != meta:
            continue
        fi = p.i32(cls_ptr + 0x18)
        num = p.i32(cls_ptr + 0x1C)
        name = read_class_name(p, blocks_rt, fi) if fi else None
        if name:
            classes.append((name, num, cls_ptr, cnt))
    classes.sort(key=lambda c: -c[3])
    print("[names] %d named classes; instance count Top20:" % len(classes))
    for name, num, ptr, cnt in classes[:20]:
        print("    %-44s inst=%-6d class=0x%x" % (name, cnt, ptr))
    if keyword:
        print("[names] Classes whose name contains %r:" % keyword)
        for name, num, ptr, cnt in classes:
            if keyword in name.lower():
                print("    %-44s inst=%-6d class=0x%x" % (name, cnt, ptr))


if __name__ == "__main__":
    main()
