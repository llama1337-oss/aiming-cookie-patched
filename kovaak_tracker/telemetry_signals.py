"""External telemetry producer for the shared visual signal contract.

External telemetry producer (SIDECARS contract, see FPSAimTrainer analysis/external/SIDECARS.md):
reads the ground-truth sidecar directory (round_NN / views_NN / inputs_NN / bb.json / merge_manifest.json),
projects the angular-domain ground truth onto a virtual 1920x1080 viewport (px domain), and outputs it via the shared visual_result contract to the analyzers, evidence store, frontend and Coach.

Projection math (an empirically validated pipeline; see merge_channels.kill_click_check and SIDECARS §4):
- UE4 rot order is pitch, yaw, roll (degrees). Build an orthonormal camera basis from pitch/yaw and
  decompose the target-relative-to-camera vector into right x, up y, forward z.
- The horizontal fov gives focal length f = (W/2)/tan(hfov/2); screen coordinates are
  (W/2 + f*x/z, H/2 - f*y/z). The angular radius atan2(bb_radius_cm, distance) times f gives the pixel radius.
- The view frustum is tested with camera-space atan2(x,z), atan2(y,z); samples whose target radius intersects the viewport are kept.

fov uses the robust value of the round's views stream (median; views has a few fov-tearing frames), one projection for the whole round;
it is rounded and encoded into the visual quality profile ref (px/rad scales at different fovs are not comparable).

Time domain: the sidecar t is source-file-relative seconds; this slice does not query KovaaKRun, and canonical ms is given directly by the
canonical_window argument: canonical_ms = window_start + (t - t_origin)*1000.
t_origin: the source-directory entry uses this round's t_start from rounds_index; the frozen entry prefers this round's meta
origin_t ([fix 2026-10-05e] the frame-domain round-window start converted by the worker from the alignment receipt anchor; the producer
only consumes it and never derives it), falling back to t_start when missing (passed through by frozen_round_meta, without reading the shared index),
and then to the t of the first round frame.

File-name layout: by default the source directory is consumed (round_NN / views_NN / inputs_NN); Aiming Cookie's
frozen copies ({DATA_ROOT}/external/ext-<id>/) rename the round frames to a fixed round.jsonl,
while views/inputs keep their source file names, so the entry point offers explicit analysis_ref / file_names overrides
for the worker side to map precisely per ExternalTelemetryRun, without changing the projection math.
"""

from __future__ import annotations

import bisect
import json
import math
import statistics
from collections.abc import Mapping, Sequence
from pathlib import Path

from .visual_signal_contract import VISUAL_SIGNAL_SCHEMA_VERSION
from .analysis_evidence import validate_event_bundle_v1, validate_signal_bundle_v1

TELEMETRY_PRODUCER_ID = "external_telemetry"
TELEMETRY_PRODUCER_VERSION = "telemetry_signals.v1"
TELEMETRY_TIME_MAPPING_VERSION = "telemetry_time_mapping.v1"
TELEMETRY_TIMEBASE_VERSION = "telemetry_sidecar_t.v1"

VIEWPORT_WIDTH_PX = 1920
VIEWPORT_HEIGHT_PX = 1080
FALLBACK_TARGET_RADIUS_CM = 30.0
_EVENT_BUNDLE_LIMIT = 512
_MAX_SAMPLE_GAP_MS = 100
_LIFE_FRAME_EPSILON_S = 0.05
ALL_METRIC_FAMILIES = ("dynamic_clicking", "tracking", "switching")
_DISABLE_ALL_LIMITATIONS = frozenset({
    "visual_frame_gap",
    "visual_event_budget_exceeded",
})


def _read_json(path: Path) -> dict | None:
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def _read_jsonl_with_malformed_count(path: Path) -> tuple[list[dict], int]:
    """Read JSONL and return (records, unusable_lines).

    [rb P1-5 2026-10-11] The old implementation silently `continue`d on bad lines: the periods covered by corrupt round.jsonl lines
    were treated downstream as "death gaps" and could not be told apart from real deaths (silently wrong data). The count of bad/non-object
    lines is surfaced so the caller records a limitation; they are never silently swallowed.
    """
    records: list[dict] = []
    unusable = 0
    try:
        with open(path, encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                try:
                    record = json.loads(line)
                except ValueError:
                    unusable += 1
                    continue
                if isinstance(record, dict):
                    records.append(record)
                else:
                    unusable += 1
    except OSError:
        return [], 0
    return records, unusable


def _read_jsonl(path: Path) -> list[dict]:
    """Compatibility wrapper: only takes records (for the bad-line count see _read_jsonl_with_malformed_count)."""
    return _read_jsonl_with_malformed_count(path)[0]


def _focal_length_px(horizontal_fov_deg: float) -> float:
    """Rectilinear pinhole focal length: f = (W/2)/tan(hfov/2).

    The KovaaK fov is the horizontal fov (UE POV.FOV); the focal length is the same for both axes (same camera),
    px = f*tan(angle), which matches the game's actual rendering better than a linear angle projection (linear values in the center region
    are systematically ~15% too large)."""
    return (VIEWPORT_WIDTH_PX / 2.0) / math.tan(math.radians(horizontal_fov_deg) / 2.0)


def _wrap_pi(angle_rad: float) -> float:
    return (angle_rad + math.pi) % (2.0 * math.pi) - math.pi


def _camera_rotation(rot: Sequence[float]) -> tuple[float, float, float, float]:
    pitch, yaw = math.radians(rot[0]), math.radians(rot[1])
    return math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)


def _camera_coordinates(target, pos, rotation) -> tuple[float, float, float]:
    cos_yaw, sin_yaw, cos_pitch, sin_pitch = rotation
    dx, dy, dz = target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]
    horizontal = cos_yaw * dx + sin_yaw * dy
    return (
        cos_yaw * dy - sin_yaw * dx,
        cos_pitch * dz - sin_pitch * horizontal,
        cos_pitch * horizontal + sin_pitch * dz,
    )


def _projectable_depth(x: float, y: float, depth: float) -> bool:
    # A direction on the camera plane can acquire a tiny positive depth from rotation.
    return depth > 1e-12 * max(abs(x), abs(y))


def _inside_frustum(x, y, depth, hfov_half, vfov_half, angular_radius) -> bool:
    return (
        _projectable_depth(x, y, depth)
        and abs(math.atan2(x, depth)) <= hfov_half + angular_radius
        and abs(math.atan2(y, depth)) <= vfov_half + angular_radius
    )


def _is_in_front(
    target: tuple[float, float, float],
    camera_pos: Sequence[float],
    rot: Sequence[float],
) -> bool:
    """Whether the target is in front of the camera (forward dot product > 0), to avoid mirrored coordinates from projecting across the ±yaw wrap."""
    return _camera_coordinates(target, camera_pos, _camera_rotation(rot))[2] > 0


def project_world_to_viewport(
    *,
    target: tuple[float, float, float],
    camera_pos: Sequence[float],
    rot: Sequence[float],
    horizontal_fov_deg: float,
    target_radius_cm: float,
) -> tuple[float, float, float]:
    """World coordinates -> virtual viewport (px_x, px_y, px_radius). Raises ValueError when the target is behind the camera."""
    x, y, depth = _camera_coordinates(target, camera_pos, _camera_rotation(rot))
    if not _projectable_depth(x, y, depth):
        raise ValueError("target is behind the camera or on its plane")
    focal_px = _focal_length_px(horizontal_fov_deg)
    px_x = VIEWPORT_WIDTH_PX / 2.0 + focal_px * (x / depth)
    px_y = VIEWPORT_HEIGHT_PX / 2.0 - focal_px * (y / depth)
    angular_radius = math.atan2(target_radius_cm, math.dist(target, camera_pos))
    return px_x, px_y, angular_radius * focal_px


def _is_in_view_frustum(
    *,
    target: tuple[float, float, float],
    camera_pos: Sequence[float],
    rot: Sequence[float],
    horizontal_fov_deg: float,
    target_radius_cm: float,
) -> bool:
    """Test the target's angular extent against the camera-space frustum."""
    x, y, depth = _camera_coordinates(target, camera_pos, _camera_rotation(rot))
    angular_radius = math.atan2(target_radius_cm, math.dist(target, camera_pos))
    hfov_half = math.radians(horizontal_fov_deg) / 2.0
    vfov_half = math.atan((VIEWPORT_HEIGHT_PX / VIEWPORT_WIDTH_PX) * math.tan(hfov_half))
    return _inside_frustum(x, y, depth, hfov_half, vfov_half, angular_radius)


def _load_round_target_positions(
    round_dir: Path,
    round_number: int,
    frames_name: str | None = None,
    *,
    return_malformed_count: bool = False,
) -> tuple[dict[int, list[tuple[float, float, float, float]]], float | None] | tuple[dict[int, list[tuple[float, float, float, float]]], float | None, int]:
    """round_NN.jsonl -> addr -> time-sorted [(t, x, y, z)]; also returns the first frame's t.

    [rb P1-5 2026-10-11] With return_malformed_count=True the bad-line count is appended
    (bad lines are no longer silently treated as death gaps); the default False keeps the existing call shape unchanged
    (external consumers such as the .zcode frozen-validation anchors are unaware of it)."""
    positions: dict[int, list[tuple[float, float, float, float]]] = {}
    first_t: float | None = None
    records, malformed = _read_jsonl_with_malformed_count(
        round_dir / (frames_name or f"round_{round_number:02d}.jsonl")
    )
    for record in records:
        if record.get("ev") != "frame":
            continue
        try:
            frame_t = float(record["t"])
        except (KeyError, TypeError, ValueError):
            continue
        if first_t is None or frame_t < first_t:
            first_t = frame_t
        for entry in record.get("targets") or []:
            if not isinstance(entry, Sequence) or isinstance(entry, str) or len(entry) < 4:
                continue
            try:
                addr = int(entry[0])
                point = (frame_t, float(entry[1]), float(entry[2]), float(entry[3]))
            except (TypeError, ValueError):
                continue
            positions.setdefault(addr, []).append(point)
    for points in positions.values():
        points.sort()
    if return_malformed_count:
        return positions, first_t, malformed
    return positions, first_t


def _load_views(
    round_dir: Path,
    round_number: int,
    views_name: str | None = None,
    *,
    return_malformed_count: bool = False,
) -> list[tuple[float, tuple[float, ...], tuple[float, ...], float | None]] | tuple[list[tuple[float, tuple[float, ...], tuple[float, ...], float | None]], int]:
    """views_NN.jsonl -> time-sorted [(t, pos, rot, fov)].

    [rb P1-5 2026-10-11] With return_malformed_count=True the bad-line count is appended."""
    frames: list[tuple[float, tuple[float, ...], tuple[float, ...], float | None]] = []
    records, malformed = _read_jsonl_with_malformed_count(
        round_dir / (views_name or f"views_{round_number:02d}.jsonl")
    )
    for record in records:
        try:
            frame_t = float(record["t"])
            pos = tuple(float(item) for item in record["pos"])
            rot = tuple(float(item) for item in record["rot"])
        except (KeyError, TypeError, ValueError):
            continue
        if len(pos) != 3 or len(rot) != 3:
            continue
        raw_fov = record.get("fov")
        fov = float(raw_fov) if isinstance(raw_fov, (int, float)) and math.isfinite(float(raw_fov)) else None
        frames.append((frame_t, pos, rot, fov))
    frames.sort(key=lambda item: item[0])
    if return_malformed_count:
        return frames, malformed
    return frames


def _load_click_times(
    round_dir: Path,
    round_number: int,
    inputs_name: str | None = None,
    *,
    return_malformed_count: bool = False,
) -> list[float] | tuple[list[float], int]:
    """Per-shot L_down edge times of inputs_NN.jsonl (source t domain, seconds), ascending.

    [rb P1-5 2026-10-11] With return_malformed_count=True the bad-line count is appended."""
    clicks: list[float] = []
    records, malformed = _read_jsonl_with_malformed_count(
        round_dir / (inputs_name or f"inputs_{round_number:02d}.jsonl")
    )
    for record in records:
        buttons = record.get("btn")
        if not isinstance(buttons, Sequence) or isinstance(buttons, str):
            continue
        if not any(button == "L_down" for button in buttons):
            continue
        try:
            clicks.append(float(record["t"]))
        except (KeyError, TypeError, ValueError):
            continue
    clicks.sort()
    if return_malformed_count:
        return clicks, malformed
    return clicks


def _load_round_index_entry(
    round_dir: Path,
    manifest: dict | None,
    round_number: int,
) -> tuple[dict | None, list[str]]:
    """Locate rounds_index.json and take this round's entry; returns (None, limitations) when not found.

    The rounds_index of final_0831 is one level above the sidecar directory; for verify0831 it is in the session directory.
    The rounds_index/round_dir fields of merge_manifest are absolute paths and are matched by basename.
    A basename mismatch fails closed and returns None: the shared index is a live file (later imports
    overwrite it), and a (round, file) "unique hit" fallback would mistake a new round's identity for an old one — that fallback
    is retired; on the frozen path the identity is passed through by frozen_round_meta (see build_telemetry_
    visual_result).
    """
    limitations: list[str] = []
    candidates: list[Path] = []
    if isinstance(manifest, Mapping):
        index_path = manifest.get("rounds_index")
        if isinstance(index_path, str) and index_path:
            candidates.append(Path(index_path))
    candidates.append(round_dir / "rounds_index.json")
    candidates.append(round_dir.parent / "rounds_index.json")
    index: dict | None = None
    for candidate in candidates:
        loaded = _read_json(candidate)
        if isinstance(loaded, dict):
            index = loaded
            break
    if index is None:
        limitations.append("rounds_index_missing_addr_dedup_identity")
        return None, limitations
    round_dir_name = round_dir.name
    for source in index.get("sources") or []:
        if not isinstance(source, Mapping):
            continue
        source_outdir = source.get("outdir")
        source_name = source.get("source")
        matches = (
            (isinstance(source_outdir, str) and Path(source_outdir).name == round_dir_name)
            or (isinstance(source_name, str) and Path(source_name).name == f"{round_dir_name}.jsonl")
        )
        if not matches:
            continue
        for entry in source.get("rounds") or []:
            if isinstance(entry, Mapping) and entry.get("round") == round_number:
                return entry, limitations
    limitations.append("rounds_index_missing_addr_dedup_identity")
    return None, limitations


def _frozen_round_meta_entry(frozen_round_meta: Mapping) -> dict:
    """Frozen per-round meta (targets/t_start/origin_t) -> the equivalent rounds_index entry for this round.

    The shared rounds_index is a live file that later imports overwrite; a (round, file) hit would mistake
    a new round's identity for an old one, so the frozen path only trusts the identity saved with this round at ingestion:
    addr_hex is parsed as hexadecimal; entries/life windows that fail to parse are skipped (same
    tolerance as index entries); when t_start is missing it is not written, and the caller falls back to the first round frame's t.
    [fix 2026-10-05e] origin_t (frame-domain round-window start, converted by the worker from the alignment receipt anchor) takes precedence
    over t_start as the canonical mapping origin — t_start is the capture-window start including pre-round padding, so using it directly
    as the origin would shift the whole canonical window early (run 54095 measured 7.88s early: the end-of-round kill was lost and
    the natural pre-round wind-down segment got mixed in and misjudged as a kill). When missing, it falls back to the current t_start behavior.
    """
    entry: dict = {"targets": []}
    raw_targets = frozen_round_meta.get("targets")
    if isinstance(raw_targets, list):
        for item in raw_targets:
            if not isinstance(item, Mapping):
                continue
            try:
                tid = int(item["tid"])
                addr = int(str(item["addr_hex"]), 16)
            except (KeyError, TypeError, ValueError):
                continue
            lives: list[dict] = []
            raw_lives = item.get("lives")
            if isinstance(raw_lives, list):
                for life in raw_lives:
                    if not isinstance(life, Mapping):
                        continue
                    try:
                        lives.append({
                            "t_start": float(life["t_start"]),
                            "t_end": float(life["t_end"]),
                        })
                    except (KeyError, TypeError, ValueError):
                        continue
            entry["targets"].append({"tid": tid, "addr": addr, "lives": lives})
    for key in ("origin_t", "t_start"):
        try:
            entry[key] = float(frozen_round_meta[key])
            break
        except (KeyError, TypeError, ValueError):
            continue
    return entry


def _build_radius_lookup(
    round_dir: Path,
) -> tuple[list[tuple[float, float, float]], float, list[str]]:
    """bb.json -> ([(lo_t, hi_t, radius_cm)], fallback_radius_cm, limitations).

    bb.challenges[].window_t is in the round t domain; when bot radii disagree the median is taken and a limitation is recorded.
    """
    limitations: list[str] = []
    bb = _read_json(round_dir / "bb.json")
    windows: list[tuple[float, float, float]] = []
    if not isinstance(bb, dict):
        limitations.append("bb_missing_default_radius")
        return windows, FALLBACK_TARGET_RADIUS_CM, limitations
    all_radii: list[float] = []
    for challenge in bb.get("challenges") or []:
        if not isinstance(challenge, Mapping):
            continue
        window = challenge.get("window_t")
        bots = challenge.get("bots")
        if (
            not isinstance(window, Sequence)
            or isinstance(window, str)
            or len(window) != 2
            or not isinstance(bots, Sequence)
            or not bots
        ):
            continue
        radii: list[float] = []
        for bot in bots:
            try:
                radii.append(float(bot["character"]["bb"]["radius"]))
            except (KeyError, TypeError, ValueError):
                continue
        if not radii:
            continue
        if len(set(radii)) > 1:
            limitations.append("bb_radius_mixed_within_challenge_median")
        radius = float(statistics.median(radii))
        all_radii.append(radius)
        try:
            windows.append((float(window[0]), float(window[1]), radius))
        except (TypeError, ValueError):
            continue
    windows.sort()
    fallback = float(statistics.median(all_radii)) if all_radii else FALLBACK_TARGET_RADIUS_CM
    return windows, fallback, limitations


def _radius_at(
    windows: Sequence[tuple[float, float, float]], fallback: float, t: float,
) -> tuple[float, bool]:
    """(radius, measured). measured=False means t is not covered by any bb window and radius is the
    fallback constant — usable only for channel-domain emission, never as a measurement-domain geometric basis."""
    for lo, hi, radius in windows:
        if lo <= t <= hi:
            return radius, True
    return fallback, False


def _interpolate_in_life(
    points: Sequence[tuple[float, float, float, float]],
    life_start: float,
    life_end: float,
    t: float,
) -> tuple[float, float, float] | None:
    """Linearly interpolate the target position between round frames within one life window; outside the window (death gap) returns None."""
    lo = bisect.bisect_left(points, (life_start - _LIFE_FRAME_EPSILON_S,))
    hi = bisect.bisect_right(points, (life_end + _LIFE_FRAME_EPSILON_S, math.inf))
    if lo >= hi:
        return None
    index = bisect.bisect_right(points, (t, math.inf, math.inf, math.inf), lo, hi) - 1
    if index < lo:
        first = points[lo]
        return first[1], first[2], first[3]
    if index >= hi - 1:
        last = points[index]
        return last[1], last[2], last[3]
    left, right = points[index], points[index + 1]
    span = right[0] - left[0]
    weight = (t - left[0]) / span if span > 0 else 0.0
    return (
        left[1] + (right[1] - left[1]) * weight,
        left[2] + (right[2] - left[2]) * weight,
        left[3] + (right[3] - left[3]) * weight,
    )


def build_telemetry_visual_result(
    round_dir: Path,
    round_number: int,
    *,
    canonical_window: tuple[float, float],
    fov_fallback: float = 103.0,
    analysis_ref: str | None = None,
    file_names: Mapping[str, str] | None = None,
    frozen_round_meta: Mapping | None = None,
) -> dict:
    """Ground-truth sidecar directory -> visual_result with the same shape as the CV path (px domain, virtual 1920x1080).

    analysis_ref / file_names: entry point for the frozen copies on the Aiming Cookie worker side —
    analysis_ref binds to analysis:{job_id} (the family adapter and evidence submission validate against it),
    file_names explicitly maps the frozen file names (round.jsonl / views_NN.jsonl / inputs_NN.jsonl).
    frozen_round_meta: this round's identity on the frozen path (targets/t_start passed through from the ingested meta).
    When given, no rounds_index is read at all — the shared index is a live file (later imports overwrite it), and a (round,
    file) hit would mistake a new round's identity for an old one; missing targets use the whole-round fallback, never re-reading the shared
    index. The defaults keep the source-directory layout and derived refs, so pure source-directory consumers are unaffected.
    """
    round_dir = Path(round_dir)
    window_start = int(canonical_window[0])
    window_end = int(canonical_window[1])
    if window_start < 0 or window_end <= window_start:
        raise ValueError("canonical_window must be a bounded half-open range")
    if not 1.0 <= fov_fallback <= 179.0:
        raise ValueError("fov_fallback is out of range")
    name_overrides = {
        key: value
        for key, value in (file_names or {}).items()
        if isinstance(value, str) and value
    }
    frames_name = name_overrides.get("round", f"round_{round_number:02d}.jsonl")
    views_name = name_overrides.get("views", f"views_{round_number:02d}.jsonl")
    inputs_name = name_overrides.get("inputs", f"inputs_{round_number:02d}.jsonl")
    analysis_ref = analysis_ref or f"analysis:telemetry:{round_dir.name}:round:{round_number:02d}"

    limitations: list[str] = []

    def add_limitation(code: str) -> None:
        if code not in limitations:
            limitations.append(code)

    manifest = _read_json(round_dir / "merge_manifest.json")
    if frozen_round_meta is not None:
        index_entry = _frozen_round_meta_entry(frozen_round_meta)
    else:
        index_entry, index_limitations = _load_round_index_entry(
            round_dir, manifest, round_number,
        )
        limitations.extend(index_limitations)
    radius_windows, fallback_radius, bb_limitations = _build_radius_lookup(round_dir)
    limitations.extend(bb_limitations)

    positions, first_frame_t, frames_malformed = _load_round_target_positions(
        round_dir, round_number, frames_name, return_malformed_count=True,
    )
    views, views_malformed = _load_views(
        round_dir, round_number, views_name, return_malformed_count=True,
    )
    click_times, inputs_malformed = _load_click_times(
        round_dir, round_number, inputs_name, return_malformed_count=True,
    )
    if frames_malformed:
        add_limitation("round_jsonl_malformed_lines_skipped")
    if views_malformed:
        add_limitation("views_jsonl_malformed_lines_skipped")
    if inputs_malformed:
        add_limitation("inputs_jsonl_malformed_lines_skipped")
    if not views:
        raise ValueError("telemetry sidecar views are unavailable")
    if not positions:
        raise ValueError("telemetry sidecar round frames are unavailable")

    if index_entry is not None:
        targets: dict[int, dict] = {}
        for target in index_entry.get("targets") or []:
            if not isinstance(target, Mapping):
                continue
            try:
                tid = int(target["tid"])
                addr = int(target["addr"])
            except (KeyError, TypeError, ValueError):
                continue
            lives = []
            for life in target.get("lives") or []:
                try:
                    lives.append((float(life["t_start"]), float(life["t_end"])))
                except (KeyError, TypeError, ValueError):
                    continue
            targets[tid] = {"addr": addr, "lives": lives}
        if not targets and frozen_round_meta is None:
            add_limitation("rounds_index_targets_unreadable_addr_dedup_identity")
    else:
        targets = {}
    if not targets:
        add_limitation("lives_unavailable_whole_round_window")
        next_tid = 0
        for addr, points in sorted(positions.items()):
            if not points:
                continue
            targets[next_tid] = {
                "addr": addr,
                "lives": [(points[0][0], points[-1][0])],
            }
            next_tid += 1
    if not targets:
        raise ValueError("telemetry sidecar targets are unavailable")

    origin_t: float | None = None
    if index_entry is not None:
        for key in ("origin_t", "t_start"):
            try:
                origin_t = float(index_entry[key])
                break
            except (KeyError, TypeError, ValueError):
                continue
    if origin_t is None:
        origin_t = first_frame_t
    if origin_t is None:
        raise ValueError("telemetry sidecar round time origin is unavailable")

    def to_canonical_ms(source_t: float) -> int:
        return window_start + int(round((source_t - origin_t) * 1000.0))

    fovs = [fov for _, _, _, fov in views if fov is not None]
    selector_fov = float(statistics.median(fovs)) if fovs else float(fov_fallback)
    hfov_half = math.radians(selector_fov) / 2.0
    vfov_half = math.atan(
        (VIEWPORT_HEIGHT_PX / VIEWPORT_WIDTH_PX) * math.tan(hfov_half)
    )
    focal_px = _focal_length_px(selector_fov)

    crosshair_samples: list[dict] = []
    track_samples: dict[int, list[dict]] = {tid: [] for tid in sorted(targets)}
    center_x = float(VIEWPORT_WIDTH_PX / 2.0)
    center_y = float(VIEWPORT_HEIGHT_PX / 2.0)
    target_entries: list[tuple[int, Sequence[tuple[float, float, float, float]], Sequence[tuple[float, float]], list[float] | None]] = []
    for tid in sorted(targets):
        target = targets[tid]
        lives = target["lives"]
        life_starts = [life[0] for life in lives]
        bisectable = all(
            life_starts[i] <= life_starts[i + 1] and lives[i][1] < life_starts[i + 1]
            for i in range(len(lives) - 1)
        )
        target_entries.append((
            tid,
            positions.get(target["addr"], ()),
            lives,
            life_starts if bisectable else None,
        ))
    view_sample_count = 0
    previous_canonical: int | None = None
    for frame_t, pos, rot, _frame_fov in views:
        canonical_ms = to_canonical_ms(frame_t)
        if not window_start <= canonical_ms < window_end:
            add_limitation("frame_pts_outside_canonical_window")
            continue
        if previous_canonical is not None and canonical_ms <= previous_canonical:
            add_limitation("non_monotonic_frame_pts")
            continue
        if (
            previous_canonical is not None
            and canonical_ms - previous_canonical > _MAX_SAMPLE_GAP_MS
        ):
            add_limitation("visual_frame_gap")
        previous_canonical = canonical_ms
        view_sample_count += 1
        crosshair_samples.append({
            "canonical_time_ms": canonical_ms,
            "x": center_x,
            "y": center_y,
            "confidence": 1.0,
        })
        radius_cm, radius_measured = _radius_at(radius_windows, fallback_radius, frame_t)
        rotation = _camera_rotation(rot)
        for tid, points, lives, life_starts in target_entries:
            world = None
            if life_starts is not None:
                life_index = bisect.bisect_right(life_starts, frame_t) - 1
                if life_index >= 0:
                    life_start, life_end = lives[life_index]
                    if frame_t <= life_end:
                        world = _interpolate_in_life(
                            points, life_start, life_end, frame_t,
                        )
            else:
                for life_start, life_end in lives:
                    if life_start <= frame_t <= life_end:
                        world = _interpolate_in_life(
                            points, life_start, life_end, frame_t,
                        )
                        break
            if world is None:
                continue
            x, y, depth = _camera_coordinates(world, pos, rotation)
            if depth <= 0:
                add_limitation("target_behind_camera_skipped")
                continue
            angular_radius = math.atan2(radius_cm, math.dist(world, pos))
            if not _inside_frustum(x, y, depth, hfov_half, vfov_half, angular_radius):
                add_limitation("target_outside_frustum_skipped")
                continue
            px_x = center_x + focal_px * (x / depth)
            px_y = center_y - focal_px * (y / depth)
            px_radius = angular_radius * focal_px
            track_samples[tid].append({
                "canonical_time_ms": canonical_ms,
                "x": px_x,
                "y": px_y,
                "visible_radius": px_radius if radius_measured else None,
                "confidence": 1.0,
                "measurement_source": "telemetry_world_projection",
            })
            if not radius_measured:
                add_limitation("target_radius_measurement_unavailable")
    if view_sample_count == 0:
        raise ValueError("telemetry sidecar views fall outside the canonical window")

    def build_event(kind: str, time_ms: int, actor_refs: list[str], attributes: dict) -> dict:
        return {
            "event_id": "",
            "event_kind": kind,
            "start_ms": time_ms,
            "end_ms": time_ms,
            "actor_refs": actor_refs,
            "source_refs": [analysis_ref],
            "confidence": 1.0,
            "attributes": attributes,
            "limitations": [],
        }

    kill_events: list[dict] = []
    birth_events: list[dict] = []
    for tid in sorted(targets):
        track_ref = f"{analysis_ref}:target-track:{tid}"
        for life_start, life_end in sorted(targets[tid]["lives"]):
            birth_ms = to_canonical_ms(life_start)
            death_ms = to_canonical_ms(life_end)
            if window_start <= birth_ms < window_end:
                birth_events.append(build_event(
                    "target_change_point", birth_ms, [track_ref],
                    {"change_kind": "life_birth"},
                ))
            if window_start <= death_ms < window_end:
                kill_events.append(build_event("kill", death_ms, [track_ref], {}))
    shot_events = [
        build_event("shot", to_canonical_ms(t), [], {})
        for t in click_times
        if window_start <= to_canonical_ms(t) < window_end
    ]
    selected: list[dict] = []
    for group in (kill_events, birth_events, shot_events):
        group.sort(key=lambda event: event["start_ms"])
        selected.extend(group)
    if len(selected) > _EVENT_BUNDLE_LIMIT:
        add_limitation("visual_event_budget_exceeded")
        priority = {id(event): rank for rank, group in enumerate(
            (kill_events, birth_events, shot_events)
        ) for event in group}
        selected.sort(key=lambda event: (event["start_ms"], priority[id(event)]))
        selected = selected[:_EVENT_BUNDLE_LIMIT]
    selected.sort(key=lambda event: event["start_ms"])
    events = []
    for index, event in enumerate(selected, 1):
        event["event_id"] = f"{analysis_ref}:event:telemetry:{index}"
        events.append(event)
    events.sort(key=lambda item: (item["start_ms"], item["event_id"]))

    disable_all = any(code in limitations for code in _DISABLE_ALL_LIMITATIONS)
    quality = {
        "status": "limited" if disable_all or limitations else "accepted",
        "enabled_metric_families": [] if disable_all else list(ALL_METRIC_FAMILIES),
        "limitations": list(limitations),
    }

    scenario_hash = f"external-telemetry:{round_dir.name}"
    selector = {
        "schema_version": "visual_runtime_selector.v1",
        "scenario_hash": scenario_hash,
        "resolution": [VIEWPORT_WIDTH_PX, VIEWPORT_HEIGHT_PX],
        "canonical_video_mapping_version": TELEMETRY_TIME_MAPPING_VERSION,
        "fov": selector_fov,
    }
    profile = build_telemetry_quality_profile_v2(selector=selector)

    sample_sets: list[dict] = []
    channels: list[dict] = []

    def add_channel(
        channel_key: str,
        points: list[list[float]],
        coverage: float,
        extra_limitations: Sequence[str] = (),
    ) -> None:
        sample_ref = f"{analysis_ref}:samples:{channel_key.replace('.', '-')}"
        sample_sets.append({
            "sample_set_id": sample_ref,
            "channel_key": channel_key,
            "unit": "px",
            "points": points,
        })
        channels.append({
            "channel_key": channel_key,
            "source_refs": [analysis_ref],
            "coordinate_space": "capture_coordinates",
            "unit": "px",
            "sample_rate_semantics": "source_pts_irregular",
            "samples_ref": sample_ref,
            "coverage": min(1.0, coverage),
            "confidence_summary": 1.0,
            "transform_version": TELEMETRY_PRODUCER_VERSION,
            "limitations": [*quality["limitations"], *extra_limitations],
        })

    add_channel(
        "crosshair.position_x",
        [[s["canonical_time_ms"], s["x"]] for s in crosshair_samples],
        len(crosshair_samples) / view_sample_count,
    )
    add_channel(
        "crosshair.position_y",
        [[s["canonical_time_ms"], s["y"]] for s in crosshair_samples],
        len(crosshair_samples) / view_sample_count,
    )
    track_summaries: list[dict] = []
    ordered_tids = sorted(track_samples)
    for tid in ordered_tids:
        samples = track_samples[tid]
        add_channel(
            f"target.{tid}.position_x",
            [[s["canonical_time_ms"], s["x"]] for s in samples],
            len(samples) / view_sample_count,
        )
        add_channel(
            f"target.{tid}.position_y",
            [[s["canonical_time_ms"], s["y"]] for s in samples],
            len(samples) / view_sample_count,
        )
        radius_fallback_used = any(s["visible_radius"] is None for s in samples)
        add_channel(
            f"target.{tid}.visible_radius",
            [
                [
                    s["canonical_time_ms"],
                    s["visible_radius"] if s["visible_radius"] is not None else fallback_radius,
                ]
                for s in samples
            ],
            len(samples) / view_sample_count,
            extra_limitations=(
                ["visible_radius_fallback_constant"] if radius_fallback_used else []
            ),
        )
        track_summaries.append({
            "track_ref": f"{analysis_ref}:target-track:{tid}",
            "identity_source": "telemetry_addr_identity",
            "visible_radius_px": (
                float(statistics.median(
                    s["visible_radius"] if s["visible_radius"] is not None else fallback_radius
                    for s in samples
                ))
                if samples
                else 0.0
            ),
            "sample_count": len(samples),
            "coverage": min(1.0, len(samples) / view_sample_count),
            "limitations": [
                *bb_limitations,
                *(["visible_radius_fallback_constant"] if radius_fallback_used else []),
            ],
        })

    signal_bundle = {
        "schema_version": "signal_bundle.v1",
        "analysis_ref": analysis_ref,
        "canonical_time_window_ref": f"{analysis_ref}:canonical-window",
        "visual_quality_profile_ref": profile["profile_ref"],
        "observed_visual_domain": selector,
        "channels": channels,
    }
    event_bundle = {
        "schema_version": "event_bundle.v1",
        "analysis_ref": analysis_ref,
        "events": events,
        "outcome_associations": [],
    }
    validate_signal_bundle_v1(signal_bundle)
    validate_event_bundle_v1(event_bundle)

    completeness = (
        "partial"
        if any(code in limitations for code in (
            "visual_frame_gap",
            "frame_pts_outside_canonical_window",
            "non_monotonic_frame_pts",
            "visual_event_budget_exceeded",
        ))
        else "complete"
    )
    window = {
        "schema_version": "canonical_time_window.v1",
        "start_ms": window_start,
        "end_ms": window_end,
        "duration_ms": window_end - window_start,
        "window_semantics": "half_open",
        "timebase_version": TELEMETRY_TIMEBASE_VERSION,
        "start_source": "telemetry_canonical_window_argument",
        "end_source": "telemetry_canonical_window_argument",
        "warnings": [],
    }
    return {
        "schema_version": VISUAL_SIGNAL_SCHEMA_VERSION,
        "analysis_ref": analysis_ref,
        "canonical_time_window": window,
        "video_time_mapping": {
            "schema_version": TELEMETRY_TIME_MAPPING_VERSION,
            "source_pts_origin_ms": origin_t * 1000.0,
            "canonical_origin_ms": window_start,
            "mapping_method": "telemetry_sidecar_t_domain",
            "timebase_version": TELEMETRY_TIMEBASE_VERSION,
        },
        "visual_quality_profile_ref": profile["profile_ref"],
        "visual_runtime_selector": selector,
        "quality": quality,
        "completeness": completeness,
        "track_summaries": track_summaries,
        "signal_bundle": signal_bundle,
        "event_bundle": event_bundle,
        "sample_sets": sample_sets,
        "local_samples": {
            "crosshair.position": crosshair_samples,
            **{
                f"target.{tid}.position": track_samples[tid]
                for tid in ordered_tids
            },
        },
        "safe_summary": {
            "schema_version": "visual_signal_summary.v1",
            "status": "available",
            "producer_version": TELEMETRY_PRODUCER_VERSION,
            "quality_status": quality["status"],
            "enabled_metric_families": list(quality["enabled_metric_families"]),
            "track_count": len(track_summaries),
            "observation_count": view_sample_count,
            "target_coverage": (
                sum(len(track_samples[tid]) for tid in ordered_tids)
                / (view_sample_count * max(len(ordered_tids), 1))
            ),
            "crosshair_coverage": len(crosshair_samples) / view_sample_count,
            "completeness": completeness,
            "event_counts": {
                kind: sum(1 for event in events if event["event_kind"] == kind)
                for kind in sorted({event["event_kind"] for event in events})
            },
            "limitations": list(quality["limitations"]),
        },
        "limitations": list(quality["limitations"]),
    }


def build_telemetry_quality_profile_v2(*, selector: dict) -> dict:
    """Minimal visual quality profile in v2 shape (producer_id=external_telemetry).

    CV video detection is retired and world projection is the only authoritative source: the px-domain ground truth is defined by that projection, so the detection
    error against ground truth is zero by construction, and there is no producer-level degradation disclosure (status=accepted); per-round
    data quality issues (off-screen/gaps, etc.) are only recorded as runtime quality limitations, not in the
    profile, to avoid a runtime/profile convention mismatch.
    profile_ref encodes the quantized fov (rounded to an integer against jitter): the px/rad scale changes with fov,
    so runs with different fovs are not comparable under the exact ref match of history_trends.
    """
    from .visual_signal_contract import build_visual_quality_profile_v2

    profile = build_visual_quality_profile_v2(
        producer_id=TELEMETRY_PRODUCER_ID,
        producer_version=TELEMETRY_PRODUCER_VERSION,
        annotation_set_ref="annotation-set:external-telemetry-sidecars.v1",
        annotation_protocol_version="telemetry_geometry_protocol.v1",
        coordinate_space="capture_pixels",
        calibration_context={
            "detector_config_ref": "detector-config:telemetry-world-projection.v1",
            "hud_mask_version": None,
            "annotated_map_or_background_labels": ["external-telemetry-sidecar"],
            "annotated_target_appearance_labels": ["world-projected-target"],
        },
        validated_selectors=[selector],
        required_selector_keys_by_metric_family={
            family: [
                "scenario_hash",
                "resolution",
                "canonical_video_mapping_version",
            ]
            for family in ALL_METRIC_FAMILIES
        },
        required_quality_fields_by_metric_family={
            family: [
                "center_error_median_px",
                "center_error_p95_px",
                "radius_or_hitbox_error_px",
                "minimum_coverage",
            ]
            for family in ALL_METRIC_FAMILIES
        },
        compatibility_predicate_version="visual_runtime_compatibility.v2",
        acceptance_thresholds={
            "center_error_median_px": 4.0,
            "center_error_p95_px": 7.0,
            "radius_or_hitbox_error_px": 2.0,
            "false_positive_rate": 0.05,
            "identity_switch_rate": 0.01,
            "occlusion_reentry_accuracy": 0.95,
            "minimum_coverage": 0.95,
        },
        validation_results={
            "center_error_median_px": 0.0,
            "center_error_p95_px": 0.0,
            "radius_or_hitbox_error_px": 0.0,
            "false_positive_rate": 0.0,
            "identity_switch_rate": 0.0,
            "occlusion_reentry_accuracy": 1.0,
            "minimum_coverage": 1.0,
        },
        validated_metric_families=list(ALL_METRIC_FAMILIES),
        status="accepted",
        limitations=[],
    )
    fov = selector.get("fov")
    if isinstance(fov, (int, float)) and not isinstance(fov, bool) and math.isfinite(float(fov)):
        profile["profile_ref"] = f"{profile['profile_ref']}:fov{int(round(float(fov)))}"
    return profile
