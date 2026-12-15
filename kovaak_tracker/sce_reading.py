"""Diagnosis scenario-reading context layer: reads all parameters of the local .sce and builds a "what this scenario trains" context descriptor.

Product module. The parsing core is ported from the research extractor `.zcode/route-mining/extract_full.py`
(copied and rewritten; nothing under .zcode is imported); .sce files are only read. All descriptor content is derived from
parameters + recipe-book mappings, with the mapping sources noted in comments:
- capability domain ↔ knob mapping: `.zcode/route-mining/capability-vocabulary.md` v1.2
- mechanism interpretation and generation discipline: `.zcode/route-mining/generation-rules.md` v0.2
- facts on the two major scoring camps / tier statistics: `.zcode/route-mining/parameter-distributions.md`

Two-layer structure (user ruling 2026-10-07: implementation mechanism ≠ training semantics):
- parameter_facts: what is configured, reported as is (including the list of dormant configs);
- training/economy/space: the training semantics the player actually experiences, derived from the fact layer by conversion criteria.

fail-open: .sce missing / parse failure / name mismatch → a descriptor with availability=unavailable;
never raises, never fabricates defaults, never blocks the main analysis flow.

Reference-chain discipline (config exists ≠ experienced): only configs reachable via the reference closure starting from AddedBots (the bots actually spawned this round)
enter the conclusions; configs in the BotCharacters palette that no spawn references are recorded in
dormant_profiles (dormant), and their parameters take no part in any derivation.
"""
from __future__ import annotations

import hashlib
import os
import re
from collections import OrderedDict
from pathlib import Path
from typing import Any

SCENARIO_READING_DESCRIPTOR_SCHEMA_VERSION = "scenario_reading_descriptor.v1"

# Same rule as _SCENARIO_DEFINITION_NAME in webapp/backend/kovaak_run_store.py
_SCENARIO_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,159}$")

MAX_LIST_LENGTH = 64
MAX_DORMANT = 32
MAX_TARGETS = 12
MAX_VALUE_CHARS = 40

PROFILE_FAMILIES = OrderedDict([
    ("Aim Profile", "aim_profiles"),
    ("Bot Profile", "bot_profiles"),
    ("Dodge Profile", "dodge_profiles"),
    ("Character Profile", "character_profiles"),
    ("Weapon Profile", "weapon_profiles"),
    ("Bot Rotation Profile", "bot_rotation_profiles"),
])
PROFILE_BUCKETS = tuple(PROFILE_FAMILIES.values())

# bot profile key → referenced profile bucket (ported from extract_full.BOT_REF_KEYS)
BOT_REF_KEYS = OrderedDict([
    ("DodgeProfileNames", "dodge_profiles"),
    ("AimingProfileNames", "aim_profiles"),
    ("WeaponsProfileNames", "weapon_profiles"),
    ("CharacterProfile", "character_profiles"),
])

_VEC3 = re.compile(r"^\s*Vector3\s+position\s+(\S+)\s+(\S+)\s+(\S+)")


class SceParseError(ValueError):
    """ .sce structurally corrupt: no header/profile can be extracted."""


def _split_names(value: str | None) -> list[str]:
    """Split a .sce reference list ("A;B;;C"). Ported from extract_full.split_names."""
    if value is None:
        return []
    return [s.strip() for s in str(value).split(";") if s.strip()]


def _truthy(value: str | None) -> bool:
    return str(value).strip().casefold() == "true"


def _num(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        parsed = float(value)
    except ValueError:
        return None
    return parsed


def _norm_name(value: str) -> str:
    return " ".join(value.split()).casefold()


def _parse_sections(text: str) -> tuple[dict[str, str], list[tuple[str, dict[str, str]]]]:
    """Parse a .sce into (header, [(section name, key-value dict), ...]). Ported from
    extract_full.parse_sections: every section instance is kept separately; the Map Data section is skipped."""
    header: dict[str, str] = OrderedDict()
    sections: list[tuple[str, dict[str, str]]] = []
    cur: dict[str, str] | None = None
    in_map = False
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("[") and s.endswith("]"):
            name = s[1:-1].strip()
            cur = OrderedDict()
            sections.append((name, cur))
            in_map = name == "Map Data"
            continue
        if in_map or "=" not in s or not s:
            continue
        key, _, value = s.partition("=")
        if cur is None:
            header[key.strip()] = value.strip()
        else:
            cur[key.strip()] = value.strip()
    if not header and not sections:
        raise SceParseError("no header or sections recognized")
    return header, sections


def _parse_map_data(text: str) -> dict[str, Any]:
    """Parse entity statistics of the [Map Data] Reflex block. Ported from extract_full.parse_map_data,
    keeping only what the product needs: entity counts + PlayerSpawn/Target coordinate bbox."""
    in_map = False
    counts: dict[str, int] = OrderedDict()
    cur_type: str | None = None
    spawn_coords: list[list[float]] = []
    target_coords: list[list[float]] = []
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("[") and s.endswith("]"):
            in_map = s[1:-1].strip() == "Map Data"
            cur_type = None
            continue
        if not in_map:
            continue
        if s.startswith("type "):
            cur_type = s[5:].strip()
            counts[cur_type] = counts.get(cur_type, 0) + 1
            continue
        if cur_type is None:
            continue
        m = _VEC3.match(line)
        if not m:
            continue
        xyz = [float(m.group(1)), float(m.group(2)), float(m.group(3))]
        if cur_type == "PlayerSpawn":
            spawn_coords.append(xyz)
        elif cur_type == "Target":
            target_coords.append(xyz)

    def bbox(coords: list[list[float]]) -> dict[str, Any]:
        if not coords:
            return {"count": 0, "span": None}
        xs, ys, zs = zip(*coords)
        spans = [max(vals) - min(vals) for vals in (xs, ys, zs)]
        return {"count": len(coords), "span": spans}

    return {
        "entity_counts": counts,
        "player_spawns": bbox(spawn_coords),
        "map_targets": bbox(target_coords),
    }


class _SceDocument:
    """A parsed .sce document: header + per-bucket profile instances + reference closure."""

    def __init__(self, data: bytes) -> None:
        try:
            text = data.decode("utf-8-sig", errors="replace")
        except (UnicodeDecodeError, ValueError) as exc:  # pragma: no cover - replace never raises
            raise SceParseError(f"decode failed: {exc}") from exc
        self.header, sections = _parse_sections(text)
        self.map_data = _parse_map_data(text)
        self.buckets: dict[str, list[dict[str, str]]] = {b: [] for b in PROFILE_BUCKETS}
        self.abilities: list[dict[str, str]] = []
        for sec_name, kv in sections:
            bucket = PROFILE_FAMILIES.get(sec_name)
            if bucket is not None:
                entry = dict(kv)
                entry["profile_name"] = kv.get("Name", "")
                self.buckets[bucket].append(entry)
            elif sec_name in {
                "Weapon Ability Profile", "Movement Ability Profile",
                "Melee Ability Profile", "Sprint Ability Profile",
            }:
                entry = dict(kv)
                entry["section"] = sec_name
                self.abilities.append(entry)

        # —— Reference closure (config exists ≠ experienced) ——
        # Active seeds = AddedBots spawn entries (.bot→bot profile, .rot→rotation) + the player
        # character chain (header PlayerCharacters). When AddedBots has no valid spawn, fall back to
        # BotCharacters (recording activation_basis, fail-open).
        self._index: dict[str, dict[str, list[dict[str, str]]]] = {}
        for bucket in PROFILE_BUCKETS:
            idx: dict[str, list[dict[str, str]]] = {}
            for entry in self.buckets[bucket]:
                idx.setdefault(entry["profile_name"], []).append(entry)
            self._index[bucket] = idx
        self.activation_basis = "added_bots"
        added = self._resolve_spawn_entries(self.header.get("AddedBots", ""))
        if not added["bot_names"] and not added["rotation_names"]:
            added = self._resolve_spawn_entries(self.header.get("BotCharacters", ""))
            self.activation_basis = "bot_characters_fallback"
        self._active: dict[str, set[str]] = {b: set() for b in PROFILE_BUCKETS}
        for name in added["bot_names"]:
            self._active["bot_profiles"].add(name.casefold())
        for name in added["rotation_names"]:
            self._active["bot_rotation_profiles"].add(name.casefold())
        for name in _split_names(self.header.get("PlayerCharacters", "")):
            self._active["character_profiles"].add(name.casefold())
        self._close_references()
        self.bot_instances = added["bot_instances"]
        self.bot_spawn_names = added["spawn_stems"]

    def _resolve_spawn_entries(self, raw: str) -> dict[str, Any]:
        bot_names: list[str] = []
        rotation_names: list[str] = []
        instances = 0
        for item in _split_names(raw):
            stem, ext = os.path.splitext(item)
            if ext == ".bot":
                instances += 1
                if self._resolve("bot_profiles", stem):
                    bot_names.append(stem)
            elif ext == ".rot":
                instances += 1
                if self._resolve("bot_rotation_profiles", stem):
                    rotation_names.append(stem)
        return {
            "bot_names": bot_names,
            "rotation_names": rotation_names,
            "bot_instances": instances,
            # Per-instance bot profile names (with duplicates), for per-instance aggregation in the fact layer
            "spawn_stems": [
                os.path.splitext(item)[0]
                for item in _split_names(raw)
                if os.path.splitext(item)[1] in (".bot", ".rot")
            ],
        }

    def _resolve(self, bucket: str, name: str) -> list[dict[str, str]]:
        """Resolve profile instances by name; exact first, then case-insensitive (ported from extract_full._resolve)."""
        hits = self._index[bucket].get(name)
        if hits:
            return hits
        low = name.casefold()
        return [
            entry
            for key, entries in self._index[bucket].items()
            if key.casefold() == low
            for entry in entries
        ]

    def _close_references(self) -> None:
        """Fixed-point closure: active bot → the buckets it references; active character → its weapons;
        active rotation → its bots. Propagates only within the active set (dormant configs do not leak out)."""
        for _ in range(len(self.buckets) * MAX_LIST_LENGTH):
            changed = False
            for name in list(self._active["bot_profiles"]):
                for bot in self._resolve("bot_profiles", name):
                    for key, bucket in BOT_REF_KEYS.items():
                        for ref in _split_names(bot.get(key)):
                            if ref.casefold() not in self._active[bucket]:
                                if self._resolve(bucket, ref):
                                    self._active[bucket].add(ref.casefold())
                                    changed = True
            for name in list(self._active["character_profiles"]):
                for char in self._resolve("character_profiles", name):
                    for ref in _split_names(char.get("WeaponProfileNames")):
                        if ref.casefold() not in self._active["weapon_profiles"]:
                            if self._resolve("weapon_profiles", ref):
                                self._active["weapon_profiles"].add(ref.casefold())
                                changed = True
            for name in list(self._active["bot_rotation_profiles"]):
                for rot in self._resolve("bot_rotation_profiles", name):
                    for ref in _split_names(rot.get("ProfileNames")):
                        if ref.casefold() not in self._active["bot_profiles"]:
                            if self._resolve("bot_profiles", ref):
                                self._active["bot_profiles"].add(ref.casefold())
                                changed = True
            if not changed:
                break

    def is_active(self, bucket: str, entry: dict[str, str]) -> bool:
        return entry["profile_name"].casefold() in self._active[bucket]

    def active_entries(self, bucket: str) -> list[dict[str, str]]:
        return [e for e in self.buckets[bucket] if self.is_active(bucket, e)]

    def dormant_entries(self) -> list[tuple[str, dict[str, str]]]:
        result: list[tuple[str, dict[str, str]]] = []
        for bucket in PROFILE_BUCKETS:
            for entry in self.buckets[bucket]:
                if not self.is_active(bucket, entry):
                    result.append((bucket, entry))
        return result


# ---------------------------------------------------------------------------
# Fact-layer assembly
# ---------------------------------------------------------------------------

def _character_facts(char: dict[str, str]) -> dict[str, Any]:
    respawn_min = _num(char.get("MinRespawnDelay"))
    respawn_max = _num(char.get("MaxRespawnDelay"))
    return {
        "name": char.get("profile_name", ""),
        "max_speed": _num(char.get("MaxSpeed")),
        "max_health": _num(char.get("MaxHealth")),
        "main_bb_radius": _num(char.get("MainBBRadius")),
        "main_bb_type": char.get("MainBBType") or None,
        "movement_type": char.get("MovementType") or None,
        "gravity": _num(char.get("Gravity")),
        "jump_velocity": _num(char.get("JumpVelocity")),
        "is_flyer": _truthy(char.get("IsFlyer")),
        "respawn_delay_s": [respawn_min, respawn_max],
        "health_regen_per_sec": _num(char.get("HealthRegenPerSec")),
    }


def _dodge_facts(dodge: dict[str, str] | None) -> dict[str, Any] | None:
    if dodge is None:
        return None
    return {
        "name": dodge.get("profile_name", ""),
        "toggle_left_right": _truthy(dodge.get("ToggleLeftRight")),
        "lr_time_change_s": [
            _num(dodge.get("MinLRTimeChange")), _num(dodge.get("MaxLRTimeChange")),
        ],
        "fb_time_change_s": [
            _num(dodge.get("MinFBTimeChange")), _num(dodge.get("MaxFBTimeChange")),
        ],
        "jump_frequency": _num(dodge.get("JumpFrequency")),
        "crouch_on_ground_frequency": _num(dodge.get("CrouchOnGroundFrequency")),
        "target_strafe_override": dodge.get("TargetStrafeOverride") or None,
        "target_distance": [
            _num(dodge.get("MinTargetDistance")), _num(dodge.get("MaxTargetDistance")),
        ],
    }


def _weapon_facts(weapon: dict[str, str]) -> dict[str, Any]:
    magazine = _num(weapon.get("MagazineMax"))
    return {
        "name": weapon.get("profile_name", ""),
        "type": weapon.get("Type") or None,
        "category": weapon.get("Category") or None,
        "time_between_shots_s": _num(weapon.get("TimeBetweenShots")),
        "shots_per_click": _num(weapon.get("ShotsPerClick")),
        "damage_per_shot": _num(weapon.get("DamagePerShot")),
        "magazine_max": int(magazine) if magazine is not None else None,
        "ammo_reloaded_on_kill": int(
            bounce
        ) if (bounce := _num(weapon.get("AmmoReloadedOnKill"))) is not None else None,
        "reload_time_from_empty_s": _num(weapon.get("ReloadTimeFromEmpty")),
        "headshot_multiplier": _num(weapon.get("HeadshotMultiplier")),
    }


def _scoring_facts(header: dict[str, str]) -> dict[str, Any]:
    timescale = _num(header.get("Timescale"))
    return {
        "score_per_kill": _num(header.get("ScorePerKill")),
        "score_per_damage": _num(header.get("ScorePerDamage")),
        "score_per_time": _num(header.get("ScorePerTime")),
        "score_to_win": _num(header.get("ScoreToWin")),
        "score_mult_accuracy": _truthy(header.get("ScoreMultAccuracy")),
        "score_mult_kill_efficiency": _truthy(header.get("ScoreMultKillEfficiency")),
        "score_loss_per_miss": _num(header.get("ScoreLossPerMiss")),
        "score_loss_per_damage_taken": _num(header.get("ScoreLossPerDamageTaken")),
        "time_refilled_by_kill_s": _num(header.get("TimeRefilledByKill")),
        "time_limit_s": _num(header.get("Timelimit")),
        "timescale": timescale,
        "invincible_bots": _truthy(header.get("InvincibleBots")),
    }


def _targets_facts(doc: _SceDocument) -> list[dict[str, Any]]:
    # Multiple instances of a same-named bot are reported once (instance count) — for the semantics of the on-screen bot config count see
    # the parameter-distributions D6 addendum (the config count approximates the on-screen upper bound).
    seen: dict[str, dict[str, Any]] = {}
    for name in doc.bot_spawn_names:
        bot = doc._resolve("bot_profiles", name)  # noqa: SLF001 - module-internal use
        if not bot:
            continue
        profile = bot[0]
        key = profile["profile_name"].casefold()
        if key in seen:
            seen[key]["instances"] += 1
            continue
        char_name = next(iter(_split_names(profile.get("CharacterProfile"))), None)
        char_hits = doc._resolve("character_profiles", char_name) if char_name else []
        char = char_hits[0] if char_hits else None
        dodge_name = next(iter(_split_names(profile.get("DodgeProfileNames"))), None)
        dodge_hits = doc._resolve("dodge_profiles", dodge_name) if dodge_name else []
        dodge = dodge_hits[0] if dodge_hits else None
        target = {
            "bot_profile": profile["profile_name"],
            "spawned_via": "AddedBots",
            "instances": 1,
            "character": _character_facts(char) if char else None,
            "dodge": _dodge_facts(dodge),
        }
        # movement_inert: a direction-change config is attached but the main target's MaxSpeed<=0 → no movement happens,
        # presenting as "relocate after kill" (the parameter anchor of the implementation-mechanism ≠ training-semantics conversion criterion).
        max_speed = (target["character"] or {}).get("max_speed") or 0.0
        movement_none = (
            (target["character"] or {}).get("movement_type", "Base") == "None"
        )
        target["dodge"]["movement_inert"] = bool(
            target["dodge"]
        ) and (max_speed <= 0 or movement_none)
        seen[key] = target
    return list(seen.values())[:MAX_TARGETS]


# ---------------------------------------------------------------------------
# Training-semantics conversion (user ruling 2026-10-07)
# ---------------------------------------------------------------------------

def _training(facts: dict[str, Any]) -> dict[str, Any]:
    """Conversion criterion: distinguish "alive and moving continuously for you to follow" from "movement whose purpose is relocating/appearing".

    - Stationary target (MaxSpeed=0 / MovementType=None): static clicking; if scored by kills, judge
      reposition_style (fast death + kill scoring → the movement config serves "a new position appears after death").
    - Moving target: held fire (full-auto/≤0.02s) + damage or invincible context → continuous tracking; otherwise (semi-auto
      + kill scoring, typically the pasu family) → dynamic clicking (confirmation and speed matching, C91).
    Reading sources: capability-vocabulary.md domain 1 boundary/domain 2/domain 5, chains C88/C91.
    """
    targets = facts["targets"]
    if not targets:
        return {
            "semantics": "unknown",
            "semantics_basis": "no_active_targets",
            "primary_domain": None,
            "domains": [],
            "rationale": "The local .sce has no active target config referenced by a spawn; the training semantics cannot be derived.",
        }
    chars = [t["character"] for t in targets if t["character"]]
    moves = any(
        (c.get("max_speed") or 0.0) > 0 and c.get("movement_type") != "None"
        for c in chars
    )
    scoring = facts["scoring"]
    kill_camp = (scoring["score_per_kill"] or 0.0) > 0
    damage_camp = (
        (scoring["score_per_damage"] or 0.0) > 0 or scoring["invincible_bots"]
    )
    weapon = facts["player_weapon"]
    hold_fire = bool(weapon) and (
        weapon.get("category") == "FullyAuto"
        or (weapon.get("time_between_shots_s") is not None
            and weapon["time_between_shots_s"] <= 0.02)
    )
    if not moves:
        if kill_camp:
            basis = "reposition_style"
            primary = "static_positioning"
            domains = ["static_positioning"]
            rationale = (
                "The main target has a direction-change config but MaxSpeed=0 with kill scoring: the movement config serves "
                "\u201cclear one, and another appears in a new position\u201d — training semantics = static clicking (relocation style)."
            )
        else:
            basis = "static_targets"
            primary = "static_positioning"
            domains = ["static_positioning"]
            rationale = "Main target stationary (MaxSpeed=0 and no kill-scoring structure): static clicking."
    elif hold_fire and (damage_camp or not kill_camp):
        basis = "sustained_hold_fire"
        primary = "smooth_tracking"
        domains = ["smooth_tracking"]
        rationale = (
            "Target moving + continuous fire (full-auto / very short shot interval) + damage context: output = sustained time on target; "
            "training semantics = continuous tracking (smoothness and speed matching)."
        )
    else:
        basis = "moving_target_clicking"
        primary = "confirm_timing"
        domains = ["confirm_timing", "smooth_tracking"]
        rationale = (
            "Target moving + click-style fire + kill scoring: trains confirmation and speed matching when clicking moving targets "
            "(long direction-change periods provide a readable window: align direction and speed first, then commit)."
        )
    if primary == "static_positioning":
        # Domain 4 (the micro-target tier r4–24 makes micro-adjustment the explicit main task) + domain 5 (limited ammo + post-kill ammo refund forces confirmation)
        small_target = any(
            (c.get("main_bb_radius") is not None and 0 < c["main_bb_radius"] <= 24)
            for c in chars
        )
        if small_target:
            domains.append("micro_adjust")
        if "ammo_economy" in (facts.get("_economy_structures") or []):
            domains.append("confirm_timing")
    return {
        "semantics": {
            "reposition_style": "static_clicking",
            "static_targets": "static_clicking",
            "moving_target_clicking": "dynamic_clicking",
            "sustained_hold_fire": "continuous_tracking",
        }[basis],
        "semantics_basis": basis,
        "primary_domain": primary,
        "domains": list(dict.fromkeys(domains)),
        "rationale": rationale,
    }


# ---------------------------------------------------------------------------
# Reading scope (the branch key of work order ⑤): speed throughput / precision terminal / generic
# ---------------------------------------------------------------------------

# Lower bound of the giant-target tier (cm). Active main-target radius in a static-clicking scenario ≥ this tier = generous precision, throughput first
# (Tile Frenzy r100 / 6 Tile Jumbo Frenzy r150 / Valorant One Taps r100,
# source: .zcode/route-mining/mechanics-db.md fingerprint master table + full_extract/_index.json).
SPEED_THROUGHPUT_MIN_BB_RADIUS_CM = 100.0

READING_SCOPE_SPEED_THROUGHPUT = "speed_throughput"
READING_SCOPE_PRECISION_TERMINAL = "precision_terminal"
READING_SCOPE_GENERIC = "generic"


def reading_scope(descriptor: dict[str, Any] | None) -> str:
    """Derive the advice reading scope from the descriptor (work order ⑤: the key for "judgment thresholds branch by semantics").

    Criteria (capability-vocabulary.md domain 3/domain 4 + mechanics-db tier facts):
    - only static_clicking semantics are tiered; dynamic_clicking / continuous_tracking /
      unavailable are always generic (keep the existing judgment, no hasty verdicts).
    - micro-target tier (any active main target with 0 < r ≤ 24; domain 4 "micro-adjustment becomes the explicit main task") → precision_terminal.
    - giant-target tier (any active main target with r ≥ 100) → speed_throughput: a relocation-style clicking
      scenario with generous precision, where small end-stage reverse corrections are more likely a pacing cost than an under-control pathology.
    - middle tier (r 25–99, e.g. 1w6ts small r60) → generic.
    Known boundary (pending Diandian's review): Valorant One Taps (r100, long range, small angular size, practiced by the community as precision aim)
    is parametrically isomorphic to Tile Frenzy; the descriptor cannot tell them apart, so both fall into speed_throughput.
    """
    if not isinstance(descriptor, dict) or descriptor.get("availability") != "available":
        return READING_SCOPE_GENERIC
    training = descriptor.get("training")
    if not isinstance(training, dict) or training.get("semantics") != "static_clicking":
        return READING_SCOPE_GENERIC
    radii: list[float] = []
    for target in (descriptor.get("parameter_facts") or {}).get("targets") or []:
        if not isinstance(target, dict):
            continue
        character = target.get("character")
        radius = (character or {}).get("main_bb_radius") if isinstance(character, dict) else None
        if isinstance(radius, (int, float)) and not isinstance(radius, bool):
            radii.append(float(radius))
    if any(0 < r <= 24 for r in radii):
        return READING_SCOPE_PRECISION_TERMINAL
    if any(r >= SPEED_THROUGHPUT_MIN_BB_RADIUS_CM for r in radii):
        return READING_SCOPE_SPEED_THROUGHPUT
    return READING_SCOPE_GENERIC


# ---------------------------------------------------------------------------
# Economy structure / spatial distribution / evidence chain
# ---------------------------------------------------------------------------

def _economy(facts: dict[str, Any]) -> dict[str, Any]:
    """Scoring camp / multiplier / penalty shape. Sources: parameter-distributions D5 two major camps;
    generation-rules discipline 5 (penalty keys are rarely used), discipline 10 (distinguishing the two refill keys:
    ammo refund = Weapon Profile.AmmoReloadedOnKill, time refill = header.TimeRefilledByKill)."""
    scoring = facts["scoring"]
    if (scoring["score_per_kill"] or 0.0) > 0:
        camp = "kill"
    elif (scoring["score_per_damage"] or 0.0) > 0:
        camp = "damage"
    elif (scoring["score_per_time"] or 0.0) > 0:
        camp = "time"
    else:
        camp = "none"
    multipliers = []
    if scoring["score_mult_accuracy"]:
        multipliers.append("accuracy")
    if scoring["score_mult_kill_efficiency"]:
        multipliers.append("kill_efficiency")
    multiplier = "+".join(multipliers) if multipliers else "none"
    penalties = []
    if (scoring["score_loss_per_miss"] or 0.0) > 0:
        penalties.append("miss")
    if (scoring["score_loss_per_damage_taken"] or 0.0) > 0:
        penalties.append("damage_taken")
    penalty = "+".join(penalties) if penalties else "none"
    weapon = facts["player_weapon"] or {}
    magazine = weapon.get("magazine_max") or 0
    bounce = weapon.get("ammo_reloaded_on_kill") or 0
    time_refill = scoring["time_refilled_by_kill_s"] or 0.0
    structures: list[str] = []
    ammo: dict[str, Any] | None = None
    if magazine > 0:
        ammo = {
            "magazine_max": magazine,
            "ammo_reloaded_on_kill": bounce,
            "time_refilled_by_kill_s": time_refill,
        }
        if bounce > 0:
            structures.append("ammo_economy")  # ammo-economy type: hits sustain you
    if time_refill > 0:
        structures.append("time_refill")  # kills give time back (rarely used tier)
    if multiplier != "none":
        structures.append("multiplier_dilution")  # multiplier-dilution type: greedy speed dilutes the score
    if penalty != "none":
        structures.append("penalty")
    return {
        "scoring_camp": camp,
        "multiplier": multiplier,
        "penalty": penalty,
        "structures": structures,
        **({"ammo": ammo} if ammo is not None else {}),
    }


def _space(doc: _SceDocument, facts: dict[str, Any]) -> dict[str, Any]:
    """Spatial distribution tier (vocabulary domain 3 v1.1: wide >1500uu = long-flick chains / narrow <500uu = fast micro-adjustment /
    medium 500–1500uu; for scenarios without a spawn grid (44%) the distribution axis is carried by Dodge's Min/MaxTargetDistance
    — parameter-distributions D6)."""
    spawns = doc.map_data["player_spawns"]
    span = spawns["span"]
    if spawns["count"] > 0 and span is not None:
        max_span = max(span)
        if max_span > 1500:
            tier = "wide"
        elif max_span >= 500:
            tier = "medium"
        else:
            tier = "narrow"
        return {
            "tier": tier,
            "max_span_uu": max_span,
            "spawn_count": spawns["count"],
            "basis": "player_spawn_grid",
        }
    band = None
    for target in facts["targets"]:
        dodge = target.get("dodge")
        if dodge and all(v is not None for v in dodge.get("target_distance") or []):
            band = dodge["target_distance"]
            break
    return {
        "tier": "unknown",
        "max_span_uu": None,
        "spawn_count": 0,
        "basis": "dodge_target_distance",
        **({"target_distance_band": band} if band is not None else {}),
    }


def _evidence(doc: _SceDocument, facts: dict[str, Any]) -> list[dict[str, str]]:
    """Mechanism evidence: each conclusion carries a key name + value. Key names are the real full_extract keys (section.key)."""
    rows: list[dict[str, str]] = []

    def add(claim: str, key: str, value: Any) -> None:
        text = "" if value is None else str(value)
        rows.append({"claim": claim, "key": key, "value": text[:MAX_VALUE_CHARS]})

    weapon = facts["player_weapon"]
    if weapon:
        if weapon.get("category"):
            add(
                "Tap vs hold: semi-auto = priced per click, full-auto = continuous fire "
                "(the 0.01/0.1 fire-rate bimodality is the strongest family discriminator key, D7)",
                "Weapon Profile.Category", weapon["category"],
            )
        if weapon.get("time_between_shots_s") is not None:
            add("Shot interval", "Weapon Profile.TimeBetweenShots", weapon["time_between_shots_s"])
        if (weapon.get("magazine_max") or 0) > 0:
            add(
                "Limited ammo: wild flicks turn into ammo loss (domain 3/domain 4 limited-ammo row)",
                "Weapon Profile.MagazineMax", weapon["magazine_max"],
            )
        if (weapon.get("ammo_reloaded_on_kill") or 0) > 0:
            add(
                "Ammo refund on kill = hits sustain you (two-key distinction: not header.TimeRefilledByKill)",
                "Weapon Profile.AmmoReloadedOnKill", weapon["ammo_reloaded_on_kill"],
            )
    for target in facts["targets"]:
        char = target["character"] or {}
        dodge = target["dodge"] or {}
        if dodge:
            tag = " (config attached but main target MaxSpeed=0, not in effect)" if dodge.get("movement_inert") else ""
            add(
                f"Direction-change period LR {dodge['lr_time_change_s'][0]}–"
                f"{dodge['lr_time_change_s'][1]}s{tag} (domain 1: shorter = more frequent direction changes; "
                "the long-period tier removes the direction-change variable and belongs to smoothness/confirmation)",
                "Dodge Profile.MinLRTimeChange", dodge["lr_time_change_s"][0],
            )
            add("Direction-change period upper bound", "Dodge Profile.MaxLRTimeChange", dodge["lr_time_change_s"][1])
            if (dodge.get("jump_frequency") or 0) > 0:
                add(
                    "Jump frequency: the vertical component breaks up the wrist segment (domain 1 vertical row)",
                    "Dodge Profile.JumpFrequency", dodge["jump_frequency"],
                )
        if char:
            add(
                "Main target speed: 0 = relocation-style presentation / >0 = keeps moving while alive",
                "Character Profile.MaxSpeed", char.get("max_speed"),
            )
            if (char.get("max_health") or 0) == 1:
                add(
                    "One-shot kill: fast-dying target; the micro-adjustment window comes from scoring rather than health (D2)",
                    "Character Profile.MaxHealth", char["max_health"],
                )
            gravity = char.get("gravity") or 0.0
            jump_v = char.get("jump_velocity") or 0.0
            if char.get("is_flyer") or (0 < gravity <= 1 and jump_v >= 900):
                add(
                    "Jump float implementation (pasu ball hang time: low Gravity + high JumpVelocity, D11 form 1)",
                    "Character Profile.Gravity", char.get("gravity"),
                )
                add("Jump float implementation", "Character Profile.JumpVelocity", char.get("jump_velocity"))
            if (char.get("respawn_delay_s") or [None])[0] is not None:
                add(
                    "Respawn rhythm (D9 three tiers: 0.001 high-density target refresh / 0.1 fast / 1–5 realistic)",
                    "Character Profile.MinRespawnDelay", char["respawn_delay_s"][0],
                )
    scoring = facts["scoring"]
    add(
        "Scoring camp (D5 two major camps: pure kill ≈ clicking / pure damage ≈ tracking)",
        "header.ScorePerKill", scoring["score_per_kill"],
    )
    if (scoring["score_per_damage"] or 0.0) > 0:
        add("Damage scoring: output = sustained time on target", "header.ScorePerDamage", scoring["score_per_damage"])
    if scoring["score_mult_accuracy"]:
        add(
            "Accuracy multiplier: greedy speed dilutes the score (multiplier-dilution type; frogClick discrepancy warning: "
            "this is indirect pricing)",
            "header.ScoreMultAccuracy", "true",
        )
    if (scoring["score_loss_per_miss"] or 0.0) > 0:
        add(
            "Miss penalty: shooting early costs points directly (heavy knob, only in a few scenarios, discipline 5)",
            "header.ScoreLossPerMiss", scoring["score_loss_per_miss"],
        )
    timescale = scoring.get("timescale")
    if timescale is not None and timescale != 1.0:
        add(
            "Timescale dose (domain 9: 0.5–0.94 learn the pattern / 1.5–2.0 pressure reactions)",
            "header.Timescale", timescale,
        )
    space = facts["space"]
    if space["basis"] == "player_spawn_grid":
        add(
            f"Spawn grid span → {space['tier']} distribution tier "
            "(domain 3: wide = long-flick chains / narrow = fast micro-adjustment / medium = transition band)",
            "map_data.player_spawn_summary.span", space.get("max_span_uu"),
        )
    else:
        add(
            "No spawn grid: the distribution axis is carried by Dodge's Min/MaxTargetDistance (D6)",
            "Dodge Profile.MinTargetDistance",
            (space.get("target_distance_band") or [None])[0],
        )
    return rows


# ---------------------------------------------------------------------------
# Public interface
# ---------------------------------------------------------------------------

def reading_unavailable(display_name: str, reason: str) -> dict[str, Any]:
    """Build an unavailable descriptor (the unified fail-open shape, reusable by external callers)."""
    return {
        "schema_version": SCENARIO_READING_DESCRIPTOR_SCHEMA_VERSION,
        "display_name": display_name,
        "availability": "unavailable",
        "reason": reason,
    }


_unavailable = reading_unavailable  # short name kept for module-internal use


def build_scenario_reading_descriptor(data: bytes, *, display_name: str) -> dict[str, Any]:
    """Build the context descriptor from .sce bytes. Any failure returns an unavailable descriptor (fail-open)."""
    try:
        doc = _SceDocument(data)
    except SceParseError:
        return _unavailable(display_name, "sce_parse_failed")
    except Exception:  # noqa: BLE001 - scenario reading must never block the main analysis flow
        return _unavailable(display_name, "sce_parse_failed")
    header_name = doc.header.get("Name", "")
    if header_name and _norm_name(header_name) != _norm_name(display_name):
        return _unavailable(display_name, "display_name_mismatch")
    facts: dict[str, Any] = {
        "activation_basis": doc.activation_basis,
        "bot_count": doc.bot_instances,
        "targets": _targets_facts(doc),
        "player_weapon": None,
        "scoring": _scoring_facts(doc.header),
        "rotation_profiles": [
            e["profile_name"] for e in doc.active_entries("bot_rotation_profiles")
        ],
        "dormant_profiles": [
            {"profile": e["profile_name"], "family": bucket}
            for bucket, e in doc.dormant_entries()[:MAX_DORMANT]
        ],
    }
    player_name = next(
        iter(_split_names(doc.header.get("PlayerCharacters", ""))), None,
    )
    if player_name:
        player_hits = doc._resolve("character_profiles", player_name)
        if player_hits:
            weapon_name = next(
                iter(_split_names(player_hits[0].get("WeaponProfileNames"))), None,
            )
            if weapon_name:
                weapon_hits = doc._resolve("weapon_profiles", weapon_name)
                if weapon_hits:
                    facts["player_weapon"] = _weapon_facts(weapon_hits[0])
    facts["space"] = _space(doc, facts)
    facts["_economy_structures"] = _economy(facts)["structures"]
    training = _training(facts)
    economy = _economy(facts)
    descriptor: dict[str, Any] = {
        "schema_version": SCENARIO_READING_DESCRIPTOR_SCHEMA_VERSION,
        "display_name": display_name,
        "source_sha256": hashlib.sha256(data).hexdigest(),
        "availability": "available",
        "parameter_facts": {
            key: facts[key]
            for key in (
                "activation_basis", "bot_count", "targets", "player_weapon",
                "scoring", "rotation_profiles", "dormant_profiles",
            )
        },
        "training": training,
        "mechanism_evidence": _evidence(doc, facts),
        "economy": economy,
        "space": {
            key: facts["space"][key]
            for key in ("tier", "max_span_uu", "spawn_count", "basis")
            if key in facts["space"]
        }
        | (
            {"target_distance_band": facts["space"]["target_distance_band"]}
            if "target_distance_band" in facts["space"] else {}
        ),
        "knowledge_refs": [
            "capability-vocabulary.md v1.2",
            "generation-rules.md v0.2",
            "parameter-distributions.md D5/D6/D7/D9/D11",
        ],
    }
    return descriptor


def _scenario_file_pools(install_dir: Path) -> list[tuple[str, str | None, Path]]:
    """Priority-ordered .sce search pools (local first, workshop sorted by directory name).

    Same candidate layout as read_scenario_reading_from_dirs: local Scenarios first,
    then <steamapps>/workshop/content/824270/<id>/. Returns (origin, workshop_id,
    directory); the directory may not exist (callers tolerate each one).
    """
    pools: list[tuple[str, str | None, Path]] = [
        (
            "local_scenarios",
            None,
            install_dir / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios",
        ),
    ]
    # workshop layout: <steamapps>/workshop/content/824270/<workshop_id>/<name>.sce,
    # install root = <steamapps>/common/<KovaaK root> → parents[1] = <steamapps>
    parents = install_dir.parents
    if len(parents) >= 2:
        workshop_root = parents[1] / "workshop" / "content" / "824270"
        if workshop_root.is_dir():
            for child in sorted(workshop_root.iterdir())[:2000]:
                if child.is_dir():
                    pools.append(("workshop", child.name, child))
    return pools


def _spawned_bot_instances(doc: _SceDocument) -> list[str]:
    """Expand bot profile names per spawn slot (including duplicate instances), for per-instance bb radius statistics.

    - AddedBots basis: .bot references a bot profile directly; .rot expands via the rotation's ProfileNames
      into multiple bots (one rotation spawn slot = all the bots it references).
    - BotCharacters fallback basis: the spawn name is the bot profile name.
    Only instances that resolve to a profile are kept (dangling references produce no radius).
    """
    if doc.activation_basis == "bot_characters_fallback":
        return [n for n in doc.bot_spawn_names if doc._resolve("bot_profiles", n)]
    instances: list[str] = []
    for item in _split_names(doc.header.get("AddedBots", "")):
        stem, ext = os.path.splitext(item)
        if ext == ".bot":
            if doc._resolve("bot_profiles", stem):
                instances.append(stem)
        elif ext == ".rot":
            for rot in doc._resolve("bot_rotation_profiles", stem):
                for ref in _split_names(rot.get("ProfileNames")):
                    if doc._resolve("bot_profiles", ref):
                        instances.append(ref)
    return instances


def _scenario_bb_bots(doc: _SceDocument) -> list[dict[str, Any]]:
    """Spawn instances → per-instance bot radius entries (radius_cm=None means the instance cannot be resolved)."""
    bots: list[dict[str, Any]] = []
    for name in _spawned_bot_instances(doc):
        profile = doc._resolve("bot_profiles", name)[0]
        char_name = next(iter(_split_names(profile.get("CharacterProfile"))), None)
        char_hits = doc._resolve("character_profiles", char_name) if char_name else []
        char = char_hits[0] if char_hits else None
        bots.append({
            "profile": profile.get("profile_name", ""),
            "character": char.get("profile_name", "") if char else None,
            "bb_type": (char.get("MainBBType") or None) if char else None,
            "radius_cm": _num(char.get("MainBBRadius")) if char else None,
        })
    return bots


def extract_bounding_radius_from_bytes(data: bytes) -> dict[str, Any]:
    """Parse .sce bytes → spawn-instance-level main-target bb radius (core shared by the radius-table generator and the local layer).

    Returns {availability, header_name, timescale, bots, radii_cm}; corrupt →
    unavailable (reason=sce_parse_failed). Instances with radius_cm=None are kept (reporting
    dangling references truthfully) but do not enter radii_cm.
    """
    try:
        doc = _SceDocument(data)
    except SceParseError:
        return {"availability": "unavailable", "reason": "sce_parse_failed"}
    except Exception:  # noqa: BLE001 - a single corrupt file must never take down the caller
        return {"availability": "unavailable", "reason": "sce_parse_failed"}
    bots = _scenario_bb_bots(doc)
    return {
        "availability": "available",
        "header_name": doc.header.get("Name", ""),
        "timescale": _num(doc.header.get("Timescale")),
        "bots": bots,
        "radii_cm": [b["radius_cm"] for b in bots if b["radius_cm"] is not None],
    }


def resolve_scenario_bounding_radius(
    scenario: object,
    *,
    install_dir: str | Any,
) -> dict[str, Any]:
    """Scenario name → local .sce → per-spawn-instance main-target bb radius (the local layer of bb_fill).

    Two-level matching: file-name stem (the game picks the .sce by file name; fast path, a hit does not verify Name) →
    the .sce's Name= field (the stats scenario name may differ from the file name). Both levels are case/whitespace-
    insensitive, same semantics as the research version sce_bb.find_sce. fail-open: invalid name / not found / parse failure /
    no radius → unavailable, never raises. .sce files are only read.
    """
    display_name = scenario if isinstance(scenario, str) else ""

    def _unavailable(reason: str) -> dict[str, Any]:
        return {
            "availability": "unavailable",
            "scenario": display_name,
            "reason": reason,
        }

    if not isinstance(scenario, str) or not _SCENARIO_NAME_RE.fullmatch(scenario):
        return _unavailable("invalid_scenario_name")
    want = _norm_name(scenario)
    stem_hits: list[tuple[str, str | None, Path, bool]] = []
    others: list[tuple[str, str | None, Path, bool]] = []
    for origin, workshop_id, pdir in _scenario_file_pools(Path(install_dir)):
        try:
            files = sorted(pdir.glob("*.sce"))
        except OSError:
            continue
        for path in files:
            entry = (origin, workshop_id, path, _norm_name(path.stem) == want)
            (stem_hits if entry[3] else others).append(entry)
    saw_match_without_radius = False
    for origin, workshop_id, path, stem_hit in stem_hits + others:
        try:
            data = path.read_bytes()
        except OSError:
            continue
        parsed = extract_bounding_radius_from_bytes(data)
        if parsed.get("availability") != "available":
            continue
        if not stem_hit and _norm_name(parsed.get("header_name", "")) != want:
            continue
        if not parsed["radii_cm"]:
            saw_match_without_radius = True
            continue
        return {
            "availability": "available",
            "scenario": scenario,
            "sce_file": path.name,
            "sce_path": str(path),
            "origin": origin,
            **({"workshop_id": workshop_id} if workshop_id else {}),
            "match_level": "file_stem" if stem_hit else "header_name",
            "timescale": parsed.get("timescale"),
            "bots": parsed.get("bots"),
            "radii_cm": parsed.get("radii_cm"),
        }
    return _unavailable("no_active_radius" if saw_match_without_radius else "sce_not_found")


def read_scenario_reading_from_dirs(
    scenario: object,
    *,
    install_dir: str | Any,
) -> dict[str, Any]:
    """Read the local .sce (local Scenarios first, then workshop) and return the context descriptor.

    Invalid scenario name / file does not exist → unavailable (reason=sce_not_found, etc.),
    never raises. .sce files are only read.
    """
    display_name = scenario if isinstance(scenario, str) else ""
    if not isinstance(scenario, str) or not _SCENARIO_NAME_RE.fullmatch(scenario):
        return _unavailable(display_name, "invalid_scenario_name")
    root = Path(install_dir)
    candidates: list[tuple[str, str | None, Path]] = [
        ("local_scenarios", None, root / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios" / f"{scenario}.sce"),
    ]
    # workshop layout: <steamapps>/workshop/content/824270/<workshop_id>/<name>.sce,
    # install root = <steamapps>/common/<KovaaK root> → parents[1] = <steamapps>
    parents = root.parents
    if len(parents) >= 2:
        workshop_root = parents[1] / "workshop" / "content" / "824270"
        if workshop_root.is_dir():
            for child in sorted(workshop_root.iterdir())[:2000]:
                if child.is_dir():
                    candidates.append(("workshop", child.name, child / f"{scenario}.sce"))
    for origin, workshop_id, path in candidates:
        try:
            data = path.read_bytes()
        except OSError:
            continue
        descriptor = build_scenario_reading_descriptor(data, display_name=scenario)
        if descriptor["availability"] == "available":
            descriptor["source"] = {
                "origin": origin,
                **({"workshop_id": workshop_id} if workshop_id else {}),
            }
        return descriptor
    return _unavailable(scenario, "sce_not_found")


# ---------------------------------------------------------------------------
# Coach reading-surface summary (work order ④: 3-5 lines of condensed semantics; full fields expanded on demand)
# ---------------------------------------------------------------------------

SCENARIO_READING_SUMMARY_SCHEMA_VERSION = "scenario_reading_summary.v1"

# Summary line templates (zh/en parallel variants; 3-5 lines, one each for training semantics / primary domain / economy structure / space tier).
_SUMMARY_LABELS = {
    "zh-CN": {
        "training": "Training semantics: {semantics} (primary domain {primary}; domains {domains})",
        "economy": "Economy: {camp} scoring camp{structures}",
        "space": "Space distribution: {tier}",
        "scope": "Reading scope: {scope}",
        "unavailable": "Scenario reading unavailable ({reason})",
        "detail": "Full parameter facts and mechanism evidence in {detail}",
    },
    "en-US": {
        "training": "Training semantics: {semantics} (primary domain {primary}; domains {domains})",
        "economy": "Economy: {camp} scoring camp{structures}",
        "space": "Space distribution: {tier}",
        "scope": "Reading scope: {scope}",
        "unavailable": "Scenario reading unavailable ({reason})",
        "detail": "Full parameter facts and mechanism evidence in {detail}",
    },
}


def scenario_reading_summary(
    descriptor: dict[str, Any] | None,
    *,
    locale: str = "zh-CN",
    detail_file: str = "scenario_reading.json",
) -> dict[str, Any]:
    """Descriptor → condensed scenario-semantics summary for the Coach (work order ④).

    Structured fields (training semantics / primary domain / economy structure / space tier / reading scope) + a 3-5 line human-readable summary;
    the full descriptor is not embedded — the full fields are expanded on demand via ``detail_file`` (a separate
    file under the analyses directory). When unavailable it degrades truthfully and never fabricates semantics.
    """
    labels = _SUMMARY_LABELS.get(locale) or _SUMMARY_LABELS["zh-CN"]
    if (
        not isinstance(descriptor, dict)
        or descriptor.get("availability") != "available"
    ):
        reason = (
            descriptor.get("reason")
            if isinstance(descriptor, dict) and isinstance(descriptor.get("reason"), str)
            else "descriptor_missing"
        )
        return {
            "schema_version": SCENARIO_READING_SUMMARY_SCHEMA_VERSION,
            "availability": "unavailable",
            "reason": reason,
            "reading_scope": READING_SCOPE_GENERIC,
            "lines": [labels["unavailable"].format(reason=reason)],
        }
    training = descriptor.get("training") or {}
    economy = descriptor.get("economy") or {}
    space = descriptor.get("space") or {}
    structures = [
        str(item) for item in (economy.get("structures") or []) if isinstance(item, str)
    ]
    lines = [
        labels["training"].format(
            semantics=training.get("semantics"),
            primary=training.get("primary_domain"),
            domains="+".join(
                str(item) for item in (training.get("domains") or [])
            )
            or "-",
        ),
        labels["economy"].format(
            camp=economy.get("scoring_camp"),
            structures=(" (" + "+".join(structures) + ")") if structures else "",
        ),
        labels["space"].format(tier=space.get("tier")),
        labels["scope"].format(scope=reading_scope(descriptor)),
        labels["detail"].format(detail=detail_file),
    ]
    return {
        "schema_version": SCENARIO_READING_SUMMARY_SCHEMA_VERSION,
        "availability": "available",
        "display_name": descriptor.get("display_name"),
        "reading_scope": reading_scope(descriptor),
        "training": {
            key: training.get(key)
            for key in ("semantics", "semantics_basis", "primary_domain", "domains")
        },
        "economy": {
            "scoring_camp": economy.get("scoring_camp"),
            "structures": structures,
        },
        "space": {"tier": space.get("tier")},
        "detail_file": detail_file,
        "lines": lines,
    }


__all__ = [
    "SCENARIO_READING_DESCRIPTOR_SCHEMA_VERSION",
    "SCENARIO_READING_SUMMARY_SCHEMA_VERSION",
    "SceParseError",
    "build_scenario_reading_descriptor",
    "extract_bounding_radius_from_bytes",
    "read_scenario_reading_from_dirs",
    "reading_unavailable",
    "reading_scope",
    "resolve_scenario_bounding_radius",
    "scenario_reading_summary",
]
