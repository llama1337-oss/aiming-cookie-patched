# RUNBOOK_OFFSETS (internal handbook, not distributed with the open-source repository)

This handbook is an internal operations document of the Aiming Cookie team and, for product and upstream game ToS reasons, is not distributed with the open-source repository.

Offset recovery after a game update is performed automatically by a four-tier adaptive chain (bundled table → DATA_ROOT cache →
offsets.aimingcookie.com cloud table → GUOA runtime self-location); if all tiers fail, it reports an error fail-fast
and prompts for manual re-acquisition. For the manual re-acquisition procedure, RVA location and binary diffing methods, see the internal documentation.

— Aiming Cookie maintainers
