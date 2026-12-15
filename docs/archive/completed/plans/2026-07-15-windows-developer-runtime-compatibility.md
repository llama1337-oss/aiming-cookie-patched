# Windows Developer / Runtime Compatibility — Implementation Plan

> **Status: completed (2026-07-15).** Tasks 1–2 are complete; this plan does not declare the formal frontend, GUI, real KovaaK, Raw Input, high polling-rate, installer, signing or updater as passing.
>
> **Completion evidence:** Windows real-machine results for the Python, Coach/Pi source, Pi AI, frontend adapters and Tauri MSVC automated Gates are in [`../../../PROGRESS.md`](../../../PROGRESS.md).
>
> Upstream sources of truth: [`../../../PRD.md`](../../../PRD.md), [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md), [`../../../ROADMAP.md`](../../../ROADMAP.md).
> This plan adds no new product semantics, schema, data lifecycle or security permissions; no new spec is required.

## Goal

Enable the current Windows development machine to actually execute the existing Desktop / Coach runtime automated Gates, instead of continuing to rely on historical macOS results or misreporting environment blockers as product passes:

```text
Python backend
  -> Node + tsx + pinned Pi source
  -> Coach runtime tests / subprocess fallback

Tauri build script
  -> existing placeholder icon source
  -> Windows MSVC cargo checks
```

## Confirmed implementation gaps

1. The Python Coach subprocess passes Windows absolute paths directly to Node `--import`; the Node ESM loader requires a `file:///...` URL.
2. When a fresh install runs the Pi Agent source from the repo root, the pinned `third_party/pi/tsconfig.json` is not set, so bare imports wrongly resolve to the not-yet-generated `dist`.
3. The Coach knowledge parity test hardcodes `.venv/bin/python`, so the Windows `.venv/Scripts/python.exe` is unreachable.
4. The Tauri Windows build script requires `icons/icon.ico`; the repo only has the tracked `icons/icon.png`, so Rust checks fail before reaching project code.

## Frozen decisions

1. The Node loader specifier is generated with `Path.resolve().as_uri()`; never hand-write drive letters, backslash replacement or shell quoting.
2. The `run-turn.ts` argv, `PI_SOURCE_DIR` and `TSX_TSCONFIG_PATH` remain absolute local paths; only the `--import` loader uses a file URL.
3. The Coach runtime continues to load the pinned Pi source directly; never generate, commit or depend on `third_party/pi/**/dist`.
4. `icon.ico` is only mechanically generated from the existing tracked `icons/icon.png` as a compile-time placeholder; it is not the official brand icon and does not lift the installer, signing, updater or release packaging Gates.
5. `bundle.active=false`, the formal frontend routes and the frontend reconstruction order remain unchanged; this plan must not restore the prototype, create placeholder App Router routes or disguise `npm run build` as closed.
6. Pi `packages/coding-agent`, shell, filesystem, skills and prompt harness are not within the Aiming Cookie product tool boundary; their full-repo Windows failures are not escalated to current product Gates and must not be modified in this plan.
7. This plan does not calibrate Raw Input, high polling-rate, real KovaaK or kinematic thresholds, and does not declare release-ready.
8. Unless Diandian separately requests it, do not commit, push or create release packages.

## Task 1 — Windows runtime / build unblockers

> This Task contains two workstreams whose Allowed files do not overlap at all. Once Diandian explicitly assigns Task 1, it may be implemented in parallel by two Luna-role subagents; the main agent must review and accept each separately, and if either workstream triggers a Stop rule, the other workstream's success must not override it.

### Workstream A — Python ↔ Pi Windows startup compatibility

#### Allowed files

- `webapp/backend/config.py`
- `webapp/backend/coach_runtime.py`
- `webapp/tests/test_coach_runtime.py`
- `webapp/tests/test_coach_tool_runtime.py`
- `webapp/coach-runtime/test/knowledge-parity.test.ts`
- `scripts/run-coach-sidecar.sh`

#### Tests first

1. Add a Windows-safe command regression in `webapp/tests/test_coach_runtime.py`: when the temporary loader exists, `_subprocess_command()` returns `--import=file:///...` and preserves the native `run-turn.ts` argv.
2. Add a subprocess env regression: `PI_SOURCE_DIR` and `TSX_TSCONFIG_PATH` are both absolute paths inside the pinned Pi checkout, and unrelated caller environment is not overwritten.
3. Run the new tests and confirm the current implementation fails due to the Windows path specifier and the missing `TSX_TSCONFIG_PATH`, respectively.
4. The minimal implementation should be equivalent to:

   ```python
   loader_url = COACH_RUNTIME_TSX_LOADER.resolve().as_uri()
   env = {
       **os.environ,
       "PI_SOURCE_DIR": str(PI_SOURCE_DIR.resolve()),
       "TSX_TSCONFIG_PATH": str((PI_SOURCE_DIR / "tsconfig.json").resolve()),
   }
   ```

5. The default Python path in `knowledge-parity.test.ts` is selected per platform: Windows uses `.venv/Scripts/python.exe`, other platforms continue to use `.venv/bin/python`; an explicit `PYTHON_BIN` still has the highest priority.
6. `scripts/run-coach-sidecar.sh` exports the pinned `TSX_TSCONFIG_PATH` and converts the loader into a file URL acceptable to Node; it must not change the sidecar host, port, schema or provider contract.
7. Fix the Node loader specifier and pinned tsconfig env in the real Analysis → TypeScript knowledge E2E.

#### Focused verification

```powershell
.\.venv\Scripts\python.exe -m pytest webapp\tests\test_coach_runtime.py webapp\tests\test_coach_tool_runtime.py -q
```

The full Coach runtime test suite must explicitly use:

```text
PI_SOURCE_DIR=<repo>/third_party/pi
TSX_TSCONFIG_PATH=<repo>/third_party/pi/tsconfig.json
PYTHON_BIN=<repo>/.venv/Scripts/python.exe
node --import=<tsx loader file URL> --test webapp/coach-runtime/test/*.test.ts
```

Expected: no dependency on Pi `dist`, the full Coach runtime suite passes; Python focused tests no longer show `ERR_UNSUPPORTED_ESM_URL_SCHEME`, missing `dist/compat.js` or Windows Python path failures.

#### Stop rule

- Requires modifying `third_party/pi` source, package exports or committing generated `dist`;
- Requires introducing coding-agent, filesystem, shell or additional product capabilities;
- Requires changing Provider, auth, turn schema, fallback or secret-redaction semantics;
- Node 22+, file URL and pinned tsconfig still cannot reliably load the source;
- Requires expanding Allowed files.

### Workstream B — Tauri Windows resource compile

> **2026-07-15 Sol scope ruling:** After `icon.ico` is added, `cargo clippy --locked --all-targets -- -D warnings` reaches the existing Windows Raw Input code and reports only `clippy::unnecessary_cast` at `raw_input.rs:1019`. The current `winapi::shared::minwindef::MAX_PATH` is already `usize`; this Workstream is additionally authorized only to remove the `as usize` on that line. This type-level no-op does not change the fallback value, process gate, capture behavior or Windows API contract. Any other Rust source change or new lint/error still triggers the Stop rule.

#### Allowed files

- Create: `webapp/frontend/src-tauri/icons/icon.ico`
- Modify: `webapp/frontend/src-tauri/src/raw_input.rs:1019`, only changing `.unwrap_or(MAX_PATH as usize)` to `.unwrap_or(MAX_PATH)`

#### Tests first

1. Run `cargo check --locked --all-targets` on the Windows MSVC toolchain and confirm the current sole primary failure is the missing `icons/icon.ico`.
2. Using the repo's existing `webapp/frontend/src-tauri/icons/icon.png` as input, run the Tauri icon generator in the system temp directory; copy only the generated `icon.ico` to the Allowed file, and do not commit icons for other platforms.
3. Verify that `icon.png` is byte-identical and unchanged, and that the new ICO can be read by the Tauri build script.
4. Run `cargo clippy --locked --all-targets -- -D warnings` and confirm that before the fix the only project-source lint is `clippy::unnecessary_cast` at `raw_input.rs:1019`; after removing that cast, rerun the full Rust focused verification, expecting no warnings/errors.

#### Focused verification

```powershell
cargo +stable-x86_64-pc-windows-msvc fmt --check
cargo +stable-x86_64-pc-windows-msvc check --locked --all-targets
cargo +stable-x86_64-pc-windows-msvc test --locked --all-targets
cargo +stable-x86_64-pc-windows-msvc clippy --locked --all-targets -- -D warnings
```

#### Stop rule

- After adding the ICO, a new failure appears that requires modifying Rust/Tauri source, `tauri.conf.json` or other resources;
- Tauri requires expanding into bundle, installer, signing, updater or official brand design;
- Requires overwriting or redesigning the existing `icon.png`;
- The generator cannot keep just a single valid `icon.ico`;
- `raw_input.rs:1019` requires any behavior, type or control-flow change beyond removing `as usize`;
- Any other Rust source lint/error appears after removing that cast;
- Requires expanding Allowed files.

## Task 2 — Windows product Gates and documentation closure

> Depends on both Task 1 workstreams being complete; must not run in parallel with Task 1.

### Allowed files

- `docs/DEVELOPMENT.md`
- `docs/PROGRESS.md`

### Verification

- Python full suite and `compileall`;
- Full Coach runtime test suite, using Windows `PYTHON_BIN`, pinned `PI_SOURCE_DIR` and `TSX_TSCONFIG_PATH`;
- Pi `packages/ai` suite;
- frontend `type-check` and adapter tests; while the formal routes have not been rebuilt, `npm run build` is explicitly recorded as not closed rather than falsely passing;
- Tauri MSVC `fmt/check/test/clippy`;
- `git diff --check`, active plan/spec index consistency, `AGENTS.md` / `CLAUDE.md` byte parity and the final `git status --short`;
- Report each of the GUI, real KovaaK, Raw Input and high polling-rate Gates individually when not run.

### Pi verification boundary

| Suite | Current classification | Rationale |
|---|---|---|
| `packages/ai` | Product Gate | Provider/model/auth are used directly by the Coach runtime |
| Actual Agent turn + Coach runtime tests | Product Gate | The product actually constructs the pinned Pi `Agent` |
| `packages/agent` NodeExecutionEnv/skills/prompt harness failures | upstream / non-gate | The current product does not register these harness capabilities |
| `packages/coding-agent` failures | upstream / non-gate | Architecture and the import boundary explicitly forbid product imports |
| Full Pi repo all green | Not a current Gate | Would wrongly escalate unadopted CLI/TUI/filesystem/shell capabilities into product dependencies |

If the product adopts `AgentHarness`, skills, prompt templates or the Node filesystem env in the future, the corresponding Windows path failures must be re-escalated to blockers through a new active Task.

### Stop rule

- Either Task 1 workstream has not yet met its own Gate;
- Requires modifying business code, third-party Pi or the formal frontend;
- A new product-level Windows blocker is found that is not within the existing Allowed files;
- Requires writing mocks, cross-target compiles or upstream non-product tests up as real Windows product E2E.

## Subagent orchestration

- Task 1 Workstreams A/B have completely non-overlapping files and may be implemented in parallel by two Luna-role subagents; the main agent reviews each diff and its focused tests separately before merging.
- Task 2 may only run serially after both Task 1 workstreams are accepted.
- When a subagent runs for a long time, first check its status and processes to confirm whether it is still working; do not interrupt it if it is not stuck.

## Global non-goals

- RefleK Task 4 worker mode dispatch;
- frontend reconstruction Tasks 2–7;
- Full-repo Windows fixes for the Pi coding-agent / CLI / TUI / extension ecosystem;
- Official brand icon, installer, signing, notarization, updater;
- Windows CI vendor and release pipeline;
- Real KovaaK, Raw Input, high polling-rate and threshold calibration.
