"""AI aim coach: single-shot coaching output (diagnosis -> viz).

``build_report`` is imported lazily — it depends on heavy libraries such as numpy/plotly (via visualization);
pure-logic submodules (advice / diagnosis / knowledge_registry) must not be dragged down by that and must
be importable and testable on their own without the heavy dependencies installed.

To get build_report: ``from kovaak_tracker.coach import build_report`` (first access triggers the
import) or directly ``from kovaak_tracker.coach.report import build_report``.
"""
from __future__ import annotations

__all__ = ["build_report"]


def __getattr__(name):
    if name == "build_report":
        from .report import build_report
        return build_report
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
