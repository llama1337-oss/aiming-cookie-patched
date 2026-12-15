"""Telemetry-observed scenario features + discrimination tree (phase 1).

Observed-feature bundle of the scenario-classification layer: from the raw frozen sidecar files (round/views/inputs/bb +
merge_manifest epoch anchor), compute fire-control / click-error / rhythm / angular-velocity / activity / geometry / target-motion
features, and give a family+subdomain candidate via the agreed discrimination tree.

Red lines and conventions (locked in during implementation):
- All features are computed from the raw sidecar files; going through event_bundle is forbidden (its 512-event truncation would destroy the rhythm features);
- kills only use the official pairing/matched kills (argument official_kills, from
  ExternalTelemetryRun meta.pairing.perf_official.kills) — deaths≠kills,
  cleaned disappearance counts are banned; when official kills are missing, the clicks_per_kill/kill-related branches are set absent;
- the discrimination window uses the official challenge window (canonical epoch ms mapped into the sidecar t domain via merge_manifest.alignment.
  s_epoch_of_t0, then clipped to the round's data range), not the cleaner round boundaries
  (between-round freeplay contamination); without an official window it degrades to the whole round and records a limitation;
- when bb.json is missing, the geometric features (ang_radius_med/dist_med) are set absent and a limitation is recorded;
  the 30cm fallback is not used;
- activity counts apply churn filtering (lives <200ms are dropped): scenario-spawned objects would inflate raw counts;
- angular-velocity rot differences drop samples with dt>0.2s; horizontal differences wrap ±180°;
- geometric projection shares the math of telemetry_signals (its readers and angle functions are reused directly, not rewritten).

Thresholds (magnitudes measured on six final_0831 rounds, not production thresholds; for the acceptance table see Progress):
- hold_frac>0.6 or cpm<30 → tracking: Controlsphere 0.981/2.0, HumStrafe
  0.904/5.8; clicking types 0.17-0.22/95-142;
- moving_time_share>0.5 → dynamic: pasu 0.504, other clicking types ≤0.42;
  note this branch must come before the alive_mean concurrency-grid branch — map objects push pasu's alive_mean
  up to 9.97 (>1wall6targets' 7.95), so checking alive first would misjudge dynamic as static;
- alive_mean>4 → static_clicking concurrency grid: bean 4.98, 1wall 7.95;
- precision subdomain (lt1>0.7 and cv<0.4 and ang_radius<1° and dist>3000):
  1wall 1.0/0.178/0.898°/3826 all hit; bean's ang_radius of 1.235° falls just outside;
- speed subdomain (flick): the task's original condition err_p10>3° and cv>0.6 has no matching
  sample in final_0831 (Valorant 2.49°/0.304); the empirically separable flick signature is the click-time error
  err_at_click_p50 (Valorant 5.13° vs clicking types ≤0.67°); the two paths are OR-ed;
- target-switch decision inside the sustained-fire branch (0906 direction correction; measured 0901/0904, n=1 per class):
  scoring-structure prior with a one-vote veto + behavioral signature. Scenarios whose official scoring penalizes misses/elapsed time
  (Humanoid Strafe family: ScorePerTime=1.0 → .perf score events with a -1 negative
  delta every second) keep losing points under hold-to-spray, and the rational play is to stop once the target is down — the target-switch structure does not hold, so they fall straight to
  tracking; score-neutral scenarios (TileFrenzy family: ScorePerKill=1.0, .perf score events
  with zero negative deltas, hundreds of misses without deductions) make spraying during target switches free, so holding fire down is the rational strategy —
  official kill rate >=0.2/s → target_switching (TileFrenzy 1.41/s vs HumStrafe
  0.087/s, Controlsphere 0); when the official window is not adopted it defers to the error-spike rate
  err_spike_rate_per_s >= 0.3/s as a fallback (TileFrenzy 0.91/s, pure tracking 0,
  HumStrafe <=0.24/s; the weak-evidence channel keeps the hold>=0.97 held-down threshold — on the 0904 HumStrafe
  fallback rounds r7/r8 it was measured to flip wrongly without the threshold). Uncatalogued scenarios (prior None) degrade to
  behavioral-signature judgment;
- the hold_frac>=0.97 hard threshold of 9b5886a has been revoked: target-switching rounds also release the button on misses, so a hard hold
  threshold wrongly hurts real target switching; "whether the button was released in between" is the behavioral projection of the scoring-rule difference between the two scenario types, not a class
  boundary;
- the old bearing_delta_at_kill_med>60° → target_switching branch has been removed: measured in 0901,
  that signature points the wrong way (poll addr pooling + object jitter produce fake disappearances; Controlsphere with 0 kills scored
  75.96°>60° on it, while real target switching in TileFrenzy only got 51.53°); the feature stays in the bundle for diagnostics only;
- clicks_per_kill>1.5 and err_at_click_p50<1° → reclick (high HP);
- tracking with official kills∈{None,0} → invincible variant: the contract baseline dispatch
  only allows descriptive_only; the variant is expressed as a limitation (claim_ceiling is no longer lowered).
"""

from __future__ import annotations

import bisect
import copy
import math
import os
import statistics
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np

# Sidecar reading and geometry math shared with telemetry_signals (reused, not rewritten).
from .telemetry_signals import (
    _LIFE_FRAME_EPSILON_S,
    _build_radius_lookup,
    _load_round_target_positions,
    _load_views,
    _read_json,
    _read_jsonl,
    _wrap_pi,
)

SCENARIO_OBSERVED_PROFILE_SCHEMA_VERSION = "scenario_observed_profile.v1"

# ---- Discrimination-tree thresholds (final_0831 measured magnitudes, not production thresholds) ----
HOLD_FRAC_TRACKING_MAX = 0.6
CLICKS_PER_MIN_TRACKING_MAX = 30.0
MOVING_TIME_SHARE_DYNAMIC_MIN = 0.5
ALIVE_MEAN_CONCURRENT_MIN = 4.0
ERR_AT_CLICK_LT1_PRECISION_MIN = 0.7
INTER_CLICK_CV_PRECISION_MAX = 0.4
ANG_RADIUS_PRECISION_MAX_DEG = 1.0
DIST_PRECISION_MIN_CM = 3000.0
ERR_AT_CLICK_FLICK_MIN_DEG = 2.0
ERR_P10_FLICK_MIN_DEG = 3.0
INTER_CLICK_CV_FLICK_MIN = 0.6
# Target-switch decision inside the sustained-fire branch (0906 direction correction; measured 0901/0904, n=1 per class, not production thresholds):
# - scoring-structure prior with a one-vote veto (SCENARIO_SCORING_PRIOR below): penalty structures must not be judged as target switching;
# - official kill rate main signature: TileFrenzy 1.41/s is 7x above, HumStrafe 0.087/s is 2.3x below;
# - error-spike fallback (when the official window is not adopted): TileFrenzy 0.91/s, HumStrafe <=0.24/s,
#   pure tracking (Controlsphere) 0;
# - the hold_frac>=0.97 hard threshold of 9b5886a has been removed from the kill-rate main signature: real target switching also releases
#   the button on misses (the gap between TileFrenzy hold 0.981 and HumStrafe 0.9455 is the behavioral projection of the scoring-rule
#   difference, not a class boundary), so a hard hold threshold does harm; wrong flips are blocked by the scoring-structure prior.
# - the error-spike fallback keeps the held-down shape threshold (basis: 0904 measured regression): in weak-evidence scenarios without an official window,
#   the sidecar fallback rounds (r7/r8) of the HumStrafe 0904 session had hold 0.97+ and spikes 0.3+/s,
#   and without the threshold would wrongly flip to target switching — the weak-evidence channel stays conservative; only strong evidence (official kill rate) relaxes it.
KILL_RATE_SWITCH_MIN_PER_S = 0.2
ERR_SPIKE_RATE_SWITCH_MIN = 0.3
HELD_SWITCH_SAWTOOTH_MIN_HOLD_FRAC = 0.97
ERR_SPIKE_EXCURSION_MIN_DEG = 15.0
CLICKS_PER_KILL_RECLICK_MIN = 1.5
ERR_AT_CLICK_RECLICK_MAX_DEG = 1.0

# ---- Feature convention parameters ----
CHURN_MIN_LIFE_S = 0.2          # drop lives <200ms
_LIFE_GAP_SPLIT_S = 1.0         # a round-frame addr gap >1s ends a life
OMEGA_DT_MAX_S = 0.2            # upper bound of the rot-difference dt
CLICK_NEIGHBORHOOD_S = 0.06     # samples within ±60ms of the click time
NONCLICK_RADIUS_S = 0.25        # non-click period = >250ms from the nearest L_down
MOVING_SPEED_MIN_CM_S = 15.0    # target speed threshold
MIN_FEATURE_WINDOW_S = 5.0      # no feature conclusions when the discrimination window is shorter than this
_TIMEOUT_CENSOR_EPS_S = 0.05    # a life ending at the data end counts as timeout/censored, not a kill
_FLIP_SPEED_MIN_DEG_S = 30.0    # direction-flip counting threshold (>30°/s)

WINDOW_OFFICIAL = "official_pairing_window"
WINDOW_FULL_ROUND = "full_round_fallback"
LIMITATION_FULL_ROUND_FALLBACK = "observed_window_full_round_fallback"
LIMITATION_GEOMETRY_ABSENT = "observed_bb_absent_geometry_features_absent"

# ---- Scenario-level scoring-structure prior ("miss-penalty structure", 0906 direction correction) ----
# Keys are casefolded scenario names; values: True = penalty structure (scoring penalizes misses/elapsed time),
# False = neutral structure (kills are the only score source); uncatalogued scenarios have no prior (degrade to behavioral signatures).
# Basis (.sce official scoring fields + measured negative score deltas of .perf events, real machine 2026-08-31/09-01/09-04):
# - TileFrenzy 0901/0904: .sce ScorePerKill=1.0, no penalty fields; .perf score events
#   with 0 negative deltas (59/59 positive, misses 181/185 not deducted) → neutral, target-switch structure holds;
# - Humanoid Strafe 0904 / Humanoid Strafe Flat 0831: .sce ScorePerTime=1.0
#   (time penalty; ScoreLossPerMiss explicitly 0), .perf score events with a -1 negative delta every second
#   (13 each) → penalty structure, hold-to-spray keeps losing points, target-switch structure does not hold;
# - Controlsphere 0831/0901 (uncatalogued control): 0 negative score deltas, pure damage score,
#   0 kills, so the kill-rate signature blocks target switching; no prior needed.
SCENARIO_SCORING_PRIOR = {
    "tile frenzy 180 strafing tracking": False,
    "humanoid strafe": True,
    "humanoid strafe flat": True,
}
# Basis of the sustained-fire decision under a penalty structure (machine-readable basis suffix).
BASIS_SCORING_PENALIZES_FIRE = "sustained_hold_scoring_penalizes_fire"


def scenario_scoring_penalizes_fire(display_name: str | None) -> bool | None:
    """Scenario-level scoring-structure prior lookup; uncatalogued/empty names return None (no prior)."""
    if not isinstance(display_name, str) or not display_name.strip():
        return None
    return SCENARIO_SCORING_PRIOR.get(display_name.strip().casefold())

_FEATURE_KEYS = (
    "hold_frac",
    "mean_hold_ms",
    "clicks_per_min",
    "clicks_per_kill",
    "err_at_click_p50",
    "err_at_click_lt1deg_share",
    "err_p10",
    "err_spike_rate_per_s",
    "inter_click_cv",
    "omega_p99",
    "omega_frac_20_200",
    "dir_flips_per_s",
    "alive_mean",
    "bearing_delta_at_kill_med",
    "ang_radius_med",
    "dist_med",
    "moving_time_share",
    "target_speed_p50",
)


def _round(value: float | None, digits: int = 4) -> float | None:
    if value is None:
        return None
    value = float(value)
    return round(value, digits) if math.isfinite(value) else None


def _percentile(sorted_values: Sequence[float], share: float) -> float | None:
    if len(sorted_values) == 0:
        return None
    index = min(len(sorted_values) - 1, max(0, int(share * len(sorted_values))))
    return float(sorted_values[index])


def _median_sorted(sorted_values: Sequence[float]) -> float | None:
    """Same formula as statistics.median (middle value for odd counts, mean of the two middle values for even); accepts a sorted numpy array."""
    count = len(sorted_values)
    if count == 0:
        return None
    mid = count // 2
    if count % 2:
        return float(sorted_values[mid])
    return (float(sorted_values[mid - 1]) + float(sorted_values[mid])) / 2.0


def _dying_bearing_deg(
    world: _ObservedWorld,
    addr_lives: Mapping[int, list[tuple[float, float]]],
    addr: int,
    life_t0: float,
    life_t1: float,
    window_view_t: np.ndarray,
    window_view_pos: np.ndarray,
    *,
    neighborhood_s: float = 0.25,
) -> float | None:
    """Bearing (degrees) of the dying target near the death time; the selection convention matches
    _ObservedWorld.dying_target_bearing_deg (coverage is judged on any filtered life window of that addr,
    nearest sample first, earlier view on ties; interpolation is restricted to the dying life window)."""
    lo = int(np.searchsorted(window_view_t, life_t1 - neighborhood_s, side="left"))
    hi = int(np.searchsorted(window_view_t, life_t1 + neighborhood_s, side="right"))
    if hi <= lo:
        return None
    query_t = window_view_t[lo:hi]
    covered = np.zeros(hi - lo, dtype=bool)
    for other_t0, other_t1 in addr_lives.get(addr, ()):
        covered |= (query_t >= other_t0) & (query_t <= other_t1)
    if not covered.any():
        return None
    gaps = np.where(covered, np.abs(query_t - life_t1), np.inf)
    best = int(np.argmin(gaps))
    arrays = world._addr_arrays.get(addr)
    if arrays is None:
        return None
    segment = _interp_life_arrays(arrays, life_t0, life_t1)
    if segment is None:
        return None
    px, py, _pz = _interp_segment_xyz(query_t[best:best + 1], *segment)
    pos = window_view_pos[lo + best]
    return math.degrees(math.atan2(float(py[0]) - float(pos[1]), float(px[0]) - float(pos[0])))


def _view_direction(rot: Sequence[float]) -> tuple[float, float, float]:
    """View-direction unit vector under the UE4 convention (rot[0]=pitch, rot[1]=yaw) (same source as telemetry_signals)."""
    pitch = math.radians(float(rot[0]))
    yaw = math.radians(float(rot[1]))
    return (
        math.cos(pitch) * math.cos(yaw),
        math.cos(pitch) * math.sin(yaw),
        math.sin(pitch),
    )


def _angle_between_deg(a: Sequence[float], b: Sequence[float]) -> float:
    dot = max(-1.0, min(1.0, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
    return math.degrees(math.acos(dot))


def _load_button_edges(
    round_dir: Path,
    round_number: int,
    inputs_name: str | None = None,
) -> tuple[list[float], list[float]]:
    """Per-shot L_down/L_up edge times of inputs_NN.jsonl (source t domain, seconds), each ascending."""
    downs: list[float] = []
    ups: list[float] = []
    for record in _read_jsonl(round_dir / (inputs_name or f"inputs_{round_number:02d}.jsonl")):
        buttons = record.get("btn")
        if not isinstance(buttons, Sequence) or isinstance(buttons, str):
            continue
        try:
            edge_t = float(record["t"])
        except (KeyError, TypeError, ValueError):
            continue
        if any(button == "L_down" for button in buttons):
            downs.append(edge_t)
        if any(button == "L_up" for button in buttons):
            ups.append(edge_t)
    downs.sort()
    ups.sort()
    return downs, ups


def _presence_lives(
    positions: Mapping[int, Sequence[tuple[float, float, float, float]]],
) -> list[tuple[int, float, float]]:
    """Contiguous presence segments of round-frame addrs -> [(addr, t_start, t_end)] (no churn filtering).

    addrs are pooled and reused by the cleaner (they are not identities); only splitting on gaps approximates the real life windows.
    """
    lives: list[tuple[int, float, float]] = []
    for addr, points in positions.items():
        start: float | None = None
        prev_t: float | None = None
        for point in points:
            frame_t = point[0]
            if start is None:
                start = frame_t
            elif frame_t - prev_t > _LIFE_GAP_SPLIT_S:
                lives.append((addr, start, prev_t))
                start = frame_t
            prev_t = frame_t
        if start is not None and prev_t is not None:
            lives.append((addr, start, prev_t))
    lives.sort(key=lambda item: (item[1], item[0]))
    return lives


def _interp_life_arrays(
    addr_arrays: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray],
    life_t0: float,
    life_t1: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray] | None:
    """Point segment within a life window (t/x/y/z arrays); the slicing convention matches the segment of _interp_in_life."""
    t_arr, xs, ys, zs = addr_arrays
    lo = np.searchsorted(t_arr, life_t0 - _LIFE_FRAME_EPSILON_S, side="left")
    hi = np.searchsorted(t_arr, life_t1 + _LIFE_FRAME_EPSILON_S, side="right")
    if hi <= lo:
        return None
    return t_arr[lo:hi], xs[lo:hi], ys[lo:hi], zs[lo:hi]


def _interp_segment_xyz(
    query_t: np.ndarray,
    seg_t: np.ndarray,
    seg_x: np.ndarray,
    seg_y: np.ndarray,
    seg_z: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized linear interpolation within a life point segment (same arithmetic and clamp semantics as _interp_in_life).

    t < first point → exactly the first point; t >= last point → exactly the last point; adjacent points at the same time → the earlier point
    (weight=0, consistent with the old span<=0 branch); the interpolation formula is likewise
    left + (right - left) * ((t - left) / span).
    """
    count = int(seg_t.shape[0])
    if count == 1:
        return (
            np.full(query_t.shape, seg_x[0]),
            np.full(query_t.shape, seg_y[0]),
            np.full(query_t.shape, seg_z[0]),
        )
    index = np.searchsorted(seg_t, query_t, side="right") - 1
    left = np.clip(index, 0, count - 2)
    right = left + 1
    span = seg_t[right] - seg_t[left]
    weight = np.divide(
        query_t - seg_t[left], span, out=np.zeros_like(query_t), where=span > 0
    )
    px = seg_x[left] + (seg_x[right] - seg_x[left]) * weight
    py = seg_y[left] + (seg_y[right] - seg_y[left]) * weight
    pz = seg_z[left] + (seg_z[right] - seg_z[left]) * weight
    px = np.where(index < 0, seg_x[0], np.where(index >= count - 1, seg_x[count - 1], px))
    py = np.where(index < 0, seg_y[0], np.where(index >= count - 1, seg_y[count - 1], py))
    pz = np.where(index < 0, seg_z[0], np.where(index >= count - 1, seg_z[count - 1], pz))
    return px, py, pz


class _ObservedWorld:
    """Lightweight query view of one round's sidecar within the discrimination window (life-window interpolation / nearest target / activity counts).

    numpy-vectorized implementation: per life, one searchsorted cuts out the view interval and point segment, and one
    batch of arithmetic completes interpolation/angular error/distance reductions (the old per-frame × per-life bisect + list-slice
    was amplified ~100x by operation count in the frozen environment and was the main hotspot). External behavior (lives /
    alive_at / alive_mean / dying_target_bearing_deg / radius_at) is unchanged;
    alive_at is now built on demand (flat (view, life) pair arrays + cache).
    """

    def __init__(
        self,
        positions: Mapping[int, Sequence[tuple[float, float, float, float]]],
        views: Sequence[tuple[float, Sequence[float], Sequence[float], float | None]],
        radius_windows: Sequence[tuple[float, float, float]],
    ) -> None:
        self._positions = positions
        self.lives = [
            life for life in _presence_lives(positions)
            if life[2] - life[1] >= CHURN_MIN_LIFE_S
        ]
        self.radius_windows = list(radius_windows)

        view_count = len(views)
        self.view_t = np.fromiter(
            (item[0] for item in views), dtype=np.float64, count=view_count
        )
        self.view_pos = np.array(
            [item[1] for item in views], dtype=np.float64
        ).reshape(view_count, 3)
        pitch = np.radians(np.fromiter(
            (float(item[2][0]) for item in views), dtype=np.float64, count=view_count
        ))
        self.view_yaw = np.radians(np.fromiter(
            (float(item[2][1]) for item in views), dtype=np.float64, count=view_count
        ))
        cos_pitch = np.cos(pitch)
        self.view_fwd = np.stack(
            [cos_pitch * np.cos(self.view_yaw), cos_pitch * np.sin(self.view_yaw), np.sin(pitch)],
            axis=1,
        )
        self._addr_arrays: dict[int, tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = {}
        for addr, points in positions.items():
            if not points:
                continue
            flat = np.array(points, dtype=np.float64)
            self._addr_arrays[addr] = (flat[:, 0], flat[:, 1], flat[:, 2], flat[:, 3])

        # Per-life batch reductions: alive counts / minimum angular error (NaN = no living target) / nearest distance.
        alive_counts = np.zeros(view_count, dtype=np.int64)
        min_err = np.full(view_count, np.nan)
        min_dist = np.full(view_count, np.nan)
        pair_view_parts: list[np.ndarray] = []
        pair_life_parts: list[np.ndarray] = []
        pair_xyz_parts: list[np.ndarray] = []
        for life_index, (addr, life_t0, life_t1) in enumerate(self.lives):
            arrays = self._addr_arrays.get(addr)
            if arrays is None:
                continue
            segment = _interp_life_arrays(arrays, life_t0, life_t1)
            if segment is None:
                continue
            view_lo = int(np.searchsorted(self.view_t, life_t0, side="left"))
            view_hi = int(np.searchsorted(self.view_t, life_t1, side="right"))
            if view_hi <= view_lo:
                continue
            query_t = self.view_t[view_lo:view_hi]
            px, py, pz = _interp_segment_xyz(query_t, *segment)
            alive_counts[view_lo:view_hi] += 1
            view_ref = self.view_pos[view_lo:view_hi]
            dx = px - view_ref[:, 0]
            dy = py - view_ref[:, 1]
            dz = pz - view_ref[:, 2]
            norm = np.sqrt(dx * dx + dy * dy + dz * dz)
            np.fmin(min_dist[view_lo:view_hi], norm, out=min_dist[view_lo:view_hi])
            positive = norm > 0
            nx = np.divide(dx, norm, out=np.zeros_like(dx), where=positive)
            ny = np.divide(dy, norm, out=np.zeros_like(dy), where=positive)
            nz = np.divide(dz, norm, out=np.zeros_like(dz), where=positive)
            fwd = self.view_fwd[view_lo:view_hi]
            dot = fwd[:, 0] * nx + fwd[:, 1] * ny + fwd[:, 2] * nz
            err_deg = np.where(
                positive, np.degrees(np.arccos(np.clip(dot, -1.0, 1.0))), np.nan
            )
            np.fmin(min_err[view_lo:view_hi], err_deg, out=min_err[view_lo:view_hi])
            pair_view_parts.append(np.arange(view_lo, view_hi, dtype=np.int64))
            pair_life_parts.append(np.full(view_hi - view_lo, life_index, dtype=np.int64))
            pair_xyz_parts.append(np.stack([px, py, pz], axis=1))
        self.view_alive_counts = alive_counts
        self.min_angle_error = min_err
        self.min_target_dist = min_dist
        if pair_view_parts:
            order = np.argsort(np.concatenate(pair_view_parts), kind="stable")
            self._pair_view = np.concatenate(pair_view_parts)[order]
            self._pair_life = np.concatenate(pair_life_parts)[order]
            self._pair_xyz = np.concatenate(pair_xyz_parts)[order]
        else:
            self._pair_view = np.empty(0, dtype=np.int64)
            self._pair_life = np.empty(0, dtype=np.int64)
            self._pair_xyz = np.empty((0, 3), dtype=np.float64)
        self._alive_cache: dict[int, list[tuple[int, float, float, float]]] = {}

    def _interp_in_life(
        self,
        addr: int,
        life_t0: float,
        life_t1: float,
        t: float,
    ) -> tuple[float, float, float] | None:
        """Same convention as telemetry_signals._interpolate_in_life: only interpolate within one life window."""
        points = self._positions.get(addr, ())
        lo = bisect.bisect_left(points, (life_t0 - _LIFE_FRAME_EPSILON_S,))
        hi = bisect.bisect_right(points, (life_t1 + _LIFE_FRAME_EPSILON_S, math.inf))
        segment = points[lo:hi]
        if not segment:
            return None
        index = bisect.bisect_right(segment, (t, math.inf, math.inf, math.inf)) - 1
        if index < 0:
            point = segment[0]
            return point[1], point[2], point[3]
        if index >= len(segment) - 1:
            point = segment[-1]
            return point[1], point[2], point[3]
        left, right = segment[index], segment[index + 1]
        span = right[0] - left[0]
        weight = (t - left[0]) / span if span > 0 else 0.0
        return (
            left[1] + (right[1] - left[1]) * weight,
            left[2] + (right[2] - left[2]) * weight,
            left[3] + (right[3] - left[3]) * weight,
        )

    def alive_at(self, view_index: int) -> list[tuple[int, float, float, float]]:
        cached = self._alive_cache.get(view_index)
        if cached is not None:
            return cached
        lo = int(np.searchsorted(self._pair_view, view_index, side="left"))
        hi = int(np.searchsorted(self._pair_view, view_index, side="right"))
        alive = [
            (self.lives[life_index][0], float(row[0]), float(row[1]), float(row[2]))
            for life_index, row in zip(
                self._pair_life[lo:hi].tolist(), self._pair_xyz[lo:hi]
            )
        ]
        self._alive_cache[view_index] = alive
        return alive

    def alive_mean(self, view_indices: Sequence[int]) -> float | None:
        if not view_indices:
            return None
        index_array = np.fromiter(view_indices, dtype=np.int64, count=len(view_indices))
        return int(self.view_alive_counts[index_array].sum()) / len(view_indices)

    def dying_target_bearing_deg(
        self,
        addr: int,
        life_t0: float,
        life_t1: float,
        window_views: Sequence[tuple[int, float, Sequence[float], Sequence[float]]],
        *,
        neighborhood_s: float = 0.25,
    ) -> float | None:
        """Bearing (degrees) of the dying target near the death time.

        Within ±neighborhood_s of the death time, find the nearest view sample in which the target is still alive (its life window has not ended)
        — in views after the death time the target is already gone and cannot be used as the kill bearing.
        """
        best: tuple[float, float] | None = None
        for index, frame_t, pos, rot in window_views:
            if abs(frame_t - life_t1) > neighborhood_s:
                continue
            if not any(target_addr == addr for target_addr, *_rest in self.alive_at(index)):
                continue
            point = self._interp_in_life(addr, life_t0, life_t1, frame_t)
            if point is None:
                continue
            bearing = math.degrees(math.atan2(point[1] - pos[1], point[0] - pos[0]))
            if best is None or abs(frame_t - life_t1) < best[0]:
                best = (abs(frame_t - life_t1), bearing)
        return best[1] if best is not None else None

    def radius_at(self, t: float) -> float | None:
        for lo, hi, radius in self.radius_windows:
            if lo <= t <= hi:
                return radius
        return None


def _min_angular_error_deg(
    world: _ObservedWorld,
    view_index: int,
    view_pos: Sequence[float],
    view_rot: Sequence[float],
) -> float | None:
    """3D angular error from the crosshair -> the nearest living target (the angular-domain equivalent of the px-projection geometry)."""
    forward = _view_direction(view_rot)
    best: float | None = None
    for _addr, x, y, z in world.alive_at(view_index):
        dx = x - view_pos[0]
        dy = y - view_pos[1]
        dz = z - view_pos[2]
        norm = math.sqrt(dx * dx + dy * dy + dz * dz)
        if norm <= 0:
            continue
        error = _angle_between_deg(forward, (dx / norm, dy / norm, dz / norm))
        if best is None or error < best:
            best = error
    return best


def compute_observed_features(
    *,
    views: Sequence[tuple[float, Sequence[float], Sequence[float], float | None]],
    downs: Sequence[float],
    ups: Sequence[float],
    positions: Mapping[int, Sequence[tuple[float, float, float, float]]],
    radius_windows: Sequence[tuple[float, float, float]],
    window: tuple[float, float],
    official_kills: int | None,
) -> dict[str, float | None]:
    """All observed features within the discrimination window; features that cannot be computed are set to None (absent semantics).

    The hot path is numpy-vectorized: views/target points go into arrays once, then after per-life searchsorted slicing
    interpolation and error reductions run in batch (see _ObservedWorld); each feature's convention matches the point-by-point implementation.
    """
    t_lo, t_hi = window
    duration = t_hi - t_lo
    features: dict[str, float | None] = {key: None for key in _FEATURE_KEYS}
    if duration <= 0:
        return features
    world = _ObservedWorld(positions, views, radius_windows)
    view_lo = int(np.searchsorted(world.view_t, t_lo, side="left"))
    view_hi = int(np.searchsorted(world.view_t, t_hi, side="right"))
    if view_hi <= view_lo:
        return features
    window_view_t = world.view_t[view_lo:view_hi]
    window_min_err = world.min_angle_error[view_lo:view_hi]
    window_min_dist = world.min_target_dist[view_lo:view_hi]
    window_downs = [t for t in downs if t_lo <= t <= t_hi]
    window_ups = [t for t in ups if t_lo <= t <= t_hi]

    # ---- Fire control ----
    hold_spans: list[float] = []
    current_down: float | None = None
    for edge_t, kind in sorted(
        [(t, "down") for t in window_downs] + [(t, "up") for t in window_ups]
    ):
        if kind == "down":
            if current_down is None:
                current_down = edge_t
        elif current_down is not None:
            hold_spans.append(max(0.0, edge_t - current_down))
            current_down = None
    if current_down is not None:
        # Hold censored at the window end: only count the in-window duration.
        hold_spans.append(max(0.0, t_hi - current_down))
    features["hold_frac"] = _round(
        sum(min(span, duration) for span in hold_spans) / duration
    )
    features["mean_hold_ms"] = _round(
        1000.0 * statistics.mean(hold_spans) if hold_spans else None, 2
    )
    features["clicks_per_min"] = _round(len(window_downs) / (duration / 60.0), 3)
    features["clicks_per_kill"] = (
        _round(len(window_downs) / official_kills, 4)
        if official_kills is not None and official_kills > 0
        else None
    )

    # ---- Click-time error (samples within ±60ms; error takes the best nearby value) ----
    click_errors: list[float] = []
    for click_t in window_downs:
        near_lo = int(np.searchsorted(
            window_view_t, click_t - CLICK_NEIGHBORHOOD_S, side="left"
        ))
        near_hi = int(np.searchsorted(
            window_view_t, click_t + CLICK_NEIGHBORHOOD_S, side="right"
        ))
        if near_hi <= near_lo:
            continue
        near = window_min_err[near_lo:near_hi]
        near = near[~np.isnan(near)]
        if near.size:
            click_errors.append(float(near.min()))
    if click_errors:
        features["err_at_click_p50"] = _round(statistics.median(click_errors), 3)
        features["err_at_click_lt1deg_share"] = _round(
            sum(1 for error in click_errors if error < 1.0) / len(click_errors)
        )

    # ---- Resting-position error (lower edge p10 of the non-click-period error) ----
    if window_downs:
        downs_arr = np.array(window_downs, dtype=np.float64)
        insertion = np.searchsorted(downs_arr, window_view_t)
        right = downs_arr[np.minimum(insertion, downs_arr.size - 1)]
        left = downs_arr[np.maximum(insertion - 1, 0)]
        near_click = np.minimum(
            np.abs(window_view_t - left), np.abs(window_view_t - right)
        )
        rest_mask = near_click > NONCLICK_RADIUS_S
    else:
        rest_mask = np.ones(window_view_t.shape[0], dtype=bool)
    rest_values = window_min_err[rest_mask]
    rest_errors = np.sort(rest_values[~np.isnan(rest_values)])
    features["err_p10"] = _round(_percentile(rest_errors, 0.1), 3)

    # ---- Error-spike rate (telemetry fallback signature for target switching under sustained fire, validated in 0901) ----
    # Number of >15° excursions per second in the per-frame "crosshair -> nearest living target minimum angular error" series;
    # the convention matches the heldfire_analysis.py research script (entering at >15° and exiting at <=15° counts once,
    # excursions not yet exited at the window end are not counted; frames without a living target are skipped).
    valid_errors = window_min_err[~np.isnan(window_min_err)]
    err_spikes = 0
    if valid_errors.size >= 2:
        above = valid_errors > ERR_SPIKE_EXCURSION_MIN_DEG
        err_spikes = int(np.count_nonzero(above[:-1] & ~above[1:]))
    if valid_errors.size:
        features["err_spike_rate_per_s"] = _round(err_spikes / duration, 4)

    # ---- Rhythm ----
    gaps = [
        later - earlier
        for earlier, later in zip(window_downs, window_downs[1:])
        if later - earlier > 0.01
    ]
    if len(gaps) >= 2 and statistics.mean(gaps) > 0:
        features["inter_click_cv"] = _round(
            statistics.pstdev(gaps) / statistics.mean(gaps)
        )

    # ---- Angular velocity (rot differences, dt>0.2s dropped; the 3D angular difference carries its own yaw wrap ±180 semantics) ----
    fwd_window = world.view_fwd[view_lo:view_hi]
    yaw_window = world.view_yaw[view_lo:view_hi]
    dt = np.diff(window_view_t)
    pair_ok = (dt > 0) & (dt <= OMEGA_DT_MAX_S)
    omegas = np.empty(0, dtype=np.float64)
    flips = 0
    if pair_ok.any():
        dot = (
            fwd_window[:-1, 0] * fwd_window[1:, 0]
            + fwd_window[:-1, 1] * fwd_window[1:, 1]
            + fwd_window[:-1, 2] * fwd_window[1:, 2]
        )
        omega_all = np.degrees(np.arccos(np.clip(dot, -1.0, 1.0))) / dt
        omegas = np.sort(omega_all[pair_ok])
        # view_yaw is already in radians; the wrap ±180 semantics are the same formula as _wrap_pi.
        dyaw = np.degrees(
            np.mod(
                yaw_window[1:] - yaw_window[:-1] + math.pi,
                2.0 * math.pi,
            )
            - math.pi
        )
        active = pair_ok & (np.abs(dyaw) / dt > _FLIP_SPEED_MIN_DEG_S)
        signs = np.sign(dyaw[active])
        if signs.size:
            flips = int(np.count_nonzero(signs[1:] != signs[:-1]))
    features["omega_p99"] = _round(_percentile(omegas, 0.99), 2)
    # omegas empty (views gap longer than the dt upper bound) → None: absent semantics, must not raise ZeroDivisionError.
    features["omega_frac_20_200"] = (
        _round(
            int(np.count_nonzero((omegas >= 20.0) & (omegas <= 200.0))) / omegas.size
        )
        if omegas.size
        else None
    )
    features["dir_flips_per_s"] = _round(flips / duration, 4)

    # ---- Activity (after churn filtering) ----
    features["alive_mean"] = _round(
        world.alive_mean(range(view_lo, view_hi)), 3
    )

    # ---- Kill bearing difference ----
    # The kill time is the end of a non-censored life window (censored = lived until the data end, timeout/round change);
    # the bearing is the nearest sample near the death time in which the "just-died target" is still visible.
    # The deaths≠kills counting red line only constrains the kills value (clicks_per_kill uses the official kills);
    # here we only take the bearing sequence at kill times; without corroborating evidence (official kills missing) the branch still requires
    # a strong bearing signal.
    data_end = float(window_view_t[-1])
    window_view_pos = world.view_pos[view_lo:view_hi]
    addr_lives: dict[int, list[tuple[float, float]]] = {}
    for addr, life_start, life_end in world.lives:
        addr_lives.setdefault(addr, []).append((life_start, life_end))
    bearings: list[float] = []
    for addr, life_start, life_end in world.lives:
        if not t_lo <= life_end < data_end - _TIMEOUT_CENSOR_EPS_S:
            continue
        bearing = _dying_bearing_deg(
            world, addr_lives, addr, life_start, life_end,
            window_view_t, window_view_pos,
        )
        if bearing is not None:
            bearings.append(bearing)
    bearing_deltas = [
        abs(math.degrees(_wrap_pi(math.radians(later) - math.radians(earlier))))
        for earlier, later in zip(bearings, bearings[1:])
    ]
    if len(bearing_deltas) >= 2:
        features["bearing_delta_at_kill_med"] = _round(
            statistics.median(bearing_deltas), 2
        )

    # ---- Geometry (bb missing → absent; the 30cm fallback is not used) ----
    if radius_windows:
        dist_ok = ~np.isnan(window_min_dist) & (window_min_dist > 0)
        dists = np.sort(window_min_dist[dist_ok])
        if dists.size:
            features["dist_med"] = _round(_median_sorted(dists), 1)
        # The "first matching window in list order" semantics of radius_at: writing in reverse lets earlier windows keep priority.
        radius_at_t = np.full(window_view_t.shape[0], np.nan)
        for win_lo, win_hi, radius in reversed(radius_windows):
            radius_at_t[(window_view_t >= win_lo) & (window_view_t <= win_hi)] = radius
        radius_ok = dist_ok & ~np.isnan(radius_at_t)
        if radius_ok.any():
            angular_radii = np.sort(
                np.degrees(np.arctan(radius_at_t[radius_ok] / window_min_dist[radius_ok]))
            )
            features["ang_radius_med"] = _round(_median_sorted(angular_radii), 3)

    # ---- Target motion (round-frame differences of filtered lives, cm/s) ----
    speeds_parts: list[np.ndarray] = []
    for addr, life_start, life_end in world.lives:
        arrays = world._addr_arrays.get(addr)
        if arrays is None:
            continue
        t_arr = arrays[0]
        seg_lo = int(np.searchsorted(t_arr, life_start, side="left"))
        seg_hi = int(np.searchsorted(t_arr, life_end, side="right"))
        if seg_hi - seg_lo < 2:
            continue
        seg_t = t_arr[seg_lo:seg_hi]
        in_window = (seg_t >= t_lo) & (seg_t <= t_hi)
        seg_t = seg_t[in_window]
        if seg_t.size < 2:
            continue
        dt_pairs = np.diff(seg_t)
        forward_dt = dt_pairs > 0
        if not forward_dt.any():
            continue
        seg_x = arrays[1][seg_lo:seg_hi][in_window]
        seg_y = arrays[2][seg_lo:seg_hi][in_window]
        seg_z = arrays[3][seg_lo:seg_hi][in_window]
        dxs = seg_x[1:] - seg_x[:-1]
        dys = seg_y[1:] - seg_y[:-1]
        dzs = seg_z[1:] - seg_z[:-1]
        seg_speeds = np.sqrt(dxs * dxs + dys * dys + dzs * dzs) / dt_pairs
        speeds_parts.append(seg_speeds[forward_dt])
    if speeds_parts:
        speeds = np.concatenate(speeds_parts)
        features["moving_time_share"] = _round(
            int(np.count_nonzero(speeds > MOVING_SPEED_MIN_CM_S)) / speeds.size
        )
        features["target_speed_p50"] = _round(_median_sorted(np.sort(speeds)), 2)

    return features


def decide_scenario_family_verdict(
    features: Mapping[str, float | None],
    *,
    official_kills: int | None,
    official_window_duration_s: float | None = None,
    official_scoring_penalizes_fire: bool | None = None,
) -> dict[str, Any] | None:
    """Discrimination tree: evaluated in order with short-circuiting; none satisfied → None (the waterfall moves to the next level).

    official_window_duration_s: duration of the official pairing window (seconds, before clipping). Only the target-switch kill rate
    of the sustained-fire branch uses it as the denominator — the pairing meta kills are a challenge-level total that belongs to
    the official window, not to the sub-window clipped by the round data (HumStrafe: 10 kills/114.96s=0.087/s;
    dividing by a 12-21s sub-round window would inflate it 5-9x past the threshold). When the official window is not adopted (fallback to the whole round)
    the kills cannot be attributed to this round's discrimination window, so the kill rate is None and only the spike fallback runs.

    official_scoring_penalizes_fire: whether the official scoring structure penalizes misses/elapsed time
    (scenario-level prior, looked up via scenario_scoring_penalizes_fire). True = penalty structure
    (e.g. Humanoid Strafe's ScorePerTime -1 every second): hold-to-spray keeps losing points, the target-switch
    structure does not hold, and the one-vote veto falls back to tracking; False = neutral (e.g. TileFrenzy: misses
    are not deducted); None = uncatalogued scenario, degrading to behavioral-signature judgment.
    """
    hold_frac = features.get("hold_frac")
    clicks_per_min = features.get("clicks_per_min")
    moving_share = features.get("moving_time_share")
    alive_mean = features.get("alive_mean")
    err_at_click = features.get("err_at_click_p50")
    err_lt1_share = features.get("err_at_click_lt1deg_share")
    err_p10 = features.get("err_p10")
    inter_click_cv = features.get("inter_click_cv")
    ang_radius = features.get("ang_radius_med")
    dist = features.get("dist_med")
    clicks_per_kill = features.get("clicks_per_kill")

    def verdict(
        aim_family: str,
        *,
        subdomains: Sequence[str] = (),
        basis: str,
        basis_values: Mapping[str, float | None],
        model: str = "unknown",
        target_count_model: str = "unknown",
        zero_kill_variant: bool = False,
    ) -> dict[str, Any]:
        return {
            "aim_family": aim_family,
            "subdomains": list(subdomains),
            "target_motion": {"model": model, "target_count_model": target_count_model},
            "basis": f"telemetry_observed_basis_{basis}",
            "basis_values": {key: _round(value) for key, value in basis_values.items()},
            "zero_kill_variant": zero_kill_variant,
        }

    # 1. Sustained fire (held-fire): first check the scoring-structure prior veto, then the target-switch behavioral signature
    #    (validated in 0901, n=1 per class; the threshold comments carry a sample-size caveat); only without a signature does it fall to
    #    continuous_tracking (including the invincible zero-kill variant).
    tracking_reason: dict[str, float | None] | None = None
    if hold_frac is not None and hold_frac > HOLD_FRAC_TRACKING_MAX:
        tracking_reason = {"hold_frac": hold_frac}
    elif clicks_per_min is not None and clicks_per_min < CLICKS_PER_MIN_TRACKING_MAX:
        tracking_reason = {"clicks_per_min": clicks_per_min}
    if tracking_reason is not None:
        # Scoring-structure prior veto (0906 direction correction): under a penalty structure hold-to-spray keeps losing points,
        # and the rational play is to stop once the target is down — even if behaviorally the button is held the whole time and the kill rate is low, it must not be judged as target switching.
        if official_scoring_penalizes_fire is True:
            return verdict(
                "continuous_tracking",
                basis=BASIS_SCORING_PENALIZES_FIRE,
                basis_values=tracking_reason,
                zero_kill_variant=official_kills in (None, 0),
            )
        # Main signature: official kill rate >=0.2/s (when scoring is neutral or there is no prior). Fire is held and targets keep
        # dying — every death necessarily comes with a target switch (causal signature). No upper hold threshold:
        # real target switching also releases the button on misses (the 9b5886a hard threshold has been revoked).
        kill_rate = (
            official_kills / official_window_duration_s
            if official_kills is not None and official_window_duration_s
            else None
        )
        if kill_rate is not None and kill_rate >= KILL_RATE_SWITCH_MIN_PER_S:
            return verdict(
                "target_switching",
                basis="heldfire_switch_by_kill_rate",
                basis_values={"official_kill_rate_per_s": kill_rate},
                target_count_model="sequential",
            )
        # Fallback signature: when the official kill rate is missing (official window not adopted), use the error-spike rate — it only needs
        # views+targets and does not depend on kill times. The weak-evidence channel keeps the held-down shape threshold:
        # the fallback rounds of the 0904 HumStrafe session (no official window, prior not wired yet) had hold
        # 0.97+ and spikes above threshold, and would flip wrongly without the threshold (0904 r7/r8 measured regression).
        err_spike_rate = features.get("err_spike_rate_per_s")
        if (
            kill_rate is None
            and (hold_frac is None or hold_frac >= HELD_SWITCH_SAWTOOTH_MIN_HOLD_FRAC)
            and err_spike_rate is not None
            and err_spike_rate >= ERR_SPIKE_RATE_SWITCH_MIN
        ):
            return verdict(
                "target_switching",
                basis="heldfire_switch_by_err_sawtooth",
                basis_values={"err_spike_rate_per_s": err_spike_rate},
                target_count_model="sequential",
            )
        return verdict(
            "continuous_tracking",
            basis="sustained_hold_or_slow_fire",
            basis_values=tracking_reason,
            zero_kill_variant=official_kills in (None, 0),
        )

    precision_match = (
        err_lt1_share is not None and err_lt1_share > ERR_AT_CLICK_LT1_PRECISION_MIN
        and inter_click_cv is not None and inter_click_cv < INTER_CLICK_CV_PRECISION_MAX
        and ang_radius is not None and ang_radius < ANG_RADIUS_PRECISION_MAX_DEG
        and dist is not None and dist > DIST_PRECISION_MIN_CM
    )

    # 2. dynamic: targets keep moving (final_0831 calibration: must come before the concurrency-grid branch)
    if moving_share is not None and moving_share > MOVING_TIME_SHARE_DYNAMIC_MIN:
        return verdict(
            "dynamic_clicking",
            basis="target_motion_share",
            basis_values={"moving_time_share": moving_share},
        )

    # 3. static_clicking concurrency grid (refine the subdomain when the precision condition matches)
    if alive_mean is not None and alive_mean > ALIVE_MEAN_CONCURRENT_MIN:
        return verdict(
            "static_clicking",
            subdomains=["precision"] if precision_match else (),
            basis="precision_static" if precision_match else "concurrent_targets",
            basis_values={"alive_mean": alive_mean},
            model="static",
            target_count_model="concurrent",
        )

    # 4. static_clicking + precision subdomain (far, small, stationary targets)
    if precision_match:
        return verdict(
            "static_clicking",
            subdomains=["precision"],
            basis="precision_static",
            basis_values={
                "err_at_click_lt1deg_share": err_lt1_share,
                "inter_click_cv": inter_click_cv,
                "ang_radius_med": ang_radius,
                "dist_med": dist,
            },
            model="static",
        )

    # 5. Clicking family + speed subdomain (flick style): not yet on target at click time, or the task's original condition
    #    (large resting-position error + scattered rhythm).
    flick_by_click_error = (
        err_at_click is not None and err_at_click > ERR_AT_CLICK_FLICK_MIN_DEG
    )
    flick_by_rest_error = (
        err_p10 is not None and err_p10 > ERR_P10_FLICK_MIN_DEG
        and inter_click_cv is not None and inter_click_cv > INTER_CLICK_CV_FLICK_MIN
    )
    if flick_by_click_error or flick_by_rest_error:
        return verdict(
            "static_clicking",
            subdomains=["speed"],
            basis="flick_speed",
            basis_values={
                "err_at_click_p50": err_at_click,
                "err_p10": err_p10,
                "inter_click_cv": inter_click_cv,
            },
        )

    # 6. reclick (high HP): several shots per kill and already on target when clicking. The old bearing_delta>60° →
    #    target_switching branch has been removed (0901 measured the signature pointing the wrong way: fake disappearances from poll addr pooling and object
    #    jitter made Controlsphere with 0 kills score 75.96°>60°, while real target switching in
    #    TileFrenzy only got 51.53°); the bearing_delta_at_kill_med feature stays in the bundle for
    #    diagnostics only and does not enter any decision branch.
    if (
        clicks_per_kill is not None and clicks_per_kill > CLICKS_PER_KILL_RECLICK_MIN
        and err_at_click is not None and err_at_click < ERR_AT_CLICK_RECLICK_MAX_DEG
    ):
        return verdict(
            "dynamic_clicking",
            subdomains=["control"],
            basis="reclick_thick_target",
            basis_values={"clicks_per_kill": clicks_per_kill},
        )
    return None


def build_scenario_observed_profile(
    round_dir: str | os.PathLike[str],
    round_number: int,
    *,
    file_names: Mapping[str, str] | None = None,
    official_window_epoch_ms: tuple[int, int] | None = None,
    official_window_t: tuple[float, float] | None = None,
    official_kills: int | None = None,
    official_scoring_penalizes_fire: bool | None = None,
) -> dict[str, Any]:
    """Frozen sidecar directory -> scenario_observed_profile.v1 (feature bundle + discrimination verdict).

    official_window_epoch_ms: the official challenge window (canonical epoch ms, the snapshot's
    canonical_time_window), mapped into the sidecar t domain via merge_manifest.alignment.s_epoch_of_t0;
    official_window_t: an already converted t-domain window (same domain as bb.json window_t,
    for tests/upstream direct computation). Both missing or too short after mapping → whole round + limitation.
    official_scoring_penalizes_fire: scenario-level scoring-structure prior (bool|None), passed through to
    the discrimination tree's target-switch veto, see decide_scenario_family_verdict.
    """
    directory = Path(round_dir)
    if official_kills is not None and (isinstance(official_kills, bool) or official_kills < 0):
        raise ValueError("official_kills must be a non-negative int or None")
    if official_scoring_penalizes_fire is not None and not isinstance(
        official_scoring_penalizes_fire, bool
    ):
        raise ValueError("official_scoring_penalizes_fire must be a bool or None")
    name_overrides = {
        key: value
        for key, value in (file_names or {}).items()
        if isinstance(value, str) and value
    }
    frames_name = name_overrides.get("round", f"round_{round_number:02d}.jsonl")
    views_name = name_overrides.get("views", f"views_{round_number:02d}.jsonl")
    inputs_name = name_overrides.get("inputs", f"inputs_{round_number:02d}.jsonl")

    views = _load_views(directory, round_number, views_name)
    if not views:
        raise ValueError("telemetry sidecar views are unavailable")
    downs, ups = _load_button_edges(directory, round_number, inputs_name)
    positions, _first_t = _load_round_target_positions(directory, round_number, frames_name)
    radius_windows, _fallback_radius, _bb_limitations = _build_radius_lookup(directory)

    data_lo = views[0][0]
    data_hi = views[-1][0]
    requested_window: tuple[float, float] | None = None
    if official_window_t is not None:
        requested_window = (float(official_window_t[0]), float(official_window_t[1]))
    elif official_window_epoch_ms is not None:
        anchor = None
        manifest = _read_json(directory / "merge_manifest.json")
        if isinstance(manifest, Mapping):
            alignment = manifest.get("alignment")
            if isinstance(alignment, Mapping):
                try:
                    anchor = float(alignment["s_epoch_of_t0"])
                except (KeyError, TypeError, ValueError):
                    anchor = None
        if anchor is not None:
            requested_window = (
                official_window_epoch_ms[0] / 1000.0 - anchor,
                official_window_epoch_ms[1] / 1000.0 - anchor,
            )

    limitations: list[str] = []
    window_kind = WINDOW_OFFICIAL
    window_t: tuple[float, float] | None = None
    if requested_window is not None and requested_window[1] > requested_window[0]:
        lo = max(requested_window[0], data_lo)
        hi = min(requested_window[1], data_hi)
        if hi - lo >= MIN_FEATURE_WINDOW_S:
            window_t = (lo, hi)
    if window_t is None:
        window_kind = WINDOW_FULL_ROUND
        limitations.append(LIMITATION_FULL_ROUND_FALLBACK)
        window_t = (data_lo, data_hi)
    if not radius_windows:
        limitations.append(LIMITATION_GEOMETRY_ABSENT)

    features = compute_observed_features(
        views=views,
        downs=downs,
        ups=ups,
        positions=positions,
        radius_windows=radius_windows,
        window=window_t,
        official_kills=official_kills,
    )
    # Only when the official window is adopted can the pairing challenge-level kills be attributed (the target-switch kill-rate denominator uses the
    # pre-clipping official window duration); when falling back to the whole round it is None, see the attribution rule in decide's docstring.
    verdict = decide_scenario_family_verdict(
        features,
        official_kills=official_kills,
        official_window_duration_s=(
            requested_window[1] - requested_window[0]
            if window_kind == WINDOW_OFFICIAL
            else None
        ),
        official_scoring_penalizes_fire=official_scoring_penalizes_fire,
    )
    return {
        "schema_version": SCENARIO_OBSERVED_PROFILE_SCHEMA_VERSION,
        "round_dir_name": directory.name,
        "round": int(round_number),
        "window": {
            "kind": window_kind,
            "official_window_t": (
                [_round(requested_window[0], 3), _round(requested_window[1], 3)]
                if requested_window is not None
                else None
            ),
            "t_start": _round(window_t[0], 3),
            "t_end": _round(window_t[1], 3),
            "duration_s": _round(window_t[1] - window_t[0], 3),
        },
        "official_kills": official_kills,
        "features": features,
        "limitations": limitations,
        "verdict": verdict,
    }


# --- Contract validation (reused by scenario_profiles and tests; bounded, path-free) ---

_WINDOW_FIELDS = {"kind", "official_window_t", "t_start", "t_end", "duration_s"}
_VERDICT_FIELDS = {
    "aim_family", "subdomains", "target_motion", "basis", "basis_values",
    "zero_kill_variant",
}
_PROFILE_FIELDS = {
    "schema_version", "round_dir_name", "round", "window", "official_kills",
    "features", "limitations", "verdict",
}
_MAX_FEATURES = 64
_MAX_LIMITATIONS = 32


def _finite_number(value: object) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def validate_scenario_observed_profile(value: object) -> dict[str, Any] | None:
    """Validate scenario_observed_profile.v1; returns None when invalid (this layer silently steps aside)."""
    if not isinstance(value, Mapping) or set(value) != _PROFILE_FIELDS:
        return None
    if value.get("schema_version") != SCENARIO_OBSERVED_PROFILE_SCHEMA_VERSION:
        return None
    round_dir_name = value.get("round_dir_name")
    round_number = value.get("round")
    if (
        not isinstance(round_dir_name, str)
        or not round_dir_name
        or len(round_dir_name) > 240
        or any(ord(char) < 32 for char in round_dir_name)
        or not isinstance(round_number, int)
        or isinstance(round_number, bool)
        or not 0 <= round_number <= 10_000
    ):
        return None
    window = value.get("window")
    if not isinstance(window, Mapping) or set(window) != _WINDOW_FIELDS:
        return None
    if window.get("kind") not in {WINDOW_OFFICIAL, WINDOW_FULL_ROUND}:
        return None
    for key in ("t_start", "t_end", "duration_s"):
        if not _finite_number(window.get(key)):
            return None
    official_span = window.get("official_window_t")
    if official_span is not None and (
        not isinstance(official_span, Sequence)
        or isinstance(official_span, str)
        or len(official_span) != 2
        or not all(item is None or _finite_number(item) for item in official_span)
    ):
        return None
    official_kills = value.get("official_kills")
    if official_kills is not None and (
        isinstance(official_kills, bool)
        or not isinstance(official_kills, int)
        or official_kills < 0
    ):
        return None
    features = value.get("features")
    if (
        not isinstance(features, Mapping)
        or len(features) > _MAX_FEATURES
        or not all(
            isinstance(key, str) and (item is None or _finite_number(item))
            for key, item in features.items()
        )
    ):
        return None
    limitations = value.get("limitations")
    if (
        not isinstance(limitations, Sequence)
        or isinstance(limitations, str)
        or len(limitations) > _MAX_LIMITATIONS
        or not all(isinstance(item, str) and item for item in limitations)
    ):
        return None
    verdict = value.get("verdict")
    if verdict is not None:
        if not isinstance(verdict, Mapping) or set(verdict) != _VERDICT_FIELDS:
            return None
        if verdict.get("aim_family") not in {
            "static_clicking", "dynamic_clicking", "continuous_tracking",
            "target_switching",
        }:
            return None
        subdomains = verdict.get("subdomains")
        if (
            not isinstance(subdomains, Sequence)
            or isinstance(subdomains, str)
            or len(subdomains) > 8
            or set(subdomains) - {
                "precision", "speed", "smooth", "reactive", "predictable",
                "control", "mixed",
            }
        ):
            return None
        motion = verdict.get("target_motion")
        if (
            not isinstance(motion, Mapping)
            or set(motion) != {"model", "target_count_model"}
            or motion.get("model") not in {"static", "predictable", "reactive", "mixed", "unknown"}
            or motion.get("target_count_model") not in {"single", "sequential", "concurrent", "unknown"}
        ):
            return None
        basis = verdict.get("basis")
        basis_values = verdict.get("basis_values")
        if (
            not isinstance(basis, str)
            or not basis.startswith("telemetry_observed_basis_")
            or len(basis) > 120
            or not isinstance(basis_values, Mapping)
            or len(basis_values) > 16
            or not all(
                isinstance(key, str) and (item is None or _finite_number(item))
                for key, item in basis_values.items()
            )
        ):
            return None
        if not isinstance(verdict.get("zero_kill_variant"), bool):
            return None
    return copy.deepcopy(dict(value))


__all__ = [
    "SCENARIO_OBSERVED_PROFILE_SCHEMA_VERSION",
    "SCENARIO_SCORING_PRIOR",
    "WINDOW_FULL_ROUND",
    "WINDOW_OFFICIAL",
    "build_scenario_observed_profile",
    "compute_observed_features",
    "decide_scenario_family_verdict",
    "scenario_scoring_penalizes_fire",
    "validate_scenario_observed_profile",
]
