# Frontend Product Reconstruction — Design Contract

> **Status: active**
>
> **Purpose:** Freeze the local product design boundaries for the formal frontend reconstruction of Aiming Cookie, so that the subsequent frontend starts from confirmed product, interaction and visual contracts rather than reverse-deriving the product from the current prototype or historical pages.
>
> **Upstream sources of truth:** [`../../PRD.md`](../../PRD.md), [`../../frontend-uiux-design.md`](../../frontend-uiux-design.md), [`../../../DESIGN-cursor.md`](../../../DESIGN-cursor.md), [`../../design-system.md`](../../design-system.md). For system boundaries, data ownership and security, [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md) and the related active lifecycle/evidence specs prevail.
>
> **Automatic capture local contract:** [`2026-07-17-automatic-run-capture-design.md`](2026-07-17-automatic-run-capture-design.md) freezes automatic Run capture, selection, pending-analysis History and manual storage management; this document only elaborates its frontend form.
>
> **Complete Coach local contract:** [`2026-07-20-complete-coach-analysis-context-design.md`](2026-07-20-complete-coach-analysis-context-design.md) freezes the complete Coach's aim-family scope, L0-L3 data boundaries, EvidenceSegment and subsequent Gates; this document only elaborates its frontend visibility and does not present capabilities that are not yet implemented or have not passed a Gate as currently available.
>
> **Contract boundary:** This document elaborates the upstream-confirmed product scope, page relationships, visual semantics and component governance; it adds no new product lines and does not rewrite the upstream definitions of input mode, evidence, ownership, Coach or data lifecycle. This document contains no work tasks, code structure, framework choices, concrete React/CSS, API paths, database fields, algorithm implementations or release schedules.

## 1. Sources of Truth and Reconstruction Principles

### 1.1 Order of Authority

Frontend product judgments follow this order:

1. The PRD determines product goals, phase scope, the capability wall and non-goals;
2. `frontend-uiux-design.md` determines the app skeleton, page responsibilities, information architecture and interaction relationships;
3. `DESIGN-cursor.md` determines the visual direction, semantic roles and the shared language of the two themes;
4. `design-system.md` determines tokens, themes, base components and visual review governance;
5. The complete Coach's family, evidence and tool permissions are frozen by its active design contract;
6. This document freezes the local frontend contracts that this reconstruction round needs to reference long-term;
7. Current code only describes "what actually exists now" and must never override the contracts above.

If this document conflicts with upstream sources of truth, upstream prevails, and patch-style rewriting downstream must stop.

### 1.2 The Prototype Is Not a Source of Truth

The History / Run / Evidence pages, temporary New Analysis page, temporary App Chrome, partial Coach panel, page-level styles and deleted old pages in the current workspace only provide evidence of capability wiring and flow validation.

They must not serve as the source of truth for:

- Formal routes and navigation hierarchy;
- Page layout, visual proportions and component structure;
- The product form of Coach;
- Status copy and the error model;
- User experience differences between Desktop/Web;
- Whether Benchmark is in the initial release;
- Tokens, themes or component entry points of the new design system.

The formal frontend is not required to preserve the prototype's visual continuity, component compatibility or page structure. Only capability adapter layers that still conform to the stable product contracts after re-audit may be reused.

### 1.3 Unified User Mental Model

The formal frontend uniformly uses:

```text
              Aiming Coach
     observe ↕ explain ↕ act ↕ verify
Run → Evidence → Analysis → Training → Retest
```

- **Coach**: the product core and local long-term relationship layer, which explains, acts and retests based on user-visible deterministic diagnostics and stable evidence;
- **Run**: an identifiable real training record;
- **Evidence**: evidence that the Run actually owns, is accessible, can be aligned and can support conclusions;
- **Analysis**: a diagnosis generated from the evidence at the time, retaining source, mode, limitations and status;
- **Training / Retest**: executable training and expected changes given by Coach, verified in subsequent Runs;
- **History**: the organizational layer for finding Runs, Analyses and comparable changes.

The interface always prioritizes answering: which training session this is, what reliable evidence exists, what can be done now, where the conclusion comes from, and what the next step is. Users should not be required to understand internal directories, file paths, data tables, queues or schemas.

## 2. Formal v1 Route Table

| Route | Page responsibility | Entry and exit rules |
|---|---|---|
| `/` | Conditional startup resolution, carries no standalone content | If first-time onboarding is not complete, go to `/onboarding`; once complete, with no Run/Analysis go to New Analysis; with existing Runs or Analyses go to History. Load failures must not be misjudged as empty data |
| `/onboarding` | First-time Coach / Provider activation | Explains Coach value, third-party costs and data boundaries; connecting and testing a Provider is the main path, which can be explicitly skipped to enter local analysis; no product account or login required |
| `/analyze` | New Analysis | Select training source, check evidence, confirm analysis mode and create a background task |
| `/tasks` | Global task center | Shows analysis task lifecycle, partial failures, retries and result entry points |
| `/history` | Run and Analysis history | Organizes training records and analysis records separately; provides only lightweight summaries and deferred details, does not host the full Analysis workspace |
| `/analysis/:analysisId` | Analysis workspace | Hosts the diagnosis, video and data views and their stable linkage with Coach |
| `/settings` | Settings | Hosts full LLM Provider/model/auth, Profile, Theme, Raw Input and local data/storage notes; does not show Coach conversation |

Constraints:

- The Logo is a static brand mark, not a navigation entry point;
- Coach is a persistent sidebar in the App shell; no standalone `/coach` product route is established;
- Tasks is a standalone task center and is not replaced by reusing History;
- Analysis details must have a standalone workspace route and are not embedded in a catch-all inspector in History;
- The product provides no `/login`, `/register`, account, payment, plan or checkout routes; Providers may require no authentication; if authentication is needed, only the method supported by the corresponding Provider is used, and no Aiming Cookie identity is created;
- No new top-level Dashboard, Training, Community, knowledge base or Benchmark pages are added.

## 3. App Shell

### 3.1 Structure

Product pages other than onboarding share the same desktop app skeleton:

```text
Static Logo | History | + New Analysis        Tasks | Coach | Settings
──────────────────────────────────────────────────────────────
Main workspace                              Coach sidebar
```

- The top is an application toolbar and does not use a marketing-website navigation mental model;
- "New Analysis" is the primary app-level action;
- Tasks continuously indicates whether background tasks are running, completed or failed;
- The Coach control only toggles the same persistent Coach relationship and does not navigate to a page;
- The product has no Account menu; Settings uses an explicit entry in the toolbar;
- The current page title, back relationship, Analysis status and input mode go in the main workspace header area, not crammed into the global toolbar;
- Page switching must not clear task state, the Coach session or the user's unsubmitted drafts.

### 3.2 Visuals and Hierarchy

The App shell must elaborate the existing visual contract:

- Use a warm neutral app canvas and paper-like surfaces;
- Build depth through surface hierarchy and hairlines, without decorative heavy shadows;
- Orange is reserved for primary actions and the currently active analysis signal, and stays scarce;
- Analysis event colors only express event semantics and do not replace action hierarchy;
- Workspace controls have clear breathing room, with data density concentrated inside charts, tables and timelines;
- Components keep the same structure under the System, Light and Dark themes, changing only semantic token values;
- Formal pages may only compose shared primitives and semantic components, and must not duplicate page-private button, status card or surface systems.

## 4. New Analysis

### 4.1 Page Goal

New Analysis is a standalone page with a fixed flow:

```text
Wait for/complete automatic capture → confirm single run or pick one of multiple runs → check Evidence → start background analysis
                                                └→ standalone manual fallback
```

The page must simultaneously support:

- Showing automatic capture states: not enabled, standby, capturing, organizing, completed and failed;
- A single analyzable Run is selected by default awaiting confirmation; with multiple analyzable Runs, one must be selected;
- Checking Stats, Performance, Raw Input, MP4 and time alignment;
- Automatic MP4 is captured by the app from the KovaaK window only and split per Run;
- In a standalone fallback interface, the user selects both the MP4 and the corresponding Stats; the CSV must not be guessed from the MP4 alone;
- Showing a summary of the Profile used this time, and directing complex changes to Settings;
- Explaining why the current mode is available or unavailable, what it can generate, and what it cannot generate;
- Allowing start only after the user has selected one Run, `Stats AND (MP4 OR (Raw + Performance))` is satisfied, and required permissions and consistency checks pass.

Evidence problems must be displayed next to the corresponding source; errors that can be detected in advance must not be deferred until after task creation.

### 4.2 Three Analysis Modes

| Mode | Initial-release positioning | Required evidence | What the user gets | Mandatory restrictions |
|---|---|---|---|---|
| **input-native Preview / Experimental** | Visible in v1 but not a stable formal capability | Stats, Performance, available and linked Raw Input | Input kinematics, event alignment and native conclusions that have currently passed validation | New Analysis, Tasks, History, Analysis workspace and Coach context must all retain the Preview/Experimental identity; must not be packaged as a stable capability before the segmentation, fair metrics and Windows real-machine Gates pass; no visual conclusions are generated without MP4 |
| **multimodal** | Native primary result + video visual verification | Complete native evidence, MP4 | Native facts, visual verification and stably locatable cross-view evidence | When video fails, is unavailable or is not aligned, completed native results are retained; the Analysis is expressed as "native completed, visual unavailable/failed" and must not be downgraded to failed as a whole; reselecting the video or retrying the visual part is allowed |
| **video-fallback** | The normal v1 path when complete native evidence is absent | Stats, MP4 | Deterministic diagnostics that video and Stats can support | Do not fabricate Raw Input provenance, do not present video inferences as input-native measurements, and do not describe this mode as user error or product failure |

The frontend must not guess the input mode solely from file names, the platform or partial fields, and must not allow a visual selection to override real evidence conditions. multimodal uses only Raw to compute input kinematics; MP4 only provides playback, visual localization and Coach's intuitive timestamp explanations. Analysis modes and availability come from the stable product contract; the UI is responsible for explaining, not inventing.

### 4.3 Evidence presentation

Each source simultaneously expresses:

1. Whether it exists;
2. Whether it is usable and what its quality is;
3. Whether it is aligned with this Run/Analysis;
4. What conclusions it can support;
5. What it cannot support;
6. What the user can do next.

Evidence must not be summarized with a single traffic light. At minimum, coverage is required for: available, partially available, missing, platform unsupported, permission not granted, source unavailable, invalid/insufficient quality, alignment failed.

After the Run, MP4, Profile or source changes, the page must re-explain the affected modes and conclusion scope, and must not retain an already-invalidated "ready to start" state.

## 5. Tasks

### 5.1 Product responsibilities

Tasks is a global, persistent, recoverable background task center. It is not merely a status label in the Analysis list, nor does it require the user to stay on the New Analysis or processing page.

Tasks express at least:

- importing / preparing;
- queued;
- running, displaying the current explainable stage;
- done;
- failed;
- retrying or a new retry attempt;
- partial outcome, where some capabilities completed and some capabilities are unavailable.

User-comprehensible stages must at least distinguish: training source preparation, evidence check/alignment, local kinematics, video analysis, diagnosis complete. Coach/Provider failures must not be disguised as local deterministic analysis failures.

### 5.2 Interaction rules

- After creating a task, the user can leave the page;
- The App shell continuously displays running, completed and failed states;
- Completion and failure are expressed through low-disruption global notifications and task badges, without forced navigation;
- Running and queued tasks cannot be deleted;
- Failed tasks display the specific failure domain, retained results, whether a retry is possible, and alternative paths;
- In multimodal, a visual failure must not override a native success;
- After a restart or page recovery, non-terminal tasks and their latest states can still be found;
- Tasks provides entry points to open results, return to the related Run/History, and perform permitted retries;
- When one subsystem is unavailable, unrelated completed content must not be cleared.
- A `pending_analysis` Run is not a task; unselected Runs do not enter Tasks, are not merged, and are not automatically deleted.

## 6. History

### 6.1 Information architecture

History is always organized as "Pending analysis runs → Run records → Analysis records":

#### Pending analysis runs

Each pending analysis Run must meet the minimum analysis conditions and not yet have an Analysis created. A single one can be confirmed directly; with multiple, one must be selected; unselected items remain and do not enter Tasks.

#### Run records

Each Run summary answers at least:

- Scenario and training time;
- Existence and availability of Stats, Performance, Raw Input and MP4;
- Whether the trace/alignment is sufficient to support native analysis;
- Existing associated Analyses and their states;
- The currently actionable next step, e.g. start analysis, repair a source, go to Storage to manage Run-owned evidence, or view existing results.

#### Analysis records

Each Analysis summary answers at least:

- Corresponding Run/scenario and completion time;
- input mode, including the input-native Preview indicator;
- evidence summary, status and main limitations;
- The most important deterministic conclusion;
- Whether comparability holds;
- Reason for failure or partial outcome;
- Entry point to the Analysis workspace or a permitted retry.

### 6.2 History boundaries

- History uses a lightweight list with deferred details; it must not load full videos, all charts, full diagnoses and Coach conversations as a substitute for the Analysis workspace;
- Run and Analysis are not merged into a single record type with ambiguous ownership;
- A pending Run and a queued Analysis must be distinct states; an Analysis task is created only after the user explicitly starts it;
- API/data read failures must not be rendered as "no records";
- source moved/deleted, trace unavailable or Analysis deleted must retain historical semantics and display the reason for unavailability;
- Trends only compare records that satisfy scenario, mode, metric, unit, calibration, quality and classification conditions; when not comparable, display the reason, and do not generate fake trends, fake PBs or difference percentages;
- History does not host the Benchmark v1 panel or external comparison.

## 7. Analysis Workspace

### 7.1 Common framework

`/analysis/:analysisId` is the official analysis workspace. The workspace header area continuously displays:

- The relationship back to History;
- Scenario, training time and Analysis status;
- input mode and Preview/partial indicators;
- aim family and `supported / descriptive / unavailable / outcome-only` status;
- Evidence overview and main limitations;
- Status of the Coach context associated with the current Analysis.

The main workspace provides only three top-level views:

```text
Diagnosis | Video | Data
```

The three views share stable Analysis, Evidence and time-positioning semantics. Switching views must not lose the current selection, time point or Coach context.

### 7.2 Diagnosis

Diagnosis is responsible for translating deterministic analysis into actionable judgments for the user, including at least:

- A one-sentence conclusion;
- The current diagnosis Profile;
- Main issues with explicit priority;
- Plain-language explanation and why it matters;
- Evidence source, coverage, limitations and a stable reference entry point for each conclusion;
- Training prescriptions directly corresponding to the issues;
- An entry point to hand the current issue to Coach for further explanation.

Experimental, inferred or unavailable metrics must not be mixed into the official severity and prescriptions. When a conclusion cannot be formed, display insufficient evidence and next steps; do not fill the gap with a default "normal/optimal".

### 7.3 Video

Video is responsible for answering "where the problem occurred", including at least:

- Video play, pause, seek and current time;
- A timeline aligned with stable events/time ranges;
- Local playback of EvidenceSegments opened from diagnosis, data or a Coach reference; segments display coverage, confidence, rank reason and source-unavailable state;
- Locatable, authorized event semantics such as kill, miss, corrective and peak;
- Jumping to the corresponding position from a diagnosis or Coach reference;
- Explicit states for video missing, unavailable, unaligned or visual analysis failed;
- In native-only Analysis, clearly stating that visual evidence is unavailable, rather than displaying an empty player or fabricating frame positions.

When the visual part fails in multimodal, this view displays the partial failure and a retry entry point; native results that hold in Diagnosis/Data remain available.

Coach currently does not receive, upload or play video content; it may only reference EvidenceSegments and bounded structured evidence produced by local deterministic preprocessing. This restriction does not preclude a future version from adding a vision model once explicit enablement, read-only segment, budget and provenance contracts are all frozen.

### 7.4 Data

Data is responsible for answering "what the evidence and stability are", including at least:

- Metrics overview with units;
- Flick/event-level trends and distributions;
- Input kinematics, time series and derived results permitted for display;
- Source, classification, coverage, limitations and comparability of each key metric;
- The specific reason when the current record is not comparable with historical records;
- Text alternatives for charts and readable data summaries.

Data does not expose raw trace samples, the user's local absolute paths, full raw CSV/Performance payloads, secrets or internal debug information.

### 7.5 Workspace differences across the three modes

- **input-native Preview**: Diagnosis/Data only display verified native conclusions; Video is explicitly unavailable; the Preview identity remains continuously visible in the workspace.
- **multimodal**: native is the primary fact; Video mainly provides intuitive playback, issue localization and verifiable visual evidence; when visuals are unavailable, the workspace retains native results and displays a partial outcome.
- **video-fallback**: as a compatibility fallback, displays diagnoses supported by video and Stats, explicitly states there is no Raw Input measurement, does not display components or copy implying native evidence exists, and does not package it as a long-term primary analysis direction.

## 8. Coach Sidebar

### 8.1 Product form

Coach is an app-level right sidebar that persists across pages; it is not a small panel at the bottom of Analysis details, nor a standalone chat page.

- On pages that support Coach: wide windows (side-by-side form) default to expanded until the user manually collapses it for the first time, after which the user's state is remembered; the overlay form in medium windows and the temporary full-width form in very narrow windows default to collapsed; when the Provider is not configured it defaults to collapsed, and the sidebar serves only as an activation entry point; once the Provider is ready, the wide-window default-expanded rule takes effect;
- Automatically expands once when the first Analysis completes and the Provider is ready;
- onboarding and Settings use a structured Provider UI and do not display an empty Coach conversation;
- In wide windows, it sits side by side with the main workspace; the sidebar's default width is `360px`, adjustable within `320–480px`; the divider supports keyboard `←` / `→` adjustment in `16px` steps, and narrow / default / wide presets are provided;
- Page switches retain the session, draft, expanded state, width and current context;
- On entering a page that does not support Coach, it is temporarily hidden without destroying the session;
- Focus states such as video fullscreen may temporarily hide it, restoring it on exit;
- When no usable provider is configured, authentication needs recovery or the runtime is unavailable, deterministic analysis, History and video review remain fully available; Coach displays a recoverable configuration/retry state and does not display a paywall.

### 8.2 Context and Evidence

By default, Coach receives bounded, versioned, typed L1-L3 context/tool results, not just user-visible summaries: L1 is allow-listed CanonicalSourceFacts/Stats/Performance outcome facts; L2 is MetricRecord, distributions, EvidenceSegment, SignalWindow and comparison; L3 is diagnosis, mechanism boundaries, knowledge, prescription, profile, plan and retest. L1 may fully project the currently known safe fields within budget; L2/L3 are summarized by default and drilled into only through restricted tool queries. All output must carry provenance, completeness, quality, coverage, alignment and limitation.

Before sending, the user must be able to see and remove the context attached to this message, for example:

- The current Analysis;
- The current diagnosis issue;
- The current point in time or time range;
- The current metric;
- The currently selected comparison record.

Under the current contract, L0 OriginalCarrier does not enter context/tool results: raw trace, `dx/dy/timestamp` samples, MP4/video/frame/thumbnail, raw CSV, `.perf` protobuf bytes/text, absolute paths, private parser objects, unknown future fields, secrets, tokens, unverified heuristics or hidden debug data. This boundary must not be bypassed via "user-visible" or frontend string filtering; any future vision model reading restricted segments must be defined by a new versioned contract and implementation authorization.

Before sending, the user can view and remove references to the Analysis, issue, time point/range, metric, EvidenceSegment and comparison records; when the user has selected a Provider, contract-permitted L1-L3 data may be sent as normal Coach turn data, without adding a per-Run consent state machine. Without a Provider, deterministic Analysis/History and local structured evidence remain available.

After an Analysis is deleted or Evidence becomes invalid:

- Existing Coach messages and sessions are retained;
- The corresponding references become deleted/unavailable;
- Coach must not continue to treat invalid references as currently available evidence;
- If long-term materials reference an invalid source, the history is retained but the source is marked unavailable.

### 8.3 Linkage with the Main Workspace

Coach uses the "suggest → user clicks → page navigates → explicit feedback" pattern:

- Time references navigate to Video;
- Metric references navigate to Data;
- Diagnosis references navigate to Diagnosis;
- EvidenceSegment references navigate to the same segment of local video; Coach currently does not read, upload or play video content;
- Provide non-intrusive feedback once navigation completes;
- Coach must not switch pages, scroll the main area, play video or steal focus without cause.

Coach's product commands align with the current local profile capabilities and are not restricted to read-only: queries, navigation, and ordinary recoverable actions the user explicitly requested in the current turn may execute directly; deletion, overwrites, credential changes, upload/share, opening external purchase links, or side-effecting operations inferred autonomously by Coach require confirmation. Every answer must translate metrics into movement phenomena, evidence, diagnosis, training cues, expected changes and a retest method, and causal wording must match the evidence level.

The input area supports multi-line text, send, stop, context view/remove, and a small number of suggested questions relevant to the current page. The first version does not provide arbitrary file attachments, image generation, general web search, a model selector, a Prompt marketplace or complex slash commands.

### 8.4 Page Availability

| Page | Coach behavior |
|---|---|
| Onboarding | Do not show an empty Coach conversation; use structured Provider activation and local fallback |
| New Analysis | Openable; normal state follows the saved expansion preference |
| Tasks | Openable, does not block tasks |
| History | Openable, follows the saved expansion preference |
| Analysis workspace | Openable and linked with the three views; auto-expands once when the first analysis completes and the Provider is ready |
| Settings | Do not show the Coach conversation |
| Error/empty states | Show only when Coach can genuinely provide useful help |

## 9. Onboarding, Settings, Provider and Raw Input

### 9.1 Division of Responsibilities Between Onboarding and Settings

First-run onboarding only provides an explanation of value/cost/data boundaries, verified connection methods, on-demand authentication, default model, connection test, skip and recovery; the full Settings handles multi-Provider management, replacing/deleting credentials, re-authentication, disabling and advanced configuration. Skip uses only a single line of secondary text at the bottom; on pointer hover or keyboard focus it clearly states: no Coach conversation, explanations, long-term profile, training plan or product commands — only local metrics, deterministic diagnosis, rule-based hints and History remain. Both reuse the same capability API, state machine and security components, and do not duplicate secret-handling logic.

v1 Settings includes at least:

- **Profile**: current `cm/360`, FOV and the calibration summary required for analysis;
- **LLM Provider**: provider, model, connection method, on-demand authentication status, connection test, default selection and recovery actions;
- **Automatic capture / Raw Input**: platform support, authorization, capture, KovaaK process, window replay buffer, runtime, Run finalization and trace/video attachment status;
- **Theme**: System, Light, Dark;
- **Storage / ownership**: shows total usage and per-category usage for Run recordings, Raw trace, Analysis artifacts and incomplete capture data; explains user source files, Run-owned evidence, Analysis-owned artifacts and the impact of deletion.

Theme defaults to System and follows system changes; explicit Light/Dark is fixed; the theme preference belongs only to the local UI and does not enter Analysis, Provider authentication data or the Coach payload.

### 9.2 Provider State and Secret Boundaries

The Provider UI distinguishes at least `unconfigured / ready / testing / connection_failed / disabled`; `auth_required / auth_expired / needs_reauth` are added only for Providers that require authentication. Once saved, an API key must never be echoed back; only replacement or deletion is allowed; OAuth/device-code must present waiting, cancel, timeout, success and re-authentication; only custom OpenAI-compatible providers allow editing the base URL.

The frontend may only read non-secret profile and status, e.g. Provider/model, auth mode, credential source, configured, needs re-auth, and the latest test result. Credentials must never enter localStorage, AnalysisResult, Coach context, messages, ordinary logs or exported data. When no Provider is configured, Coach only shows an activation entry to resume onboarding or open Settings and provides no Coach functionality; local metrics, deterministic diagnosis, rule-based hints, reports and History are unaffected.

### 9.3 Raw Input States Must Be Separated

Automatic capture and Raw Input must not be compressed into a single ambiguous toggle. The UI expresses separately:

1. Whether the current platform is supported;
2. Whether the user has explicitly authorized;
3. Whether capture is enabled;
4. Whether the KovaaK process exists;
5. Whether runtime/capture is healthy;
6. Whether recent data has been captured;
7. Whether the trace has been associated with a Run;
8. Whether an unassociated buffer exists and its retention boundary.
9. Whether hardware encoding of the KovaaK window is available and whether the 300-second replay buffer is being maintained;
10. Whether Stats / Performance has triggered Run finalization;
11. Whether the automatic MP4 has been cut and aligned with the Run.

Rules:

- On first enablement on Windows, it must be clearly stated that only relative mouse input within the KovaaK process gate is captured, along with its purpose, storage location category and how to turn it off;
- The automatic replay buffer captures only the KovaaK window, not the full desktop, other application windows or system notifications;
- The optional tray/floating status only expresses standby, capturing, processing, done and failed; it does not steal focus and can be closed;
- Non-Windows platforms show unsupported and provide video-fallback, without describing the platform limitation as a user error;
- disable only stops new capture; it is not equivalent to deleting Run-owned traces or clearing unassociated buffers;
- "Clear unassociated buffer", if available, must be a separate, explicit operation with an explanation of its consequences;
- source unavailable, trace quality insufficient, alignment failed and runtime error must be expressed separately, each with a feasible next step;
- Do not show absolute paths, raw samples or sensitive runtime information.
- Storage lets the user separately remove Run-owned automatic MP4s, Run-owned Raw traces or incomplete capture data; no automatic TTL, automatic deletion of the oldest Runs or one-click clear-all is provided, and Run metadata, Analysis and user source files are retained.

## 10. Desktop / Web Capability Differences

Desktop and Web use the same product structure, information architecture, semantic components and visual language; capability states differ, but they do not form two separate products.

| Capability | Desktop | Web |
|---|---|---|
| KovaaK Run auto-discovery | Supports automatic capture within the process gate, cut into independent Runs after the fact once Stats / Performance arrives | No local auto-discovery; uses manual sources available to the browser |
| Stats / Performance source | Can reference local sources and express source unavailable | Explicitly selected/uploaded by the user; limited by browser file permissions |
| Raw Input | Windows only, off by default, explicit opt-in | Not supported; shows the platform/form-factor limitation and provides fallback |
| MP4 | Automatically maintains a replay buffer of the KovaaK window only and generates Run-owned MP4s after the fact; manual fallback can select local video | Explicitly selected/uploaded by the user |
| Local background analysis | Uses the Desktop runtime; the user can navigate away from the page | Shows only capabilities the current Web deployment actually provides; does not pretend to be a local runtime |
| Managed video playback | Uses Desktop's controlled local capability | Uses Web-accessible controlled media capability |
| Product identity | No product account; the current OS user / local profile is the data ownership boundary | No product account; used only for controlled development/preview, never becomes the owner of production user data |
| Provider / credential | Managed by the app-owned local profile/credential store and native/sidecar commands; plaintext persistence in app-owned SQLite/config is allowed under the local-first contract; OS secure store may be added later as an enhancement but is not a Gate; UI/API may only set/replace/delete and must never read back secrets | The browser does not store long-term secrets; without a reviewed local or controlled credential bridge, no persistent Provider credential is provided |
| Coach | Same product Coach shell; enabled according to provider/auth/runtime state | Same product Coach shell; enabled according to provider/auth/service state |
| Visuals and IA | Same as Web | Same as Desktop |

Any Desktop/Web divergence must be expressed as capability availability. The same route must never become a different product on the two ends, and success in the Web preview must never substitute for Desktop acceptance.

## 11. Complete State Matrix

### 11.1 Common State Vocabulary

| State | User meaning | Required behavior |
|---|---|---|
| Initial loading | Confirming real data for the first time | Show a stable skeleton; do not render "empty" first |
| Refreshing | Existing content is being updated | Keep old content and selection, show the update locally, do not blank the whole page |
| Empty | The request succeeded and there are genuinely no records/content | Explain why it is empty and provide the primary next step |
| Ready | The current capability is fully available | Show the primary actions and their effects |
| Partial | Part of the results or Evidence is valid | Keep the valid part, clearly state the missing scope and the local next step |
| Unsupported | The current platform/form factor does not offer the capability | Explain neutrally and provide an alternative path |
| Permission required | The capability is available but not yet explicitly authorized | Explain scope and purpose before requesting authorization |
| Permission denied | The user or the system denied the permission | Respect the choice, explain how to recover and the fallback |
| Offline | The network is currently unavailable | Keep locally available content, isolate Provider/Coach failures |
| Service unavailable | A runtime or service is temporarily unavailable | Identify the affected capability, keep unrelated content and allow retry |
| Source unavailable | The historical source once existed but is currently inaccessible | Keep stable references and history records, provide a relocate/re-add path |
| Invalid / quality insufficient | The source exists but cannot support the current use | Explain the specific impact and how it can be fixed |
| Alignment failed | Multiple sources cannot be reliably matched | Cross-source conclusions are forbidden; keep results that stand independently |
| Queued | The task has been created but not yet executed | Allow leaving, keep it retrievable, do not allow deletion |
| Running | An explainable stage is executing | Show the current stage, retained results and the rules for continuing after exit |
| Retrying | An explicit new attempt is executing | Keep the explainable results of the previous attempt, do not pretend it is the first run |
| Done | The task is complete | Provide entry points to view results and return to the related Run/History |
| Failed | The current attempt failed | Identify the failure domain, retryability, retained content and alternative paths |
| Deleted reference | The referenced object has been deleted or is unavailable | Keep historical context, show the reference as invalid, do not treat it as a general loading error |
| Pending analysis | The Run has finished capture but the user has not yet started Analysis | Stays at the top of History; confirm for a single one, choose one for multiple, does not enter Tasks |

"Request failed" and "result is empty" are always different states. Pages must never silently convert exceptions into empty arrays, empty cards or default success.

### 11.2 Page State Coverage

| Page/area | States that must be covered |
|---|---|
| Conditional startup / Onboarding | Initial loading, onboarding incomplete, Provider unconfigured/configuring/ready/recoverable failure, explicit skip, Empty (no Run/Analysis), Ready (existing records), local/runtime unavailable; on failure must never wrongly jump to Empty |
| New Analysis | Loading, capture disabled/idle/running/finalizing/failed, Empty Run, single pending Run, multiple pending Runs, Ready, Partial Evidence, Unsupported, Permission required/denied, Source unavailable, Invalid, Alignment failed, task creation failed, manual fallback |
| Tasks | Empty, Queued, Running, Retrying, Done, Failed, Partial outcome, Service unavailable, restart recovery |
| History | Loading, Refreshing, Empty, Pending analysis, Ready, Partial records, Source unavailable, Deleted reference, Offline/Service unavailable |
| Analysis workspace | Loading, Ready, Partial, native-only, visual unavailable, Source unavailable, Alignment failed, Failed, Deleted reference |
| Coach | Unconfigured, Ready, generating, stopped, Offline, Provider auth required/expired/needs reauth (only when authentication is required), connection failed/model unavailable, runtime unavailable, Deleted reference |
| Settings / Automatic capture / Storage | Unsupported, Permission required/denied, capture disabled/enabled, process absent/present, window capture unavailable/active, runtime healthy/error, buffer empty/present, finalizing, trace/video unattached/attached/unavailable, disk low, storage ready/error |

### 11.3 State Presentation Rules

- States must have text, necessary icons and an impact explanation together; color alone must never be used;
- A local capability failure affects only the corresponding area;
- When a refresh fails, prefer keeping the most recent trustworthy content and mark it as stale;
- Error information is divided into a user-understandable explanation, an actionable next step and the internal diagnostics boundary;
- Tokens, secrets, absolute paths, raw payloads and internal stack traces must never enter user-facing copy;
- Disabled actions must explain what is missing, rather than just lowering opacity;
- Alignment failed, Preview, experimental and not comparable are product semantics, not decorative badges.

## 12. Responsiveness and Accessibility

### 12.1 Three Workspace Layouts

Coach adopts the following based on available content width:

1. **Wide window: side-by-side sidebar** — the main workspace and Coach are visible at the same time, and Coach is resizable;
2. **Medium window: right-side overlay panel** — does not further squeeze the video/charts and does not change the main workspace state;
3. **Very narrow window: temporarily fills the content area** — provides an explicit return to the main workspace; it is still the same session, not a separate page.

The production frontend must also guarantee:

- The app shell keeps primary actions, task status and the current page relationship reachable in narrow windows;
- Tables, timelines and charts may reflow or use progressive disclosure, but must never hide evidence limitations and the primary next step;
- Opening/closing Coach, switching between the three views and window resizing must never reset video position, selection, scroll or drafts;
- Device names must not replace available-width checks, and Desktop-only capabilities must not be equated with a wide-screen layout.

### 12.2 Accessibility Acceptance Contract

The production frontend targets WCAG 2.2 AA as the minimum and must at least satisfy:

- All core flows can be completed with the keyboard;
- Provide clear, persistently visible focus that does not disappear on theme switching;
- The app toolbar, main workspace, sidebar, page titles and main regions use explicit semantics and landmarks;
- Provide a way to skip repeated navigation;
- The Coach drawer, confirmation dialogs and file/permission flows manage focus correctly and support Escape to return;
- The resizable sidebar provides a non-pointer way to operate it;
- Task progress, completion, failure and Coach generation status use non-intrusive live announcements;
- Video provides keyboard play, pause and seek;
- Charts provide readable titles, units, summaries and equivalent text/data representations;
- Color is not the sole carrier of state, events, trends or comparability;
- At 200% zoom and with system text enlargement, core actions and information are not lost;
- Respect reduced motion; animation is not the sole expression of state and does not prevent the user from interrupting;
- System, Light and Dark all meet readability requirements for body text, secondary text, outlines, focus, disabled, event annotations and primary actions.

## 13. Benchmark v1 Boundary

Benchmark does not enter this round's v1 production frontend:

- No Benchmark top-level route, History panel, home page card or external comparison;
- Not included in the default Coach context;
- No leaderboard, online provider, Steam identity or external ranking;
- The existence of a backend or local capability does not constitute a user-visible product commitment;
- If it enters the product in the future, a separate product decision, comparability contract, privacy/licensing boundary and frontend spec must be established first.

History v1 is only responsible for the user's own Runs, Analyses and local trends that meet the formal comparability conditions.

## 14. Separation of Ownership and Deletion

### 14.1 Ownership Model

The frontend must distinguish, in user-understandable language:

| Object | Ownership/affiliation | v1 UI principle |
|---|---|---|
| Stats / Performance user source files | User-owned | Aiming Cookie does not automatically move or delete them; mark as source unavailable when invalid |
| KovaaK Run metadata | Local product record | Expressed separately from source files, trace and Analysis; do not treat the Run as a container-level delete switch for all files |
| Raw Input trace | KovaaK Run-owned, local managed artifact | Analysis may only reference it; local-only by default; cannot be deleted along with Analysis |
| Automatic MP4 | KovaaK Run-owned, local managed artifact | Analysis may only reference it; the user can remove it independently in Storage; cannot be deleted along with Analysis |
| Manual MP4 | User source file; an Analysis-owned managed copy exists when necessary | The app does not delete the user's original file; the managed copy is cleaned up only according to the Analysis lifecycle |
| Analysis-owned managed inputs/outputs | Owned by Analysis | Cleaned up according to the Analysis lifecycle when a terminal Analysis is deleted; does not spread to Run-owned or user-owned objects |
| Coach conversation / messages | Owned by the Coach relationship layer | Deleting an Analysis does not cascade-delete conversations; references become deleted/unavailable |
| Profile / confirmed long-term facts | User profile layer | Not deleted with a single Analysis; invalid sources keep historical markers |

### 14.2 Deletion Behavior

- In-progress, queued or retrying Analyses cannot be deleted;
- Deleting a terminal Analysis deletes only that Analysis record and its Analysis-owned managed artifacts;
- Deleting an Analysis does not delete the KovaaK Run, Raw Input trace, user source Stats/Performance or Coach history;
- Deleting an Analysis does not delete the automatic MP4;
- Run metadata, Run-owned trace, unassociated buffers and user source files must never be merged into a single "delete training" action;
- Disabling Raw Input only stops future capture and does not trigger implicit deletion of historical traces or unassociated buffers;
- Orphan traces remain quarantined and are not automatically cleaned up;
- Storage may separately remove Run-owned MP4s, Run-owned Raw traces or incomplete capture data according to the automatic capture contract; Run metadata, existing Analyses and user source files are retained, and related references become unavailable;
- No automatic TTL, automatic deletion of the oldest Runs or one-click clear-all; precise tombstones, transactions and recovery must never be guessed by the frontend if there is no active implementation plan;
- Before confirmation, every destructive action must state: what will be deleted, what will be retained, which Analysis/Coach references will become unavailable, and whether it is recoverable.

## 15. Retention and Deletion Boundaries During Reconstruction

### 15.1 Retain and Re-audit

The pure capability/adapter layers outside the current frontend may be retained, but their stable contracts, security boundaries and Desktop/Web behavior must be re-audited. The retained scope includes:

- Typed product transport and data-reading adapters;
- Stable contract parsing and frontend domain types;
- Pre-parsing capabilities for user inputs such as Stats/CSV;
- Desktop file selection, managed media and the local runtime bridge;
- Tauri shell, launch-scoped security boundaries and Raw Input/Desktop capability integration;
- Tests and fixtures that correspond directly to the capabilities above and are not bound to the prototype page structure.

"Retain" does not mean trusting as-is, nor does it authorize promoting temporary defaults in the adapter layer into product decisions.

### 15.2 Delete and Do Not Inherit

The formal reconstruction may delete or isolate:

- The current prototype's product route pages;
- The current temporary App shell / navigation;
- The current History, New Analysis, Benchmark and partial Coach product components;
- The current page-level layouts, visual styles and temporary global style entry points;
- Product structure assumptions left behind by the deleted old Report, fixed Coach page, and old Settings/Storage/Theme pages;
- UI tests and snapshots that serve only the prototype page shape and have no stable product contract.

Deleting product UI must never also delete backend capabilities, stable type contracts, the Desktop bridge, the Tauri runtime, user data or necessary regression evidence. The deletion scope must be premised on separating the "product presentation layer" from the "capability adapter layer".

## 16. Acceptance Criteria

The formal frontend may replace the prototype only when all of the following conditions are met:

1. The formal route table, account-free launch, Provider-first onboarding, App shell and inter-page relationships are consistent with this document;
2. The prototype's visuals, components and IA have not been replicated as the default source of truth;
3. New Analysis covers automatic capture status, single-run confirmation, picking one of multiple runs, an independent manual fallback, Evidence checks and the three input modes;
4. input-native is consistently marked Preview / Experimental on all relevant surfaces;
5. multimodal visual failures can retain the native result, and appear in Tasks and the workspace as partially unavailable rather than an overall failure;
6. Tasks supports continuing in the background, recovery after restart, specific failure domains, retry, and global completion/failure notifications;
7. History organizes Runs pending analysis at the top, and organizes other Runs and Analyses separately below; unselected Runs do not enter Tasks, are not merged and are not auto-deleted, failures do not masquerade as empty, and comparability fails closed;
8. The Analysis workspace fully provides the three views Diagnosis, Video and Data with stable linked positioning; the user can play the local video segment corresponding to an EvidenceSegment; family support status clearly distinguishes formally available, descriptive, unavailable and outcome-only;
9. Coach exists as an app-level persistent sidebar, with context visible/removable before sending; default context/tool results use only bounded L1-L3, and L0 raw/video/path/raw CSV/protobuf/private parser/unknown fields and sensitive local data are excluded; it auto-expands once when the first Analysis completes and the Provider is ready;
10. Onboarding and Settings share the Provider capability/status/secret boundary; the secondary text for skipping Provider clearly states there will be no Coach; Settings clearly separates Provider, Profile, Theme, automatic capture, Raw Input and Storage/ownership, and shows per-category usage and user manual management;
11. Desktop/Web use the same IA and visual language, and are each validated through real capability paths;
12. The full state matrix has visible, actionable implementations on the main pages that do not confuse Empty/Error/Partial;
13. System, Light and Dark use the same semantic token set and component structure, conforming to the visual contract and the design system review gate;
14. The wide, medium and extra-narrow Coach forms, keyboard flows, focus, live states, and video and chart alternative information pass accessibility review;
15. Deleting a terminal Analysis does not delete Run-owned traces, automatic MP4s, user source files or Coach history; after the user manually removes Run-owned evidence, invalidated references are displayed correctly;
16. Benchmark does not appear in the v1 formal UI or the default Coach context;
17. Key real Browser and Desktop/Tauri journeys, the main empty/failure states and screenshot baselines are validated;
18. The formal frontend establishes a single executable token/theme entry point, with the current actual path and validation results recorded in the design system and progress documents.

If any item is not met, it should be recorded as an implementation gap; this document must not be modified to accommodate unfinished code.

## 17. Non-Goals

This document does not authorize or define:

- Benchmark, leaderboard, online providers, Steam identity and external ranking;
- Promoting the input-native Preview to a stable formal capability;
- New flick segmentation, fair metric, CV, alignment or Coach reasoning algorithms;
- AnalysisResult, Evidence, artifact, database, migration, queue, retry or Provider credential/auth schemas;
- Backend interfaces, frontend frameworks, code directories, component implementations, specific CSS, animation parameters or token values;
- Restoring the visual and component structure of the current prototype or the deleted old UI;
- Marketing website, native mobile app, community, knowledge base or top-level product pages not confirmed by the PRD;
- General-purpose AI assistant, arbitrary file attachments, image generation, model selector, prompt marketplace or unbounded networking/system permissions;
- Automatic retention, silent cleanup, remote backup, deleting the oldest Run or one-click wipe; manual management of Run-owned evidence is implemented only within the minimal boundary of the active automatic capture spec;
- Aiming Cookie product accounts, login, registration, authentication servers, payment, plans or checkout pages;
- Work tasks, Allowed files, execution order, timelines or release schedules.
