"""End-to-end: fair summary -> CoachReport. Wires advice + diagnosis +
visualization, with degradation."""
from __future__ import annotations

from ..advice import advise, compare_table
from ..advice_tracking import advise_tracking, _flatten_metrics
from .diagnosis import build_diagnosis, CoachReport
from .standard_anchors import expand_prescriptions



def _is_tracking_summary(summary) -> bool:
    """Heuristic: tracking metrics.json shape has tension/loss groups or
    tracking-specific scalars."""
    if not isinstance(summary, dict):
        return False
    if "tension" in summary or "loss" in summary:
        return True
    return any(k in summary for k in ("on_target_pct", "ptc", "loss_count"))


def _expand_anchor_prescriptions(findings, meta) -> None:
    """Work order ⑥: expand capability-domain-level prescriptions into scenario-level prescriptions via the standard-answer anchor table (rewritten in place).

    Three-way relay: locally installed first → not installed, marked as needing a subscription → no matching anchor keeps the domain prescription and suggests
    custom/search. When install_dir is missing everything is marked unverified (fail-open; never fabricate
    "locally installed").
    """
    from .labels import catalog

    locale = meta.get("locale") if isinstance(meta.get("locale"), str) else "zh-CN"
    domain_names = catalog(locale).CAPABILITY_DOMAINS
    for finding in findings:
        finding.prescriptions = expand_prescriptions(
            finding.prescriptions,
            install_dir=meta.get("install_dir"),
            locale=locale,
            domain_names=domain_names,
        )


def build_report(summary, reference_summary=None, meta=None, *, include_figures: bool = True) -> CoachReport:
    meta = meta or {}
    summary_type = meta.get("summary_type")
    locale = meta.get("locale") if isinstance(meta.get("locale"), str) else "zh-CN"
    scenario_reading = (
        meta.get("scenario_reading")
        if isinstance(meta.get("scenario_reading"), dict)
        else None
    )
    if summary_type == "tracking" or (
        summary_type is None and _is_tracking_summary(summary)
    ):
        findings = advise_tracking(
            summary,
            cm_per_360=meta.get("cm_per_360"),
            ball_w=meta.get("ball_w"),
            locale=locale,
        )
        _expand_anchor_prescriptions(findings, meta)
        flat_summary = _flatten_metrics(summary)
        comparison = None
        diagnosis = build_diagnosis(findings, flat_summary, comparison, meta)
    else:
        findings = advise(
            summary, reference_summary,
            cm_per_360=meta.get("cm_per_360"), locale=locale,
            scenario_reading=scenario_reading,
        )
        _expand_anchor_prescriptions(findings, meta)
        comparison = compare_table(summary, reference_summary) if reference_summary else None
        diagnosis = build_diagnosis(findings, summary, comparison, meta)

    figures: dict = {}
    notes: list[str] = []
    if include_figures:
        try:
            from .visualization import build_figures
            figures = build_figures(diagnosis)
        except Exception as e:
            notes.append(f"Chart unavailable: {e}")

    report = CoachReport(
        diagnosis=diagnosis, figures=figures, narration=None, notes=notes,
    )
    return report
