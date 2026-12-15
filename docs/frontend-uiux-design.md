# Aiming Cookie Frontend and UI/UX Design

> **Status: active product design contract.** This document freezes the confirmed desktop app skeleton, page relationships and the Coach-first main workspace; the unfrozen content listed in Section 8 does not constitute implementation authorization.
>
> **Boundary:** This document expands on [`PRD.md`](PRD.md) and must not rewrite the product scope. For visual direction see [`../DESIGN-cursor.md`](../DESIGN-cursor.md), for token/component implementation see [`design-system.md`](design-system.md), and for current completion status see [`PROGRESS.md`](PROGRESS.md). The old IA and persistent-Coach specs are retired; if historical material conflicts with this document, the PRD and this document prevail.
>
> **Not included:** concrete visual values, component library, code structure, billing quotas, backend schema and work steps. This document itself does not authorize coding; implementation proceeds according to the current task, upstream contracts, code and tests.
>
> **Complete Coach data boundary:** For the complete Coach's aim-family scope, evidence tiering and subsequent Gates, refer to [`archive/superpowers/specs/2026-07-20-complete-coach-analysis-context-design.md`](archive/superpowers/specs/2026-07-20-complete-coach-analysis-context-design.md). This document only specifies its frontend visibility and must not describe family Gates that have not yet passed as currently implemented capabilities.

> **2026-08-10 IA sync:** Coach is the default main workspace; `/` is the Coach home page and `/s?sessionId=<id>` is a specific session; the left Session rail is the only primary navigation, and the only user-visible top-level consumption surfaces are Coach, History and Settings. Tasks and the standalone Analysis page are retired, and old URLs only redirect to History; Analysis data objects and reusable data/video components are retained as internal capabilities. The minimum desktop content width is `1180px`, and no second layout is maintained for narrower windows; the maximum width of History consumption content is `580px` and Settings is `1040px`, both centered. Text about the old sidebar and standalone report page is kept only as a record of decision evolution and must not be used to restore those pages.
>
> **Current implementation boundary:** The current frontend implementation is the source of truth for actual capabilities and runtime behavior; if it conflicts with this document, record it as an implementation gap and resolve it per the PRD — neither side may silently override the other. Retired pages and the old prototype are kept only as historical reference.

## 1. Product Interface Premises

- Web frontend technologies can currently be used for rapid development and validation.
- What is ultimately delivered to users is a **local desktop application**, not a website.
- The interface is therefore designed as a desktop app: using mental models such as an app toolbar, main workspace, local file selection, background analysis status and desktop window adaptation.
- The Desktop main path is not an upload form: once the user explicitly enables it, the app automatically captures Raw Input and a bounded replay buffer of only the KovaaK window within the KovaaK process gate, and generates an independent Run after the fact once Stats / Performance arrive; after the user switches back to the app, they select a Run and start Analysis.
- The marketing landing page is independent of the app; website navigation habits must not be applied directly to the app.
- **The Logo is used only for brand display; it is not clickable and does not serve as navigation back to the home page or landing page.**
- A local app does not mean a fully offline app; Coach can directly use the Provider or local model chosen by the user, and online surfaces such as Landing/release are separate from the local product. The product provides no Aiming Cookie account, login or authentication server.

### 1.1 Core User Mental Model

The frontend consistently uses the following mental model to organize pages and copy:

```text
              Aiming Coach
     See ↕ Explain ↕ Act ↕ Retest
Run → Evidence → Analysis → Training → Retest
```

- **Coach** is the product core and long-term relationship layer, responsible for turning objective evidence into explanations, targeted training, product actions and retests; the full launch target covers static clicking, dynamic clicking, continuous tracking and target switching; families that have not passed the corresponding ScenarioProfile/analyzer/quality Gate must be shown as unavailable or outcome-only, and movement aiming presents only outcome-only observations when player movement telemetry is missing, without generating mechanical diagnoses; it is not an add-on chat box after analysis ends, nor does it mean all settings are done through chat;
- **Run** is one identifiable real training record and the ownership entry point for sources such as Stats, Performance, Raw Input and MP4;
- **Evidence** represents which evidence this training session actually has, its quality and which conclusions it can support; it is not the same as "the file already exists";
- **Analysis** is the diagnostic result generated from the evidence available at the time, and must retain the input mode, source scope, limitations and failure status;
- **Training / Retest** is the closed loop in which Coach gives training methods, explains the expected changes and verifies them in subsequent Runs;
- **History** is the organizing layer for finding Runs, Analyses and long-term changes; it is not a new data owner, and it does not force comparisons between records with different evidence capabilities.

The interface must not require users to first understand the capture pipeline, file structure or internal object relationships. Every page should answer: which training session this is, what evidence exists, what can be done now, where the conclusions come from, and what the next step is.

## 2. Overall Interface Skeleton

The main form of Aiming Cookie is: **left Session rail (with the Logo brand row at the top) + right main workspace**. A Coach session additionally has a 44px status top bar above the conversation area (status dot, session title, discussion bar slot); the empty-conversation home page does not render this top bar.

```text
┌───────────────┬──────────────────────────────────────────┐
│ Logo (static) │ Coach session top bar 44px               │
│ Brand row     │ ● Status dot  Session title  Discussion slot│
├───────────────┼──────────────────────────────────────────┤
│ Session rail  │ Coach main workspace (chat/context/actions)│
│ New / Search  │                                          │
│ Session list  │ When video is open: video area + chat area│
│ History       │                                          │
│ Settings      │                                          │
└───────────────┴──────────────────────────────────────────┘
```

- The left Session rail is the main body of app navigation, not a website navbar; the Coach session top bar is only a session status bar.
- The main workspace is Coach; Coach must no longer be demoted to an optional chat layer on the right.
- The left Session rail is the only primary navigation; History, Settings, search and session management are all entered from the rail.
- The Coach session top bar provides no Coach toggle, History, Tasks or new-analysis entry; it only shows the status dot, session title and discussion bar slot; the empty-conversation home page does not render the top bar.
- Page switching must not clear the Coach session; the rail only carries session navigation, not a separate conversation data layer.
- The Logo belongs to the brand row at the top of the Session rail; it is static, not clickable and does not serve navigation; there is no full-width top bar for capture status, analysis indicators or Provider status.

```text
Session rail brand row: Logo (not clickable) | App name
Coach session top bar 44px: Status dot | Session title | Discussion bar slot
```

- "New conversation" only creates a draft in the Session rail; the Session is persisted only after the first message succeeds; analysis is no longer the primary action in the top bar.
- The product has no account menu; Settings is entered from the bottom of the Session rail. Current session and analysis status are placed in the main workspace, not stuffed into the navigation bar.
- Do not add unconfirmed top-level sections such as "Training", Dashboard, Community or knowledge base.

## 3. Pages and Information Architecture

```text
Launch app (no product account or login required)
├─ First-run onboarding not completed → activate Coach / Provider onboarding
├─ Onboarding completed → `/` Coach main workspace
└─ Enter existing session → `/s/:sessionId`; History is entered from the bottom of the left Session rail

Provider onboarding
├─ Explain Coach value, third-party costs and data boundaries
├─ Main path: choose Provider → unauthenticated direct connection / API key / OAuth or device-code / local model / verified custom Provider
├─ Test connection and establish Coach-ready state
└─ While Provider is not completed, stay in onboarding; do not enter Provider-less Coach analysis

Coach main workspace `/`
├─ Empty state / draft: suggested questions and entry points for currently available evidence
├─ Session is created after the first message succeeds
└─ Analysis and training actions are presented as conversation, status cards and clickable references

Coach specific session `/s/:sessionId`
├─ Selected from the left Session rail
├─ Restore session, draft and context
└─ Temporarily open the video area during video walkthroughs, without creating another session

History
├─ Runs pending analysis → select one to start analysis
├─ Training records (KovaaKRun) → view sources and storage status
└─ Analysis records → view safe summary on this page / select to hand off to Coach

Analysis content in Coach messages
├─ Metric card: a few key data points with plain-language explanations
├─ Timeline card: bounded event distribution and positioning
└─ Evidence card: opens the central video walkthrough area when needed

Standalone feature pages
├─ First-run onboarding
└─ Settings
```

### 3.1 First Launch and Provider Onboarding

First launch uses a standalone, resumable structured onboarding; it does not require Aiming Cookie registration or login, and does not disguise credential configuration as a chat task.

The fixed main flow is:

```text
Understand Coach value and boundaries → choose Provider connection method → authenticate / test → Coach Ready
                                           └→ If not completed, stay in onboarding; connection can be resumed
```

Onboarding must:

- Before connecting, explain that Aiming Cookie is open source and free, that third-party Providers may charge, and the connection boundaries;
- Concretely explain that connecting provides plain-language explanations, targeted training, a long-term profile, product actions and retests, rather than just saying "unlock AI";
- Explain that what is sent to the Provider is user-visible structured diagnostic context, and that raw Raw Input traces, absolute paths and secrets are not sent by default;
- Dynamically display the complete pinned Pi built-in provider/model catalog without a separate frontend allow-list; use options aimed at ordinary users to express unauthenticated direct connection, API key, optional OAuth/device-code, local models and advanced custom Providers, with each Provider showing only the methods that its capability API actually supports and that have completed product wiring;
- Use structured controls for API key, OAuth/device-code and connection testing; users must never be made to paste credentials into the Coach conversation;
- Save progress, allow recovery from failure and continuing later; while Provider is not completed, do not enter Provider-less Coach analysis;
- After a successful connection, enter the Coach main workspace, where the conversation guides detecting KovaaK data and completing the first analysis;
- Subsequent launches enter the Coach home page or a specific session, preserving session and draft state.

Division of labor between the marketing Landing page and in-app onboarding:

- The Landing page explains, before download, the value of Coach, Provider costs, data boundaries and the local fallback;
- The demo MP4 first shows "training → diagnosis → Coach explanation → targeted training → retest", and only then teaches Provider connection;
- The MP4 must come with subtitles, written steps and updatable error-recovery instructions; it must not be the only documentation and must never show real credentials;
- Actual Provider authentication and credential entry happen only inside the app; the Landing page does not collect secrets.

### 3.2 Run / Analysis Context in Coach

Run selection, Evidence checks and Analysis status are handled through conversation, cards and references within the Coach main workspace, no longer relying on standalone `/analyze` or `/tasks` pages. The fixed main flow is:

```text
Wait for / complete automatic capture → confirm single run or pick one of multiple runs → check Evidence → Coach starts Analysis
                                                └→ Missing-source card and recoverable next step
```

The Coach main workspace provides the following information as needed:

- Automatic capture status: shows Not enabled / Standby / Capturing / Organizing / Complete / Failed, and explains that the app does not listen for Challenge start/end in real time, but instead slices the Run after the fact once Stats / Performance arrive;
- Run selection: shows scenario, time, Stats / Performance / Raw / MP4 availability and whether an analysis already exists; when only one analyzable Run exists this time it is selected by default; when there are two or more, the user is required to explicitly select one;
- Automatic recording: on the main path the app maintains a bounded replay buffer of the KovaaK window only, and generates an MP4 per Run after Stats / Performance arrive; the user does not need to record the screen manually. Manually selecting an MP4 is only a fallback or an explicit supplementary source;
- Raw Input status: on Windows shows Not enabled / Standby / Capturing / Linked / Unavailable / Error; first-time enablement uses an explicit opt-in rather than an ordinary, ambiguous toggle;
- Summary of settings for this analysis: shows the current `cm/360` and FOV as needed; the edit entry point goes to Settings;
- Historical input mode serves only as a provenance summary, not as a mode the current user can select;
- File/evidence check results: separately describe the status of Run, Raw Input, Performance, Stats, MP4 and time alignment;
- Coach automatically selects the highest valid evidence level among `multimodal > input_native > video_fallback`; the user does not select a mode. A Run for which none of the three paths is usable does not enter regular History; Coach explains the failure and the remediation actions.

When a file has a problem, the error is shown right next to the corresponding source or Coach status card, rather than being pushed to the background and surfaced only later.

#### 3.2.1 Internal Compatibility Boundary of Analysis

AnalysisResult, historical input mode, metric projections, EvidenceSegment and the video player are retained as internal data and reusable components. Retiring the standalone Analysis page does not mean deleting these capabilities, nor does it allow Analysis results to be spliced directly into the model's body text.

- The backend generates bounded card hints only from recognized Analysis tools that have executed successfully and from valid owner-scoped Analysis references saved at message send time; the model body text cannot define custom chart JSON;
- The frontend reads metrics, timelines and video status through existing safe projections; cards must not expose raw tool results, traces, absolute paths or secrets;
- Deleted or unavailable Analysis references fail closed; no fabricated empty cards are shown;
- Historical modes and old results remain readable, but the user-visible mode selector, Tasks page or standalone Analysis page are not restored.

#### 3.2.2 Evidence Status and Availability

Stats, Performance, Raw Input and MP4 must each display three layers of information:

1. **Whether it exists**: found, not added, missing, not supported on the current platform;
2. **Whether it is usable**: usable, partially usable, invalid, source inaccessible, insufficient quality, alignment failed;
3. **What it can support**: usable for the current analysis, provides event anchors only, provides visual enhancement only, cannot yet be used for conclusions.

User-visible statuses must cover at least:

| Evidence status | UI meaning | Required next step |
|---|---|---|
| Usable | Source is complete and meets the current purpose | Explain which analysis capabilities it will support |
| Partially usable | Only partial coverage or only some fields are trustworthy | Explain the affected conclusions; allow the parts that still hold to proceed |
| Missing | This source is absent this time | Provide entry points to add the source, select another Run or switch to a feasible mode |
| Platform not supported | The current environment cannot provide this source | Use a neutral explanation and let Coach automatically select an evidence level that is still valid |
| Source unavailable | Previously existed, but is currently inaccessible | Keep the stable reference and historical status; provide entry points to relocate, re-add or retry |
| Invalid or insufficient quality | Source exists but does not meet the requirements of this analysis | Explain the specific impact; do not display it as "completed evidence" |
| Alignment failed | Multiple sources cannot be reliably mapped to the same training time range | Forbidden to use the unaligned parts to generate cross-source conclusions; in multimodal, keep the native results that stand on their own |

Evidence is not summarized with a single red/green status. Status presentation must include text, scope of impact and next step together, and must not rely solely on color or icons.

After Analysis is started, its status stays in the Coach conversation and History records; no standalone Tasks page or blank report is created:

- After the analysis task is created, the user may leave the current page; the analysis keeps running in the background;
- Coach status cards and History records show running, complete and failed, and provide entry points to retry or return to the related record;
- After the analysis completes, a global toast or low-disruption status reminder may be used; page navigation is not forced;
- A percentage is shown only when a trustworthy real percentage exists; otherwise, understandable task stages are shown:

```text
Prepare training records → Align input events → Compute kinematics → Optionally analyze video → Generate diagnosis
```

- Failure messages must distinguish Run discovery, Raw Input, source files, input alignment, local kinematics, video analysis, Provider LLM and Coach runtime, and must not show only a generic "Analysis failed";
- Provide a retry entry point on failure; running and queued Analyses cannot be deleted.
- A `pending_analysis` Run is not an Analysis status; it stays only in History until the user hands it to Coach.

### 3.3 History

History uses a single page to hold pending training runs, other training records and analysis records; the main content is centered within the available area with a `580px` max width. It is not a standalone report page, and does not stretch data and charts horizontally to fill the screen.

History is always organized in the following order:

1. **Pending training runs**: Runs that meet the minimum analysis conditions and do not yet have an Analysis created; a single one can be confirmed directly, multiple ones require selecting one first;
2. **Training records**: other Runs such as analyzed, evidence incomplete, source unavailable;
3. **Analysis records**: queued, running, done, failed and retry attempt.

Runs not selected by the user remain only in "Pending training runs"; they do not enter a task center, are not automatically merged and are not automatically deleted.

The training records section must display:

- Date, scenario and the user-readable identity corresponding to the stable source key;
- Availability of Stats, Performance, Raw Input trace, automatic MP4 and source files;
- Pending analysis / evidence incomplete / analyzing / analyzed / source unavailable;
- Primary actions such as "Let Coach analyze", "View Run" and "View storage usage";
- When Raw Input is not enabled or the platform does not support it, use a neutral explanation; do not describe the fallback as a fault.

Long-term trend rules:

- Show only changes that are comparable across multiple analyses; a small set of safe summaries for a single analysis opens on demand in History, while detailed metrics and charts are emitted by Coach when needed for an explanation;
- The first version highlights only a few core metrics and a one-sentence summary of recent changes; no complex Dashboard is built;
- With only one record, prompt that trends will be generated after more analyses are completed; with no records, do not show an empty chart and instead guide the user directly to start the first analysis.

Analysis records use a list that facilitates vertical comparison rather than a masonry card layout. Each record must display:

- Date, scenario and task status;
- Summary of input mode and evidence provenance;
- For completed records, the diagnosis type and the single most important conclusion;
- For running records, the current stage;
- For failed records, the explicit failure reason and a retry entry point.

Analysis records offer "View summary" and, after selection, "Hand to Coach", without navigating to a standalone Analysis page; training Runs open the Run inspector or are handed to Coach. Low-frequency actions such as delete are tucked into a secondary menu. In-progress and queued Analyses cannot be deleted; Run metadata, Run-owned Raw/MP4, and user source files must use distinct copy and confirmations. The first version does not pre-emptively stack up complex filtering and sorting; add them only once record volume proves the need.

Before implementation, ensure the history list data contract can provide the scenario name, the most important conclusion, and the current task stage; if the current API lacks them, the implementation plan must explicitly fill the gap, and the frontend must not guess.

#### 3.3.1 Run inspector

Run details are an inspector of the training record and source status, not a miniature analysis report. It must present the following layers:

1. **Training identity**: scenario, time of occurrence, a user-readable representation of the stable source key, and the current Run status;
2. **Evidence sources**: Stats, Performance, Raw Input, and MP4 each show presence, availability, quality, coverage, and alignment result;
3. **Analysis capability**: the evidence level Coach automatically selected, missing sources, and the conclusions that level can and cannot produce;
4. **Related Analyses**: existing, in-progress, failed, and retryable Analyses; re-analysis must not be misrepresented as overwriting old results;
5. **Primary actions**: start analysis, handle unavailable sources, view existing analyses, go to Storage to manage Run-owned evidence; manually adding/replacing an MP4 appears only on fallback or repair paths allowed by the contract.

The Run inspector does not show absolute paths, raw traces, or internal identifiers. Users see only the necessary file names, stable references, understandable status, and impact; when a local source needs to be relocated, use an explicit file selection action, and do not expose the local directory structure as product information.

#### 3.3.2 KovaaK score boundary

v1 only provides score sync for one reviewed set of KovaaK training items, and does not build a standalone Benchmark page, leaderboard browsing, social comparison, or a generic provider. On the user side it is only called "KovaaK scores" or "training item scores", without highlighting external authors, course codenames, or stage systems.

- Onboarding and Settings provide the same Steam Profile URL input, also accepting a 17-digit ID, with a purpose explanation, explicit consent, saving the locally connected account, manual sync, and latest result status; it must not imply this is an Aiming Cookie account, and must not echo back the full URL/ID;
- The settings status area shows the last successful sync time, overall completion, whether a usable snapshot currently exists, and that the last successful data is retained after a failure; it must not show internal APIs, request URLs, external course branding, or Provider payloads;
- The first round only requires a minimal score view: by default it shows completion and the item list, course categories are used for lightweight grouping, and subcategories appear only on item rows as a de-emphasized "training focus", without adding new Tabs, navigation, or terminology the user must learn. The view shows item name, high score, item tier, and incomplete status; it does not enter History long-term trends, nor does it present a single score change as a training effect;
- Coach may read the de-identified score summary to decide which item to check first; other Profiles the user sends ad hoc may only be queried for that one request and are not saved. Coach must not display or paraphrase a Steam ID, and must not derive reading, tension, grip, peripheral, or other causal judgments directly from low scores.

### 3.4 Coach message cards and video explanation workspace

Users do not consume standalone "Diagnostics / Video / Data" pages. Coach first explains the issue in plain language, and only attaches the following deterministic content when the explanation needs it:

1. **Metric card**: shows at most a small number of key metrics, units, and safe summaries supporting the current explanation;
2. **Timeline card**: shows a bounded event distribution and locatable ranges, with a text alternative;
3. **Evidence card**: cites observations from the safe projection, and offers "View in video" only when a controlled local video is available.

Cards belong to the corresponding Coach message; they are not new navigation, nested pages, or an arbitrary JSON renderer. When no usable projection exists, the entire card fails closed; model body text must never be parsed into cards, and paths, raw traces, private payloads, or unknown fields must never be shown.

By default, with no video, the Coach conversation column is centered at a readable maximum width and does not stretch indefinitely in fullscreen. After an evidence card is opened, the workspace becomes:

```text
Session rail | Central video explanation area | Right-side Coach conversation
```

After the video is closed, it returns to the single-column centered conversation; switching or closing the video must not clear the session. The video area reuses the existing controlled media protocol, player, and EvidenceSegment, and does not introduce arbitrary URLs, paths, or new video access rules.

### 3.5 Auto capture, Raw Input, and status

Auto capture is the primary Desktop path; Raw Input and the window replay buffer must be presented with explicit authorization, visible status, and partial failure:

- The settings page shows platform support status, the auto capture toggle, Raw Input authorization, window recording scope, an explanation that a 300-second transient buffer is maintained only while the KovaaK process is running, and that data is stored only locally;
- First-time enablement on Windows must use an explanatory confirmation and is a hard gate for completing onboarding; if authorization is declined, the main workspace cannot be entered.
- The initial release only supports Windows Desktop auto capture; the browser preview and non-Windows platforms do not offer a completable onboarding.
- The auto replay buffer only captures the KovaaK window, not the full desktop, other application windows, or system notifications;
- While running, show standby / capturing / processing / complete / failed status without continually disturbing the user; the optional tray/floating status must not steal focus and can be turned off in Settings;
- Whether the Raw Input trace exists, whether it has been aligned with the Run, and whether it is usable for this analysis must be visible in the Run inspector, History summary, or Coach safe projection;
- Whether the auto MP4 exists, whether window clipping is complete, and whether it is aligned with Raw/Stats/Performance must each be visible separately; when Raw or the recording fails on its own, keep any mode that still meets minimum conditions;
- Raw Input data is not sent as Coach context; if explanation is needed, only contract-permitted L1-L3 structured facts, derived evidence, or stable EvidenceSegment references may be cited, and Raw traces or samples must not be sent;
- Run metadata, Raw trace, auto MP4, and original Stats / Performance files must each state their ownership and deletion impact; a single "Delete training record" button must not mask different lifecycles.

### 3.6 LLM Provider and authentication settings

Providers have two UI layers: first-time onboarding provides the minimal success path, and Settings provides full management. Both reuse the same capability API, status, and security components, and do not depend on an Aiming Cookie account, developer environment variables, or hidden configuration.

The Provider list shows at least:

- provider name, authentication method, current model;
- `Not configured / Available / Testing / Connection failed / Disabled`; only for Providers requiring authentication, add `Authentication required / Authentication expired / Re-authentication required`;
- credential source, e.g. API key, OAuth, environment variable, or local service; the list shows only the source and a trailing mask;
- whether it is currently the Coach default provider;
- the most recent connection test result and time.

User actions include:

- adding a provider/model from the full pinned Pi built-in catalog, or creating a custom OpenAI-compatible provider;
- entering or replacing an API key;
- using browser OAuth or device-code authentication only when the provider requires and supports it and the product has wired it up;
- selecting a model, refreshing the dynamic model list, testing the connection;
- setting as current default, disabling, re-authenticating, revoking authorization, or removing the credential;
- local providers can enter a base URL and model, but it must be made clear that it is served by the user's own local service.

Interaction boundaries:

- API key input is masked by default; after saving, the user may view the full value via an explicit action (clicking the eye); the API key is stored in plaintext in a local config file (single-user desktop product, the security boundary is the local machine); the user may replace or delete it at any time;
- OAuth/device-code authentication shows waiting-for-browser or device code, cancel, timeout, success, and re-authentication-required states;
- Provider profiles and credentials are deleted separately; before removing a profile, state whether the credential will also be removed;
- When no Provider is configured, the Coach entry serves only as an activation entry that can resume first-time onboarding or open Provider Settings; at that point no Coach conversation, explanations, long-term profile, training plan, or product commands are offered, and no upgrade, subscription, quota wall, or product login is shown;
- Deterministic diagnostics, History, and local analysis do not depend on the LLM provider; a provider failure must not cause these pages to fail;
- The chat input area offers a model menu within the current Provider (at the bottom of the composer, opening upward): switching updates the model_id of the global default profile and persists it, and Settings reflects it; switching Provider is still done only in Settings. The menu renders when the profile is a built-in Provider whose fixed catalog offers at least two models; for a custom Provider it renders as soon as at least one model is discovered (with a single model it still shows the current model name). When the current model declares reasoning support, a separate "Thinking effort" menu is also rendered (Default/Off/Minimal/Low/Medium/High); adjustments likewise apply only to the next reply and are written back to the default profile.

### 3.7 Background Analysis Status

The product does not provide a standalone Tasks page. Background Analysis status is jointly carried by the Coach status card, History records and low-interruption global notifications:

- Show queued, running, completed, failed and retryable analysis tasks;
- Show the current stage, rather than fabricating a percentage when no trustworthy progress is available;
- Allow users to leave the current session and still find the corresponding Analysis in History;
- On completion, Coach explains it or the user views a safe summary in History; on failure, provide an explanation matching the failure type and a retry;
- Restore the status of still-existing tasks after an app restart or page switch;
- Use a global badge and low-interruption notifications to signal completion or failure, without forcibly taking over the current page;
- Queued and running tasks cannot be deleted; a retry must produce a traceable new attempt and must never silently overwrite the failure history.

The main stages of background Analysis continue to be:

```text
Prepare training record → Align input events → Compute kinematics → Optional video analysis → Generate diagnosis
```

A stage may only appear when real capability supports it, and must comply with the current Analysis source Gate; the frontend must never invent fallback paths on its own based on historical modes.

### 3.8 UX Boundaries for Ownership, Deletion and Retention

Analysis, Run, Raw Input trace, automatic Run-owned MP4, user Stats / Performance and manual fallback managed copy each have independent lifecycles. When the user initiates from the manual UI, the interface must first explain "what will be deleted, what will be kept, and which references will become invalid" before allowing confirmation; when the user has already explicitly and unambiguously specified the same registered deletion operation in the current Coach message, that message constitutes authorization and no second confirmation is added:

| Object | User-visible ownership | UX boundary when deleting or removing |
|---|---|---|
| Analysis | A diagnosis generated from fixed evidence | Affects only that Analysis and its own outputs; does not cascade-delete the Run, trace or user source files. Coach history messages are kept, and related references show as deleted or unavailable |
| Run metadata | The organizing entry point for one training record | Deleting a training record = cascade-deleting all artifacts of that Run: the automatic MP4, Raw trace and associated Analysis artifacts (including orphaned analysis artifacts) are removed together; an active Analysis still refuses (wait until it completes or fails); the confirmation UI must state the cascade deletion scope, and a notification confirms on completion |
| Raw Input trace | Evidence captured locally and associated with a Run | Managed separately from the toggle, Run metadata and Analysis; removed via cascade with Run deletion, and can also be removed independently in Storage (a separate action with explicit confirmation). Turning off capture should not be described by the interface as having already deleted historical traces |
| User Stats / Performance | Original sources owned by the user | Aiming Cookie does not automatically delete user source files; when removing a reference from the app or deleting a Run, it must clearly state that the original files are still kept |
| Automatic MP4 | Run-owned local managed evidence | Not deleted along with Analysis; removed via cascade with Run deletion, and can also be removed independently in Storage; after deletion, playback and visual references become unavailable |
| Manual MP4 managed copy | A local copy managed for fallback Analysis | Explained separately from the user's original recording; deleting the managed copy is not the same as deleting the user's original file; after deletion, visual evidence and playback depending on it become unavailable |

The first version does not provide a vague "clear all data with one click", nor does it automatically delete the oldest Runs. Storage shows total usage as well as categorized usage for Run recordings, Raw trace, Analysis artifacts and incomplete capture data; the user can remove the automatic MP4, Raw trace or incomplete capture data per Run, and before manual UI confirmation or a Coach-initiated proposal, the impact on future Analysis modes, playback and existing references must be explained; registered deletion operations already explicitly specified in the current Coach message are not confirmed again. Run metadata, Analysis records and the user's original Stats / Performance files are kept. Exact transactions and recovery are frozen by a later implementation plan.

There are two legitimate cleanup paths for Analysis artifacts (signed off by Diandian on 2026-10-11, filling a previous gap in this section): **cascade with Run deletion** (see the Run metadata row in the table above) and **automatic cleanup by total-size cap** — the analysis artifacts directory has a default total usage cap of 10GB, and when exceeded, deletion starts from the oldest analysis artifacts; the cap can be adjusted or disabled entirely in settings, and each automatic cleanup writes a log (what was deleted, how much was freed) and leaves a visible trace in settings. Cap-based automatic cleanup only deletes Analysis artifacts (including orphaned analysis artifacts without records; in-progress analyses are never touched), and never silently clears Run recordings or Raw traces — those are user evidence and can only be removed by an explicit manual deletion action by the user.

## 4. Coach Main Workspace and Session Rail

"Coach is globally present" means the relationship and session state can persist across appropriate pages; the current form is the Coach main workspace, not a collapsible right-side sidebar.

### 4.0 OpenDesign Coach-first Layout Supersession Note

The following context, citation, confirmation and error-recovery rules remain in effect, but earlier layout and entry-point descriptions about "opening/collapsing the right sidebar", "the toolbar Coach toggle" and "a single main session" have been superseded by Sections 2-3 of this contract. The implementation must use:

- `/` as the Coach home page, and `/s/:sessionId` as a specific session;
- The left Session rail as the only primary navigation, with History and Settings at the bottom of the rail;
- The top of the left Session rail is a static Logo brand row; a Coach session has a 44px status top bar above the conversation area, showing only the status dot, session title and discussion-bar slot, and it is not rendered on the empty-conversation home page; there is no full-width top bar for capture status, analysis indicators or Provider status;
- The default form is the rail + centered Coach conversation, with a video area added only when video is turned on; the Tauri minimum content width is `1180px`, and no separate product layout is maintained for narrower windows.

### 4.1 Basic Form and Session Entry

The historical design used **a single persistent main session**; the current design uses Coach sessions manageable from the rail:

- Sessions are grouped by scenario and support search, archiving and soft deletion;
- When the user switches pages or analysis records, the main session does not disappear;
- Page switches or route hiding do not end the session, nor lose drafts or the current context;
- The user can "start a new topic", clearing the current temporary topic summary and focus context, but without deleting the reviewable chat history and long-term user profile;
- Overly long conversations are automatically compacted in the background; the user does not need to manage the model context window by creating new sessions.

There are two main ways to enter a Coach session:

1. The user selects or creates a draft session from the left Session rail;
2. The user clicks a contextual action near content, such as "Ask Coach" or "Discuss in depth with Coach", which navigates to the same session.

Confirmed rules:

- The Coach main workspace is visible by default; when no Provider is configured, it shows a restricted empty state for connecting a Provider, rather than turning Coach into an activated right-side sidebar;
- When an analysis is complete and a Provider is available, Coach can give explanations and deterministic cards in the current or a related session;
- Onboarding and Provider Settings use structured interfaces and do not show an empty Coach conversation;
- The Session rail has a fixed width and currently has no collapse entry;
- The video area opens or closes when needed; after closing, the conversation column again fills the area to the right of the rail;
- When switching between pages that support Coach, session, draft and context state are preserved;
- The Session rail uses a stable desktop width; without video, the Coach conversation stays centered at a maximum width, and with video open, the right-side conversation keeps a readable constrained width;
- The product supports normal desktop windows of `1180px` and above as well as maximized/fullscreen, and does not commit to the `<1180px` browser test form as a product mode.

### 4.2 Top Status and Current Context

The top of the Coach conversation must show:

- The current connection or reply status, e.g., available, replying, offline;
- The analysis currently being viewed;
- Entry points for low-frequency actions such as "Start a new topic".

The top bar does not show the Coach name (signed off by Diandian on 2026-09-13: the session title and status dot already serve this role, so no name element is added).

Coach must let the user understand "what it is looking at right now". The currently visible context is divided into two layers:

1. **Analysis context**: the current analysis record;
2. **Focus context**: a specific diagnostic issue, video timestamp, Flick, metric or chart data point.

For example:

```text
Current analysis: 1wall 6targets small · July 12
Current focus: video 01:24 · Flick #37
```

Rules:

- Entering Coach from the Session rail: only carries the current page or current analysis, and does not automatically select specific content;
- Opening from "Ask Coach": automatically brings in the specific content the user just clicked;
- The same context must not be attached repeatedly due to repeated clicks;
- Before sending, the user can see and remove the context carried this time;
- Each message records the context it actually used; subsequent page switches must not rewrite the references of old messages;
- When switching analyses, clearly indicate that the context has changed; two analyses must never be silently mixed;
- Coach may reference past analyses, but must label the date or analysis record;
- Coach may reference the Run's scenario, Stats / Performance normalized facts, generated deterministic metrics and stable EvidenceSegment references; L0 raw carriers (Raw trace, MP4, raw CSV / protobuf, paths, private parser objects and unknown fields) do not enter the context because of user selection;
- After an analysis is deleted, historical messages are retained, but the original references are shown as unavailable.

### 4.3 Boundary between conversation context and accurate records

Coach by default uses bounded, versioned, typed L1-L3 context/tool results: L1 is allow-listed normalized Stats/Performance Run facts and outcome records, L2 is MetricRecord, distributions, EvidenceSegment, SignalWindow and comparable results, and L3 is diagnoses, mechanism boundaries, knowledge, prescriptions, profile, plans and retests. L1 may retain complete known-safe fields within budget; L2/L3 are summarized by default and drilled into only via restricted queries. They must carry provenance, completeness, quality, coverage, alignment and limitation, and the causal wording of answers must not exceed these boundaries.

Before sending, the user can view and remove references such as the current Analysis, issue, metric, timestamp/range, EvidenceSegment or comparison records; this is not a separate per-Run consent Gate. When the user has already selected a Provider, contract-permitted L1-L3 data may be sent as ordinary Coach turn data; without a Provider, deterministic Analysis/History and this local structured evidence remain usable.

Long-term conversation and long-term user records are two separate mechanisms:

- **Conversation compaction** is only responsible for keeping the chat coherent, organizing earlier conversation into a temporary summary;
- **The progressive Markdown user repository** is responsible for storing long-term textual information that must be recalled accurately;
- The full chat history remains reviewable; compaction only changes the content sent to the model on each turn;
- When Coach needs to accurately answer about historical goals, constraints, subjective feedback or established long-term understanding, it should read the corresponding user records and must not rely on guessing from the conversation summary alone;
- The first version by default reads on demand via the home index, category guides, directory navigation and necessary full-text search, and does not use RAG as the basic recall mechanism.

The progressive reading principle is:

```text
User home / master index → corresponding category → specific Markdown record → trace back to source records when necessary
```

The user records actually referenced this time should be displayed in a low-distraction way in the corresponding reply, for example:

```text
Referenced this time: current performance profile · training goals · July 12 analysis record
```

The Coach main workspace does not embed a full file manager; full viewing, editing and management of user records should be handled by a separate interface. The specific directory structure, file schema, update strategy and storage implementation will be frozen by the subsequent user information architecture document and implementation plan.

> Implementation note (2026-09-13): Structured basic information (games/experience/self_assessment/goal/steam_profile_url) is currently carried by the allow-listed JSON `config/user-profile.json` (a structured file is an implementation form permitted by this section), written via conversation by the first-launch "Intro Session" session and read by subsequent sessions; the progressive Markdown user repository remains the future evolution direction, and the schema freeze document will be supplemented separately. See PRD §6.1.1.

### 4.4 Message types and answer structure

The first version needs only six message types:

1. User message;
2. Coach text answer;
3. Content reference: timestamp, metric, diagnosis or prescription;
4. Tool status: reading, locating, comparing or analyzing;
5. Action confirmation;
6. Error and recovery prompt.

Do not create lots of complex cards just to appear "Agent-like". Coach answers by default follow:

```text
Conclusion
→ Describe the observed movement phenomenon in plain language
→ Reference this Flick / metric / historical change
→ Distinguish measured facts, rule-based diagnoses and community experience
→ Give training scenarios, movement cues and practice focus
→ Explain the expected direction of metric improvement and the retest method
```

Avoid outputting large chunks of theory up front. The user should not get only metric values or term definitions; the answer must turn data into "where the problem is, why it is judged so, how to practice, what is expected to improve, and how to verify afterward". Timestamps, metrics and diagnostic conclusions use short, clickable references; never copy an entire chart into a chat message.

Causal wording must match the evidence level: phenomena directly supported by metric definitions may be stated definitively; root causes supported by multi-metric rules are written as "indicates/is more consistent with"; community or unverified experience may only be written as "may/commonly seen in/can try to verify", and guesses about grip tension, physical state or sensitivity must never be written as measured facts.

### 4.5 Tool actions and confirmation

When the user gives a clear, unambiguous natural-language instruction for a registered product action in the current message, no further confirmation is needed; this includes consequential actions such as deletion. Coach directly executes the same product command and shows the target, progress and result within the message:

- Locate a video timestamp;
- Open a metric;
- Highlight a chart;
- Switch diagnosis, video or data views;
- Read and compare analysis records.
- Create an ordinary analysis task, open results or apply a still-undoable view/filter state, as long as the user has explicitly requested it this turn and the execution parameters are unambiguous.
- Delete an Analysis, Run-owned evidence, Storage item or other registered object that is explicitly specified in the current message and confirmed as deletable by the command layer.

The following actions must first explain the action and its consequences, then be confirmed by the user:

- Side-effect actions that Coach proactively proposes based on inference but that the user did not explicitly request.
- Actions where the current message expresses a goal but the target object or required parameters are still ambiguous; in this case, first ask one minimal disambiguating question instead of making the user refill a complete form.

API keys, OAuth/device-code, system/privacy permissions, file selection, real-world training and subjective facts are not ordinary actions Coach can perform on the user's behalf. Coach opens and focuses the trusted control, prefills non-sensitive information, waits for the user to finish, then reads the state and continues; these values must never be brought into the conversation, tool events or prefilled intents. Calibration, training completion or subjective facts explicitly stated by the user may be recorded directly via existing fact commands, but Coach must never infer them on its own.

Confirmations proactively proposed by Coach must not just ask "Are you sure?". They must at least state the command, target object, key impact and the cancel entry point.

### 4.6 Reply process and error recovery

- While Coach is replying, show that it is in progress; the user can stop generation;
- After a failure, retry is possible, and the already generated portion does not entirely disappear due to the failure;
- Tool execution and text generation are two states; never show only a vague "Thinking" indefinitely;
- Network, model, permission and tool execution failures are explained separately;
- When Coach is uncertain, it must say clearly that it is uncertain and must not pretend the data supports a conclusion;
- When compaction or historical record reading fails, it may degrade to using shorter recent conversation and confirmed records, but must state that the current information may be incomplete, and must never silently fabricate.

### 4.7 Write rules for long-term user profile

Ordinary chat does not automatically become a permanent user profile. When Coach wants to record sensitivity, training goals, injury limitations, subjective feedback or long-term performance insights:

- First show the user the content to be written, the target profile and its purpose;
- The user can allow, reject, or revoke later;
- After user confirmation, show an explicit result, e.g. "Written: you currently use 51 cm/360";
- Content recorded by the user personally must not be silently overwritten by Coach;
- Observations, inferences and user-confirmed facts must be distinguished;
- Compiled long-term conclusions should retain their sources and be marked stale when invalidated, without directly erasing history;
- Deleting an analysis does not automatically delete long-term profile data formed through conversation, but invalidated sources should be marked unavailable.

The Markdown user repository is the factual carrier of accurate profile data, not an "AI memory black box" inside the Coach main workspace. Specific data files may still be held by a database or structured files; this section only freezes the textual profile interactions related to the Coach relationship.

### 4.8 Input area, main workspace linkage and behavior boundaries

The input area must support:

- Multi-line text;
- A send button that changes with run state: Send when idle; Stop generating when running with empty input; Send when running with input entered (click or Enter auto-enqueues);
- Messages enqueued while running are shown as queue chips above the composer, each of which can be "interrupt and send now", backfilled for editing, or cancelled;
- Viewing the context attached to this message;
- Removing context you do not want to send;
- For an empty session, offering a few suggested questions related to the current page.

Not in the first version: arbitrary file attachments, image generation, a general web search entry, a cross-Provider model selector, a Prompt template marketplace, and complex slash commands.

Coach and content follow the linkage rule "natural language or click → Coach orchestration → UI navigation/focus/safe prefill → product command or user action → state acceptance → automatic continuation":

- Clicking a timestamp reference: switch to the video view, seek to the corresponding position, and briefly highlight the timeline;
- Clicking an EvidenceSegment reference: switch to the video view and play the same segment of locally controlled video; Coach currently does not read, upload or play video content;
- Clicking a metric reference: switch to the data view, scroll to the corresponding chart, and briefly highlight the curve or data point;
- Clicking a diagnosis reference: switch to the diagnosis view and locate the corresponding observation, candidate explanation or historical candidate note;
- After the page locates successfully, Coach shows feedback such as "Located" near the corresponding message.
- When the user must complete something themselves, show only one structured next step, including a trusted control, completion condition, cancel and failure recovery; Coach does not infer completion from chat tone.
- Cross-route navigation must not clear the current Coach session, draft or pending goal; after an action, the canonical product state must be re-read for acceptance.

Coach can explain, compare, locate evidence, give training advice, and invoke capabilities the current user owns through product commands shared with the UI. It is not a read-only assistant, and must not have permissions higher than the current user. Coach must not:

- Switch pages, scroll the main area or steal focus without reason;
- Silently modify data or user profile;
- Present speculation as measurement results;
- Claim "best" or "worst" without reliable data;
- Attribute every problem to the user's body or tension;
- Become a general-purpose chatbot unrelated to aim training.
- Send URLs, DOM selectors, scripts, absolute paths, secrets or arbitrary Tauri invokes, or bypass existing controls and product commands by simulating mouse/keyboard.

Video is shown in the central explanation area of the Coach main workspace; metrics and timelines appear as constrained deterministic message cards and must not degrade into raw data attachments or model-defined rendering.

## 5. Which pages show Coach

| Page type | Coach rule | Initial state |
|---|---|---|
| First-run onboarding | No empty Coach conversation; use structured Provider activation and local fallback | Session rail not shown |
| Settings (including Provider) | No Coach conversation; Settings itself shows Provider/auth status | Session rail not shown |
| Coach home `/` | Coach main workspace, showing draft guidance or the current session | Visible by default |
| Specific session `/s/:sessionId` | Coach main workspace, restoring that session's context | Visible by default |
| History / Settings | Entered via Session rail; the page itself does not render a Coach conversation | Per page responsibility |
| Coach Analysis cards / video explanation | Metric, timeline and evidence cards belong to messages; video opens on demand in the central explanation area | Entered from the corresponding message context |
| Content page with a clear discussion subject | Navigate to the same Coach session and bring in the current content | Entered from context |
| Error or empty state | Offered only when Coach can genuinely help resolve it | Decided per scenario |
| Video fullscreen | Temporarily hidden, restored after exiting fullscreen | Inherits original state |

New pages must first determine whether valuable Coach context exists; they must not copy the Coach main workspace by default or create a second session entry.

## 6. Cross-page continuity and window adaptation

### 6.1 Cross-page state

- Analysis keeps running after the user switches pages, and the Coach status card and History record remain recoverable;
- After analysis completes, use a low-disruption notification without forcing the user to navigate;
- When returning to the corresponding Coach session, restore the scroll position, opened video timestamp and selected evidence where possible;
- Coach retains the session, draft and current context across pages that support it;
- When entering a page that does not support Coach, the Session rail may be temporarily hidden, but session state must not be destroyed as a result;
- Coach replies and started background operations may continue after page switches, with a low-disruption status reminder upon completion;
- Temporary focus states such as video fullscreen and the system file picker may hide Coach, restoring the original state on exit.

### 6.2 Supported desktop window forms

The product only commits to normal desktop windows and maximized/fullscreen:

1. **Normal desktop (`1180–1359px`)**: Session rail remains available; without video, the Coach conversation is centered; with video open, the layout is rail + video + width-constrained conversation.
2. **Wide window / maximized (`≥1360px`)**: Add central content whitespace or video width; Coach conversation, History and Settings do not stretch infinitely with the screen.

General rules:

- Session rail has a fixed width and no collapsed/expanded state; route switches preserve session, draft, context and reply progress;
- After video closes, the conversation column again fills the area to the right of the rail;
- History consumption content uses a `580px` max width, centered; Settings uses a `1040px` max width, centered;
- Coach cards must display fully within the conversation width; video opens the central area via references;
- `<1180px` is not a supported Tauri window; the frontend need not add overlay navigation, drawers or vertical video layouts for that range.

### 6.3 Desktop / Web capability differences

Desktop and Web use the same product structure, terminology, visual language and page responsibilities, differing only in capability availability and input methods; they must not evolve into two products.

Web in this section serves only development, controlled technical previews and Browser E2E, and does not represent a separate commitment to a public Web product; formal user delivery remains Windows Desktop. Browser verification cannot replace Tauri's local capabilities, lifecycle or release Gate.

| Capability | Desktop | Web |
|---|---|---|
| KovaaK Run discovery | Can capture automatically and, after Stats / Performance arrive, split post hoc into independent Runs | Does not rely on local auto-discovery; uses browser-accessible file input |
| Stats / Performance | Can use discovered sources or local selection | User selects or uploads browser-accessible files |
| Raw Input | Authorized and enabled only in supported Windows Desktop environments; used for automatic quality grading | Cannot complete product onboarding |
| MP4 | Automatically maintains a KovaaK-window-only replay buffer and generates Run-owned MP4 post hoc | Cannot complete product onboarding |
| Background local capabilities | Can run continuously in the app, with state recovered by Coach / History | Only expresses actually sustainable service state; does not pretend to be a resident local capability |
| Video playback | Uses app-managed playable sources | Uses browser-accessible managed sources |
| Coach cards and video explanation | Same data and security boundaries as Web | Same product relationship as Desktop; does not pretend to have Tauri window constraints |

When a capability is unavailable, the page should keep the same information architecture and only replace the source description, selection actions and available modes. Never show non-executable local path operations on the Web, and never disguise a local source as an ordinary website upload flow on Desktop.

## 7. Empty, Loading, Failure and Permission States

### 7.1 Empty State and Insufficient Data

- When there are no Runs or analysis records, do not show an empty trend chart; directly explain the value and guide the user to start their first analysis;
- When there are Runs but no analysis, prioritize guiding "Start analysis from this training record"; do not ask the user to re-export the same Stats;
- When there are multiple Runs pending analysis, ask the user to choose one; the rest remain in History, without creating tasks or merging records;
- When there is no Raw Input, no MP4, or Performance is incomplete, clearly state the scope of evidence that can currently be generated; do not disguise partial evidence as a complete diagnosis;
- When there is only one analysis, do not fabricate a long-term trend; prompt the user to complete more comparable analyses before a trend is generated;
- When the current view has no content to display, explain what is missing, why it is missing and what the user can do next;
- Coach suggested questions must relate to the current page and actually available data; never fill the empty state with generic questions.

### 7.2 Loading and Partial Failure

- While loading, keep the app toolbar, page structure and already available content; only use skeletons or explicit progress for local regions loading for the first time with no prior content;
- When a page refreshes data, do not clear old content first and then show a full-page loading state;
- When a Coach card, video walkthrough region or Coach request fails, only the corresponding region is affected; do not replace the entire main workspace with an error page;
- Parts that were successfully generated or loaded are kept; the failed region provides an explanation, retry or alternative entry point;
- When some data is missing, clearly label the scope of impact; never fabricate charts, metrics or conclusions;
- File, local analysis, network, Provider LLM, Coach runtime, system authorization and single tool execution errors must each be explained separately.
- Raw Input authorization denial, unsupported platform, process not detected, window recording failure, Stats/Performance delay, window switching failure, snapshot failure and time alignment failure must each be explained separately; complete bounded recovery first, then Coach automatically selects the evidence level that still holds or explains that this run cannot be analyzed.

### 7.3 Offline and Service Unavailable

- Offline, Coach service unavailable, analysis service unavailable and single request failure are different states;
- Only disable capabilities that are truly affected; do not let a Coach failure block history, uploads or existing local analysis content;
- Status messages must state the affected capability and how to recover; never uniformly write "Something went wrong";
- After the connection is restored, allow the user to retry manually; never silently repeat operations that incur costs or change data.

### 7.4 Coach Availability Boundaries

The product has no account permissions, trial tiers or entitlements. Coach availability is determined solely by the local runtime and the state of the user-selected Provider:

- The frontend must separately express `Not configured / Configuring / Testing / Available / Connection failed / Model unavailable / Local service not started / Disabled`; Providers requiring authentication additionally express `Authentication required / Authentication expired / Re-authentication required`;
- When not configured, show "Connect a Provider to activate Coach", and onboarding can be resumed;
- When the Provider or network is unavailable, clearly state the affected capabilities and recovery actions; do not show upgrade, Aiming Cookie login, quota or payment prompts;
- Provider failures must not affect Run, Analysis, History, deterministic reports and video playback;
- Local-mode users can use metrics, deterministic diagnostics, rule-based hints and History indefinitely, and can connect a Provider at any time from the Coach activation entry or Settings; there are no Coach features before connecting.

### 7.5 Page State Matrix

All official pages must cover the states relevant to them; never implement only the happy path:

| State | Global expression rule | Page behavior |
|---|---|---|
| Initial load | Keep the app skeleton; show local skeletons or explicit progress | Do not show empty or error states prematurely |
| Refreshing | Keep old content and mark it as refreshing | No flicker-clearing; do not block operations that can still be performed |
| Empty | Explain the value, the missing content and the next step | Do not show an empty Dashboard, empty trend chart or meaningless placeholder cards |
| Partial data | Make clear which content is available and which is limited | Keep valid results; do not downgrade the whole page to failure |
| Offline | State that the app is currently offline and which capabilities are affected | Existing local content remains readable; do not silently trigger retries with side effects |
| Service unavailable | Indicate whether it is analysis, Coach or another service | Only disable the corresponding capability; offer manual retry |
| Authorization denied | Explain the denied capability and alternative paths | Handle Raw Input system authorization and Provider OAuth/API key failures separately; do not unify them into a generic error |
| Source unavailable | Preserve the fact that the source existed and its stable reference | Provide entry points to relocate, re-add or switch to another mode |
| Alignment failed | Explain which sources cannot be used together | Cross-source conclusions are forbidden; multimodal keeps independently valid native results |
| Run pending analysis | Capture completed but the user has not yet created an Analysis | Stays at the top of History, does not enter Tasks; confirm a single one, choose one of several |
| Queued | Show queued status and an understandable waiting state | Can leave the page; Coach / History remain visible; deletion not allowed |
| Running | Show the real stage | Can leave the page; deletion not allowed; do not fabricate percentages |
| Completed | Show the result entry and evidence summary | Do not force navigation; use low-disruption notifications |
| Failed | Show the failure type, scope of impact and whether it can be retried | Keep completed parts; retries do not overwrite the original failure record |
| Retrying | Distinguish the original failure record from the new attempt | Show the new task status and source changes |
| Reference deleted | Historical content remains readable; the reference is clearly invalidated | Do not keep showing a deleted Analysis or evidence as currently available context |

Each page's low-fidelity design and acceptance cases must select applicable states from this matrix. A request failure must never be converted into "No records", and an unknown state must never default to "Available".

## 8. Still Not Frozen

The following still do not constitute a contract that implementers may decide on their own:

- Final pixel-level Layout, exact dimensions, breakpoint values, animation parameters and visual fine-tuning for each page;
- Final pixel layout of Landing and onboarding, demo MP4 duration and specific Provider tutorial content;
- Final pixel layout, position, animation and screen recording encoding parameters for the automatic capture overlay/tray status;
- Specific UI for peripheral recommendations, affiliate disclosures, free alternatives and external purchase redirects; must be frozen by an independent active spec before entering Phase C, and the current Task must not implement it on its own;
- Multi-thread, archiving, folder and thread deletion UI;
- Specific frontend component library, Agent UI framework and wire protocol;
- Installer, signing, updates and final release form.

The first version does not create a standalone `/coach` page and does not restore the old fixed "video + timeline + chat" page. If these boundaries change in the future, the corresponding upstream source of truth must be updated first or a new local spec added; an implementation Task must not decide on the spot.

## 9. Completed Contracts and Work Entry Points

Page responsibilities, information priority, linkage, input mode, evidence, lifecycle, state rules and low-fidelity reconstruction boundaries are frozen:

- Official local design contract: [`archive/superpowers/specs/2026-07-13-frontend-product-reconstruction-design.md`](archive/superpowers/specs/2026-07-13-frontend-product-reconstruction-design.md);
- Automatic capture, Run selection and storage contract: [`archive/superpowers/specs/2026-07-17-automatic-run-capture-design.md`](archive/superpowers/specs/2026-07-17-automatic-run-capture-design.md);
- Completed tests-first work contract: [`archive/completed/plans/2026-07-13-frontend-product-reconstruction.md`](archive/completed/plans/2026-07-13-frontend-product-reconstruction.md).

The original prototype only ever provided capability-wiring evidence and is not to be used as a starting point for the formal design; it was deleted in frontend reconstruction Task 1 after Diandian confirmed the scope. Tasks 2–7 have been authorized, implemented item by item according to this design contract, and have passed the current Browser/Desktop automated acceptance; the formal product routes, capability adapters and Tauri/runtime all exist. Going forward, the prototype must not be restored, and a completed plan must not be treated as an authorization entry point for new UI or release engineering.
