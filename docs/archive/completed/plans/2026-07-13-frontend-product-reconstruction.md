# Frontend Product Reconstruction — Implementation Plan

> **Status: completed, archived 2026-07-26.** Tasks 1–7 have been individually authorized by Diandian and completed, including the current implementation, Browser/Desktop E2E, screenshot and accessibility acceptance; real KovaaK, cross-GPU, Provider/OAuth, worker restart and release engineering continue to be managed by the Roadmap Gate.
>
> Task 1 received Diandian's explicit authorization and confirmation of the exact deletion scope on 2026-07-13; Tasks 2–7 were subsequently each individually authorized by Diandian and completed according to their respective Allowed files, Tests first, frozen decisions and Stop rule. The body below preserves the execution contract and historical activation boundaries as approved, and no longer serves as an entry point for new work.
>
> **This plan covers only the reconstruction of the official product frontend.** The original `/history`, `/analyze`, temporary App shell and prototype components were deleted in Task 1; only the capability adapters and Tauri/runtime are currently retained. The official reconstruction must start from the upstream product and design contracts and must not restore the prototype.
>
> **Dependencies:**
>
> - [`../../../PRD.md`](../../../PRD.md)
> - [`../../../ARCHITECTURE.md`](../../../ARCHITECTURE.md)
> - [`../../../frontend-uiux-design.md`](../../../frontend-uiux-design.md)
> - [`../../../../DESIGN-cursor.md`](../../../../DESIGN-cursor.md)
> - [`../../../design-system.md`](../../../design-system.md)
> - [`../../retired/opendesign-desktop-handoff.md`](../../retired/opendesign-desktop-handoff.md): retired derived design handoff entry point; retained only for historical process and acceptance background, does not override upstream contracts, and does not automatically authorize any Task
> - The [`../../../superpowers/specs/2026-07-13-frontend-product-reconstruction-design.md`](../../../superpowers/specs/2026-07-13-frontend-product-reconstruction-design.md), already listed as active
> - Existing capability contracts: [`../../../superpowers/specs/2026-07-13-kovaak-run-trace-lifecycle-design.md`](../../../superpowers/specs/2026-07-13-kovaak-run-trace-lifecycle-design.md), [`../../../superpowers/specs/2026-07-13-analysis-evidence-coach-context-design.md`](../../../superpowers/specs/2026-07-13-analysis-evidence-coach-context-design.md), [`../../../superpowers/specs/2026-07-17-automatic-run-capture-design.md`](../../../superpowers/specs/2026-07-17-automatic-run-capture-design.md)
>
> The Frontend reconstruction spec continues to serve as the stable local design contract; Tasks 1–7 of this plan have been completed and archived.

## 1. Goals and Non-Goals

### Goals

Re-establish a high-quality, verifiable desktop frontend from the product documentation and visual contract:

```text
              Aiming Coach
Run → Evidence → Analysis → Training → Retest
```

The official frontend must provide:

- A Desktop-first App shell, rather than website-style navigation;
- Account-free conditional startup, Provider-first onboarding, New Analysis, Task Center, History, Analysis workspace, Settings;
- Honest, visible expression of the three modes: input-native, multimodal and video-fallback;
- Automatic capture status, single-run confirmation, pick-one-from-multiple-runs, pending-analysis Runs, a standalone manual fallback, and categorized storage usage;
- User-understandable presentation of Evidence availability, coverage, alignment, limitations and stable reference;
- A left-side main workspace + a right-side collapsible, resizable Coach relationship layer;
- Expression of capability differences between Browser and Desktop, rather than two separate visual products;
- States such as loading, empty, partial, offline, permission denied, source unavailable, alignment failed, queued, running, done, failed, retrying, deleted reference;
- light / dark / system themes, keyboard usability, reduced motion, and screenshot and real-data fixture acceptance.

### Non-Goals

This plan does not:

- Modify the PRD's product scope, payment relationship or product positioning;
- Redefine the Architecture's data ownership, security boundaries, API contracts or backend lifecycle;
- Implement or fix input-native scientific algorithms, the Raw Input codec, Run ingestion, the worker queue or the AnalysisResult schema;
- Implement the Capture Coordinator, window recording, Run Finalizer, storage deletion transactions or any other backend capability that does not yet have an active implementation Task;
- Define a new online Benchmark provider, leaderboard, remote trace sync, or Provider credential/auth backend semantics;
- Restore the old Report, old fixed Coach page, old StorageSettings, old ThemeController or old Plotly page structure;
- Copy, port or redraw RefleK's UI, components, CSS, assets or large portions of its implementation;
- Expose all backend capabilities in the first frontend version by default merely because they already exist;
- Delete the current frontend code before Diandian has explicitly authorized it.

## 2. Global Frozen Decisions

The following decisions must be treated as frozen before executing any Task; if upstream documents or the active frontend reconstruction spec conflict with them, stop and request a ruling from Diandian rather than silently modifying them within a Task.

1. **The prototype has no product authority.** The current frontend prototype only provides evidence of capability wiring; its layout, visuals, routes and component breakdown must not be used as the migration target for the official frontend.
2. **Do not restore the old UI.** The old Report, fixed Coach, StorageSettings, ThemeController, Plotly pages and old route structure are not restored; required user capabilities are redesigned according to the new contract.
3. **Do not copy RefleK's UI.** RefleK only provides approved capability references; the frontend must be independently designed and implemented, without copying its pages, components, styles, assets or interactions.
4. **Preserve the underlying capability boundaries.** Do not delete or rewrite the following non-UI layers:
   - `webapp/frontend/lib/api.ts`
   - `webapp/frontend/lib/types.ts`
   - `webapp/frontend/lib/contracts.ts`
   - `webapp/frontend/lib/csv.ts`
   - `webapp/frontend/lib/desktop.ts`
   - `webapp/frontend/src-tauri/**`
   - The backend, runtime, contracts and tests directly corresponding to these adapters/capabilities
5. **Preserving does not mean blindly freezing.** Adapters, types and contracts may be re-audited within the scope permitted by their own contracts; backend semantics must not be covertly altered to accommodate the UI, and the UI must not guess the input mode, evidence or owner.
6. **Input-native is labeled Preview / Experimental in the official UI.** Until flick segmentation, core fair metrics, high polling-rate and the Windows real-machine Gate have passed, it must not be presented as a complete official capability that has replaced video diagnosis.
7. **Multimodal visual failure preserves the native result.** The native deterministic result stands on its own; visual validation failure is shown as visual validation unavailable / alignment failed, with an option to retry or reselect the MP4, and the entire Analysis is not disguised as failed.
8. **Benchmark does not enter the v1 core UI.** Backend records, storage and APIs may be retained; the first official frontend version does not place it in the default History main flow, does not include it in the default Coach context, and does not build a leaderboard or online provider.
9. **Deletion semantics for Run, Analysis, Run-owned evidence and user source files are separate.** Deleting an Analysis does not delete the Run, Raw Input trace, automatic MP4 or Stats/Performance user source files; Storage may only separately manage Run-owned evidence and incomplete capture data according to the automatic capture spec; Analysis-owned managed artifacts are handled according to their contract; Coach messages are retained but their references become unavailable/deleted. The exact deletion transaction must not be implemented until it has been frozen by an implementation Task.
10. **Browser and Desktop share the product IA and visual language.** Capability availability, file selection and the managed video form may differ, but two separate product interfaces must not be maintained.
11. **All page failures must be explainable.** Request failures must not be converted into empty lists; unknown states must not default to available; color must not be the sole means of expressing state.
12. **No product accounts.** The official frontend must not create `/login`, `/register`, an Account menu, session/JWT, entitlement or dependencies on an auth server; Providers may require no authentication; if authentication is needed, it belongs solely to the corresponding Provider.
13. **Execution must not rewrite the contracts in reverse.** The Frontend reconstruction spec, UI/UX, visual contract, design-system and this plan have completed this round of conflict checks; the executor must not modify these documents within a Task to accommodate the implementation.
14. **The full Coach can currently only consume bounded L1-L3.** L1 allow-listed canonical Stats/Performance facts, L2 derived evidence and L3 diagnosis/plan may enter context/tool results within budget; the current contract does not place L0 Raw/MP4/raw CSV/protobuf/paths/private parser/unknown fields into context/tool results. Users may locally play the video corresponding to an EvidenceSegment; the Coach currently does not read video content; a future vision model reading restricted segments requires a separate versioned contract and implementation authorization. static/dynamic/tracking/switching are shown as official capabilities only after the corresponding family Gate passes; unknown and movement aiming are expressed as outcome-only.

## 3. Official Frontend Boundaries and Route Targets

The active frontend reconstruction spec has frozen the following target routes; this plan only references its decisions, and the executor is not permitted to add or remove routes on its own within implementation Tasks:

```text
/                            Conditional startup route
/onboarding                  First-time Coach / Provider activation
/analyze                     New Analysis
/tasks                       Global Task Center
/history                     Run and Analysis history
/analysis/:analysisId        Analysis workspace
/settings                    Provider, Theme, Raw Input, Profile, Storage
```

Conditional behavior of `/`:

- onboarding not completed → `/onboarding`;
- onboarding completed, no Run and no Analysis → `/analyze`;
- Runs or Analyses already exist → `/history`;
- Unable to read local onboarding or product state → show a recoverable service unavailable, rather than silently redirecting or faking an empty state.

Official App shell target:

```text
┌──────────────────────────────────────────────────────────────┐
│ Static Logo │ History │ +New Analysis │           Tasks │ Coach │ Settings │
├───────────────────────────────────┬──────────────────────────┤
│                                   │                          │
│ Current main workspace            │ Collapsible, resizable Coach │
│                                   │                          │
└───────────────────────────────────┴──────────────────────────┘
```

The Logo serves only as a brand mark and does not handle navigation back to a home page or marketing page. The Coach is a cross-page relationship layer, not an old page that must be restored separately.

## 4. Execution Protocol

### 4.1 Tests first

Each Task must first:

1. Read the Task's upstream contracts, existing code and current uncommitted state;
2. Define failing tests, fixtures, screenshots or checkable acceptance criteria;
3. Run baseline verification first, distinguishing pre-existing failures from failures caused by this Task;
4. Then make the minimal implementation;
5. Rerun the Task's focused checks, then run the global Gate.

"Tests" may include unit, contract, route smoke, Playwright, Tauri/browser fixture, accessibility audit, screenshot comparison and static checks, but the expectations must be written down clearly before the Task begins.

Tasks 3-6 use Browser as the environment for fast implementation and acceptance of most UI states; each vertical flow that is already testable and involves Desktop capabilities must also run a focused `tauri dev` smoke test before the corresponding Task is closed out. The full Browser/Desktop matrix is still accepted in Task 7; passing Browser mocks or proxies cannot substitute for evidence of the Tauri file picker, per-launch runtime, managed media, windows, CSP, startup/exit and background recovery. If a real Desktop smoke test cannot be run, this must be explicitly reported; it must not be silently deferred or recorded as passed.

### 4.2 Allowed files

Each Task's Allowed files are a hard boundary. When it is necessary to expand the file scope, modify upstream documents, modify APIs/contracts, change deletion semantics or change visual decisions, stop and have Diandian or the architecture owner make a ruling; the executor must not revise this plan on its own to unlock itself.

### 4.3 Activation and Task Authorization Boundaries

- This plan being active only means that the Task order, Allowed files, Tests first, frozen decisions and Stop rule can be referenced as the implementation contract;
- Activating the plan does not automatically authorize any Task, nor does it authorize deleting or moving current frontend files;
- Diandian must subsequently explicitly designate a Task, and the executor executes only that Task each time;
- If Task 1 includes deleting the prototype, Diandian must also explicitly confirm the specific deletion scope;
- No backend, adapter, src-tauri, spec, plan or index not listed in the current Task's Allowed files may be modified;
- Without Diandian's instruction, do not commit, do not push, and do not proceed to the next Task.

## Task 1 — Prototype inventory / isolate or delete product UI, keep adapters

### Purpose

Establish the boundary between the current frontend prototype and the capability/adapter layer; after obtaining separate deletion authorization, isolate or delete the product UI so that the formal rebuild does not inherit the temporary page structure.

### Allowed files

- `webapp/frontend/app/page.tsx`
- `webapp/frontend/app/analyze/page.tsx`
- `webapp/frontend/app/history/page.tsx`
- `webapp/frontend/app/layout.tsx`
- `webapp/frontend/app/not-found.tsx`
- `webapp/frontend/app/globals.css`
- `webapp/frontend/components/AppChrome.tsx`
- `webapp/frontend/components/NewAnalysisClient.tsx`
- `webapp/frontend/components/history/BenchmarkPanel.tsx`
- `webapp/frontend/components/history/HistoryClient.tsx`
- Page files in `webapp/frontend/app/**` that conform to active frontend reconstruction spec §15.2 and are explicitly registered by the inventory as product UI prototype
- Component files in `webapp/frontend/components/**` explicitly identified by the inventory as product UI prototype
- `webapp/frontend/lib/api.test.ts` and the focused frontend tests needed to verify the adapter boundary
- The frontend inventory fixture / manifest generated by Task 1; limited to within `webapp/frontend/`

**Explicitly not in Allowed files:**

- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/lib/csv.ts`
- `webapp/frontend/lib/desktop.ts`
- `webapp/frontend/src-tauri/**`
- Any backend, Coach runtime, Python/Rust capability, spec/index/plan/index files

### Tests first

- Record the current workspace's frontend routes, prototype files, adapter files and existing uncommitted state;
- Establish an import/type smoke test for the retained `lib/api.ts`, `types.ts`, `contracts.ts`, `csv.ts`, `desktop.ts`, proving that deleting the product UI does not delete capability;
- Run the pre-deletion baseline: frontend type-check, frontend tests, frontend build;
- Use fixtures to verify that after deletion/isolation there is no path where an adapter reverse-depends on a prototype component;
- Verify that the old Report, fixed Coach, StorageSettings, ThemeController and Plotly UI are not restored;
- If deletion is performed, use traceable, revertible file operations; never reset, checkout, or overwrite Diandian's existing changes.

### Frozen decisions

- The current UI may only be inventoried, isolated or deleted; it may not continue to serve as the formal visual foundation;
- Only delete explicitly registered product UI; do not delete adapters, types, contracts, the Tauri bridge, backend or related tests;
- Do not split and migrate the current `globals.css` or current components into the new design system;
- Task 1's deletion actions must only be executed after Diandian's explicit authorization;
- Task 1 may intentionally leave the formal product routes temporarily unavailable; never restore the prototype or create placeholder UI not defined by contract just to maintain a misleading runnable shell.

### Stop rule

- The active frontend reconstruction spec is revoked, or has an unadjudicated conflict with the current UIUX/Design system;
- Prototype cannot be distinguished from capability/adapter;
- Isolation can only be completed by modifying backend/lib adapters/src-tauri;
- The old UI must be restored to pass the build;
- User changes in the current workspace are found that cannot be safely distinguished;
- The deletion scope or deletion semantics are unclear;
- Anyone asks to fix unrelated frontend, backend or visual debt along the way within this Task.

## Task 2 — Executable tokens / theme / primitives

**Historical activation status: initially not authorized, later explicitly authorized by Diandian and completed.**

### Purpose

Without inheriting the old `globals.css`, establish executable semantic tokens, a theme controller and base primitives that follow `DESIGN-cursor.md` and `docs/design-system.md`.

### Allowed files

- `webapp/frontend/ui/**`: the sole entry point for the new executable tokens, theme controller, primitives and their colocated tests
- `webapp/frontend/app/layout.tsx`, only for wiring in the root-level theme controller
- `webapp/frontend/app/not-found.tsx`, only for using the new primitives
- Theme/accessibility tests and fixtures in `webapp/frontend/tests/**` belonging only to Task 2
- Task 2 token audit / fixture files; limited to `webapp/frontend/ui/**` or `webapp/frontend/tests/**`

**Explicitly not in Allowed files:** `package.json`, lockfiles and new dependencies. If existing dependencies cannot complete Task 2, stop and request a scope expansion; never add packages on your own.

### Tests first

- Light/dark token key sets are exactly identical; no raw hex/RGB/HSL in components;
- `system` follows the system on first launch and updates live when the system changes; explicit `light` / `dark` do not change with the system;
- Theme preference lives only in local UI storage and never enters Analysis, Provider auth or Coach payloads;
- No theme flash before hydration; accessible focus, disabled, outline and status contrast are readable in both themes;
- Primitives cover the base capabilities actually needed by pages, such as Button, IconButton, Badge/Status, Field, Panel/Surface, Tabs, Drawer/Sheet, Toast/Notice, Loading/Empty/Error, Dialog;
- Under reduced motion, state is not conveyed by relying on animation;
- Primitives do not change product structure via theme branches inside components.

### Frozen decisions

- Components only consume semantic tokens, never palette literals directly;
- light/dark/system are the only theme preferences;
- `webapp/frontend/ui/**` is the sole executable token/theme/primitives module boundary; the primitive API only implements the minimal set explicitly needed by Tasks 3–6 and does not build a general-purpose component library;
- Do not restore `ThemeController.tsx`; the new theme controller is redesigned and governed by design-system rules;
- Do not introduce component-private colors, heavy shadows or large-scale pill styling for visual convenience.

### Stop rule

- `DESIGN-cursor.md`, `docs/design-system.md` and the active frontend reconstruction spec conflict on semantic roles or theme behavior;
- Raw colors are needed to complete a page;
- Product IA or page states need to be modified;
- The old `globals.css`, ThemeController or old component APIs need to be restored;
- The token key set, theme persistence boundary or accessibility acceptance cannot be tested.

## Task 3 — Provider onboarding / App shell / New Analysis / Tasks

### Purpose

Implement account-free first launch, minimal Provider onboarding, the formal app shell, New Analysis and the global task center, first establishing user-reachable flows for Coach activation, Run selection after automatic capture, and the three input modes.

### Allowed files

- `webapp/frontend/app/page.tsx`
- `webapp/frontend/app/onboarding/**`
- `webapp/frontend/app/analyze/**`
- `webapp/frontend/app/tasks/**`
- `webapp/frontend/app/layout.tsx`
- New components in `webapp/frontend/components/**` belonging only to Provider onboarding, App shell, New Analysis, Tasks
- Primitives in `webapp/frontend/ui/**` already frozen by Task 2 and allowed for reuse
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/lib/csv.ts`
- `webapp/frontend/lib/desktop.ts`
- Corresponding frontend unit/component/route tests and fixtures

### Tests first

- `/` conditional launch: if onboarding is incomplete, go to `/onboarding`; once complete with no Run/Analysis, go to `/analyze`; with existing Run/Analysis, go to `/history`; if state reading fails, show service unavailable;
- `/onboarding` explains that Aiming Cookie is open source and free, third-party Providers may charge, the Coach capabilities after connecting, the local capabilities available without a Provider, and the default data boundary; skip is only secondary text at the bottom, and hover/focus makes clear that after skipping there are no Coach features at all;
- Onboarding covers the approved no-auth direct/API key/OAuth-device-code/local/custom Providers, model selection, connection test, ready, cancel, failure recovery, continue later and explicit skip; secrets never enter chat or frontend persistence;
- After skipping the Provider, local metrics, deterministic diagnostics, rule-based hints and History remain reachable; Coach only shows a recoverable activation entry and provides no conversation, explanation, long-term profile, training plan or product commands;
- The App shell has no Account menu and provides an explicit Settings entry; semantic landmarks, static Logo, keyboard order, skip link, focus and three responsive tiers;
- Browser/Desktop capability differences: Run discovery, file picker, managed video, Raw Input and launch-token states are not faked;
- Desktop New Analysis covers auto-capture not enabled/standby/capturing/finalizing/done/failed; when there is only one analyzable Run it is selected by default and awaits confirmation; with two or more, one must be selected;
- Unselected Runs stay pending_analysis, do not enter Tasks, are not merged and are not automatically deleted;
- input-native: selectable when Stats + Performance + attached Raw Input + alignment conditions are met; when missing, explain why, and show Preview/Experimental;
- multimodal: selectable when native evidence is complete and MP4 is available; visual analysis failure does not wipe out native results;
- video-fallback: select MP4 + the corresponding Stats CSV together in a separate manual fallback interface; does not require Raw Input, does not guess the CSV from the MP4, and does not fake native provenance;
- The Start button is enabled per contract/returned state only when exactly one Run is selected and `Stats AND (MP4 OR (Raw + Performance))` is satisfied; evidence is not guessed by the frontend;
- `/tasks` covers importing, queued, running, done, failed, retryable, restarting, offline; failure must not turn into an empty list;
- After leaving the page, tasks can be found again in the task center and the user can open results or retry; running tasks cannot be deleted;
- Browser/Desktop share IA and visual structure; differences are only in capability state and input method.

### Frozen decisions

- Do not create `/login`, `/register`, an Account menu or product authentication; Providers may require no authentication; their optional authentication is also not equivalent to product login;
- Onboarding uses structured Provider UI and does not collect credentials through Coach conversation;
- `/tasks` is an independent global entry; do not link to `/history` in place of the task center;
- New Analysis only consumes backend contracts and does not copy business logic into components;
- Native visual hints must be honestly labeled Preview/Experimental;
- Multimodal visual failure preserves the native analysis;
- Video fallback is a formally reachable baseline path;
- Multimodal uses only Raw to compute input kinematics; MP4 is used only for playback, visual localization and intuitive Coach explanation;
- Do not restore the old upload page or old Processing/Report pages; re-express the same product capabilities with new workspace contracts.

### Stop rule

- The route table, Provider onboarding, mode matrix and evidence state matrix are not frozen in the active spec;
- Coach productization Provider Task 3/4's capability API, app-owned credential persistence, redaction or auth flow is not complete, so onboarding could only fake success or have the frontend store secrets;
- Any mode requires the frontend to guess source, owner, alignment, availability or provenance;
- The backend/lib contract is inconsistent with the states the UI needs;
- The Capture Coordinator / Run Finalizer / pending Run readiness capability is not yet implemented or has no stable interface, so auto-capture state, single/multi-run selection or Run-owned MP4 could only be faked by the frontend;
- `/tasks` requires new unapproved queue/retry/delete semantics;
- Desktop and Browser can only be implemented with two inconsistent visual structures;
- The MP4 + Stats fallback cannot be preserved.

## Task 4 — History

### Purpose

Implement a light-list + lazy-details History ordered as "pending training → other Runs → Analysis", clearly distinguishing Run, Evidence, Analysis and long-term trends; do not pile all details and Coach back onto a single page.

### Allowed files

- `webapp/frontend/app/history/**`
- New components in `webapp/frontend/components/**` belonging only to History/Run inspector
- Frozen primitives in `webapp/frontend/ui/**`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/contracts.ts`
- History focused tests, fixtures, route tests and screenshot specs

**Not in Allowed files by default:** `BenchmarkPanel.tsx` or any external Benchmark UI; if a future product decision re-authorizes Benchmark, a separate spec/Task must be created.

### Tests first

- The Run and Analysis light lists do not load full events/trace on first screen; details are lazy loaded;
- The top of History shows pending Runs that meet readiness and have no Analysis created yet; single item is confirmed, multiple require choosing one, and unselected items do not enter Tasks;
- History shows scenario identity, time, input mode, evidence summary, quality and status;
- source unavailable, partial, unsupported, offline, permission denied and deleted reference are distinguishable;
- API refresh failure does not turn into "no records"; existing data may be kept and shown as refreshing/unavailable;
- Run actions cover start analysis, view source, enter Storage to manage Run-owned evidence, and view existing Analysis; manually adding an MP4 appears only in the frozen fallback/repair path, with button state driven by the evidence contract;
- Analysis records open `/analysis/:analysisId`, instead of mixing full video, charts and Coach within History;
- History trends only compare records that match on scenario, mode, metric, unit, calibration, quality; when insufficient or not comparable, no trend is fabricated;
- Do not display absolute paths, raw trace, secrets, tokens or unauthorized provider information.

### Frozen decisions

- History is an organizational layer, not a new data owner;
- Analysis detail must not keep bloating into an all-purpose inspector within the History page;
- Benchmark does not enter the core History UI in the first version;
- native-only explicitly has no visual playback and does not show fabricated video conclusions;
- History stays light list + lazy details.
- Pending Runs and queued Analyses must never share the same state or list semantics.

### Stop rule

- Requires changing the backend read model, ownership, retention, or comparability contract;
- Requires adding a Benchmark, leaderboard, or online provider;
- Requires downloading raw trace or injecting it into the History payload;
- Cannot distinguish empty, offline, source unavailable, and permission denied;
- Requires restoring the current mixed layout of `HistoryClient.tsx` as the formal structure.

## Task 5 — Analysis workspace

### Purpose

Implement a standalone `/analysis/:analysisId` workspace that organizes deterministic results, video evidence, metrics, and stable references into three views: Diagnosis, Video, and Data.

### Allowed files

- `webapp/frontend/app/analysis/**`
- New components in `webapp/frontend/components/**` that belong only to the Analysis workspace, Diagnosis, Video, Data, and timeline
- Frozen primitives in `webapp/frontend/ui/**`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/lib/desktop.ts`
- Analysis focused tests, fixtures, route tests, Playwright specs, and screenshot specs

### Tests first

- `/analysis/:analysisId` covers loading, queued, running, done, failed, retryable, deleted/unavailable based on the real session state;
- Diagnosis shows only the conclusions, warnings, limitations, evidence summary, and stable references allowed by the contract;
- The workspace shows the aim family and `supported / descriptive / unavailable / outcome-only`, and never upgrades based on scenario name or Coach inference;
- input-native: shows input kinematics/event alignment, does not show visual conclusions; Preview/Experimental is clearly visible;
- multimodal: native facts and visual validation are layered; visual failure retains native; alignment failed does not merge conclusions across sources;
- video-fallback: shows video/CV conclusions, explicitly stating there is no Raw Input provenance;
- Video supports Browser/Tauri managed URL, play/pause/seek, timeline positioning, event markers, EvidenceSegment local segment playback, and source unavailable; native-only explicitly has no video;
- Data shows metrics, unit, coverage, provenance, quality, comparability, and limitations; does not leak raw trace/path/URI;
- The Diagnosis ↔ Video ↔ Data ↔ Coach navigation relationships are keyboard-operable and recoverable;
- After an Analysis is deleted, the page and Coach references show unavailable/deleted, and message snapshots are no longer treated as usable evidence.

### Frozen decisions

- The Analysis workspace is the formal main workspace; the old ReportView is not restored;
- Diagnosis, Video, and Data are different views of the same Analysis, not three mutually independent sets of results;
- Every user-visible conclusion can be traced back to evidence availability, coverage, alignment, stable reference, or limitation;
- Video inferences must never be serialized as Raw Input measurements;
- Do not show fair metrics or root causes that cannot be supported by the current evidence.

### Stop rule

- The input-native algorithm or fair metrics do not yet satisfy the product visibility contract, requiring the UI to fake completeness;
- The v2 evidence/provenance/stable reference contract is insufficient for safe presentation;
- Managed video, timeline, or Desktop URL requires changing backend ownership/retention;
- Requires restoring the old ReportView, Plotly pages, or moving the current History inspector directly in;
- Cannot retain independently valid native results when visual analysis fails.

## Task 6 — Coach sidebar / Settings

### Purpose

Implement an app-level Coach sidebar and full Settings, so that Coach works as a long-term relationship and product operation layer, while continuing Task 3's minimal onboarding and providing honest state management for multiple Provider/model/auth, theme, auto-capture, Raw Input, Profile, and Storage.

### Allowed files

- `webapp/frontend/app/settings/**`
- New components in `webapp/frontend/components/**` that belong only to the Coach sidebar, Settings, Provider, Raw Input, Profile, and Storage
- Frozen primitives in `webapp/frontend/ui/**`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/lib/desktop.ts`
- Coach/Settings focused tests, fixtures, route tests, Playwright specs, and screenshot specs

### Tests first

- Coach is collapsible and resizable on supported pages; side-by-side on wide windows, overlay drawer on medium windows, full-content view on very narrow windows; it auto-expands once when the first Analysis completes and the Provider is ready, and afterwards follows the saved state;
- Coach preserves the session, draft, expanded state, and current Analysis context across pages; switching/removing context has clear feedback;
- Context can be removed before sending; default context/tool results only allow bounded L1-L3: allow-listed canonical source facts, derived evidence, and diagnosis/plan; never send Raw trace, absolute paths, MP4/video/frame, raw CSV/protobuf, private parser/unknown fields, secrets, tokens, or unverified heuristic sentinels;
- EvidenceSegment in Coach can navigate the user to the corresponding local video segment; Coach currently does not read, upload, or play video content, and future vision models must have a separate contract and implementation authorization;
- After an Analysis is deleted, messages are retained and references show unavailable/deleted; stop generation, error, retry, and offline states are actionable;
- `/settings` covers full Provider/model/auth management, system/light/dark, Profile calibration, auto-capture/Raw Input multi-state, categorized Storage usage and manual management, and shares capability/status/secret components with onboarding;
- Provider UI covers API key set/replace/delete, approved OAuth/device-code states, local/custom OpenAI-compatible, model selection, test connection, and default provider; secrets are never echoed back;
- Auto-capture separately expresses platform support, permission, capture enabled, KovaaK process, hardware replay buffer, runtime health, Run finalization, trace/video attached, and quality;
- Storage shows total usage and Run recordings, Raw trace, Analysis artifacts, and incomplete capture data; only allows separately removing Run-owned evidence or incomplete data per the active capture spec, with no automatic cleanup or one-click clear-all;
- Delete/retain UI does not go beyond the lifecycle spec; user-source Stats/Performance are never deleted by the app;
- Coach and Settings share the product structure across Web/Desktop, with capability differences expressed honestly.

### Frozen decisions

- Coach is not the old `/coach` page, nor a small panel at the bottom of Analysis; it is the relationship layer on the right side of the App shell. Onboarding is responsible only for structured activation and does not create a separate Coach session;
- Do not restore `CoachClient.tsx`, the session-bound Coach route, or the old `StorageSettings` / `ThemeController`;
- L0 raw carriers never enter Coach context/tool results; once the user has selected a Provider, bounded L1-L3 may be sent as ordinary Coach turn data, with no per-Run consent Gate;
- Provider/model/auth only implements states explicitly supported by the active [`../../../superpowers/specs/2026-07-13-coach-product-commands-explanations-provider-design.md`](../../../superpowers/specs/2026-07-13-coach-product-commands-explanations-provider-design.md) and the backend capability API, and must not automatically claim product support based on interfaces that exist in Pi;
- Benchmark does not enter the default Coach context.

### Stop rule

- The full Coach context contract, EvidenceSegment local playback, post-deletion reference semantics, or L0/L1-L3 boundary have not yet been stably implemented by the corresponding Task;
- The Provider capability API, credential store, or auth state has not yet been implemented by the corresponding active Task, so the UI could only fake success or store secrets;
- Settings requires changing backend ownership/retention or unfrozen deletion behavior;
- Storage accounting or manual deletion of Run-owned evidence lacks a stable capability/recovery contract, so the UI could only guess usage or deletion impact;
- Cannot test drawer focus trap, Escape, keyboard navigation, reduced motion, and error recovery;
- Completion requires restoring the old Coach/Storage/Theme UI.

## Task 7 — Browser/Desktop E2E / screenshots

### Purpose

Use real fixtures and screenshots to prove that the formal frontend conforms to UIUX, visual, accessibility, and capability boundaries across Browser, Tauri/Desktop, themes, and responsive states.

### Allowed files

- Files in `webapp/frontend/**` explicitly allowed for E2E, fixtures, screenshot baselines, and accessibility tests
- `webapp/frontend/e2e/**`
- `webapp/frontend/tests/**`
- `webapp/frontend/fixtures/**`
- `webapp/frontend/playwright.config.*`
- `webapp/frontend/src-tauri/**` only when the Desktop E2E harness or an existing bridge contract requires a focused test; this must not be used to modify Raw Input/backend semantics
- `docs/PROGRESS.md` only when Diandian separately authorizes writing back verification results

### Tests first

- Browser smoke test: first use, Run list, single-run/multi-run selection, standalone manual fallback, three input modes, task center, History, Analysis workspace, Coach, Settings;
- Browser failure matrix: offline, service unavailable, partial/source unavailable, permission denied, alignment failed, queued/running/failed/retryable;
- Tauri/Desktop smoke test: process-gate auto-capture state, post-hoc Run switching across consecutive runs, file selection, Raw Input/window replay buffer state, Run-owned managed video URL, window size, storage usage, and task recovery;
- Wide/medium/narrow screenshots of key pages; system/light/dark screenshots; screenshots of core empty, failure, and partial states;
- accessibility: landmarks, focus order, visible focus, skip link, drawer/dialog focus trap, Escape, ARIA live, target sizes: primary actions ≥40px, toolbar controls ≥36px, IconButton ≥32×32px (desktop pointer product, touch not supported; the WCAG 2.2 AA 24×24px minimum is fully met; native system controls, such as the Windows native file picker, are outside the scope of this target-size acceptance), 200% zoom, reduced motion, video keyboard controls, chart text alternatives;
- Screenshot review looks beyond pixel diffs, also checking information hierarchy, state explainability, density, theme contrast, and absence of leaked paths/traces;
- When no Windows real machine or Tauri environment is available, explicitly report it as not run; never report a mock pass as a real Desktop Gate pass.

### Frozen decisions

- Screenshot baselines are generated only from the formal new frontend; the current prototype is not used as the visual baseline;
- The shared IA, themes, and component semantics of Browser and Desktop must be consistent;
- Windows Raw Input, high polling-rate, real KovaaK, and real Tauri video playback remain release Gates and are not replaced by browser mocks;
- For any screenshot or E2E failure, first determine whether it is a product contract, visual contract, implementation regression, or environment limitation; never directly relax acceptance criteria.

### Stop rule

- Key pages have no real fixtures or states cannot be reproduced stably;
- Browser passes but Desktop/Windows capabilities are unverified, yet there is a wish to declare release-ready;
- Screenshots show tokens, density, hierarchy, or state expression conflicting with the design contract;
- accessibility or reduced-motion fails;
- E2E requires modifying the backend/adapter/src-tauri contract without separate authorization;
- Unresolved conflicts are found between the frontend reconstruction spec, UIUX, or design-system and the implementation.

## 5. Global verification Gate

After all Tasks of the frontend reconstruction plan are complete, and before Diandian explicitly authorizes release evaluation, at minimum the following are required:

- frontend type-check, unit/component tests, route tests, build;
- Browser Playwright E2E and failure matrix;
- Tauri/Desktop smoke test;
- accessibility audit, keyboard/reduced-motion/200% zoom checks;
- light/dark/system screenshot review;
- Real or clearly labeled fixture verification of Browser/Desktop managed video, task recovery, and the three input modes;
- backend/lib adapter/src-tauri regression checks, confirming the frontend reconstruction did not remove or change underlying capabilities;
- source path, raw trace, secrets, tokens, and provider credentials do not enter user API/UI/Coach sinks;
- Windows real-device / high polling-rate / KovaaK verification before any input-native release claim;
- `git diff --check`;
- `git status --short`, distinguishing this change from pre-existing working tree changes;
- A report for each Task of changed files, verification commands, checks not run, deviations, and remaining risks.

## 6. Executor delivery format

Each completed Task must report:

```text
Task: [number and name]

Changed files:
- [files actually modified]

Tests first:
- [failing tests or acceptance criteria defined/run first]

Validation:
- [command / E2E / screenshot / accessibility results]

Not run:
- [checks not run and reasons]

Deviations:
- [deviations from the plan; write none if there are none]

Remaining risks:
- [remaining risks]

Git status:
- [changes from this task]
- [pre-existing changes]
```

Without Diandian's explicit authorization, do not commit, do not push, do not proceed to the next Task, and do not modify this plan, the spec, or any index on your own.
