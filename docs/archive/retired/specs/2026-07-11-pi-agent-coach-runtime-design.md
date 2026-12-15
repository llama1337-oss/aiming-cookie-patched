# Pi Source Takeover Assessment — Coach Runtime Productization Boundaries

> **Status: internal preview P0 prerequisite research; not an implementation contract.**
>
> **Upstream**: `docs/PRD.md`, `docs/ARCHITECTURE.md`. This document does not override the already-determined Coach product semantics, nor does it reopen whether to take over the Pi source; it only determines the baseline, inclusion scope, productization changes/removals, and system boundaries after full source takeover.
>
> **Execution restrictions**: Until this assessment reaches a conclusion and passes the isolated Spike, no executor may vendor/import Pi source on this basis, nor modify the schema, Coach API, frontend routes, or business code. Formal implementation still requires a new implementation plan written by a strong model, with each Task approved individually by Diandian.

## 1. Fixed Product and Source Strategy

The following are no longer options for the assessment:

1. Coach is a user-level, always-on Agent operation layer, not a chat box attached to a particular analysis session;
2. A single main Coach relationship can reference 0~N completed analyses, and conversations without any analysis are also allowed;
3. Analysis is context readable by domain tools; deleting an analysis does not delete the Coach conversation or long-term relationship — the reference merely becomes deleted/unavailable;
4. `/coach` is the final entry point; the old session-bound route is only allowed as a compatibility migration entry;
5. Deterministic diagnosis is the source of truth; domain operations must preserve business semantics such as owner/state/delete/billing;
6. **The complete Pi source is the default starting point of the Coach runtime**, taken over, directly modified, and maintained long-term by Aiming Cookie;
7. Aiming Cookie does not commit to ongoing compatibility with, merging from, or following Pi upstream upgrades; the selected source and commit/tag/version serve only as an auditable source baseline;
8. "Full source takeover" means using full runtime capabilities as the starting point of evaluation; it does not mean exposing coding agent, TUI, shell/file tools, or project trust product semantics as-is; these capabilities must be kept, adapted, disabled, or removed according to Coach's needs;
9. Pi/runtime workspace, permission, and sandbox/container capabilities are preferentially reused and productized from the real source; similar low-level systems must not be rewritten in the business layer without evidence;
10. Persistent Coach data, analysis ownership, deletion semantics, billing, and product permissions always belong to the Aiming Cookie domain layer and must not be delegated to the Pi runtime session.

## 2. What the Assessment Must Decide

This assessment **does not compare three parallel adoption paths (core / RPC / fork), nor does it decide whether to fork**. Source takeover is already decided; the following questions must now be answered based on the real source:

1. Which upstream repository and commit/tag/version to take over, and which packages to include;
2. Which Aiming Cookie directory the source goes into, and how to record provenance, patches, and local maintenance responsibility;
3. What LICENSE, NOTICE, copyright notices, and third-party dependencies each require;
4. Which runtime modules are kept as-is, which need productization adaptation, and which must be disabled or removed;
5. What minimal process boundary to use between the Node/TypeScript Coach runtime, the Python analysis runtime, and the Web/Desktop shell;
6. Where the Aiming Cookie LLM cloud proxy, domain tools, UI event bridge, and persistent Coach store each connect;
7. How workspace, permissions, and sandbox/container are deployed in Desktop and internal preview environments;
8. Which coding-agent assumptions would pollute Coach product semantics, and the minimal modification surface needed to remove them.

When completing the assessment, source entry files, dependency relationships, and evidence must be recorded; conclusions must not be drawn solely from READMEs, package names, or prior impressions.

## 3. Module Disposition Evidence Table

The source evaluation must fill in the table below. A disposition conclusion can only be one of "Keep", "Adapt", "Disable", "Remove"; when undeterminable, mark it as blocked — executors must not guess.

| Pi module or capability | Real entry/API | Initial disposition leaning | Must verify | Aiming Cookie boundary or adaptation point |
|---|---|---|---|---|
| Agent loop and model stream |  | Keep and adapt | Stream interface, cancellation, errors, retries, and model configuration | Connect to Aiming Cookie LLM cloud proxy; the runtime must not hold product billing decisions |
| Tool registry, schema, and execution |  | Keep and adapt | Registration method, progress, confirmation, error mapping | Expose only approved stable domain tools |
| Hook / event stream |  | Keep and productize | token, tool start/progress/end, confirmation, result/error | Map to versioned UI/runtime events |
| Runtime session, compaction, and recovery |  | Keep or adapt | Process restart, long context, state persistence method | Clear division of labor with the persistent Coach store; must not become the source of truth for product data |
| Extension / custom tool capability |  | Keep or adapt | Extension loading, isolation, permissions, and lifecycle | Only as a domain tool integration mechanism; no arbitrary plugin semantics |
| RPC / process boundary |  | Decided by assessment | Embedding, sidecar, IPC, crash isolation, and packaging cost | Fix the minimal connection boundary among Node/Python/Web/Desktop |
| Workspace / sandbox / container |  | Keep, simplify, or adapt | Platform support, permission model, file lifecycle, and deployment dependencies | Used for Coach runtime isolation; not replicated into the product business layer |
| Shell / file / coding tools |  | Disabled or removed by default | Whether any restricted capability is required by Coach | Must not be enabled without a separate product and security decision |
| TUI / project trust / coding prompts |  | Removed or replaced by default | Degree of coupling with the runtime core | Remove coding-agent UI, trust, and prompt semantics |
| Provider / credential handling |  | Adapt | Key, provider config, telemetry, log leakage risk | Unified through the Aiming Cookie proxy and secret management |
| Aiming Cookie LLM cloud proxy adapter |  | New thin integration layer | Stream protocol, usage, errors, cancellation, and timeouts | Do not replicate the model client or billing state machine |
| Python CV/runtime adapter |  | New minimal boundary | Call protocol, progress, result contract, and failure recovery | Connect only stable analysis/domain contracts |
| Source provenance and dependency obligations |  | Must record | upstream URL, commit/tag/version, LICENSE, NOTICE, third-party dependencies | Form an auditable baseline in the repository; no commitment to ongoing upstream sync |

## 4. Isolated Spike (the only implementation-level validation allowed before formal source inclusion)

The Spike does not connect to formal product data migration, does not upgrade the SQLite schema, does not replace the existing chat API, and does not drop Pi source at scale into formal business directories. It should, in an isolated directory or a separate branch-style workspace, validate the following chain using the real source baseline proposed for takeover:

```text
Coach user message
→ Aiming Cookie LLM cloud proxy adapter
→ Pi agent loop
→ a read-only analysis summary tool (isolated fixture)
→ assistant token + tool start/progress/end + stable error event
→ restore the state needed for that run after a runtime process restart
```

The Spike must answer:

1. What the selected upstream source, commit/tag/version, and package inclusion list are;
2. Whether the LLM proxy stream, usage, cancellation, error, and retry wiring holds up;
3. How domain tools register, report progress, request confirmation, and produce stable product errors;
4. How Pi runtime session/recovery and the Aiming Cookie persistent Coach relationship divide responsibilities;
5. What the minimal connection boundary between the Node/TypeScript Coach runtime and the Python analysis runtime is;
6. Whether the UI event mapping is sufficient to support text, tool activity, confirmation, result intents, and recovery state;
7. Which coding/TUI/project-trust/shell/file modules can be directly removed or disabled, and which are coupled with the core and must be adapted;
8. Whether workspace/sandbox capabilities can be reused in the target Desktop/runtime deployment;
9. The list of Pi files/modules that must be modified for formal takeover, and the list of core parts expected to remain untouched;
10. Whether license, NOTICE, source provenance, and third-party dependency obligations can be fully fulfilled within the repository.

A Spike failure does not automatically revert to the "external dependency + adapter" approach. If the real source proves that takeover cost or license conditions are unacceptable, work must stop and return to Diandian and the architecture owner for a new decision; executors must not change direction on their own.

## 5. Assessment Deliverables and Architecture Decision

After passing the assessment/Spike, a reviewable architecture decision must first be produced, containing at least:

- Upstream source, commit/tag/version, included packages, and verification method;
- In-repository source directory, provenance records, LICENSE/NOTICE, and third-party dependency records;
- Keep/adapt/disable/remove conclusion and evidence for each major module;
- Coding-agent capability removal/modification list and default-off items;
- Node/Python/Web/Desktop process boundaries and IPC/contract responsibilities;
- Ownership table for Pi runtime state, persistent Coach store, analysis data, and file lifecycle;
- Integration points for the LLM proxy, domain tools, and UI event bridge;
- How Spike code and formal product code are handled;
- Known risks, open items, and explicit Stop conditions.

Before this decision is approved, schema, migration, API, or `/coach` UI implementation must not begin.

## 6. Mandatory Structure of the New Implementation Plan

Only after the architecture decision is approved may a strong model create the new Coach migration implementation plan. It is recommended to split it into independent Tasks by the following responsibilities, with the final code facts taking precedence:

1. **Import/vendor source baseline**: include the approved Pi source baseline, provenance records, LICENSE/NOTICE, and minimal build verification;
2. **Remove/disable coding surface**: remove, disable, or replace coding tools, TUI, project trust, and coding prompts per the approved list;
3. **LLM proxy adapter**: integrate stream, usage, cancellation, and stable errors, without bundling product data migration;
4. **Domain tools and event bridge**: integrate read-only/controlled domain tools and versioned UI events;
5. **Persistent Coach schema and compatibility migration**: migrate the old session-bound chat, and freeze data ownership and deletion semantics;
6. **Coach API and `/coach` UI**: implement the product entry point and compatibility routes on the approved contracts;
7. **Delete-analysis regression and preview gate**: verify that deleting analyses, inputs, and artifacts does not delete the Coach conversation or long-term relationship, and complete the internal preview Gate.

Each Task must be frozen individually:

- Allowed files;
- Tests first and exact verification commands;
- Decisions that must not be changed unilaterally, such as schema/default/migration/security/delete/retry;
- acceptance checklist;
- Stop conditions.

The weak model may only execute one Task at a time that Diandian has explicitly approved. If source code facts are inconsistent with the plan, the file scope needs to be expanded, tests cannot run, or a new architecture/product/schema/migration decision arises, it must stop immediately and report; it must not revise the plan on its own or proceed to the next Task.

The old `docs/archive/retired/plans/2026-07-10-persistent-coach-migration.md` remains frozen and must not be executed; once the new plan is approved, it should be explicitly marked as superseded.
