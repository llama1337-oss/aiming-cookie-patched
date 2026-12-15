# Feasibility Assessment: Coach Actions, Streaming Events, and KovaaK Scenario Launch

> Status: read-only assessment / proposed ADR input; this is not a PRD, Architecture, active spec, or implementation plan, and it does not authorize implementation work.
>
> Snapshot date: 2026-07-30. Conclusions come from static review of code and tests in the current dirty worktree, evidence from the local KovaaK/Steam installation, and official platform documentation. This round did not launch KovaaK, call a real Provider, modify the product database, or perform real end-to-end validation.

## 1. Questions This Assessment Answers

OpenDesign owns the visual and interaction design of the Coach sidebar; this assessment only freezes the technical boundaries behind it in advance:

1. Whether Coach currently supports true text streaming, live tool working states, and clickable Evidence/page navigation;
2. Whether Coach, Training Plan, Diagnosis, and History should share a single kind of clickable product action;
3. Whether "Practice 1w6ts" can switch directly when KovaaK is already running, and launch then switch when it is not running;
4. Which capabilities can connect directly to existing contracts, and which must wait for a real Smoke Gate.

The product upstream has already established: Coach is the product's Agent operation layer, not a read-only chat page beside the Report; the final interaction is driven by agent runs, tool events, and product confirmations. EvidenceSegment is a local video playback anchor; Raw/MP4/paths must never enter the Provider or ordinary Coach events. See `docs/PRD.md` and `docs/ARCHITECTURE.md`.

## 2. Conclusions First

**Coach does not yet have a complete, deliverable closed loop for these capabilities.** Reliable backend building blocks already exist, but frontend consumption, live transport, and native scenario control are not yet closed.

| User capability | Current facts | Conclusion |
|---|---|---|
| Reply text appears progressively | A Run writes visible `partial_text` only after the whole turn completes, fails, or stops; the frontend fetches the full Run roughly every 700ms | **Not true streaming** |
| Live "calling tool X" working state | Pi has native tool lifecycle events; the current sidecar/backend persists and displays them only after the whole turn returns | **Event source exists, live bridge not connected** |
| Click an evidence segment in Coach and have the left-side video jump to its start | The backend already has a safe `ui_event` seam, Analysis has an owner-scoped EvidenceSegment seek anchor, and Video can seek; CoachPanel does not yet consume it as a unified action | **Underlying pieces reusable, end-to-end not done** |
| Click text to jump to Analysis/History/a specific location | `navigation.open` already returns an allowlisted `coach_ui_event.v1`; the frontend still mainly renders tool results as text | **Backend can express it, unified frontend dispatcher missing** |
| Click "1w6ts" to open training | Registry/manifest can resolve the exact scenario; KovaaK has officially published the `jump-to-scenario` Steam Deep Link, and EVXL is using a form with `mode=challenge` appended; the repo has no dispatcher/native command yet, and local cold/warm validation has not been run | **Protocol confirmed, product capability not yet implemented or tested** |
| Stop, retry, confirm, side-effect idempotency | Base contracts already exist for agent run stop/retry, confirmation, command journal, etc. | **Must be reused; do not build a separate set inside rich-text actions** |

We therefore recommend advancing two architecture inputs in parallel that do not depend on the OpenDesign visual drafts:

- Use a single `ProductActionDescriptor` to serve Coach, Training Plan, Diagnosis, and History;
- Use a persistent Run event store as the source of truth, SSE for the live tail, and the existing snapshot polling as the degraded fallback.

Follow-up capability for KovaaK scenario actions should be split into two levels; neither is currently an implemented product capability:

- Protocol level: KovaaK has officially confirmed `steam://run/824270/?action=jump-to-scenario;name=<URL encoded name>`; EVXL's actual links additionally use `mode=challenge`;
- Product level: Aiming Cookie still needs trusted URI construction/dispatch and status feedback, and both the cold-start and already-running paths must pass a real Smoke Gate before it can claim "switched to the target Challenge".

## 3. Decision A: Unified Product Actions, No Coach-Specific Link Protocol

### 3.1 Goal

The same "go practice this scenario" action may originate from a Coach reply, Training Plan, Diagnosis, or History. It should not be implemented as a special URL in chat Markdown, nor should it rely on regex-parsing item names from natural language.

Recommended minimal public contract:

```text
ProductActionDescriptor v1
  kind:
    analysis.navigate
    evidence.play
    metric.locate
    diagnosis.locate
    scenario.open
  target:
    analysis.navigate -> analysis_ref + section?
    evidence.play     -> analysis_ref + evidence_ref
    metric.locate     -> analysis_ref + metric_ref
    diagnosis.locate  -> analysis_ref + diagnosis_ref
    scenario.open     -> scenario_profile_ref
  source:
    coach | training_plan | diagnosis | history
  action_ref:
    interaction correlation ref generated by trusted UI/backend; not a basis for authorization
```

```text
ProductActionOutcome v1
  action_ref
  status:
    ready | dispatching | succeeded | unavailable | deleted |
    expired | failed | cancelled | needs_confirmation
  safe_reason?
  audit_ref?
  confirmation_ref?
  effect?:
    navigated | playback_started | app_started | app_focused |
    scenario_activated | manual_selection_required
```

The `expired` here is recommended only as a display state derived by the frontend from the existing confirmation `expires_at`; persisted confirmations currently still use `cancelled`, and executing after expiry still returns the existing `invalid_confirmation`. Unless a future spec explicitly changes the wire contract, no backend `expired` status will be added.

`source` is used only for UI attribution and product analytics and must not change permissions. Only the following inputs may enter the dispatcher:

- A `ui_event` returned by a trusted product command and validated against the backend allowlist;
- A descriptor built by Training Plan, Diagnosis, or History from a local, owner-scoped, still-existing stable ref.

Model-generated plain text, Markdown hrefs, display names, Steam URIs, file paths, UGC IDs, or timestamps must never be executed directly.

### 3.2 Mapping to Existing Capabilities

| New action | Reuse point | Boundaries that must be filled in |
|---|---|---|
| `analysis.navigate` | The analysis event of `navigation.open` | Unified frontend routing, owner/existence checks, deleted state |
| `evidence.play` | `frontend_evidence_segments.v1` + Video seek | Pass only `evidence_ref`; the local interface resolves the real relative seek anchor |
| `metric.locate` | Metric refs in the Analysis snapshot | The target must exist before switching tab/highlight |
| `diagnosis.locate` | Proposed canonical diagnosis identity | The frontend currently only has an issue index and no formal diagnosis ref resolver; the ref format, owner/existence resolver, and frontend projection must be frozen first, and entry points must not assemble indexes themselves |
| `scenario.open` | `scenario_profile_ref`, Registry, launch manifest, existing desktop/native control boundary | Native capability, observable outcomes, failure states, real-machine Gate |

The current legacy `video_time` in `navigation.open` does allow the model to supply a non-negative `time_ms`; this assessment does not describe it as nonexistent, nor does it remove it without an active spec. It only proves that a UI event seam exists and is not mapped to a formal Evidence click in the unified Action. The new `evidence.play` must resolve an owner-scoped EvidenceSegment; when the Analysis/segment has been deleted, the MP4 is unavailable, or the anchor is missing, it returns an explicit unavailable/deleted and never fakes playback success. A future spec must also decide whether legacy `video_time` is kept for compatibility only, changed into an explicit user-initiated arbitrary-time jump, or retired.

### 3.3 Permissions and Confirmation

- A user clicking an already rendered `scenario.open`, Evidence, or navigation action is an explicit request; pure navigation/playback needs no confirmation.
- When Coach proactively launches the app or performs real side effects without a user click, it must still go through the existing `needs_confirmation`.
- Writing facts such as Training Plan, execution, and retest continues to reuse the existing confirmation and 15-minute expiry; the UI may show "Expired" based on `expires_at`, without changing the backend cancelled/invalid_confirmation semantics.
- The idempotency key for a click is generated by the trusted UI/command boundary and reused across retries; the model must never provide it.
- Do not add an Action Store, a second command journal, a second confirmation system, or a second Scenario Registry.

## 4. Decision B: Persisted Events Are the Source of Truth, SSE Only Handles Live Transport

### 4.1 Option Comparison

| Option | Verdict |
|---|---|
| WebView connects directly to the Coach sidecar | Rejected. Bypasses owner checks, persistent recovery, auditing, and token/path/raw payload filtering |
| Keep polling only the full Run | Retained as fallback; cannot provide real text and tool lifecycle updates |
| sidecar true streaming -> backend safe projection/persistence -> frontend SSE tail | **Recommended**. Replayable, recoverable, compatible with existing snapshot interfaces |

Recommended data flow:

```text
Pi Agent.subscribe()
  -> sidecar safe projection, text coalescing, and backpressure control
  -> backend single-run writer persists revision event and partial_text in the same transaction
  -> GET /api/coach/agent-runs/{run_ref}/events/stream
  -> frontend fetch ReadableStream
  -> Coach text revision + tool working state

Disconnect/refresh
  -> first read the existing Run snapshot
  -> resume SSE from the max sequence
  -> fall back to existing snapshot polling when SSE is unavailable
```

### 4.2 Proposed Event Projection

Pi already provides `message_update` and `tool_execution_start/update/end`. The product layer projects only safe, recoverable events:

```text
assistant.text_revision   revision + replace text
tool.started              allowlisted tool kind + display label
tool.completed            allowlisted status + safe summary
tool.failed               safe user-facing reason
run.completed
run.failed
run.stopped
```

These are semantic names, not new enum values for the current SQLite `event_type`. The minimal implementation should map to the existing `status/phase/tool/text/confirmation/error` event types and use an allowlist-constrained `code` to distinguish revision/lifecycle; adding a new DB event type in the future must be separately approved by a migration plan.

Text is expressed as `replace` revisions of cumulative safe snapshots; raw token deltas are not treated directly as product truth. The sidecar may only process assistant text updates and must discard thinking, tool-call updates, and other non-text payloads; every cumulative revision must undergo redaction and grounding validation equivalent to the existing `safePartialReply()`, and may be sent only after validation succeeds. The sidecar must coalesce updates; concrete time/byte thresholds should be decided by implementation-time benchmarks, interaction latency, and backpressure tests, and must not be frozen in advance by this assessment. When grounding repair modifies the draft, a higher revision is published. The final persisted assistant message remains the authoritative content.

Forbidden from streaming out: thinking, tool arguments, raw tool results, endpoints, launch tokens, paths, Raw/MP4/CSV/protobuf, Provider secrets, non-allowlisted fields. Pi `tool_execution_end.result` must never be projected directly; tool names, display labels, statuses, and optional safe summaries must be generated by a mapping from trusted tool names to fixed public fields. If a tool has no mapping yet, show only the generic lifecycle, with no details.

### 4.3 Recovery, Stopping, and Failure

- SSE uses the run-local `sequence` as the event id and supports replay via `Last-Event-ID` or `after_sequence`.
- The frontend reads the stream with `fetch` rather than native `EventSource`, because current Web/Tauri requests need dynamic owner and desktop token headers.
- Disconnecting the browser subscription does not stop the Run; after refresh, it continues with cursor-based deduplication.
- Stop continues to use the existing `stop_requested` and sidecar abort; Retry continues to create a child run and never replays potentially side-effecting tools within the same run.
- Each Run has exactly one terminal winner. Once the writer commits one of completed/failed/stopped, it seals the run and rejects any later ordinary text/tool events; when stop and agent completion race, the frozen state machine determines the single outcome.
- A sidecar connection failure before the first packet may take the existing terminal fallback; an interruption after the stream has started must keep the already persisted partial and fail explicitly, never silently re-executing.
- Under backpressure, unsent text snapshots may be replaced, but tool lifecycle or terminal events must never be dropped; a full critical queue should terminate as a diagnosable retryable failure.

### 4.4 Concurrency risks that must be fixed first

Currently `_append_event()` assigns sequence numbers via `MAX(sequence) + 1`. True streaming makes concurrent collisions between text, tool, stop and terminal writes more likely. Before implementation, one minimal approach must be chosen and frozen:

1. One single-writer queue per run; or
2. Atomically allocate and insert within the same short transaction.

Whichever approach is chosen, the event for each text revision and the Run `partial_text` must be committed in the same transaction, guaranteeing that the snapshot text is consistent with the replay cursor. The existing `_append_event()` and `_set_run()` commit separately and cannot be reused directly. It is also not acceptable to write to SQLite per token directly in the Pi listener, or to keep the status quo and only add an SSE endpoint.

## 5. Decision C: Use the official Steam Deep Link; the product side still requires cold/warm verification

### 5.1 Verified protocol and local static facts (not current product capabilities)

| Item | Evidence |
|---|---|
| Steam App ID | `824270` |
| KovaaK installation | `E:\SteamLibrary\steamapps\common\FPSAimTrainer` |
| Generic launch candidate | Windows has the `steam:` protocol registered; Steam documentation supports `steam://run/824270`, but no actual launch was verified in this round |
| KovaaK official scenario Deep Link | `steam://run/824270/?action=jump-to-scenario;name=<URL encoded scenario name>`; officially, spaces must be encoded as `%20` |
| Actual EVXL Challenge link | `steam://run/824270/?action=jump-to-scenario;name=VT%20Controlsphere%20Viscose%20Easier;mode=challenge` |
| Exact Challenge | `1wall 6targets small`, common alias `1w6ts` |
| Product identity | `scenario:static.1wall_6targets_small@1` |
| Current product game hash | `7378a811f430b6072d052a75896afb98` |
| Workshop UGC ID | `1337321696` |
| Local `.sce` SHA-256 | `028422E13FDC029C7B32BBC8D28C2B6F34D411FC132D28AB163F9A86ACF064CC` |
| File semantics | `Name=1wall 6targets small`, `IsChallenge=true`, `Timelimit=60.0` |

The game hash is the scenario identity in the product ScenarioProfile/manifest; the file SHA-256 is only a diagnostic value for the current local copy, and the two must not be conflated. The Workshop item may currently be unavailable or incompatible, so "automatically download/subscribe by UGC ID" cannot serve as a reliable fallback; we can only check whether a verified scenario already exists on the user's machine.

The official Deep Link should be the preferred control path, letting Steam/KovaaK handle the cold start or pass the launch query to an already running instance; we should not start with hand-written UI automation or keyboard/mouse search. The existing native capture can discover the KovaaK PID and visible HWND, which can be used for waiting/timeouts and diagnostics; only if focus degradation is still needed after the Deep Link dispatch should `SetForegroundWindow` be evaluated, and it must allow Windows to return `focus_blocked` and must never forcibly steal focus.

### 5.2 Facts not yet verified

The official protocol closes the gap of "how to express the jump", but the following product behaviors have not yet been verified on this machine:

- Whether the currently installed KovaaK build can be cold-started via this URI and go directly into `1wall 6targets small`;
- When KovaaK is already running, whether Steam forwards the query and switches reliably;
- Whether the `mode=challenge` used by EVXL reliably enters Challenge in the current build, rather than only opening the scenario page; this parameter does not appear in the official KovaaK examples found;
- How Aiming Cookie can observably confirm that the scenario has finished loading and the name matches, and whether the game hash can be verified.

Strings in the game binary such as `NewLaunchQueryParameters`, `GetLaunchQueryParam`, `LoadScenario` and `StartScenarioClass` are now only local static corroboration of the official Deep Link, and no longer bear the burden of proving the discovered parameter format. `mode=challenge` still relies on EVXL's actual link as behavioral evidence, and must pass the Smoke test before it can be frozen into the Aiming Cookie contract.

### 5.3 Recommended deliverable degradation

The stable public action is still called `scenario.open` and only accepts `scenario_profile_ref`. The current Registry/manifest resolves the display name and expected game hash within the trusted local boundary; the model and Markdown do not provide the URI, scenario name or execution parameters. The native adapter must construct the URI from a fixed scheme, fixed App ID, fixed action, standard URL encoding of the Registry display name, and a fixed `mode=challenge` that is only allowed after passing the Smoke test; it must never concatenate arbitrary user text. The UGC ID does not participate in this official Deep Link.

The candidate URI for 1w6ts is:

```text
steam://run/824270/?action=jump-to-scenario;name=1wall%206targets%20small;mode=challenge
```

```text
User clicks scenario.open
  -> Validate active Registry + active launch manifest + local scenario availability
  -> Build the fixed KovaaK Steam Deep Link from the trusted Registry display name
  -> Dispatch via the native OS protocol adapter, wait for process/HWND and load result
  -> If dispatch or load cannot be confirmed:
       Return manual_selection_required or an explicit failure state
       UI shows/copies the exact name "1wall 6targets small"
  -> Only after the adapter observes that the target has actually loaded:
       Return scenario_activated
```

Therefore, product copy must distinguish according to the actual result:

- "KovaaK opened, please select 1wall 6targets small";
- "KovaaK focused, please select 1wall 6targets small";
- "Switched to 1wall 6targets small" appears only after successful verification.

Minimal safe failure states:

```text
desktop_unavailable
steam_unavailable
not_installed
launch_timeout
window_not_found
focus_blocked
scenario_unmapped
scenario_not_local
locator_unsupported
deep_link_dispatch_failed
scenario_load_timeout
scenario_switch_unverified
scenario_mismatch
switch_failed
cancelled
```

On Web, non-Windows, nonexistent target ref, scenario not on the local machine, or hash mismatch, it must fail closed, and must not degrade into building a shell command, opening an arbitrary URL, or claiming success.

### 5.4 Real integration Gate requiring explicit authorization

Launching Steam/KovaaK changes the external application's running state, caches or recently-run records, and is not a read-only check. It requires separate explicit permission from Diandian, and is executed in two phases:

1. **Protocol Smoke**: record the KovaaK build under test, installation state and target ScenarioProfile; use the fixed 1w6ts URI above to verify cold start and an already-running instance separately, observing whether `mode=challenge` enters Challenge directly.
2. **Result verification**: verify the exact scenario name from the real UI/runtime state; investigate whether `session.sav` or other read-only local state can reliably confirm load completion and the game hash. A parameter being ignored, stopping at a menu, or a target mismatch all count as failure.
3. **Post-adapter product E2E Gate**: after the new native adapter is approved by an active plan and implemented, verify dispatch, process/HWND waiting, window loss, cold start, timeout, degradation and error mapping.
4. Only when both cold and warm paths pass repeatedly may scenario activation be frozen into a formal native adapter contract.

## 6. Technical inputs OpenDesign must follow

OpenDesign may freely decide visual hierarchy, layout, motion and Coach sidebar density, but the interaction mockups must cover at least these real states:

- Streaming drafts can be replaced by a revision; do not assume append-only;
- Tool working states include at least queued/running/succeeded/failed/stopped, and raw parameters are not displayed;
- Actions in text are rendered from structured descriptors, not arbitrary Markdown URLs;
- Evidence actions have available, deleted, no-video and playback-failed states;
- Scenario actions have launching, focus succeeded, focus blocked, manual selection required, switched and unavailable states;
- Actions must be keyboard-focusable, cannot be re-triggered while executing, and state changes must not cause sidebar layout shifts;
- The same kind of Scenario/Evidence action uses the same semantics and feedback in Coach, Training Plan, Diagnosis and History, with no Coach-specific variants.

Visual mockups must not add backend execution parameters, authorization semantics, scenario identity, or rules for judging "switched successfully". If a visual solution needs states outside the contract, it should first go back to product/Architecture review, rather than being inferred ad hoc by the frontend.

## 7. Recommended implementation order (not an active plan)

1. **Unified action foundation**: frontend dispatcher + `analysis.navigate` / `evidence.play` / metric/diagnosis locate; verify owner, deleted state and precise seek.
2. **True streaming events**: sidecar safe projection, single writer, SSE replay, frontend revision/tool states, polling fallback.
3. **KovaaK launch/focus**: reuse the existing native capture control family and its independent per-start `AIMING_COOKIE_NATIVE_CAPTURE_CONTROL_SECRET` boundary; do not treat the local API launch token as the native control secret, and do not create a parallel IPC.
4. **Scenario activation experiment**: real-machine Smoke after obtaining permission; if it fails, keep the manual selection degradation long-term.
5. **Merge OpenDesign**: after Diandian reviews the visual mockups, a new active spec/plan freezes the components, Allowed files, tests and task breakdown.

The contract direction in sections 1-4 can be reviewed without waiting for OpenDesign to return; but without a new active plan approved by Diandian, implementation does not begin.

## 8. Verification Gate

### Product Action

- Backend: owner/existence/extra-field/invalid-ref/deleted/unavailable for each target; the model cannot inject source, paths, tokens, arbitrary times or forged outcomes into the new Product Action; legacy `video_time` stays as-is separately and is regression-tested until the migration decision.
- Frontend: clicking Evidence switches to the correct tab and seeks/highlights; Metric/Diagnosis locate precisely; failure does not change the current target; repeated clicks honor idempotency.
- Cross-entry: Coach, Training Plan, Diagnosis and History render consistent results for the same descriptor.

### Streaming

- Pi fake stream: text revision, tool start/complete/fail, grounding replace, stop and terminal.
- sidecar: event ordering, merging, backpressure, abort; token/path/raw payload never appear.
- backend: revision event + `partial_text` in the same transaction, atomic sequence, concurrent stop, unique terminal winner, rejection of ordinary events after sealing, cursor replay, duplicate/out-of-order, owner isolation and terminal close.
- frontend: snapshot + SSE dedup, reconnect without dropped/duplicated characters, fall back to polling on SSE failure, refresh preserves partial, stop/retry.

### KovaaK

- Unit/contract: strict native request schema, active profile/manifest/hash resolver, timeout/failure mapping, Web/non-Windows fail closed.
- Windows real machine: focus while running, cold start, window loss, focus denied, missing scenario, target mismatch.
- Until the cold/warm scenario activation Smoke passes, no test numbers may support the product claim "automatically switched to Challenge".

## 9. Key code evidence

- Coach product commands and UI events: `webapp/backend/coach_commands.py`, `webapp/backend/coach_runtime.py`, `webapp/coach-runtime/src/product-command-tools.ts`
- Agent Run and event sequence numbers: `webapp/backend/coach_agent_runs.py`, `webapp/backend/db.py`
- Current Coach UI: `webapp/frontend/components/task6/CoachPanel.tsx`
- Evidence playback: `webapp/frontend/components/task5/VideoView.tsx`, the backend-to-frontend handoff in `docs/ARCHITECTURE.md`
- Scenario identity: `knowledge/scenarios/registry.v1.json`, `knowledge/scenarios/launch-manifest.v1.json`, `kovaak_tracker/scenario_profiles.py`
- Desktop/native boundary: `webapp/frontend/src-tauri/src/capture_coordinator.rs`, `webapp/frontend/src-tauri/src/lib.rs`, `webapp/backend/native_capture_client.py`
- Pi stream events: `third_party/pi/packages/agent/src/agent.ts`, `third_party/pi/packages/agent/src/types.ts`

External boundary references:

- [KovaaK FAQ](https://kovaaks.com/kovaaks/faq)
- [KovaaK Scenarios](https://kovaaks.com/kovaaks/scenarios)
- [KovaaK's Update 3.0.0 - Deep Linking](https://store.steampowered.com/news/posts/?appids=824270&enddate=1652119547&feed=steam_community_announcements)
- [Microsoft SetForegroundWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow)
- [Steamworks ISteamApps](https://partner.steamgames.com/doc/api/isteamapps)
- [Steam Workshop item 1337321696](https://steamcommunity.com/sharedfiles/filedetails/?id=1337321696)

## 10. Stop rule

This assessment stops here. Without explicit approval from Diandian:

- Do not write the proposed descriptor/SSE/native adapter into the PRD or Architecture;
- Do not create an implementation plan, schema, migration, route, Tauri command or UI component;
- Do not launch KovaaK for a real Smoke test;
- Do not treat "official URI dispatched" or PE strings as local product evidence that the target Challenge has loaded; it must be verified through cold/warm Smoke tests and observable results.
