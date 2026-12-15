"""SCE generator core (the scenario-forge write side): prescription → valid .sce → read-back self-check → write to disk.

Product module. The generator and the reader (``kovaak_tracker.sce_reading``) verify each other in a closed loop: every generation
is parsed back with sce_reading and compared key by key against the prescription, and released only if everything matches; bytes that fail the self-check are never written to disk.

Format and knowledge sources (copied into this file; nothing under .zcode is imported):
- .sce text format: copied key by key from the real local scenario ``Humanoid Strafe.sce``
  (GameVersion 2.0.5.3, Reflex text [Map Data]), with neutralizing overrides on a few keys
  (see the _CHARACTER_PROFILE_TEMPLATE comments); the key order is that of the real file.
- [Map Data] geometry and spawn-grid format: copied from ``1wall 6targets small.sce``'s
  closed cube room (inner radius ±1024uu) and PlayerSpawn entity notation; the CameraPath block is taken from
  ``Reactive Flick.sce`` (the form without dangling entity references).
- Prescription parameters and difficulty-progression syntax: ``.zcode/route-mining/generation-rules.md`` v0.3
  (rules R1.1/R2.1/R3.6/R4.1/R9.3/R8.3/R9.5/R4.1-IR; sources noted in each preset function's comments).
- Capability-domain naming: ``.zcode/route-mining/capability-vocabulary.md`` v1.3.
- Spatial distribution tier criteria: parameter-distributions.md D6 (wide >1500uu = long-flick chains /
  narrow <500uu = fast micro-adjustment / medium 500–1500uu; without a spawn grid the Dodge dist carries it).

Key-name errata (recipe-book skeleton name → real .sce key, consistent with the keys sce_reading reads back):
- skeleton name ``Character Profile.GroundMaxSpeed`` → real key ``MaxSpeed``
- skeleton name ``Character Profile.GroundAcceleration`` → real key ``Acceleration``

Directory discovery: this module hardcodes no machine paths. ``forge_and_write`` accepts an explicit
``scenarios_dir`` or ``install_dir``; when both are missing it falls back to the ``KOVAAK_INSTALL_DIR``
env (the same override contract as ``webapp/backend/config.py::resolve_kovaak_install_dir``).
The install root → scenario directory join (``FPSAimTrainer/Saved/SaveGames/Scenarios``)
follows the existing discovery logic of ``sce_reading.read_scenario_reading_from_dirs``. The dependency direction
stays webapp → kovaak_tracker (the Coach wiring layer is later responsible for passing
the result of ``config.resolve_kovaak_install_dir()``).
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import date as date_cls
from pathlib import Path
from typing import Any, Callable

from kovaak_tracker import sce_reading

FORGE_SCHEMA_VERSION = "sce_forge.v1"

AC_PREFIX = "AC"
#: Direction-change period ladder syntax: -0.1s per tier (generation-rules general discipline 2 / R1.1)
DEFAULT_LR_STEP_PER_TIER = -0.1
#: Ladder floor (inside the reaction-limit band; the last R1.1 tier is 0.15; below 0.05 belongs to the target-reading domain)
LR_FLOOR = 0.05

# ---------------------------------------------------------------------------
# Internal profile reference names in the file (not display names; display name = .sce file name = header Name)
# ---------------------------------------------------------------------------
_PLAYER_CHAR = "player"
_TARGET_CHAR = "target"
_TARGET_BOT = "target"
# Invariant (proven on a real machine 2026-10-10): the Bots/<_TARGET_BOT>.bot file referenced by AddedBots internally
# hardcodes DodgeProfileNames/AimingProfileNames/CharacterProfile — the generator's dodge must be
# named "Mimic" to be resolved by it; on a mismatch the whole challenge build aborts (empty level, not even the map is built).
_DODGE_PROFILE = "Mimic"
_WEAPON_PROFILE = "ac gun"
#: Bootstrap content byte-identical to Bots/target.bot (CRLF, no BOM): written by forge_and_write when the user's machine
# lacks this .bot file; never overwritten if it already exists.
_BOT_FILE_LINES = (
    "Name=target",
    "DodgeProfileNames=Mimic",
    "DodgeProfileWeights=1.0",
    "DodgeProfileMaxChangeTime=5.0",
    "DodgeProfileMinChangeTime=1.0",
    "WeaponProfileWeights=1.0;1.0;1.0;1.0;1.0;1.0;1.0;1.0",
    "AimingProfileNames=Default;Default;Default;Default;Default;Default;Default;Default",
    "WeaponSwitchTime=3.0",
    "UseWeapons=false",
    "CharacterProfile=target",
    "SeeThroughWalls=false",
    "NoDodging=true",
    "NoAiming=false",
    "AbilityUseTimer=0.1",
    "UseAbilityFrequency=1.0",
    "UseAbilityFreqMinTime=0.3",
    "UseAbilityFreqMaxTime=0.6",
    "ShowLaser=false",
    "LaserRGB=X=1.000 Y=0.300 Z=0.000",
    "LaserAlpha=1.0",
    "RandomizeDodgeProfiles=true",
    "RepeatDodgeProfileEntries=true",
    "UseMinimumRespawnTime=true",
)

_SCENARIOS_SUBPATH = Path("FPSAimTrainer") / "Saved" / "SaveGames" / "Scenarios"
_BOTS_SUBPATH = Path("FPSAimTrainer") / "Saved" / "SaveGames" / "Bots"


class ForgeError(ValueError):
    """Invalid prescription or missing directory source."""


class SelfCheckError(ForgeError):
    """The generate→read-back self-check did not fully pass; carries per-key details. The generator never releases such bytes."""


class ForgeWriteError(ForgeError):
    """Failure in the write phase (missing directory source / target file already exists)."""


# ---------------------------------------------------------------------------
# Prescription input structure
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ForgePrescription:
    """The complete prescription needed to generate one .sce.

    Parameter values are "the values expected to be written into the file and read back by sce_reading" (the self-check baseline).
    Difficulty tier: ``difficulty_tier`` (starting at 1); the direction-change period ladder is converted into ``lr_time_change``
    inside the preset functions per ``lr_step_per_tier`` (default -0.1s/tier); the ladder only has training meaning for prescriptions whose target actually moves
    (for a static target with MaxSpeed=0 the LR tier has no effect and is inert).
    """

    # Identity
    name: str                     # readable base name (the display name is assembled by naming_scheme)
    rule_id: str                  # recipe-book rule ID, e.g. "R1.1"
    domain: str                   # capability domain (capability-vocabulary v1.3 domain name)
    difficulty_tier: int = 1
    lr_step_per_tier: float = DEFAULT_LR_STEP_PER_TIER

    # Target (Character Profile main target)
    target_radius: float = 45.0
    target_shape: str = "Spheroid"          # Spheroid / Cylindrical / Cuboid
    target_height: float = 90.0             # used by Cylindrical/Cuboid; Spheroid writes the diameter
    target_has_head: bool = False
    target_head_radius: float = 0.0
    target_max_health: float = 300.0
    target_max_speed: float = 0.0           # real key MaxSpeed (skeleton name GroundMaxSpeed)
    target_acceleration: float = 0.0        # real key Acceleration (skeleton name GroundAcceleration)
    target_movement_type: str = "Base"      # Base / None
    target_gravity: float = 0.0
    target_jump_velocity: float = 0.0
    target_health_regen_per_sec: float = 0.0
    target_health_regen_delay: float = 0.0
    target_respawn: tuple[float, float] = (1.0, 1.0)   # Min/MaxRespawnDelay (sequence continuation rhythm)

    # Direction change (Dodge Profile)
    toggle_left_right: bool = True
    lr_time_change: tuple[float, float] = (0.4, 0.8)   # effective value with the difficulty tier already applied
    fb_time_change: tuple[float, float] | None = None  # None = not prescribed (template default tier)
    jump_frequency: float = 0.0
    crouch_frequency: float = 0.0
    damage_reaction: bool = False
    damage_reaction_threshold: float = 0.0
    target_distance: tuple[float, float] = (750.0, 2500.0)

    # Weapon (player weapon Weapon Profile)
    weapon_category: str = "FullyAuto"      # FullyAuto / SemiAuto
    time_between_shots: float = 0.01
    damage_per_shot: float = 1.0
    magazine_max: int = 0
    ammo_per_shot: int = 1                  # per-shot cost (one of the three improved-reload keys, discipline 10)
    ammo_reloaded_on_kill: int = 0
    headshot_multiplier: float = 2.0

    # Scoring (header)
    score_per_kill: float = 0.0
    score_per_damage: float = 0.0
    score_per_hit: float = 0.0              # score per hit (R9.5 gauntlet, official text §1.8)
    score_per_time: float = 0.0
    score_to_win: float = 0.0
    score_mult_accuracy: bool = False
    score_loss_per_miss: float = 0.0
    time_refilled_by_kill: float = 0.0
    invincible_bots: bool = False
    timelimit: float = 60.0
    timescale: float = 1.0

    # S5 baseline FOV header (discipline 19): true → LockFOVRange=true/103.0/140.0/Clamped Horizontal
    lock_fov_s5: bool = False
    # Disable collision among multiple on-screen targets (discipline 22): on by default for ≥2 on-screen targets; a sequential single live target keeps false
    disable_character_collision: bool = False

    # Spatial distribution tier (D6): narrow / medium / wide / none
    space_tier: str = "none"
    bot_instances: int = 1

    # KovaaK list tags and description
    game_tag: str = "Tracking"
    aim_type_tag: str = "Tracking"
    aim_sub_type_tag: str = "Both"
    description: str = ""

    # Self-check expectations (sce_reading conversion semantics)
    expected_semantics: str = "continuous_tracking"

    @property
    def tier_label(self) -> str:
        return f"A{self.difficulty_tier}"


def _lr_ladder(
    base: tuple[float, float], tier: int, step: float = DEFAULT_LR_STEP_PER_TIER
) -> tuple[float, float]:
    """Direction-change period ladder: step per tier (official syntax -0.1s), floored at LR_FLOOR."""
    shift = step * (max(tier, 1) - 1)
    min_lr = round(max(base[0] + shift, LR_FLOOR), 4)
    max_lr = round(max(base[1] + shift, min_lr), 4)
    return (min_lr, max_lr)


# ---------------------------------------------------------------------------
# .sce template (copied key by key from the real local scenario Humanoid Strafe.sce, key order = original file key order;
# %name% forms are parameter placeholders)
# ---------------------------------------------------------------------------

_HEADER_TEMPLATE: list[tuple[str, str]] = [
    ('Name', '%name%'),
    ('PlayerCharacters', 'player'),
    ('BotCharacters', '%bot_characters%'),
    ('IsChallenge', 'true'),
    ('Timelimit', '%timelimit%'),
    ('EndChallengeAfterKills', '0.0'),
    ('EndChallengeAfterDamage', '0.0'),
    ('PlayerProfile', 'player'),
    ('AddedBots', '%added_bots%'),
    ('PlayerMaxLives', '0'),
    ('BotMaxLives', '%bot_max_lives%'),
    ('PlayerTeam', '1'),
    ('BotTeams', '%bot_teams%'),
    ('MapName', 'cube_1wall_dense.map'),
    ('MapScale', '4.0'),
    ('BlockProjectilePredictors', 'true'),
    ('BlockCheats', 'true'),
    ('InvinciblePlayer', 'true'),
    ('InvincibleBots', '%invincible_bots%'),
    ('Timescale', '%timescale%'),
    ('BlockHealthbars', 'false'),
    ('TimeRefilledByKill', '%time_refilled_by_kill%'),
    ('ScoreToWin', '%score_to_win%'),
    ('ScorePerDamage', '%score_per_damage%'),
    ('ScorePerHit', '%score_per_hit%'),
    ('ScorePerKill', '%score_per_kill%'),
    ('ScorePerMidairDirect', '0.0'),
    ('ScorePerAnyDirect', '0.0'),
    ('ScorePerTime', '%score_per_time%'),
    ('ScoreLossPerDamageTaken', '0.0'),
    ('ScoreLossPerDeath', '0.0'),
    ('ScoreLossPerMidairDirected', '0.0'),
    ('ScoreLossPerAnyDirected', '0.0'),
    ('ScoreMultAccuracy', '%score_mult_accuracy%'),
    ('ScoreMultDamageEfficiency', 'false'),
    ('ScoreMultKillEfficiency', 'false'),
    ('GameTag', '%game_tag%'),
    ('WeaponHeroTag', '%weapon_hero_tag%'),
    ('AimTypeTag', '%aim_type_tag%'),
    ('AimSubTypeTag', '%aim_sub_type_tag%'),
    ('AimTypeFlicking', 'false'),
    ('AimTypeProjectile', 'false'),
    ('AimTypePlayerMovement', 'false'),
    ('DifficultyTag', '%difficulty_tag%'),
    ('AuthorsTag', 'Aiming Cookie'),
    ('BlockHitMarkers', 'false'),
    ('BlockHitSounds', 'false'),
    ('BlockMissSounds', 'false'),
    ('BlockFCT', 'false'),
    ('Description', '%description%'),
    ('GameVersion', '2.0.5.3'),
    ('ScorePerDistance', '0.0'),
    ('MBSEnable', 'false'),
    ('MBSTime1', '0.25'),
    ('MBSTime2', '0.5'),
    ('MBSTime3', '0.75'),
    ('MBSTime1Mult', '1.0'),
    ('MBSTime2Mult', '2.0'),
    ('MBSTime3Mult', '3.0'),
    ('MBSFBInstead', 'false'),
    ('MBSRequireEnemyAlive', 'false'),
    ('MaxDistanceTraveledScore', '0.0'),
    ('MaxMBSScore', '0.0'),
    ('DistanceScoreCondition', 'None'),
    ('DistScoreCondAcceptTime', '0.2'),
    ('ScoreLossPerMiss', '%score_loss_per_miss%'),
    ('MultSqrtAcc', 'false'),
    # FOV lock (discipline 19): default false + 60/120 (the lock=false template default pair; written but not enabled);
    # lock_fov_s5=true → S5 baseline header true/103.0/140.0/Clamped Horizontal (official text §1.2)
    ('LockFOVRange', '%lock_fov_range%'),
    ('LockedFOVMin', '%locked_fov_min%'),
    ('LockedFOVMax', '%locked_fov_max%'),
    ('LockedFOVScale', 'Clamped Horizontal'),
    ('ScenarioVersion', 'Initial'),
]

_AIM_PROFILE_TEMPLATE: list[tuple[str, str]] = [
    ('Name', 'Default'),
    ('MinReactionTime', '0.3'),
    ('MaxReactionTime', '0.4'),
    ('MinSelfMovementCorrectionTime', '0.001'),
    ('MaxSelfMovementCorrectionTime', '0.05'),
    ('FlickFOV', '30.0'),
    ('FlickSpeed', '1.5'),
    ('FlickError', '15.0'),
    ('TrackSpeed', '3.5'),
    ('TrackError', '3.5'),
    ('MaxTurnAngleFromPadCenter', '75.0'),
    ('MinRecenterTime', '0.3'),
    ('MaxRecenterTime', '0.5'),
    ('OptimalAimFOV', '30.0'),
    ('OuterAimPenalty', '1.0'),
    ('MaxError', '40.0'),
    ('ShootFOV', '15.0'),
    ('VerticalAimOffset', '0.0'),
    ('MaxTolerableSpread', '5.0'),
    ('MinTolerableSpread', '1.0'),
    ('TolerableSpreadDist', '2000.0'),
    ('MaxSpreadDistFactor', '2.0'),
    ('AimingStyle', 'Original'),
    ('ScanSpeedMultiplier', '1.0'),
    ('MaxSeekPitch', '30.0'),
    ('MaxSeekYaw', '30.0'),
    ('AimingSpeed', '5.0'),
    ('MinShootDelay', '0.3'),
    ('MaxShootDelay', '0.6'),
]

_BOT_PROFILE_TEMPLATE: list[tuple[str, str]] = [
    ('Name', _TARGET_BOT),
    ('DodgeProfileNames', _DODGE_PROFILE),
    ('DodgeProfileWeights', '1.0'),
    ('DodgeProfileMaxChangeTime', '100.0'),
    ('DodgeProfileMinChangeTime', '100.0'),
    ('WeaponProfileWeights', '1.0;1.0;1.0;1.0;1.0;1.0;1.0;1.0'),
    ('AimingProfileNames', 'Default;Default;Default;Default;Default;Default;Default;Default'),
    ('WeaponSwitchTime', '3.0'),
    ('UseWeapons', 'false'),
    ('CharacterProfile', _TARGET_CHAR),
    ('SeeThroughWalls', 'false'),
    ('NoDodging', 'false'),
    ('NoAiming', 'false'),
    ('AbilityUseTimer', '0.1'),
    ('UseAbilityFrequency', '1.0'),
    ('UseAbilityFreqMinTime', '0.3'),
    ('UseAbilityFreqMaxTime', '0.6'),
    ('ShowLaser', 'false'),
    ('LaserRGB', 'X=1.000 Y=0.300 Z=0.000'),
    ('LaserAlpha', '1.0'),
    ('RandomizeDodgeProfiles', 'true'),
    ('RepeatDodgeProfileEntries', 'true'),
    ('UseMinimumRespawnTime', 'true'),
]

# Neutralizing overrides (relative to the Humanoid Strafe enemy character template, with reasons):
# - MeshHitDetection=false: hit detection uses the MainBB envelope (true would bypass MainBBRadius,
#   making the target-radius prescription meaningless); the WHJ SmoothStrafeSphere target character has the same value.
# - CharacterModel=None + MainBBHide=false: geometric target form (same values as the 1w6ts/WHJ targets).
# - StrafeSpeedMult/ForwardSpeedBias=1.0, TerminalVelocity=0: remove the HS-specific
#   bonuses so the MaxSpeed semantics stay faithful (the self-check reads MaxSpeed directly).
_CHARACTER_PROFILE_TEMPLATE: list[tuple[str, str]] = [
    ('Name', '%char_name%'),
    ('MaxHealth', '%max_health%'),
    ('WeaponProfileNames', '%weapon_profile_names%'),
    ('MinRespawnDelay', '%min_respawn_delay%'),
    ('MaxRespawnDelay', '%max_respawn_delay%'),
    ('StepUpHeight', '16.0'),
    ('CrouchHeightModifier', '0.5'),
    ('CrouchAnimationSpeed', '1.0'),
    ('CameraOffset', 'X=0.000 Y=0.000 Z=0.000'),
    ('HeadshotOnly', 'false'),
    ('DamageKnockbackFactor', '0.0'),
    ('MovementType', '%movement_type%'),
    ('MaxSpeed', '%max_speed%'),
    ('MaxCrouchSpeed', '390.0'),
    ('Acceleration', '%acceleration%'),
    ('Friction', '1.0'),
    ('BrakingFrictionFactor', '0.5'),
    ('JumpVelocity', '%jump_velocity%'),
    ('Gravity', '%gravity%'),
    ('AirControl', '0.25'),
    ('CanCrouch', 'false'),
    ('CanPogoJump', 'false'),
    ('CanCrouchInAir', 'false'),
    ('CanJumpFromCrouch', 'false'),
    ('EnemyBodyColor', 'X=1.000 Y=0.000 Z=0.000'),
    ('EnemyHeadColor', 'X=1.000 Y=1.000 Z=1.000'),
    ('TeamBodyColor', 'X=0.000 Y=0.000 Z=1.000'),
    ('TeamHeadColor', 'X=255.000 Y=255.000 Z=255.000'),
    ('BlockSelfDamage', 'false'),
    ('InvinciblePlayer', 'false'),
    ('InvincibleBots', 'false'),
    ('BlockTeamDamage', 'false'),
    ('AirJumpCount', '0'),
    ('AirJumpVelocity', '0.0'),
    ('MainBBType', '%main_bb_type%'),
    ('MainBBHeight', '%main_bb_height%'),
    ('MainBBRadius', '%main_bb_radius%'),
    ('MainBBHasHead', '%main_bb_has_head%'),
    ('MainBBHeadRadius', '%main_bb_head_radius%'),
    ('MainBBHeadOffset', '0.0'),
    ('MainBBHide', 'false'),
    ('ProjBBType', 'Cylindrical'),
    ('ProjBBHeight', '185.0'),
    ('ProjBBRadius', '37.0'),
    ('ProjBBHasHead', 'true'),
    ('ProjBBHeadRadius', '18.5'),
    ('ProjBBHeadOffset', '0.0'),
    ('ProjBBHide', 'true'),
    ('HasJetpack', 'false'),
    ('JetpackActivationDelay', '0.2'),
    ('JetpackFullFuelTime', '4.0'),
    ('JetpackFuelIncPerSec', '1.0'),
    ('JetpackFuelRegensInAir', 'false'),
    ('JetpackThrust', '6000.0'),
    ('JetpackMaxZVelocity', '400.0'),
    ('JetpackAirControlWithThrust', '0.25'),
    ('AbilityProfileNames', ''),
    ('HideWeapon', 'false'),
    ('AerialFriction', '0.0'),
    ('StrafeSpeedMult', '1.0'),
    ('BackSpeedMult', '1.0'),
    ('RespawnInvulnTime', '0.0'),
    ('BlockedSpawnRadius', '0.0'),
    ('BlockSpawnFOV', '0.0'),
    ('BlockSpawnDistance', '0.0'),
    ('RespawnAnimationDuration', '0.0'),
    ('AllowBufferedJumps', 'true'),
    ('BounceOffWalls', 'false'),
    ('LeanAngle', '0.0'),
    ('LeanDisplacement', '0.0'),
    ('AirJumpExtraControl', '0.0'),
    ('ForwardSpeedBias', '1.0'),
    ('HealthRegainedonkill', '0.0'),
    ('HealthRegenPerSec', '%health_regen_per_sec%'),
    ('HealthRegenDelay', '%health_regen_delay%'),
    ('JumpSpeedPenaltyDuration', '0.0'),
    ('JumpSpeedPenaltyPercent', '0.0'),
    ('ThirdPersonCamera', 'false'),
    ('TPSArmLength', '300.0'),
    ('TPSOffset', 'X=0.000 Y=150.000 Z=150.000'),
    ('BrakingDeceleration', '512.0'),
    ('TerminalVelocity', '0.0'),
    ('CharacterModel', 'None'),
    ('CharacterSkin', 'Default'),
    ('MeshHitDetection', 'false'),
    ('SpawnOffsetMin', 'X=0.000 Y=0.000 Z=0.000'),
    ('SpawnOffsetMax', 'X=0.000 Y=0.000 Z=0.000'),
    ('InvertBlockedSpawn', 'false'),
    ('ViewBobTime', '0.0'),
    ('ViewBobAngleAdjustment', '0.0'),
    ('ViewBobCameraZOffset', '0.0'),
    ('ViewBobAffectsShots', 'false'),
    ('IsFlyer', 'false'),
    ('FlightObeysPitch', 'false'),
    ('FlightVelocityUp', '800.0'),
    ('FlightAccelUp', '800.0'),
    ('FlightVelocityDown', '800.0'),
    ('FlightAccelDown', '800.0'),
    ('IsFlyUpOnJumpAndCrouch', 'false'),
    # Collision off for multiple on-screen targets (discipline 22; key position taken from the same spot in the real VT Pasu Novice S5 file)
    ('DisableCharacterCollision', '%disable_character_collision%'),
    ('LifeStealPercent', '0.0'),
    ('AbilityGlobalCooldown', '0.0'),
    ('DragCoefficient', '10.0'),
    ('AmmoRegainedOnKill', '0'),
]

_DODGE_PROFILE_TEMPLATE: list[tuple[str, str]] = [
    ('Name', _DODGE_PROFILE),
    ('MaxTargetDistance', '%max_target_distance%'),
    ('MinTargetDistance', '%min_target_distance%'),
    ('ToggleLeftRight', '%toggle_left_right%'),
    ('ToggleForwardBack', '%toggle_forward_back%'),
    ('MinLRTimeChange', '%min_lr%'),
    ('MaxLRTimeChange', '%max_lr%'),
    ('MinFBTimeChange', '%min_fb%'),
    ('MaxFBTimeChange', '%max_fb%'),
    ('DamageReactionChangesDirection', '%damage_reaction%'),
    ('DamageReactionChanceToIgnore', '0.5'),
    ('DamageReactionMinimumDelay', '0.125'),
    ('DamageReactionMaximumDelay', '0.25'),
    ('DamageReactionCooldown', '1.0'),
    ('DamageReactionThreshold', '%damage_reaction_threshold%'),
    ('DamageReactionResetTimer', '0.1'),
    ('JumpFrequency', '%jump_frequency%'),
    ('CrouchInAirFrequency', '0.0'),
    ('CrouchOnGroundFrequency', '%crouch_frequency%'),
    ('TargetStrafeOverride', 'Ignore'),
    ('TargetStrafeMinDelay', '0.125'),
    ('TargetStrafeMaxDelay', '0.25'),
    ('MinProfileChangeTime', '0.0'),
    ('MaxProfileChangeTime', '0.0'),
    ('MinCrouchTime', '0.4'),
    ('MaxCrouchTime', '0.6'),
    ('MinJumpTime', '0.3'),
    ('MaxJumpTime', '0.6'),
    ('AlterateJumpCrouchInput', 'false'),
    ('ToggleUpDownMinTime', '0.2'),
    ('ToggleUpDownMaxTime', '0.5'),
    ('UpDownSwapPauseMinTime', '0.0'),
    ('UpDownSwapPauseMaxTime', '0.0'),
    ('LeftStrafeTimeMult', '1.0'),
    ('RightStrafeTimeMult', '1.0'),
    ('StrafeSwapMinPause', '0.0'),
    ('StrafeSwapMaxPause', '0.0'),
    ('BlockedMovementPercent', '0.5'),
    ('BlockedMovementReactionMin', '0.1'),
    ('BlockedMovementReactionMax', '0.1'),
    ('WaypointLogic', 'Ignore'),
    ('WaypointTurnRate', '200.0'),
    ('MinTimeBeforeShot', '0.15'),
    ('MaxTimeBeforeShot', '0.25'),
    ('IgnoreShotChance', '0.0'),
    ('ForwardTimeMult', '1.0'),
    ('BackTimeMult', '1.0'),
    ('DamageReactionChangesFB', 'false'),
    ('CooldownTime', '0.0'),
    ('DamageReactionTriggersProfileChange', 'false'),
    ('LOSReactType', 'None'),
    ('LOSReactInitMin', '0.175'),
    ('LOSReactInitMax', '0.25'),
    ('LOSReactChanceIgnore', '0.0'),
    ('LOSReactCooldownTime', '1.0'),
    ('LOSReactDurationMin', '1.0'),
    ('LOSReactDurationMax', '1.0'),
    ('LOSReactKillBot', 'false'),
    ('LOSReactKillBotTimerMin', '0.5'),
    ('LOSReactKillBotTimerMax', '0.75'),
]

# Weapon ballistics fidelity (R7.5/discipline 19): Spread keeps all template vector keys, UsePerShotRecoil=false,
# CanAimDownSight=false, HitscanRadius=0 — all off by default for non-simulation scenarios.
_WEAPON_PROFILE_TEMPLATE: list[tuple[str, str]] = [
    ('Name', _WEAPON_PROFILE),
    ('Type', 'Hitscan'),
    ('ShotsPerClick', '1'),
    ('DamagePerShot', '%damage_per_shot%'),
    ('KnockbackFactor', '0.0'),
    ('TimeBetweenShots', '%time_between_shots%'),
    ('Pierces', 'false'),
    ('Category', '%category%'),
    ('BurstShotCount', '1'),
    ('TimeBetweenBursts', '0.5'),
    ('ChargeStartDamage', '10.0'),
    ('ChargeStartVelocity', 'X=500.000 Y=0.000 Z=0.000'),
    ('ChargeTimeToAutoRelease', '2.0'),
    ('ChargeTimeToCap', '1.0'),
    ('ChargeMoveSpeedModifier', '1.0'),
    ('MuzzleVelocityMin', 'X=2000.000 Y=0.000 Z=0.000'),
    ('MuzzleVelocityMax', 'X=2000.000 Y=0.000 Z=0.000'),
    ('InheritOwnerVelocity', '0.0'),
    ('OriginOffset', 'X=0.000 Y=0.000 Z=0.000'),
    ('MaxTravelTime', '5.0'),
    ('MaxHitscanRange', '100000.0'),
    ('GravityScale', '1.0'),
    ('HeadshotCapable', 'false'),
    ('HeadshotMultiplier', '%headshot_multiplier%'),
    ('MagazineMax', '%magazine_max%'),
    ('AmmoPerShot', '%ammo_per_shot%'),
    ('ReloadTimeFromEmpty', '0.1'),
    ('ReloadTimeFromPartial', '0.1'),
    ('DamageFalloffStartDistance', '100000.0'),
    ('DamageFalloffStopDistance', '100000.0'),
    ('DamageAtMaxRange', '1.0'),
    ('DelayBeforeShot', '0.0'),
    ('ProjectileGraphic', 'Ball'),
    ('VisualLifetime', '0.00001'),
    ('BounceOffWorld', 'false'),
    ('BounceFactor', '0.5'),
    ('BounceCount', '0'),
    ('HomingProjectileAcceleration', '0.0'),
    ('ProjectileEnemyHitRadius', '1.0'),
    ('CanAimDownSight', 'false'),
    ('ADSZoomDelay', '0.0'),
    ('ADSZoomSensFactor', '0.7'),
    ('ADSMoveFactor', '1.0'),
    ('ADSStartDelay', '0.0'),
    ('ShootSoundCooldown', '0.0'),
    ('HitSoundCooldown', '0.0'),
    ('HitscanVisualOffset', 'X=0.000 Y=0.000 Z=-50.000'),
    ('ADSBlocksShooting', 'false'),
    ('ShootingBlocksADS', 'false'),
    ('KnockbackFactorAir', '0.0'),
    ('RecoilNegatable', 'false'),
    ('DecalType', '0'),
    ('DecalSize', '30.0'),
    ('DelayAfterShooting', '0.0'),
    ('BeamTracksCrosshair', 'true'),
    ('AlsoShoot', ''),
    ('ADSShoot', ''),
    ('StunDuration', '0.0'),
    ('CircularSpread', 'true'),
    ('SpreadStationaryVelocity', '0.0'),
    ('PassiveCharging', 'false'),
    ('BurstFullyAuto', 'true'),
    ('FlatKnockbackHorizontal', '0.0'),
    ('FlatKnockbackVertical', '0.0'),
    ('HitscanRadius', '0.0'),
    ('HitscanVisualRadius', '6.0'),
    ('TaggingDuration', '0.0'),
    ('TaggingMaxFactor', '1.0'),
    ('TaggingHitFactor', '1.0'),
    ('RecoilCrouchScale', '1.0'),
    ('RecoilADSScale', '1.0'),
    ('PSRCrouchScale', '1.0'),
    ('PSRADSScale', '1.0'),
    ('ProjectileAcceleration', '0.0'),
    ('AccelIncludeVertical', 'false'),
    ('AimPunchAmount', '0.0'),
    ('AimPunchResetTime', '0.2'),
    ('AimPunchCooldown', '0.5'),
    ('AimPunchHeadshotOnly', 'false'),
    ('AimPunchCosmeticOnly', 'false'),
    ('MinimumDecelVelocity', '0.0'),
    ('PSRManualNegation', 'false'),
    ('PSRAutoReset', 'true'),
    ('AimPunchUpTime', '0.05'),
    ('AmmoReloadedOnKill', '%ammo_reloaded_on_kill%'),
    ('CancelReloadOnKill', 'false'),
    ('FlatKnockbackHorizontalMin', '0.0'),
    ('FlatKnockbackVerticalMin', '0.0'),
    ('ADSScope', 'No Scope'),
    ('ADSFOVOverride', '104.0'),
    ('ADSFOVScale', 'Quake/Source'),
    ('ADSAllowUserOverrideFOV', 'false'),
    ('IsBurstWeapon', 'false'),
    ('ForceFirstPersonInADS', 'true'),
    ('ZoomBlockedInAir', 'false'),
    ('ADSCameraOffsetX', '0.0'),
    ('ADSCameraOffsetY', '0.0'),
    ('ADSCameraOffsetZ', '0.0'),
    ('QuickSwitchTime', '0.1'),
    ('WeaponModel', 'Asp'),
    ('WeaponAnimation', 'None'),
    ('UseIncReload', 'false'),
    ('IncReloadStartupTime', '0.1'),
    ('IncReloadLoopTime', '0.1'),
    ('IncReloadAmmoPerLoop', '1'),
    ('IncReloadEndTime', '0.1'),
    ('IncReloadCancelWithShoot', 'true'),
    ('WeaponSkin', 'Default'),
    ('ProjectileVisualOffset', 'X=0.000 Y=0.000 Z=-50.000'),
    ('SpreadDecayDelay', '0.0'),
    ('ReloadBeforeRecovery', 'true'),
    ('3rdPersonWeaponModel', 'None'),
    ('3rdPersonWeaponSkin', 'Default'),
    ('ParticleMuzzleFlash', 'None'),
    ('ParticleWallImpact', 'None'),
    ('ParticleBodyImpact', 'Beam'),
    ('ParticleProjectileTrail', ''),
    ('ParticleHitscanTrace', 'Tracer'),
    ('ParticleMuzzleFlashScale', '1.0'),
    ('ParticleWallImpactScale', '1.0'),
    ('ParticleBodyImpactScale', '0.3'),
    ('ParticleProjectileTrailScale', '1.0'),
    ('ADSCustomFOVAspectX', '16'),
    ('ADSCustomFOVAspectY', '9'),
    ('ADSCustomFOVScale', 'hML'),
    ('Explosive', 'false'),
    ('Radius', '500.0'),
    ('DamageAtCenter', '100.0'),
    ('DamageAtEdge', '0.0'),
    ('SelfDamageMultiplier', '0.5'),
    ('ExplodesOnContactWithEnemy', 'false'),
    ('DelayAfterEnemyContact', '0.0'),
    ('ExplodesOnContactWithWorld', 'false'),
    ('DelayAfterWorldContact', '0.0'),
    ('ExplodesOnNextAttack', 'false'),
    ('DelayAfterSpawn', '0.0'),
    ('BlockedByWorld', 'false'),
    ('ClearAttackersOnSelfDmg', 'false'),
    ('SpreadSSA', '0.0,0.1,0.0,0.0'),
    ('SpreadSCA', '0.0,0.1,0.0,0.0'),
    ('SpreadMSA', '1.0,1.0,-1.0,0.0'),
    ('SpreadMCA', '1.0,1.0,-1.0,0.0'),
    ('SpreadSSH', '1.0,1.0,-1.0,0.0'),
    ('SpreadSCH', '1.0,1.0,-1.0,0.0'),
    ('SpreadMSH', '1.0,1.0,-1.0,0.0'),
    ('SpreadMCH', '1.0,1.0,-1.0,0.0'),
    ('MaxRecoilUp', '0.0'),
    ('MinRecoilUp', '0.0'),
    ('MinRecoilHoriz', '0.0'),
    ('MaxRecoilHoriz', '0.0'),
    ('FirstShotRecoilMult', '1.0'),
    ('RecoilAutoReset', 'false'),
    ('TimeToRecoilPeak', '0.05'),
    ('TimeToRecoilReset', '0.35'),
    ('AAMode', '0'),
    ('AAPreferClosestPlayer', 'false'),
    ('AAAlpha', '0.05'),
    ('AAMaxSpeed', '1.0'),
    ('AADeadZone', '0.0'),
    ('AAFOV', '30.0'),
    ('AANeedsLOS', 'true'),
    ('TrackHorizontal', 'true'),
    ('TrackVertical', 'true'),
    ('AABlocksMouse', 'false'),
    ('AAOffTimer', '0.0'),
    ('AABackOnTimer', '0.0'),
    ('TriggerBotEnabled', 'false'),
    ('TriggerBotDelay', '0.0'),
    ('TriggerBotFOV', '1.0'),
    ('StickyLock', 'false'),
    ('HeadLock', 'false'),
    ('VerticalOffset', '0.0'),
    ('DisableLockOnKill', 'false'),
    ('UsePerShotRecoil', 'false'),
    ('PSRLoopStartIndex', '0'),
    ('PSRViewRecoilTracking', '0.45'),
    ('PSRCapUp', '9.0'),
    ('PSRCapRight', '4.0'),
    ('PSRCapLeft', '4.0'),
    ('PSRTimeToPeak', '0.175'),
    ('PSRResetDegreesPerSec', '40.0'),
    ('UsePerBulletSpread', 'false'),
    ('PBS0', '0.0,0.0'),
]


# ---------------------------------------------------------------------------
# Text rendering
# ---------------------------------------------------------------------------

def _bool(value: bool) -> str:
    return "true" if value else "false"


def _num(value: float | int) -> str:
    """Number formatting: repr(float) guarantees exact bytes→float read-back (the prerequisite of the per-key self-check)."""
    return repr(float(value))


def _render(template: list[tuple[str, str]], params: dict[str, str]) -> str:
    lines = []
    for key, value in template:
        if value.startswith("%") and value.endswith("%"):
            value = params[value[1:-1]]
        lines.append(f"{key}={value}")
    return "\r\n".join(lines)


# ---------------------------------------------------------------------------
# [Map Data]: closed cube room + spawn grid (geometry notation copied from 1wall 6targets small)
# ---------------------------------------------------------------------------

#: Room geometry (1w6ts cube inner radius ±1024uu, wall thickness 64, floor top y=-1024; spawn point y=-32)
_FLOOR_TOP = -1024.0
_SPAWN_Y = -32.0
_ROOM = 1024.0
_WALL_OUT = 1088.0

#: Spawn-grid tiers (D6 criteria: narrow <500 / medium 500–1500 / wide >1500; span = max(xs)-min(xs)).
#: Coordinates are X/Z grid points (excluding the player spawn point, which is always at the origin).
_SPAWN_GRIDS: dict[str, list[tuple[float, float]]] = {
    "narrow": [(x, z) for x in (-120.0, 120.0) for z in (-120.0, 120.0)],       # span 240
    "medium": [(x, z) for x in (-480.0, 0.0, 480.0) for z in (-480.0, 0.0, 480.0)],  # span 960
    "wide": [(x, z) for x in (-920.0, -460.0, 0.0, 460.0, 920.0)
             for z in (-920.0, -460.0, 0.0, 460.0, 920.0)],                     # span 1840
}
_GRID_EXPECTED_SPAN = {"narrow": 240.0, "medium": 960.0, "wide": 1840.0}

_BRUSH_FACE_INDICES = ((0, 1, 2, 3), (6, 5, 4, 7), (2, 1, 5, 6), (0, 3, 7, 4), (3, 2, 6, 7), (1, 0, 4, 5))


def _box_brush(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float) -> str:
    """Axis-aligned box brush. The vertex enumeration rule matches the real brushes of 1wall 6targets small verbatim:
    first the max-Y plane, then the min-Y plane, in-plane order (x0,z1),(x1,z1),(x1,z0),(x0,z0), then paired with
    _BRUSH_FACE_INDICES. Writing the planes in reverse flips all face normals — after back-face culling inside the room
    they are invisible and have no collision (a failure state verified on a real machine 2026-10-08); any change to this function must run the winding regression."""
    vertices = (
        (x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0),
        (x0, y0, z1), (x1, y0, z1), (x1, y0, z0), (x0, y0, z0),
    )
    lines = ["\tbrush", "\t\tvertices"]
    lines += [f"\t\t\t{v[0]:.6f} {v[1]:.6f} {v[2]:.6f}" for v in vertices]
    lines.append("\t\tfaces")
    lines += [
        f"\t\t\t0.000000 0.000000 1.000000 1.000000 0.000000 {a} {b} {c} {d} 0x00000000 "
        for a, b, c, d in _BRUSH_FACE_INDICES
    ]
    return "\r\n".join(lines)


def _spawn_entity(x: float, y: float, z: float) -> str:
    lines = [
        "\tentity",
        "\t\ttype PlayerSpawn",
        f"\t\tVector3 position {x:.6f} {y:.6f} {z:.6f}",
        "\t\tBool8 teamB 0",
        "\t\tBool8 modeCTF 0",
        "\t\tBool8 modeFFA 0",
        "\t\tBool8 modeTDM 0",
        "\t\tBool8 mode1v1 0",
        "\t\tBool8 modeRace 0",
        "\t\tBool8 mode2v2 0",
    ]
    return "\r\n".join(lines)


def _map_data_blob(space_tier: str) -> str:
    """Generate the [Map Data] section. space_tier=none → the grid-less form with 0 target spawn points (D6: 44% of scenarios,
    the distribution axis is carried by Dodge dist; real sample Aimerz+ Week #7 - Suavetrack — note it still embeds a map;
    confirmed on a real machine 2026-10-08 that KovaaK does no MapName fallback, so no [Map Data] = empty level)."""
    lines = ["[Map Data]", "reflex map version 8", "global"]
    # WorldSpawn (verbatim isomorphic across three real scenarios)
    lines += [
        "\tentity",
        "\t\ttype WorldSpawn",
        "\t\tString32 targetGameOverCamera end",
        "\t\tUInt8 playersMin 1",
        "\t\tUInt8 playersMax 16",
    ]
    # Closed room = a hollow cube assembled from 26 brushes, isomorphic to 1wall 6targets small:
    # each axis of the outline is cut into three bands at ±1024 (inner band [-1024,1024], outer bands [1024,1088]/[-1088,-1024]),
    # 27 combinations minus the center = 6 face panels + 12 edges + 8 corners.
    def _band(index: int) -> tuple[float, float]:
        if index < 0:
            return (-_WALL_OUT, -_ROOM)
        if index > 0:
            return (_ROOM, _WALL_OUT)
        return (-_ROOM, _ROOM)

    for iy in (1, 0, -1):
        for ix in (1, 0, -1):
            for iz in (1, 0, -1):
                if ix == 0 and iy == 0 and iz == 0:
                    continue
                x0, x1 = _band(ix)
                y0, y1 = _band(iy)
                z0, z1 = _band(iz)
                lines.append(_box_brush(x0, x1, y0, y1, z0, z1))
    # CameraPath (Reactive Flick form: no dangling entity references)
    lines += [
        "\tentity",
        "\t\ttype CameraPath",
        "\t\tUInt8 posLerp 2",
        "\t\tUInt8 angleLerp 2",
    ]
    # Spawn grid: the player is always at the origin (first entity), target spots tile the grid per tier; the origin is deduplicated so player and target never share a point.
    # The none tier writes no spawn-point entity at all (matching the real grid-less sample Aimerz+: not even a player spawn point;
    # the player uses the game's default landing spot and target spots are carried by Dodge dist — writing spawn points would make the reader judge it as a grid distribution).
    if space_tier != "none":
        coords = [(0.0, 0.0)]
        for point in _SPAWN_GRIDS.get(space_tier, []):
            if point != (0.0, 0.0):
                coords.append(point)
        for x, z in coords:
            lines.append(_spawn_entity(x, _SPAWN_Y, z))
    return "\r\n".join(lines)


# ---------------------------------------------------------------------------
# Generation
# ---------------------------------------------------------------------------

def _character_params(
    *, name: str, max_health: float, weapon_names: str, respawn: tuple[float, float],
    movement_type: str, max_speed: float, acceleration: float, bb_type: str,
    bb_height: float, bb_radius: float, has_head: bool, head_radius: float,
    regen_per_sec: float, regen_delay: float, gravity: float, jump_velocity: float,
    disable_collision: bool = False,
) -> dict[str, str]:
    return {
        "char_name": name,
        "max_health": _num(max_health),
        "weapon_profile_names": weapon_names,
        "min_respawn_delay": _num(respawn[0]),
        "max_respawn_delay": _num(respawn[1]),
        "movement_type": movement_type,
        "max_speed": _num(max_speed),
        "acceleration": _num(acceleration),
        "main_bb_type": bb_type,
        "main_bb_height": _num(bb_height),
        "main_bb_radius": _num(bb_radius),
        "main_bb_has_head": _bool(has_head),
        "main_bb_head_radius": _num(head_radius),
        "health_regen_per_sec": _num(regen_per_sec),
        "health_regen_delay": _num(regen_delay),
        "gravity": _num(gravity),
        "jump_velocity": _num(jump_velocity),
        "disable_character_collision": _bool(disable_collision),
    }


def forge_sce_text(prescription: ForgePrescription, *, name: str) -> bytes:
    """Generate .sce bytes from a prescription (UTF-8 without BOM, CRLF, matching real .sce files). Only generates; does not write to disk."""
    if prescription.space_tier not in ("narrow", "medium", "wide", "none"):
        raise ForgeError(f"Unknown spatial distribution tier: {prescription.space_tier!r}")
    if prescription.difficulty_tier < 1:
        raise ForgeError(f"Difficulty tier must be >=1, got {prescription.difficulty_tier}")
    if prescription.bot_instances < 1:
        raise ForgeError(f"bot instance count must be >=1, got {prescription.bot_instances}")
    if prescription.disable_character_collision and prescription.bot_instances < 2:
        raise ForgeError(
            "disable_character_collision is the multi-target on-screen discipline (generation-rules v0.3 discipline 22): "
            f"it only makes sense for >=2 on-screen targets, got bot_instances={prescription.bot_instances}"
        )

    bots = [f"{_TARGET_BOT}.bot"] * prescription.bot_instances
    if prescription.lock_fov_s5:
        # S5 baseline FOV header: 6/6 in-library S5 scenarios measured 103–140 Clamped Horizontal (discipline 19)
        fov_params = {"lock_fov_range": "true", "locked_fov_min": "103.0", "locked_fov_max": "140.0"}
    else:
        # Unlocked by default: 60/120 is the lock=false template default pair (written but not enabled; do not cite it as a specialized tier)
        fov_params = {"lock_fov_range": "false", "locked_fov_min": "60.0", "locked_fov_max": "120.0"}
    header_params = {
        "name": name,
        "bot_characters": ";".join(bots),
        "timelimit": _num(prescription.timelimit),
        "added_bots": ";".join(bots),
        "bot_max_lives": ";".join(["0"] * prescription.bot_instances),
        "bot_teams": ";".join(["2"] * prescription.bot_instances),
        "invincible_bots": _bool(prescription.invincible_bots),
        "timescale": _num(prescription.timescale),
        "time_refilled_by_kill": _num(prescription.time_refilled_by_kill),
        "score_to_win": _num(prescription.score_to_win),
        "score_per_damage": _num(prescription.score_per_damage),
        "score_per_hit": _num(prescription.score_per_hit),
        "score_per_kill": _num(prescription.score_per_kill),
        "score_per_time": _num(prescription.score_per_time),
        "score_mult_accuracy": _bool(prescription.score_mult_accuracy),
        "score_loss_per_miss": _num(prescription.score_loss_per_miss),
        **fov_params,
        "game_tag": prescription.game_tag,
        "weapon_hero_tag": "",
        "aim_type_tag": prescription.aim_type_tag,
        "aim_sub_type_tag": prescription.aim_sub_type_tag,
        "difficulty_tag": "3",
        "description": (
            prescription.description
            or f"Aiming Cookie prescription scenario {prescription.rule_id} "
               f"Tier {prescription.tier_label} (sce_forge)"
        ),
    }

    fb = prescription.fb_time_change or (1.5, 1.5)  # template default tier (when not prescribed)
    dodge_params = {
        "max_target_distance": _num(prescription.target_distance[1]),
        "min_target_distance": _num(prescription.target_distance[0]),
        "toggle_left_right": _bool(prescription.toggle_left_right),
        "toggle_forward_back": "false",
        "min_lr": _num(prescription.lr_time_change[0]),
        "max_lr": _num(prescription.lr_time_change[1]),
        "min_fb": _num(fb[0]),
        "max_fb": _num(fb[1]),
        "damage_reaction": _bool(prescription.damage_reaction),
        "damage_reaction_threshold": _num(prescription.damage_reaction_threshold),
        "jump_frequency": _num(prescription.jump_frequency),
        "crouch_frequency": _num(prescription.crouch_frequency),
    }
    weapon_params = {
        "category": prescription.weapon_category,
        "time_between_shots": _num(prescription.time_between_shots),
        "damage_per_shot": _num(prescription.damage_per_shot),
        "magazine_max": str(int(prescription.magazine_max)),
        "ammo_per_shot": str(int(prescription.ammo_per_shot)),
        "ammo_reloaded_on_kill": str(int(prescription.ammo_reloaded_on_kill)),
        "headshot_multiplier": _num(prescription.headshot_multiplier),
    }
    target_char = _character_params(
        name=_TARGET_CHAR,
        max_health=prescription.target_max_health,
        weapon_names=";;;;;;;",
        respawn=prescription.target_respawn,
        movement_type=prescription.target_movement_type,
        max_speed=prescription.target_max_speed,
        acceleration=prescription.target_acceleration,
        bb_type=prescription.target_shape,
        bb_height=prescription.target_height,
        bb_radius=prescription.target_radius,
        has_head=prescription.target_has_head,
        head_radius=prescription.target_head_radius,
        regen_per_sec=prescription.target_health_regen_per_sec,
        regen_delay=prescription.target_health_regen_delay,
        gravity=prescription.target_gravity,
        jump_velocity=prescription.target_jump_velocity,
        disable_collision=prescription.disable_character_collision,
    )
    player_char = _character_params(
        name=_PLAYER_CHAR,
        max_health=100.0,
        weapon_names=f"{_WEAPON_PROFILE};;;;;;;",
        respawn=(0.1, 0.1),
        movement_type="Base",
        max_speed=0.0,   # stationary stance (same form as the 1w6ts player character)
        acceleration=0.0,
        bb_type="Cylindrical",
        bb_height=185.0,
        bb_radius=37.0,
        has_head=False,
        head_radius=0.0,
        regen_per_sec=0.0,
        regen_delay=0.0,
        gravity=0.0,
        jump_velocity=0.0,
        disable_collision=False,   # always false for the player character (same value as the real S5 files)
    )

    parts = [_render(_HEADER_TEMPLATE, header_params)]
    for section_name, body in (
        ("Aim Profile", _render(_AIM_PROFILE_TEMPLATE, {})),
        ("Bot Profile", _render(_BOT_PROFILE_TEMPLATE, {})),
        ("Character Profile", _render(_CHARACTER_PROFILE_TEMPLATE, player_char)),
        ("Character Profile", _render(_CHARACTER_PROFILE_TEMPLATE, target_char)),
        ("Dodge Profile", _render(_DODGE_PROFILE_TEMPLATE, dodge_params)),
        ("Weapon Profile", _render(_WEAPON_PROFILE_TEMPLATE, weapon_params)),
    ):
        parts.append(f"[{section_name}]\r\n{body}")
    # Every tier embeds the map: KovaaK does no MapName fallback (confirmed on a real machine 2026-10-08 —
    # a scenario without [Map Data] loads into an empty level); the none tier embeds an empty room with 0 target spawn points.
    parts.append(_map_data_blob(prescription.space_tier))
    return ("\r\n\r\n".join(parts) + "\r\n").encode("utf-8")


# ---------------------------------------------------------------------------
# Dry-run self-check (iron rule): generated bytes → sce_reading read-back → per-key comparison against the prescription
# ---------------------------------------------------------------------------

def self_check(data: bytes, prescription: ForgePrescription, *, name: str) -> dict[str, Any]:
    """Read-back comparison. All match → report dict (ok=True); any key mismatch → SelfCheckError with details."""
    checks: list[dict[str, Any]] = []

    def check(key: str, expected: Any, actual: Any) -> None:
        ok = expected == actual
        checks.append({"key": key, "expected": expected, "actual": actual, "ok": ok})

    descriptor = sce_reading.build_scenario_reading_descriptor(data, display_name=name)
    if descriptor["availability"] != "available":
        raise SelfCheckError(
            f"[{name}] read-back failed (availability={descriptor['availability']}, "
            f"reason={descriptor.get('reason')}); not written to disk"
        )

    facts = descriptor["parameter_facts"]
    check("bot_count", prescription.bot_instances, facts["bot_count"])
    targets = facts["targets"]
    if not targets:
        raise SelfCheckError(f"[{name}] read-back has no active target config; not written to disk")
    character = targets[0]["character"] or {}
    dodge = targets[0]["dodge"] or {}

    # —— Target parameters (Character Profile) ——
    check("target.main_bb_radius", float(prescription.target_radius), character.get("main_bb_radius"))
    check(
        "target.main_bb_type",
        str(prescription.target_shape).casefold(),
        str(character.get("main_bb_type") or "").casefold(),
    )
    check("target.max_health", float(prescription.target_max_health), character.get("max_health"))
    check("target.max_speed", float(prescription.target_max_speed), character.get("max_speed"))
    check("target.movement_type", prescription.target_movement_type, character.get("movement_type"))
    check(
        "target.health_regen_per_sec",
        float(prescription.target_health_regen_per_sec),
        character.get("health_regen_per_sec") or 0.0,
    )
    check(
        "target.respawn_delay_s",
        [float(prescription.target_respawn[0]), float(prescription.target_respawn[1])],
        character.get("respawn_delay_s"),
    )
    # Note: keys not exposed by the sce_reading fact layer are not part of the read-back comparison surface (HealthRegenDelay precedent);
    # they are covered by text-level assertions in tests/test_sce_forge.py: HealthRegenDelay, ScorePerHit,
    # AmmoPerShot, the LockFOVRange family (103–140 Clamped Horizontal),
    # DisableCharacterCollision.

    # —— Direction change (Dodge Profile) ——
    check("dodge.toggle_left_right", prescription.toggle_left_right, dodge.get("toggle_left_right"))
    check(
        "dodge.lr_time_change",
        [float(prescription.lr_time_change[0]), float(prescription.lr_time_change[1])],
        dodge.get("lr_time_change_s"),
    )
    check("dodge.jump_frequency", float(prescription.jump_frequency), dodge.get("jump_frequency") or 0.0)
    check(
        "dodge.crouch_frequency",
        float(prescription.crouch_frequency),
        dodge.get("crouch_on_ground_frequency") or 0.0,
    )
    check(
        "dodge.target_distance",
        [float(prescription.target_distance[0]), float(prescription.target_distance[1])],
        dodge.get("target_distance"),
    )

    # —— Weapon (player weapon chain) ——
    weapon = facts["player_weapon"] or {}
    check("weapon.category", prescription.weapon_category, weapon.get("category"))
    check(
        "weapon.time_between_shots",
        float(prescription.time_between_shots),
        weapon.get("time_between_shots_s"),
    )
    check("weapon.damage_per_shot", float(prescription.damage_per_shot), weapon.get("damage_per_shot"))
    check("weapon.magazine_max", int(prescription.magazine_max), weapon.get("magazine_max"))
    check(
        "weapon.ammo_reloaded_on_kill",
        int(prescription.ammo_reloaded_on_kill),
        weapon.get("ammo_reloaded_on_kill"),
    )
    check(
        "weapon.headshot_multiplier",
        float(prescription.headshot_multiplier),
        weapon.get("headshot_multiplier"),
    )

    # —— Scoring (header) ——
    scoring = facts["scoring"]
    check("scoring.score_per_kill", float(prescription.score_per_kill), scoring["score_per_kill"])
    check("scoring.score_per_damage", float(prescription.score_per_damage), scoring["score_per_damage"])
    check("scoring.score_per_time", float(prescription.score_per_time), scoring["score_per_time"])
    check("scoring.score_to_win", float(prescription.score_to_win), scoring["score_to_win"])
    check("scoring.score_mult_accuracy", prescription.score_mult_accuracy, scoring["score_mult_accuracy"])
    check(
        "scoring.score_loss_per_miss",
        float(prescription.score_loss_per_miss),
        scoring["score_loss_per_miss"],
    )
    check(
        "scoring.time_refilled_by_kill",
        float(prescription.time_refilled_by_kill),
        scoring["time_refilled_by_kill_s"],
    )
    check("scoring.invincible_bots", prescription.invincible_bots, scoring["invincible_bots"])
    check("scoring.timelimit", float(prescription.timelimit), scoring["time_limit_s"])
    check("scoring.timescale", float(prescription.timescale), scoring["timescale"])

    # —— Spatial distribution tier (D6) ——
    space = descriptor["space"]
    if prescription.space_tier == "none":
        check("space.basis", "dodge_target_distance", space["basis"])
        check(
            "space.target_distance_band",
            [float(prescription.target_distance[0]), float(prescription.target_distance[1])],
            space.get("target_distance_band"),
        )
    else:
        expected_span = _GRID_EXPECTED_SPAN[prescription.space_tier]
        check("space.tier", prescription.space_tier, space["tier"])
        check("space.max_span_uu", expected_span, space["max_span_uu"])
        # Player origin spawn point + deduplicated grid target spots (the origin is not counted twice, consistent with the _map_data_blob write side)
        grid_points = [p for p in _SPAWN_GRIDS[prescription.space_tier] if p != (0.0, 0.0)]
        check("space.spawn_count", len(grid_points) + 1, space["spawn_count"])

    # —— Training-semantics closed loop (generator × reader mutual verification) ——
    check("training.semantics", prescription.expected_semantics, descriptor["training"]["semantics"])

    failed = [c for c in checks if not c["ok"]]
    report = {
        "schema_version": FORGE_SCHEMA_VERSION,
        "ok": not failed,
        "name": name,
        "rule_id": prescription.rule_id,
        "domain": prescription.domain,
        "difficulty_tier": prescription.tier_label,
        "space_tier": prescription.space_tier,
        "expected_semantics": prescription.expected_semantics,
        "reader": "kovaak_tracker.sce_reading.build_scenario_reading_descriptor",
        "passed": len(checks) - len(failed),
        "failed": [
            {"key": c["key"], "expected": c["expected"], "actual": c["actual"]} for c in failed
        ],
        "checks": checks,
    }
    if failed:
        detail = "\n".join(
            f"  {c['key']}: expected {c['expected']!r} ≠ actual {c['actual']!r}" for c in failed
        )
        raise SelfCheckError(
            f"[{name}] self-check: {len(failed)}/{len(checks)} items mismatched, bytes not released:\n{detail}"
        )
    return report


def forge_sce_text_checked(
    prescription: ForgePrescription, *, name: str
) -> tuple[bytes, dict[str, Any]]:
    """Generate + self-check in one entry point: a failed self-check raises directly (for callers to use before writing to disk)."""
    data = forge_sce_text(prescription, name=name)
    report = self_check(data, prescription, name=name)
    return data, report


# ---------------------------------------------------------------------------
# Naming convention (AC- prefix; three candidate styles)
# ---------------------------------------------------------------------------

#: rule_id → (ASCII short code, readable name). The readable base name is ForgePrescription.name.
RULE_LABELS: dict[str, tuple[str, str]] = {
    "R1.1": ("VarResp", "Reactive Change"),
    "R2.1": ("UniStrafe", "One-Way Smooth"),
    "R3.6": ("SpaceWide", "Wide-Space Flicks"),
    "R4.1": ("MicroDrift", "Micro-Adjust Slow Drift"),
    "R9.3": ("RegenPress", "Regen Pressure"),
    "R8.3": ("SurvTime", "Survival Scoring"),
    # New in v0.3: R9.5 = gauntlet timer; R4.1-IR = the official improved-reload variant of R4.1's ammo economy
    # (the -IR suffix anchors to the R4.1/discipline 10 three-key distinction; not an independent new rule number)
    "R9.5": ("Gauntlet", "Gauntlet Timer"),
    "R4.1-IR": ("ImprReload", "Improved Reload"),
}

_NAMING_NOTES = {
    "code": "ASCII short code (AC-VarResp-A1): the KovaaK list groups these alphabetically under the AC- prefix; "
            "compatible with the existing product scenario-name regex (^[A-Za-z0-9][A-Za-z0-9 _.-]*$), the most robust for search/telemetry.",
    "cn_tier": "Readable name + tier (AC Reactive Change Tier A1): rule and difficulty readable at a glance in the KovaaK list; "
               "regenerating the same name conflicts (delete the old file first).",
    "cn_dated": "Readable name + tier + date (AC Reactive Change Tier A1·20261007): the same prescription can be regenerated without collisions; "
                "the list separates training batches by date.",
}


def naming_scheme(
    candidate: ForgePrescription, style: str = "code", *, date: date_cls | None = None
) -> str:
    """Prescription → KovaaK display name (= .sce file-name stem). The default is the code style."""
    code, cn = RULE_LABELS.get(candidate.rule_id, ("Custom", candidate.name or "Prescription"))
    tier = candidate.tier_label
    if style == "code":
        return f"{AC_PREFIX}-{code}-{tier}"
    if style == "cn_tier":
        return f"{AC_PREFIX} {cn} Tier {tier}"
    if style == "cn_dated":
        day = date or date_cls.today()
        return f"{AC_PREFIX} {cn} Tier {tier}·{day:%Y%m%d}"
    raise ForgeError(f"Unknown naming style: {style!r} (options: code / cn_tier / cn_dated)")


def naming_candidates(
    candidate: ForgePrescription, *, date: date_cls | None = None
) -> list[dict[str, str]]:
    """Three candidate naming samples (code / cn_tier / cn_dated), each with a note on how it looks in the KovaaK list."""
    return [
        {"style": style, "name": naming_scheme(candidate, style, date=date), "note": _NAMING_NOTES[style]}
        for style in ("code", "cn_tier", "cn_dated")
    ]


# ---------------------------------------------------------------------------
# Writing
# ---------------------------------------------------------------------------

def _resolve_scenarios_dir(
    *, scenarios_dir: Path | str | None, install_dir: Path | str | None
) -> Path:
    """Directory source priority: explicit scenarios_dir > explicit install_dir > KOVAAK_INSTALL_DIR env.

    No machine paths are hardcoded; the install root → scenario directory join follows
    the existing discovery logic of sce_reading.read_scenario_reading_from_dirs. The Coach wiring layer
    just passes the result of webapp.backend.config.resolve_kovaak_install_dir().
    """
    if scenarios_dir:
        return Path(scenarios_dir)
    root = Path(install_dir) if install_dir else None
    if root is None:
        override = os.environ.get("KOVAAK_INSTALL_DIR", "").strip()
        if override:
            root = Path(override)
    if root is None:
        raise ForgeWriteError(
            "No KovaaK scenario directory source provided: pass scenarios_dir or install_dir "
            "(the Coach wiring layer passes the result of config.resolve_kovaak_install_dir()), "
            "or set the KOVAAK_INSTALL_DIR environment variable"
        )
    return root / _SCENARIOS_SUBPATH


def _ensure_bot_file(scenarios_dir: Path) -> Path | None:
    """Ensure Bots/<_TARGET_BOT>.bot exists (written only if missing, never overwritten).

    The .sce's AddedBots resolve by bot file name to <install>/FPSAimTrainer/Saved/SaveGames/Bots/;
    when the user's machine lacks this file the scenario cannot be built (the same family of risk as the 2026-10-10 real-machine lesson).
    Returns the written path; returns None if it already exists.
    """
    bots_dir = scenarios_dir.parent / "Bots"
    bot_path = bots_dir / f"{_TARGET_BOT}.bot"
    if bot_path.exists():
        return None
    bots_dir.mkdir(parents=True, exist_ok=True)
    bot_path.write_bytes(("\r\n".join(_BOT_FILE_LINES) + "\r\n").encode("utf-8"))
    return bot_path


def forge_and_write(
    prescription: ForgePrescription,
    *,
    scenarios_dir: Path | str | None = None,
    install_dir: Path | str | None = None,
    name_style: str = "code",
    date: date_cls | None = None,
) -> dict[str, Any]:
    """Generate → read-back self-check → write into the KovaaK scenario directory (AC- prefix naming; refuses to overwrite existing files).

    Also ensures the referenced Bots/<_TARGET_BOT>.bot exists (written only if missing).
    Returns ``{"path", "name", "self_check_report", "bot_file_written"}``.
    A failure at any step produces no scenario file.
    """
    name = naming_scheme(prescription, name_style, date=date)
    data, report = forge_sce_text_checked(prescription, name=name)

    target_dir = _resolve_scenarios_dir(scenarios_dir=scenarios_dir, install_dir=install_dir)
    path = target_dir / f"{name}.sce"
    if path.exists():
        raise ForgeWriteError(
            f"Refusing to overwrite an existing scenario file: {path} (to replace it, delete the old file manually first; "
            "the generator never overwrites silently)"
        )
    target_dir.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    bot_written = _ensure_bot_file(target_dir)
    return {
        "path": str(path),
        "name": name,
        "self_check_report": report,
        "bot_file_written": str(bot_written) if bot_written else None,
    }


# ---------------------------------------------------------------------------
# Built-in recipe-book rules (copied and adapted from generation-rules.md v0.3; sources in each function's comments)
# ---------------------------------------------------------------------------

def forge_R1_1(difficulty_tier: int = 1) -> ForgePrescription:
    """R1.1 direction-change density step-down (the first prescription for failing to keep up with direction changes).

    Source: generation-rules v0.3 G1/R1.1 [confirmed chain C60] [tier stats: -0.1s/tier dominant syntax].
    Typical skeleton values (Humanoid Strafe / Ground Plaza / rA STRAFETRACK): start at MinLR 0.4/MaxLR 0.8,
    progressing -0.1s per tier; HP300 + damage scoring make "time on target" the only scoring path;
    direction change on hit = false keeps the rhythm pure (discipline 4: no runtime adaptation).
    Speed/acceleration skeleton unspecified → use the tracking mid-speed band v1100 (D2 p50) + the common a9000.
    """
    return ForgePrescription(
        name=RULE_LABELS["R1.1"][1],
        rule_id="R1.1",
        domain="Reactive Change",
        difficulty_tier=difficulty_tier,
        target_radius=45.0,
        target_shape="Spheroid",
        target_height=90.0,
        target_max_health=300.0,
        target_max_speed=1100.0,
        target_acceleration=9000.0,
        lr_time_change=_lr_ladder((0.4, 0.8), difficulty_tier),
        target_distance=(750.0, 2500.0),
        weapon_category="FullyAuto",
        time_between_shots=0.01,
        damage_per_shot=1.0,
        score_per_damage=3.0,      # ScorePerDamage=3+Win1000 = standard tracking scoring type (discipline 7)
        score_to_win=1000.0,
        timelimit=60.0,            # 60s baseline (discipline 6)
        space_tier="none",         # half of tracking scenarios have no spawn grid (D6)
        game_tag="Tracking",
        aim_type_tag="Tracking",
        aim_sub_type_tag="Reactivity",
        description=(
            f"Aiming Cookie R1.1 direction-change ladder Tier A{difficulty_tier}: "
            f"LR {_lr_ladder((0.4, 0.8), difficulty_tier)} -0.1s per tier; "
            "damage scoring 3.0/Win1000; hp300 r45 v1100. Source: generation-rules v0.3 R1.1"
        ),
        expected_semantics="continuous_tracking",
    )


def forge_R2_1(difficulty_tier: int = 1) -> ForgePrescription:
    """R2.1 one-way conversion (remove the direction-change variable).

    Source: generation-rules v0.3 G2/R2.1 [confirmed chain C51 Smooth Thin LR1000-1000 / SYW].
    The long-period tier LR 1000-1000 removes the direction-change variable, leaving only speed matching and tension as error sources.
    The ladder does not apply (direction changes are removed; tier is only a label); health uses the SYW variant hp200 (the Thin family's hp1
    one-shot kill would introduce kill-reset interference, so the SYW form of the same rule is used).
    """
    return ForgePrescription(
        name=RULE_LABELS["R2.1"][1],
        rule_id="R2.1",
        domain="Smooth Tracking",
        difficulty_tier=difficulty_tier,
        target_radius=20.0,
        target_shape="Spheroid",
        target_height=40.0,
        target_max_health=200.0,
        target_max_speed=850.0,
        target_acceleration=9000.0,
        lr_time_change=(1000.0, 1000.0),   # long-period tier notation; 60/99 are equivalent
        target_distance=(750.0, 2500.0),
        weapon_category="FullyAuto",
        time_between_shots=0.01,
        damage_per_shot=1.0,
        score_per_damage=1.0,
        timelimit=60.0,
        space_tier="none",
        game_tag="Tracking",
        aim_type_tag="Tracking",
        aim_sub_type_tag="Smoothness",
        description=(
            "Aiming Cookie R2.1 one-way: LR 1000-1000 removes the direction-change variable, "
            "testing only speed matching and tension. Source: generation-rules v0.3 R2.1 (C51/SYW)"
        ),
        expected_semantics="continuous_tracking",
    )


def forge_R3_6(difficulty_tier: int = 1) -> ForgePrescription:
    """R3.6 spatial distribution fork — wide-distribution branch (long-flick chains).

    Source: generation-rules v0.3 G3/R3.6 [tier stats space_axis_stats; confirmed chain C22].
    Wide distribution (span>1500uu) + small targets = the long-distance flick-chain syllabus; the carrier form is 1wall 6targets small
    (hp1 one-shot kill + kill10×accuracy multiplier + 6 target spots + SemiAuto 0.1s click pricing),
    spawn-grid span 1840uu (same tier as the 1w6ts family's 1856–1920). The LR ladder is inert for static targets
    (MaxSpeed=0, direction changes have no effect); the Mimic base-tier form is kept.
    """
    return ForgePrescription(
        name=RULE_LABELS["R3.6"][1],
        rule_id="R3.6",
        domain="Static Positioning",
        difficulty_tier=difficulty_tier,
        target_radius=60.0,
        target_shape="Spheroid",
        target_height=120.0,
        target_max_health=1.0,     # one-shot-kill tier (discipline 8: hp1 paired with dmg1)
        target_max_speed=0.0,
        target_acceleration=0.0,
        lr_time_change=_lr_ladder((0.2, 0.5), difficulty_tier),  # inert (static target)
        target_distance=(750.0, 2500.0),   # 1w6ts Mimic band (consistent with grid distances)
        weapon_category="SemiAuto",
        time_between_shots=0.1,
        damage_per_shot=1.0,
        score_per_kill=10.0,
        score_to_win=1.0,          # no-finish timed-run notation (discipline 11)
        score_mult_accuracy=True,  # kill10×accuracy: prices landing quality
        timelimit=60.0,
        space_tier="wide",         # wide distribution = long-flick-chain syllabus (span 1840 > 1500)
        bot_instances=6,           # 1w6ts AddedBots 6-target form
        game_tag="Mouse Control",
        aim_type_tag="Clicking",
        aim_sub_type_tag="Precision",
        description=(
            "Aiming Cookie R3.6 spatial fork · wide distribution: span1840 long-flick chains + kill10×accuracy + one-shot kill. "
            "Source: generation-rules v0.3 R3.6 (C22/1w6ts form)"
        ),
        expected_semantics="static_clicking",
    )


def forge_R4_1(difficulty_tier: int = 1) -> ForgePrescription:
    """R4.1 pure fingertip scenario (slow drift + multi-hit kills + limited ammo with post-kill refund).

    Source: generation-rules v0.3 G4/R4.1 [confirmed chain C123/XN42 Floating Heads Timing
    400%]. LR 10-10 one-way slow drift + v300/a100000 instant stop-and-go + r20/hp36 multi-hit kills +
    mag3+AmmoReloadedOnKill=3 (the real ammo-refund-on-kill key) — the scoring structure forces a micro-adjustment window to exist.
    Spatial distribution uses a narrow grid per the R4.5 discipline (micro-adjustment scenarios default to a narrow-distribution form, the Reactive Flick
    dist 0/0 form); kill scoring uses the minimum kill1.
    """
    return ForgePrescription(
        name=RULE_LABELS["R4.1"][1],
        rule_id="R4.1",
        domain="Micro Adjust",
        difficulty_tier=difficulty_tier,
        target_radius=20.0,
        target_shape="Spheroid",
        target_height=40.0,
        target_max_health=36.0,
        target_max_speed=300.0,
        target_acceleration=100000.0,
        lr_time_change=_lr_ladder((10.0, 10.0), difficulty_tier),
        target_distance=(0.0, 0.0),   # narrow-grid form: target spots come entirely from the spawn grid (same as Reactive Flick)
        weapon_category="SemiAuto",
        time_between_shots=0.1,
        damage_per_shot=1.0,
        magazine_max=3,
        ammo_reloaded_on_kill=3,
        score_per_kill=1.0,
        timelimit=60.0,
        space_tier="narrow",          # narrow cluster span 240 < 500 (R4.5 discipline)
        game_tag="Mouse Control",
        aim_type_tag="Clicking",
        aim_sub_type_tag="Micro Adjust",
        description=(
            "Aiming Cookie R4.1 pure fingertip scenario: LR10-10 slow drift + r20/hp36 multi-hit kills + mag3 with refund 3 per kill. "
            "Source: generation-rules v0.3 R4.1 (C123 FHT form)"
        ),
        expected_semantics="dynamic_clicking",
    )


def forge_R9_3(difficulty_tier: int = 1) -> ForgePrescription:
    """R9.3 regen-pressure output density (sustained pricing).

    Source: generation-rules v0.3 G9/R9.3 [confirmed key values C81/KL20/KL46; the original manual's 0.3s typo
    has been corrected]. Real key values: HealthRegenDelay=0.03s + HealthRegenPerSec=62.5/s +
    hp55/r27.5 (domiSwitch Easy) — when regen outpaces single-shot damage, hits must be continuous.
    Movement/scoring skeleton unspecified → standard tracking type (v700 + ScorePerDamage3+Win1000 +
    full-auto laser), LR ladder with the same syntax as R1.1.
    """
    return ForgePrescription(
        name=RULE_LABELS["R9.3"][1],
        rule_id="R9.3",
        domain="Pressure & Pacing",
        difficulty_tier=difficulty_tier,
        target_radius=27.5,
        target_shape="Spheroid",
        target_height=55.0,
        target_max_health=55.0,
        target_max_speed=700.0,
        target_acceleration=9000.0,
        target_health_regen_per_sec=62.5,
        target_health_regen_delay=0.03,
        lr_time_change=_lr_ladder((0.4, 0.8), difficulty_tier),
        target_distance=(750.0, 2500.0),
        weapon_category="FullyAuto",
        time_between_shots=0.01,
        damage_per_shot=1.0,
        score_per_damage=3.0,
        score_to_win=1000.0,
        timelimit=60.0,
        space_tier="none",
        game_tag="Tracking",
        aim_type_tag="Tracking",
        aim_sub_type_tag="Reactivity",
        description=(
            "Aiming Cookie R9.3 regen pressures output: hp55 + regen 0.03s/62.5 per second (real key values; "
            "the original manual's 0.3s was a typo); any pause shows a regen gap. Source: generation-rules v0.3 R9.3"
        ),
        expected_semantics="continuous_tracking",
    )


def forge_R8_3(difficulty_tier: int = 1) -> ForgePrescription:
    """R8.3 survival-type scoring (reactive-tracking foundation).

    Source: generation-rules v0.3 G8/R8.3 [confirmed chain KL12/C60 Ground Plaza
    ScorePerTime; tier stats time×1+Win1000]. ScorePerTime=1.0+ScoreToWin=1000+
    invincible multi-bot targets — leaving = scoring stops immediately; tests "sustained contact".
    Movement/target parameters use the tracking mid-speed base tier of the Ground Plaza form; 3 bots on screen
    (multiple bots = the gaze-allocation variation slot, D6 addendum); space uses a medium grid.
    """
    return ForgePrescription(
        name=RULE_LABELS["R8.3"][1],
        rule_id="R8.3",
        domain="Target Reading",
        difficulty_tier=difficulty_tier,
        target_radius=45.0,
        target_shape="Spheroid",
        target_height=90.0,
        target_max_health=300.0,   # invincible target; health takes no part in scoring
        target_max_speed=1100.0,
        target_acceleration=9000.0,
        lr_time_change=_lr_ladder((0.4, 0.8), difficulty_tier),
        target_distance=(750.0, 2500.0),
        weapon_category="FullyAuto",
        time_between_shots=0.01,
        damage_per_shot=1.0,
        score_per_time=1.0,
        score_to_win=1000.0,
        invincible_bots=True,
        timelimit=60.0,
        space_tier="medium",
        bot_instances=3,
        game_tag="Tracking",
        aim_type_tag="Tracking",
        aim_sub_type_tag="Reactivity",
        description=(
            "Aiming Cookie R8.3 survival-type scoring: ScorePerTime1.0 + Win1000 + invincible targets; "
            "leaving = scoring stops. Source: generation-rules v0.3 R8.3 (Ground Plaza form)"
        ),
        expected_semantics="continuous_tracking",
    )


def forge_R9_5(difficulty_tier: int = 1, target_duration_s: float = 19.0) -> ForgePrescription:
    """R9.5 gauntlet timer (negative regen = fixed-duration targets; new in v0.3).

    Source: generation-rules v0.3 G9/R9.5 [official text: Voltaic S5 blog §1.8 —
    "the duration of each target is fixed, with the target's health decaying
    automatically and the player being scored on the number of hits … not have
    any filler targets"] + [cross-check: the VT PGT Novice S5 .sce original verified key by key
    (intent-crosscheck §1.1 #8)].
    Mechanism: HealthRegenPerSec=-100 (negative regen = timer) × MaxHealth=100×target_duration_s
    → each target's lifetime = the configurable target_duration_s (official Novice tier 1900÷100 = exactly 19s);
    ScorePerHit=1.0 scores per hit; respawn 1.48s for sequence continuation.
    Target behavior from PGT Bounce 1: r32/v800/a900/fixed JV1750/grav1.0/LR3–4/jumpF1.0/
    dist1300–2000; the LR ladder progresses -0.1s per tier from this base tier.
    The S5 baseline FOV header (103–140 Clamped Horizontal) is on by default (discipline 19);
    sequential single live target → collision stays false (discipline 22 on-screen/sequence split).
    """
    if target_duration_s <= 0:
        raise ForgeError(f"Per-target lifetime must be >0, got {target_duration_s}")
    regen = -100.0
    return ForgePrescription(
        name=RULE_LABELS["R9.5"][1],
        rule_id="R9.5",
        domain="Pressure & Pacing",
        difficulty_tier=difficulty_tier,
        target_radius=32.0,        # PGT Bounce 1 (smaller than Aether/Ground in the same layer, supporting "small goats")
        target_shape="Spheroid",
        target_height=64.0,
        target_max_health=round(abs(regen) * target_duration_s, 4),   # duration = health ÷ |regen|
        target_max_speed=800.0,
        target_acceleration=900.0,
        target_gravity=1.0,
        target_jump_velocity=1750.0,                                   # fixed JV tier (min=max)
        target_health_regen_per_sec=regen,
        target_health_regen_delay=0.0,
        target_respawn=(1.48, 1.48),   # PGT original key: sequence continuation rhythm
        lr_time_change=_lr_ladder((3.0, 4.0), difficulty_tier),        # PGT Long Strafes Jumping
        jump_frequency=1.0,
        target_distance=(1300.0, 2000.0),
        weapon_category="FullyAuto",
        time_between_shots=0.01,
        damage_per_shot=1.0,
        score_per_hit=1.0,         # score per hit (hit count = the only scoring path)
        score_to_win=1.0,          # no-finish timed-run notation (discipline 11)
        timelimit=60.0,
        lock_fov_s5=True,          # S5 baseline FOV header (discipline 19, official text §1.2)
        space_tier="none",         # PGT target spots come from the map json; on the forge side the distribution axis is carried by dist (D6)
        game_tag="Tracking",
        aim_type_tag="Tracking",
        aim_sub_type_tag="Precision",
        description=(
            f"Aiming Cookie R9.5 gauntlet timer Tier A{difficulty_tier}: negative regen -100/s × "
            f"health {round(abs(regen) * target_duration_s, 4)} = {target_duration_s}s per target, "
            "ScorePerHit scores per hit. Source: generation-rules v0.3 R9.5 "
            "(official text S5 blog §1.8 + PGT S5 fingerprint value by value)"
        ),
        expected_semantics="continuous_tracking",
    )


def forge_R4_1_IR(difficulty_tier: int = 1) -> ForgePrescription:
    """R4.1-IR improved reload (the official advanced form of R4.1's ammo economy; placeholder for the three-key group).

    Source: generation-rules v0.3 discipline 10 (ammo-economy three-key distinction) + [official text:
    Voltaic S5 blog §1.1——"you start with 100 ammo in a clip … it costs 30
    ammo to shoot, and a hit refunds 37 ammo … at least two consecutive misses
    is always required to trigger a reload" (VT ww5t Intermediate S5)].
    Three ammo keys = official values: MagazineMax=100 / AmmoPerShot=30 / AmmoReloadedOnKill=37
    (refund > cost). **Improved reload only takes effect with MagazineMax>0** — with mag=0, AmmoPerShot/
    AmmoReloadedOnKill are a dormant pair (the S5 Pasu/Pentashot trap; discipline 10 methodology warning).
    Carrier = ww5t-type static clicking (wide wall, 5 targets on screen, §1.7 multi-target collision off); ScoreMultAccuracy
    stays false — the official statement says improved reload and square-root accuracy scoring are mutually exclusive (§1.1).
    Non-ammo parameters (r50/clicking p50, hp1 one-shot kill, kill10) are 1w6ts-family skeleton tiers,
    to be backfilled once the S5 ww5t file is obtained (intent-crosscheck ruling case #5).
    """
    return ForgePrescription(
        name=RULE_LABELS["R4.1-IR"][1],
        rule_id="R4.1-IR",
        domain="Static Positioning",
        difficulty_tier=difficulty_tier,
        target_radius=50.0,        # clicking target p50 (D3); ww5t "small to medium" pending real-value backfill
        target_shape="Spheroid",
        target_height=100.0,
        target_max_health=1.0,     # one-shot-kill tier (discipline 8: hp1 paired with dmg1)
        target_max_speed=0.0,
        target_acceleration=0.0,
        lr_time_change=_lr_ladder((0.2, 0.5), difficulty_tier),   # inert (static target)
        target_distance=(750.0, 2500.0),
        weapon_category="SemiAuto",
        time_between_shots=0.1,
        damage_per_shot=1.0,
        magazine_max=100,          # official clip value (blog §1.1)
        ammo_per_shot=30,          # a miss nets -30%
        ammo_reloaded_on_kill=37,  # a hit nets +7% back (refund > cost)
        score_per_kill=10.0,
        score_to_win=1.0,
        score_mult_accuracy=False, # improved reload and square-root scoring are mutually exclusive (blog §1.1)
        timelimit=60.0,
        lock_fov_s5=True,          # S5 baseline family 6/6 locked to 103–140 (discipline 19, official source)
        disable_character_collision=True,   # 5 targets on screen → collision off (discipline 22, blog §1.7)
        space_tier="wide",         # ww5t wide wall (span>1500 long-flick-chain tier)
        bot_instances=5,
        game_tag="Mouse Control",
        aim_type_tag="Clicking",
        aim_sub_type_tag="Speed",
        description=(
            "Aiming Cookie R4.1-IR improved reload: mag100/cost30/refund37 (at least two misses before a reload), "
            "wide wall with 5 targets and collision off. Source: generation-rules v0.3 discipline 10 "
            "(official text S5 blog §1.1 + §1.7)"
        ),
        expected_semantics="static_clicking",
    )


#: Rule ID → preset factory
FORGE_PRESETS: dict[str, Callable[..., ForgePrescription]] = {
    "R1.1": forge_R1_1,
    "R2.1": forge_R2_1,
    "R3.6": forge_R3_6,
    "R4.1": forge_R4_1,
    "R9.3": forge_R9_3,
    "R8.3": forge_R8_3,
    "R9.5": forge_R9_5,
    "R4.1-IR": forge_R4_1_IR,
}

__all__ = [
    "FORGE_SCHEMA_VERSION",
    "AC_PREFIX",
    "DEFAULT_LR_STEP_PER_TIER",
    "LR_FLOOR",
    "ForgeError",
    "ForgePrescription",
    "ForgeWriteError",
    "SelfCheckError",
    "FORGE_PRESETS",
    "RULE_LABELS",
    "forge_sce_text",
    "forge_sce_text_checked",
    "self_check",
    "naming_scheme",
    "naming_candidates",
    "forge_and_write",
    "forge_R1_1",
    "forge_R2_1",
    "forge_R3_6",
    "forge_R4_1",
    "forge_R9_3",
    "forge_R8_3",
    "forge_R9_5",
    "forge_R4_1_IR",
]
