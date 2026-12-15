"""Capability domain → standard-answer scenario anchor table (work order ⑥; first draft **pending Diandian's review**, scenario picks may change).

Background (whitelist audit issue 2 + coach chain audit link 5): since work order ⑥ the advice static prescription layer
keeps only the "signal → capability-domain prescription" layer (labels.FINDING_PRESCRIPTIONS/TRACKING_PRESCRIPTIONS,
no concrete scenario names); "capability domain → which concrete scenarios to practice" is handled by this table, replacing the old dozen-odd hardcoded
scenario names.

Scenario-selection rule = three-way relay (the data side of the coach-system retrieval discipline):
1. Locally installed standard answers first (local Scenarios has <name>.sce → local_installed);
2. Not installed: recommend and mark as needing a Steam Workshop subscription (needs_subscription);
3. No matching standard answer → keep the capability-domain prescription and suggest sce_forge customization or scenario.search
   (custom_fallback).

Data sources (per anchor: capability domain / scenario name / one line on why it is the standard answer / source / workshop or local
identifier): scenarios and origin come from the research-corpus fingerprint library
``.zcode/route-mining/full_extract/_index.json`` (rel_path prefix local/ or
workshop/<id>/); the "why" and chain IDs come from the confirmed chains of
``.zcode/route-mining/capability-vocabulary.md`` v1.3 and registry.v14.

fail-open: install_dir missing / probe failure → status="unverified"; never raise,
never fabricate "installed locally".
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

ANCHOR_TABLE_VERSION = "standard_anchors.v0.1"
# First draft hand-picked from the fingerprint library + vocabulary, not yet reviewed one by one by Diandian: picks may change; promoted to final after review.
ANCHOR_TABLE_REVIEW_STATUS = "draft_pending_review"

# Capability-domain ids share the vocabulary of labels.CAPABILITY_DOMAINS / sce_reading.training.domains.
DOMAINS = (
    "reactive_change",
    "smooth_tracking",
    "static_positioning",
    "micro_adjust",
    "confirm_timing",
    "reset_management",
    "target_switching",
    "target_reading",
    "pressure_pacing",
)

# status values (the visible outcomes of the three-way relay).
STATUS_LOCAL_INSTALLED = "local_installed"
STATUS_NEEDS_SUBSCRIPTION = "needs_subscription"
STATUS_UNVERIFIED = "unverified"          # install_dir unavailable, not probed
STATUS_CUSTOM_FALLBACK = "custom_fallback"  # no anchor in the domain, use custom/search

# Anchor entry fields: domain / scenario / why (one line on why it is the standard answer) /
# source (chain ID or official doc) / origin (local | workshop) / workshop_id.
STANDARD_ANCHORS: tuple[dict[str, str], ...] = (
    {
        "domain": "reactive_change",
        "scenario": "Humanoid Strafe",
        "why": "The standard carrier of a ten-tier direction-change density progression (-0.1s per tier); the value-by-value cross-check sample for the domain 1 prescription syntax",
        "source": "capability-vocabulary domain 1 [confirmed chain C60] [tier stats: Humanoid Strafe ten tiers 1.2→0.4]",
        "origin": "local",
        "workshop_id": "",
    },
    {
        "domain": "smooth_tracking",
        "scenario": "Centering I 180 no strafes",
        "why": "The LR 60-60 long-period tier removes the direction-change variable, so error comes only from speed matching and tension (smallest attribution surface); the thin r10 target amplifies tension",
        "source": "capability-vocabulary domain 2 [confirmed chain C51 isomorph / MO04 confirmed key]",
        "origin": "local",
        "workshop_id": "",
    },
    {
        "domain": "smooth_tracking",
        "scenario": "Smooth Thin Strafe Always Right",
        "why": "The C51 confirmed chain itself: LR 1000-1000 one-directional long glides, where speed-matching error directly shows up as a thinner or denser hit stream",
        "source": "capability-vocabulary domain 2 [confirmed chain C51 Smooth Thin LR1000-1000]",
        "origin": "workshop",
        "workshop_id": "2816737380",
    },
    {
        "domain": "static_positioning",
        "scenario": "Wide Wall 3 Targets",
        "why": "r120 speed-building tier: the standard starting point of the two-step build-speed → tighten-accuracy prescription (within the family only one variable, size, changes)",
        "source": "capability-vocabulary domain 3 [confirmed chains C34/C17/C32]",
        "origin": "local",
        "workshop_id": "",
    },
    {
        "domain": "micro_adjust",
        "scenario": "1wall 6targets extra small",
        "why": "r8 micro targets + wide spread (span 1856uu) make micro-adjustment and gaze allocation the explicit main task",
        "source": "capability-vocabulary domains 3/4 [confirmed chains KL02/C22]",
        "origin": "local",
        "workshop_id": "",
    },
    {
        "domain": "micro_adjust",
        "scenario": "Amare GarfMicroTS",
        "why": "r24 + multi-hit kills (hp50) + slow drift: a pure fingertip scenario whose scoring structure forces a micro-adjustment window to exist",
        "source": "capability-vocabulary domain 4 [confirmed chain C93]",
        "origin": "local",
        "workshop_id": "",
    },
    {
        "domain": "confirm_timing",
        "scenario": "1w6ts reload",
        "why": "Six self-destruct tiers of 250–500ms turn the confirmation window from self-discipline into a mechanic; the standard ladder for making confirmation explicit",
        "source": "capability-vocabulary domain 5 [confirmed chain C42 (1w6ts six tiers)]",
        "origin": "workshop",
        "workshop_id": "1700302825",
    },
    {
        "domain": "reset_management",
        "scenario": "1w2ts reload",
        "why": "Recentering baseline scenario: a two-target wall scenario that loads micro-adjustment + long-distance settling + switching at once; the standard carrier of the reset-domain diagnostic slot",
        "source": "capability-vocabulary domain 6 [contrast-confirmed KL13]",
        "origin": "local",
        "workshop_id": "",
    },
    {
        "domain": "target_switching",
        "scenario": "2t Chain Mc",
        "why": "Patrol chains + limited-ammo clicking turn the continuity of target-switch transitions (flick → catch → flick again) into the score",
        "source": "capability-vocabulary domain 7 [confirmed chains C31/KL23]",
        "origin": "workshop",
        "workshop_id": "3376315733",
    },
    {
        "domain": "target_reading",
        "scenario": "Ground Plaza",
        "why": "A library of 10 classifiable bot behaviors; the starting point of the readability progression route (Ground Plaza→STRAFETRACK→blink…)",
        "source": "capability-vocabulary domain 8 [confirmed chains C60/KL12/MO02]",
        "origin": "workshop",
        "workshop_id": "1541094512",
    },
    {
        "domain": "pressure_pacing",
        "scenario": "Tile Frenzy",
        "why": "30s of large targets that die fast and relocate: the natural baseline carrier for throughput pacing (the BPM = kills per second × 60 pacing method)",
        "source": "registry.v14 community.aimwiki.metronome-pacing-method + fingerprint library workshop/1352676992",
        "origin": "workshop",
        "workshop_id": "1352676992",
    },
)

# Domain → anchor tuple (table order is the priority order).
_BY_DOMAIN: dict[str, tuple[dict[str, str], ...]] = {
    domain: tuple(e for e in STANDARD_ANCHORS if e["domain"] == domain)
    for domain in DOMAINS
}

_STATUS_NOTE = {
    "zh-CN": {
        STATUS_LOCAL_INSTALLED: "installed locally",
        STATUS_NEEDS_SUBSCRIPTION: "workshop subscription required",
        STATUS_UNVERIFIED: "install status unverified",
        STATUS_CUSTOM_FALLBACK: "no matching standard anchor: use sce_forge customization or scenario.search",
    },
    "en-US": {
        STATUS_LOCAL_INSTALLED: "installed locally",
        STATUS_NEEDS_SUBSCRIPTION: "workshop subscription required",
        STATUS_UNVERIFIED: "install status unverified",
        STATUS_CUSTOM_FALLBACK: (
            "no matching standard anchor: use sce_forge customization or scenario.search"
        ),
    },
}


def anchors_for_domain(domain: str) -> tuple[dict[str, str], ...]:
    """Domain → anchor entries (keeps the in-table priority order; domains without anchors return empty)."""
    return _BY_DOMAIN.get(domain, ())


def _local_scenario_dir(install_dir: str | Path | None) -> Path | None:
    if not install_dir:
        return None
    return (
        Path(install_dir) / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios"
    )


def anchor_status(scenario: str, install_dir: str | Path | None) -> str:
    """Probe for steps 1/2 of the three-way relay (fail-open).

    If the same .sce exists in the local Scenarios → local_installed; otherwise use the table's origin
    registration (workshop → needs_subscription); probe unavailable → unverified.
    Only checks file existence and does not parse the .sce (lightweight, never raises).
    """
    scenarios = _local_scenario_dir(install_dir)
    if scenarios is None:
        return STATUS_UNVERIFIED
    try:
        if (scenarios / f"{scenario}.sce").exists():
            return STATUS_LOCAL_INSTALLED
    except OSError:
        return STATUS_UNVERIFIED
    entry = next(
        (e for e in STANDARD_ANCHORS if e["scenario"] == scenario), None,
    )
    if entry is not None and entry["origin"] == "workshop":
        return STATUS_NEEDS_SUBSCRIPTION
    return STATUS_UNVERIFIED


def resolve_domain_anchors(
    domain: str,
    *,
    install_dir: str | Path | None = None,
    locale: str = "zh-CN",
) -> list[dict[str, Any]]:
    """Capability domain → list of standard answers with relay status (the minimal user-facing unit on the consumer side)."""
    notes = _STATUS_NOTE.get(locale) or _STATUS_NOTE["zh-CN"]
    resolved: list[dict[str, Any]] = []
    for entry in anchors_for_domain(domain):
        status = anchor_status(entry["scenario"], install_dir)
        resolved.append({
            "domain": entry["domain"],
            "scenario": entry["scenario"],
            "why": entry["why"],
            "source": entry["source"],
            "origin": entry["origin"],
            **({"workshop_id": entry["workshop_id"]} if entry["workshop_id"] else {}),
            "status": status,
            "status_note": notes.get(status, status),
            "anchor_table_version": ANCHOR_TABLE_VERSION,
            "review_status": ANCHOR_TABLE_REVIEW_STATUS,
        })
    return resolved


def expand_prescriptions(
    prescriptions: list[Any],
    *,
    install_dir: str | Path | None = None,
    locale: str = "zh-CN",
    domain_names: dict[str, str] | None = None,
) -> list[Any]:
    """Expand capability-domain-level prescriptions into scenario-level prescriptions via the anchor table (the three-way relay in practice).

    Consumer: ``coach.report.build_report``. Rules:
    - ``prescription.scenario`` matches a capability-domain id (in domain_names) → expand per domain into
      1-3 standard answers (Prescription.scenario=scenario name, reason=original action + why + status,
      source_level="coach_first_party");
    - no anchor in the domain → keep the original prescription and append "no matching standard answer: use custom/search" to reason;
    - non-domain actions such as "lower sens" pass through unchanged.
    """
    from ..advice import Prescription

    names = domain_names or {}
    notes = _STATUS_NOTE.get(locale) or _STATUS_NOTE["zh-CN"]
    expanded: list[Any] = []
    for prescription in prescriptions:
        domain = getattr(prescription, "scenario", None)
        if domain not in names:
            expanded.append(prescription)
            continue
        action = prescription.reason
        domain_label = names.get(domain, domain)
        anchors = resolve_domain_anchors(domain, install_dir=install_dir, locale=locale)
        if not anchors:
            expanded.append(Prescription(
                scenario=domain,
                reason=(
                    f"{action} ({domain_label}; {notes[STATUS_CUSTOM_FALLBACK]})"
                ),
                cue=action,
                purpose=prescription.purpose,
                target_metrics=list(prescription.target_metrics),
                expected_direction=list(prescription.expected_direction),
                retest_after=prescription.retest_after,
                stop_or_adjust_rule=prescription.stop_or_adjust_rule,
                source_level=prescription.source_level,
            ))
            continue
        for anchor in anchors:
            expanded.append(Prescription(
                scenario=anchor["scenario"],
                reason=(
                    f"{action} ({domain_label} standard answer: {anchor['why']}; "
                    f"{anchor['status_note']})"
                ),
                cue=action,
                purpose=prescription.purpose,
                target_metrics=list(prescription.target_metrics),
                expected_direction=list(prescription.expected_direction),
                retest_after=prescription.retest_after,
                stop_or_adjust_rule=prescription.stop_or_adjust_rule,
                source_level="coach_first_party",
            ))
    return expanded


__all__ = [
    "ANCHOR_TABLE_REVIEW_STATUS",
    "ANCHOR_TABLE_VERSION",
    "DOMAINS",
    "STANDARD_ANCHORS",
    "anchor_status",
    "anchors_for_domain",
    "expand_prescriptions",
    "resolve_domain_anchors",
]
