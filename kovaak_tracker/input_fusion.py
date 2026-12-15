"""Dual-source input fusion: raw-input trace + external telemetry inputs.

Fusion module (contract: ``.zcode/fusion-spec-1005.md``). Inputs: the Raw Input trace point list
(decoded by ``decode_mouse_snapshot_bytes``; ``timestamp_ms`` is epoch milliseconds, naturally in the same domain as
canonical_time_window) and telemetry events; outputs two kinds of facts for the family analyzers
to consume:

- **Press-edge sequence** (with source annotation): telemetry inputs L_down edges (the producer's shot
  events) take precedence; rising edges of trace buttons bit0 backfill/cross-validate. An edge-time difference between the two sources of
  |telemetry − trace| <= ``PRESS_EDGE_MATCH_TOLERANCE_MS`` counts as matched
  (the telemetry time is taken; residual = trace − telemetry goes into the metric limitation); edges seen in only one source
  are kept under that source. Measured (run 54101, 133:133 edges): median residual 2ms, max 18ms,
  all paired 1:1 under a 20ms tolerance.
- **Aim-movement onset time sequence**: trace dx/dy × ``deg_per_count`` (with
  counts_per_360 = cm_per_360 × DPI / 2.54 derived back from ``cm_per_360`` and DPI) is aggregated over
  ``MOTION_WINDOW_MS`` buckets into an angular-velocity stream; movement onset after an anchor event = the start of the first
  bucket (angular velocity >= threshold and velocity direction toward the target).
- **Angular-position sequence** (``build_angular_position_series``): in-window dx/dy accumulated point by point
  × deg/count gives ``(t_ms, yaw_deg, pitch_deg)`` (yaw positive to the right and wrapped to ±180,
  pitch follows the screen convention dy positive = down = increasing), so the tracking family can project real mouse motion
  (the telemetry crosshair is always pinned to the viewport center) back into kinematic analysis.

The bearing toward the target uses the projected angular domain (px offset -> atan, with the same focal-length semantics as the
rectilinear projection of telemetry_signals; mouse dy positive = down = pitch decreasing, so the
pitch component is negated). A linear px difference distorts the direction judgment of the linear combination at large off-axis angles and produces
long-tail onsets on the order of hundreds of ms (measured on run 54095 chain anchors), so the atan angular domain is mandatory
(atan angular-domain p90 = 108ms on the same round).

The module is pure computation with no IO and deterministic results; empty input gives empty results (consumers degrade to unavailable),
and invalid parameters raise ``InputFusionError``.
"""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from collections.abc import Mapping, Sequence


class InputFusionError(ValueError):
    """Invalid fusion input parameters (fail-closed for tampered payloads)."""


FUSION_VERSION = "input_fusion.v1"

PRESS_EDGE_MATCH_TOLERANCE_MS = 20
LEFT_BUTTON_BIT = 1
MOTION_WINDOW_MS = 20
MOTION_ONSET_THRESHOLD_DEG_S = 50.0
MOTION_ONSET_MAX_SEARCH_MS = 1500
VIEWPORT_CENTER_X_PX = 960.0
VIEWPORT_CENTER_Y_PX = 540.0


def counts_per_360(cm_per_360: float, dpi: float) -> float:
    """cm/360 + DPI -> mouse counts needed for a 360° turn (counts = inches × DPI)."""
    cm = float(cm_per_360)
    dots = float(dpi)
    if not math.isfinite(cm) or not math.isfinite(dots) or cm <= 0 or dots <= 0:
        raise InputFusionError("cm_per_360 and dpi must be positive finite numbers")
    return cm * dots / 2.54


def deg_per_count(cm_per_360: float, dpi: float) -> float:
    """Angle (deg) per mouse count: 360 / counts_per_360."""
    return 360.0 / counts_per_360(cm_per_360, dpi)


def left_press_edges(
    points: Sequence[Mapping[str, int]],
    *,
    start_ms: int,
    end_ms: int,
) -> list[int]:
    """trace point list -> left-button (bit0) rising-edge times within the window, ascending.

    Same semantics as the existing ``_raw_left_button_rising_edges``: previous in-window point not pressed and current
    point pressed = one edge; points outside the window bounds take no part in state propagation (the first in-window point cannot form an edge).
    """
    edges: list[int] = []
    previous_pressed: bool | None = None
    for point in points:
        time_ms = int(point["timestamp_ms"])
        if not start_ms <= time_ms < end_ms:
            continue
        pressed = bool(int(point["buttons"]) & LEFT_BUTTON_BIT)
        if previous_pressed is False and pressed:
            edges.append(time_ms)
        previous_pressed = pressed
    return edges


def _ordered_press_matches(trace: list[int], telemetry: list[int], tolerance: int) -> dict[int, int]:
    """Prefix DP. Each row stores only trace prefixes inside this telemetry edge's window.

    Scores compare by count, negative cost, then the two selected index sets.
    Earlier edges occupy higher bits, so equal-cost paths prefer earlier trace
    indices, then earlier telemetry indices. The two sets pair in sorted order.
    """
    previous = [(0, 0, 0, 0)]
    previous_lo = 0
    for j, time in enumerate(telemetry):
        lo = bisect_left(trace, time - tolerance)
        hi = bisect_right(trace, time + tolerance, lo)
        if lo == hi:
            continue
        # To the right of its window, the previous row keeps its last score.
        last = len(previous) - 1
        row = [previous[min(lo - previous_lo, last)]]
        telemetry_bit = 1 << (len(telemetry) - 1 - j)
        for i in range(lo, hi):
            k = i - previous_lo
            count, cost, traces, times = previous[min(k, last)]
            match = (count + 1, cost - abs(trace[i] - time),
                     traces | (1 << (len(trace) - 1 - i)), times | telemetry_bit)
            row.append(max(match, row[-1], previous[min(k + 1, last)]))
        previous, previous_lo = row, lo
    _, _, traces, times = previous[-1]
    trace_indices = (i for i, bit in enumerate(f"{traces:0{len(trace)}b}") if bit == "1")
    telemetry_indices = (j for j, bit in enumerate(f"{times:0{len(telemetry)}b}") if bit == "1")
    return dict(zip(telemetry_indices, trace_indices))


def fuse_press_edges(
    trace_edge_ms: Sequence[int],
    telemetry_edge_ms: Sequence[int],
    *,
    tolerance_ms: int = PRESS_EDGE_MATCH_TOLERANCE_MS,
) -> dict:
    """Mutual-backup fusion of press edges from two sources: telemetry first, trace backfills/cross-validates.

    Order-preserving pairing within the tolerance window: first maximize the number of matches, then minimize the total absolute residual, with ties preferring the earlier
    trace edge. A matched pair takes the telemetry time (source ``telemetry``), residual
    = trace − telemetry; edges seen only in trace become backfill (source ``trace``).

    Returns ``{"edges": [...], "validation": {...}}``; edges are sorted by time_ms ascending,
    edge = ``{time_ms, source, matched, residual_ms}`` (residual_ms is only carried by
    matched telemetry edges).
    """
    if tolerance_ms < 0:
        raise InputFusionError("tolerance_ms must be non-negative")
    trace_edges = [int(value) for value in trace_edge_ms]
    telemetry_edges = [int(value) for value in telemetry_edge_ms]
    if trace_edges != sorted(trace_edges) or telemetry_edges != sorted(telemetry_edges):
        raise InputFusionError("press edge series must be sorted")
    matches = _ordered_press_matches(trace_edges, telemetry_edges, tolerance_ms)
    used = set(matches.values())
    residuals: list[int] = []
    edges: list[dict] = []
    matched_count = len(matches)
    for j, telemetry_time in enumerate(telemetry_edges):
        best_index = matches.get(j)
        if best_index is None:
            edges.append({
                "time_ms": telemetry_time,
                "source": "telemetry",
                "matched": False,
                "residual_ms": None,
            })
            continue
        residual = trace_edges[best_index] - telemetry_time
        residuals.append(residual)
        edges.append({
            "time_ms": telemetry_time,
            "source": "telemetry",
            "matched": True,
            "residual_ms": residual,
        })
    for index, trace_time in enumerate(trace_edges):
        if index not in used:
            edges.append({
                "time_ms": trace_time,
                "source": "trace",
                "matched": False,
                "residual_ms": None,
            })
    edges.sort(key=lambda edge: (edge["time_ms"], edge["source"]))
    ordered_residuals = sorted(residuals)
    middle = len(ordered_residuals) // 2
    residual_median = (
        float(
            ordered_residuals[middle]
            if len(ordered_residuals) % 2 == 1
            else (
                ordered_residuals[middle - 1] + ordered_residuals[middle]
            ) / 2.0
        )
        if ordered_residuals
        else None
    )
    validation = {
        "matched": matched_count,
        "telemetry_only": len(telemetry_edges) - matched_count,
        "trace_only": len(trace_edges) - matched_count,
        "residual_max_ms": max(map(abs, residuals), default=None),
        "residual_median_ms": residual_median,
    }
    return {"edges": edges, "validation": validation}


def bearing_toward_target(
    *,
    crosshair_x: float,
    crosshair_y: float,
    target_x: float,
    target_y: float,
    focal_px: float,
) -> tuple[float, float] | None:
    """Crosshair -> target bearing vector (mouse-count angular domain, not a unit vector).

    Mouse dx positive = right = yaw increasing; dy positive = down = pitch decreasing. To shrink the crosshair-target
    angular error, mouse motion should point the same way as ``(dyaw_err, -dpitch_err)``, where
    ``dyaw_err = atan2(target_x - crosshair_x, f)``,
    ``dpitch_err = atan2(crosshair_y - target_y, f)`` (positive when the target is above).
    Returns None when the target and the crosshair coincide (zero magnitude, no direction to judge).
    """
    focal = float(focal_px)
    if not math.isfinite(focal) or focal <= 0:
        raise InputFusionError("focal_px must be a positive finite number")
    bearing = (
        math.atan2(float(target_x) - float(crosshair_x), focal),
        -math.atan2(float(crosshair_y) - float(target_y), focal),
    )
    norm = math.hypot(*bearing)
    if norm <= 0.0:
        return None
    return bearing


def build_angular_speed_stream(
    points: Sequence[Mapping[str, int]],
    *,
    deg_per_count_value: float,
    window_ms: int = MOTION_WINDOW_MS,
) -> list[dict[str, float]]:
    """trace point list -> angular-velocity stream (fixed-window aggregation).

    Each bucket = ``{start_ms, deg_per_s, vx, vy}``: ``start_ms`` is the bucket start (a new bucket opens when the interval between the current
    point and the previous bucket start is >= window_ms, independent of point density); the angular velocity is
    the in-bucket displacement angle / the bucket's actual duration; ``(vx, vy)`` is the mean in-bucket count velocity (counts/ms,
    its direction is the mouse movement direction). The point list must be non-decreasing in time (already validated by the codec).
    """
    per_count = float(deg_per_count_value)
    window = int(window_ms)
    if not math.isfinite(per_count) or per_count <= 0:
        raise InputFusionError("deg_per_count must be a positive finite number")
    if window <= 0:
        raise InputFusionError("window_ms must be positive")
    stream: list[dict[str, float]] = []
    window_start: int | None = None
    degrees = 0.0
    dx_sum = 0
    dy_sum = 0
    for point in points:
        time_ms = int(point["timestamp_ms"])
        if window_start is None:
            window_start = time_ms
            degrees = 0.0
            dx_sum = 0
            dy_sum = 0
        elif time_ms - window_start >= window:
            duration_ms = time_ms - window_start
            stream.append({
                "start_ms": float(window_start),
                "deg_per_s": degrees / duration_ms * 1000.0,
                "vx": dx_sum / duration_ms,
                "vy": dy_sum / duration_ms,
            })
            window_start = time_ms
            degrees = 0.0
            dx_sum = 0
            dy_sum = 0
        degrees += math.hypot(int(point["dx"]), int(point["dy"])) * per_count
        dx_sum += int(point["dx"])
        dy_sum += int(point["dy"])
    return stream


def build_angular_position_series(
    points: Sequence[Mapping[str, int]],
    *,
    deg_per_count_value: float,
    start_ms: int,
    end_ms: int,
) -> list[tuple[int, float, float]]:
    """trace point list -> in-window angular-position series ``[(t_ms, yaw_deg, pitch_deg)]``.

    The position variant in the same family as ``build_angular_speed_stream``: with the first in-window point as the origin (0, 0),
    dx/dy is accumulated point by point × ``deg_per_count``; yaw is positive to the right and wrapped to ±180 (+180 maps to
    -180, half-open interval [-180, 180)); pitch follows the screen convention (dy positive = down = increasing,
    not wrapped; conversion to view angles is handled by the consumer per the -pitch convention of ``bearing_toward_target``).
    Only in-window points (``start_ms <= t < end_ms``, half-open window) take part in the accumulation;
    out-of-window points contribute no displacement; the point list must be time-monotonic (already validated by the codec). trace only carries relative
    counts, so the series is the in-window relative angular displacement with no absolute-heading semantics.
    """
    per_count = float(deg_per_count_value)
    start = int(start_ms)
    end = int(end_ms)
    if not math.isfinite(per_count) or per_count <= 0:
        raise InputFusionError("deg_per_count must be a positive finite number")
    if end <= start:
        raise InputFusionError("window must satisfy end_ms > start_ms")
    series: list[tuple[int, float, float]] = []
    yaw_deg = 0.0
    pitch_deg = 0.0
    for point in points:
        time_ms = int(point["timestamp_ms"])
        if not start <= time_ms < end:
            continue
        yaw_deg = (yaw_deg + int(point["dx"]) * per_count + 180.0) % 360.0 - 180.0
        pitch_deg += int(point["dy"]) * per_count
        series.append((time_ms, yaw_deg, pitch_deg))
    return series


def movement_onset_ms(
    stream: Sequence[Mapping[str, float]],
    *,
    anchor_ms: int,
    bearing: Sequence[float],
    threshold_deg_s: float = MOTION_ONSET_THRESHOLD_DEG_S,
    max_search_ms: int = MOTION_ONSET_MAX_SEARCH_MS,
) -> int | None:
    """Start of the first bucket after the anchor event with (angular velocity >= threshold and direction toward the target); None if there is none.

    Only buckets with ``start_ms >= anchor_ms`` are considered (movement entirely after the anchor; an arm swing already under way
    at the anchor is captured by the first subsequent bucket within <= window_ms). The threshold uses >= (the boundary value counts as onset);
    the direction test is: dot product of the mouse-velocity unit vector and the bearing vector > 0. A zero bearing vector is excluded by the caller
    beforehand (the case where ``bearing_toward_target`` returns None).
    """
    threshold = float(threshold_deg_s)
    search_limit = int(max_search_ms)
    if not math.isfinite(threshold) or threshold < 0:
        raise InputFusionError("threshold_deg_s must be a non-negative finite number")
    if search_limit < 0:
        raise InputFusionError("max_search_ms must be non-negative")
    bearing_x = float(bearing[0])
    bearing_y = float(bearing[1])
    bearing_norm = math.hypot(bearing_x, bearing_y)
    if bearing_norm <= 0.0:
        return None
    bearing_x /= bearing_norm
    bearing_y /= bearing_norm
    for bucket in stream:
        start_ms = int(bucket["start_ms"])
        if start_ms < anchor_ms:
            continue
        if start_ms - anchor_ms > search_limit:
            break
        if float(bucket["deg_per_s"]) < threshold:
            continue
        vx = float(bucket["vx"])
        vy = float(bucket["vy"])
        velocity_norm = math.hypot(vx, vy)
        if velocity_norm <= 0.0:
            continue
        if (vx / velocity_norm) * bearing_x + (vy / velocity_norm) * bearing_y > 0.0:
            return start_ms
    return None


__all__ = [
    "FUSION_VERSION",
    "LEFT_BUTTON_BIT",
    "MOTION_ONSET_MAX_SEARCH_MS",
    "MOTION_ONSET_THRESHOLD_DEG_S",
    "MOTION_WINDOW_MS",
    "PRESS_EDGE_MATCH_TOLERANCE_MS",
    "VIEWPORT_CENTER_X_PX",
    "VIEWPORT_CENTER_Y_PX",
    "InputFusionError",
    "bearing_toward_target",
    "build_angular_position_series",
    "build_angular_speed_stream",
    "counts_per_360",
    "deg_per_count",
    "fuse_press_edges",
    "left_press_edges",
    "movement_onset_ms",
]
