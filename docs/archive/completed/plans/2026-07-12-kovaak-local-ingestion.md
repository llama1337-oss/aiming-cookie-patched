# KovaaK Local Ingestion — Executable Construction Plan

> **Status: completed (2026-07-12, Task 1)**
> **Task 1: Stats / Performance parser + local directory discovery foundation**
> **Source:** RefleK’s (GPL-3.0) related implementation and behavior contract; the implementation is ported to Aiming Cookie's Python/Tauri boundary without introducing the Go/Wails runtime.

## Frozen

1. The Aiming Cookie project adopts **GPL-3.0**; retain RefleK’s license and source notices, and mark upstream provenance in ported modules.
2. The existing `kovaak_tracker.csv_parser.parse_stats_csv` is the de facto parsing entry point for Stats CSV; this Task does not rewrite or copy it.
3. The actual file extension of `.performance` files is `.perf`; the Task only parses protobuf-wire fields already verified by RefleK’s; unknown fields must be skipped, and parsing must never fail due to future field extensions.
4. The watcher in this Task is only responsible for polling, deduplication, stable-file detection and invoking callbacks with discovery results; it does not write to the database, does not change the History schema, and does not touch frontend routes.
5. Stats and Performance are paired via normalized file stems; when the paired file is missing, a single-file discovery event can still be emitted.
6. Raw Input, automatic video matching, frontend entry points, Coach tools, cloud sync and benchmark UI are not part of Task 1.
7. Do not copy RefleK’s Wails/Go runtime; do not add the sibling repo as a git submodule or runtime dependency.

## Allowed files

- `LICENSE` (new)
- `NOTICE` (new)
- `docs/superpowers/plans/README.md`
- `docs/superpowers/plans/2026-07-12-kovaak-local-ingestion.md`
- `kovaak_tracker/performance_parser.py` (new)
- `webapp/backend/kovaak_ingest.py` (new)
- `tests/test_performance_parser.py` (new)
- `webapp/tests/test_kovaak_ingest.py` (new)

Do not modify any other files. If the scope must be expanded, stop and report.

## Task 1 — parser and watcher foundation

### Tests first

1. Use a minimal in-memory protobuf-wire fixture to verify that the `.perf` header, challenge profile and event payload can be parsed.
2. Verify that unknown protobuf fields are skipped.
3. Verify that corrupted/truncated payloads raise an explicit exception.
4. Verify that the watcher only discovers `.csv` Stats and `.perf` Performance files, ignoring directories and other extensions.
5. Verify that the watcher deduplicates the same path and does not fire callbacks while a file is still being written.
6. Verify that stats/performance are paired using normalized stems, and that a single file also produces a discovery result.

### Implementation

- `kovaak_tracker/performance_parser.py`
  - Implement a minimal protobuf wire reader with the standard library, adding no protobuf runtime dependency;
  - Output a dataclass containing header, challenge profile and events;
  - Map the payload types confirmed by RefleK’s;
  - Remain forward-compatible with unknown fields;
  - Perform no diagnosis or threshold judgments.

- `webapp/backend/kovaak_ingest.py`
  - Provide `.stats/.csv` and `.perf` path recognition;
  - Provide normalized stem pairing;
  - Provide a stoppable polling watcher;
  - Only fire the callback after file size/mtime is stable across two consecutive scans;
  - The callback payload contains only the path, file type, paired path and parse summary; it does not write to the DB.

- `LICENSE` / `NOTICE`
  - Add the GPL-3.0 full text;
  - Clearly state the source and modification status of Aiming Cookie and the RefleK’s-related ported modules.

## Verify

```bash
pytest tests/test_performance_parser.py webapp/tests/test_kovaak_ingest.py -q
python -m compileall kovaak_tracker/performance_parser.py webapp/backend/kovaak_ingest.py
cmp -s AGENTS.md CLAUDE.md
git diff --check
git status --short
```

## Stop rule

- Field meanings cannot be proven with existing RefleK’s fixtures or constructed fixtures;
- A new protobuf/Go/Wails runtime would need to be introduced;
- The existing Stats parser, DB schema, History API or frontend would need to be changed;
- GPL attribution or third-party dependencies are found to be unclear;
- Any necessary change beyond the Allowed files.

## Definition of Done

- Task 1 related tests pass;
- The parser can parse known `.perf` samples and is compatible with unknown fields;
- The watcher reliably discovers and deduplicates KovaaK Stats/Performance files;
- The Aiming Cookie root directory contains GPL-3.0 and RefleK’s attribution notices;
- No Wails/Go runtime is introduced, and existing business APIs and user paths are unchanged.
