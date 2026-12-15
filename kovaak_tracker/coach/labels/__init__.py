"""B3 i18n diagnosis copy catalogs: isomorphic zh/en catalogs, keys = stable signal/archetype ids.

Catalog members (both sides must have the same names and the same key sets; locked by tests):
- PLAIN_MEANINGS / FINDING_DIAGNOSES / FINDING_PRESCRIPTIONS: plain_language_meaning, diagnosis
  templates and prescriptions of the advice.py static fallback Findings.
  Since work order ⑥, FINDING_PRESCRIPTIONS keeps only the "signal → capability-domain prescription" layer (no scenario names).
- CAPABILITY_DOMAINS: capability-domain id → display name (the nine capability-vocabulary domains).
- SPEED_PLAIN_MEANINGS / SPEED_FINDING_DIAGNOSES / SPEED_FINDING_PRESCRIPTIONS:
  rewritten reverse_ratio copy under the work order ⑤ speed-throughput reading scope.
- TRACKING_*: same as above for the advice_tracking.py fallback Findings (including conditional fragment templates).
- VERIFICATION: comparable conditions / retest / stop rules filled by _finalize (not shown on screen directly;
  persisted with the issue/prescription into the overview corpus).
- PRIORITY_REASONS / UNCLASSIFIED: priority reasons and the unclassified label hardcoded in diagnosis.py.
- ARCHETYPE_LABELS / ROOT_CAUSES: profile labels and root-cause triples of the profiles.py frozen fallback
  (the zh side references the profiles constants directly instead of keeping a second copy).

zh copy = the existing Chinese copy carried over verbatim (the golden contract requires byte-for-byte equality with pre-migration output).
"""
from __future__ import annotations

from . import en as en_us
from . import zh as zh_cn

_CATALOGS = {"zh-CN": zh_cn, "en-US": en_us}


def catalog(locale: str):
    """Return the diagnosis copy catalog for *locale* (unknown -> zh-CN)."""
    return _CATALOGS.get(locale, zh_cn)


__all__ = ["catalog"]
