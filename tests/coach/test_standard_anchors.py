"""Work order ⑥: capability domain → standard answer anchor table and three-way relay.

Contract:
- The table covers nine domains, 1-3 per domain; each carries domain/scenario/why/source/origin;
- The initial version is marked draft_pending_review as a whole (pending Diandian's review, scenario picks may change);
- Relay: installed locally local_installed → not installed but registered on workshop needs_subscription →
  install_dir missing unverified → no anchor in domain gives a custom_fallback hint;
- expand_prescriptions only expands capability domain id prescriptions; non-domain actions (lower sens) pass through unchanged.
"""
from __future__ import annotations

from dataclasses import asdict

from kovaak_tracker.advice import Prescription
from kovaak_tracker.coach.labels import catalog
from kovaak_tracker.coach.standard_anchors import (
    ANCHOR_TABLE_REVIEW_STATUS,
    ANCHOR_TABLE_VERSION,
    DOMAINS,
    anchor_status,
    anchors_for_domain,
    expand_prescriptions,
    resolve_domain_anchors,
)


def test_anchor_table_covers_all_nine_domains_with_one_to_three_each():
    assert set(DOMAINS) == set(catalog("zh-CN").CAPABILITY_DOMAINS)
    for domain in DOMAINS:
        anchors = anchors_for_domain(domain)
        assert 1 <= len(anchors) <= 3, domain
        for entry in anchors:
            assert entry["domain"] == domain
            assert entry["scenario"]
            assert entry["why"]
            assert entry["source"]
            assert entry["origin"] in ("local", "workshop")
            if entry["origin"] == "workshop":
                assert entry["workshop_id"].isdigit()


def test_anchor_table_marks_draft_review_status():
    assert ANCHOR_TABLE_REVIEW_STATUS == "draft_pending_review"
    assert ANCHOR_TABLE_VERSION == "standard_anchors.v0.1"
    # The status label can be carried out with the resolution result (the pending-Diandian's-review hint is not lost).
    resolved = resolve_domain_anchors("pressure_pacing", install_dir=None)
    assert resolved
    assert all(r["review_status"] == "draft_pending_review" for r in resolved)
    assert all(r["anchor_table_version"] == ANCHOR_TABLE_VERSION for r in resolved)


def test_relay_local_install_wins(tmp_path):
    scenarios = (
        tmp_path / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios"
    )
    scenarios.mkdir(parents=True)
    (scenarios / "Tile Frenzy.sce").write_bytes(b"Name=Tile Frenzy\n")
    assert anchor_status("Tile Frenzy", tmp_path) == "local_installed"
    resolved = resolve_domain_anchors("pressure_pacing", install_dir=tmp_path)
    by_name = {r["scenario"]: r for r in resolved}
    assert by_name["Tile Frenzy"]["status"] == "local_installed"
    assert by_name["Tile Frenzy"]["status_note"] == "installed locally"


def test_relay_workshop_entry_needs_subscription(tmp_path):
    empty = tmp_path / "kovaak"
    (empty / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios").mkdir(
        parents=True,
    )
    assert anchor_status("Tile Frenzy", empty) == "needs_subscription"
    resolved = resolve_domain_anchors("pressure_pacing", install_dir=empty)
    assert resolved[0]["status"] == "needs_subscription"
    assert resolved[0]["status_note"] == "workshop subscription required"
    assert resolved[0]["workshop_id"] == "1352676992"


def test_relay_unverified_when_install_dir_missing():
    assert anchor_status("Tile Frenzy", None) == "unverified"
    resolved = resolve_domain_anchors("pressure_pacing", install_dir=None)
    assert resolved[0]["status"] == "unverified"
    assert resolved[0]["status_note"] == "install status unverified"


def test_expand_prescriptions_expands_domains_and_passes_through_actions():
    domain_names = catalog("zh-CN").CAPABILITY_DOMAINS
    prescriptions = [
        Prescription("pressure_pacing", "Beat pacing: adjust up/down by hit-rate band"),
        Prescription("lower sens 5-10% (cm/360 ↑)", "Braking assist experiment"),
    ]
    expanded = expand_prescriptions(prescriptions, domain_names=domain_names)
    assert [p.scenario for p in expanded] == [
        a["scenario"] for a in anchors_for_domain("pressure_pacing")
    ] + ["lower sens 5-10% (cm/360 ↑)"]
    pacing = expanded[0]
    assert pacing.reason.startswith("Beat pacing: adjust up/down by hit-rate band")
    assert "standard answer" in pacing.reason
    assert pacing.cue == "Beat pacing: adjust up/down by hit-rate band"
    assert pacing.source_level == "coach_first_party"
    assert expanded[-1].source_level == "community_consensus"  # passed through unchanged


def test_expand_prescriptions_custom_fallback_when_domain_unanchored():
    domain_names = dict(catalog("zh-CN").CAPABILITY_DOMAINS)
    # Construct a domain with no anchors in the table: temporarily removing pressure_pacing anchors isn't feasible (constant table),
    # so use a fake domain registered only in domain_names to verify the custom_fallback branch semantics.
    domain_names["custom_probe_domain"] = "Probe domain"
    expanded = expand_prescriptions(
        [Prescription("custom_probe_domain", "Probe action")],
        domain_names=domain_names,
    )
    assert len(expanded) == 1
    assert expanded[0].scenario == "custom_probe_domain"
    assert "no matching standard anchor" in expanded[0].reason
    assert "sce_forge" in expanded[0].reason
    assert expanded[0].cue == "Probe action"


def test_advice_findings_carry_domain_level_prescriptions_only():
    """Split contract: prescriptions produced by advice no longer contain named scenarios (intermediate layer before anchor expansion)."""
    from kovaak_tracker.advice import advise

    summary = {
        "reverse_ratio": {"med": 0.4},
        "peak_position_pct": {"med": 65.0},
        "peak_speed_deg": {"med": 5.0},
        "throughput": {"med": 5.0},
    }
    reference = {"peak_speed_deg": {"med": 10.0}, "throughput": {"med": 10.0}}
    findings = advise(summary, reference, None, "zh-CN")
    for finding in findings:
        for prescription in finding.prescriptions:
            assert prescription.scenario in (
                set(catalog("zh-CN").CAPABILITY_DOMAINS) | {"lower sens 5-10% (cm/360 ↑)"}
            ), (finding.signal, asdict(prescription))
