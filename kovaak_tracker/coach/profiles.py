"""Archetype definitions + root-cause mapping (DATA, not logic).

Edit here to tune the coach's vocabulary. Theory anchors in
docs/aim-kinematics-research.md. Signal keys must match advice.py Finding.signal.
"""
from __future__ import annotations

# Each archetype: id, label, weighted signal conditions (signal -> weight).
# score = sum(weights of hit signals) / sum(all weights).
ARCHETYPES = [
    {
        "id": "long_decel",
        "label": "Hard-accel / long-decel profile",
        "conditions": {"decel_frac high": 1.0, "peak_position low": 0.5},
    },
    {
        "id": "decel_jitter",
        "label": "Deceleration-jitter profile",
        "conditions": {"sparc low": 1.0, "reverse_ratio high": 0.7},
    },
    {
        "id": "two_stage",
        "label": "Two-stage profile",
        "conditions": {"submovement two-stage": 1.0},
    },
    {
        "id": "underpowered",
        "label": "Below-reference speed-efficiency profile",
        "conditions": {
            "peak_speed below reference": 1.0,
            "throughput below reference": 1.0,
        },
    },
    {
        "id": "inefficient_path",
        "label": "Inefficient-path profile",
        "conditions": {"path_efficiency low": 1.0},
    },
    {
        "id": "fluid_precise",
        "label": "Fluid-precision profile",
        "conditions": {},  # positive profile: matched when no negative signals fire
    },
    # ============================================================
    # Tracking archetypes (spec 2026-07-05-tracking-coach-design §4.1)
    # signal keys use space-separated form to match advice_tracking.finding.signal
    # ============================================================
    {
        "id": "tension_locked",
        "label": "High-PTC watch profile",
        "conditions": {"ptc high": 1.0, "accuracy low": 0.5},
    },
    {
        "id": "reactive_loser",
        "label": "Reactive-lag profile",
        "conditions": {"loss count high": 1.0, "off target long": 0.7},
    },
    {
        "id": "precision_borderline",
        "label": "Borderline-precision profile",
        "conditions": {"avg error high": 1.0},
    },
    {
        "id": "speed_overmatched",
        "label": "Speed-overmatched profile",
        "conditions": {"speed mismatch high": 1.0, "accel mismatch high": 0.7},
    },
    {
        "id": "fluid_tracker",
        "label": "Fluid-tracking profile",
        "conditions": {},  # positive profile: matched when no negative signals fire
    },
]

# signal -> (symptom, physical, training) three-layer root cause.
# Covers every signal advice.advise can emit.
ROOT_CAUSES = {
    "decel_frac high": (
        "The deceleration phase is fairly long",
        "The evidence only shows the deceleration phase is fairly long",
        "Practice the full accelerate-decelerate arc and commit to the brake near the target"
    ),
    "decel_frac low": (
        "The deceleration share is low, with wall-hitting braking",
        "The input data shows a compressed deceleration phase but cannot alone establish insufficient or rough braking",
        "Practice even deceleration and treat the braking phase as its own action"
    ),
    "sparc low": (
        "The deceleration speed profile has many fast fluctuations",
        "The input data supports a non-continuous deceleration profile but cannot alone establish grip tension or other physical causes",
        "Deceleration-phase control stability"
    ),
    "reverse_ratio high": (
        "Repeated corrections in the deceleration phase",
        "The evidence only shows many reverse corrections",
        "Fold corrections into the deceleration instead of stopping and re-correcting"
    ),
    "submovement two-stage": (
        "The primary movement and the following correction form two fairly separated stages",
        "The evidence only shows the primary movement and correction are fairly separated",
        "Keep the primary movement and the finishing correction connected instead of pausing between them"
    ),
    "peak_speed below reference": (
        "Peak speed is below the current reference",
        "The specific movement cause is not directly measured by the input data",
        "Raise speed step by step under controllable accuracy"
    ),
    "throughput below reference": (
        "Combined speed-accuracy efficiency is below the current reference",
        "The input data shows below-reference efficiency but cannot alone establish a specific movement cause",
        "Practice speed-accuracy conversion in comparable scenarios"
    ),
    "linearity high": (
        "Uneven braking",
        "The input data shows uneven deceleration pacing but cannot alone establish a specific physical-control cause",
        "Even-paced braking practice"
    ),
    "path_efficiency low": (
        "The flick path wanders",
        "The input data shows low flick path efficiency but cannot alone establish a physical cause for the non-straight movement",
        "linetrace straight-line practice"
    ),
    "peak_position low": (
        "Peak position is early",
        "The input data shows the peak occurring early but cannot alone establish overly aggressive acceleration or a drawn-out deceleration",
        "Balance acceleration and deceleration"
    ),
    "peak_position high": (
        "Peak position is late",
        "The input data shows the peak occurring late but cannot alone establish insufficient acceleration or a slow start",
        "Commit to acceleration"
    ),
    "sensitivity high": (
        "The current cm/360 is small",
        "The input data records the current sensitivity but cannot alone establish it as the cause of a control problem",
        "Run only reversible sens experiments and retest"
    ),
    # --- tracking signals (spec §4.2) ---
    "accuracy low": (
        "Low hit rate",
        "The input data shows a low hit rate but cannot alone establish speed matching or fine-aim precision as the cause",
        "pasu + VT Multiclick landing work"
    ),
    "loss count high": (
        "Frequent off-target",
        "The input data shows many off-target events but cannot alone establish target-change reading or speed matching as the cause",
        "VT reactive tracking"
    ),
    "off target long": (
        "Slow return after going off target",
        "The input data shows long off-target durations but cannot alone establish delayed visual re-lock",
        "VT evasive + Clover Raw Control"
    ),
    "avg error high": (
        "Large error",
        "The input data shows a large average error but cannot alone establish a specific crosshair-control cause",
        "VT precise tracking + crosshair-gap awareness"
    ),
    "speed mismatch high": (
        "Misses on high-speed segments",
        "The input data shows rising error on high-speed segments but cannot alone establish a physical or visual cause of speed matching",
        "VT control tracking"
    ),
    "accel mismatch high": (
        "Misses on direction-change segments",
        "The input data shows rising error during acceleration changes but cannot alone establish a specific reactive-tracking cause",
        "VT reactive tracking"
    ),
    "ptc high": (
        "Possibly elevated tension",
        "The input data only shows elevated PTC; force density or tension is an unverified hypothesis without EMG",
        "Exposure therapy + lateral squeeze"
    ),
}
