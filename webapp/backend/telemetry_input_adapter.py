"""Telemetry-only input adaptation: frozen inputs sidecar -> raw-trace points.

Telemetry-only runs (no raw input trace, no video, e.g. rounds played while the dev app was down) previously had
a hard missing-trajectory input at the native analyzer; this module takes the ``inputs_NN.jsonl`` sidecar frozen by the paired ExternalTelemetryRun
(RE input recorder: ~1kHz mouse dx/dy raw-count increments +
``L_down``/``L_up`` button edges, t domain consistent with the views/round sidecars) and synthesizes the native-analyzer
equivalent point list ``{timestamp_ms, dx, dy, buttons}``: timestamps are epoch milliseconds,
monotonically non-decreasing, dx/dy are raw counts, buttons is a bitmask (bit0=left button), matching
the Raw Input trace structure decoded by ``kovaak_snapshot_codec`` field for field.

Time base (alignment anchor): when merge_manifest.alignment.accepted=true,
``s_epoch_of_t0`` is the authoritative anchor (manifest t_domain_note: ``epoch = s_epoch_of_t0 + t``;
this anchor is xcorr-verified; the acceptance rule requires |xcorr.s - index_s| <= 0.250s). If the anchor is missing, fall back to
round-relative mapping (same convention as the telemetry_signals producer: ``t_origin =
meta.time.t_start`` mapped to the canonical window_start), ensuring no misalignment with the telemetry visual bundle.

Unit semantics: dx/dy are mouse raw counts just like the Raw Input trace, so dimensions match; but the capture
path and sampling differ (RE recorder vs Raw Input event stream), so the synthesized trajectory must carry the
``mouse_trajectory_from_external_telemetry`` limitation marking its source, and must never be silently mixed with native
trajectories.

Failure semantics: for 'sidecar missing / fingerprint mismatch / alignment not accepted / anchor unusable' this module always returns
(None, [mouse_trajectory_telemetry_inputs_unavailable]) without raising; the caller
(worker assembly point) uses this to take a controlled degrade (unavailable + limitation), never letting the whole
analysis crash.
"""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Mapping

from . import external_telemetry_store as telemetry_store
from . import file_store
from .kovaak_snapshot_codec import MAX_SNAPSHOT_POINTS

# Source marker for synthesized trajectories: appears in result/metric limitations, distinguishing telemetry-synthesized trajectories
# from native Raw Input trajectories.
MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY = "mouse_trajectory_from_external_telemetry"
# Unified degrade code for an unavailable trajectory channel (sidecar missing / fingerprint mismatch / alignment not accepted / anchor unusable / no records).
MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE = "mouse_trajectory_telemetry_inputs_unavailable"
# Observable marker when individual bad lines/out-of-order records are skipped (does not invalidate the whole channel).
MOUSE_TRAJECTORY_TELEMETRY_RECORDS_SKIPPED = "mouse_trajectory_telemetry_records_skipped"

# inputs record btn token -> Raw Input buttons bitmask (bit0=left, bit1=right, bit2=middle).
_BUTTON_BITS = {
    "L_down": (1, True),
    "L_up": (1, False),
    "R_down": (2, True),
    "R_up": (2, False),
    "M_down": (4, True),
    "M_up": (4, False),
}

_INT32_BOUNDS = (-(2**31), 2**31 - 1)


def _unavailable() -> tuple[list[dict[str, int]] | None, list[str]]:
    return None, [MOUSE_TRAJECTORY_TELEMETRY_INPUTS_UNAVAILABLE]


def _telemetry_source(snapshot: Mapping) -> Mapping | None:
    sources = snapshot.get("sources")
    source = sources.get("external_telemetry") if isinstance(sources, Mapping) else None
    if (
        isinstance(source, Mapping)
        and source.get("availability") == "available"
        and isinstance(source.get("external_run_id"), str)
        and source["external_run_id"]
    ):
        return source
    return None


def _to_ms_converter(
    manifest: Mapping | None,
    meta: Mapping,
    snapshot: Mapping,
):
    """Return a callable source_t_seconds -> int epoch ms, or None when unusable."""
    alignment = (
        manifest.get("alignment") if isinstance(manifest, Mapping) else None
    )
    if not isinstance(alignment, Mapping) or alignment.get("accepted") is not True:
        return None
    anchor = alignment.get("s_epoch_of_t0")
    if (
        isinstance(anchor, (int, float))
        and not isinstance(anchor, bool)
        and math.isfinite(float(anchor))
    ):
        return lambda source_t: round((float(anchor) + source_t) * 1000.0)
    # Fallback when the anchor is missing: round-relative mapping (same convention as producer). t_origin uses the
    # round's t_start registered at import (same source as the rounds_index entry); the canonical window start comes from the snapshot.
    time_meta = meta.get("time") if isinstance(meta.get("time"), Mapping) else {}
    t_origin = time_meta.get("t_start")
    window = snapshot.get("canonical_time_window")
    start_ms = window.get("start_ms") if isinstance(window, Mapping) else None
    if (
        isinstance(t_origin, (int, float))
        and not isinstance(t_origin, bool)
        and math.isfinite(float(t_origin))
        and isinstance(start_ms, int)
        and not isinstance(start_ms, bool)
    ):
        return (
            lambda source_t: start_ms + round((source_t - float(t_origin)) * 1000.0)
        )
    return None


def telemetry_mouse_trace_points(
    snapshot: Mapping,
) -> tuple[list[dict[str, int]] | None, list[str]]:
    """Synthesize raw-trace-equivalent points from the frozen inputs sidecar.

    Returns ``(points, limitations)``. points being None means the trajectory channel is unavailable
    (limitations explains why); on success, limitations contains at least the
    ``mouse_trajectory_from_external_telemetry`` source annotation. Never raises.
    """
    source = _telemetry_source(snapshot)
    if source is None:
        return _unavailable()
    external_id = str(source["external_run_id"])
    meta = telemetry_store.load_meta(external_id)
    if meta is None:
        return _unavailable()
    origin = meta.get("origin") if isinstance(meta.get("origin"), Mapping) else {}
    try:
        round_number = int(origin.get("round"))
    except (TypeError, ValueError):
        return _unavailable()
    round_file = str(origin.get("round_file") or "").replace("\\", "/").rsplit("/", 1)[-1]
    inputs_name = (
        telemetry_store.sidecar_source_name("inputs", round_file)
        or f"inputs_{round_number:02d}.jsonl"
    )
    data_root = file_store._data_root()
    try:
        payload = (data_root / telemetry_store.sidecar_path(external_id, inputs_name)).read_bytes()
    except OSError:
        return _unavailable()
    sidecars = source.get("sidecars") if isinstance(source.get("sidecars"), Mapping) else {}
    fingerprint = sidecars.get("inputs") if isinstance(sidecars.get("inputs"), Mapping) else None
    if isinstance(fingerprint, Mapping) and fingerprint.get("present") is True:
        # The frozen copy must match the import manifest fingerprint (sha256+size); if it doesn't, it's unavailable
        # (same fail-closed semantics as sidecars_stale in _external_telemetry_source,
        # but here it degrades per trajectory channel rather than escalating to a whole-match failure).
        if (
            hashlib.sha256(payload).hexdigest() != fingerprint.get("sha256")
            or len(payload) != fingerprint.get("size")
        ):
            return _unavailable()
    try:
        manifest = file_store.read_json(
            telemetry_store.sidecar_path(external_id, "merge_manifest.json"),
        )
    except (OSError, ValueError):
        manifest = None
    to_ms = _to_ms_converter(manifest, meta, snapshot)
    if to_ms is None:
        # Alignment receipt below threshold or anchor not convertible: same fail-closed gate as the telemetry visual producer.
        return _unavailable()

    points: list[dict[str, int]] = []
    limitations = [MOUSE_TRAJECTORY_FROM_EXTERNAL_TELEMETRY]
    skipped = False
    buttons = 0
    previous_ms: int | None = None
    for line in payload.decode("utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            skipped = True
            continue
        if not isinstance(record, Mapping):
            skipped = True
            continue
        try:
            source_t = float(record["t"])
            dx = int(record.get("dx") or 0)
            dy = int(record.get("dy") or 0)
        except (KeyError, TypeError, ValueError):
            skipped = True
            continue
        timestamp_ms = to_ms(source_t)
        if (
            not -(2**63) <= timestamp_ms < 2**63
            or not _INT32_BOUNDS[0] <= dx <= _INT32_BOUNDS[1]
            or not _INT32_BOUNDS[0] <= dy <= _INT32_BOUNDS[1]
            or (previous_ms is not None and timestamp_ms < previous_ms)
        ):
            skipped = True
            continue
        for token in record.get("btn") or []:
            bit_spec = _BUTTON_BITS.get(token) if isinstance(token, str) else None
            if bit_spec is None:
                continue
            bit, pressed = bit_spec
            if pressed:
                buttons |= bit
            else:
                buttons &= ~bit
        points.append({
            "timestamp_ms": timestamp_ms,
            "dx": dx,
            "dy": dy,
            "buttons": buttons,
        })
        previous_ms = timestamp_ms
        if len(points) >= MAX_SNAPSHOT_POINTS:
            skipped = True
            break
    if not points:
        return _unavailable()
    if skipped:
        limitations.append(MOUSE_TRAJECTORY_TELEMETRY_RECORDS_SKIPPED)
    return points, limitations
