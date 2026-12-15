"""Tests for the SCE generator (sce_forge). Written before the implementation.

Coverage:
- 8 built-in recipe-book rules (6 existing + v0.3 additions: R9.5 gauntlet timer / R4.1-IR improved reload):
  generate → sce_reading read-back self-check all pass → valid write to disk (written to a temp dir,
  never touching the real KovaaK directory; the directory is injected explicitly via parameter, hardcoding forbidden).
- Self-check iron rule: tampering with the generated text or the prescription → self-check must raise with details;
  a .sce that fails self-check is never written to disk.
- Difficulty ramp: R1.1 direction-change period ladder, -0.1s per tier syntax.
- Naming convention: the three candidate naming styles produce stable output.
- Generator × reader closed-loop mutual verification: semantics (tracking/clicking), spatial distribution tier (wide/narrow/
  medium/none), ammo economy structure.
- Refuse to overwrite existing files; the original file's bytes remain unchanged.
- v0.3 feedback (intent-crosscheck non-conflicting items): negative-regen timer mechanism (R9.5),
  S5 baseline FOV header option, collision checkbox for same-screen multi-target scenarios, improved-reload triple keys (R4.1-IR).
  Keys not exposed by the sce_reading fact layer (ScorePerHit/AmmoPerShot/FOV family/
  DisableCharacterCollision) use text-level assertions, following the HealthRegenDelay precedent.
"""
from __future__ import annotations

import dataclasses
import re
from datetime import date
from pathlib import Path

import pytest

from kovaak_tracker import sce_forge, sce_reading

ALL_RULES = ["R1.1", "R2.1", "R3.6", "R4.1", "R9.3", "R8.3", "R9.5", "R4.1-IR"]

# Spatial distribution tier criteria (capability-vocabulary domain 3: wide >1500 / narrow <500 / medium 500–1500)
_WIDE_MIN, _NARROW_MAX = 1500.0, 500.0


def _descriptor(data: bytes, name: str) -> dict:
    desc = sce_reading.build_scenario_reading_descriptor(data, display_name=name)
    assert desc["availability"] == "available", desc
    return desc


# ---------------------------------------------------------------------------
# Built-in rule registry
# ---------------------------------------------------------------------------

def test_builtin_rules_registry():
    assert set(sce_forge.FORGE_PRESETS) == set(ALL_RULES)
    for rule_id in ALL_RULES:
        prescription = sce_forge.FORGE_PRESETS[rule_id](1)
        assert isinstance(prescription, sce_forge.ForgePrescription)
        assert prescription.rule_id == rule_id
        assert prescription.name
        assert prescription.domain
        assert prescription.expected_semantics


# ---------------------------------------------------------------------------
# Each built-in rule: generate → read-back self-check all pass → valid write to disk
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("rule_id", ALL_RULES)
def test_rule_forge_self_check_and_write(rule_id, tmp_path):
    prescription = sce_forge.FORGE_PRESETS[rule_id](1)
    name = sce_forge.naming_scheme(prescription)
    assert name.startswith("AC-")
    data = sce_forge.forge_sce_text(prescription, name=name)

    # Iron rule: self-check all pass
    report = sce_forge.self_check(data, prescription, name=name)
    assert report["ok"] is True
    assert report["failed"] == []
    assert report["passed"] > 0

    # Write to disk (temp dir, explicitly injected)
    result = sce_forge.forge_and_write(prescription, scenarios_dir=tmp_path)
    assert result["self_check_report"]["ok"] is True
    written_path = Path(result["path"])
    assert written_path.exists()
    assert written_path.name == f"{result['name']}.sce"
    written = written_path.read_bytes()
    # Byte-level UTF-8, CRLF, no BOM (consistent with real .sce files)
    assert not written.startswith(b"\xef\xbb\xbf")
    assert b"\n" in written and written.replace(b"\r\n", b"").find(b"\n") == -1
    # The written file also passes the reader
    assert _descriptor(written, result["name"])["availability"] == "available"


# ---------------------------------------------------------------------------
# Self-check catches errors: tampered generated text / tampered prescription → must raise
# ---------------------------------------------------------------------------

def test_self_check_catches_tampered_text():
    prescription = sce_forge.forge_R1_1(1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    assert b"MaxHealth=300.0" in data
    tampered = data.replace(b"MaxHealth=300.0", b"MaxHealth=999.0")
    with pytest.raises(sce_forge.SelfCheckError) as excinfo:
        sce_forge.self_check(tampered, prescription, name=name)
    message = str(excinfo.value)
    assert "target.max_health" in message and "999.0" in message and "bytes not released" in message


def test_self_check_catches_tampered_prescription():
    prescription = sce_forge.forge_R1_1(1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    wrong = dataclasses.replace(prescription, target_radius=88.0)
    with pytest.raises(sce_forge.SelfCheckError):
        sce_forge.self_check(data, wrong, name=name)


def test_failed_self_check_never_writes(tmp_path):
    """Iron rule: bytes that fail self-check are never written to disk.

    forge_and_write enforces the 'generate→self-check→write' order internally; here we verify both failure paths
    produce no files: invalid prescription (raise at generation) and prescription/bytes mismatch (self-check raise).
    """
    prescription = sce_forge.forge_R3_6(1)
    # Path 1: invalid prescription → raise already at generation
    invalid = dataclasses.replace(prescription, space_tier="bogus")
    with pytest.raises(sce_forge.ForgeError):
        sce_forge.forge_and_write(invalid, scenarios_dir=tmp_path)
    assert list(tmp_path.iterdir()) == []
    # Path 2: bytes generated from prescription A, compared against prescription B → self-check catches and blocks
    name = sce_forge.naming_scheme(prescription)
    data_from_broken = sce_forge.forge_sce_text(
        dataclasses.replace(prescription, target_max_health=55.0), name=name
    )
    with pytest.raises(sce_forge.SelfCheckError):
        sce_forge.self_check(data_from_broken, prescription, name=name)
    assert list(tmp_path.iterdir()) == []


# ---------------------------------------------------------------------------
# Difficulty ramp: direction-change period ladder -0.1s per tier
# ---------------------------------------------------------------------------

def test_difficulty_ladder_r11():
    p1 = sce_forge.forge_R1_1(1)
    p2 = sce_forge.forge_R1_1(2)
    p4 = sce_forge.forge_R1_1(4)
    assert p1.lr_time_change == (0.4, 0.8)
    assert p2.lr_time_change == (0.3, 0.7)
    assert p4.lr_time_change == (0.1, 0.5)
    assert p1.tier_label == "A1" and p4.tier_label == "A4"
    # Every tier passes the read-back self-check
    for prescription in (p1, p2, p4):
        name = sce_forge.naming_scheme(prescription)
        data = sce_forge.forge_sce_text(prescription, name=name)
        assert sce_forge.self_check(data, prescription, name=name)["ok"] is True
    # Name differs by tier
    assert sce_forge.naming_scheme(p2) == "AC-VarResp-A2"


def test_ladder_floor_never_below_reaction_band():
    for tier in range(1, 9):
        prescription = sce_forge.forge_R1_1(tier)
        min_lr, max_lr = prescription.lr_time_change
        assert min_lr >= sce_forge.LR_FLOOR
        assert min_lr <= max_lr


# ---------------------------------------------------------------------------
# Naming convention
# ---------------------------------------------------------------------------

def test_naming_scheme_stable():
    prescription = sce_forge.forge_R1_1(1)
    assert sce_forge.naming_scheme(prescription, "code") == "AC-VarResp-A1"
    assert sce_forge.naming_scheme(prescription, "cn_tier") == "AC Reactive Change Tier A1"
    assert (
        sce_forge.naming_scheme(prescription, "cn_dated", date=date(2026, 10, 7))
        == "AC Reactive Change Tier A1·20261007"
    )
    # Idempotent: repeated calls yield identical output (code/cn_tier contain no date)
    for style in ("code", "cn_tier"):
        assert sce_forge.naming_scheme(prescription, style) == sce_forge.naming_scheme(
            prescription, style
        )


def test_naming_candidates_three_styles():
    prescription = sce_forge.forge_R1_1(1)
    candidates = sce_forge.naming_candidates(prescription, date=date(2026, 10, 7))
    assert [c["style"] for c in candidates] == ["code", "cn_tier", "cn_dated"]
    assert candidates[0]["name"] == "AC-VarResp-A1"
    assert candidates[2]["name"] == "AC Reactive Change Tier A1·20261007"
    for candidate in candidates:
        assert candidate["note"]  # each sample includes a note on how it looks in the KovaaK list
        assert not re.search(r'[<>:"/\\|?*]', candidate["name"])


# ---------------------------------------------------------------------------
# Refuse to overwrite existing files
# ---------------------------------------------------------------------------

def test_refuse_overwrite(tmp_path):
    prescription = sce_forge.forge_R2_1(1)
    first = sce_forge.forge_and_write(prescription, scenarios_dir=tmp_path)
    original = Path(first["path"]).read_bytes()
    with pytest.raises(sce_forge.ForgeWriteError) as excinfo:
        sce_forge.forge_and_write(prescription, scenarios_dir=tmp_path)
    assert first["name"] in str(excinfo.value)
    # Original file bytes unchanged
    assert Path(first["path"]).read_bytes() == original


# ---------------------------------------------------------------------------
# Generator × reader closed-loop mutual verification
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("rule_id", "expected_semantics"),
    [
        ("R1.1", "continuous_tracking"),
        ("R2.1", "continuous_tracking"),
        ("R9.3", "continuous_tracking"),
        ("R8.3", "continuous_tracking"),
        ("R9.5", "continuous_tracking"),
        ("R3.6", "static_clicking"),
        ("R4.1", "dynamic_clicking"),
        ("R4.1-IR", "static_clicking"),
    ],
)
def test_training_semantics_closed_loop(rule_id, expected_semantics):
    prescription = sce_forge.FORGE_PRESETS[rule_id](1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    descriptor = _descriptor(data, name)
    assert descriptor["training"]["semantics"] == expected_semantics


def test_space_tiers_closed_loop():
    # R3.6 wide distribution → wide tier (span > 1500)
    wide = sce_forge.forge_R3_6(1)
    name = sce_forge.naming_scheme(wide)
    desc = _descriptor(sce_forge.forge_sce_text(wide, name=name), name)
    assert desc["space"]["tier"] == "wide"
    assert desc["space"]["max_span_uu"] > _WIDE_MIN
    # R4.1 pure micro-adjust field → narrow tier (span < 500; micro-adjust fields default to narrow distribution)
    narrow = sce_forge.forge_R4_1(1)
    name = sce_forge.naming_scheme(narrow)
    desc = _descriptor(sce_forge.forge_sce_text(narrow, name=name), name)
    assert desc["space"]["tier"] == "narrow"
    assert desc["space"]["max_span_uu"] < _NARROW_MAX
    # R8.3 survival scoring → medium tier (500–1500)
    medium = sce_forge.forge_R8_3(1)
    name = sce_forge.naming_scheme(medium)
    desc = _descriptor(sce_forge.forge_sce_text(medium, name=name), name)
    assert desc["space"]["tier"] == "medium"
    assert _NARROW_MAX <= desc["space"]["max_span_uu"] <= _WIDE_MIN
    # R1.1 tracking has no spawn grid → distribution axis carried by dodge dist (D6)
    none_tier = sce_forge.forge_R1_1(1)
    name = sce_forge.naming_scheme(none_tier)
    desc = _descriptor(sce_forge.forge_sce_text(none_tier, name=name), name)
    assert desc["space"]["basis"] == "dodge_target_distance"
    assert desc["space"]["target_distance_band"] == [750.0, 2500.0]


def test_ammo_economy_closed_loop():
    """R4.1 limited ammo + refill on kill → reader should report ammo_economy structure (real ammo-refill keys)."""
    prescription = sce_forge.forge_R4_1(1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    descriptor = _descriptor(data, name)
    assert "ammo_economy" in descriptor["economy"]["structures"]
    weapon = descriptor["parameter_facts"]["player_weapon"]
    assert weapon["magazine_max"] == 3
    assert weapon["ammo_reloaded_on_kill"] == 3


def test_regen_pressure_closed_loop():
    """R9.3 regen target real key values: Delay=0.03s, Regen=62.5/s (the original handbook's 0.3s typo has been corrected).

    Regen rate verified via reader closed loop; Delay is not exposed by the sce_reading fact layer → text-level assertion.
    """
    prescription = sce_forge.forge_R9_3(1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    descriptor = _descriptor(data, name)
    character = descriptor["parameter_facts"]["targets"][0]["character"]
    assert character["health_regen_per_sec"] == pytest.approx(62.5)
    assert b"HealthRegenDelay=0.03" in data


def test_multi_bot_instances():
    """R8.3 multiple bots on screen (Ground Plaza variant): AddedBots instance count feeds reader bot_count."""
    prescription = sce_forge.forge_R8_3(1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    descriptor = _descriptor(data, name)
    assert descriptor["parameter_facts"]["bot_count"] == 3


# ---------------------------------------------------------------------------
# v0.3 feedback (intent-crosscheck non-conflicting items)
# ---------------------------------------------------------------------------

def test_gauntlet_timer_closed_loop():
    """R9.5 gauntlet timer: negative regen = fixed-duration mechanism (official source S5 blog §1.8 + PGT fingerprint).

    Survival duration = MaxHealth÷|regen| verified via reader closed loop (regen/health both exposed in fact layer);
    ScorePerHit / respawn 1.48s not in fact layer → text-level assertion (HealthRegenDelay precedent).
    """
    prescription = sce_forge.forge_R9_5(1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    descriptor = _descriptor(data, name)
    character = descriptor["parameter_facts"]["targets"][0]["character"]
    # Official Novice tier: MaxHealth=1900 × HealthRegenPerSec=-100 = exactly 19s (value-by-value match)
    assert character["health_regen_per_sec"] == pytest.approx(-100.0)
    assert character["max_health"] == pytest.approx(1900.0)
    assert character["max_health"] / abs(character["health_regen_per_sec"]) == pytest.approx(19.0)
    # Duration configurable: 25s tier → health 2500, also passes read-back self-check
    p25 = sce_forge.forge_R9_5(1, target_duration_s=25.0)
    name25 = sce_forge.naming_scheme(p25)
    report = sce_forge.self_check(sce_forge.forge_sce_text(p25, name=name25), p25, name=name25)
    assert report["ok"] is True
    # Text-level: score per hit + sequential pacing (respawn 1.48s taken from PGT source keys)
    assert b"ScorePerHit=1.0" in data
    assert b"MinRespawnDelay=1.48" in data
    # Sequential single live target: single bot instance, target character collision stays false (discipline 22 division of labor)
    assert descriptor["parameter_facts"]["bot_count"] == 1
    assert data.count(b"DisableCharacterCollision=true") == 0


def test_fov_lock_s5_option():
    """S5 baseline FOV header option (discipline 19 official source §1.2 + fingerprint 103–140 Clamped Horizontal).

    Default preset keeps lock=false + 60/120 (template default pair, written but not enabled); when the S5 option is on, writes
    true/103.0/140.0/Clamped Horizontal four-key group. FOV keys are not in the sce_reading fact layer → text-level assertions.
    """
    default = sce_forge.forge_sce_text(sce_forge.forge_R1_1(1), name="AC-VarResp-A1")
    assert b"LockFOVRange=false" in default
    assert b"LockedFOVMin=60.0" in default and b"LockedFOVMax=120.0" in default
    # The option is available for any preset
    opted = sce_forge.forge_sce_text(
        dataclasses.replace(sce_forge.forge_R1_1(1), lock_fov_s5=True), name="AC-VarResp-A1"
    )
    assert b"LockFOVRange=true" in opted
    assert b"LockedFOVMin=103.0" in opted
    assert b"LockedFOVMax=140.0" in opted
    assert b"LockedFOVScale=Clamped Horizontal" in opted
    # S5-sourced presets (R9.5 gauntlet / R4.1-IR improved reload) carry the S5 header by default
    for factory in (sce_forge.forge_R9_5, sce_forge.forge_R4_1_IR):
        prescription = factory(1)
        name = sce_forge.naming_scheme(prescription)
        data = sce_forge.forge_sce_text(prescription, name=name)
        assert b"LockFOVRange=true" in data
        assert b"LockedFOVMin=103.0" in data and b"LockedFOVMax=140.0" in data


def test_disable_character_collision_option():
    """Disable-collision checkbox for multiple on-screen targets (discipline 22: official source §1.7 + fingerprint split of three true / three false).

    Checking is only allowed with ≥2 on-screen targets; the checkbox writes DisableCharacterCollision=true on the target character.
    Key is not in the sce_reading fact layer → text-level assertions (HealthRegenDelay precedent).
    """
    prescription = sce_forge.forge_R4_1_IR(1)   # 5 on-screen targets → on by default
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    descriptor = _descriptor(data, name)
    assert descriptor["parameter_facts"]["bot_count"] == 5
    assert data.count(b"DisableCharacterCollision=true") == 1   # target character only; player character false
    # Sequential/single-target presets stay false
    single = sce_forge.forge_sce_text(sce_forge.forge_R1_1(1), name="AC-VarResp-A1")
    assert b"DisableCharacterCollision=true" not in single
    # Discipline guard: checking with <2 on-screen targets is an invalid prescription
    invalid = dataclasses.replace(prescription, bot_instances=1)
    with pytest.raises(sce_forge.ForgeError):
        sce_forge.forge_sce_text(invalid, name=name)


def test_improved_reload_ammo_triple():
    """R4.1-IR improved reload three keys (official source S5 blog §1.1: clip100/cost30/refund37).

    MagazineMax/AmmoReloadedOnKill close the loop in the read-back fact layer; AmmoPerShot is not exposed
    → text-level assertion (HealthRegenDelay precedent). Includes mechanism-level check of the mag=0 dormant-pair trap
    (discipline 10 methodology warning: looking only at AmmoReloadedOnKill leads to misjudgment).
    """
    prescription = sce_forge.forge_R4_1_IR(1)
    name = sce_forge.naming_scheme(prescription)
    data = sce_forge.forge_sce_text(prescription, name=name)
    descriptor = _descriptor(data, name)
    weapon = descriptor["parameter_facts"]["player_weapon"]
    assert weapon["magazine_max"] == 100
    assert weapon["ammo_reloaded_on_kill"] == 37
    assert b"AmmoPerShot=30" in data
    assert "ammo_economy" in descriptor["economy"]["structures"]
    # Improved reload and square-root accuracy scoring are mutually exclusive (official source §1.1) → accuracy multiplier stays off
    assert descriptor["economy"]["multiplier"] == "none"
    # Trap mechanism: with mag=0 the ammo pair goes dormant — economy no longer reports the ammo_economy structure
    dormant = dataclasses.replace(prescription, magazine_max=0)
    dormant_desc = _descriptor(sce_forge.forge_sce_text(dormant, name=name), name)
    assert "ammo_economy" not in dormant_desc["economy"]["structures"]


# ---------------------------------------------------------------------------
# Directory discovery: no hardcoding, raise an error when there is no directory source
# ---------------------------------------------------------------------------

def test_write_without_directory_source_raises(monkeypatch, tmp_path):
    monkeypatch.delenv("KOVAAK_INSTALL_DIR", raising=False)
    monkeypatch.chdir(tmp_path)
    prescription = sce_forge.forge_R1_1(1)
    with pytest.raises(sce_forge.ForgeWriteError):
        sce_forge.forge_and_write(prescription)


def test_write_via_install_dir_override(monkeypatch, tmp_path):
    """KOVAAK_INSTALL_DIR env shares the same source as the existing config discovery logic (env-first contract)."""
    monkeypatch.setenv("KOVAAK_INSTALL_DIR", str(tmp_path))
    prescription = sce_forge.forge_R1_1(1)
    result = sce_forge.forge_and_write(prescription)
    expected = tmp_path / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios"
    assert Path(result["path"]).parent == expected
    assert Path(result["path"]).exists()


# ---------------------------------------------------------------------------
# Map brush winding regression (2026-10-08 real-machine incident)
# ---------------------------------------------------------------------------

def _map_brush_vertices(sce_text: str) -> list[list[tuple[float, float, float]]]:
    """Parse the 8 vertices of each brush from the [Map Data] section (reflex text format)."""
    map_data = sce_text[sce_text.index("[Map Data]"):].replace("\r\n", "\n")
    lines = map_data.split("\n")
    brushes: list[list[tuple[float, float, float]]] = []
    i = 0
    while i < len(lines):
        if lines[i].strip() == "brush" and lines[i + 1].strip() == "vertices":
            pts: list[tuple[float, float, float]] = []
            j = i + 2
            while j < len(lines) and len(pts) < 8:
                token = lines[j].strip()
                try:
                    parts = [float(v) for v in token.split()]
                except ValueError:
                    break
                if len(parts) != 3:
                    break
                pts.append((parts[0], parts[1], parts[2]))
                j += 1
            brushes.append(pts)
            i = j
        else:
            i += 1
    return brushes


def test_map_brush_vertex_order_matches_real_scenario_winding():
    """Regression: brush vertex enumeration must start with the max-Y plane (isomorphic to the real 1wall 6targets small brushes),
    so that the face indices _BRUSH_FACE_INDICES yield the correct orientation. min-Y first flips all face normals --
    the room becomes invisible from inside due to backface culling and has no collision (Diandian reported on 2026-10-08: "opened it and there's nothing")."""
    prescription = sce_forge.forge_R3_6()
    text = sce_forge.forge_sce_text(prescription, name="AC-WindCheck").decode("utf-8")
    brushes = _map_brush_vertices(text)
    # Hollow cube: 6 panels + 12 edges + 8 corners (isomorphic to the real 1w6ts)
    assert len(brushes) == 26
    for pts in brushes:
        assert len(pts) == 8
        top_ys = {y for _, y, _ in pts[:4]}
        bottom_ys = {y for _, y, _ in pts[4:]}
        assert min(top_ys) > max(bottom_ys), f"First 4 vertices must be the max-Y plane: {pts}"
        # In-face order (x0,z1),(x1,z1),(x1,z0),(x0,z0)
        assert pts[0][2] == max(p[2] for p in pts[:4])
        assert pts[2][2] == min(p[2] for p in pts[:4])


def test_none_tier_embeds_map_without_spawn_entities():
    """The none tier must embed the map but write not a single spawn point: KovaaK does not fall back to MapName (confirmed on a real machine on 10-08
    that no [Map Data] means an empty arena); the real gridless sample Aimerz+ embeds a map with 0 spawn points, the player uses
    the default landing point, and target placement is handled by Dodge dist. Writing spawn points would make the read side judge it as a grid distribution."""
    prescription = sce_forge.forge_R2_1()  # space_tier="none"
    text = sce_forge.forge_sce_text(prescription, name="AC-NoGrid").decode("utf-8")
    assert "[Map Data]" in text
    map_data = text[text.index("[Map Data]"):]
    assert "type PlayerSpawn" not in map_data
    assert "type WorldSpawn" in map_data
    descriptor = _descriptor(sce_forge.forge_sce_text(prescription, name="AC-NoGrid"), "AC-NoGrid")
    assert descriptor["space"]["basis"] == "dodge_target_distance"


def test_forge_writes_referenced_bot_file_when_missing(tmp_path):
    """Regression (convicted on real machine 2026-10-10): AddedBots references Bots/<name>.bot, and the profile name its
    DodgeProfileNames points to must exist in the .sce -- the generator's fixed dodge name
    'Mimic' mirrors the bundled bot content; when the bot file is missing, forge must bootstrap-write it, and never overwrite it if it exists."""
    assert sce_forge._DODGE_PROFILE in {
        line.split("=")[1] for line in sce_forge._BOT_FILE_LINES if line.startswith("DodgeProfileNames=")
    }, "dodge profile name must be referenced by the bot file, otherwise challenge build aborts (empty arena)"
    bot_name = f"{sce_forge._TARGET_BOT}.bot"
    scenarios = tmp_path / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios"
    first = sce_forge.forge_and_write(sce_forge.forge_R1_1(1), scenarios_dir=scenarios)
    written = scenarios.parent / "Bots" / bot_name
    assert written.exists()
    assert first["bot_file_written"] == str(written)
    before = written.read_bytes()
    sce_forge.forge_and_write(sce_forge.forge_R2_1(1), scenarios_dir=scenarios)
    assert written.read_bytes() == before, "Existing bot file must not be overwritten"
