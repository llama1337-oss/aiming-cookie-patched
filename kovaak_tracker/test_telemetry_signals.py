"""telemetry_signals end-to-end tests.

The real data lives in another repository (FPSAimTrainer analysis/external/cleaned, SIDECARS contract);
it is consumed read-only and never committed; the whole test SKIPs when the directory does not exist. The geometry self-check is the producer-correctness
golden acceptance: median angular error crosshair -> dying target at the kill-click instant <1.0° (SIDECARS §5/§7 measured
final_0831 ~0.466°, verify0831 ~0.231°).
"""

from __future__ import annotations

import bisect
import json
import math
import statistics
from pathlib import Path

import pytest

from kovaak_tracker.analysis_evidence import (
    validate_event_bundle_v1,
    validate_signal_bundle_v1,
)
from kovaak_tracker.telemetry_signals import (
    TELEMETRY_PRODUCER_VERSION,
    VIEWPORT_HEIGHT_PX,
    VIEWPORT_WIDTH_PX,
    build_telemetry_quality_profile_v2,
    build_telemetry_visual_result,
    project_world_to_viewport,
)

# Real data is read-only and lives in another repository; it must not enter this repository's git.
DATA_ROOT = Path.home() / "Desktop/FPSAimTrainer/analysis/external/cleaned"
SESSIONS = (
    DATA_ROOT / "final_0831" / "target_poll_out_0831_003140",
    DATA_ROOT / "verify0831" / "target_poll_out_0831_192538",
)




def test_projection_center_and_axes():
    px_x, px_y, radius = project_world_to_viewport(
        target=(4000.0, 0.0, 0.0),
        camera_pos=(0.0, 0.0, 0.0),
        rot=(0.0, 0.0, 0.0),
        horizontal_fov_deg=103.0,
        target_radius_cm=60.0,
    )
    assert (px_x, px_y) == (VIEWPORT_WIDTH_PX / 2.0, VIEWPORT_HEIGHT_PX / 2.0)
    focal_px = (VIEWPORT_WIDTH_PX / 2.0) / math.tan(math.radians(103.0 / 2.0))
    expected_radius = math.atan2(60.0, 4000.0) * focal_px
    assert radius == pytest.approx(expected_radius)


def test_projection_follows_pinhole_model():
    focal_px = (VIEWPORT_WIDTH_PX / 2.0) / math.tan(math.radians(103.0 / 2.0))
    px_x, px_y, _ = project_world_to_viewport(
        target=(4000.0, 4000.0 * math.tan(math.radians(5.0)), 0.0),
        camera_pos=(0.0, 0.0, 0.0),
        rot=(0.0, 0.0, 0.0),
        horizontal_fov_deg=103.0,
        target_radius_cm=60.0,
    )
    assert px_x == pytest.approx(
        VIEWPORT_WIDTH_PX / 2.0 + focal_px * math.tan(math.radians(5.0)),
    )
    px_x2, _, _ = project_world_to_viewport(
        target=(4000.0, 4000.0 * math.tan(math.radians(30.0)), 0.0),
        camera_pos=(0.0, 0.0, 0.0),
        rot=(0.0, 0.0, 0.0),
        horizontal_fov_deg=103.0,
        target_radius_cm=60.0,
    )
    assert px_x2 == pytest.approx(
        VIEWPORT_WIDTH_PX / 2.0 + focal_px * math.tan(math.radians(30.0)),
    )


def test_projection_pitch_yaw_directions():
    _ , up_y, _ = project_world_to_viewport(
        target=(4000.0, 0.0, 500.0),
        camera_pos=(0.0, 0.0, 0.0),
        rot=(0.0, 0.0, 0.0),
        horizontal_fov_deg=103.0,
        target_radius_cm=60.0,
    )
    assert up_y < VIEWPORT_HEIGHT_PX / 2.0
    right_x, _, _ = project_world_to_viewport(
        target=(4000.0, 500.0, 0.0),
        camera_pos=(0.0, 0.0, 0.0),
        rot=(0.0, 0.0, 0.0),
        horizontal_fov_deg=103.0,
        target_radius_cm=60.0,
    )
    assert right_x > VIEWPORT_WIDTH_PX / 2.0
    pitch_deg = math.degrees(math.atan2(500.0, 4000.0))
    centered_x, centered_y, _ = project_world_to_viewport(
        target=(4000.0, 0.0, 500.0),
        camera_pos=(0.0, 0.0, 0.0),
        rot=(pitch_deg, 0.0, 0.0),
        horizontal_fov_deg=103.0,
        target_radius_cm=60.0,
    )
    assert centered_y == pytest.approx(VIEWPORT_HEIGHT_PX / 2.0, abs=1e-6)


def test_projection_rejects_targets_behind_camera():
    with pytest.raises(ValueError):
        project_world_to_viewport(
            target=(-4000.0, 0.0, 0.0),
            camera_pos=(0.0, 0.0, 0.0),
            rot=(0.0, 0.0, 0.0),
            horizontal_fov_deg=103.0,
            target_radius_cm=60.0,
        )



_RETIRED_CV_LIMITATIONS = (
    "geometry_projected_from_external_world_telemetry",
    "no_image_detector_calibration",
)


def _write_single_target_sidecars(
    round_dir: Path,
    world: tuple[float, float, float],
    *,
    radius_cm: float = 60.0,
    with_bb: bool = True,
) -> None:
    """Single-target sidecar: the target stays fixed in the world (cm) for the whole round, the camera sits at the origin with yaw/pitch=0,
    ~60Hz for 0.5s (32 view frames); identity comes from the frozen meta, and no rounds_index is read."""
    round_dir.mkdir(parents=True)
    views = b"".join(
        (
            '{"t": %.3f, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": 103.0}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(32, 532, 16)
    )
    frames = b"".join(
        (
            '{"ev": "frame", "t": %.3f, "targets": [[0, %.6f, %.6f, %.6f]]}\n'
            % ((t / 1000.0,) + world)
        ).encode("utf-8")
        for t in range(32, 532, 16)
    )
    (round_dir / "round.jsonl").write_bytes(frames)
    (round_dir / "views_01.jsonl").write_bytes(views)
    (round_dir / "inputs_01.jsonl").write_bytes(b"")
    if with_bb:
        (round_dir / "bb.json").write_bytes(
            b'{"challenges": [{"window_t": [0.0, 1.0], "bots": '
            + json.dumps([{"character": {"bb": {"radius": radius_cm}}}]).encode("utf-8")
            + b'}]}\n'
        )



def _frustum_build(round_dir: Path) -> dict:
    return build_telemetry_visual_result(
        round_dir,
        1,
        canonical_window=(0.0, 600_000.0),
        file_names={
            "round": "round.jsonl",
            "views": "views_01.jsonl",
            "inputs": "inputs_01.jsonl",
        },
        frozen_round_meta={
            "targets": [{
                "tid": 0,
                "addr_hex": "0x0",
                "n_lives": 1,
                "lives": [{"t_start": 0.0, "t_end": 0.5, "n": 32, "path_cm": 0.0}],
            }],
            "t_start": 0.0,
        },
    )


def test_frustum_keeps_in_view_target_and_drops_retired_cv_codes(tmp_path):
    """All samples of an in-frustum target are kept; without limitations the runtime quality is accepted,
    and the two retired CV limitations no longer appear in any artifact."""
    round_dir = tmp_path / "ext-frustum-inview"
    _write_single_target_sidecars(round_dir, (4000.0, 10.0, 0.0))
    result = _frustum_build(round_dir)
    assert len(result["local_samples"]["target.0.position"]) == 30
    assert "target_outside_frustum_skipped" not in result["limitations"]
    assert result["quality"]["status"] == "accepted"
    assert result["quality"]["limitations"] == []
    assert result["safe_summary"]["quality_status"] == "accepted"
    for retired in _RETIRED_CV_LIMITATIONS:
        assert retired not in result["limitations"]
        assert retired not in result["safe_summary"]["limitations"]


def test_frustum_drops_yaw_outside_target(tmp_path):
    """In front but outside the horizontal frustum: samples dropped + run-level target_outside_frustum_skipped,
    runtime quality becomes limited (compatible with the family gate {accepted, limited})."""
    round_dir = tmp_path / "ext-frustum-yaw"
    _write_single_target_sidecars(round_dir, (1000.0, 2000.0, 0.0))
    result = _frustum_build(round_dir)
    assert result["local_samples"]["target.0.position"] == []
    assert "target_outside_frustum_skipped" in result["limitations"]
    assert result["quality"]["status"] == "limited"
    assert result["quality"]["enabled_metric_families"] == [
        "dynamic_clicking", "tracking", "switching",
    ]


def test_frustum_drops_pitch_outside_target_with_extreme_dpitch(tmp_path):
    """Samples outside the vertical frustum are dropped; dpitch does not wrap, and an extreme pitch (≈88.6°, the tan blow-up zone)
    is likewise stopped by the angular-domain threshold, so no million-pixel samples are produced anymore."""
    round_dir = tmp_path / "ext-frustum-pitch-extreme"
    _write_single_target_sidecars(round_dir, (100.0, 0.0, 4000.0))
    result = _frustum_build(round_dir)
    assert result["local_samples"]["target.0.position"] == []
    assert "target_outside_frustum_skipped" in result["limitations"]

    round_dir_mild = tmp_path / "ext-frustum-pitch-mild"
    _write_single_target_sidecars(round_dir_mild, (2000.0, 0.0, 4000.0))
    result_mild = _frustum_build(round_dir_mild)
    assert result_mild["local_samples"]["target.0.position"] == []
    assert "target_outside_frustum_skipped" in result_mild["limitations"]


def test_frustum_keeps_target_grazing_frustum_edge(tmp_path):
    """Bounding sphere-frustum intersection: center out of frame but the disc intersects the viewport = partially visible = kept."""
    yaw = math.radians(55.0)
    round_dir = tmp_path / "ext-frustum-graze"
    _write_single_target_sidecars(round_dir, (200.0 * math.cos(yaw), 200.0 * math.sin(yaw), 0.0))
    result = _frustum_build(round_dir)
    samples = result["local_samples"]["target.0.position"]
    assert len(samples) == 30
    assert "target_outside_frustum_skipped" not in result["limitations"]
    assert all(math.isfinite(sample["x"]) and math.isfinite(sample["y"]) for sample in samples)
    assert all(sample["x"] > VIEWPORT_WIDTH_PX for sample in samples)

    yaw_out = math.radians(69.0)
    round_dir_out = tmp_path / "ext-frustum-graze-out"
    _write_single_target_sidecars(
        round_dir_out, (200.0 * math.cos(yaw_out), 200.0 * math.sin(yaw_out), 0.0),
    )
    result_out = _frustum_build(round_dir_out)
    assert result_out["local_samples"]["target.0.position"] == []
    assert "target_outside_frustum_skipped" in result_out["limitations"]




def _radius_sample_set(result: dict) -> dict:
    return next(
        sample_set for sample_set in result["sample_sets"]
        if sample_set["channel_key"] == "target.0.visible_radius"
    )


def _radius_channel(result: dict) -> dict:
    return next(
        channel for channel in result["signal_bundle"]["channels"]
        if channel["channel_key"] == "target.0.visible_radius"
    )


def test_missing_bb_keeps_measurement_none_and_channel_fallback(tmp_path):
    """bb missing: measurement-domain visible_radius=None + two limitation codes; the channel domain still emits the fallback
    constant (a finite number, hard schema constraint) with the visible_radius_fallback_constant annotation."""
    round_dir = tmp_path / "ext-radius-bb-missing"
    _write_single_target_sidecars(round_dir, (4000.0, 10.0, 0.0), with_bb=False)
    result = _frustum_build(round_dir)

    samples = result["local_samples"]["target.0.position"]
    assert len(samples) == 30
    assert all(sample["visible_radius"] is None for sample in samples)
    assert "bb_missing_default_radius" in result["limitations"]
    assert "target_radius_measurement_unavailable" in result["limitations"]
    assert result["quality"]["status"] == "limited"
    radius_points = _radius_sample_set(result)["points"]
    assert len(radius_points) == 30
    assert all(
        isinstance(point[1], float) and math.isfinite(point[1]) and point[1] > 0.0
        for point in radius_points
    )
    assert "visible_radius_fallback_constant" in _radius_channel(result)["limitations"]
    summary = result["track_summaries"][0]
    assert summary["visible_radius_px"] > 0.0
    assert "visible_radius_fallback_constant" in summary["limitations"]
    validate_signal_bundle_v1(result["signal_bundle"])


def test_bb_window_covering_keeps_measured_radius_without_new_limitations(tmp_path):
    """bb within the window: everything as before — sample radii have values and no new limitation codes appear."""
    round_dir = tmp_path / "ext-radius-bb-covered"
    _write_single_target_sidecars(round_dir, (4000.0, 10.0, 0.0), radius_cm=60.0)
    result = _frustum_build(round_dir)

    samples = result["local_samples"]["target.0.position"]
    assert samples
    assert all(
        isinstance(sample["visible_radius"], float)
        and math.isfinite(sample["visible_radius"])
        and sample["visible_radius"] > 0.0
        for sample in samples
    )
    assert "bb_missing_default_radius" not in result["limitations"]
    assert "target_radius_measurement_unavailable" not in result["limitations"]
    assert "visible_radius_fallback_constant" not in (
        _radius_channel(result)["limitations"]
    )
    assert "visible_radius_fallback_constant" not in (
        result["track_summaries"][0]["limitations"]
    )


def _telemetry_profile():
    return build_telemetry_quality_profile_v2(selector={
        "schema_version": "visual_runtime_selector.v1",
        "scenario_hash": "external-telemetry:test",
        "resolution": [VIEWPORT_WIDTH_PX, VIEWPORT_HEIGHT_PX],
        "canonical_video_mapping_version": "telemetry_time_mapping.v1",
        "fov": 103.0,
    })


def test_telemetry_profile_has_no_retired_cv_disclosure():
    """The profile convention matches the actual limitations: the two retired CV limitations no longer appear,
    status=accepted and every family is accepted (the hard schema check requires status to match what is derived from
    validation_results; the projection is the defining source of the px ground truth, so the error is zero by construction)."""
    profile = _telemetry_profile()
    assert profile["status"] == "accepted"
    assert profile["limitations"] == []
    assert set(profile["quality_status_by_metric_family"].values()) == {"accepted"}
    for retired in _RETIRED_CV_LIMITATIONS:
        assert retired not in profile["limitations"]


def test_quality_profile_reports_only_families_with_missing_identity_evidence():
    from kovaak_tracker.visual_signal_contract import build_visual_quality_profile_v2

    profile = _telemetry_profile()
    for derived in ("schema_version", "profile_ref", "quality_status_by_metric_family"):
        del profile[derived]
    for family in ("tracking", "switching"):
        profile["required_quality_fields_by_metric_family"][family].append("identity_switch_rate")
    profile["validation_results"]["identity_switch_rate"] = None
    with pytest.raises(ValueError, match="status disagrees"):
        build_visual_quality_profile_v2(**profile)
    profile["status"] = "limited"
    assert build_visual_quality_profile_v2(**profile)["quality_status_by_metric_family"] == {
        "dynamic_clicking": "accepted",
        "tracking": "limited",
        "switching": "limited",
    }


def _load_json(path: Path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def _load_jsonl(path: Path) -> list[dict]:
    records = []
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            record = json.loads(line)
            if isinstance(record, dict):
                records.append(record)
    return records


def _index_entry(round_dir: Path, round_number: int) -> tuple[dict | None, dict | None]:
    """(this round's rounds_index entry, full rounds_index); matched against the manifest's absolute paths by basename."""
    manifest = _load_json(round_dir / "merge_manifest.json")
    index = _load_json(Path(manifest["rounds_index"]))
    base = Path(manifest["round_dir"]).name
    for source in index.get("sources", []):
        if Path(source.get("outdir", "")).name != base:
            continue
        for entry in source.get("rounds", []):
            if entry.get("round") == round_number:
                return entry, index
    return None, index


def _canonical_window(round_dir: Path, round_number: int) -> tuple[float, float]:
    entry, _ = _index_entry(round_dir, round_number)
    if entry is None:
        return (0.0, 600_000.0)
    duration_ms = (float(entry["t_end"]) - float(entry["t_start"]) + 1.0) * 1000.0
    return (0.0, duration_ms)


def _available_cases() -> list[tuple[Path, int]]:
    cases: list[tuple[Path, int]] = []
    for session in SESSIONS:
        if not session.is_dir():
            continue
        manifest = _load_json(session / "merge_manifest.json")
        index = _load_json(Path(manifest["rounds_index"]))
        base = Path(manifest["round_dir"]).name
        for source in index.get("sources", []):
            if Path(source.get("outdir", "")).name != base:
                continue
            for entry in source.get("rounds", []):
                cases.append((session, int(entry["round"])))
    return cases


def _round_ids(round_dir: Path) -> list[int]:
    return [round_number for session_dir, round_number in _available_cases() if session_dir == round_dir]


@pytest.fixture(scope="module")
def built_results():
    """Module-level cache: {(round_dir, round_number): visual_result}, to avoid repeated projection."""
    cache: dict[tuple[Path, int], dict] = {}
    cases = _available_cases()
    if not cases:
        pytest.skip("external telemetry sidecar data is not available on this machine")
    for round_dir, round_number in cases:
        cache[(round_dir, round_number)] = build_telemetry_visual_result(
            round_dir,
            round_number,
            canonical_window=_canonical_window(round_dir, round_number),
        )
    return cache


def test_visual_result_shape_and_evidence_validation(built_results):
    for (round_dir, round_number), result in built_results.items():
        validate_signal_bundle_v1(result["signal_bundle"])
        validate_event_bundle_v1(result["event_bundle"])
        assert result["schema_version"] == "visual_signal_artifact.v1"
        window = result["canonical_time_window"]
        assert window["duration_ms"] == window["end_ms"] - window["start_ms"]
        crosshair = result["local_samples"]["crosshair.position"]
        assert crosshair
        for sample in crosshair:
            assert (sample["x"], sample["y"]) == (
                VIEWPORT_WIDTH_PX / 2.0,
                VIEWPORT_HEIGHT_PX / 2.0,
            )
        for key, samples in result["local_samples"].items():
            if not key.startswith("target."):
                continue
            assert samples or "target_outside_frustum_skipped" in result["limitations"]
            for sample in samples:
                assert {
                    "canonical_time_ms", "x", "y", "visible_radius", "confidence",
                } <= set(sample)
                assert math.isfinite(sample["x"]) and math.isfinite(sample["y"])
                assert sample["visible_radius"] is None or sample["visible_radius"] > 0.0
        quality = result["quality"]
        assert quality["status"] in {"accepted", "limited"}
        assert quality["status"] == ("limited" if quality["limitations"] else "accepted")
        assert set(quality["enabled_metric_families"]) <= {
            "dynamic_clicking", "tracking", "switching",
        }
        assert result["safe_summary"]["producer_version"] == TELEMETRY_PRODUCER_VERSION
        assert result["safe_summary"]["track_count"] == len([
            key for key in result["local_samples"] if key.startswith("target.")
        ])
        start_ms, end_ms = window["start_ms"], window["end_ms"]
        event_ids = [event["event_id"] for event in result["event_bundle"]["events"]]
        assert len(event_ids) == len(set(event_ids))
        assert all(
            start_ms <= event["start_ms"] < end_ms
            for event in result["event_bundle"]["events"]
        )


def test_track_counts_match_rounds_index(built_results):
    for (round_dir, round_number), result in built_results.items():
        entry, _ = _index_entry(round_dir, round_number)
        if entry is None:
            continue
        track_keys = [
            key for key in result["local_samples"] if key.startswith("target.")
        ]
        assert len(track_keys) == int(entry["n_targets"])
        assert {int(key.split(".")[1]) for key in track_keys} == {
            int(target["tid"]) for target in entry["targets"]
        }


def _click_canonical_ms(round_dir: Path, round_number: int, result: dict) -> list[int]:
    """inputs L_down edges -> canonical ms (using the time mapping declared by the artifact, verifying it is usable)."""
    mapping = result["video_time_mapping"]
    origin = mapping["canonical_origin_ms"] - mapping["source_pts_origin_ms"]
    clicks = []
    for record in _load_jsonl(round_dir / f"inputs_{round_number:02d}.jsonl"):
        buttons = record.get("btn") or []
        if any(button == "L_down" for button in buttons):
            clicks.append(int(round(float(record["t"]) * 1000.0)) + origin)
    clicks.sort()
    return clicks


def test_geometry_self_check_kill_click_median_below_one_degree(built_results):
    """Golden acceptance: angular error crosshair -> dying target at the kill-click instant (recomputed from producer projection data).

    Death = lives t_end; click = the nearest L_down <=250ms before death; sample = that track's projection
    within the life window closest to the click; the px offset is converted back to an angle via atan with the pinhole focal length of the selector fov
    (the inverse of the producer's px=f*tan(θ) projection).
    The acceptance convention is the same as SIDECARS §5: pooled median over the whole session <1.0° (a few warm-up rounds such as final_0831
    round 1 with a single-round median of ~10° reflect player behavior and do not change the pooled conclusion).
    """
    session_errors: dict[Path, list[float]] = {}
    for (round_dir, round_number), result in built_results.items():
        entry, _ = _index_entry(round_dir, round_number)
        if entry is None:
            continue
        mapping = result["video_time_mapping"]
        origin = mapping["canonical_origin_ms"] - mapping["source_pts_origin_ms"]
        errors = session_errors.setdefault(round_dir, [])
        selector = result["visual_runtime_selector"]
        hfov = float(selector["fov"])
        focal_px = (VIEWPORT_WIDTH_PX / 2.0) / math.tan(math.radians(hfov / 2.0))
        clicks = _click_canonical_ms(round_dir, round_number, result)
        for target in entry["targets"]:
            track = result["local_samples"][f"target.{int(target['tid'])}.position"]
            times = [sample["canonical_time_ms"] for sample in track]
            for life in target.get("lives", []):
                death_ms = int(round(float(life["t_end"]) * 1000.0)) + origin
                click_index = bisect.bisect_right(clicks, death_ms) - 1
                if click_index < 0 or death_ms - clicks[click_index] > 250:
                    continue
                click_ms = clicks[click_index]
                life_start_ms = int(round(float(life["t_start"]) * 1000.0)) + origin
                lo = bisect.bisect_left(times, life_start_ms)
                hi = bisect.bisect_right(times, death_ms)
                window_times = times[lo:hi]
                if not window_times:
                    continue
                nearest = min(window_times, key=lambda item: abs(item - click_ms))
                sample = track[bisect.bisect_left(times, nearest)]
                offset_x = abs(sample["x"] - VIEWPORT_WIDTH_PX / 2.0)
                offset_y = abs(sample["y"] - VIEWPORT_HEIGHT_PX / 2.0)
                deg_x = math.degrees(math.atan(offset_x / focal_px))
                deg_y = math.degrees(math.atan(offset_y / focal_px))
                errors.append(math.hypot(deg_x, deg_y))
    assert session_errors, "no kill-click pairs found in any session"
    for round_dir, errors in session_errors.items():
        assert errors, f"no kill-click pairs for session {round_dir.name}"
        assert statistics.median(errors) < 1.0, (
            f"{round_dir.name}: pooled median {statistics.median(errors):.3f} deg"
        )
        print(
            f"geometry check {round_dir.name}: n={len(errors)} "
            f"median={statistics.median(errors):.3f}deg "
            f"p25={sorted(errors)[len(errors) // 4]:.3f} "
            f"share<1deg={sum(1 for e in errors if e < 1.0) / len(errors):.3f}"
        )
    assert sum(len(errors) for errors in session_errors.values()) >= 100




def test_interpolate_in_life_matches_slicing_oracle():
    """The new implementation (bounded binary search) is bit-for-bit equivalent to the old slicing implementation on 2000+ sample sets.

    Covers: random point sequences (including duplicate timestamps, sorted after shuffling), t exactly equal to the first/last point time,
    t outside the window, empty windows (life_start > life_end), single-point sequences, and interpolation between adjacent in-window points.
    """
    import random

    from kovaak_tracker.telemetry_signals import (
        _LIFE_FRAME_EPSILON_S,
        _interpolate_in_life,
    )

    def oracle(points, life_start, life_end, t):
        """The old implementation (slicing version) copied verbatim, only as the equivalence oracle."""
        lo = bisect.bisect_left(points, (life_start - _LIFE_FRAME_EPSILON_S,))
        hi = bisect.bisect_right(points, (life_end + _LIFE_FRAME_EPSILON_S, math.inf))
        segment = points[lo:hi]
        if not segment:
            return None
        index = bisect.bisect_right(segment, (t, math.inf, math.inf, math.inf)) - 1
        if index < 0:
            first = segment[0]
            return first[1], first[2], first[3]
        if index >= len(segment) - 1:
            last = segment[index]
            return last[1], last[2], last[3]
        left, right = segment[index], segment[index + 1]
        span = right[0] - left[0]
        weight = (t - left[0]) / span if span > 0 else 0.0
        return (
            left[1] + (right[1] - left[1]) * weight,
            left[2] + (right[2] - left[2]) * weight,
            left[3] + (right[3] - left[3]) * weight,
        )

    def assert_same(points, life_start, life_end, t):
        expected = oracle(points, life_start, life_end, t)
        actual = _interpolate_in_life(points, life_start, life_end, t)
        if expected is None or actual is None:
            assert actual is None and expected is None, (life_start, life_end, t)
            return
        assert actual[0] == expected[0], (life_start, life_end, t)
        assert actual[1] == expected[1], (life_start, life_end, t)
        assert actual[2] == expected[2], (life_start, life_end, t)

    singleton = [(1.0, 10.0, 20.0, 30.0)]
    for t in (0.0, 1.0, 2.0):
        assert_same(singleton, 0.0, 2.0, t)
    assert_same(singleton, 5.0, 9.0, 6.0)
    duplicated = [(1.0, 5.0, 0.0, 0.0), (1.0, 7.0, 0.0, 0.0), (2.0, 9.0, 0.0, 0.0)]
    for t in (1.0, 1.5, 2.0, 3.0):
        assert_same(duplicated, 0.0, 3.0, t)
    assert_same(duplicated, 2.5, 0.5, 1.0)

    rng = random.Random(0x5EED2026)
    groups = 0
    comparisons = 0
    for case_index in range(2500):
        n = 1 if case_index % 50 == 0 else rng.randint(2, 30)
        times = sorted(rng.uniform(0.0, 60.0) for _ in range(n))
        for i in range(1, n):
            if rng.random() < 0.25:
                times[i] = times[i - 1]
        points_c = [
            (
                times[i],
                rng.uniform(-2000.0, 2000.0),
                rng.uniform(-2000.0, 2000.0),
                rng.uniform(-200.0, 200.0),
            )
            for i in range(n)
        ]
        rng.shuffle(points_c)
        points_c.sort()

        if case_index % 50 == 1:
            life_start, life_end = 30.0, 10.0
        else:
            life_start = rng.uniform(0.0, 60.0)
            life_end = life_start + rng.uniform(0.0, 60.0)

        query_ts = [
            life_start - 1.0,
            life_end + 1.0,
            life_start,
            life_end,
            points_c[0][0],
            points_c[-1][0],
            rng.uniform(life_start, life_end),
        ]
        lo = bisect.bisect_left(points_c, (life_start - _LIFE_FRAME_EPSILON_S,))
        hi = bisect.bisect_right(points_c, (life_end + _LIFE_FRAME_EPSILON_S, math.inf))
        if lo < hi:
            query_ts.append(points_c[lo][0])
            query_ts.append(points_c[hi - 1][0])
            if hi - lo >= 2:
                inside = rng.randrange(lo, hi - 1)
                if points_c[inside + 1][0] > points_c[inside][0]:
                    query_ts.append(
                        (points_c[inside][0] + points_c[inside + 1][0]) / 2.0
                    )
        for t in query_ts:
            assert_same(points_c, life_start, life_end, t)
            comparisons += 1
        groups += 1

    assert groups >= 2000
    assert comparisons >= 2000


def test_interpolate_in_life_large_series_performance():
    """200 queries on a 300k-point sequence < 1s (the old slicing implementation copied whole segments; guards against regression)."""
    import time

    from kovaak_tracker.telemetry_signals import _interpolate_in_life

    points = [
        (i * 0.002, float(i % 1920), float(i % 1080), 0.0)
        for i in range(300_000)
    ]
    life_start, life_end = 10.0, 590.0
    queries = [
        life_start + (life_end - life_start) * k / 200.0 for k in range(200)
    ]
    start = time.perf_counter()
    for t in queries:
        assert _interpolate_in_life(points, life_start, life_end, t) is not None
    elapsed = time.perf_counter() - start
    assert elapsed < 1.0, f"200 queries over 300000 points took {elapsed:.3f}s"
    print(f"interpolate perf: 200 queries over 300000 points in {elapsed * 1000:.1f}ms")




def _polluted_shared_index() -> dict:
    """A shared live index overwritten by "another run": same round number, same file name, but t_start and
    targets completely different from this run (tid 7 / addr 0xFFFFFFFF / life window starting at 55.5s)."""
    return {
        "format_version": 1,
        "generator": "polluted",
        "params": {},
        "sources": [{
            "source": "other_session/round_01.jsonl",
            "outdir": "E:/ACData/other_session",
            "rounds": [{
                "round": 1,
                "file": "round_01.jsonl",
                "t_start": 55.5,
                "t_end": 56.0,
                "n_frames": 32,
                "n_targets": 1,
                "targets": [{
                    "tid": 7,
                    "addr": 4294967295,
                    "addr_hex": "0xffffffff",
                    "n_lives": 1,
                    "lives": [{"t_start": 55.5, "t_end": 56.0, "n": 32}],
                }],
            }],
        }],
    }


def _write_local_sidecars(
    round_dir: Path,
    *,
    frames_name: str,
    views_name: str,
    inputs_name: str,
    shared_index: Path,
) -> None:
    """Minimal 2-target sidecar (addr 0 and addr 100 present in every frame), 0.48s @~60Hz,
    first frame t=0.032 (offset from meta t_start=0.0, so the origin fallback semantics are observable).

    merge_manifest's rounds_index points to shared_index (a shared live index outside the ext
    directory), whose content is _polluted_shared_index.
    """
    round_dir.mkdir(parents=True)
    views = b"".join(
        (
            '{"t": %.3f, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": 103.0}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(32, 532, 16)
    )
    frames = b"".join(
        (
            '{"ev": "frame", "t": %.3f, "targets": '
            '[[0, 4000.0, 10.0, 0.0], [100, 4200.0, -10.0, 0.0]]}\n'
            % (t / 1000.0)
        ).encode("utf-8")
        for t in range(32, 532, 16)
    )
    (round_dir / frames_name).write_bytes(frames)
    (round_dir / views_name).write_bytes(views)
    (round_dir / inputs_name).write_bytes(b'{"t": 0.200, "btn": ["L_down"]}\n')
    (round_dir / "bb.json").write_bytes(
        b'{"challenges": [{"window_t": [0.0, 1.0], '
        b'"bots": [{"character": {"bb": {"radius": 60.0}}}]}]}\n'
    )
    shared_index.parent.mkdir(parents=True, exist_ok=True)
    shared_index.write_text(
        json.dumps(_polluted_shared_index(), ensure_ascii=False), encoding="utf-8",
    )
    (round_dir / "merge_manifest.json").write_text(json.dumps({
        "schema_version": "merge_manifest.v1",
        "generated": "2026-10-05T00:00:00",
        "round_dir": str(round_dir),
        "rounds_index": str(shared_index),
        "alignment": {"method": "fixture", "accepted": True},
    }), encoding="utf-8")


def _frozen_meta() -> dict:
    """This run's correct identity (targets/time subset of the ingest meta, same shape as build_targets):
    addr 0 alive the whole time; addr 100 life window [0.25, 0.5]."""
    return {
        "targets": [
            {
                "tid": 0,
                "addr_hex": "0x0",
                "motion": "static",
                "n_lives": 1,
                "lives": [{"t_start": 0.0, "t_end": 0.5, "n": 30, "path_cm": 0.0}],
            },
            {
                "tid": 1,
                "addr_hex": "0x64",
                "motion": "static",
                "n_lives": 1,
                "lives": [{"t_start": 0.25, "t_end": 0.5, "n": 16, "path_cm": 0.0}],
            },
        ],
        "t_start": 0.0,
    }


def _frozen_build(round_dir: Path, meta: dict) -> dict:
    return build_telemetry_visual_result(
        round_dir,
        1,
        canonical_window=(1000.0, 2000.0),
        file_names={"round": "round.jsonl", "views": "views_01.jsonl", "inputs": "inputs_01.jsonl"},
        frozen_round_meta=meta,
    )


def _track_keys(result: dict) -> set[str]:
    return {
        key for key in result["local_samples"] if key.startswith("target.")
    }


def test_frozen_meta_ignores_overwritten_shared_rounds_index(tmp_path):
    """Cross-run contamination regression: the shared live index the manifest points to has been overwritten by another run (same round number,
    same file name, different t_start and targets) — identity comes only from this run's meta, and the output is
    bit-for-bit identical to when the shared index file does not exist."""
    shared = tmp_path / "shared" / "rounds_index.json"
    round_dir = tmp_path / "ext-fixture01"
    _write_local_sidecars(
        round_dir,
        frames_name="round.jsonl",
        views_name="views_01.jsonl",
        inputs_name="inputs_01.jsonl",
        shared_index=shared,
    )
    assert shared.is_file()

    polluted = _frozen_build(round_dir, _frozen_meta())

    assert _track_keys(polluted) == {"target.0.position", "target.1.position"}
    assert polluted["video_time_mapping"]["source_pts_origin_ms"] == 0.0
    tid0 = polluted["local_samples"]["target.0.position"]
    tid1 = polluted["local_samples"]["target.1.position"]
    assert len(tid0) == 30 and len(tid1) == 16
    assert min(sample["canonical_time_ms"] for sample in tid1) == 1256
    kinds = polluted["safe_summary"]["event_counts"]
    assert kinds["kill"] == 2
    assert kinds["target_change_point"] == 2
    assert kinds["shot"] == 1

    shared.unlink()
    clean = _frozen_build(round_dir, _frozen_meta())
    assert json.dumps(clean, sort_keys=True) == json.dumps(polluted, sort_keys=True)


def test_frozen_meta_empty_targets_walks_whole_round_fallback(tmp_path):
    """meta.targets empty/missing: lives_unavailable_whole_round_window + whole-round fallback,
    no exception and no re-reading of the shared index (tid 7 / addr 0xFFFFFFFF from the polluted index must not appear)."""
    shared = tmp_path / "shared" / "rounds_index.json"
    round_dir = tmp_path / "ext-fixture02"
    _write_local_sidecars(
        round_dir,
        frames_name="round.jsonl",
        views_name="views_01.jsonl",
        inputs_name="inputs_01.jsonl",
        shared_index=shared,
    )

    result = _frozen_build(round_dir, {"targets": [], "t_start": 0.0})

    assert "lives_unavailable_whole_round_window" in result["limitations"]
    assert not [
        code for code in result["limitations"] if code.startswith("rounds_index_")
    ]
    assert _track_keys(result) == {"target.0.position", "target.1.position"}
    for key in _track_keys(result):
        samples = result["local_samples"][key]
        assert len(samples) == 32, key


def test_frozen_meta_build_is_deterministic(tmp_path):
    """Determinism: two consecutive builds with the same input give exactly the same normalized JSON; when t_start is missing
    origin falls back to the first round frame's t (keeping the existing semantics)."""
    shared = tmp_path / "shared" / "rounds_index.json"
    round_dir = tmp_path / "ext-fixture03"
    _write_local_sidecars(
        round_dir,
        frames_name="round.jsonl",
        views_name="views_01.jsonl",
        inputs_name="inputs_01.jsonl",
        shared_index=shared,
    )

    first = _frozen_build(round_dir, _frozen_meta())
    second = _frozen_build(round_dir, _frozen_meta())
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)

    no_t_start = _frozen_build(round_dir, {"targets": _frozen_meta()["targets"]})
    assert no_t_start["video_time_mapping"]["source_pts_origin_ms"] == pytest.approx(32.0)


def test_frozen_meta_origin_t_anchor_corrected_padded_round(tmp_path):
    """[fix 2026-10-05e] Padded scenario: the rounds_index round start (t_start=8.0) is 2s earlier than the real
    run start (frame-domain start 10.0 of the canonical window [10000,16000)ms). origin_t
    (converted by the worker from the alignment receipt anchor) takes precedence as the canonical mapping origin: in-window kills = the real
    kill count, and neither the natural wind-down of the pre-run leftover segment (9.99s) nor the end-of-run living segment (16.05s) gets mixed in;
    with origin_t missing it falls back to the old t_start semantics (the whole window shifts early: the leftover wind-down is misjudged as a kill,
    and the real end-of-run kill falls outside the window)."""
    round_dir = tmp_path / "ext-padded"
    round_dir.mkdir(parents=True)
    lives = {
        0: (8.1, 9.99),
        100: (10.5, 12.0),
        200: (12.0, 15.9),
        300: (15.9, 16.05),
    }
    grid = [round(8.0 + i * 0.032, 3) for i in range(int(8.1 / 0.032) + 1)]
    views = b"".join(
        ('{"t": %.3f, "pos": [0.0, 0.0, 0.0], "rot": [0.0, 0.0, 0.0], "fov": 103.0}\n'
         % t).encode("utf-8") for t in grid)
    frames = b"".join(
        ('{"ev": "frame", "t": %.3f, "targets": [%s]}\n' % (
            t,
            ", ".join('[%d, 4000.0, %d.0, 0.0]' % (a, a // 100)
                      for a, (lo, hi) in lives.items() if lo <= t <= hi),
        )).encode("utf-8") for t in grid)
    (round_dir / "round.jsonl").write_bytes(frames)
    (round_dir / "views_01.jsonl").write_bytes(views)
    (round_dir / "inputs_01.jsonl").write_bytes(b"")
    (round_dir / "bb.json").write_bytes(
        b'{"challenges": [{"window_t": [8.0, 16.1], '
        b'"bots": [{"character": {"bb": {"radius": 60.0}}}]}]}\n')
    (round_dir / "merge_manifest.json").write_text(json.dumps({
        "schema_version": "merge_manifest.v1",
        "generated": "2026-10-05T00:00:00",
        "round_dir": str(round_dir),
        "alignment": {
            "method": "index_t0_epoch+xcorr_verify", "accepted": True,
            "t0_epoch_from_index": 0.0,
        },
    }), encoding="utf-8")

    meta_targets = [
        {"tid": 0, "addr_hex": "0x0", "n_lives": 1,
         "lives": [{"t_start": 8.1, "t_end": 9.99, "n": 10, "path_cm": 0.0}]},
        {"tid": 1, "addr_hex": "0x64", "n_lives": 2,
         "lives": [{"t_start": 10.5, "t_end": 11.3, "n": 20, "path_cm": 0.0},
                   {"t_start": 11.3, "t_end": 12.0, "n": 20, "path_cm": 0.0}]},
        {"tid": 2, "addr_hex": "0xc8", "n_lives": 1,
         "lives": [{"t_start": 12.0, "t_end": 15.9, "n": 60, "path_cm": 0.0}]},
        {"tid": 3, "addr_hex": "0x12c", "n_lives": 1,
         "lives": [{"t_start": 15.9, "t_end": 16.05, "n": 3, "path_cm": 0.0}]},
    ]

    def build(meta):
        return build_telemetry_visual_result(
            round_dir, 1,
            canonical_window=(10000.0, 16000.0),
            file_names={"round": "round.jsonl", "views": "views_01.jsonl",
                        "inputs": "inputs_01.jsonl"},
            frozen_round_meta=meta,
        )

    corrected = build({
        "targets": meta_targets,
        "t_start": 8.0,
        "origin_t": 10.0,
    })
    assert corrected["video_time_mapping"]["source_pts_origin_ms"] == 10000.0
    kills = sorted(
        event["start_ms"] for event in corrected["event_bundle"]["events"]
        if event["event_kind"] == "kill")
    assert kills == [11300, 12000, 15900]
    assert corrected["safe_summary"]["event_counts"]["kill"] == 3

    legacy = build({"targets": meta_targets, "t_start": 8.0})
    assert legacy["video_time_mapping"]["source_pts_origin_ms"] == 8000.0
    kills_legacy = sorted(
        event["start_ms"] for event in legacy["event_bundle"]["events"]
        if event["event_kind"] == "kill")
    assert kills_legacy == [11990, 13300, 14000]


def test_index_round_file_fallback_retired_fail_closed(tmp_path):
    """index_round_file fallback retired: the parameter no longer exists; when the directory basename does not match the index sources,
    even a unique (round, file) hit is not adopted — fail closed with
    rounds_index_missing + whole-round fallback, never mistaking a shared index entry for this run's identity."""
    import inspect

    parameters = inspect.signature(build_telemetry_visual_result).parameters
    assert "index_round_file" not in parameters
    assert "frozen_round_meta" in parameters

    shared = tmp_path / "shared" / "rounds_index.json"
    round_dir = tmp_path / "renamed-frozen-copy"
    _write_local_sidecars(
        round_dir,
        frames_name="round_01.jsonl",
        views_name="views_01.jsonl",
        inputs_name="inputs_01.jsonl",
        shared_index=shared,
    )

    result = build_telemetry_visual_result(
        round_dir, 1, canonical_window=(1000.0, 2000.0),
    )
    limitations = result["limitations"]
    assert "rounds_index_missing_addr_dedup_identity" in limitations
    assert "lives_unavailable_whole_round_window" in limitations
    assert _track_keys(result) == {"target.0.position", "target.1.position"}
    assert result["video_time_mapping"]["source_pts_origin_ms"] == pytest.approx(32.0)




def test_malformed_jsonl_lines_surface_as_limitations(tmp_path):
    """Any of round/views/inputs containing corrupt lines: samples are skipped as before, but the run-level
    limitations must show the corresponding cause code — periods of bad lines can be told apart from real death gaps."""
    round_dir = tmp_path / "ext-malformed-jsonl"
    _write_single_target_sidecars(round_dir, (4000.0, 10.0, 0.0))
    frames_path = round_dir / "round.jsonl"
    frames_path.write_bytes(
        b'{"ev": "frame", "t": 0.001, "targets": []}\n{BROKEN\n'
        + frames_path.read_bytes()
    )
    views_path = round_dir / "views_01.jsonl"
    views_path.write_bytes(b'{BROKEN-VIEW\n' + views_path.read_bytes())
    inputs_path = round_dir / "inputs_01.jsonl"
    inputs_path.write_bytes(b'not-json-at-all\n' + inputs_path.read_bytes())

    result = _frustum_build(round_dir)
    assert "round_jsonl_malformed_lines_skipped" in result["limitations"]
    assert "views_jsonl_malformed_lines_skipped" in result["limitations"]
    assert "inputs_jsonl_malformed_lines_skipped" in result["limitations"]


def test_clean_jsonl_produces_no_malformed_limitations(tmp_path):
    """Intact files introduce no new limitation (the existing convention is unchanged)."""
    round_dir = tmp_path / "ext-clean-jsonl"
    _write_single_target_sidecars(round_dir, (4000.0, 10.0, 0.0))
    result = _frustum_build(round_dir)
    for code in (
        "round_jsonl_malformed_lines_skipped",
        "views_jsonl_malformed_lines_skipped",
        "inputs_jsonl_malformed_lines_skipped",
    ):
        assert code not in result["limitations"]






def _write_randomized_sidecars(round_dir: Path, seed: int = 20261011) -> dict:
    """Synthetic sidecar with multiple targets × multiple lives × random camera: covers death gaps, frames outside life windows,
    targets behind the camera, targets outside the frustum, fallback-radius windows, out-of-window/non-monotonic frames."""
    import random

    rng = random.Random(seed)
    round_dir.mkdir(parents=True)
    dt = 1.0 / 60.0
    frame_count = 240
    view_t = [round(i * dt, 6) for i in range(frame_count)]
    view_t.insert(50, view_t[50])
    view_t.append(999.0)

    target_count = 5
    lives_meta = []
    for tid in range(target_count):
        lives = []
        seg = (frame_count * dt) / 5.0
        for k in range(3):
            t0 = k * seg * 1.4 + 0.01
            t1 = t0 + seg
            if t0 >= frame_count * dt:
                break
            lives.append((round(t0, 6), round(min(t1, frame_count * dt), 6)))
        lives_meta.append(lives)

    def world_at(tid, t):
        x = 3000.0 + 800.0 * tid
        y = -1500.0 + 750.0 * tid
        z = 0.0
        return (x, y, z)

    frames_lines = []
    for t in view_t:
        targets = []
        for tid in range(target_count):
            if t > frame_count * dt:
                continue
            alive = any(t0 <= t <= t1 for t0, t1 in lives_meta[tid])
            if alive:
                x, y, z = world_at(tid, t)
                targets.append([tid * 16, x, y, z])
        frames_lines.append(json.dumps({"ev": "frame", "t": t, "targets": targets}))
    views_lines = []
    for i, t in enumerate(view_t):
        yaw = math.degrees(-0.6 + (i % 97) / 97.0 * 1.2)
        pitch = math.degrees(-0.25 + (i % 61) / 61.0 * 0.5)
        views_lines.append(json.dumps({
            "t": t, "pos": [0.0, 0.0, 0.0],
            "rot": [pitch, yaw, 0.0], "fov": 103.0,
        }))
    inputs_lines = [
        json.dumps({"t": round(k * dt * 3, 6), "btn": ["L_down"]})
        for k in range(1, 40)
    ]
    (round_dir / "round.jsonl").write_text(
        "\n".join(frames_lines) + "\n", encoding="utf-8")
    (round_dir / "views_01.jsonl").write_text(
        "\n".join(views_lines) + "\n", encoding="utf-8")
    (round_dir / "inputs_01.jsonl").write_text(
        "\n".join(inputs_lines) + "\n", encoding="utf-8")
    (round_dir / "bb.json").write_text(json.dumps({
        "challenges": [{"window_t": [0.0, frame_count * dt / 2.0], "bots": [
            {"character": {"bb": {"radius": 45.0}}}
        ]}]
    }), encoding="utf-8")
    frozen = {
        "targets": [
            {
                "tid": tid,
                "addr_hex": hex(tid * 16),
                "lives": [
                    {"t_start": t0, "t_end": t1} for t0, t1 in lives_meta[tid]
                ],
            }
            for tid in range(target_count)
        ],
        "t_start": 0.0,
    }
    return frozen


def test_projection_loop_matches_pre_optimization_reference(tmp_path):
    """On randomized synthetic sidecars, the optimized projection inner loop must be bit-for-bit identical to the pre-optimization per-frame × per-target ×
    per-life reference implementation (samples, order of first appearance of limitations)."""
    from kovaak_tracker.telemetry_signals import (
        _MAX_SAMPLE_GAP_MS,
        _build_radius_lookup,
        _frozen_round_meta_entry,
        _interpolate_in_life,
        _is_in_front,
        _is_in_view_frustum,
        _load_click_times,
        _load_round_target_positions,
        _load_views,
        _radius_at,
    )

    round_dir = tmp_path / "ext-equivalence"
    frozen = _write_randomized_sidecars(round_dir)
    window_start, window_end = 0.0, 10_000_000

    result = build_telemetry_visual_result(
        round_dir, 1,
        canonical_window=(window_start, window_end),
        analysis_ref="analysis:eq",
        file_names={
            "round": "round.jsonl", "views": "views_01.jsonl",
            "inputs": "inputs_01.jsonl",
        },
        frozen_round_meta=frozen,
    )

    positions, first_frame_t = _load_round_target_positions(
        round_dir, 1, "round.jsonl",
    )
    views = _load_views(round_dir, 1, "views_01.jsonl")
    click_times = _load_click_times(round_dir, 1, "inputs_01.jsonl")
    radius_windows, fallback_radius, bb_limitations = _build_radius_lookup(round_dir)
    entry = _frozen_round_meta_entry(frozen)
    origin_t = entry.get("origin_t")
    if origin_t is None:
        origin_t = entry.get("t_start")
    if origin_t is None:
        origin_t = first_frame_t

    def to_canonical_ms(source_t):
        return window_start + int(round((source_t - origin_t) * 1000.0))

    fovs = [fov for _, _, _, fov in views if fov is not None]
    selector_fov = float(statistics.median(fovs)) if fovs else 103.0
    targets = {}
    for target in entry.get("targets") or []:
        targets[target["tid"]] = {
            "addr": target["addr"],
            "lives": [
                (life["t_start"], life["t_end"]) for life in target["lives"]
            ],
        }

    limitations = list(bb_limitations)
    crosshair = []
    track = {tid: [] for tid in sorted(targets)}
    previous_canonical = None
    for frame_t, pos, rot, _fov in views:
        canonical_ms = to_canonical_ms(frame_t)
        if not window_start <= canonical_ms < window_end:
            limitations.append("frame_pts_outside_canonical_window")
            continue
        if previous_canonical is not None and canonical_ms <= previous_canonical:
            limitations.append("non_monotonic_frame_pts")
            continue
        if (previous_canonical is not None
                and canonical_ms - previous_canonical > _MAX_SAMPLE_GAP_MS):
            limitations.append("visual_frame_gap")
        previous_canonical = canonical_ms
        crosshair.append({
            "canonical_time_ms": canonical_ms,
            "x": float(1920 / 2), "y": float(1080 / 2), "confidence": 1.0,
        })
        radius_cm, radius_measured = _radius_at(
            radius_windows, fallback_radius, frame_t,
        )
        for tid in sorted(targets):
            target = targets[tid]
            world = None
            for life_start, life_end in target["lives"]:
                if life_start <= frame_t <= life_end:
                    world = _interpolate_in_life(
                        positions.get(target["addr"], ()),
                        life_start, life_end, frame_t,
                    )
                    break
            if world is None:
                continue
            if not _is_in_front(world, pos, rot):
                limitations.append("target_behind_camera_skipped")
                continue
            if not _is_in_view_frustum(
                target=world, camera_pos=pos, rot=rot,
                horizontal_fov_deg=selector_fov, target_radius_cm=radius_cm,
            ):
                limitations.append("target_outside_frustum_skipped")
                continue
            try:
                px_x, px_y, px_radius = project_world_to_viewport(
                    target=world, camera_pos=pos, rot=rot,
                    horizontal_fov_deg=selector_fov, target_radius_cm=radius_cm,
                )
            except ValueError:
                limitations.append("target_behind_camera_skipped")
                continue
            track[tid].append({
                "canonical_time_ms": canonical_ms,
                "x": px_x, "y": px_y,
                "visible_radius": px_radius if radius_measured else None,
                "confidence": 1.0,
                "measurement_source": "telemetry_world_projection",
            })
            if not radius_measured:
                limitations.append("target_radius_measurement_unavailable")

    def dedup_first_occurrence(codes):
        seen = []
        for code in codes:
            if code not in seen:
                seen.append(code)
        return seen

    assert result["local_samples"]["crosshair.position"] == crosshair
    for tid in sorted(track):
        got = result["local_samples"].get(f"target.{tid}.position")
        assert got == track[tid], f"target {tid} samples diverged"
    assert result["limitations"] == dedup_first_occurrence(limitations)
    assert "target_outside_frustum_skipped" in result["limitations"]
    assert "target_radius_measurement_unavailable" in result["limitations"]
    assert "non_monotonic_frame_pts" in result["limitations"]
