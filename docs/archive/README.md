# Aiming Cookie Documentation Archive

> **Status: historical materials area, not a current source of truth.** Start day-to-day work from [`../README.md`](../README.md); do not scan this directory by default.

## Categories

- [`completed/plans/`](completed/plans/): implementation plans that have been completed, retaining the approved scope, acceptance method and traceability evidence;
- [`blocked/plans/`](blocked/plans/): plans paused mid-implementation because they got stuck at a verification gate and were not accepted (e.g. [`blocked/plans/2026-07-27-coach-guided-teaching-loop-v1.md`](blocked/plans/2026-07-27-coach-guided-teaching-loop-v1.md) stopped at the real Provider gate); neither completed nor permanently No-Go, they must not be cited as completed or executed further;
- [`frozen/plans/`](frozen/plans/): plans whose prerequisites are not met or that are explicitly No-Go in the current phase;
- [`retired/plans/`](retired/plans/): plans whose technical assumptions or product boundaries are no longer valid and that must explicitly never be executed;
- [`retired/specs/`](retired/specs/): old designs that have been absorbed/superseded by the PRD, Architecture, UI/UX docs or new specs;
- Other documents under [`retired/`](retired/): retired design handoffs or explanatory materials, for historical reference only; they do not constitute a current entry point or execution authorization;
- [`legacy/`](legacy/): old product descriptions, old strategy and old research documents;
- [`reviews/`](reviews/): historical review snapshots saved by date;
- [`history/`](history/): day-by-day R&D logs split out of the active progress document;
- [`design-references/`](design-references/): old prompts, mockups and design references; not an executable visual source of truth.
- [`history/2026-08-12-coach-architecture-handoff.md`](history/2026-08-12-coach-architecture-handoff.md): architecture handoff and E2E background for Coach connecting directly to the Node sidecar, for traceability only; for the current startup flow and status, [`../DEVELOPMENT.md`](../DEVELOPMENT.md) and [`../PROGRESS.md`](../PROGRESS.md) respectively are authoritative.

- [`completed/plans/2026-08-13-architecture-rewrite.md`](completed/plans/2026-08-13-architecture-rewrite.md): the 2026-08-13 authorization and plan for SQLite → JSON and Coach connecting directly to the sidecar; for the current contract, [`../ARCHITECTURE.md`](../ARCHITECTURE.md) is authoritative.

Assessments in `docs/superpowers/assessments/` are research evidence and point-in-time judgments, not product, architecture or current-implementation authority; durable conclusions take effect only after they are absorbed into the corresponding active source of truth.

## Usage Rules

1. The status of an archived file represents only that time, not the present;
2. When archived content conflicts with active documents, the responsibility boundaries and sources of truth listed in [`../README.md`](../README.md) are authoritative;
3. Never hand completed, frozen, retired or other archived plans to an executor;
4. When an old conclusion needs to be restored, first check it against the current code, then re-approve it in the corresponding active source of truth, spec or plan;
5. Archives should keep the original file names wherever possible, to ease tracing via git history and full-text search;
6. Daily progress snapshots use the `history/PROGRESS-YYYY-MM-DD-<topic>.md` naming; historical links should point to the actual archive location, without keeping stale active paths;
7. Active documents may link to the archive as evidence, but must never copy archived content back to form a second source of truth.
