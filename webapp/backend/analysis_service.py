"""Owner-aware Analysis/History product commands.

After the 2026-08-13 architecture rewrite, Coach reads analysis files directly
via the Node sidecar. These Python functions remain for the desktop Analysis /
History UI routes that still proxy through the backend:

- ``/api/kovaak-runs`` and ``/api/kovaak-runs/{id}`` (run index / detail)
- ``/api/kovaak-runs/{id}/analyze`` (freeze + enqueue one run analysis)
- ``/api/sessions`` and ``/api/sessions/{id}/retry`` (analysis list / retry)

This module deliberately contains no FastAPI types and no Coach proxy imports.
It is the extracted live subset of the old ``coach_commands`` module.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Literal

log = logging.getLogger(__name__)

from . import history_trends, kovaak_run_store, queue
from .contracts import STALE_ANALYSIS_VERSIONS
from .read_models import bound_video_receipt
from .kovaak_run_projection import public_kovaak_run
from .source_requirements import MISSING_VIDEO, REPLAY_ONLY_MODES, validate_source_requirements
from .workspace import copy_path_to_path, remove_session_workspace, session_dir

RESULT_SCHEMA_VERSION = "coach_product_command_result.v1"

_TELEMETRY_CUT_WAIT_SECONDS = 15.0
_TELEMETRY_CUT_POLL_SECONDS = 0.4


async def _wait_for_in_flight_telemetry_cut(run_id: int, owner_id: str) -> None:
    """Wait only if a window cut is in flight; wait = window-cut event + import pairing ready; on timeout, let it through via the old fallback path."""
    from . import telemetry_capture_service

    if not telemetry_capture_service.run_cut_pending(run_id):
        return
    log.info("waiting for in-flight telemetry run cut run=%s", run_id)
    wait_started = time.monotonic()

    def _wait_elapsed_ms() -> float:
        return (time.monotonic() - wait_started) * 1000.0

    cut_settled = await asyncio.to_thread(
        telemetry_capture_service.wait_run_cut, run_id, _TELEMETRY_CUT_WAIT_SECONDS,
    )
    deadline = time.monotonic() + _TELEMETRY_CUT_WAIT_SECONDS
    while time.monotonic() < deadline:
        try:
            ready = await asyncio.to_thread(
                kovaak_run_store.external_telemetry_ready, run_id, owner_id,
            )
        except Exception:
            log.exception("telemetry readiness poll failed run=%s", run_id)
            log.info(
                "telemetry cut wait done run=%s outcome=poll_error "
                "cut_settled=%s wait_ms=%.0f",
                run_id, cut_settled, _wait_elapsed_ms(),
            )
            return
        if ready:
            log.info(
                "telemetry cut wait done run=%s outcome=ready "
                "cut_settled=%s wait_ms=%.0f",
                run_id, cut_settled, _wait_elapsed_ms(),
            )
            return
        await asyncio.sleep(_TELEMETRY_CUT_POLL_SECONDS)
    log.info(
        "telemetry cut wait done run=%s outcome=timeout_released "
        "cut_settled=%s wait_ms=%.0f",
        run_id, cut_settled, _wait_elapsed_ms(),
    )


class ProductCommandError(Exception):
    """A stable application error that HTTP can map without importing FastAPI."""

    def __init__(
        self, code: str, message: str, *, kind: str = "failed", result_ref: str | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.kind = kind
        self.result_ref = result_ref


def _safe_run(run: dict[str, Any]) -> dict[str, Any]:
    return public_kovaak_run(run)


def _safe_analysis(session: dict[str, Any]) -> dict[str, Any]:
    error = session.get("error")
    safe_error = None
    if isinstance(error, dict):
        safe_error = {
            key: error[key]
            for key in ("schema_version", "category", "code", "message", "retryable")
            if key in error
        }
    return {
        "analysis_ref": f"analysis:{session['id']}",
        "id": session["id"],
        "status": session.get("status"),
        "analysis_type": session.get("analysis_type", "flicking"),
        "input_mode": session.get("input_mode", "video_fallback"),
        "run_ref": f"run:{session['kovaak_run_id']}" if session.get("kovaak_run_id") else None,
        "created_at": session.get("created_at"),
        "started_at": session.get("started_at"),
        "finished_at": session.get("finished_at"),
        "error": safe_error,
    }


async def list_runs(owner_id: str) -> list[dict[str, Any]]:
    return await kovaak_run_store.list_kovaak_run_summaries(owner_id)


async def get_run(owner_id: str, run_id: int) -> dict[str, Any]:
    run = await kovaak_run_store.get_kovaak_run(run_id, owner_id)
    if run is None:
        any_owner = await kovaak_run_store.get_kovaak_run_any_owner(run_id)
        if any_owner is not None:
            raise ProductCommandError("forbidden", "You don't have access to this Run")
        raise ProductCommandError("not_found", "KovaaK run not found", kind="unavailable")
    return _public_run_projection(run, owner_id)


def _public_run_projection(run: dict[str, Any], owner_id: str) -> dict[str, Any]:
    """Project one run with its live analysis count (matches list summaries)."""
    projected = dict(run)
    projected["analysis_count"] = kovaak_run_store.get_analysis_count_for_run(
        int(run["id"]), owner_id,
    )
    return _safe_run(projected)


async def list_history(owner_id: str, *, locale: str = "zh-CN") -> list[dict[str, Any]]:
    return await queue.list_sessions(owner_id, locale=locale)


async def history_trend(owner_id: str, metric_key: str) -> dict[str, Any]:
    if not isinstance(metric_key, str) or not metric_key or len(metric_key) > 128:
        raise ProductCommandError("invalid_metric_key", "metric_key is required")
    return await history_trends.recent_trend_for_user(owner_id, metric_key)


async def get_analysis(owner_id: str, analysis_id: int) -> dict[str, Any]:
    session = await queue.get_session(analysis_id)
    if session is None:
        raise ProductCommandError("not_found", "Analysis does not exist", kind="unavailable")
    if session.get("user_id") != owner_id:
        raise ProductCommandError("forbidden", "No permission to access this Analysis")
    return _safe_analysis(session)


def _challenge_button_samples_held(
    snapshot: Mapping[str, Any],
) -> int | None:
    """Count canonical in-window Raw samples with the fire button held.

    The button field is a per-millisecond state bitmask (bit 0 = fire), so a
    sustained hold emits one held sample per ms — exactly the fire-mode signal
    the challenge-shape classifier reads. Any decode/read failure means "no
    Raw signal", never a failed analysis.
    """
    trace = snapshot.get("trace")
    window = snapshot.get("canonical_time_window")
    if not isinstance(trace, Mapping) or not isinstance(window, Mapping):
        return None
    path = trace.get("path")
    start_ms = window.get("start_ms")
    end_ms = window.get("end_ms")
    if (
        not isinstance(path, str)
        or not isinstance(start_ms, int) or isinstance(start_ms, bool)
        or not isinstance(end_ms, int) or isinstance(end_ms, bool)
        or end_ms <= start_ms
    ):
        return None
    from .kovaak_snapshot_codec import decode_mouse_snapshot_bytes

    try:
        points = decode_mouse_snapshot_bytes(Path(path).read_bytes())
    except (OSError, ValueError):
        return None
    held = 0
    for point in points:
        if start_ms <= point["timestamp_ms"] < end_ms and point["buttons"] & 1:
            held += 1
    return held


def _challenge_shape_for_run(
    run: Mapping[str, Any],
    snapshot: Mapping[str, Any],
) -> dict[str, Any] | None:
    """Bounded, path-free shape facts: Stats kills, challenge duration and,
    when the run has a Raw trace, the in-window held-button sample count."""
    stats_summary = run.get("stats_summary")
    kills = stats_summary.get("kill_count") if isinstance(stats_summary, Mapping) else None
    window = snapshot.get("canonical_time_window")
    duration_ms = window.get("duration_ms") if isinstance(window, Mapping) else None
    if (
        not isinstance(kills, int) or isinstance(kills, bool) or kills < 0
        or not isinstance(duration_ms, int) or isinstance(duration_ms, bool)
        or duration_ms <= 0
    ):
        return None
    shape: dict[str, Any] = {
        "schema_version": "scenario_challenge_shape.v1",
        "kills": kills,
        "duration_ms": duration_ms,
    }
    button_samples_held = _challenge_button_samples_held(snapshot)
    if button_samples_held is not None:
        shape["button_samples_held"] = button_samples_held
    return shape



SCENARIO_EVIDENCE_SCHEMA_VERSION = "scenario_evidence.v1"

SCENARIO_EVIDENCE_FIELD_LEGEND = {
    "name_evidence": (
        "Scenario-name keyword clues: matched_keywords are the matched family keywords "
        "(strafe/track→continuous_tracking, switch→target_switching, "
        "pasu→dynamic_clicking); candidate_family=null means the name has no family clue at all "
        "(strictly distinct from 'defaults to static_clicking'; null does not count as a vote); "
        "unique_reviewed_name_match=true means the official registry has exactly one scenario with the same name; "
        "in that case candidate_family comes from that scenario's registered family and is the most reliable."
    ),
    "telemetry_evidence": (
        "Operational features from frozen telemetry (null = no data for this layer this round; skip the layer and do not explain it to the user). "
        "features numbers: hold_frac = share of time the fire button is held (near 1 = held for continuous fire, "
        "points to continuous_tracking; very low = tap firing, points to clicking types); clicks_per_min="
        "clicks per minute (high = clicking type); clicks_per_kill = clicks per kill; mean_hold_ms="
        "average single hold in ms; err_p10/err_at_click_p50 = crosshair error percentiles (small = crosshair "
        "stays on target for long periods, a tracking trait); err_spike_rate_per_s = error spike frequency "
        "(high = frequent large corrections); dir_flips_per_s = direction flip frequency (high = back-and-forth tracking); "
        "omega_p99/omega_frac_20_200 = angular velocity distribution (share of large flicks/tracking); "
        "alive_mean = average number of simultaneously alive targets (>1 = concurrent targets); "
        "bearing_delta_at_kill_med = target bearing at kill (large = target switches between multiple targets); "
        "ang_radius_med/dist_med = median target angular radius/distance; moving_time_share="
        "share of time targets are moving; target_speed_p50 = median target speed (high = moving targets). "
        "tree_candidate/tree_basis = family candidate and basis from the rule decision tree (statistical reference). "
        "official_kills/official_kill_rate_per_s = official-window kill count and kills per second "
        "(high kill rate + low hold = clicking; very low kill rate + high hold = pure tracking)."
    ),
    "shape_evidence": (
        "Coarse Stats/Raw challenge-shape classification (null = cannot compute): button_samples_held = number of "
        "millisecond samples with the fire button held within the challenge window; button_samples_per_kill = held samples per kill "
        "(>100 = sustained hold, points to tracking; <50 = tap firing, points to clicking; 50-100 is the ambiguous "
        "band, shape_class=null does not count as a vote); shape_class=tracking_candidate/"
        "clicking_candidate; basis = basis of the verdict (fire_mode_hold/fire_mode_tap/"
        "zero_kill_sustained_fire/kill_density_fallback)."
    ),
    "memory": (
        "Prior memory (null = this scenario has never been judged): confirmed_by=user means the user personally confirmed "
        "the family (highest priority; do not override or re-judge); confirmed_by=coach means the Coach previously "
        "judged and remembered it - re-analysis of the same scenario directly reuses the family in current_resolution, "
        "without judging again."
    ),
    "current_resolution": (
        "Scenario resolution after applying memory + waterfall: classification_source indicates which layer the conclusion "
        "came from (scenario_override = user-confirmed > coach_judged = Coach historical verdict > "
        "local_scenario_definition > telemetry_observed/challenge_shape/"
        "name_heuristic/family_default = automatic fallback). When memory exists, aim_family "
        "is already fixed per memory; just use it directly."
    ),
    "how_to_judge": (
        "Judging guidance: each evidence layer votes independently; on conflict rank by evidence strength (telemetry features and shape "
        "> name keywords; when mutually exclusive pick the stronger). After judging: 1) call analysis.create_from_run "
        "with aim_family (one of the four families) and classification_basis (a one-sentence rationale) to start "
        "the analysis; 2) call scenario_memory.set with scenario_hash, aim_family, "
        "confirmed_by=\"coach\" to remember this scenario so it is not re-judged next time. The four families: "
        "static_clicking = clicking static targets; dynamic_clicking = clicking moving targets (pasu etc.); "
        "continuous_tracking = continuous tracking (tracking/strafe types); target_switching="
        "rapid switching between multiple targets."
    ),
}


def _scenario_evidence_name_layer(snapshot: Mapping[str, Any]) -> dict[str, Any] | None:
    from kovaak_tracker.scenario_profiles import name_evidence_for_display_name

    scenario = snapshot.get("scenario")
    if not isinstance(scenario, str):
        return None
    from kovaak_tracker.scenario_profiles import load_registry

    entries = load_registry()["entries"]
    return name_evidence_for_display_name(entries, scenario)


def _scenario_evidence_telemetry_layer(
    snapshot: Mapping[str, Any],
) -> dict[str, Any] | None:
    """Frozen sidecar telemetry evidence: full features numbers + raw decision-tree verdict; returns None if no source."""
    try:
        profile = _observed_profile_for_snapshot(snapshot)
    except (OSError, ValueError):
        return None
    if profile is None:
        return None
    verdict = profile.get("verdict") or {}
    window = profile.get("window") or {}
    official_kills = profile.get("official_kills")
    window_kind = window.get("kind")
    official_span = window.get("official_window_t")
    official_rate = None
    if (
        window_kind == "official_pairing_window"
        and isinstance(official_span, (list, tuple))
        and len(official_span) == 2
        and all(isinstance(item, (int, float)) for item in official_span)
        and official_span[1] > official_span[0]
        and isinstance(official_kills, int)
    ):
        rate = official_kills / (float(official_span[1]) - float(official_span[0]))
        official_rate = round(rate, 4)
    from kovaak_tracker.telemetry_scenario_features import (
        scenario_scoring_penalizes_fire,
    )

    return {
        "window_kind": window_kind,
        "window_duration_s": window.get("duration_s"),
        "official_kills": official_kills,
        "official_kill_rate_per_s": official_rate,
        "features": dict(profile.get("features") or {}),
        "tree_candidate": verdict.get("aim_family"),
        "tree_basis": verdict.get("basis"),
        "scoring_penalizes_fire": scenario_scoring_penalizes_fire(
            snapshot.get("scenario") if isinstance(snapshot.get("scenario"), str) else None,
        ),
    }


def _scenario_evidence_shape_layer(
    run: Mapping[str, Any],
    snapshot: Mapping[str, Any],
) -> dict[str, Any] | None:
    shape = _challenge_shape_for_run(run, snapshot)
    if shape is None:
        return None
    from kovaak_tracker.scenario_profiles import classify_challenge_shape_v1

    verdict = classify_challenge_shape_v1(
        shape["kills"],
        shape["duration_ms"],
        shape.get("button_samples_held"),
    )
    return {
        "kills": shape["kills"],
        "duration_ms": shape["duration_ms"],
        "button_samples_held": shape.get("button_samples_held"),
        "button_samples_per_kill": (
            verdict.get("button_samples_per_kill") if verdict else None
        ),
        "shape_class": verdict.get("shape_class") if verdict else None,
        "basis": verdict.get("basis") if verdict else None,
    }


def _scenario_evidence_memory_layer(scenario_hash: object) -> dict[str, Any] | None:
    if not isinstance(scenario_hash, str):
        return None
    override = _load_scenario_overrides().get(scenario_hash)
    if override is None:
        return None
    return {
        "aim_family": override.get("aim_family"),
        "confirmed_by": override.get("confirmed_by", "user"),
        "note": override.get("note"),
        "updated_at": override.get("updated_at"),
    }


def _build_scenario_evidence_payload(
    run: Mapping[str, Any],
    snapshot: dict[str, Any],
) -> dict[str, Any]:
    """Assemble a read-only evidence pack: evidence layers are independent of each other and may conflict simultaneously (Coach arbitrates)."""
    resolution = snapshot.get("scenario_resolution")
    return {
        "schema_version": SCENARIO_EVIDENCE_SCHEMA_VERSION,
        "run_ref": f"run:{run['id']}",
        "scenario": snapshot.get("scenario"),
        "scenario_hash": (
            resolution.get("scenario_hash")
            if isinstance(resolution, Mapping) else None
        ),
        "name_evidence": _scenario_evidence_name_layer(snapshot),
        "telemetry_evidence": _scenario_evidence_telemetry_layer(snapshot),
        "shape_evidence": _scenario_evidence_shape_layer(run, snapshot),
        "memory": _scenario_evidence_memory_layer(
            resolution.get("scenario_hash") if isinstance(resolution, Mapping) else None,
        ),
        "current_resolution": resolution if isinstance(resolution, Mapping) else None,
        "field_legend": dict(SCENARIO_EVIDENCE_FIELD_LEGEND),
    }


async def build_scenario_evidence(run_id: int, owner_id: str) -> dict[str, Any]:
    """Phase-one read-only endpoint: assemble the classification evidence pack for the given run, without enqueuing or starting a run."""
    run = await kovaak_run_store.get_kovaak_run(run_id, owner_id)
    if run is None:
        any_owner = await kovaak_run_store.get_kovaak_run_any_owner(run_id)
        if any_owner is not None:
            raise ProductCommandError("forbidden", "You don't have access to this Run")
        raise ProductCommandError("not_found", "KovaaK run not found", kind="unavailable")
    try:
        snapshot = await kovaak_run_store.build_analysis_input_snapshot(run_id, owner_id)
    except (LookupError, ValueError) as exc:
        raise ProductCommandError("input_unavailable", str(exc), kind="unavailable") from exc
    snapshot = _apply_scenario_override_resolution(snapshot)
    snapshot = await asyncio.to_thread(_apply_telemetry_observed_resolution, snapshot)
    snapshot = _apply_challenge_shape_resolution(run, snapshot)
    return _build_scenario_evidence_payload(run, snapshot)


SCENARIO_OVERRIDES_SCHEMA_VERSION = "scenario_overrides.v1"
SCENARIO_OVERRIDES_MAX_ENTRIES = 5000
SCENARIO_OVERRIDES_MAX_BYTES = 1024 * 1024
_SCENARIO_OVERRIDE_HASH_RE = re.compile(r"[0-9a-f]{32}")
_SCENARIO_OVERRIDE_FAMILIES = {
    "static_clicking", "dynamic_clicking", "continuous_tracking", "target_switching",
}


def _load_scenario_overrides() -> dict[str, dict[str, Any]]:
    """Read user-confirmed scenario family memories from the app-data config dir.

    The file is written by the Coach sidecar (``scenario_memory.set``) after the
    user confirms a scenario's aim family once. Malformed entries are skipped
    individually; a wrong top-level shape means "no memory", never a failed
    analysis.
    """
    from . import config

    path = config.DATA_ROOT / "config" / "scenario-overrides.json"
    try:
        raw_bytes = path.read_bytes()
    except OSError:
        return {}
    if len(raw_bytes) > SCENARIO_OVERRIDES_MAX_BYTES:
        return {}
    try:
        raw = json.loads(raw_bytes)
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {}
    entries = raw.get("overrides") if isinstance(raw, Mapping) else None
    if (
        not isinstance(raw, Mapping)
        or raw.get("schema_version") != SCENARIO_OVERRIDES_SCHEMA_VERSION
        or not isinstance(entries, Mapping)
        or len(entries) > SCENARIO_OVERRIDES_MAX_ENTRIES
    ):
        return {}
    overrides: dict[str, dict[str, Any]] = {}
    for scenario_hash, entry in entries.items():
        note = entry.get("note") if isinstance(entry, Mapping) else None
        if (
            not isinstance(scenario_hash, str)
            or not _SCENARIO_OVERRIDE_HASH_RE.fullmatch(scenario_hash)
            or not isinstance(entry, Mapping)
            or set(entry) - {"aim_family", "confirmed_by", "note", "updated_at"}
            or entry.get("aim_family") not in _SCENARIO_OVERRIDE_FAMILIES
            or (
                note is not None
                and (
                    not isinstance(note, str)
                    or len(note) > 200
                    or any(ord(char) < 32 for char in note)
                )
            )
        ):
            continue
        overrides[scenario_hash] = dict(entry)
    return overrides


def _persist_scenario_override(
    scenario_hash: str,
    aim_family: str,
    note: str | None,
) -> None:
    """Upsert one scenario family memory into config/scenario-overrides.json.

    Write-to-disk point for the Coach's explicit type classification (aim_family passed in at analysis creation): classify once, remember it.
    Atomic write (temp file + replace); IO/format failures are only logged -- persistence never affects an already-created
    analysis. The entry cap matches the validation criteria of _load_scenario_overrides.
    """
    import logging
    import tempfile
    import uuid
    from datetime import datetime, timezone
    from . import config

    log = logging.getLogger(__name__)
    path = config.DATA_ROOT / "config" / "scenario-overrides.json"
    try:
        raw = path.read_bytes()
        doc = json.loads(raw)
        entries = doc.get("overrides") if isinstance(doc, Mapping) else None
        if not isinstance(doc, Mapping) or not isinstance(entries, Mapping):
            doc, entries = {"schema_version": SCENARIO_OVERRIDES_SCHEMA_VERSION}, {}
    except (OSError, json.JSONDecodeError):
        doc, entries = {"schema_version": SCENARIO_OVERRIDES_SCHEMA_VERSION}, {}
    entries[scenario_hash] = {
        "aim_family": aim_family,
        "confirmed_by": "coach",
        "note": note[:200] if isinstance(note, str) and note else None,
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    doc["overrides"] = entries
    doc["schema_version"] = SCENARIO_OVERRIDES_SCHEMA_VERSION
    try:
        payload = json.dumps(doc, ensure_ascii=False, indent=1)
        if len(payload.encode("utf-8")) > SCENARIO_OVERRIDES_MAX_BYTES:
            log.warning("scenario override persist skipped: exceeds %d bytes", SCENARIO_OVERRIDES_MAX_BYTES)
            return
        handle, tmp_path = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(payload)
        os.replace(tmp_path, path)
    except OSError as exc:
        log.warning("scenario override persist failed: %s", exc)


def _apply_scenario_override_resolution(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Apply the scenario family memory above the heuristic chain.

    [2026-10-04] Read-side layer order: user confirmation (confirmed_by="user", scenario_override)
    > Coach judgment (confirmed_by="coach", coach_judged) > automatic waterfall. Each hash
    has only one memory entry; the write side already guarantees user confirmations are not overwritten by the Coach. The memory routes to that family's
    baseline pipeline and never establishes scenario identity or visual claims.
    """
    resolution = snapshot.get("scenario_resolution")
    if not isinstance(resolution, Mapping):
        return snapshot
    scenario_hash = resolution.get("scenario_hash")
    if not isinstance(scenario_hash, str):
        return snapshot
    override = _load_scenario_overrides().get(scenario_hash)
    if override is None:
        return snapshot
    coach_confirmed = override.get("confirmed_by") == "coach"
    from kovaak_tracker.scenario_profiles import (
        FAMILY_BASELINE_LIMITATIONS,
        family_baseline_resolution,
    )

    next_resolution = family_baseline_resolution(
        scenario_hash=scenario_hash,
        display_name=resolution.get("display_name"),
        registry_version=resolution["registry_version"],
        manifest_version=resolution["manifest_version"],
        aim_family=override["aim_family"],
        classification_source="coach_judged" if coach_confirmed else "scenario_override",
        classification_confidence="confirmed",
        classification_basis=(
            override.get("note") if coach_confirmed and isinstance(override.get("note"), str) else None
        ),
        target_motion={"model": "unknown", "target_count_model": "unknown"},
        limitations=[
            (
                "coach_judged_is_a_coach_confirmed_family_not_an_identity"
                if coach_confirmed
                else "scenario_override_is_a_user_confirmed_family_not_an_identity"
            ),
            *FAMILY_BASELINE_LIMITATIONS,
        ],
    )
    next_snapshot = dict(snapshot)
    next_snapshot["scenario_resolution"] = next_resolution
    return next_snapshot


def _apply_challenge_shape_resolution(
    run: Mapping[str, Any],
    snapshot: dict[str, Any],
) -> dict[str, Any]:
    """Let the Stats-derived challenge shape refine name/default identifications.

    `.sce` structure keeps priority: the shape layer only replaces
    name-keyword or unresolved-default resolutions, and only when it reaches
    a verdict (the middle kill-density band stays undecided).
    """
    resolution = snapshot.get("scenario_resolution")
    if (
        not isinstance(resolution, Mapping)
        or resolution.get("classification_source")
        not in {"name_heuristic", "family_default"}
    ):
        return snapshot
    shape = _challenge_shape_for_run(run, snapshot)
    if shape is None:
        return snapshot
    from kovaak_tracker.scenario_profiles import resolve_scenario_profile

    scenario_hash = resolution.get("scenario_hash")
    scenario = snapshot.get("scenario")
    refined = resolve_scenario_profile(
        scenario_hash if isinstance(scenario_hash, str) else None,
        scenario if isinstance(scenario, str) else None,
        challenge_shape=shape,
    )
    if refined.get("classification_source") != "challenge_shape":
        return snapshot
    next_snapshot = dict(snapshot)
    next_snapshot["scenario_challenge_shape"] = shape
    next_snapshot["scenario_resolution"] = refined
    return next_snapshot


def _observed_profile_for_snapshot(snapshot: Mapping[str, Any]) -> dict[str, Any] | None:
    """Frozen sidecar -> scenario_observed_profile.v1 (same access pattern as worker telemetry).

    Same seam as worker._build_external_telemetry_visual_result: computed only when external_telemetry
    source is available + merge_manifest.alignment.accepted; the judgment window uses the snapshot's
    canonical_time_window (official challenge window) mapped via s_epoch_of_t0; official kills
    are taken only from meta.pairing.perf_official.kills. Any missing piece returns None (layer yields).
    """
    source = (snapshot.get("sources") or {}).get("external_telemetry")
    if not isinstance(source, Mapping) or source.get("availability") != "available":
        return None
    external_id = source.get("external_run_id")
    frames_path = source.get("frames_path")
    if (
        not isinstance(external_id, str) or not external_id
        or not isinstance(frames_path, str) or not frames_path
    ):
        return None
    window = snapshot.get("canonical_time_window")
    start_ms = window.get("start_ms") if isinstance(window, Mapping) else None
    end_ms = window.get("end_ms") if isinstance(window, Mapping) else None
    if (
        isinstance(start_ms, bool) or isinstance(end_ms, bool)
        or not isinstance(start_ms, int) or not isinstance(end_ms, int)
        or end_ms <= start_ms
    ):
        return None
    from . import external_telemetry_store as telemetry_store
    from . import file_store
    from kovaak_tracker.telemetry_scenario_features import (
        build_scenario_observed_profile,
    )

    meta = telemetry_store.load_meta(external_id)
    if meta is None:
        return None
    manifest = file_store.read_json(
        telemetry_store.sidecar_path(external_id, "merge_manifest.json"),
    )
    alignment = (
        manifest.get("alignment")
        if isinstance(manifest, dict) and isinstance(manifest.get("alignment"), dict)
        else None
    )
    if alignment is None or alignment.get("accepted") is not True:
        return None
    origin = meta.get("origin") if isinstance(meta.get("origin"), dict) else {}
    try:
        round_number = int(origin.get("round"))
    except (TypeError, ValueError):
        return None
    round_file = str(origin.get("round_file") or "").replace("\\", "/").rsplit("/", 1)[-1]
    file_names = {
        "round": "round.jsonl",
        "views": (
            telemetry_store.sidecar_source_name("views", round_file)
            or f"views_{round_number:02d}.jsonl"
        ),
        "inputs": (
            telemetry_store.sidecar_source_name("inputs", round_file)
            or f"inputs_{round_number:02d}.jsonl"
        ),
    }
    pairing = meta.get("pairing") if isinstance(meta.get("pairing"), dict) else None
    perf_official = (
        pairing.get("perf_official")
        if isinstance(pairing, dict) and isinstance(pairing.get("perf_official"), dict)
        else None
    )
    official_kills = perf_official.get("kills") if perf_official else None
    if isinstance(official_kills, bool) or not isinstance(official_kills, int) or official_kills < 0:
        official_kills = None
    return build_scenario_observed_profile(
        Path(frames_path).parent,
        round_number,
        file_names=file_names,
        official_window_epoch_ms=(start_ms, end_ms),
        official_kills=official_kills,
    )


def _apply_telemetry_observed_resolution(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Let the frozen-sidecar feature tree refine name/default identifications.

    Layer order: user-confirmed/Coach verdict memory sits at the top (override has already replaced it), local .sce
    keeps priority; this layer only replaces name_heuristic/family_default, and is applied before challenge
    shape (observed features are a strict superset of button_samples). Any sidecar/feature
    exception silently yields - the classification layer never blocks analysis. Returns a new snapshot; does not modify in place.
    """
    resolution = snapshot.get("scenario_resolution")
    if (
        not isinstance(resolution, Mapping)
        or resolution.get("classification_source")
        not in {"name_heuristic", "family_default"}
    ):
        return snapshot
    try:
        profile = _observed_profile_for_snapshot(snapshot)
    except (OSError, ValueError):
        return snapshot
    except Exception:  # noqa: BLE001 - [2026-10-05] other feature-computation exceptions also yield, but
        log.exception("scenario observed profile computation failed")
        return snapshot
    if profile is None:
        return snapshot
    from kovaak_tracker.scenario_profiles import resolve_scenario_profile

    scenario_hash = resolution.get("scenario_hash")
    scenario = resolution.get("display_name")
    refined = resolve_scenario_profile(
        scenario_hash if isinstance(scenario_hash, str) else None,
        scenario if isinstance(scenario, str) else None,
        observed_profile=profile,
    )
    if refined.get("classification_source") != "telemetry_observed":
        return snapshot
    next_snapshot = dict(snapshot)
    next_snapshot["scenario_observed_profile"] = profile
    next_snapshot["scenario_resolution"] = refined
    return next_snapshot


async def _run_may_be_reclassified(owner_id: str, run_id: int) -> bool:
    """True when the user-confirmed scenario memory may reclassify a done Run.

    Cheap pre-check that keeps the done-analysis reuse fast path untouched:
    only a run whose Performance scenario hash has an override entry needs the
    fresh snapshot comparison; every other repeat call stays a pure reuse.
    """
    run = await kovaak_run_store.get_kovaak_run(run_id, owner_id)
    if run is None:
        return False
    performance_summary = run.get("performance_summary")
    header = (
        performance_summary.get("header")
        if isinstance(performance_summary, Mapping)
        else None
    )
    scenario_hash = header.get("scenario_hash") if isinstance(header, Mapping) else None
    if not isinstance(scenario_hash, str) or not scenario_hash:
        stats_summary = run.get("stats_summary")
        if isinstance(stats_summary, Mapping):
            candidate = stats_summary.get("scenario_hash")
            scenario_hash = candidate if isinstance(candidate, str) else None
    return (
        isinstance(scenario_hash, str)
        and scenario_hash in _load_scenario_overrides()
    )


def _analysis_type_for_snapshot(snapshot: Mapping[str, Any]) -> str:
    """Keep the persisted request type aligned with the identified dispatch family."""
    resolution = snapshot.get("scenario_resolution")
    if not isinstance(resolution, Mapping):
        return "flicking"
    family = resolution.get("aim_family")
    return {
        "dynamic_clicking": "dynamic_clicking",
        "continuous_tracking": "continuous_tracking",
        "target_switching": "target_switching",
        "static_clicking": "flicking",
    }.get(family, "input_kinematics")


def _matches_frozen_copy(
    path: Path,
    fingerprint: object,
    *,
    source: Path | None = None,
) -> bool:
    if not isinstance(fingerprint, Mapping):
        return False
    expected_sha = fingerprint.get("sha256")
    expected_size = fingerprint.get("size")
    expected_mtime_ns = fingerprint.get("mtime_ns")
    if (
        not isinstance(expected_sha, str)
        or isinstance(expected_size, bool)
        or not isinstance(expected_size, int)
        or isinstance(expected_mtime_ns, bool)
        or not isinstance(expected_mtime_ns, int)
    ):
        return False
    if source is not None:
        try:
            source_stat = source.stat()
        except OSError:
            return False
        if (
            source_stat.st_size != expected_size
            or source_stat.st_mtime_ns != expected_mtime_ns
        ):
            return False
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return path.stat().st_size == expected_size and digest.hexdigest() == expected_sha


def _matches_frozen_hard_link(
    path: Path,
    source: Path,
    fingerprint: object,
) -> bool:
    if not isinstance(fingerprint, Mapping):
        return False
    expected_sha = fingerprint.get("sha256")
    expected_size = fingerprint.get("size")
    if (
        not isinstance(expected_sha, str)
        or isinstance(expected_size, bool)
        or not isinstance(expected_size, int)
    ):
        return False
    try:
        if path.is_symlink() or not path.is_file() or not path.samefile(source):
            return False
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        return path.stat().st_size == expected_size and digest.hexdigest() == expected_sha
    except OSError:
        return False


def _freeze_video_source(path: Path) -> dict[str, object]:
    try:
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            before = os.fstat(stream.fileno())
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
            after = os.fstat(stream.fileno())
    except (OSError, ValueError) as exc:
        raise ProductCommandError(
            "source_unavailable",
            "Video source unavailable",
            kind="unavailable",
        ) from exc
    before_revision = (
        before.st_dev,
        before.st_ino,
        before.st_size,
        before.st_mtime_ns,
        before.st_ctime_ns,
    )
    after_revision = (
        after.st_dev,
        after.st_ino,
        after.st_size,
        after.st_mtime_ns,
        after.st_ctime_ns,
    )
    if before_revision != after_revision:
        raise ProductCommandError(
            "source_unavailable",
            "Video source revision changed while freezing",
            kind="unavailable",
        )
    return {
        "sha256": digest.hexdigest(),
        "size": after.st_size,
        "mtime_ns": after.st_mtime_ns,
    }


async def create_analysis_from_run(
    owner_id: str,
    run_id: int,
    *,
    input_mode: Literal["multimodal"] = "multimodal",
    allow_parallel: bool = False,
    force: bool = False,
    cm_per_360: float | None = None,
    fov: float | None = None,
    profile_default: Mapping[str, object] | None = None,
    manual_override: Mapping[str, object] | None = None,
    managed_video_source: Path | None = None,
    managed_video_error: str | None = None,
    locale: str = "zh-CN",
    aim_family: str | None = None,
    classification_basis: str | None = None,
) -> dict[str, Any]:
    """Freeze a Run and enqueue its highest valid automatic evidence tier.

    ``input_mode`` remains an internal compatibility argument for older callers.
    New Run Analysis never trusts it: the frozen snapshot is the sole source
    of the selected tier.

    [fix 2026-10-04] ``force`` skips the done reuse gate (a rerun after a scenario-type correction must
    produce a new analysis, not return the stale cached result); the run_active reuse gate is kept: when an analysis
    is already in flight, a second one is not stacked.

    [2026-10-04] Coach judgment system, part 2: ``aim_family`` is the Coach's explicit
    family judgment for this round (four-family whitelist). When specified, the input snapshot's scenario_resolution is frozen to that
    family (classification_source="coach_specified", confidence=
    "confirmed", basis optionally records the Coach's stated rationale); the user-confirmed memory
    (scenario_override) keeps top priority, and a Coach specification does not override it. When unspecified, the
    existing waterfall (the established automatic logic from name/telemetry cues) remains as the fallback.
    """
    if aim_family is not None and aim_family not in _SCENARIO_OVERRIDE_FAMILIES:
        raise ProductCommandError(
            "invalid_aim_family",
            "aim_family must be one of " + ", ".join(sorted(_SCENARIO_OVERRIDE_FAMILIES)),
        )
    if classification_basis is not None and (
        not isinstance(classification_basis, str)
        or not classification_basis.strip()
        or len(classification_basis) > 200
        or any(ord(char) < 32 for char in classification_basis)
    ):
        raise ProductCommandError(
            "invalid_classification_basis",
            "classification_basis must be a string of at most 200 characters",
        )
    existing = await queue.get_run_analysis_states(owner_id, run_id)
    completed = next(
        (
            item for item in existing
            if item.get("status") == "done"
            and item.get("analysis_version") not in STALE_ANALYSIS_VERSIONS
        ),
        None,
    )
    reclassified = (
        completed is not None
        and (aim_family is not None or await _run_may_be_reclassified(owner_id, run_id))
    )
    if completed is not None and not force and not reclassified:
        session_id = int(completed["id"])
        return {
            "session_id": session_id,
            "analysis_ref": f"analysis:{session_id}",
            "reused": True,
        }
    run_active = next(
        (item for item in existing if item.get("status") in {"uploading", "queued", "running"}),
        None,
    )
    if run_active is not None:
        session_id = int(run_active["id"])
        return {
            "session_id": session_id,
            "analysis_ref": f"analysis:{session_id}",
            "reused": True,
        }
    active = await queue.get_active_session(owner_id)
    if active is not None and not allow_parallel:
        raise ProductCommandError(
            "active_analysis",
            "An Analysis is already in progress",
            kind="unavailable",
            result_ref=f"analysis:{active['id']}",
        )
    run = await kovaak_run_store.get_kovaak_run(run_id, owner_id)
    if run is None:
        any_owner = await kovaak_run_store.get_kovaak_run_any_owner(run_id)
        if any_owner is not None:
            raise ProductCommandError("forbidden", "You don't have access to this Run")
        raise ProductCommandError("not_found", "KovaaK run not found", kind="unavailable")
    await _wait_for_in_flight_telemetry_cut(run_id, owner_id)
    try:
        snapshot = await kovaak_run_store.build_analysis_input_snapshot(run_id, owner_id)
    except (LookupError, ValueError) as exc:
        raise ProductCommandError("input_unavailable", str(exc), kind="unavailable") from exc
    run_window_mismatch = kovaak_run_store.capture_window_mismatch(run)
    snapshot = _apply_scenario_override_resolution(snapshot)
    snapshot = await asyncio.to_thread(_apply_telemetry_observed_resolution, snapshot)
    snapshot = _apply_challenge_shape_resolution(run, snapshot)
    if aim_family is not None:
        resolution = snapshot.get("scenario_resolution")
        if not isinstance(resolution, Mapping) or (
            resolution.get("classification_source") != "scenario_override"
        ):
            from kovaak_tracker.scenario_profiles import (
                FAMILY_BASELINE_LIMITATIONS,
                family_baseline_resolution,
            )

            snapshot = dict(snapshot)
            snapshot["scenario_resolution"] = family_baseline_resolution(
                scenario_hash=(
                    resolution.get("scenario_hash")
                    if isinstance(resolution, Mapping) else None
                ),
                display_name=(
                    resolution.get("display_name")
                    if isinstance(resolution, Mapping) else None
                ),
                registry_version=(
                    resolution["registry_version"]
                    if isinstance(resolution, Mapping) else ""
                ),
                manifest_version=(
                    resolution["manifest_version"]
                    if isinstance(resolution, Mapping) else ""
                ),
                aim_family=aim_family,
                classification_source="coach_specified",
                classification_confidence="confirmed",
                classification_basis=classification_basis,
                target_motion={"model": "unknown", "target_count_model": "unknown"},
                limitations=[
                    "coach_specified_is_a_coach_judged_family_not_an_identity",
                    *FAMILY_BASELINE_LIMITATIONS,
                ],
            )
    if reclassified and not force:
        completed_session = await queue.get_session(int(completed["id"]))
        if (
            completed_session is not None
            and completed_session.get("analysis_type")
            == _analysis_type_for_snapshot(snapshot)
        ):
            session_id = int(completed["id"])
            return {
                "session_id": session_id,
                "analysis_ref": f"analysis:{session_id}",
                "reused": True,
            }

    source_gate = validate_source_requirements(snapshot)
    if not source_gate["ready"]:
        missing = ", ".join(str(item) for item in source_gate["missing"])
        raise ProductCommandError(
            "input_unavailable",
            f"required Run sources are unavailable: {missing}",
            kind="unavailable",
        )
    selected_mode = source_gate["selected_mode"]
    if not isinstance(selected_mode, str):
        raise ProductCommandError("input_unavailable", "Run has no supported analysis tier", kind="unavailable")
    snapshot["source_requirements_version"] = "automatic_quality_tier.v1"
    replay_only = selected_mode in REPLAY_ONLY_MODES

    run_video = snapshot["sources"].get("video") or {}
    run_video_source = (
        Path(run_video["path"]) if run_video.get("availability") == "available" else None
    )
    if managed_video_source is not None:
        try:
            video_fingerprint = await asyncio.to_thread(_freeze_video_source, managed_video_source)
        except ProductCommandError as exc:
            if not replay_only:
                raise
            log.warning("analysis replay unavailable run_id=%s code=%s", run_id, exc.code)
            managed_video_error = exc.code
            managed_video_source = None
        else:
            stored_fingerprint = (run.get("video_summary") or {}).get("fingerprint")
            same_mismatched_run_video = (
                run_window_mismatch
                and isinstance(stored_fingerprint, Mapping)
                and stored_fingerprint.get("sha256") == video_fingerprint["sha256"]
                and stored_fingerprint.get("size") == video_fingerprint["size"]
            )
            if same_mismatched_run_video:
                managed_video_error = "run_window_mismatch"
                managed_video_source = None
            else:
                run_video_fingerprint = run_video.get("fingerprint") or {}
                preserves_run_identity = (
                    run_video_fingerprint.get("sha256") == video_fingerprint["sha256"]
                    and run_video_fingerprint.get("size") == video_fingerprint["size"]
                )
                snapshot["sources"]["video"] = {
                    **(run_video if preserves_run_identity else {}),
                    "basename": managed_video_source.name,
                    "fingerprint": video_fingerprint,
                    "path": str(managed_video_source),
                    "availability": "available",
                    "format_version": "mp4",
                }
    if managed_video_error and run_video_source is None and not run_window_mismatch:
        snapshot["sources"]["video"] = {
            **run_video,
            "availability": "unavailable",
            "reason": managed_video_error,
        }

    try:
        session_id = await queue.enqueue(
            owner_id,
            "",
            "",
            cm_per_360=cm_per_360,
            fov=fov,
            profile_default=dict(profile_default) if isinstance(profile_default, Mapping) else None,
            manual_override=dict(manual_override) if isinstance(manual_override, Mapping) else None,
            analysis_type=_analysis_type_for_snapshot(snapshot),
            input_mode=selected_mode,
            kovaak_run_id=run_id,
            input_snapshot=snapshot,
            status="uploading",
            require_no_active=not allow_parallel,
            video_receipt=(
                None if run_window_mismatch else bound_video_receipt(snapshot, run.get("video_receipt"))
            ),
            locale=locale,
        )
    except queue.ActiveSessionExists as exc:
        active = await queue.get_active_session(owner_id)
        raise ProductCommandError(
            "active_analysis",
            "An Analysis is already in progress",
            kind="unavailable",
            result_ref=f"analysis:{active['id']}" if active is not None else None,
        ) from exc
    if aim_family is not None:
        resolution = snapshot.get("scenario_resolution")
        scenario_hash = (
            resolution.get("scenario_hash") if isinstance(resolution, Mapping) else None
        )
        display_name = (
            resolution.get("display_name") if isinstance(resolution, Mapping) else None
        )
        if isinstance(scenario_hash, str) and _SCENARIO_OVERRIDE_HASH_RE.fullmatch(scenario_hash):
            note = (
                f"{display_name} classified by Coach as {aim_family}"
                if isinstance(display_name, str) and display_name
                else None
            )
            await asyncio.to_thread(
                _persist_scenario_override,
                scenario_hash,
                aim_family,
                note,
            )
    try:
        managed_video = ""
        managed_csv = ""
        workspace = session_dir(session_id)
        video_destination = workspace / "video.mp4"
        try:
            if managed_video_source is not None:
                video_destination.unlink(missing_ok=True)
                await asyncio.to_thread(
                    copy_path_to_path, managed_video_source, video_destination,
                )
                if not await asyncio.to_thread(
                    _matches_frozen_copy,
                    video_destination,
                    video_fingerprint,
                    source=managed_video_source,
                ):
                    raise ProductCommandError(
                        "source_unavailable", "Video source revision changed before managed copy",
                    )
                managed_video = str(video_destination)
            elif run_video_source is not None:
                workspace.mkdir(parents=True, exist_ok=True)
                run_video_fingerprint = run_video["fingerprint"]
                if not (
                    video_destination.exists()
                    and await asyncio.to_thread(
                        _matches_frozen_hard_link,
                        video_destination, run_video_source, run_video_fingerprint,
                    )
                ):
                    video_destination.unlink(missing_ok=True)
                    os.link(run_video_source, video_destination)
                if not await asyncio.to_thread(
                    _matches_frozen_hard_link,
                    video_destination, run_video_source, run_video_fingerprint,
                ):
                    raise ProductCommandError(
                        "source_unavailable", "Run video revision changed before managed link",
                    )
                managed_video = str(video_destination)
        except (OSError, ProductCommandError) as exc:
            if not replay_only:
                raise
            log.warning(
                "analysis replay setup failed run_id=%s session_id=%s code=video_unavailable cause=%s",
                run_id, session_id, exc.code if isinstance(exc, ProductCommandError) else type(exc).__name__,
            )
            try:
                video_destination.unlink(missing_ok=True)
            except OSError:
                log.warning("analysis replay cleanup failed session_id=%s", session_id)
        if selected_mode == "video_fallback":
            run_stats = snapshot["sources"].get("stats")
            stats_path = run_stats.get("path") if isinstance(run_stats, Mapping) else None
            stats_fingerprint = (
                run_stats.get("fingerprint") if isinstance(run_stats, Mapping) else None
            )
            if not isinstance(stats_path, str) or not isinstance(stats_fingerprint, Mapping):
                raise ProductCommandError(
                    "source_unavailable",
                    "Stats source identity is unavailable",
                    kind="unavailable",
                )
            stats_source = Path(stats_path)
            stats_destination = workspace / "stats.csv"
            try:
                copy_path_to_path(stats_source, stats_destination)
            except OSError as exc:
                try:
                    source_matches = await asyncio.to_thread(
                        _matches_frozen_copy, stats_source, stats_fingerprint,
                    )
                except OSError:
                    source_matches = False
                if not source_matches:
                    raise ProductCommandError(
                        "source_unavailable",
                        "Stats source revision changed before managed copy",
                        kind="unavailable",
                    ) from exc
                raise
            if not await asyncio.to_thread(
                _matches_frozen_copy,
                stats_destination,
                stats_fingerprint,
                source=stats_source,
            ):
                raise ProductCommandError(
                    "source_unavailable",
                    "Stats source revision changed before managed copy",
                    kind="unavailable",
                )
            managed_csv = str(stats_destination)
        await queue.set_session_input_paths(session_id, owner_id, managed_video, managed_csv)
        if not await queue.finish_upload(session_id):
            raise ProductCommandError("upload_state_lost", "The analysis input state is no longer valid. Please submit again.", kind="unavailable")
    except ProductCommandError:
        try:
            remove_session_workspace(session_id)
        finally:
            await queue.abort_uploading_session(session_id, owner_id)
        raise
    except Exception as exc:
        try:
            remove_session_workspace(session_id)
        finally:
            await queue.abort_uploading_session(session_id, owner_id)
        log.exception("input snapshot setup failed run_id=%s session_id=%s", run_id, session_id)
        raise ProductCommandError(
            "input_setup_failed",
            "Couldn't set up the analysis input snapshot",
        ) from exc
    return {
        "session_id": session_id,
        "analysis_ref": f"analysis:{session_id}",
        "input_mode": selected_mode,
        "limitations": [
            item for item in source_gate["missing"]
            if isinstance(item, str) and item != MISSING_VIDEO
        ] + ([MISSING_VIDEO] if not managed_video else []),
    }


async def retry_analysis(owner_id: str, analysis_id: int) -> dict[str, Any]:
    await get_analysis(owner_id, analysis_id)
    active = await queue.get_active_session(owner_id)
    if active is not None and int(active["id"]) != analysis_id:
        raise ProductCommandError(
            "active_analysis",
            "Another Analysis is already in progress",
            kind="unavailable",
            result_ref=f"analysis:{active['id']}",
        )
    try:
        updated = await queue.requeue_for_retry(analysis_id)
    except queue.RetryNotAllowed as exc:
        kind = "unavailable" if exc.code in {
            "active_analysis", "not_found", "missing_video", "missing_csv", "missing_snapshot",
        } else "failed"
        raise ProductCommandError(exc.code, exc.message, kind=kind) from exc
    return _safe_analysis(updated)


def _failure_result(
    command_id: str,
    code: str,
    message: str,
    *,
    kind: str = "failed",
    result_ref: str | None = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "schema_version": RESULT_SCHEMA_VERSION,
        "command_id": command_id,
        "status": "unavailable" if kind == "unavailable" else "failed",
        "warning_or_error": {"code": code, "message": message},
    }
    if result_ref is not None:
        out["result_ref"] = result_ref
    return out


async def execute_trusted_analysis_create(
    owner_id: str,
    run_id: int,
    *,
    cm_per_360: float | None,
    fov: float | None,
    profile_default: Mapping[str, object] | None = None,
    manual_override: Mapping[str, object] | None = None,
    managed_video_source: Path | None = None,
    managed_video_error: str | None = None,
    idempotency_key: str | None = None,
    allow_parallel: bool = False,
    force: bool = False,
    locale: str = "zh-CN",
    aim_family: str | None = None,
    classification_basis: str | None = None,
) -> dict[str, Any]:
    """Execute the validated desktop Analysis write and return the canonical result."""
    command_id = "analysis.create_from_run"
    if not isinstance(owner_id, str) or not owner_id.strip():
        return _failure_result(command_id, "invalid_owner", "owner is required")

    try:
        created = await create_analysis_from_run(
            owner_id,
            run_id,
            cm_per_360=cm_per_360,
            fov=fov,
            profile_default=profile_default,
            manual_override=manual_override,
            managed_video_source=managed_video_source,
            managed_video_error=managed_video_error,
            allow_parallel=allow_parallel,
            force=force,
            locale=locale,
            aim_family=aim_family,
            classification_basis=classification_basis,
        )
    except ProductCommandError as exc:
        return _failure_result(
            command_id,
            exc.code,
            exc.message,
            kind=exc.kind,
            result_ref=exc.result_ref,
        )
    analysis_ref = created.get("analysis_ref") or f"analysis:{created['session_id']}"
    return {
        "schema_version": RESULT_SCHEMA_VERSION,
        "command_id": command_id,
        "status": "succeeded",
        "result_ref": analysis_ref,
        "result": {**created, "analysis_ref": analysis_ref},
    }


async def execute_analysis_retry(
    owner_id: str,
    analysis_id: int,
    *,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """Re-enqueue a failed Analysis and return the canonical product result."""
    command_id = "analysis.retry"
    if not isinstance(owner_id, str) or not owner_id.strip():
        return _failure_result(command_id, "invalid_owner", "owner is required")
    try:
        retried = await retry_analysis(owner_id, analysis_id)
    except ProductCommandError as exc:
        return _failure_result(
            command_id,
            exc.code,
            exc.message,
            kind=exc.kind,
            result_ref=exc.result_ref,
        )
    return {
        "schema_version": RESULT_SCHEMA_VERSION,
        "command_id": command_id,
        "status": "succeeded",
        "result_ref": retried.get("analysis_ref"),
        "result": retried,
    }
