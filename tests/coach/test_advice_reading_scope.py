"""Work order ⑤ acceptance check: reverse_ratio branch driven by the scenario-reading reading tier (reading_scope).

Audit target (.zcode/route-mining/coach-chain-audit-tilefrenzy.md section 5):
A Tile Frenzy (speed-throughput click scenario) round: hit 95.5%, ~0.29s/kill, ending reverse correction on
2/5 flicks. After the fix, advice must affirm throughput and give a rhythm/beat pacing direction, and settle-type prescriptions
must be gone entirely; under precision-scenario semantics (1w6ts extra small type) existing interpretations remain usable (conditional branch,
not a global ban).

The descriptor is built from a synthetic .sce with sce_reading.build_scenario_reading_descriptor,
ensuring the acceptance check uses a real descriptor shape rather than a hand-assembled dict.
"""
from __future__ import annotations

import pytest

from kovaak_tracker.advice import advise
from kovaak_tracker.coach import mapping_rules
from kovaak_tracker.coach.report import build_report
from kovaak_tracker.advice_tracking import build_tracking_candidate_advice
from kovaak_tracker.sce_reading import (
    READING_SCOPE_GENERIC,
    READING_SCOPE_PRECISION_TERMINAL,
    READING_SCOPE_SPEED_THROUGHPUT,
    build_scenario_reading_descriptor,
    reading_scope,
)

# Section 5 audit acceptance signature: high hit rate + fast pace + ending reverse-correction pattern.
_TILE_FRENZY_SUMMARY = {
    "reverse_ratio": {"med": 0.40},   # 2/5 flick pattern → share of reverse-acceleration frames in deceleration phase
    "decel_frac": {"med": 0.45},      # speed scenarios have short deceleration phases
}

_SETTLE_WORDS = ("settle", "stop and hold", "stop the mouse dead", "come to rest", "confirm before clicking", "settled")


def _tile_frenzy_sce() -> bytes:
    """Synthetic Tile Frenzy-shaped .sce: r100 tile-wall targets, one-shot kill, kills×accuracy scoring,
    semi-auto 0.1s, instant respawn (parameter skeleton from fingerprint library workshop/1352676992)."""
    return (
        "Name=Tile Frenzy\n"
        "PlayerCharacters=Player\n"
        "BotCharacters=tile.bot\n"
        "Timelimit=30.0\n"
        "AddedBots=tile.bot\n"
        "InvincibleBots=false\n"
        "Timescale=1.0\n"
        "TimeRefilledByKill=0.0\n"
        "ScoreToWin=1000.0\n"
        "ScorePerDamage=0.0\n"
        "ScorePerKill=1.0\n"
        "ScorePerTime=0.0\n"
        "ScoreLossPerDamageTaken=0.0\n"
        "ScoreLossPerMiss=0.0\n"
        "ScoreMultAccuracy=true\n"
        "\n"
        "[Bot Profile]\n"
        "Name=tile\n"
        "DodgeProfileNames=still\n"
        "CharacterProfile=tilechar\n"
        "\n"
        "[Dodge Profile]\n"
        "Name=still\n"
        "ToggleLeftRight=true\n"
        "MinLRTimeChange=0.2\n"
        "MaxLRTimeChange=0.5\n"
        "\n"
        "[Character Profile]\n"
        "Name=tilechar\n"
        "MaxHealth=1.0\n"
        "MaxSpeed=0.0\n"
        "MovementType=Base\n"
        "MainBBRadius=100.0\n"
        "MainBBType=Cuboid\n"
        "MinRespawnDelay=0.001\n"
        "\n"
        "[Character Profile]\n"
        "Name=Player\n"
        "MaxHealth=100.0\n"
        "WeaponProfileNames=pistol\n"
        "\n"
        "[Weapon Profile]\n"
        "Name=pistol\n"
        "Category=SemiAuto\n"
        "TimeBetweenShots=0.1\n"
        "MagazineMax=0.0\n"
        "DamagePerShot=25.0\n"
    ).encode("utf-8")


def _extra_small_sce() -> bytes:
    """Synthesize a 1w6ts extra small-shaped .sce: r8 micro targets (precision-aim domain)."""
    return (
        "Name=1wall 6targets extra small\n"
        "PlayerCharacters=Player\n"
        "BotCharacters=xs.bot\n"
        "Timelimit=60.0\n"
        "AddedBots=xs.bot\n"
        "InvincibleBots=false\n"
        "Timescale=1.0\n"
        "TimeRefilledByKill=0.0\n"
        "ScoreToWin=1000.0\n"
        "ScorePerDamage=0.0\n"
        "ScorePerKill=10.0\n"
        "ScorePerTime=0.0\n"
        "ScoreLossPerDamageTaken=0.0\n"
        "ScoreLossPerMiss=0.0\n"
        "ScoreMultAccuracy=true\n"
        "\n"
        "[Bot Profile]\n"
        "Name=xs\n"
        "DodgeProfileNames=still\n"
        "CharacterProfile=xschar\n"
        "\n"
        "[Dodge Profile]\n"
        "Name=still\n"
        "ToggleLeftRight=true\n"
        "MinLRTimeChange=0.2\n"
        "MaxLRTimeChange=0.5\n"
        "\n"
        "[Character Profile]\n"
        "Name=xschar\n"
        "MaxHealth=1.0\n"
        "MaxSpeed=0.0\n"
        "MovementType=Base\n"
        "MainBBRadius=8.0\n"
        "\n"
        "[Character Profile]\n"
        "Name=Player\n"
        "MaxHealth=100.0\n"
        "WeaponProfileNames=pistol\n"
        "\n"
        "[Weapon Profile]\n"
        "Name=pistol\n"
        "Category=SemiAuto\n"
        "TimeBetweenShots=0.01\n"
        "MagazineMax=0.0\n"
        "DamagePerShot=25.0\n"
    ).encode("utf-8")


@pytest.fixture(scope="module")
def tile_frenzy_reading() -> dict:
    descriptor = build_scenario_reading_descriptor(
        _tile_frenzy_sce(), display_name="Tile Frenzy",
    )
    assert descriptor["availability"] == "available"
    return descriptor


@pytest.fixture(scope="module")
def extra_small_reading() -> dict:
    descriptor = build_scenario_reading_descriptor(
        _extra_small_sce(), display_name="1wall 6targets extra small",
    )
    assert descriptor["availability"] == "available"
    return descriptor


def test_tile_frenzy_descriptor_is_speed_throughput(tile_frenzy_reading):
    """Speed-throughput semantics: static clicking + giant target (r100) → speed_throughput."""
    assert tile_frenzy_reading["training"]["semantics"] == "static_clicking"
    assert reading_scope(tile_frenzy_reading) == READING_SCOPE_SPEED_THROUGHPUT


def test_extra_small_descriptor_is_precision(extra_small_reading):
    """Precision-aim semantics: static clicking + micro target (r8) → precision_terminal (existing interpretation)."""
    assert "micro_adjust" in extra_small_reading["training"]["domains"]
    assert reading_scope(extra_small_reading) == READING_SCOPE_PRECISION_TERMINAL


def test_tile_frenzy_acceptance_speed_branch(tile_frenzy_reading):
    """Main acceptance-check case: under speed-throughput semantics, the interpretation is rewritten as pacing cost, prescription = metronome pacing +
    decisive speed-up, and settle-type prescriptions are completely absent."""
    findings = advise(
        _TILE_FRENZY_SUMMARY, None, None, "zh-CN",
        scenario_reading=tile_frenzy_reading,
    )
    reverse = [f for f in findings if f.signal == "reverse_ratio high"]
    assert len(reverse) == 1
    finding = reverse[0]
    # Interpretation direction: pacing-cost framing, not an under-control pathology
    assert "pacing cost" in finding.diagnosis
    assert "under-control pathology" in finding.diagnosis
    assert finding.plain_language_meaning == (
        "Small end-stage reverse corrections on a speed-throughput scenario are mostly the pacing cost of fast-but-controlled flicks"
    )
    # Prescription direction: metronome pacing + decisive speed-up
    domains = [p.scenario for p in finding.prescriptions]
    assert domains == ["pressure_pacing", "static_positioning"]
    assert "BPM" in finding.prescriptions[0].reason
    # Red line: settle-type wording completely absent
    for prescription in finding.prescriptions:
        for word in _SETTLE_WORDS:
            assert word not in prescription.reason
            assert word not in prescription.cue


def test_tile_frenzy_small_corrections_do_not_fire(tile_frenzy_reading):
    """Speed-throughput tier threshold branch: small corrections with 0.20 < reverse_ratio ≤ 0.35 = fast yet controlled,
    no longer trigger a reverse_ratio finding."""
    findings = advise(
        {"reverse_ratio": {"med": 0.25}}, None, None, "zh-CN",
        scenario_reading=tile_frenzy_reading,
    )
    assert all(f.signal != "reverse_ratio high" for f in findings)


def test_precision_semantics_keep_existing_judgment(extra_small_reading):
    """Reverse criterion (audit section 5, item 5): under precision-aim semantics the existing interpretation still applies -
    the same correction pattern still triggers reverse_ratio and keeps the ending-correction training direction
    (a conditional branch, not a global ban)."""
    findings = advise(
        _TILE_FRENZY_SUMMARY, None, None, "zh-CN",
        scenario_reading=extra_small_reading,
    )
    reverse = [f for f in findings if f.signal == "reverse_ratio high"]
    assert len(reverse) == 1
    finding = reverse[0]
    assert finding.diagnosis.startswith("40% of deceleration-phase frames re-accelerate in the opposite direction")
    assert any("Fold corrections into the deceleration" in p.reason for p in finding.prescriptions)


def test_generic_scope_without_descriptor_unchanged():
    """Legacy data without scenario reading / missing descriptor → existing interpretation byte-for-byte unchanged."""
    findings = advise(_TILE_FRENZY_SUMMARY, None, None, "zh-CN")
    assert reading_scope(None) == READING_SCOPE_GENERIC
    assert len(findings) == 1
    assert findings[0].plain_language_meaning == "Many reverse corrections appear at the end of the movement"


def test_unavailable_descriptor_unchanged():
    findings = advise(
        _TILE_FRENZY_SUMMARY, None, None, "zh-CN",
        scenario_reading={"availability": "unavailable", "reason": "sce_not_found"},
    )
    assert len(findings) == 1
    assert findings[0].diagnosis.startswith("40% of deceleration-phase frames re-accelerate in the opposite direction")


def test_engine_and_builtin_agree_under_speed_scope(tile_frenzy_reading):
    """The mapping engine and the built-in fallback produce deep-equal output under the speed tier (same apply_reading_scope)."""
    engine = mapping_rules.dispatch_static(
        _TILE_FRENZY_SUMMARY, scenario_reading=tile_frenzy_reading,
    )
    builtin = advise(
        _TILE_FRENZY_SUMMARY, None, None, "zh-CN",
        scenario_reading=tile_frenzy_reading,
    )
    assert engine == builtin


def test_apply_reading_scope_is_idempotent(tile_frenzy_reading):
    once = advise(
        _TILE_FRENZY_SUMMARY, None, None, "zh-CN",
        scenario_reading=tile_frenzy_reading,
    )
    from kovaak_tracker.advice import apply_reading_scope

    twice = apply_reading_scope(once, _TILE_FRENZY_SUMMARY, tile_frenzy_reading)
    assert [f.diagnosis for f in once] == [f.diagnosis for f in twice]
    assert [
        [(p.scenario, p.reason) for p in f.prescriptions] for f in once
    ] == [[(p.scenario, p.reason) for p in f.prescriptions] for f in twice]


def test_report_speed_branch_carries_pacing_prescriptions(tile_frenzy_reading):
    """report consumer side: in the speed tier, issue prescriptions still carry no settle phrasing after anchor expansion,
    and the metronome pacing prescription is present."""
    report = build_report(_TILE_FRENZY_SUMMARY, None, {
        "summary_type": "flicking",
        "scenario_reading": tile_frenzy_reading,
    })
    reverse_issues = [
        issue for issue in report.diagnosis.issues
        if issue.signal == "reverse_ratio high"
    ]
    assert len(reverse_issues) == 1
    joined = " ".join(
        f"{p.scenario} {p.reason} {p.cue or ''}"
        for p in reverse_issues[0].prescriptions
    )
    for word in _SETTLE_WORDS:
        assert word not in joined
    assert any("Metronome pacing" in p.reason for p in reverse_issues[0].prescriptions)
    # Anchor expansion: capability domain → scenario name + status annotation
    pacing = next(
        p for p in reverse_issues[0].prescriptions if "Metronome pacing" in p.reason
    )
    assert pacing.scenario == "Tile Frenzy"
    assert "speed_throughput" not in pacing.reason  # internal tier name must not leak
    assert "standard answer" in pacing.reason
    assert pacing.source_level == "coach_first_party"


def test_tracking_candidate_guard_under_speed_scope():
    """advice_tracking same-principle branch: under the speed-throughput tier, the 'reverse correction burden' candidate does not trigger."""
    analysis = {
        "metrics": {
            "continuous_tracking.correction_direction_reversal_count": {"value": 7.0},
            "continuous_tracking.target_relative_error_px": {"value": 8.0},
            "continuous_tracking.time_in_radius_ratio": {"value": 0.90},
        },
        "comparison": {
            "comparable": True,
            "baseline_metrics": {
                "continuous_tracking.correction_direction_reversal_count": 3.0,
                "continuous_tracking.target_relative_error_px": 8.0,
                "continuous_tracking.time_in_radius_ratio": 0.90,
            },
        },
        "processed_rows": [],
        "limitations": [],
    }
    speed_reading = {
        "availability": "available",
        "training": {"semantics": "static_clicking"},
        "parameter_facts": {"targets": [{"character": {"main_bb_radius": 100.0}}]},
    }
    generic = build_tracking_candidate_advice(analysis)
    assert any(c["signal"] == "correction burden high" for c in generic)
    guarded = build_tracking_candidate_advice(analysis, scenario_reading=speed_reading)
    assert all(c["signal"] != "correction burden high" for c in guarded)
