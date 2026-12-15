# -*- coding: utf-8 -*-
"""offset_resolver.py — four-level resolution chain for the offset table (2026-09-12 adaptive layer).

Resolution order (called by tp1.apply_offsets):
  1. Bundled table offsets.json (shipped with the repo/package, manually sourced)
  2. User cache offsets.local.json (written after successful self-locate; the packaged build's embedded table is read-only,
     so the cache must be written to the user data directory — the service points AIMING_COOKIE_OFFSETS_CACHE at DATA_ROOT)
  3. Cloud table (on by default: if env is unset, uses DEFAULT_CLOUD_URL=offsets.aimingcookie.com;
     set AIMING_COOKIE_OFFSETS_URL=<base> to point at a self-hosted one, set "0" to explicitly disable.
     Read-only and public, manually sourced; the client never uploads)
  4. Runtime self-locate of GUObjectArray (proven by this POC: a signature scan in the main-menu state yields a unique hit across the full image,
     no old exe needed, no need to enter a match; see RUNBOOK_OFFSETS.md §9)

Invariant: **never silently guess offsets**. Level 4 only counts if it passes the acceptance criteria (layout constants + FName probe readability rate
≥60%); if the whole chain fails, keep the original fail-fast message and point to the RUNBOOK. Class slots (SlotTarget/
SlotScene) are not on the main recording path (consumed only by tp1 v1 diagnosis calibration), so the auto-derived table may omit them;
when slots are missing, tp1.calibrate errors out and points back to the RUNBOOK.
"""
import hashlib
import json
import os
import struct
from typing import NamedTuple

# Shallow-check limits per attach: cloud table/cache entries must also pass layout reading before use (when proc is present)
CLOUD_TIMEOUT_SECONDS = 3.0
FNAME_PROBE_MIN = 0.60
FNAME_PROBE_MIN_SAMPLES = 20
SCAN_FALLBACK_LO, SCAN_FALLBACK_HI = 0x3F0E000, 0x5800000

DEFAULT_CLOUD_URL = "https://offsets.aimingcookie.com"   # ac-offsets worker (read-only, manually sourced)


def sha256_of_file(path, buf=4 * 1024 * 1024):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            d = f.read(buf)
            if not d:
                break
            h.update(d)
    return h.hexdigest()


def bundled_table_path(exe_path_unused=None):
    override = os.environ.get("AIMING_COOKIE_OFFSETS_BUNDLED", "").strip()
    if override:
        return override
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "offsets.json")


def user_cache_path():
    override = os.environ.get("AIMING_COOKIE_OFFSETS_CACHE", "").strip()
    if override:
        return override
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "offsets.local.json")


def cloud_base_url():
    raw = os.environ.get("AIMING_COOKIE_OFFSETS_URL")
    if raw is None:
        return DEFAULT_CLOUD_URL
    raw = raw.strip()
    return "" if raw in ("", "0") else raw.rstrip("/")


def load_table(path):
    """Read one offset table, return {sha256: entry}; missing/corrupt → None (yield to the next tier)."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            table = json.load(f)
    except (OSError, ValueError):
        return None
    if not isinstance(table, dict):
        return None
    return {k: v for k, v in table.items() if not k.startswith("_") and isinstance(v, dict)}


def entry_structural_ok(entry):
    """Structural check: rva_guobjectarray must be parseable hex; other fields may be absent."""
    if not isinstance(entry, dict):
        return False
    try:
        int(entry["rva_guobjectarray"], 16)
    except (KeyError, TypeError, ValueError):
        return False
    for k in ("rva_slot_target", "rva_slot_scene", "rva_blocks_expect"):
        v = entry.get(k)
        if v is not None:
            try:
                int(v, 16)
            except (TypeError, ValueError):
                return False
    return True


def save_cache_entry(path, digest, entry):
    """Atomically write the user cache table (tmp+replace). Failures are only printed and do not affect recording."""
    table = load_table(path) or {}
    table = {k: v for k, v in table.items() if entry_structural_ok(v)}
    table[digest] = entry
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(table, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(tmp, path)
        print("[offsets] Cached adaptive table entry → %s" % path)
    except OSError as e:
        print("[offsets] Cache write failed (ignored): %s" % e)


def cloud_fetch(digest, base_url):
    """GET {base}/{sha256} → entry or None. Any failure silently yields (offline does not block recording)."""
    import urllib.request
    req = urllib.request.Request(
        "%s/%s" % (base_url, digest),
        headers={"User-Agent": "AimingCookie-Telemetry/1.0"},   # CF 1010 blocks the default python UA
    )
    try:
        with urllib.request.urlopen(req, timeout=CLOUD_TIMEOUT_SECONDS) as resp:
            entry = json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        print("[offsets] Cloud table unreachable (skipped): %s" % e)
        return None
    if entry_structural_ok(entry):
        return entry
    print("[offsets] Cloud table entry structurally invalid (skipped)")
    return None


# ---------------- Tier 4: runtime self-locate ----------------

def _scan_range_from_pe(exe_path):
    """Derive the scan window from the PE section table: lowest data section VA → SizeOfImage; on parse failure use fallback constants."""
    try:
        with open(exe_path, "rb") as f:
            head = f.read(4096)
        e = struct.unpack_from("<I", head, 0x3C)[0]
        coff = e + 4
        nsec = struct.unpack_from("<H", head, coff + 2)[0]
        opt_size = struct.unpack_from("<H", head, coff + 16)[0]
        opt = coff + 20
        size_of_image = struct.unpack_from("<I", head, opt + 56)[0]
        st = opt + opt_size
        data_vas = []
        for i in range(nsec):
            o = st + i * 40
            chars = struct.unpack_from("<I", head, o + 36)[0]
            va = struct.unpack_from("<I", head, o + 12)[0]
            if chars & 0x40000000:   # IMAGE_SCN_MEM_READ
                data_vas.append(va)
        if data_vas and size_of_image:
            return min(data_vas), size_of_image
    except (OSError, struct.error):
        pass
    return SCAN_FALLBACK_LO, SCAN_FALLBACK_HI


def locate_guoa(p, exe_path):
    """Self-locate the GUObjectArray RVA at runtime. Returns an entry dict or None (never guesses if criteria aren't met).

    Signature (FixedUObjectArray @ S, 8-byte aligned): u64(S)=chunkptr, a readable heap pointer outside the module, 
    i32(S+0x10)==0x1000000, i32(S+0x14) in (0,maxe], i32(S+0x18)==0x100, 
    i32(S+0x1C) in (0,maxc]. The signature hits MaxElements @ S+0x10;
    GUOA table key = S-0x10, i.e. the hit RVA minus 0x20.
    Acceptance check: parse with the same layout + FName probe readability ≥60% (≥20 samples).
    """
    import numpy as np
    import names as nm   # lazy import: names→tp1, a module-level import would be circular

    lo, hi = _scan_range_from_pe(exe_path)
    blocks = nm.find_blocks(p)
    if not blocks:
        print("[offsets] Self-locate prerequisite missing: FNamePool self-scan found no hit (engine-level change)")
        return None
    blocks_rt = p.base + blocks[0][0]

    hits = []
    chunk = 4 << 20
    for start in range(lo, min(hi, 0x40000000), chunk):
        end = min(start + chunk, hi)
        try:
            blob = p.read(p.base + start, end - start)
        except Exception:
            continue
        if not blob or len(blob) < 64:
            continue
        buf = blob + b"\0" * 16
        x = np.frombuffer(buf, dtype="<u4", count=(len(buf) // 4))
        n = len(blob) // 4
        maxe_cand = np.nonzero((x[:n] == 0x1000000) & (x[2:n + 2] == 0x100)
                               & (x[1:n + 1] > 0) & (x[1:n + 1] <= 0x1000000)
                               & (x[3:n + 3] > 0) & (x[3:n + 3] <= 0x100))[0]
        for i in maxe_cand:
            off = start + int(i) * 4
            if off % 8 == 0:
                hits.append(off)
    print("[offsets] Self-locate: layout signature hit at %d locations" % len(hits))

    for max_elements_rva in hits:
        chunkptr = p.u64(p.base + max_elements_rva - 0x10)
        if not chunkptr or not (p.read(chunkptr, 8)):
            continue
        if p.base <= chunkptr < p.base + hi:
            continue
        guoa_rva = max_elements_rva - 0x20
        if _guoa_probe_ok(p, p.base + guoa_rva, blocks_rt, nm):
            print("[offsets] Self-locate succeeded: GUObjectArray=0x%x (probe acceptance check passed)" % guoa_rva)
            return {"label": "Auto-located %s" % time_str(),
                    "rva_guobjectarray": "0x%X" % guoa_rva,
                    "rva_slot_target": None, "rva_slot_scene": None,
                    "rva_blocks_expect": "0x%X" % blocks[0][0]}
    print("[offsets] Self-locate failed: no candidate passed acceptance (fail-fast; re-acquire manually per RUNBOOK_OFFSETS.md §3)")
    return None


class ObjectArrayLayoutError(RuntimeError):
    pass


class ObjectArrayLayout(NamedTuple):
    header: int
    chunks: int
    per_chunk: int
    stride: int
    count: int
    chunk_count: int

    def objects(self, p, limit=None):
        count = self.count if limit is None else min(self.count, limit)
        for first in range(0, count, self.per_chunk):
            take = min(self.per_chunk, count - first)
            chunk = p.u64(self.chunks + first // self.per_chunk * 8)
            data = p.read(chunk, take * self.stride) if chunk else None
            if data is None or len(data) != take * self.stride:
                raise ObjectArrayLayoutError("Failed to read GUObjectArray object chunk")
            for i in range(take):
                yield struct.unpack_from("<Q", data, i * self.stride)[0]


def object_array_headers(p, guoa):
    for header in (guoa + 0x10, guoa):
        raw = p.read(header, 0x20)
        if raw is None or len(raw) != 0x20:
            continue
        chunks, maxe, count, maxc, numc = struct.unpack("<Q8x4i", raw)
        if not (0 < count <= maxe <= 64_000_000 and 0 < numc <= maxc <= 4096):
            continue
        per_chunk = maxe // maxc
        if count <= numc * per_chunk and chunks and p.read(chunks, 8):
            yield ObjectArrayLayout(header, chunks, per_chunk, 0x18, count, numc)


def detect_object_array(p, guoa):
    """Resolve the same header, chunk list and item stride for every consumer."""
    best = None
    best_ratio = 0.7
    for layout in object_array_headers(p, guoa):
        for chunks in (layout.chunks, layout.header + 0x20):
            for stride in (0x18, 0x14, 0x10, 0x20):
                candidate = layout._replace(chunks=chunks, stride=stride)
                try:
                    good = sum(1 for obj in candidate.objects(p, 64)
                               if obj and p.read(obj, 0x30))
                except ObjectArrayLayoutError:
                    continue
                ratio = good / min(64, candidate.count)
                if ratio > best_ratio:
                    best, best_ratio = candidate, ratio
                    if ratio == 1:
                        return best
    if best is None:
        raise ObjectArrayLayoutError("GUObjectArray layout mismatch")
    return best


def _guoa_probe_ok(p, guoa_addr, blocks_rt, nm):
    probes = readable = 0
    try:
        layout = detect_object_array(p, guoa_addr)
        for obj in layout.objects(p, 200):
            idx = p.i32(obj + 0x18) if obj else None
            if idx and 0 < idx < (1 << 22):
                probes += 1
                if nm.read_class_name(p, blocks_rt, idx):
                    readable += 1
    except ObjectArrayLayoutError:
        return False
    return probes >= FNAME_PROBE_MIN_SAMPLES and readable / probes >= FNAME_PROBE_MIN


def _entry_usable(entry, proc, *, check_names):
    if not entry_structural_ok(entry):
        return False
    if proc is None:
        return True
    guoa = proc.base + int(entry["rva_guobjectarray"], 16)
    if check_names and entry.get("rva_blocks_expect"):
        import names
        blocks = proc.base + int(entry["rva_blocks_expect"], 16)
        return _guoa_probe_ok(proc, guoa, blocks, names)
    try:
        detect_object_array(proc, guoa)
    except ObjectArrayLayoutError:
        return False
    return True


def time_str():
    import time
    return time.strftime("%Y-%m-%d %H:%M")


# ---------------- Resolution chain entry ----------------

def resolve(exe_path, digest=None, proc=None, *, rescan=False):
    """Resolve the offset table entry via a four-level chain. On success returns (digest, entry, source); if all fail, raise RuntimeError.

    source ∈ {"bundled", "cache", "cloud", "auto"}. When proc is present, also verifies the actual layout of existing entries.
    """
    if digest is None:
        digest = sha256_of_file(exe_path)

    tables = () if rescan else (("bundled", bundled_table_path()), ("cache", user_cache_path()))
    for source, path in tables:
        table = load_table(path)
        if table is None:
            continue
        ent = table.get(digest)
        if ent is not None:
            if _entry_usable(ent, proc, check_names=source == "cache"):
                return digest, ent, source
            print("[offsets] %s table contains bad entry (skipped): %s" % (source, path))

    base = cloud_base_url()
    if base and not rescan:
        ent = cloud_fetch(digest, base)
        if ent is not None:
            if _entry_usable(ent, proc, check_names=True):
                return digest, ent, "cloud"
            print("[offsets] Cloud table layout check failed, continuing with self-locate")

    if proc is not None:
        ent = locate_guoa(proc, exe_path)
        if ent is not None:
            save_cache_entry(user_cache_path(), digest, ent)
            return digest, ent, "auto"

    known = load_table(bundled_table_path()) or {}
    labels = "; ".join((v.get("label", k[:16]) if isinstance(v, dict) else k)
                       for k, v in known.items())
    raise RuntimeError(
        "Unsupported exe version sha256=%s… (known: %s). "
        "adaptive locate failed or unavailable (requires the game to be running); re-obtain offsets per RUNBOOK_OFFSETS.md and add them to offsets.json"
        % (digest[:16], labels))
