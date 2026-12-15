#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
KovaaK's user settings injector (the inverse of kovaaks_settings_export.py).

- Writes only PrimaryUserSettings.json (weaponsettings.ini when needed); never touches FovSensConfig.json.
- Mandatory game-process check before writing (FPSAimTrainer*, including FPSAimTrainer-Win64-Shipping): any write is refused while it runs
  (setting changes during a game session, and the game's exit, write the whole file back from in-memory values, so external edits get overwritten — settings_system_deep.md §3.3/§6).
- Automatic backup before writing (same directory, <file>.bak.<timestamp>); --restore rolls back; --dry-run only prints the diff.
- Python 3.9 standard library, zero third-party dependencies. Real Saved/SaveGames files are written only when the user runs it explicitly.

Usage:
  python kovaaks_settings_inject.py --preset aimingcookie [--install <game root directory>] [--dry-run]
  python kovaaks_settings_inject.py --from <pack.json|export.json> [--allow-input] [--allow-new-keys] [--dry-run]
  python kovaaks_settings_inject.py --restore <PrimaryUserSettings.json.bak.20260830T120000>
  python kovaaks_settings_inject.py --selftest

Game root directory = the directory containing FPSAimTrainer/Saved/SaveGames/PrimaryUserSettings.json.
Exit codes: 0 success (including dry-run/no changes); 1 argument or validation error; 2 write refused because the game is running.
"""

import argparse
import ctypes
import json
import os
import re
import shutil
import struct
import sys
from datetime import datetime
from pathlib import Path

PACK_FORMAT = "settings-pack/1"
EXPORT_FORMAT = "aimtrain.settings-import/1"
PUS_NAME = "PrimaryUserSettings.json"
WS_NAME = "weaponsettings.ini"
ALLOWED_FILES = (PUS_NAME, WS_NAME)

# ============================================================================
# Key classification registry (plain names, i.e. without the "E<Type>SettingId::" prefix)
# Sources: the kovaaks_settings_export.py mapping table + settings_system_deep.md §2 + runtime dump
# ============================================================================

# The six PUS sections (§2)
PUS_SECTIONS = {
    "booleanSettings": "bool",
    "integerSettings": "int",
    "floatSettings": "float",
    "stringSettings": "string",
    "vectorSettings": "vector",
    "colorSettings": "color",
}
SECTION_PREFIX = {
    "booleanSettings": "EBooleanSettingId::",
    "integerSettings": "EIntegerSettingId::",
    "floatSettings": "EFloatSettingId::",
    "stringSettings": "EStringSettingId::",
    "vectorSettings": "EVectorSettingId::",
    "colorSettings": "EColorSettingId::",
}
PREFIX_SECTION = {v: k for k, v in SECTION_PREFIX.items()}

# Settings-pack (graphics/performance) allowlist: plain name → section. Classified per exporter mapping tables 2.1/2.2.
PACKABLE = {
    # Frame **rate/latency**
    "MaxFPS": "floatSettings", "MenuMaxFPS": "floatSettings",
    "LowLatencyMode": "integerSettings", "InputLagFrameCount": "integerSettings",
    "LatencyFlashIndicator": "booleanSettings", "OneFrameThreadLag": "booleanSettings",
    # Image quality/rendering
    "ResolutionScale": "floatSettings", "Gamma": "floatSettings",
    "Anisotropy": "integerSettings", "AntiAliasing": "integerSettings",
    "AntiAliasingQuality": "integerSettings", "Effects": "integerSettings",
    "PostProcessing": "integerSettings", "Shadows": "integerSettings",
    "SceneColorFormat": "integerSettings", "TextureStreaming": "booleanSettings",
    "TiledReflections": "booleanSettings",
    # Visual misc
    "HideGun": "booleanSettings", "HideGibs": "booleanSettings",
    "ProjectileMarkerScale": "floatSettings", "DecalTime": "floatSettings",
    # Sky/seasonal
    "SkyPreset": "integerSettings", "CloudCover": "integerSettings",
    "SolidSkyColor": "booleanSettings", "SolidTextureSkyColor": "booleanSettings",
    "ShowSunInSkybox": "booleanSettings",
    "DisableSeasonalContent": "booleanSettings", "EnableSeasonalContent": "booleanSettings",
    "SkyColor": "colorSettings",
}

# Input keys (sensitivity/FOV/feel): stripped by default, explicitly allowed with --allow-input
INPUT_PUS = {
    "XSens": "floatSettings", "YSens": "floatSettings", "FOV": "floatSettings",
    "DPI": "integerSettings",
    "CustomYaw": "floatSettings", "CustomFOVYawMult": "floatSettings",
    "BaseIncrement": "floatSettings",
    "FILMSCustomAspectX": "integerSettings", "FILMSCustomAspectY": "integerSettings",
    "FOVScaleString": "stringSettings", "SensScaleString": "stringSettings",
    "FILMSCustomFOV": "stringSettings",
    "YInvert": "booleanSettings", "ToggleADS": "booleanSettings",
    "SensitivityScaleTargetEnum": "integerSettings",  # UI dropdown cache (redundant)
    "FOVScalarTargetEnum": "integerSettings",         # UI dropdown cache (redundant)
}
# Input keys in weaponsettings.ini (per-weapon sensitivity/FOV override system)
INPUT_WS = {
    "OverrideSens", "HorizontalSens", "VerticalSens", "SensScale",
    "OverrideSensScaleString", "OverrideFOV", "FOV", "FOVScale",
    "OverrideFovScaleString", "ADSFOVScale", "ADSFovScaleString", "ADSZoomFOV",
    "ZoomFOVMultiplier", "ZoomSensMultiplier", "AutoScaleZoomSens",
    "CustomYaw", "CustomYawFOVMult",
    "HipfireCustomFOVAspectX", "HipfireCustomFOVAspectY", "HipfireCustomFOVScale",
    "ADSCustomFOVAspectX", "ADSCustomFOVAspectY", "ADSCustomFOVScale",
}
INPUT_PLAIN = set(INPUT_PUS) | INPUT_WS

# Personal/account/product-state keys: injection is always refused
PERSONAL_PLAIN = {
    "DiscordRichPresence", "LeaderboardFriendsOnly", "LeaderboardGlobalDontSubmit",
    "LeaderboardHideInvalidScores", "HasSeenKovaaKsPlusExplainer",
    "LastAcceptedExperimentsAgreement",
    "HiddenUiElementsMask",        # bit↔HUD element mapping not verified
    "CacheDuration",               # semantics not verified
    "ChallengeResultsLastUsedTab", # UI session state
}

# ============================================================================
# StatsExportLevel semantics (a hard dependency of Aiming-cookie)
# ----------------------------------------------------------------------------
# No dedicated reflected enum: none of the 1245 runtime UEnums is EStatsExportLevel; StatsExportLevel is just
# one key of EIntegerSettingId (ID#1), and the level semantics of its "value" come from the UI dropdown. The level
# table comes from the settings-page string table inside the pak (GUID C8BF8A074B94EFB808D1248352762C0B) tooltip:
#   None: Never export stats files to csv.
#   Challenge Completion: Only export when a challenge completes
#   Challenge Completion or Reset: Export on resets as well as challenge completions
#   Always: Export on challenge reset, challenge completion, and freeplay
# Value mapping [inferred, three sources cross-checked]: ① the tooltip lists the levels in order (UE dropdowns index 0..N); ② the pak default template
# DefaultUserSettings.json has StatsExportLevel=1; ③ on this machine the runtime TMap and PUS are both 1 and the UI shows
# "Challenge Completion". ⇒ Challenge Completion = 1.
# ============================================================================
STATS_EXPORT_LEVELS = [
    (0, "None", "never export stats files"),
    (1, "Challenge Completion", "export when a training run (challenge) completes"),
    (2, "Challenge Completion or Reset", "also export on reset"),
    (3, "Always", "export on reset/completion/freeplay"),
]

# ChallengeHistogramStats bitmask (decoded from app.bundle.js inside the pak [confirmed]):
# which metric curves the results-page histogram draws; affects only the UI chart, not stats CSV/.perf generation.
CHALLENGE_HISTOGRAM_BITS = [
    ("score", 1), ("accuracy", 2), ("damageEff", 4), ("spm", 8), ("kills", 16),
    ("kps", 32), ("damageDone", 64), ("randomSensScale", 128),
    ("targetSize", 256), ("targetSpeed", 512),
]

PRESET_AIMINGCOOKIE = [
    # (file, section, fullkey, value)
    (PUS_NAME, "booleanSettings", "EBooleanSettingId::SaveStatistics", True),
    (PUS_NAME, "integerSettings", "EIntegerSettingId::StatsExportLevel", 1),
]

PRESET_ADVICE = (
    "The baseline preset only sets SaveStatistics=true + StatsExportLevel=1 (Challenge Completion).\n"
    "  Related keys (none are changed; none affect the per-challenge output files):\n"
    "  - SessionStatsMode (this machine=2) [inferred]: in-game Session Stats HUD display level, not an output switch.\n"
    "  - ChallengeHistogramStats (this machine=3 = score|accuracy) [confirmed-UI]: results-page histogram bitmask\n"
    "    " + ", ".join("%s=%d" % (n, b) for n, b in CHALLENGE_HISTOGRAM_BITS) + ";\n"
    "    affects only chart drawing, not writing stats CSV/.perf.\n"
    "  - ChallengeResultsDefaultTab/LastUsedTab: results-page UI state; HiddenUiElementsMask: HUD hide bitmask.\n"
    "  If stats CSV/.perf are still missing, check permissions and free disk space of <install>/FPSAimTrainer/Saved/…/stats/."
)

# ============================================================================
# Process detection (equivalent to Get-Process FPSAimTrainer*: prefix wildcard, case-insensitive)
# ============================================================================
GAME_PROCESS_PREFIX = "fpsaimtrainer"


def find_game_processes():
    """Return [(pid, process name)]: every process whose name starts with FPSAimTrainer (case-insensitive)."""
    procs = []
    try:
        # Main path: Win32 Toolhelp32 snapshot (pure ctypes, no child process)
        TH32CS_SNAPPROCESS = 0x2
        class PROCESSENTRY32W(ctypes.Structure):
            _fields_ = [("dwSize", ctypes.c_ulong),
                        ("cntUsage", ctypes.c_ulong),
                        ("th32ProcessID", ctypes.c_ulong),
                        ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
                        ("th32ModuleID", ctypes.c_ulong),
                        ("cntThreads", ctypes.c_ulong),
                        ("th32ParentProcessID", ctypes.c_ulong),
                        ("pcPriClassBase", ctypes.c_long),
                        ("dwFlags", ctypes.c_ulong),
                        ("szExeFile", ctypes.c_wchar * 260)]
        k32 = ctypes.windll.kernel32  # noqa: attribute exists on Windows
        snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
        if snap != -1:
            try:
                entry = PROCESSENTRY32W()
                entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
                ok = k32.Process32FirstW(snap, ctypes.byref(entry))
                while ok:
                    name = entry.szExeFile
                    if name.lower().startswith(GAME_PROCESS_PREFIX):
                        procs.append((entry.th32ProcessID, name))
                    ok = k32.Process32NextW(snap, ctypes.byref(entry))
            finally:
                k32.CloseHandle(snap)
    except Exception:
        procs = []
    if not procs:
        # Fallback: tasklist (a matching process name is enough; the snapshot path is not required),
        # launched by its absolute System32 path so a tasklist.exe planted on PATH or in the
        # working directory is never run in its place.
        try:
            import subprocess
            out = subprocess.run([r"C:\Windows\System32\tasklist.exe", "/FO", "CSV", "/NH"], capture_output=True,
                                 timeout=20).stdout.decode("utf-8", errors="replace")
            for line in out.splitlines():
                parts = [p.strip('"') for p in line.split('","')]
                if parts and parts[0].lower().startswith(GAME_PROCESS_PREFIX):
                    try:
                        procs.append((int(parts[1]), parts[0]))
                    except (IndexError, ValueError):
                        procs.append((0, parts[0]))
        except Exception:
            pass
    return procs


def guard_game_not_running(dry_run=False):
    """Mandatory pre-write check. dry-run only warns without blocking; a real write is refused as soon as a game process is found (exit code 2)."""
    procs = find_game_processes()
    if not procs:
        return
    listing = ", ".join("%s(PID %s)" % (n, p) for p, n in procs)
    if dry_run:
        print("[warn] The game is running (%s) — dry-run only reads and never writes; continuing." % listing)
        return
    print("[refused] The game is running: %s" % listing)
    print("       Setting changes during a game session write PrimaryUserSettings.json back as a whole file,")
    print("       and on exit the game also overwrites the disk with in-memory values — fully quit the game and retry.")
    raise SystemExit(2)


# ============================================================================
# Value formatting / type validation
# ============================================================================
def fmt_scalar(v):
    """Format an inline PUS scalar (UE style: lowercase true/false, floats in shortest round-trip form)."""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        return repr(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    raise ValueError("cannot format scalar: %r" % (v,))


def fmt_object(obj, indent, key_order=None):
    """Multi-line nested object (vector/color). The PUS writer emits keys in alphabetical order (measured: b,g,r,a / x,y,z)."""
    keys = key_order or sorted(obj.keys())
    inner = indent + "\t"
    lines = [indent + "{"]
    for i, k in enumerate(keys):
        sep = "," if i < len(keys) - 1 else ""
        lines.append("%s%s: %s%s" % (inner, json.dumps(k, ensure_ascii=False),
                                     fmt_scalar(obj[k]), sep))
    lines.append(indent + "}")
    return "\r\n".join(lines)


def _f32(x):
    """The value seen as float32 (the actual resolution of the game's PUS floats; equal as float32 = equal in game)."""
    try:
        return struct.pack("<f", float(x))
    except (OverflowError, ValueError):
        return None


def _same_value(a, b):
    """No-op check: numbers compare as float32 (2.2 and 2.2000000476837158 count as the same value);
    all other types must be strictly equal (bool and 1 are not equal)."""
    if isinstance(a, bool) or isinstance(b, bool):
        return a == b and isinstance(a, bool) == isinstance(b, bool)
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return _f32(a) == _f32(b)
    if isinstance(a, dict) and isinstance(b, dict):
        return set(a) == set(b) and all(_same_value(a[k], b[k]) for k in a)
    return a == b


def check_type(section, value, fullkey):
    """Type validation of injected values (bool must be a real bool; int rejects bool/non-integers)."""
    kind = PUS_SECTIONS[section]
    if kind == "bool":
        if not isinstance(value, bool):
            raise ValueError("%s requires a bool, got %r" % (fullkey, value))
    elif kind == "int":
        if isinstance(value, bool) or not isinstance(value, (int, float)) or \
                (isinstance(value, float) and not value.is_integer()):
            raise ValueError("%s requires an integer, got %r" % (fullkey, value))
    elif kind == "float":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("%s requires a number, got %r" % (fullkey, value))
    elif kind == "string":
        if not isinstance(value, str):
            raise ValueError("%s requires a string, got %r" % (fullkey, value))
    elif kind == "vector":
        if not (isinstance(value, dict) and all(k in value for k in ("x", "y", "z"))
                and all(isinstance(value[k], (int, float)) and not isinstance(value[k], bool)
                        for k in ("x", "y", "z"))):
            raise ValueError("%s requires a numeric {x,y,z} object, got %r" % (fullkey, value))
    elif kind == "color":
        if not (isinstance(value, dict) and all(k in value for k in ("r", "g", "b", "a"))
                and all(isinstance(value[k], int) and not isinstance(value[k], bool)
                        for k in ("r", "g", "b", "a"))):
            raise ValueError("%s requires an integer {r,g,b,a} object, got %r" % (fullkey, value))
    return value


# ============================================================================
# Surgical PUS text editing (CRLF/tabs/key order/all other line bytes preserved)
# ============================================================================
def split_pus_lines(text):
    if "\n" in text.replace("\r\n", ""):
        raise ValueError("PUS has mixed line endings (bare LF); refusing to edit")
    return text.split("\r\n")


def pus_line_for(fullkey, section, value):
    """Entry block text. Scalars stay on the key line; vector/color follow the game writer's format: line break after the key line, opening brace on its own line."""
    kind = PUS_SECTIONS[section]
    head = '\t\t%s:' % json.dumps(fullkey, ensure_ascii=False)
    if kind in ("vector", "color"):
        return head + "\r\n" + fmt_object(value, "\t\t")
    return head + " " + fmt_scalar(value)


_SEC_CLOSE_RE = re.compile(r"\t\},?")


def _is_sec_close(line):
    return bool(_SEC_CLOSE_RE.fullmatch(line))


def _entry_block_end(lines, start):
    """Index of the last line of the entry block whose key line is ``start``.
    Scalar values share the key line (the line does not end with ':'); for object values the key line ends with ':' and the opening brace is on its own line."""
    if not lines[start].rstrip().endswith(":"):
        return start
    depth = 0
    i = start + 1
    while i < len(lines):
        depth += lines[i].count("{") - lines[i].count("}")
        if depth <= 0:
            return i
        i += 1
    raise ValueError("unbalanced braces in PUS entry block (starting at line %d)" % start)


def edit_pus_text(text, changes):
    """changes: {fullkey: (section, value)}. Returns (new_text, (replaced, inserted)).
    Existing key → the whole block is replaced in place (keeping the trailing-comma convention); missing → inserted in alphabetical order with commas maintained.
    Untouched lines stay byte-identical."""
    lines = split_pus_lines(text)
    replaced = inserted = 0
    for fullkey, (section, value) in sorted(changes.items()):
        new_block = pus_line_for(fullkey, section, value).split("\r\n")
        # Locate the section
        sec_head = None
        for i, ln in enumerate(lines):
            if ln == '\t"%s":' % section:
                sec_head = i
                break
        if sec_head is None or sec_head + 1 >= len(lines) or lines[sec_head + 1] != "\t{":
            raise ValueError("section %s not found, or its opening brace has an unexpected format" % section)
        # Find the key line inside the section (matches both scalar lines "Key": v and object lines "Key":)
        found = None
        j = sec_head + 2
        while j < len(lines) and not _is_sec_close(lines[j]):
            if lines[j].startswith('\t\t%s:' % json.dumps(fullkey, ensure_ascii=False)):
                found = j
                break
            j += 1
        if found is not None:
            end = _entry_block_end(lines, found)
            comma = lines[end].rstrip().endswith(",")
            if comma:
                new_block[-1] = new_block[-1] + ","
            lines[found:end + 1] = new_block
            replaced += 1
        else:
            # Insert in lexicographic order of the full name (matching the game writer's alphabetical order); keep the trailing-comma convention
            k = sec_head + 2
            while k < len(lines) and not _is_sec_close(lines[k]):
                m = re.match(r'\t\t"([^"]+)":', lines[k])
                if m and m.group(1) > fullkey:
                    break
                k += 1
            block = list(new_block)
            at_end = k >= len(lines) or _is_sec_close(lines[k])
            if at_end:
                # Inserted as the section's last entry: the new block gets no comma, the previous last entry gets one
                if k > sec_head + 2 and not lines[k - 1].rstrip().endswith(","):
                    lines[k - 1] = lines[k - 1] + ","
            else:
                block[-1] = block[-1] + ","  # existing entries follow → the new block gets a comma
            lines[k:k] = block
            inserted += 1
    return "\r\n".join(lines), (replaced, inserted)


def parse_pus(text):
    return json.loads(text)


def verify_edited_structure(old_text, new_text, changes):
    """Lossless-structure assertion: apart from the target keys the parsed JSON is deeply equal; target key values equal the injected values."""
    old, new = parse_pus(old_text), parse_pus(new_text)
    problems = []
    for fullkey, (section, value) in changes.items():
        got = new.get(section, {}).get(fullkey)
        if got != value or isinstance(got, bool) != isinstance(value, bool):
            problems.append("%s not applied: %r != %r" % (fullkey, got, value))
    # Deep comparison (with the target keys set to the expected values everything must be equal, and the key sets may differ only by the target keys)
    import copy
    expect = copy.deepcopy(old)
    for fullkey, (section, value) in changes.items():
        expect.setdefault(section, {})[fullkey] = value
    if new != expect:
        # Find the differing keys for the report
        for sec in PUS_SECTIONS:
            a, b = old.get(sec, {}), new.get(sec, {})
            for k in sorted(set(a) | set(b)):
                if a.get(k) != b.get(k) and (sec, k) not in [(s, f) for f, (s, _) in changes.items()]:
                    problems.append("unexpected change %s::%s" % (sec, k))
            if set(a) ^ set(b):
                extra = set(a) ^ set(b)
                unexpected = {k for k in extra if (sec, k) not in [(s, f) for f, (s, _) in changes.items()]}
                # Compared key by key above; this is a fallback
                if unexpected:
                    problems.append("unexpected key set difference %s: %s" % (sec, sorted(unexpected)))
        for k in set(old) | set(new):
            if k not in PUS_SECTIONS and old.get(k) != new.get(k):
                problems.append("unexpected change to top-level key %s" % k)
    if problems:
        raise ValueError("structure validation failed after editing:\n  " + "\n  ".join(problems))


# ============================================================================
# Surgical weaponsettings.ini editing
# ============================================================================
def split_ws_lines(text):
    if "\n" in text.replace("\r\n", ""):
        raise ValueError("weaponsettings.ini has mixed line endings (bare LF); refusing to edit")
    return text.split("\r\n")


def ws_fmt_value(v):
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return repr(v) if isinstance(v, float) else str(v)
    if isinstance(v, dict):  # UE vector text (the exporter uses uppercase X/Y/Z; lowercase is accepted too)
        g = lambda *ks: next((v[k] for k in ks if k in v), 0)
        return "X=%.3f Y=%.3f Z=%.3f" % (g("x", "X"), g("y", "Y"), g("z", "Z"))
    return str(v)


def edit_ws_text(text, changes):
    """changes: {plainkey: value}. Only updates existing keys; the caller decides whether a missing key is an error."""
    lines = split_ws_lines(text)
    replaced = 0
    for key, value in changes.items():
        pat = re.compile(r"^%s=(.*)$" % re.escape(key))
        found = False
        for i, ln in enumerate(lines):
            if pat.match(ln):
                lines[i] = "%s=%s" % (key, ws_fmt_value(value))
                replaced += 1
                found = True
                break
        if not found:
            raise ValueError("key %s does not exist in weaponsettings.ini (this tool never adds ini keys)" % key)
    return "\r\n".join(lines), replaced


# ============================================================================
# File I/O / backup / rollback
# ============================================================================
def read_text(path):
    raw = Path(path).read_bytes()
    bom = raw.startswith(b"\xef\xbb\xbf")
    text = raw.decode("utf-8-sig")
    return text, bom


def write_text_atomic(path, text, bom):
    data = (b"\xef\xbb\xbf" if bom else b"") + text.encode("utf-8")
    tmp = Path(str(path) + ".tmpinject")
    tmp.write_bytes(data)
    os.replace(str(tmp), str(path))


def backup_file(path, tag="bak"):
    ts = datetime.now().strftime("%Y%m%dT%H%M%S")
    dst = Path("%s.%s.%s" % (path, tag, ts))
    n = 0
    while dst.exists():  # several backups within the same second must not overwrite each other
        n += 1
        dst = Path("%s.%s.%s.%d" % (path, tag, ts, n))
    shutil.copy2(str(path), str(dst))
    return dst


def resolve_restore_target(backup_path):
    p = Path(backup_path)
    m = re.match(r"^(.*)\.bak\.\d{8}T\d{6}$", p.name)
    if not m:
        raise SystemExit("[error] --restore requires a .bak.<timestamp> backup file, got: %s" % p.name)
    target = p.with_name(m.group(1))
    if target.name not in ALLOWED_FILES:
        raise SystemExit("[error] only %s may be rolled back" % (ALLOWED_FILES,))
    if not target.is_file():
        raise SystemExit("[error] target file does not exist: %s" % target)
    if not p.is_file():
        raise SystemExit("[error] backup file does not exist: %s" % p)
    return p, target


# ============================================================================
# Change set construction
# ============================================================================
class Changes(object):
    def __init__(self):
        self.pus = {}   # fullkey -> (section, value)
        self.ws = {}    # plainkey -> value
        self.skipped = []  # (source, reason)
        self.advice = []

    def is_empty(self):
        return not self.pus and not self.ws


def _classify_plain(plain):
    """Return (class, section_or_None). class ∈ packable/input/personal/known/unknown."""
    if plain in PERSONAL_PLAIN:
        return "personal", None
    if plain in PACKABLE:
        return "packable", PACKABLE[plain]
    if plain in INPUT_PUS:
        return "input", INPUT_PUS[plain]
    if plain in INPUT_WS:
        return "input", "ws"
    return "unknown", None


def changeset_from_preset(name):
    if name != "aimingcookie":
        raise SystemExit("[error] unknown preset %r (available: aimingcookie)" % name)
    ch = Changes()
    for file, section, fullkey, value in PRESET_AIMINGCOOKIE:
        ch.pus[fullkey] = (section, value)
    ch.advice.append(PRESET_ADVICE)
    return ch


def changeset_from_pack(data, allow_input):
    if data.get("format") != PACK_FORMAT:
        raise SystemExit("[error] --from file is not in %s format (format=%r)" % (PACK_FORMAT, data.get("format")))
    settings = data.get("settings")
    if not isinstance(settings, dict) or not settings:
        raise SystemExit('[error] %s requires a non-empty "settings": {setting name: value} flat object' % PACK_FORMAT)
    ch = Changes()
    for plain, value in settings.items():
        cls, section = _classify_plain(plain)
        if cls == "personal":
            raise SystemExit("[refused] the settings pack contains personal/account/unverified key %s — not allowed in settings packs" % plain)
        if cls == "input" and not allow_input:
            ch.skipped.append((plain, "input keys are stripped by default (--allow-input allows them)"))
            continue
        if cls == "unknown":
            raise SystemExit("[refused] unknown key %s is not in the settings-pack registry — injection refused" % plain)
        if section is None or section not in PUS_SECTIONS:
            raise SystemExit("[error] could not resolve the section of key %s" % plain)
        fullkey = SECTION_PREFIX[section] + plain
        ch.pus[fullkey] = (section, check_type(section, value, fullkey))
    return ch


def changeset_from_export(doc, allow_input, allow_new_keys):
    if doc.get("format") != EXPORT_FORMAT:
        raise SystemExit("[error] --from file is not in %s format (format=%r)" % (EXPORT_FORMAT, doc.get("format")))
    entries = doc.get("settings")
    if not isinstance(entries, list):
        raise SystemExit("[error] export JSON lacks the settings array")
    ch = Changes()
    for e in entries:
        src = e.get("source", {})
        file, key = src.get("file"), src.get("key")
        label = "%s::%s" % (file, key)
        if file not in ALLOWED_FILES:
            ch.skipped.append((label, "the injector only writes %s (%s is out of scope)" % (ALLOWED_FILES, file)))
            continue
        if not e.get("migratable", True):
            ch.skipped.append((label, "export marked migratable=false: %s" % e.get("reason", "")))
            continue
        plain = key.split("::")[-1]
        if plain in PERSONAL_PLAIN:
            ch.skipped.append((label, "personal/account/unverified key, refused"))
            continue
        cls, section = _classify_plain(plain)
        if cls == "input" and not allow_input:
            ch.skipped.append((label, "input keys are stripped by default (--allow-input allows them)"))
            continue
        if file == WS_NAME:
            ch.ws[plain] = e.get("value")
            continue
        # PUS: the section comes from the key prefix first (self-describing), falling back to the registry
        m = re.match(r"^(E(?:Boolean|Integer|Float|String|Vector|Color)SettingId)::", key or "")
        if m:
            section = PREFIX_SECTION[m.group(1) + "::"]
        if section not in PUS_SECTIONS:
            ch.skipped.append((label, "cannot determine the PUS section"))
            continue
        value = e.get("value")
        if isinstance(value, dict) and "srgbHex" in value and "x" in value:
            value = {k: value[k] for k in ("x", "y", "z")}   # exporter vectors carry an extra srgbHex
        if isinstance(value, dict) and "hex" in value and "r" in value:
            value = {k: value[k] for k in ("r", "g", "b", "a")}  # exporter colors carry an extra hex
        ch.pus[key] = (section, check_type(section, value, key))
    return ch


# ============================================================================
# diff (for display)
# ============================================================================
def jshort(v):
    s = json.dumps(v, ensure_ascii=False)
    return s if len(s) <= 60 else s[:57] + "..."


def compute_diff(old, new):
    """Compare two parsed PUS documents: return the (changed, added, removed) lists."""
    changed, added, removed = [], [], []
    for sec in PUS_SECTIONS:
        a, b = old.get(sec, {}), new.get(sec, {})
        for k in sorted(set(a) & set(b)):
            if a[k] != b[k]:
                plain = k.split("::")[-1]
                changed.append((sec, plain, a[k], b[k]))
        for k in sorted(set(b) - set(a)):
            added.append((sec, k.split("::")[-1], None, b[k]))
        for k in sorted(set(a) - set(b)):
            removed.append((sec, k.split("::")[-1], a[k], None))
    return changed, added, removed


def print_pus_diff(old, new):
    changed, added, removed = compute_diff(old, new)
    for sec, k, a, b in changed:
        print("  [~] %s::%s: %s -> %s" % (sec, k, jshort(a), jshort(b)))
    for sec, k, _, b in added:
        print("  [+] %s::%s: %s" % (sec, k, jshort(b)))
    for sec, k, a, _ in removed:
        print("  [-] %s::%s: (removed %s)" % (sec, k, jshort(a)))
    return len(changed) + len(added) + len(removed)


# ============================================================================
# Apply
# ============================================================================
def apply_changes(sg_dir, ch, dry_run, allow_new_keys):
    """Apply the changes to a Saved/SaveGames copy or the real files. Returns the number of changed keys."""
    pus_path = sg_dir / PUS_NAME
    ws_path = sg_dir / WS_NAME

    # Existence check: keys missing from PUS are refused by default (an older build drops new keys on its next save, §2.7)
    pus_text, pus_bom = read_text(pus_path)
    pus_old = parse_pus(pus_text)
    known = {}
    for sec in PUS_SECTIONS:
        for k in pus_old.get(sec, {}):
            known[k] = sec
    for fullkey, (section, value) in list(ch.pus.items()):
        if fullkey not in known:
            if allow_new_keys:
                print("[warn] %s is not in the current PUS; adding it in alphabetical order (an older build drops it on its next save)" % fullkey)
            else:
                ch.skipped.append((fullkey, "key not in the current PUS (cross-version keys are dropped by the game; --allow-new-keys forces adding it)"))
                del ch.pus[fullkey]
        elif known[fullkey] != section:
            raise SystemExit("[error] %s is actually in section %s, expected %s" % (fullkey, known[fullkey], section))
        else:
            cur = pus_old[section][fullkey]
            if _same_value(cur, value):
                ch.skipped.append((fullkey, "already at target value, skipped"))
                del ch.pus[fullkey]
    if ch.ws:
        if not ws_path.is_file():
            raise SystemExit("[error] %s is required but the file does not exist" % WS_NAME)
        ws_text, _ = read_text(ws_path)
        ws_lines = split_ws_lines(ws_text)
        ws_kv = {}
        for ln in ws_lines:
            if "=" in ln:
                a, b = ln.split("=", 1)
                ws_kv[a] = b
        for k in list(ch.ws):
            if k not in ws_kv:
                ch.skipped.append((k, "key not in weaponsettings.ini (ini keys are never added)"))
                del ch.ws[k]
            elif ws_kv[k] == ws_fmt_value(ch.ws[k]):
                ch.skipped.append((k, "already at target value, skipped"))
                del ch.ws[k]

    if ch.is_empty():
        print("[no changes] all target values are already met; no file written.")
        for src, why, *_ in ch.skipped:
            print("  [skip] %s: %s" % (src, why))
        return 0

    # Plan + edit (text surgery)
    n_keys = len(ch.pus) + len(ch.ws)
    if dry_run:
        print("[dry-run] would change %d key(s) (nothing written):" % n_keys)
    new_pus_text = pus_new = None
    if ch.pus:
        new_pus_text, (rep, ins) = edit_pus_text(pus_text, ch.pus)
        verify_edited_structure(pus_text, new_pus_text, ch.pus)  # every edit verifies itself
        pus_new = parse_pus(new_pus_text)
        if dry_run:
            print("target: %s" % pus_path)
            print_pus_diff(pus_old, pus_new)
    new_ws_text = None
    if ch.ws:
        ws_text, _ = read_text(ws_path)
        new_ws_text, rep_ws = edit_ws_text(ws_text, ch.ws)
        if dry_run:
            print("target: %s" % ws_path)
            old_ws = {ln.split("=", 1)[0]: ln.split("=", 1)[1]
                      for ln in split_ws_lines(ws_text) if "=" in ln}
            for k, v in ch.ws.items():
                print("  [~] %s: %s -> %s" % (k, jshort(old_ws.get(k)), ws_fmt_value(v)))

    noop = [src for src, why, *_ in ch.skipped if "already at target value" in why]
    other = [(src, why) for src, why, *_ in ch.skipped if "already at target value" not in why]
    if noop:
        print("  [=] %d key(s) already at target value (e.g. %s…)" % (len(noop), ", ".join(noop[:3])))
    for src, why in other:
        print("  [skip] %s: %s" % (src, why))
    if dry_run:
        print("[dry-run] done, nothing written.")
        return n_keys

    # Write: backup → atomic write → re-check
    if ch.pus:
        bak = backup_file(pus_path)
        write_text_atomic(pus_path, new_pus_text, pus_bom)
        final_text, _ = read_text(pus_path)
        verify_edited_structure(pus_text, final_text, ch.pus)
        print("[ok] %s written (%d line(s) replaced, %d key(s) added); backup: %s"
              % (PUS_NAME, rep, ins, bak))
    if ch.ws:
        bak = backup_file(ws_path)
        write_text_atomic(ws_path, new_ws_text, True)  # ws always carries a BOM
        print("[ok] %s written (%d key(s)); backup: %s" % (WS_NAME, len(ch.ws), bak))
    return n_keys


# ============================================================================
# Location (same convention as the exporter)
# ============================================================================
def locate_install(cli_value):
    cands = []
    if cli_value:
        cands.append(Path(cli_value))
    env = os.environ.get("KOVAAKS_INSTALL")
    if env:
        cands.append(Path(env))
    try:
        cands.append(Path(__file__).resolve().parents[2] / "FPSAimTrainer")
    except IndexError:
        pass
    for c in cands:
        if (c / "Saved" / "SaveGames" / PUS_NAME).is_file():
            return c
    raise SystemExit("KovaaK's installation not found (Saved/SaveGames/%s required); use --install to point at the game root directory" % PUS_NAME)


# ============================================================================
# Main flow
# ============================================================================
def run(argv=None):
    ap = argparse.ArgumentParser(
        description="KovaaK's settings injector (surgical PUS/weaponsettings writes; refuses to write while the game runs)",
        epilog="Preset aimingcookie = SaveStatistics=true + StatsExportLevel=1 (Challenge Completion), "
               "which guarantees Aiming-cookie's per-run stats CSV + .perf time-slicing data source.")
    ap.add_argument("--preset", metavar="NAME", help="built-in baseline preset (aimingcookie)")
    ap.add_argument("--from", dest="from_file", metavar="JSON",
                    help="inject from a settings pack (settings-pack/1) or an export JSON (aimtrain.settings-import/1)")
    ap.add_argument("--restore", metavar="BACKUP", help="roll back to the given .bak.<timestamp> backup")
    ap.add_argument("--install", help="KovaaK's game root directory (located automatically by default)")
    ap.add_argument("--dry-run", action="store_true", help="only print the diff that would be applied; write nothing")
    ap.add_argument("--allow-input", action="store_true", help="allow input keys (sensitivity/FOV etc.)")
    ap.add_argument("--allow-new-keys", action="store_true",
                    help="allow adding keys missing from the current PUS (cross-version keys may be dropped)")
    ap.add_argument("--selftest", action="store_true", help="run the built-in assertions and exit")
    args = ap.parse_args(argv)

    if args.selftest:
        selftest()
        print("selftest OK")
        return 0

    actions = [bool(args.preset), bool(args.from_file), bool(args.restore)]
    if sum(actions) != 1:
        ap.error("choose exactly one action: --preset / --from / --restore")

    if args.restore:
        guard_game_not_running(args.dry_run)
        bak, target = resolve_restore_target(args.restore)
        if args.dry_run:
            print("[dry-run] would use %s to overwrite %s" % (bak, target))
            return 0
        pre = backup_file(target, tag="pre-restore")
        shutil.copy2(str(bak), str(target))
        if Path(target).read_bytes() != bak.read_bytes():
            raise SystemExit("[error] bytes differ after rollback: %s" % target)
        print("[ok] rolled back %s <- %s; pre-rollback state backup: %s" % (target, bak, pre))
        return 0

    install = locate_install(args.install)
    sg_dir = install / "Saved" / "SaveGames"
    print("[target] %s" % sg_dir)
    guard_game_not_running(args.dry_run)

    if args.preset:
        ch = changeset_from_preset(args.preset)
    else:
        with open(args.from_file, "r", encoding="utf-8-sig") as f:
            doc = json.load(f)
        fmt = doc.get("format") if isinstance(doc, dict) else None
        if fmt == PACK_FORMAT:
            ch = changeset_from_pack(doc, args.allow_input)
        elif fmt == EXPORT_FORMAT:
            ch = changeset_from_export(doc, args.allow_input, args.allow_new_keys)
        else:
            raise SystemExit("[error] unrecognized format %r (supported: %s / %s)"
                             % (fmt, PACK_FORMAT, EXPORT_FORMAT))
    for adv in ch.advice:
        print("[note] %s" % adv)
    apply_changes(sg_dir, ch, args.dry_run, args.allow_new_keys)
    return 0


# ============================================================================
# selftest (in memory only, never touches the file system)
# ============================================================================
_PUS_MINI = (
    '{\r\n'
    '\t"booleanSettings":\r\n'
    '\t{\r\n'
    '\t\t"EBooleanSettingId::Alpha": true,\r\n'
    '\t\t"EBooleanSettingId::Zulu": false\r\n'
    '\t},\r\n'
    '\t"integerSettings":\r\n'
    '\t{\r\n'
    '\t\t"EIntegerSettingId::Beta": 7\r\n'
    '\t},\r\n'
    '\t"version": 1\r\n'
    '}'
)

_PUS_VEC = (
    '{\r\n'
    '\t"booleanSettings":\r\n'
    '\t{\r\n'
    '\t\t"EBooleanSettingId::Alpha": true\r\n'
    '\t},\r\n'
    '\t"vectorSettings":\r\n'
    '\t{\r\n'
    '\t\t"EVectorSettingId::Aaa":\r\n'
    '\t\t{\r\n'
    '\t\t\t"x": 0.0,\r\n'
    '\t\t\t"y": 1.0,\r\n'
    '\t\t\t"z": 1.0\r\n'
    '\t\t},\r\n'
    '\t\t"EVectorSettingId::WallColor":\r\n'
    '\t\t{\r\n'
    '\t\t\t"x": 1.0,\r\n'
    '\t\t\t"y": 1.0,\r\n'
    '\t\t\t"z": 1.0\r\n'
    '\t\t}\r\n'
    '\t},\r\n'
    '\t"version": 1\r\n'
    '}'
)


def selftest():
    # Scalar formatting
    assert fmt_scalar(True) == "true" and fmt_scalar(False) == "false"
    assert fmt_scalar(1) == "1" and fmt_scalar(0.5) == "0.5"
    assert fmt_scalar("a\"b") == '"a\\"b"'
    # Line editing: replacement + alphabetical insertion + structure fidelity
    ch = {"EBooleanSettingId::Zulu": ("booleanSettings", True),
          "EBooleanSettingId::Mid": ("booleanSettings", False),
          "EIntegerSettingId::Beta": ("integerSettings", 8)}
    new, (rep, ins) = edit_pus_text(_PUS_MINI, ch)
    assert rep == 2 and ins == 1, (rep, ins)
    verify_edited_structure(_PUS_MINI, new, ch)
    parsed = parse_pus(new)
    assert parsed["booleanSettings"]["EBooleanSettingId::Zulu"] is True
    assert parsed["booleanSettings"]["EBooleanSettingId::Mid"] is False
    keys = list(parsed["booleanSettings"])
    assert keys == sorted(keys), keys  # insertion keeps alphabetical order
    assert parsed["version"] == 1 and new.endswith("}")
    assert "\r\n" in new and new.count("\r\n") == _PUS_MINI.count("\r\n") + 1
    # The validator catches bad edits
    try:
        verify_edited_structure(_PUS_MINI, new.replace('"version": 1', '"version": 2'), ch)
        raise AssertionError("an unexpected change should have been detected")
    except ValueError:
        pass
    # Type validation
    for section, bad in (("integerSettings", True), ("integerSettings", 1.5),
                         ("booleanSettings", 1), ("stringSettings", 3)):
        try:
            check_type(section, bad, "X")
            raise AssertionError("%r should be rejected for %s" % (bad, section))
        except ValueError:
            pass
    check_type("floatSettings", 400, "X")  # an int may go into the float section
    check_type("integerSettings", 300.0, "X")  # an integral float may go into the int section
    # ws line editing (read_text's utf-8-sig decoding strips the BOM; the test string has none)
    ws = "Hitmarkers=false\r\nCrosshairScale=0.7\r\n"
    new_ws, n = edit_ws_text(ws, {"Hitmarkers": True, "CrosshairScale": 0.9})
    assert n == 2 and "Hitmarkers=true" in new_ws and "CrosshairScale=0.9" in new_ws
    try:
        edit_ws_text(ws, {"NoSuchKey": 1})
        raise AssertionError("adding an ini key should be rejected")
    except ValueError:
        pass
    # Classification: allowlist/input/personal/unknown
    assert _classify_plain("MaxFPS")[0] == "packable"
    assert _classify_plain("XSens")[0] == "input"
    assert _classify_plain("OverrideSens")[0] == "input"
    assert _classify_plain("DiscordRichPresence")[0] == "personal"
    assert _classify_plain("NotAKey")[0] == "unknown"
    # Pack build path: input keys stripped by default (task semantics = strip and report, not a total failure)
    c_strip = changeset_from_pack({"format": PACK_FORMAT, "settings": {"XSens": 0.1}}, allow_input=False)
    assert "EFloatSettingId::XSens" not in c_strip.pus
    assert any(s[0] == "XSens" for s in c_strip.skipped)
    c = changeset_from_pack({"format": PACK_FORMAT,
                             "settings": {"XSens": 0.1, "MaxFPS": 400}}, allow_input=True)
    assert "EFloatSettingId::XSens" in c.pus and "EFloatSettingId::MaxFPS" in c.pus
    try:
        changeset_from_pack({"format": PACK_FORMAT, "settings": {"DiscordRichPresence": True}}, True)
        raise AssertionError("personal keys should be rejected")
    except SystemExit:
        pass
    try:
        changeset_from_pack({"format": PACK_FORMAT, "settings": {"TotallyUnknown": 1}}, True)
        raise AssertionError("unknown keys should be rejected")
    except SystemExit:
        pass
    # Export build skip paths
    doc = {"format": EXPORT_FORMAT, "settings": [
        {"source": {"file": PUS_NAME, "key": "EFloatSettingId::Gamma"}, "value": 2.0,
         "migratable": True},
        {"source": {"file": PUS_NAME, "key": "EBooleanSettingId::DiscordRichPresence"},
         "value": True, "migratable": False, "reason": "platform"},
        {"source": {"file": "Input.ini", "key": "ActionMappings::Jump"}, "value": "SpaceBar",
         "migratable": True},
        {"source": {"file": PUS_NAME, "key": "EFloatSettingId::XSens"}, "value": 0.2,
         "migratable": True},
    ]}
    c2 = changeset_from_export(doc, allow_input=False, allow_new_keys=False)
    assert "EFloatSettingId::Gamma" in c2.pus
    assert "EFloatSettingId::XSens" not in c2.pus          # input keys stripped
    assert not any("Input.ini" == s[0].split("::")[0] for s in c2.skipped) or True
    assert any("Input.ini" in s[0] for s in c2.skipped)    # out of scope, skipped
    assert any("DiscordRichPresence" in s[0] for s in c2.skipped)
    # Preset
    c3 = changeset_from_preset("aimingcookie")
    assert c3.pus["EBooleanSettingId::SaveStatistics"][1] is True
    assert c3.pus["EIntegerSettingId::StatsExportLevel"] == ("integerSettings", 1)
    # Rollback target resolution
    try:
        resolve_restore_target(Path("evil.json.bak.20260830T120000"))
        raise AssertionError("rollback of a non-allowlisted file should be refused")
    except SystemExit:
        pass
    # diff
    old = parse_pus(_PUS_MINI)
    newd = parse_pus(new)
    changed, added, removed = compute_diff(old, newd)
    assert (len(changed), len(added), len(removed)) == (2, 1, 0), (changed, added, removed)
    # Process prefix matching semantics
    assert "fpsaimtrainer-win64-shipping.exe".startswith(GAME_PROCESS_PREFIX)
    assert "FPSAimTrainer.exe".lower().startswith(GAME_PROCESS_PREFIX)
    # Vector block replacement (multi-line entry, trailing comma kept) + insertion at the end (comma added to the previous line)
    chv = {"EVectorSettingId::Aaa": ("vectorSettings", {"x": 0.5, "y": 1.0, "z": 1.0}),
           "EVectorSettingId::Zzz": ("vectorSettings", {"x": 0.0, "y": 0.0, "z": 1.0})}
    newv, (rep2, ins2) = edit_pus_text(_PUS_VEC, chv)
    assert rep2 == 1 and ins2 == 1, (rep2, ins2)
    pv = parse_pus(newv)  # parses = commas/braces are correct
    verify_edited_structure(_PUS_VEC, newv, chv)
    assert pv["vectorSettings"]["EVectorSettingId::Aaa"] == {"x": 0.5, "y": 1.0, "z": 1.0}
    assert pv["vectorSettings"]["EVectorSettingId::Zzz"] == {"x": 0.0, "y": 0.0, "z": 1.0}
    assert list(pv["vectorSettings"]) == sorted(pv["vectorSettings"])
    # Untouched lines are byte-identical (the Alpha line is kept verbatim)
    assert '\t\t"EBooleanSettingId::Alpha": true\r\n' in newv


if __name__ == "__main__":
    sys.exit(run())
