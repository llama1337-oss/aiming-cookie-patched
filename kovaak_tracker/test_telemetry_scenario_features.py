"""telemetry_scenario_features unit tests (synthetic sidecar fixtures, small and fast).

Every branch of the discrimination tree + feature computation units (churn filtering, dt dropping, wrap, official window mapping).
The sustained-fire target-switch branch is backed by real 0901 samples (TileFrenzy r3 flips, Controlsphere
does not flip; see the real-data cases at the end of the file); synthetic cases cover both sides of the thresholds and the attribution rules.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from kovaak_tracker.scenario_profiles import resolve_scenario_profile
from kovaak_tracker.telemetry_scenario_features import (
    SCENARIO_OBSERVED_PROFILE_SCHEMA_VERSION,
    WINDOW_FULL_ROUND,
    WINDOW_OFFICIAL,
    build_scenario_observed_profile,
    validate_scenario_observed_profile,
)

FOV = 103.0
RATE_HZ = 25.0
DT = 1.0 / RATE_HZ


def _write_jsonl(path: Path, records: list[dict]) -> None:
    path.write_text(
        "".join(json.dumps(record) + "\n" for record in records),
        encoding="utf-8",
    )


def _write_sidecar(
    round_dir: Path,
    *,
    views: list[dict],
    frames: list[dict],
    inputs: list[dict],
    bb_bots_radius: float | None = 60.0,
    s_epoch_of_t0: float | None = None,
) -> Path:
    round_dir.mkdir(parents=True, exist_ok=True)
    _write_jsonl(round_dir / "views_01.jsonl", views)
    _write_jsonl(round_dir / "round_01.jsonl", frames)
    _write_jsonl(round_dir / "inputs_01.jsonl", inputs)
    if bb_bots_radius is not None:
        (round_dir / "bb.json").write_text(json.dumps({
            "schema_version": "round_bb.v1",
            "challenges": [{
                "scenario": "synthetic",
                "rounds": [1],
                "window_t": [views[0]["t"], views[-1]["t"]],
                "bots": [{"character": {"bb": {"radius": bb_bots_radius}}}],
            }],
        }), encoding="utf-8")
    if s_epoch_of_t0 is not None:
        (round_dir / "merge_manifest.json").write_text(json.dumps({
            "schema_version": "round_merge.v1",
            "alignment": {
                "method": "synthetic",
                "s_epoch_of_t0": s_epoch_of_t0,
                "accepted": True,
            },
        }), encoding="utf-8")
    return round_dir


def _views(
    duration_s: float,
    *,
    yaw_at,
    pos=(0.0, 0.0, 0.0),
    pitch=0.0,
) -> list[dict]:
    """views stream of length duration_s at RATE_HZ; yaw_at(t) gives the yaw (degrees)."""
    out = []
    t = 0.0
    steps = int(duration_s * RATE_HZ) + 1
    for index in range(steps):
        t = round(index * DT, 4)
        out.append({
            "t": t,
            "pos": list(pos),
            "rot": [pitch, yaw_at(t), 0.0],
            "fov": FOV,
        })
    return out


def _frames_from_lives(lives: list[tuple[float, float, float, float, float, int]]) -> list[dict]:
    """lives: [(t_start, t_end, x, y, z, addr)] -> round frames (sampled at RATE_HZ)."""
    frames: list[dict] = []
    if not lives:
        return frames
    t0 = min(life[0] for life in lives)
    t1 = max(life[1] for life in lives)
    steps = int((t1 - t0) * RATE_HZ) + 1
    for index in range(steps):
        t = round(t0 + index * DT, 4)
        targets = [
            [addr, x, y, z]
            for start, end, x, y, z, addr in lives
            if start <= t <= end
        ]
        frames.append({"ev": "frame", "t": t, "targets": targets})
    return frames


def _inputs_from_clicks(clicks: list[float], hold_s: float = 0.05) -> list[dict]:
    records: list[dict] = []
    for click in clicks:
        records.append({"t": click, "dx": 0, "dy": 0, "btn": ["L_down"]})
        records.append({
            "t": round(click + hold_s, 4),
            "dx": 0, "dy": 0, "btn": ["L_up"],
        })
    records.sort(key=lambda item: item["t"])
    return records


def _static_target_lives(
    duration_s: float,
    *,
    count: int,
    dist: float,
    yaw_spread_deg: float = 0.0,
    radius_offsets=(0.0, 0.0, 0.0),
) -> list[tuple[float, float, float, float, float, int]]:
    """count stationary targets alive for the whole round (censored), spread evenly around yaw."""
    lives = []
    for index in range(count):
        yaw = 0.0 if count == 1 else (
            -yaw_spread_deg / 2.0 + yaw_spread_deg * index / (count - 1)
        )
        rad = math.radians(yaw)
        lives.append((
            0.0, duration_s,
            dist * math.cos(rad),
            dist * math.sin(rad),
            radius_offsets[2],
            1000 + index,
        ))
    return lives


_PROFILE_ONLY_ARGS = (
    "official_kills", "official_window_epoch_ms", "official_window_t",
    "official_scoring_penalizes_fire",
)


def _profile(tmp_path: Path, name: str, **kwargs) -> dict:
    """Write the sidecar + build the profile; official_* arguments are passed straight to build, not written to files."""
    profile_args = {
        key: kwargs.pop(key) for key in list(kwargs) if key in _PROFILE_ONLY_ARGS
    }
    round_dir = _write_sidecar(tmp_path / name, **kwargs)
    return build_scenario_observed_profile(round_dir, 1, **profile_args)


# ---------------------------------------------------------------- Discrimination-tree branches


def test_static_concurrent_grid(tmp_path):
    duration = 16.0
    clicks = [round(1.0 + 0.5 * i, 4) for i in range(30)]
    profile = _profile(
        tmp_path, "grid",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=6, dist=2000.0)),
        inputs=_inputs_from_clicks(clicks),
    )
    verdict = profile["verdict"]
    assert verdict["aim_family"] == "static_clicking"
    assert verdict["subdomains"] == []
    assert verdict["basis"] == "telemetry_observed_basis_concurrent_targets"
    assert verdict["target_motion"] == {"model": "static", "target_count_model": "concurrent"}
    # dist 2000 -> ang_radius ≈1.72°, falling outside the precision condition.
    assert profile["features"]["ang_radius_med"] > 1.0
    assert profile["features"]["alive_mean"] > 4.0


def test_static_precision_subdomain(tmp_path):
    duration = 16.0
    clicks = [round(1.0 + 0.5 * i, 4) for i in range(28)]
    profile = _profile(
        tmp_path, "precision",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=2, dist=4000.0)),
        inputs=_inputs_from_clicks(clicks),
    )
    verdict = profile["verdict"]
    assert verdict["aim_family"] == "static_clicking"
    assert verdict["subdomains"] == ["precision"]
    assert verdict["basis"] == "telemetry_observed_basis_precision_static"


def test_dynamic_moving_target(tmp_path):
    duration = 16.0
    clicks = [round(1.0 + 0.5 * i, 4) for i in range(28)]

    def yaw_at(t: float) -> float:
        phase = (t % 4.0) / 4.0
        return 20.0 * math.sin(2.0 * math.pi * phase)

    # The target moves continuously in the y direction at ~300cm/s (amplitude 200cm, a sin segment near a 4s period),
    # in phase with the crosshair, so the error stays small.
    def target_y(t: float) -> float:
        return 4000.0 * math.tan(math.radians(yaw_at(t)))

    lives = [(0.0, duration, 4000.0, 0.0, 0.0, 7)]
    frames = []
    steps = int(duration * RATE_HZ) + 1
    for index in range(steps):
        t = round(index * DT, 4)
        frames.append({
            "ev": "frame", "t": t,
            "targets": [[7, 4000.0, target_y(t), 0.0]],
        })
    profile = _profile(
        tmp_path, "dynamic",
        views=_views(duration, yaw_at=yaw_at),
        frames=frames,
        inputs=_inputs_from_clicks(clicks),
    )
    del lives
    verdict = profile["verdict"]
    assert verdict["aim_family"] == "dynamic_clicking"
    assert verdict["basis"] == "telemetry_observed_basis_target_motion_share"
    assert profile["features"]["moving_time_share"] > 0.5
    assert profile["features"]["alive_mean"] <= 4.0


def test_tracking_sustained_hold_zero_kill_variant(tmp_path):
    duration = 16.0
    # Slowly strafing target + held for the whole round (one L_down, no L_up → censored at the window end).
    def yaw_at(t: float) -> float:
        return 5.0 * math.sin(2.0 * math.pi * t / 8.0)

    frames = []
    steps = int(duration * RATE_HZ) + 1
    for index in range(steps):
        t = round(index * DT, 4)
        y = 4000.0 * math.tan(math.radians(yaw_at(t)))
        frames.append({"ev": "frame", "t": t, "targets": [[9, 4000.0, y, 0.0]]})
    profile = _profile(
        tmp_path, "tracking",
        views=_views(duration, yaw_at=yaw_at),
        frames=frames,
        inputs=[{"t": 0.2, "dx": 0, "dy": 0, "btn": ["L_down"]}],
        bb_bots_radius=30.0,
    )
    verdict = profile["verdict"]
    assert verdict["aim_family"] == "continuous_tracking"
    assert verdict["zero_kill_variant"] is True
    assert profile["official_kills"] is None
    assert profile["features"]["hold_frac"] > 0.6


def test_heldfire_switch_by_kill_rate(tmp_path):
    """① Sustained fire + official kill rate >=0.2/s → target switching (main signature, validated on 0901 TileFrenzy)."""
    duration = 16.0
    # Held for the whole round (censored at the window end) + 4 stationary targets disappearing in sequence; official window 16s, kills=4
    # → 0.25/s.
    lives = [
        (round(2.0 + 2.5 * index, 4), round(4.0 + 2.5 * index, 4), 2000.0, 0.0, 0.0, 300 + index)
        for index in range(4)
    ]
    profile = _profile(
        tmp_path, "heldfire_switch_kr",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(lives),
        inputs=[{"t": 0.2, "dx": 0, "dy": 0, "btn": ["L_down"]}],
        official_window_t=(0.0, duration),
        official_kills=4,
    )
    verdict = profile["verdict"]
    assert profile["features"]["hold_frac"] > 0.6
    assert verdict["aim_family"] == "target_switching"
    assert verdict["basis"] == "telemetry_observed_basis_heldfire_switch_by_kill_rate"
    assert verdict["basis_values"] == {"official_kill_rate_per_s": 0.25}
    assert verdict["target_motion"] == {"model": "unknown", "target_count_model": "sequential"}
    assert verdict["zero_kill_variant"] is False
    assert validate_scenario_observed_profile(profile) is not None


def test_heldfire_zero_kill_rate_stays_tracking(tmp_path):
    """② Sustained fire + official kill rate 0 → still tracking (no regression of the invincible variant)."""
    duration = 16.0
    lives = [
        (round(2.0 + 2.5 * index, 4), round(4.0 + 2.5 * index, 4), 2000.0, 0.0, 0.0, 300 + index)
        for index in range(4)
    ]
    profile = _profile(
        tmp_path, "heldfire_kr0",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(lives),
        inputs=[{"t": 0.2, "dx": 0, "dy": 0, "btn": ["L_down"]}],
        official_window_t=(0.0, duration),
        official_kills=0,
    )
    verdict = profile["verdict"]
    assert verdict["aim_family"] == "continuous_tracking"
    assert verdict["basis"] == "telemetry_observed_basis_sustained_hold_or_slow_fire"
    assert verdict["zero_kill_variant"] is True


def test_heldfire_switch_by_err_sawtooth_fallback(tmp_path):
    """③ Sustained fire + official kill rate missing + error-spike rate >=0.3/s → target switching (fallback signature)."""
    duration = 12.0
    # The crosshair sticks to the target (error ≈0) and every 2s swings away >15° for 0.2s before coming back: 4 excursions
    # / 12s = 0.333/s. official_window missing → kill rate None, only the spike fallback runs.
    swings = (2.0, 4.0, 6.0, 8.0)

    def yaw_at(t: float) -> float:
        return 30.0 if any(start <= t < start + 0.2 for start in swings) else 0.0

    profile = _profile(
        tmp_path, "heldfire_sawtooth",
        views=_views(duration, yaw_at=yaw_at),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
        inputs=[{"t": 0.2, "dx": 0, "dy": 0, "btn": ["L_down"]}],
    )
    features = profile["features"]
    assert features["err_spike_rate_per_s"] == pytest.approx(4 / 12.0, abs=0.01)
    verdict = profile["verdict"]
    assert verdict["aim_family"] == "target_switching"
    assert verdict["basis"] == "telemetry_observed_basis_heldfire_switch_by_err_sawtooth"
    assert verdict["basis_values"]["err_spike_rate_per_s"] == pytest.approx(0.3333, abs=0.001)
    assert verdict["target_motion"]["target_count_model"] == "sequential"
    assert validate_scenario_observed_profile(profile) is not None


def test_flick_speed_via_click_error(tmp_path):
    duration = 16.0
    # Two targets 30° apart; at click time the crosshair rests right in the middle (error ~15° to either target) — the flick signature.
    clicks = [round(1.0 + 0.45 * i, 4) for i in range(30)]
    profile = _profile(
        tmp_path, "flick",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=2, dist=3000.0, yaw_spread_deg=30.0)),
        inputs=_inputs_from_clicks(clicks),
        bb_bots_radius=40.0,
    )
    verdict = profile["verdict"]
    assert verdict["aim_family"] == "static_clicking"
    assert verdict["subdomains"] == ["speed"]
    assert verdict["basis"] == "telemetry_observed_basis_flick_speed"
    assert profile["features"]["err_at_click_p50"] > 2.0


def test_flick_speed_via_rest_error_and_irregular_rhythm(tmp_path):
    """The task's original-condition path: err_p10>3° and inter_click_cv>0.6 (already on target when clicking)."""
    duration = 16.0
    # Scattered rhythm: intervals alternating 0.2/0.5/1.3 → cv clearly >0.6; the resting position sits >3° beside the target.
    intervals = [0.2, 0.5, 1.3] * 7
    clicks = []
    t = 1.0
    for interval in intervals:
        clicks.append(round(t, 4))
        t += interval
    profile = _profile(
        tmp_path, "flick_rest",
        views=_views(duration, yaw_at=lambda t: 8.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=3000.0)),
        inputs=_inputs_from_clicks(clicks),
        bb_bots_radius=40.0,
    )
    verdict = profile["verdict"]
    assert profile["features"]["inter_click_cv"] > 0.6
    assert profile["features"]["err_p10"] > 3.0
    assert verdict["aim_family"] == "static_clicking"
    assert verdict["subdomains"] == ["speed"]


def test_bearing_delta_feature_kept_but_no_branch(tmp_path):
    """⑤ bearing_delta>60° no longer triggers target switching: branch 6 has been removed (0901 measured the signature pointing the wrong way).

    The feature itself stays in the bundle (diagnostic value); this synthetic scenario (alternating ±40° bearings, bearing_delta
    far above the old 60° threshold) hits no branch in the new tree → verdict None.
    """
    duration = 12.0
    lives = []
    click_targets = []
    slot = 3.0
    for index in range(3):
        yaw = 40.0 if index % 2 == 0 else -40.0
        rad = math.radians(yaw)
        start = round(index * slot + 0.5, 4)
        end = round(start + slot - 0.5, 4)
        lives.append((start, end, 1500.0 * math.cos(rad), 1500.0 * math.sin(rad), 0.0, 500 + index))
        click_targets.append((start + slot - 0.9, yaw))
    # 3 clicks per life (to avoid wrongly entering the sustained-fire branch with cpm<30); the crosshair keeps sticking to the currently
    # living target (error ≈0), ensuring that in the old tree only the bearing signal could hit that branch.
    inputs = []
    for (t, _yaw) in click_targets:
        for shot in range(3):
            click = round(t + shot * 0.25, 4)
            inputs.append({"t": click, "dx": 0, "dy": 0, "btn": ["L_down"]})
            inputs.append({"t": round(click + 0.05, 4), "dx": 0, "dy": 0, "btn": ["L_up"]})
    inputs.sort(key=lambda item: item["t"])

    # The crosshair follows the currently living target (sticking to the ±40° bearings segment by segment).
    def yaw_at(t: float) -> float:
        current = 0.0
        for index, (start, end, _x, _y, _z, _addr) in enumerate(lives):
            if start <= t <= end:
                return 40.0 if index % 2 == 0 else -40.0
            if t >= end:
                current = 40.0 if index % 2 == 0 else -40.0
        return current

    profile = _profile(
        tmp_path, "switching",
        views=_views(duration, yaw_at=yaw_at),
        frames=_frames_from_lives(lives),
        inputs=inputs,
        bb_bots_radius=50.0,
    )
    assert profile["features"]["bearing_delta_at_kill_med"] > 60.0
    assert profile["verdict"] is None


def test_reclick_thick_target(tmp_path):
    """High-HP target: 3 shots per kill, already on target when clicking → reclick."""
    duration = 16.0
    lives = []
    clicks = []
    t = 0.5
    kill_index = 0
    while t < duration - 1.0:
        # One 1.5s life with 3 clicks during it (every shot aimed at the target); the life dies partway through.
        life_end = round(t + 1.2, 4)
        lives.append((t, life_end, 1500.0, 0.0, 0.0, 800 + kill_index))
        for shot in range(3):
            clicks.append(round(t + 0.2 + shot * 0.3, 4))
        t = round(life_end + 0.3, 4)
        kill_index += 1
    profile = _profile(
        tmp_path, "reclick",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(lives),
        inputs=_inputs_from_clicks(clicks, hold_s=0.04),
        official_kills=len(lives),
    )
    verdict = profile["verdict"]
    assert profile["features"]["clicks_per_kill"] > 1.5
    assert profile["features"]["err_at_click_p50"] < 1.0
    assert verdict["aim_family"] == "dynamic_clicking"
    assert verdict["subdomains"] == ["control"]
    assert verdict["basis"] == "telemetry_observed_basis_reclick_thick_target"


def test_no_branch_match_returns_none_and_waterfall_falls_through(tmp_path):
    duration = 16.0
    clicks = [round(1.0 + 0.5 * i, 4) for i in range(20)]
    profile = _profile(
        tmp_path, "undecided",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=2, dist=2000.0)),
        inputs=_inputs_from_clicks(clicks),
    )
    # Official kills missing → clicks_per_kill absent; 2 targets at dist 2000: the concurrency grid does not trigger
    # (alive=2), precision does not trigger (dist<3000), no motion, error centered (crosshair on the target,
    # error ~0 → neither speed nor reclick triggers, cpk absent) → no branch hit.
    profile["features"]["err_at_click_p50"] = 1.5
    assert profile["verdict"] is None
    resolution = resolve_scenario_profile(
        "unreviewed-hash", display_name="Mega Target Grader", observed_profile=profile,
    )
    assert resolution["classification_source"] == "name_heuristic"


# ---------------------------------------------------------------- Feature units


def test_churn_filter_excludes_short_lives_from_alive_mean(tmp_path):
    duration = 10.0
    base = _static_target_lives(duration, count=1, dist=2000.0)
    views = _views(duration, yaw_at=lambda t: 0.0)
    frames = _frames_from_lives(base)
    # Scenario-spawned objects: 0.1s flashes (<200ms) must be removed by churn filtering.
    frames += [
        {"ev": "frame", "t": round(5.0 + index * DT, 4), "targets": [[99, 2000.0, 0.0, 0.0]]}
        for index in range(2)
    ]
    frames.sort(key=lambda item: item["t"])
    profile = _profile(
        tmp_path, "churn", views=views, frames=frames,
        inputs=_inputs_from_clicks([2.0, 4.0]),
    )
    assert profile["features"]["alive_mean"] == pytest.approx(1.0, abs=0.01)


def test_omega_drops_samples_with_dt_above_limit(tmp_path):
    # yaw stays 0 for t<1 and jumps to 30° at t=1.5 (views gap of 0.5s > the 0.2s limit),
    # then turns slowly at 5°/s. If the jump were not dropped, omega_p99 would be pushed up by 60°/s.
    views = []
    for index in range(25):
        views.append({"t": round(index * DT, 4), "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": FOV})
    for index in range(38, 63):
        t = round(index * DT, 4)
        yaw = 30.0 + 5.0 * (t - 1.52)
        views.append({"t": t, "pos": [0.0, 0.0, 0.0], "rot": [0.0, yaw, 0.0], "fov": FOV})
    frames = _frames_from_lives(_static_target_lives(2.6, count=1, dist=4000.0))
    profile = _profile(
        tmp_path, "dt_drop", views=views, frames=frames, inputs=[],
    )
    assert profile["features"]["omega_p99"] < 10.0


def test_omega_frac_absent_when_every_gap_exceeds_dt_limit(tmp_path):
    # Every gap between adjacent views exceeds 0.2s: omegas is empty, omega_frac_20_200 is None
    # (absent semantics), and it must not crash the whole round with ZeroDivisionError.
    views = [
        {"t": t, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": FOV}
        for t in (0.0, 0.5, 1.0)
    ]
    frames = _frames_from_lives(_static_target_lives(1.2, count=1, dist=4000.0))
    profile = _profile(
        tmp_path, "omega_frac_sparse", views=views, frames=frames, inputs=[],
    )
    assert profile["features"]["omega_frac_20_200"] is None
    assert profile["features"]["omega_p99"] is None


def test_yaw_wrap_keeps_small_omega_and_no_false_flip(tmp_path):
    # yaw 179.9 → -179.9 (the actual difference after wrap ±180 is 0.2°).
    views = [
        {"t": 0.0, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 179.9, 0.0], "fov": FOV},
        {"t": 0.04, "pos": [0.0, 0.0, 0.0], "rot": [0.0, -179.9, 0.0], "fov": FOV},
        {"t": 0.08, "pos": [0.0, 0.0, 0.0], "rot": [0.0, -179.7, 0.0], "fov": FOV},
    ]
    frames = _frames_from_lives([(0.0, 0.1, 4000.0, 0.0, 0.0, 3)])
    profile = _profile(
        tmp_path, "wrap", views=views,
        frames=frames, inputs=[],
        bb_bots_radius=None,
    )
    features = profile["features"]
    assert features["omega_p99"] < 10.0
    assert features["dir_flips_per_s"] == 0.0


def test_official_window_epoch_mapping_and_clipping(tmp_path):
    duration = 20.0
    clicks = [1.0] + [round(6.0 + 0.5 * i, 4) for i in range(20)]
    round_dir = _write_sidecar(
        tmp_path / "window",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
        inputs=_inputs_from_clicks(clicks),
        s_epoch_of_t0=1_000_000.0,
    )
    profile = build_scenario_observed_profile(
        round_dir, 1,
        official_window_epoch_ms=(1_000_003_000, 1_000_013_000),
        official_kills=10,
    )
    assert profile["window"]["kind"] == WINDOW_OFFICIAL
    assert profile["window"]["t_start"] == pytest.approx(3.0, abs=0.01)
    assert profile["window"]["t_end"] == pytest.approx(13.0, abs=0.01)
    # Clicks outside the window are not counted: 15 clicks within 6.0..13.0.
    assert profile["features"]["clicks_per_min"] == pytest.approx(15 / (10.0 / 60.0), rel=0.01)
    assert profile["features"]["clicks_per_kill"] == pytest.approx(1.5, rel=0.01)


def test_official_window_absent_falls_back_to_full_round(tmp_path):
    duration = 10.0
    profile = _profile(
        tmp_path, "fallback",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
        inputs=_inputs_from_clicks([2.0, 4.0, 6.0]),
    )
    assert profile["window"]["kind"] == WINDOW_FULL_ROUND
    assert "observed_window_full_round_fallback" in profile["limitations"]


def test_official_window_too_short_falls_back(tmp_path):
    duration = 10.0
    round_dir = _write_sidecar(
        tmp_path / "short",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
        inputs=_inputs_from_clicks([2.0, 4.0]),
        s_epoch_of_t0=1_000_000.0,
    )
    profile = build_scenario_observed_profile(
        round_dir, 1,
        official_window_epoch_ms=(1_000_001_000, 1_000_003_000),  # 2s < 5s lower bound
    )
    assert profile["window"]["kind"] == WINDOW_FULL_ROUND


def test_bb_absent_geometry_absent_no_fallback(tmp_path):
    duration = 10.0
    profile = _profile(
        tmp_path, "nobb",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
        inputs=_inputs_from_clicks([2.0, 4.0]),
        bb_bots_radius=None,
    )
    features = profile["features"]
    assert features["ang_radius_med"] is None
    assert features["dist_med"] is None
    assert "observed_bb_absent_geometry_features_absent" in profile["limitations"]
    # With geometry missing the precision branch cannot possibly hit.
    assert profile["verdict"] is None or profile["verdict"]["subdomains"] != ["precision"]


def test_hold_frac_mean_hold_and_cpm(tmp_path):
    duration = 10.0
    profile = _profile(
        tmp_path, "holds",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
        inputs=_inputs_from_clicks([2.0, 2.6, 5.0], hold_s=0.1),
    )
    features = profile["features"]
    assert features["hold_frac"] == pytest.approx(0.03, abs=0.001)  # 3×0.1s / 10s
    assert features["mean_hold_ms"] == pytest.approx(100.0, abs=0.5)
    assert features["clicks_per_min"] == pytest.approx(3 / (10.0 / 60.0), rel=0.01)


def test_validator_rejects_corrupt_profile(tmp_path):
    duration = 6.0
    profile = _profile(
        tmp_path, "valid",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
        inputs=[],
    )
    assert validate_scenario_observed_profile(profile) is not None
    extra = dict(profile, unexpected=1)
    assert validate_scenario_observed_profile(extra) is None
    bad_family = json.loads(json.dumps(profile))
    bad_family["verdict"]["aim_family"] = "flicking"
    assert validate_scenario_observed_profile(bad_family) is None
    bad_schema = dict(profile, schema_version="scenario_observed_profile.v2")
    assert validate_scenario_observed_profile(bad_schema) is None
    assert validate_scenario_observed_profile(None) is None


def test_switch_scoring_prior_veto_and_no_hold_gate():
    """0906 direction correction: target-switch decision = scoring-structure prior veto + behavioral signature, no hard hold threshold.

    - Real Humanoid Strafe shape (hold 0.9455, released in between, spikes 0.4992/s):
      penalty-structure prior True → the veto falls to tracking (new basis); the spike fallback also has no effect when the prior
      is True.
    - Real target switching also releases the button on misses: hold 0.90 + official kill rate 1.4/s + neutral scoring → target switching
      (allowed through after the hold>=0.97 hard threshold of 9b5886a was revoked; the kill-rate signature only looks at the kill rate).
    - With no prior (None) it degrades to behavioral signatures: the kill-rate/spike paths are likewise allowed through.
    """
    from kovaak_tracker.telemetry_scenario_features import (
        decide_scenario_family_verdict,
    )

    hum_strafe = {
        "hold_frac": 0.9455,
        "clicks_per_min": 8.0,
        "err_spike_rate_per_s": 0.4992,
    }
    vetoed = decide_scenario_family_verdict(
        hum_strafe,
        official_kills=None,
        official_window_duration_s=None,
        official_scoring_penalizes_fire=True,
    )
    assert vetoed is not None
    assert vetoed["aim_family"] == "continuous_tracking"
    assert vetoed["basis"] == "telemetry_observed_basis_sustained_hold_scoring_penalizes_fire"
    assert vetoed["basis_values"] == {"hold_frac": 0.9455}

    vetoed_held = decide_scenario_family_verdict(
        dict(hum_strafe, hold_frac=0.981),
        official_kills=85,
        official_window_duration_s=60.5,
        official_scoring_penalizes_fire=True,
    )
    assert vetoed_held["aim_family"] == "continuous_tracking"
    assert vetoed_held["zero_kill_variant"] is False

    relaxed = decide_scenario_family_verdict(
        {"hold_frac": 0.90, "clicks_per_min": 2.0},
        official_kills=85,
        official_window_duration_s=60.5,
    )
    assert relaxed is not None
    assert relaxed["aim_family"] == "target_switching"
    assert relaxed["basis"] == "telemetry_observed_basis_heldfire_switch_by_kill_rate"
    assert relaxed["basis_values"] == {"official_kill_rate_per_s": pytest.approx(1.405, abs=0.001)}

    # The spike fallback is a weak-evidence channel (no official window/kills): it keeps the held-down shape threshold — the 0904
    # HumStrafe run's fallback rounds (hold 0.97+, spikes 0.3+/s) would flip wrongly without the threshold.
    sawtooth_below_gate = decide_scenario_family_verdict(
        {"hold_frac": 0.90, "clicks_per_min": 2.0, "err_spike_rate_per_s": 0.91},
        official_kills=None,
        official_window_duration_s=None,
    )
    assert sawtooth_below_gate["aim_family"] == "continuous_tracking"
    sawtooth_above_gate = decide_scenario_family_verdict(
        {"hold_frac": 0.98, "clicks_per_min": 2.0, "err_spike_rate_per_s": 0.91},
        official_kills=None,
        official_window_duration_s=None,
    )
    assert sawtooth_above_gate["aim_family"] == "target_switching"
    assert sawtooth_above_gate["basis"] == "telemetry_observed_basis_heldfire_switch_by_err_sawtooth"


def test_scenario_scoring_prior_lookup():
    """Prior table lookup: casefold+strip matching; uncatalogued/empty names → None (no prior)."""
    from kovaak_tracker.telemetry_scenario_features import (
        SCENARIO_SCORING_PRIOR,
        scenario_scoring_penalizes_fire,
    )

    assert scenario_scoring_penalizes_fire("Tile Frenzy 180 Strafing Tracking") is False
    assert scenario_scoring_penalizes_fire("  humanoid strafe FLAT ") is True
    assert scenario_scoring_penalizes_fire("1w2ts reload") is None
    assert scenario_scoring_penalizes_fire("") is None
    assert scenario_scoring_penalizes_fire(None) is None
    # Table entries may only be bool (the prior semantics have no third state).
    assert all(isinstance(v, bool) for v in SCENARIO_SCORING_PRIOR.values())


def test_build_rejects_non_bool_scoring_prior(tmp_path):
    duration = 6.0
    with pytest.raises(ValueError, match="official_scoring_penalizes_fire"):
        _profile(
            tmp_path, "bad_prior",
            views=_views(duration, yaw_at=lambda t: 0.0),
            frames=_frames_from_lives(_static_target_lives(duration, count=1, dist=2000.0)),
            inputs=[],
            official_scoring_penalizes_fire="yes",
        )


def test_profile_schema_version():
    assert SCENARIO_OBSERVED_PROFILE_SCHEMA_VERSION == "scenario_observed_profile.v1"


# ---------------------------------------------------------------- Waterfall integration


def test_resolution_watermark_precedence(tmp_path):
    duration = 16.0
    clicks = [round(1.0 + 0.5 * i, 4) for i in range(28)]
    profile = _profile(
        tmp_path, "waterfall",
        views=_views(duration, yaw_at=lambda t: 0.0),
        frames=_frames_from_lives(_static_target_lives(duration, count=2, dist=4000.0)),
        inputs=_inputs_from_clicks(clicks),
    )
    assert profile["verdict"]["aim_family"] == "static_clicking"
    assert profile["verdict"]["subdomains"] == ["precision"]

    # The observed layer produces a candidate resolution, descriptive only.
    resolution = resolve_scenario_profile(
        "unreviewed-hash", display_name="Precision Far Targets", observed_profile=profile,
    )
    assert resolution["classification_source"] == "telemetry_observed"
    assert resolution["classification_confidence"] == "candidate"
    assert resolution["aim_family"] == "static_clicking"
    assert resolution["subdomains"] == ["precision"]
    assert resolution["allowed_analyzers"] == ["static_clicking.baseline.v1"]
    assert resolution["claim_ceiling"] == "descriptive_only"
    assert "telemetry_observed_is_a_statistical_candidate_not_an_identity" in resolution["limitations"]
    assert any(
        item.startswith("telemetry_observed_basis_")
        for item in resolution["limitations"]
    )
    assert validate_scenario_observed_profile(profile) is not None

    # [2026-10-04] The reviewed curated profile layer is retired: registry hashes no longer have a dedicated fast
    # channel, and every hash goes through the same generalized waterfall — the observed layer works as usual.
    exact = resolve_scenario_profile(
        "b2ae4a24b710e36afc6e57c61f590ab4",
        display_name="WHJ SmoothStrafeSphere Easy",
        observed_profile=profile,
    )
    assert exact["classification_source"] == "telemetry_observed"
    assert exact["scenario_profile_ref"] is None

    # The observed layer ranks above challenge_shape and name/default: shape is only consulted when observed
    # steps aside (verdict None).
    shape = {
        "schema_version": "scenario_challenge_shape.v1",
        "kills": 0,
        "duration_ms": 30_000,
        "button_samples_held": 12_000,
    }
    refined = resolve_scenario_profile(
        "unreviewed-hash",
        display_name="Smooth Strafe Sphere",
        challenge_shape=shape,
        observed_profile=profile,
    )
    assert refined["classification_source"] == "telemetry_observed"


# ---------------------------------------------------------------- Real-data acceptance
#
# final_0831 six-run comparison (upstream FPSAimTrainer analysis/external/cleaned, read-only;
# the whole section SKIPs when the directory does not exist, organized the same way as test_telemetry_signals.py).
# Official kills come from the upstream perf receipts (crosscheck_final_report.json, in_window entries;
# Controlsphere has no kills record → None).

_REAL_CLEANED = Path(
    r"C:\Users\Wazi\Desktop\FPSAimTrainer\analysis\external\cleaned"
)
_REAL_SESSION = _REAL_CLEANED / "final_0831" / "target_poll_out_0831_003140"

_REAL_CASES = [
    # (run name, round number, bb window_t, official kills, scoring prior, expected family, expected subdomains)
    ("beanClick", 2, (83.967, 144.45), 121, None, "static_clicking", []),
    ("1wall6targets", 3, (196.892, 257.312), 111, None, "static_clicking", ["precision"]),
    ("pasu", 3, (271.312, 357.511), 109, None, "dynamic_clicking", []),
    ("Controlsphere", 3, (366.632, 427.122), None, None, "continuous_tracking", []),
    ("Humanoid Strafe", 6, (442.932, 557.892), 10, True, "continuous_tracking", []),
    ("Valorant Flick", 12, (581.372, 641.855), 47, None, "static_clicking", ["speed"]),
]

_requires_real_sidecars = pytest.mark.skipif(
    not _REAL_SESSION.is_dir(),
    reason="external telemetry sidecar data is not available on this machine",
)


@_requires_real_sidecars
@pytest.mark.parametrize(
    ("name", "round_number", "window_t", "kills", "scoring_prior", "want_family", "want_subdomains"),
    _REAL_CASES,
)
def test_final0831_real_challenge_windows(
    name: str,
    round_number: int,
    window_t: tuple[float, float],
    kills: int | None,
    scoring_prior: bool | None,
    want_family: str,
    want_subdomains: list[str],
):
    profile = build_scenario_observed_profile(
        _REAL_SESSION,
        round_number,
        official_window_t=window_t,
        official_kills=kills,
        official_scoring_penalizes_fire=scoring_prior,
    )
    assert validate_scenario_observed_profile(profile) is not None
    verdict = profile["verdict"]
    features = {
        key: profile["features"][key]
        for key in (
            "hold_frac", "clicks_per_min", "clicks_per_kill", "err_at_click_p50",
            "err_at_click_lt1deg_share", "err_p10", "inter_click_cv", "alive_mean",
            "bearing_delta_at_kill_med", "ang_radius_med", "dist_med",
            "moving_time_share", "omega_p99",
        )
    }
    print(f"\n{name}: basis={verdict['basis'] if verdict else None}")
    print(f"  features={json.dumps(features, ensure_ascii=False)}")
    assert verdict is not None, f"{name}: no verdict"
    assert verdict["aim_family"] == want_family, (
        f"{name}: family {verdict['aim_family']} != {want_family}; features={features}"
    )
    assert verdict["subdomains"] == want_subdomains, (
        f"{name}: subdomains {verdict['subdomains']} != {want_subdomains}"
    )
    if name == "Controlsphere":
        assert verdict["zero_kill_variant"] is True
    if name == "Humanoid Strafe":
        assert verdict["zero_kill_variant"] is False
    # The real profile drives the waterfall layer to produce a contract-valid resolution.
    resolution = resolve_scenario_profile(
        f"real-{name.casefold()}", display_name=name, observed_profile=profile,
    )
    assert resolution["classification_source"] == "telemetry_observed"
    assert resolution["aim_family"] == want_family


# session_0901 two runs: real samples for the sustained-fire target-switch decision (official window + kills from the upstream
# crosscheck_session_0901_* receipts, read-only). TileFrenzy r3 is the flip this branch should catch
# (tracking→switching); Controlsphere r3 is the zero-kill pure-tracking control (must not flip).
# The scoring prior comes from the scenario-level table (measured .perf score events: TileFrenzy zero negative deltas → False).

_REAL_SESSIONS_0901 = [
    # (run name, sidecar directory, round number, bb window_t, official kills, scoring prior, expected family)
    (
        "Controlsphere 0901",
        _REAL_CLEANED / "session_0901_2132" / "target_poll_out_0901_213256",
        3, (275.052, 335.538), 0, None, "continuous_tracking",
    ),
    (
        "Tile Frenzy 0901",
        _REAL_CLEANED / "session_0901_2156" / "target_poll_out_0901_215050",
        3, (262.157, 322.635), 85, False, "target_switching",
    ),
]

_requires_real_0901 = pytest.mark.skipif(
    not all(session_dir.is_dir() for _n, session_dir, *_rest in _REAL_SESSIONS_0901),
    reason="session_0901 telemetry sidecar data is not available on this machine",
)


@_requires_real_0901
@pytest.mark.parametrize(
    ("name", "session_dir", "round_number", "window_t", "kills", "scoring_prior", "want_family"),
    _REAL_SESSIONS_0901,
)
def test_session0901_heldfire_switching(
    name: str,
    session_dir: Path,
    round_number: int,
    window_t: tuple[float, float],
    kills: int,
    scoring_prior: bool | None,
    want_family: str,
):
    profile = build_scenario_observed_profile(
        session_dir,
        round_number,
        official_window_t=window_t,
        official_kills=kills,
        official_scoring_penalizes_fire=scoring_prior,
    )
    assert validate_scenario_observed_profile(profile) is not None
    verdict = profile["verdict"]
    print(f"\n{name}: family={verdict['aim_family']} basis={verdict['basis']}")
    print(f"  err_spike_rate_per_s={profile['features']['err_spike_rate_per_s']}")
    assert verdict["aim_family"] == want_family
    if want_family == "target_switching":
        assert verdict["basis"] == "telemetry_observed_basis_heldfire_switch_by_kill_rate"
        assert verdict["target_motion"]["target_count_model"] == "sequential"
    else:
        assert verdict["zero_kill_variant"] is True


# session_0904 three runs (official window converted from perf start_unix - merge_manifest t0,
# kills from the crosscheck_session_0904 receipts, read-only). TileFrenzy r2 is the positive target-switch case
# (84 kills/60.5s, neutral scoring); Pasu r5 is the dynamic-clicking control; 1w2ts r11 is the static-clicking
# control. The sidecar mapping of the Humanoid Strafe 0904 run failed (members=-), so it is not in the round-level assertions;
# its penalty structure is covered by the 0831 Flat run and the prior-table unit test.

_REAL_SESSION_0904 = _REAL_CLEANED / "session_0904_2359" / "target_poll_out_0904_234457"

_REAL_SESSIONS_0904 = [
    # (run name, round number, official window t domain, official kills, scoring prior, expected family)
    (
        "Tile Frenzy 0904",
        2, (151.261, 211.744), 84, False, "target_switching",
    ),
    (
        "Pasu SuperbAim 0904",
        5, (582.261, 642.734), 69, None, "dynamic_clicking",
    ),
    (
        "1w2ts reload 0904",
        11, (806.261, 866.721), 92, None, "static_clicking",
    ),
]

_requires_real_0904 = pytest.mark.skipif(
    not _REAL_SESSION_0904.is_dir(),
    reason="session_0904 telemetry sidecar data is not available on this machine",
)


@_requires_real_0904
@pytest.mark.parametrize(
    ("name", "round_number", "window_t", "kills", "scoring_prior", "want_family"),
    _REAL_SESSIONS_0904,
)
def test_session0904_challenge_windows(
    name: str,
    round_number: int,
    window_t: tuple[float, float],
    kills: int,
    scoring_prior: bool | None,
    want_family: str,
):
    profile = build_scenario_observed_profile(
        _REAL_SESSION_0904,
        round_number,
        official_window_t=window_t,
        official_kills=kills,
        official_scoring_penalizes_fire=scoring_prior,
    )
    assert validate_scenario_observed_profile(profile) is not None
    verdict = profile["verdict"]
    print(f"\n{name}: family={verdict['aim_family']} basis={verdict['basis']}")
    print(f"  features={json.dumps({k: profile['features'][k] for k in ('hold_frac', 'clicks_per_min', 'moving_time_share', 'alive_mean', 'err_spike_rate_per_s')})}")
    assert verdict is not None, f"{name}: no verdict"
    assert verdict["aim_family"] == want_family, (
        f"{name}: family {verdict['aim_family']} != {want_family}"
    )
    if want_family == "target_switching":
        assert verdict["basis"] == "telemetry_observed_basis_heldfire_switch_by_kill_rate"
        assert verdict["target_motion"]["target_count_model"] == "sequential"


# ---------------------------------------------------------------- Vectorization equivalence regression
#
# The telemetry_scenario_features hot path is numpy-vectorized (fixing the ~100x amplification performance regression
# in the frozen runtime). Comparison regression: against the pre-vectorization reference implementation snapshot (.zcode/anchor-research-
# 1005/verify/telemetry_scenario_features_ref.py, a gitignored research draft) on synthetic
# small data + 54095 windowed real data (E:\ACData, read-only), profiles are compared key by key — structure, keys,
# verdict strictly identical, floats allowing a last-digit _round difference. The whole section SKIPs when the reference or data is missing,
# organized the same way as the real-data cases above.

_VECTOR_REF_MODULE = (
    Path(__file__).resolve().parents[1]
    / ".zcode" / "anchor-research-1005" / "verify"
    / "telemetry_scenario_features_ref.py"
)
_VECTOR_DATA_54095 = Path(
    r"E:\ACData\external-capture\cleaned\incr\cut-run54095-1791148149427"
    r"\target_poll_out_1005_050706"
)

# _round digit counts of each feature/window field (equivalence tolerance = one unit in the last place).
_VEC_ROUND_DIGITS = {
    "mean_hold_ms": 2, "clicks_per_min": 3, "clicks_per_kill": 4,
    "err_at_click_p50": 3, "err_p10": 3, "err_spike_rate_per_s": 4,
    "inter_click_cv": 4, "omega_p99": 2, "dir_flips_per_s": 4,
    "alive_mean": 3, "bearing_delta_at_kill_med": 2, "ang_radius_med": 3,
    "dist_med": 1, "target_speed_p50": 2, "t_start": 3, "t_end": 3,
    "duration_s": 3, "official_kill_rate_per_s": 4,
}

_requires_vector_ref = pytest.mark.skipif(
    not _VECTOR_REF_MODULE.is_file() or not _VECTOR_DATA_54095.is_dir(),
    reason="vectorization reference snapshot or 54095 data is not available",
)


def _vec_values_equal(a: object, b: object, key: str) -> bool:
    if a is None or b is None:
        return (a is None) == (b is None)
    if isinstance(a, (str, bool)) or isinstance(b, (str, bool)):
        return a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        if a == b:
            return True
        tolerance = 10 ** (-_VEC_ROUND_DIGITS.get(key, 4)) * 1.0001
        return math.isclose(float(a), float(b), rel_tol=1e-9, abs_tol=tolerance)
    return False


def _vec_deep_diffs(a: object, b: object, path: str = "") -> list[str]:
    if isinstance(a, dict) and isinstance(b, dict):
        if set(a) != set(b):
            return [f"{path}: key mismatch"]
        diffs: list[str] = []
        for key in a:
            diffs.extend(_vec_deep_diffs(a[key], b[key], f"{path}.{key}" if path else str(key)))
        return diffs
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return [f"{path}: length mismatch"]
        diffs = []
        for index, (item_a, item_b) in enumerate(zip(a, b)):
            diffs.extend(_vec_deep_diffs(item_a, item_b, f"{path}[{index}]"))
        return diffs
    key = path.rsplit(".", 1)[-1].split("[")[0]
    return [] if _vec_values_equal(a, b, key) else [f"{path}: {a!r} vs {b!r}"]


def _load_vector_ref_module():
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "telemetry_scenario_features_ref", _VECTOR_REF_MODULE
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@_requires_vector_ref
def test_vectorized_profile_matches_reference_synthetic(tmp_path):
    """Synthetic small-data comparison: life-window boundaries/geometry/click neighborhood/motion-difference semantics are consistent."""
    reference = _load_vector_ref_module()
    duration = 12.0
    clicks = [round(1.0 + 0.4 * i, 4) for i in range(22)]
    round_dir = _write_sidecar(
        tmp_path / "vecsyn",
        views=_views(duration, yaw_at=lambda t: 3.0 * math.sin(t)),
        frames=_frames_from_lives(
            _static_target_lives(duration, count=3, dist=2500.0)
        ),
        inputs=_inputs_from_clicks(clicks),
    )
    kwargs: dict = {"official_window_t": (0.0, duration), "official_kills": 22}
    profile_ref = reference.build_scenario_observed_profile(round_dir, 1, **kwargs)
    profile_new = build_scenario_observed_profile(round_dir, 1, **kwargs)
    diffs = _vec_deep_diffs(profile_ref, profile_new)
    assert not diffs, f"vectorized profile diverges: {diffs[:10]}"
    assert profile_new["verdict"] is not None


@_requires_vector_ref
def test_vectorized_profile_matches_reference_run54095():
    """54095 windowed real-data comparison: key-by-key consistent under both window choices (whole-round fallback and official window)."""
    reference = _load_vector_ref_module()
    for kwargs in (
        {},
        {
            "official_window_epoch_ms": (1791148156000, 1791148168000),
            "official_kills": 12,
        },
    ):
        profile_ref = reference.build_scenario_observed_profile(
            _VECTOR_DATA_54095, 1, **kwargs
        )
        profile_new = build_scenario_observed_profile(
            _VECTOR_DATA_54095, 1, **kwargs
        )
        diffs = _vec_deep_diffs(profile_ref, profile_new)
        assert not diffs, f"vectorized profile diverges ({kwargs}): {diffs[:10]}"
        assert (
            profile_ref["verdict"]["aim_family"]
            == profile_new["verdict"]["aim_family"]
        )
