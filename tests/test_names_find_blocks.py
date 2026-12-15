# -*- coding: utf-8 -*-
"""Offline unit tests for names.find_blocks / find_blocks_at / is_block_ptr (mock Proc, no real process needed).

[fix 2026-10-04] Companion to the FNamePool table-driven fix (case 1004 4080) -- previously tests/ had
zero coverage of find_blocks/is_block_ptr. Coverage per review §5.2:
- is_block_ptr: positive case of low-address (<1TB) 64KB-aligned pointer (the shape wrongly rejected by the old 1TB lower bound);
  negative cases: high-bit garbage / unaligned / inside module range / too small;
- find_blocks_at: real table RVA (None + all four links intact) hits; fake table RVA (unreadable / non-block
  pointer / fake None / broken link) four negative states;
- find_blocks: low-address block pointer runs can be scanned (lower-bound relaxation regression); >12 garbage runs
  placed before the real one still hit (runs[:12] truncation removal regression);
- find_blocks_table_first: direct table read preferred / table false negative falls back to scan / no table value goes straight to scan;
- target_poll2 / camera_probe empty-cands guard: when find_blocks returns [], calibrate
  raises RuntimeError (clear error, goes through existing retry chain) instead of IndexError (the old zero-retry crash path).
"""
import os
import struct
import sys

import pytest

sys.path.insert(0, os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "telemetry_capture"))

import camera_probe as cp    # noqa: E402
import names as nm           # noqa: E402
import target_poll2 as tp2   # noqa: E402
import tp1 as t              # noqa: E402

BASE = 0x7FF600000000            # Module base address (typical Shipping load address)
LOW_HEAP = 0x0000000300000000    # Low-address heap below 1TB (case 1004 4080 shape), 64KB aligned
TABLE_RVA = 0x53C3350            # Real rva_blocks_expect from offsets.json for build 25582706
SCAN_CHUNK = 4 * 1024 * 1024      # Same chunking parameter as names.find_blocks
SCAN_OVERLAP = 64
GARBAGE_HEAP = 0x0000000400000000  # Low-address heap pointed to by garbage runs (content not 'None')
FAKE_HEAP = 0x0000000500000000     # Heap pointed to by fake table value (content not 'None', separate from real heap to avoid segment overlap)


class FakeProc:
    """Duck-typed tp1.Proc read interface: segmented memory, whole segment all-or-nothing (close to RPM semantics),
    unreadable returns None; u64/u32/i32/f32 same semantics as real Proc. Never touches any real process."""

    def __init__(self, base=BASE):
        self.base = base
        self.segs = []   # [(start_addr, bytearray)], searched in insertion order

    def add_seg(self, start, data):
        self.segs.append((start, bytearray(data)))

    def data_seg(self, start, size):
        """Get/create a writable data segment at start address start with length size (same segment reused, can be overwritten multiple times)."""
        for s, buf in self.segs:
            if s == start:
                return buf
        buf = bytearray(size)
        self.segs.append((start, buf))
        return buf

    def read(self, addr, n):
        if n <= 0:
            return b""
        for start, buf in self.segs:
            if start <= addr and addr + n <= start + len(buf):
                off = addr - start
                return bytes(buf[off:off + n])
        return None

    def u8(self, a):
        d = self.read(a, 1)
        return d[0] if d else None

    def u32(self, a):
        d = self.read(a, 4)
        return struct.unpack("<I", d)[0] if d else None

    def i32(self, a):
        d = self.read(a, 4)
        return struct.unpack("<i", d)[0] if d else None

    def u64(self, a):
        d = self.read(a, 8)
        return struct.unpack("<Q", d)[0] if d else None

    def f32(self, a):
        d = self.read(a, 4)
        return struct.unpack("<f", d)[0] if d else None


def fname_entry(name):
    """Encode a FNamePool narrow-char entry (header u16: wide bit0 + len<<6)."""
    b = name.encode("ascii")
    return struct.pack("<H", len(b) << 6) + b + b"\x00" * 2


def make_block0(names=None):
    """Valid Blocks[0]: 'None' + Byte/Int/Bool/Float four chains (names can override to create broken chains/fake None)."""
    slots = names if names is not None else {
        0: "None", 3: "ByteProperty", 10: "IntProperty",
        17: "BoolProperty", 24: "FloatProperty"}
    blk = bytearray(0x10000)
    for slot, name in slots.items():
        raw = fname_entry(name)
        blk[slot * 2:slot * 2 + len(raw)] = raw
    return bytes(blk)


def add_data_chunk(p, rva, writes):
    """Write writes {offset: bytes} into the 4MB scan chunk covering rva (whole chunk readable,
    otherwise FakeProc's all-or-nothing semantics make find_blocks skip the chunk; same chunk can be reused and overwritten multiple times)."""
    step = SCAN_CHUNK - SCAN_OVERLAP
    chunk_lo = nm.SCAN_LO + ((rva - nm.SCAN_LO) // step) * step
    size = min(SCAN_CHUNK, nm.SCAN_HI - chunk_lo)
    seg = p.data_seg(p.base + chunk_lo, size)
    for off, data in writes.items():
        rel = rva - chunk_lo + off
        seg[rel:rel + len(data)] = data


def add_heap_blocks(p, heap=LOW_HEAP, n=3, block0=None):
    """n contiguous 64KB blocks on a low-address heap; first block content configurable (default valid None + four chains)."""
    p.add_seg(heap, block0 if block0 is not None else make_block0())
    for i in range(1, n):
        p.add_seg(heap + i * 0x10000, b"\x00" * 0x10000)


def ptr(v):
    return struct.pack("<Q", v)


def build_valid_site(p, table_rva=TABLE_RVA, heap=LOW_HEAP, n_blocks=3):
    """Real-table site: valid block0 on low-address heap + .data table pointing to n_blocks contiguous blocks."""
    add_heap_blocks(p, heap, n_blocks)
    add_data_chunk(p, table_rva,
                   {0: b"".join(ptr(heap + i * 0x10000) for i in range(n_blocks))})


# ---------------- is_block_ptr: relaxed lower bound positive/negative cases ----------------

class TestIsBlockPtr:
    def p(self):
        return FakeProc()

    def test_low_address_aligned_passes(self):
        # Below 1TB, 64KB aligned, outside module range → pass (shape the old 1TB lower bound wrongly rejected)
        assert nm.is_block_ptr(self.p(), LOW_HEAP) is True
        assert nm.is_block_ptr(self.p(), 0x20000) is True   # very small address just above the new lower bound

    def test_high_garbage_rejected(self):
        assert nm.is_block_ptr(self.p(), 0x800000000000) is False
        assert nm.is_block_ptr(self.p(), 0xFFFFFFFFFFFF) is False

    def test_misaligned_rejected(self):
        assert nm.is_block_ptr(self.p(), LOW_HEAP + 0x40) is False
        assert nm.is_block_ptr(self.p(), LOW_HEAP | 0x8) is False

    def test_module_range_excluded(self):
        p = self.p()
        # Inside module image range (64KB aligned) still excluded (module range exclusion retained)
        assert nm.is_block_ptr(p, p.base + 0x5000000) is False
        assert nm.is_block_ptr(p, p.base) is False

    def test_tiny_or_zero_rejected(self):
        p = self.p()
        assert nm.is_block_ptr(p, 0) is False
        assert nm.is_block_ptr(p, 0x10000) is False   # lower bound is exclusive (> 0x10000)
        assert nm.is_block_ptr(p, 0x1000) is False


# ---------------- find_blocks_at: two states of direct table read ----------------

class TestFindBlocksAt:
    def test_real_table_rva_hits(self):
        p = FakeProc()
        build_valid_site(p)
        assert nm.find_blocks_at(p, TABLE_RVA) == [(TABLE_RVA, 3, 16)]

    def test_run_len_counts_consecutive_blocks(self):
        p = FakeProc()
        build_valid_site(p, n_blocks=5)
        assert nm.find_blocks_at(p, TABLE_RVA) == [(TABLE_RVA, 5, 16)]

    def test_unreadable_rva_returns_none(self):
        p = FakeProc()   # memory entirely empty
        assert nm.find_blocks_at(p, TABLE_RVA) is None

    def test_non_block_ptr_returns_none(self, capsys):
        p = FakeProc()
        add_data_chunk(p, TABLE_RVA, {0: ptr(0x12345)})  # misaligned garbage
        assert nm.find_blocks_at(p, TABLE_RVA) is None
        assert "not a block pointer" in capsys.readouterr().out   # gate-level log pinpoints the cause

    def test_fake_none_returns_none(self, capsys):
        p = FakeProc()
        p.add_seg(LOW_HEAP, make_block0({0: "Object"}))   # fake None: first entry is not 'None'
        add_data_chunk(p, TABLE_RVA, {0: ptr(LOW_HEAP)})
        assert nm.find_blocks_at(p, TABLE_RVA) is None
        assert "≠ 'None'" in capsys.readouterr().out

    def test_broken_chain_returns_none(self, capsys):
        p = FakeProc()
        p.add_seg(LOW_HEAP, make_block0({                # None correct, but slot 24 chain broken
            0: "None", 3: "ByteProperty", 10: "IntProperty",
            17: "BoolProperty", 24: "DoubleProperty"}))
        add_data_chunk(p, TABLE_RVA, {0: ptr(LOW_HEAP)})
        assert nm.find_blocks_at(p, TABLE_RVA) is None
        out = capsys.readouterr().out
        assert "chains 3/4" in out and "FloatProperty='DoubleProperty'" in out


# ---------------- find_blocks: scan relaxation regression ----------------

class TestFindBlocks:
    def test_low_heap_run_found(self):
        # Lower-bound relaxation regression: block pointers all below 1TB; under the old 1TB gate runs would be 0
        p = FakeProc()
        build_valid_site(p)
        assert nm.find_blocks(p) == [(TABLE_RVA, 3, 16)]

    def test_no_truncation_after_garbage_runs(self):
        # runs[:12] truncation removal regression: 13 garbage runs sort before the real one by ascending RVA, must still hit
        p = FakeProc()
        garbage = b""
        for i in range(13):
            for j in range(3):   # each garbage run has 3 contiguous block pointers (pointing to unreadable heap → rejected by None gate)
                garbage += ptr(GARBAGE_HEAP + i * 0x30000 + j * 0x10000)
            garbage += ptr(0)    # 0 separator keeps the 13 runs independent
        add_heap_blocks(p)       # real one (low-address heap, None + all four chains)
        real = b"".join(ptr(LOW_HEAP + i * 0x10000) for i in range(3))
        add_data_chunk(p, TABLE_RVA, {0: garbage, len(garbage): real})
        assert nm.find_blocks(p) == [(TABLE_RVA + len(garbage), 3, 16)]

    def test_empty_memory_returns_empty(self):
        assert nm.find_blocks(FakeProc()) == []

    def test_candidate_rejection_logged(self, capsys):
        # Failure site diagnosable in one line: when None gate rejects a candidate, log includes pointer value and first entry content
        p = FakeProc()
        p.add_seg(LOW_HEAP, make_block0({0: "Object"}))   # fake None
        add_data_chunk(p, TABLE_RVA, {0: b"".join([
            ptr(LOW_HEAP), ptr(LOW_HEAP + 0x10000), ptr(LOW_HEAP + 0x20000)])})
        assert nm.find_blocks(p) == []
        out = capsys.readouterr().out
        assert "first entry='Object' ≠ 'None'" in out and ("0x%x" % LOW_HEAP) in out


# ---------------- find_blocks_table_first: lookup order ----------------

class TestTableFirst:
    def test_table_direct_read_preferred(self, monkeypatch):
        # With a valid table value, hits even if the scan window is fully empty (scan must fail) - proves direct read was used
        p = FakeProc()
        add_heap_blocks(p)
        # Table placed at an RVA outside the scan window (0x6000000 > SCAN_HI), find_blocks can never see it
        table_ptrs = b"".join(ptr(LOW_HEAP + i * 0x10000) for i in range(3))
        p.add_seg(p.base + 0x6000000, table_ptrs)
        monkeypatch.setattr(t, "RVA_BLOCKS_EXPECT", 0x6000000)
        assert nm.find_blocks_table_first(p) == [(0x6000000, 3, 16)]

    def test_fake_table_falls_back_to_scan(self, monkeypatch):
        # Table value false negative (first entry not 'None') → fall back to scan and hit the real one (another RVA within scan window)
        p = FakeProc()
        p.add_seg(FAKE_HEAP, make_block0({0: "Object"}))          # fake block the table value points to
        build_valid_site(p, table_rva=TABLE_RVA + 0x10000)       # real one the scan can hit
        add_data_chunk(p, TABLE_RVA, {0: ptr(FAKE_HEAP)})        # later write overrides: fake table value
        monkeypatch.setattr(t, "RVA_BLOCKS_EXPECT", TABLE_RVA)
        assert nm.find_blocks_table_first(p) == [(TABLE_RVA + 0x10000, 3, 16)]

    def test_none_table_goes_straight_to_scan(self, monkeypatch):
        p = FakeProc()
        build_valid_site(p)
        monkeypatch.setattr(t, "RVA_BLOCKS_EXPECT", None)
        assert nm.find_blocks_table_first(p) == [(TABLE_RVA, 3, 16)]

    def test_all_fail_returns_empty(self, monkeypatch):
        monkeypatch.setattr(t, "RVA_BLOCKS_EXPECT", None)
        assert nm.find_blocks_table_first(FakeProc()) == []


# ---------------- target_poll2 / camera_probe empty cands guard regression ----------------

class TestEmptyCandsGuard:
    def test_target_poll2_calibrate_raises_runtime_error_not_index_error(self, monkeypatch):
        # Originally cands[0][0] on [] raised IndexError, bypassing main's (RuntimeError, OSError)
        # retry loop and crashing immediately with zero retries; now must be a clear RuntimeError
        monkeypatch.setattr(t, "RVA_BLOCKS_EXPECT", None)
        with pytest.raises(RuntimeError, match="FNamePool Blocks not found"):
            tp2.calibrate(FakeProc(), None, 0)

    def test_camera_probe_calibrate_keeps_clear_error(self, monkeypatch):
        monkeypatch.setattr(t, "RVA_BLOCKS_EXPECT", None)
        with pytest.raises(RuntimeError, match="FNamePool Blocks not found"):
            cp.calibrate(FakeProc())

    def test_camera_probe_scan_guards_empty_cands(self, monkeypatch):
        # Originally bare cands[0] → IndexError; now the same clear RuntimeError
        monkeypatch.setattr(t, "RVA_BLOCKS_EXPECT", None)
        with pytest.raises(RuntimeError, match="FNamePool Blocks not found"):
            cp.scan(FakeProc(), True, 0.1)
