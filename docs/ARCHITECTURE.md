# Aiming Cookie — Overall Architecture

> **Positioning: stable system contract.** This document expands on the product direction of [`PRD.md`](PRD.md), defining system boundaries, data ownership, dependency direction, security boundaries and evolution constraints. Current completion status, test numbers and dated handoffs are written to [`PROGRESS.md`](PROGRESS.md) and are not maintained in this document.

## 1. Architecture Conclusions

The target form of Aiming Cookie is a **Desktop-first local product**: analysis, History, the Coach relationship, the long-term profile and the main data stay on the user's machine; cross-device migration currently uses explicit export/import (§4.1). The product has launched and operates two optional official online services (signed off on 2026-10-11 as acknowledgment of the established fact; product semantics are governed by PRD §9.1): a self-owned membership system (accounts Worker: login, subscription, quota and trial grant; the only official online surface that carries user identity) and the official member AI proxy (member-gateway: the LLM request proxy for the official hosted tier); both serve only model supply and do not carry a product cloud identity, and training archives, Coach data and local credentials do not enter this boundary. Using the product does not require registration or login; the default local login-free, bring-your-own-Key path is fully usable.

```text
Desktop Client (Next.js UI in Tauri)
  ├─ Native shell / file picker / media access
  ├─ Capture Coordinator (Windows Raw Input + bounded KovaaK replay buffer
  │    + telemetry_capture external-truth companion service, opt-in)
  ├─ Local Analysis Runtime (Python API + worker)
  ├─ Coach Agent Runtime (Pi-based runtime + product tools)
  ├─ App-owned local Provider profile / credential store
  └─ Local canonical data and managed artifacts
             │
             ├── User-selected LLM Provider or local model
             ├── Official membership tier (opt-in): accounts Worker
             │    (login / subscription / quota / trial grant)
             │    + member-gateway AI proxy (official hosted model service)
             └── Online Surfaces
                 ├─ landing / documentation
                 ├─ release distribution (dl.aimingcookie.com download counting)
                 ├─ optional versioned equipment catalog
                 ├─ affiliate link service (affiliate.example.invalid)
                 └─ capture diagnostics bundle upload (logs.aimingcookie.com)
```

The current repository can also be developed and used to verify the shared UI/API in Web form, but the Web verification form must not in turn introduce product accounts or cloud data ownership, nor can it replace Desktop release acceptance.

### 1.1 Six Responsibility Domains

| Responsibility domain | Responsible for | Not responsible for |
|---|---|---|
| **Domain Core** | Deterministic input-native analysis, optional visual evidence, video compatibility fallback, metrics, diagnosis, prescriptions, report models | HTTP, UI, product accounts, queues, file lifecycle |
| **Local Analysis Runtime** | Capture Coordinator, job, worker, KovaaK Run finalization, input time alignment, managed workspace, local History, analysis contract | Product accounts, Provider inference, generic Agent behavior |
| **Coach Agent Runtime** | Local long-term Coach relationship, Agent run/event, product command orchestration aligned with local profile capabilities, context continuity | Redefining deterministic diagnosis, bypassing local ownership/capability, directly owning `KovaaKRun` or analysis files |
| **Client Surfaces** | Desktop/Web UI, onboarding, interaction state, Provider authentication status display, native bridge | Data truth, business rules, secret persistence |
| **Online Distribution Surfaces** | landing, documentation, release distribution (`dl.aimingcookie.com` download-counting front, ac-downloads Worker), optional peripheral catalog and transparent affiliate link conversion service (`affiliate.example.invalid`, holds Taobao Affiliate/Pinduoduo keys, consumed by Coach `purchase_links.lookup`), diagnostics bundle upload intake (`logs.aimingcookie.com/upload`, ac-logs Worker: lightweight token gate, R2 14-day lifecycle + D1 ledger; on client upload failure, degrade to local export) | Coach, History, training archives or LLM request proxying |
| **Official Hosted Membership Service** (official hosted model service, optional subscription) | Account system and AI request proxy for the official hosted tier (retroactively recorded 2026-10-11): accounts Worker (client base URL `accounts.example.invalid`, the real domain is injected at build time and not committed to the repo) handles login, subscription and refunds, quota pools and trial grants, with membership entitlements delivered in real time by `/api/me`; member-gateway (client endpoint `member-gateway.example.invalid:8443`) verifies the JWT, then injects the relay token per pool and passes through OpenAI-compatibly, with the model locked to `deepseek-v4-flash`; the JWT is stored in the local relay-profile credential (see §5.2) | Training archives, Coach data, History, local credential custody; does not carry a product cloud identity and does not put product capabilities behind a paywall |

Dependency direction should face the domain contracts: UI and runtime adapt to the Domain Core; Providers and online distribution surfaces connect through explicit boundaries, and domain logic must not depend on FastAPI, Tauri, a specific LLM provider or remote identity. Any new online surface must first be registered in this section before it can be implemented (established during the 2026-10-11 retroactive recording).

## 2. Runtime Forms

### 2.1 Desktop

The current Desktop technical baseline is Tauri 2 + Next.js WebView + local Node Coach sidecar + Python Analysis runtime. Tauri manages the two local runtimes for the current launch: the WebView's Coach sessions, context and Agent Runs call the Node sidecar directly; the regular Analysis API, KovaaK ingestion and worker are still handled by the Python runtime. Tauri provides dynamic loopback connection info to the frontend via native commands.

These are part of the adopted architecture baseline:

- Local path import is initiated by the native picker; source files are not modified and are copied into the managed workspace at runtime;
- Desktop can auto-discover KovaaK Stats / Performance and saves the parsed `KovaaKRun` metadata in a local JSON file (`runs/{id}/meta.json`); source files remain owned by the user;
- Node Coach product commands may, based on an owner-scoped `KovaaKRun`, atomically reserve an Analysis Session, freeze the Run inputs and push the Session into `queued`; canonical Run finalization, Analysis file lifecycle, deterministic analysis and the terminal result remain owned by the Local Analysis Runtime / Python worker;
- The Windows release build requests standard UAC authorization before launch via the app manifest's `requireAdministrator`; the shell and the runtime/capture child processes of the current launch inherit the same user privileges, and the default data root still belongs to the Windows user actually running the process. Development builds do not force elevation; installation continues to use current-user scope, and install/uninstall hooks request privileges on demand when closing an elevated process is denied;
- Windows Raw Input is enabled opt-in by the Tauri native layer and captures relative `dx/dy`, timestamps and mouse buttons only when a KovaaK process is detected; non-Windows platforms explicitly return unsupported;
- The native layer does not change the mouse device polling rate. Windows reports are normalized to integer milliseconds before entering the canonical trace: the `dx/dy` of all motion reports within the same millisecond are each summed into at most one motion record, while button state edges are kept separately in receive order as an exception, so the canonical motion sequence is at most 1000 Hz; no zero-filling, no deadzone/low-pass filtering, and sub-millisecond path shape is not written as product fact;
- Once auto capture is enabled, the Capture Coordinator continuously captures Raw within the KovaaK process gate and hands the WGC KovaaK window GPU surface to the hardware encoder on the same adapter; the compressed bitstream keeps only a bounded transient replay buffer of the last 300 seconds. The system does not pretend to have real-time Challenge start/end events; instead, after stable Stats / Performance arrive, it generates Run-owned evidence after the fact according to the canonical Challenge wall window; only normal/timescale-only Challenges with `Pause Count = 0` produce a permanent Run-owned MP4, while paused runs with `Pause Count > 0` fail closed, keep only partial/unavailable evidence, and do not declare Raw/Performance as canonical aligned;
- External telemetry capture has been wired into the product since 2026-09-06: the three capture scripts in `telemetry_capture/` (RPM target polling, camera POV, OS Raw Input) are hosted as resident companion child processes of the desktop backend, and on game exit they automatically clean, split into rounds and persist to disk as sidecars; the import side coarsely pairs cleaned rounds to an `ExternalTelemetryRun` by challenge window ±1s, stores it in `{DATA_ROOT}/external/`, and injects it into the KovaaK Run analysis snapshot as `sources.external_telemetry`; for the import and data contract see `docs/EXTERNAL_TELEMETRY_IMPORT.md`;
- The L0 Raw Input trace and private parser payloads are not uploaded to the cloud or included in Coach requests; run metadata and local parse results may enter the user-selected Provider only through versioned, field-whitelisted and budget-capped L1-L3 projections;
- In Desktop mode the local API listens only on loopback and requires the current launch token;
- The token is not written to regular logs;
- On Tauri exit, the runtime process trees it manages must be terminated;
- The Desktop UI calls the two local runtimes through shared versioned contracts; the desktop Coach product path must no longer use Python as a request relay for the Node sidecar.

Packaging, signing, notarization, auto-update, Python distribution and cross-platform lifecycle strategies that are not yet stable belong to the Roadmap/follow-up plans and are not presented here as solved.

### 2.2 Web Verification Form

The Web form can run Next.js + FastAPI + worker + Coach sidecar for shared feature development, controlled previews and regression, but it is not a formal delivery form requiring product accounts. Public previews must sit behind environment access controls such as VPN, SSO or a trusted reverse proxy; such access controls do not establish an Aiming Cookie user identity. An owner header sent by the browser itself must not become the trust root for local ownership; the browser/localStorage must not persist long-term Provider secrets, and a controlled local backend still follows the same profile, credential and redaction contracts as Desktop.

### 2.3 Current Product Contract Boundaries

For a new Coach Run, the Coach automatically selects one evidence-level path and does not expose a mode selector to the user:

- `telemetry_multimodal`: Stats + Performance + paired external telemetry (ExternalTelemetryRun) + canonical window; video and Raw Input are not required, and target-side evidence comes from the telemetry ground-truth projection;
- `multimodal`: Stats + Performance + Raw Input + managed MP4 + canonical window;
- `input_native`: Stats + Performance + Raw Input + canonical window; without paired telemetry and video there are no visual conclusions;
- `video_fallback`: Stats + managed MP4; no Raw Input provenance or input kinematics measurements.

The server selects the highest available path in the order `telemetry_multimodal > multimodal > input_native > video_fallback`; if none of the four tiers is available, an Analysis must not be created. All paths must freeze an owner-scoped input snapshot, and results must carry evidence provenance and limitations. Old historical results remain readable, and orphaned Stats/Performance files from before installation can be imported and shown as historical Runs (missing Raw/MP4, analyzed as video_fallback). For the import and data contract of external telemetry see `docs/EXTERNAL_TELEMETRY_IMPORT.md`.

Paused runs are an explicit fail-closed branch in v1: when Stats indicates `Pause Count > 0`, no permanent MP4 is generated, Raw/Performance during the pause is not forcibly marked as canonical aligned, and the Run is not declared ready; evidence may be kept as partial/unavailable for diagnostics. normal and timescale-only (`Pause Count = 0`) continue to use the current permanent MP4 path.

Raw Input addresses the source of truth for input kinematics; target/crosshair relative error and visual reaction moments preferably come from the ground-truth projection of paired external telemetry (not via MP4; fail-closed if the alignment receipt is not accepted), while local MP4 preprocessing is demoted to a fallback and a source of behavioral detail, still requiring a unified time window and quality Gate. Initial release target coverage includes static/dynamic clicking, continuous tracking and target switching; each family may only consume its own verified facts and metrics. Movement aiming without player movement telemetry stays outcome-only, and movement mechanics must not be inferred backward from input or results.

Scenario family routing and the exact ScenarioProfile are two independent contract layers. Every scenario enters a broad-category pipeline through multi-level identification (decision of 2026-08-15): an exact reviewed hash is the precise fast path for known maps; persistent scenario memory confirmed by the user + Coach (`scenario_override`, stored in app-data `config/scenario-overrides.json`, written by `scenario_memory.set` per scenario hash after the user confirms once; confidence is confirmed but it only grants that family's baseline) takes precedence over the `.sce` structure, challenge shape and name layers; Run finalization may generate a bounded, path-free and verbatim-free `scenario_behavior_descriptor.v1` from the same-named local `.sce` and frozen Challenge facts, and use it to confirm the static/dynamic family; the challenge shape derived from frozen Stats/Raw facts (`challenge_shape`, a candidate-level statistical criterion whose threshold values are maintained by code and tests) provides another layer of broad-category candidates above the name candidates; scenario-name keywords only produce broad-category candidates marked `name_heuristic`/candidate and do not constitute scenario identity; when all identification fails, it falls back to static clicking baseline analysis and is marked `scenario_family_unresolved`. An exact reviewed profile remains the sole license for full visual/scenario analysis (target-relative error, target identity or speed, hit association, scenario prescriptions) and must not be reused across hashes just because the family is the same; reviewed hashes whose manifest gate is not activated and all non-exact identifications are downgraded to that family's baseline analyzer. The baseline may only consume natively verified facts such as Raw Input, Stats and Performance; when paired external telemetry is available, target-relative geometry and target identity/speed may be supplied by telemetry ground truth; when telemetry is unavailable, the limitations of missing target-relative geometry, hit association, target identity/speed and scenario prescriptions must be explicitly retained; scenarios with genuinely no analyzable data (e.g. movement aiming lacking player-movement telemetry) remain outcome-only rather than guessing.

The sampling semantics of a Raw Input snapshot must be identified by format version. `ACRI v1` retains read-only compatibility with historical per-report traces; the new 1 ms canonical motion normalization uses `ACRI v2`. Existing rolling v1 snapshots must be deterministically migrated to v2 before capture continues, and the migration must preserve per-millisecond X/Y net displacement, button edges and their order; v1 and v2 records must never be mixed and labeled as a single semantics. Analysis may continue to consume the same `timestamp_ms/dx/dy/buttons` record shape, but provenance must retain the actual snapshot format version.

### Current Coach Run source gate

The new Coach Run analysis contract uses the highest available evidence tier.
Before enqueue, the server validates the allow-listed sources for each tier and
returns only stable missing-source codes plus a bounded path-free summary:

- `telemetry_multimodal`: Stats, Performance, paired external telemetry, and
  canonical time window; Raw Input and managed KovaaK-window MP4 are not required;
- `multimodal`: Stats, Performance, Raw Input, managed KovaaK-window MP4, and canonical time window;
- `input_native`: Stats, Performance, Raw Input, and canonical time window;
- `video_fallback`: Stats and managed KovaaK-window MP4.

The server selects `telemetry_multimodal > multimodal > input_native >
video_fallback` and rejects the Run only when all four tiers are unavailable.
Every created Analysis freezes an owner-scoped snapshot and exposes its
evidence provenance and limitations.

## 3. Stable Data Contracts

Contracts must be versioned, serializable and reusable across Web/Desktop; consumers must not depend on internal Python objects or undeclared fields. The carrying mechanism for frontend/backend wire types is **hand-written mirrors + parity tests** (status quo acknowledged 2026-10-11): `webapp/frontend/lib/types.ts` manually mirrors backend Python dataclass fields (snake_case aligned with wire JSON), the sole consumer of `api-types.generated.ts` is the parity regression test, and the sidecar `/v1` boundary has no OpenAPI generation source. Until generated artifacts are promoted to the consumption source, mirror consistency is enforced by parity tests, not guaranteed by a generation pipeline.

### 3.1 Analysis Result

Minimum semantics:

```text
AnalysisResult
  contract_version
  analysis_type
  input_mode
  analysis_id
  kovaak_run_id (optional)
  owner_id / local_profile
  source metadata
  evidence provenance / availability
  status
  deterministic summary
  diagnosis / prescription
  artifact manifest
  timestamps
  warnings / errors
```

Constraints:

- measured/derived values, events, times, sources, quality and limitations are factual inputs that Coach must not rewrite or recompute; deterministic diagnosis/prescription are traceable candidate observations and initial rankings generated by the rule layer, not unchallengeable final causal conclusions. Coach may combine full action-level processed data, counterexamples, history and knowledge to re-rank, retain or reject candidate explanations, but must not fabricate measurements, override formal metrics, or write hypotheses as facts;
- `analysis_type` must be explicit; flicking/tracking must not be guessed from fields;
- the `input_mode` of both historical reports and new Coach Runs must explicitly distinguish input-native / multimodal / video-fallback / telemetry-multimodal; new Runs use the selection frozen by the source gate and must not be guessed downstream based on whether an MP4 or trace exists;
- `analysis_id` must be bound to a stable reference of its owning Analysis Session (the current wire format is `analysis:{session_id}`); a terminal write must simultaneously verify that owner/local profile, `analysis_type`, `input_mode` and the optional `kovaak_run_id/ref` all match the claimed request; a result that is structurally valid but belongs to another request must fail closed;
- multimodal must not let video redefine already-established input kinematics; when visual validation fails, retain the limited result and a warning, and do not silently relabel the Analysis as another input mode;
- every key metric must be traceable to Raw Input, external telemetry, Performance, Stats, MP4 or a fused computation; missing evidence is expressed via warning/availability;
- Coach may receive versioned, typed, field-allow-listed L1-L3 facts/evidence/diagnosis; it must not receive L0 raw carriers or private parser payloads;
- artifacts are exposed via manifest/stable references, without leaking arbitrary filesystem paths;
- new fields prefer backward compatibility; breaking changes bump the contract version.

### 3.2 Job State

```text
created → uploading/importing → queued → running → done | failed
```

Constraints:

- only terminal analyses (`done`/`failed`) may be deleted by the user;
- state transitions must be idempotent and owner-checked;
- worker leases, heartbeats or an equivalent mechanism must be able to recover stale `running`;
- `uploading/importing` likewise needs a crash-recovery contract and must not block the user forever;
- retry creates a new attempt or explicitly records the attempt, and never silently reuses corrupted state.

### 3.3 Error

Errors must distinguish at least:

- validation / unsupported input;
- local CV / worker;
- KovaaK Run ingestion / source alignment / Raw Input;
- storage / disk;
- Coach runtime / tool;
- Provider network / LLM / credential;
- local ownership / capability.

If a frozen Analysis source snapshot is missing, unreadable or has an inconsistent revision before consumption, it falls under
`input_validation / source_unavailable`; retrying the same snapshot as-is cannot recover it; the user must resubmit
to freeze a new input revision. This error must not carry absolute source-file paths, underlying exception text or tracebacks.

User-facing copy, retryability and internal diagnostic information are layered; secrets, tokens and sensitive local paths must not appear in user responses or ordinary logs.

### 3.4 Artifact Manifest

Each artifact must declare at least a stable id, type, owning analysis, generation status and availability. The UI should not locate outputs by conventional file names on its own; Coach references should also point to stable artifact/analysis identifiers.

### 3.5 KovaaKRun and Evidence Sources

`KovaaKRun` is a local training record independent of `Analysis Session`:

```text
KovaaKRun
  ├─ Stats / Performance source references
  ├─ parsed scenario / challenge / event summaries
  ├─ optional Run-owned local mouse trace
  ├─ optional Run-owned automatic MP4
  ├─ optional paired ExternalTelemetryRun reference (pairing; weak import-side association)
  ├─ capture / finalization / analysis-readiness state
  └─ zero or more Analysis Session references
```

Constraints:

- a Run may exist even without video, without Raw, or with incomplete evidence; an Analysis Session may reference a Run, but a Run does not own the Analysis Session in reverse;
- Stats / Performance raw files remain user-owned; the local `runs/{id}/meta.json` only stores absolute paths, parsed summaries and stable source keys; Aiming Cookie does not automatically copy, move or delete these source files;
- the Raw Input trace is a local managed artifact of the Run, not a cloud artifact; pairing must not be fabricated when there is no valid Performance time anchor;
- the MP4 automatically recorded and cut by Challenge window is a Run-owned managed artifact; it is not deleted along with terminal Analyses. Manually imported MP4s are still handled under the existing boundary between user source files and Analysis-owned managed copies;
- external telemetry is attached to a KovaaKRun via import-side ±1s challenge-window coarse pairing (`pairing.matched_run_ids`), as a weak-association reference rather than a Run-owned artifact: ExternalTelemetryRun and its sidecar are stored in a separate `{DATA_ROOT}/external/` (with an import ledger) and are owned by neither the Run nor the Analysis; analysis snapshots inject it as `sources.external_telemetry`; the contract is in `docs/EXTERNAL_TELEMETRY_IMPORT.md`;
- one canonical Performance Challenge window generates exactly one Run; consecutive runs must each be finalized separately, and repeated watcher observations must be idempotent;
- a Run that meets the minimum conditions after finalization but has no Analysis yet enters `pending_analysis` or an equivalent stable state; unselected Runs do not enter the Analysis job queue;
- Domain Core must retain evidence provenance and missing ranges in results, and must not serialize inferences from a single source as measurements of another source;
- manual storage management of Run-owned Raw / MP4 follows the active automatic capture spec; wholesale deletion of Run metadata, source-file invalidation, unbinding of Run and Analysis, precise tombstones and reconciliation must still be frozen by a separate spec/implementation plan before being allowed.

## 4. Persistence and File Lifecycle

### 4.1 Canonical store

- canonical structured data is saved directly as JSON files under `DATA_ROOT`: `runs/{id}/meta.json`
  (KovaaKRun), `sessions/{id}.json` (Analysis Session/job), `analyses/` (progressive-disclosure results),
  `training/`, `config/`, `profile.json`; SQLite is no longer used;
- JSON files are the single source of truth and are not dual-written with any second database; Coach conversations are persisted by Pi `JsonlSessionRepo`
  as `conversations/{id}.jsonl`;
- once a Coach command journal `(owner, command_name, idempotency_key)` record is established,
  its `parameters_digest` must not be replaced by later writes; even if the application layer's check-then-write races, the write point must
  return a stable conflict; a later reservation claimant with the same digest must replay the existing record
  and must not execute side effects again; a reservation conflict on a confirmed write must roll back the confirmation consumption;
- cross-device migration uses explicit export / import;
- file writes, deletions and crash recovery must be testable and idempotent, and converge in tombstone / reconciliation order;
  on failure they must not leave half-written state or orphan workspaces.

### 4.2 Managed workspace

The managed root directory contains Run-owned evidence, Analysis-owned workspaces and recoverable incomplete capture data. Import and capture writes must be streaming/bounded, check free disk space, and ensure paths still lie within the managed root after resolution.

Deletion contract:

- deleting a terminal analysis deletes its managed inputs/artifacts;
- user raw source files are not deleted;
- deleting a terminal Analysis does not delete the Run-owned Raw trace or automatic MP4;
- record state and file deletion must have a recoverable ordering (e.g. cleanup after commit, tombstone or reconciliation);
- orphan/partial workspaces can be identified and reclaimed after a crash;
- KovaaKRun source files may be moved or deleted by the user outside the app; the UI must express source unavailable and must not treat a broken path as analysis success;
- retention, deletion and orphan cleanup of Raw Input traces and Run metadata must not be inferred from current implementation defaults and must have an explicit contract;
- Storage must be able to report total usage and distinguish at least Run recordings, Raw traces, Analysis artifacts and incomplete capture data;
- in v1 the user manually removes Run-owned MP4, Run-owned Raw trace or incomplete capture data separately, and the deletion impact must be explained first; Run metadata, existing Analyses and user source files are retained, and related evidence references change to unavailable;
- silent automatic quotas, TTLs, oldest-first cleanup or "one-click clear all data" for Run-owned evidence are not enabled; low-level Raw / encoded-video capture buffers are not finalized Run evidence. Encoded video is bounded-overwritten by the most recent 300 seconds of wall-clock time; Raw's physical retention may be longer, but the shared guarantee for a complete automatic Run only extends to 300 seconds;
- precise deletion transactions, tombstones, failure recovery and concurrency semantics must be frozen tests-first by the active implementation plan.

### 4.3 Coach data ownership

Coach is the user relationship layer and does not belong to any single analysis session:

- Users can have Coach conversations not bound to any analysis, and can also reference 0~N analyses;
- Conversations, relationship state, and user-visible runs/events must belong to the Coach layer;
- Deleting an analysis only makes its references unavailable/deleted; it does not cascade-delete conversations or long-term profiles that already exist;
- Analysis-session-scoped chat may only serve as a migration compatibility layer and must not become a dependency for new features;
- If the schema, summary/window switching, long-term profile, or Pi session projection need to change, they must be frozen separately by an active spec/plan.

Guided teaching's persistent state also belongs to the Coach layer, but it does not replace the Training Plan or training facts:

- Each owner has only one guided teaching state (`teaching/session.json`, schema `coach_teaching_session.v1`); it stores only the current phase, restricted fields of the current lesson (observation, candidate explanation, cue, single changed variable, practice reference), completed lesson history, and pause reason. It does not store Raw data, paths, Provider secrets, or unconfirmed training results;
- The teaching session's candidate explanation, cue, single changed variable, and retest intent are teaching process state. Training Plan items, executions, and retests remain independent, owner-scoped formal facts, persisted to disk only via coach-runtime's typed write commands (`training_plan.item.add` / `training_plan.execution.record` / `training_plan.retest.record`);
- The teaching flow is carried by the `teaching` skill at the prompt layer: the loop's phases, the single-variable principle, and progression discipline are written in SKILL.md, and every step of progression is persisted to disk via `teaching_session.update`. The `TeachingTurnContract` type is only a field reference and does not require per-run snapshots;
- Session progression, pausing, and stopping due to discomfort are validated and executed by the `teaching_session.update` write entry point: this command is a native coach-runtime write command that atomically writes `teaching/session.json` and enforces phase-transition legality and the lesson field whitelist according to teaching-policy; there is no planner, confirmation mechanism, or contract snapshot. The Provider cannot declare completion, bypass write-entry-point validation to choose state transitions, or upgrade a candidate mechanism into a measured fact;
- Analysis/history is the single source of truth for metric comparability and meaningful-change policy. When no repeated-measurement error, worthwhile change, and necessary guardrails are registered for the exact metric/version/conditions, a non-zero delta must remain inconclusive; Profile may only display exactly equal comparable values as stable and must not display arbitrary non-zero differences as improving/deteriorating;
- Mathematically equivalent displays of a ratio may retain its original unit semantics (e.g., a ratio with a clear source displayed as a percentage). What the local validator blocks is unsourced semantic extension, good/bad judgments, occurrence frequency, or causal explanations, not the equivalent format itself;
- Deleting an Analysis only makes the corresponding evidence ref in the session unavailable; it does not delete the session, messages, or already confirmed training facts. If the session cannot safely continue teaching, the teaching flow must return to intake / unresolved rather than guess substitute evidence.

### 4.3.1 Limited KovaaK score sync and training stage progression

- v1 integrates only one reviewed, versioned course catalog shipped with the product. It freezes 39 two-stage item pairings, source course classifications, and optional exact local ScenarioProfile refs; it is not a second Scenario Registry, and external names cannot replace local hashes. External authors, course codenames, and stage names are internal provenance and are not used as user-facing feature names;
- A Steam Profile URL or 17-digit ID must be explicitly submitted by the user with consent to its use. The user may save one normalized Steam ID of their own in the local owner scope for subsequent explicit manual refreshes; it is independent of the Benchmark snapshot, and deleting the connection does not delete existing scores. A temporary Profile submitted in chat exists only as an in-memory binding for the current turn; it is not written to Benchmark, messages, trace, audit, confirmation, or Training Plan, and does not affect the user's historical scores. Neither type of identity may enter LLM Provider requests, Coach context, regular logs, public exports, or telemetry; temporary input must be replaced, before reaching the LLM, with an opaque ref that is valid only within the loopback bridge.
- The KovaaK web backend has no stable public API contract. Sync must set timeouts, fully validate 39 known, non-duplicate scenarios for each of the two stages, and atomically write to the existing `training/scores.json` (benchmark records). If either stage fails, no partial snapshot is written, the last successful data is retained, and the availability of Analysis, History, or Coach is not affected;
- Coach receives only a versioned, de-identified, size-limited score summary: course version, sync time, completion, item names, high scores, item tiers, and order of items to check. Scores only help choose which item or difficulty to check first; specific movement problems must still come from the current Analysis and Registry;
- The lower stage still completes teaching via the existing exact Analysis, Training Plan item, execution confirmation, and matched retest. Coach may suggest the corresponding higher-stage item only when a confirmed retest result is produced by a registered improvement policy with exact metric/version/conditions evidence, or when the user explicitly confirms a subjective result as improved; any non-zero delta in the current Analysis metric does not automatically constitute improved/worsened. That suggestion is the next stress test and a new baseline, not a successful transfer;
- When a higher-stage item has no reviewed exact hash / analyzer contract, only item-name-level suggestions may be shown; it cannot generate a formal Training Plan item, comparable Analysis, or transfer conclusion. Once exact identity is obtained, the existing 11-field plan item and confirmation continue to be reused; no course-progress state machine is added.

### 4.4 Coach evidence boundary

- L0 raw carriers and private implementation objects (Raw trace, MP4/frame, raw Stats CSV, Performance protobuf, absolute paths, private parser payloads, and unknown fields) stay only in the local Runtime/managed artifacts and cannot enter Provider requests, Coach tool results, messages, traces, regular APIs, or logs;
- L1 CanonicalSourceFacts, L2 DerivedEvidence, and L3 diagnosis/profile/plan must be versioned, typed, field-whitelisted, and carry provenance, completeness, and limitations; complete normalized facts are not the same as raw carriers or future unknown fields;
- L2 must retain all movement-level processed event rows defined by the analyzer: every flick/click for static, every acquisition/click for dynamic, every episode/change/loss/reacquisition or fixed analysis window for tracking, and every leave-to-first-outcome chain for switching. They may stay in local artifacts and be consumed via fixed query operations, but must not be reduced to a few representative segments or a whole-run summary; EvidenceSegment is mainly an anchor for explanation and local video playback;
- Once the user enables Coach and selects a Provider, bounded L1-L3 context/tool results are ordinary Coach turn data, and no per-Run consent is added. Owner, capability, budget, and audit boundaries are still enforced at the local bridge;
- Under the current contract, MP4 is used only by the local deterministic preprocessor to generate numeric signals/events/confidence; when paired external telemetry is available, the frozen ground-truth sidecar is projected by the telemetry producer into a visual_result with the same shape as CV (preferred path, bypassing MP4; fail-closed when the alignment receipt has `alignment.accepted != true`), and only falls back to CV when the producer fails and video is available. Coach references EvidenceSegment, and the user plays local segments in the UI. Future vision models must establish a separate versioned contract that specifies user authorization, restricted segments, Provider, budget, retention, and the `model_inferred` boundary.

#### Backend-to-frontend handoff contract

The production frontend consumes only the following versioned backend boundaries; it does not read Analysis-owned artifact files, parse raw carriers, or duplicate Coach command logic:

- `GET /api/sessions/{analysis_id}`: reads the owner-scoped, validated `AnalysisResult` summary;
- `GET /api/sessions/{analysis_id}/evidence-segments`: reads `frontend_evidence_segments.v1`, containing safe EvidenceSegment metadata, coverage/confidence/limitations, and `evidence_segment_playback.v1` seek anchors relative to that Analysis's canonical window; it does not contain frames, MP4 bytes, paths, or parser payloads;
- `GET /api/sessions/{analysis_id}/video`: streams playback only when an owner-scoped managed MP4 is available; the frontend seeks using the relative millisecond anchors from the previous endpoint;
- `/api/coach/tools/execute`: used only by the Coach bridge; all evidence drill-downs remain constrained by bridge reachable refs, owner, cursor, and budget;
- `POST /api/benchmarks/sync/kovaaks`: manually refreshes limited KovaaK scores after explicit user consent; failure does not overwrite the last successful snapshot, and the response does not echo the Steam Profile URL or ID;
- `/api/kovaak-connection`: connected-account status, settings, and removal in the local owner scope; public responses do not echo the Steam Profile URL or ID;
- `POST /api/kovaak-connection/refresh`: manually refreshes limited KovaaK scores using the connected account; no connection or an upstream failure does not overwrite the last successful snapshot;
- `POST /api/training-plans/{plan_ref}/items`, `POST /api/training-plan-items/{item_ref}/executions`, `POST /api/training-plan-items/{item_ref}/retests`: removed along with coach dead code during the SQLite→JSON rewrite, and **are no longer existing HTTP boundaries**. Training fact writes are persisted to disk directly by typed native commands registered by coach-runtime: `training_plan.item.add` writes to the items registry in `DATA_ROOT/training/plan.json`, and `training_plan.execution.record` and `training_plan.retest.record` append to `DATA_ROOT/training/history.jsonl`; `GET /api/current-training` is a read-only projection of the training card. These three kinds of training fact writes currently have no independent confirmation/grant gate (`decideConfirmation` always returns null, and `/v1/confirmations/:ref/decision` returns 404 for any ref); compliance is constrained by the teaching skill's phase contract and prompt discipline. The model must not disguise inference, silence, or chat tone as completed practice, subjective feedback, or retest results.

After an Analysis is deleted, the above Analysis/Evidence refs return unavailable/deleted semantics; existing Coach messages, profiles, and training history are not cascade-deleted.

### 4.5 Coach Knowledge Registry

- The official Coach knowledge base is a read-only, Git-reviewed product asset released with product versions, and is also the default resident profile; it does not belong to any owner, Analysis, conversation, or Provider. Users can switch knowledge profiles by locally importing third-party knowledge packs (see below); this does not change how the official profile is released and reviewed;
- At any given time, only one versioned Registry (the official profile or the currently activated knowledge pack) is the canonical knowledge source for both the Python and Pi TypeScript runtimes; maintaining separate copies of the content in the two languages is forbidden;
- Markdown research, theory, community, and prescription materials serve only as source evidence and editorial review input; they are not read directly by the model at runtime or injected wholesale into context;
- Analysis result JSON carries only the registry/entry/version/source refs actually used; it does not copy Registry content, nor is it double-written with static assets;
- Metric definitions, kinematic mechanisms, diagnostic applicability, academic research, community cues, prescriptions/verification, Tracking, and body/tension candidate hypotheses can all enter the Registry, but must retain source level, highest claim, limitations, and counterevidence;
- Body, tension, grip, sensitivity, and hardware content, absent direct sensors or comparable experiments, can only be `experimental` candidate hypotheses and must not generate measured/deterministic root causes;
- Registry capability uses a strictly increasing prefix: `explanation_only` → `diagnosis_support` → `candidate_experiment` → `scenario_prescription`. Consumers must explicitly request the required capability; the Provider may phrase things naturally but must not elevate a lower-privilege entry into a diagnosis, experiment, or prescription;
- `explanation_only` carries no cue, dose, or retest; `candidate_experiment` must carry a reversible cue, dose guardrail, matched retest, and stop rule; only `scenario_prescription` may bind to an exact local scenario and a near-transfer retest;
- Registry version, schema, and entry refs must be explicitly validated and fail closed; changes to entry content, fields, or capability semantics must bump `entry_version` and must not reuse an existing `knowledge:<id>@<version>`; historical v1/v2/v3 are exactly readable by their original version, and new versions may only be released through the same loader/query API. An online knowledge store / automatic distribution, resolver, and Provider-authored knowledge state remain forbidden — third-party knowledge packs are only imported locally by the user and never enter any online catalog or silent distribution (see below);
- Third-party knowledge packs and the official profile form a "profile" switch: only one active knowledge profile exists at any time, and activation means whole-library replacement — knowledge materialized artifacts are rebuilt as an entire directory from that pack's registry (and its mapping, if any), with no layering, merging, or per-entry mixing; if the activation config is missing, corrupted, or points to a bad pack that fails validation, it fails closed back to the official profile and leaves a user-visible fallback record. The local contract for pack format, manifest, and import validation is frozen by [`sdk/knowledge-pack/SPEC.md`](../sdk/knowledge-pack/SPEC.md);
- The scenario registry (`knowledge/scenarios/`, measurement contract: hash → allowed_analyzers / allowed_metric_families) is not replaced with knowledge packs and is always official; `scenario_prescription` entries in third-party packs may only reference scenario refs already reviewed in the official scenario registry and must not fabricate their own scenario profiles;
- Official diagnostic rules are carried by versioned mapping data under `knowledge/mapping/` plus deterministic engine evaluation; the built-in Python rules from before the migration are frozen as a fallback: they only guarantee that the analysis loop is not interrupted when the mapping is missing or corrupted, they no longer evolve, and threshold and rule adjustments change only the official mapping data;
- The mapping vocabulary freeze commitment has two tiers: `signals` / `metric_keys` / `observation_refs` are a hard contract for third-party authors — additions only, no changes or deletions, and renaming or deleting is breaking; `limitation_tokens` / `row_fields` / `row_classifications` / `row_filters` are product-owned and only referenced by authors, and product-side renaming or deletion is handled explicitly as a breaking change, with no silent drift;
- New `analysis_result.v2` issues may carry an `observation_ref` and a paired `knowledge_registry_version` / `knowledge_entry_refs`. Producers may only reuse observation refs already declared by the Registry; local observations without exact coverage may still be displayed but do not receive authorization for Coach teaching or Training Plan writes;
- Coach resolves preferentially by exact version, single entry ref, and observation ref; explicit `metric:*` serves only as a consistency check. Unknown, deactivated, or mismatched refs fail closed; historical signals lacking refs can only be displayed as legacy data and cannot be used to compile new prepared Training Plan items;
- Analysis does not copy the Registry's definition/cue/dose/retest content. After obtaining Registry content that passes capability, the Provider may naturally rephrase it, but must not elevate capability or generate new knowledge refs;
- The first version only allows bounded deterministic retrieval based on explicit topic/signal alias/metric/use; embeddings, online search, or LLM similarity must not trigger a formal diagnosis.

## 5. Coach Agent Runtime

The Coach runtime is built on the in-project Pi source baseline, maintained directly and productized by Aiming Cookie, and is not constrained by ongoing compatibility with upstream.

Boundaries:

- Queries, creates, modifies and executes the capabilities available to the current local profile through the same stable product commands shared with the UI; Coach is not a read-only projection, and must not bypass local ownership, capability or confirmation policies;
- Coach holds overall judgment authority over diagnoses: it should be able to inspect the coverage, condition distribution, supporting evidence and counterexamples of the full processed event table, and explicitly accept, downgrade or reject candidate diagnoses from the rule layer; it does not hold authority to recompute official metrics, and must not write chat inferences back as measured facts;
- Tool calls, failures, confirmations and result locations must produce visible events;
- The sole content source for knowledge retrieval is the versioned Registry. At runtime it is materialized as `DATA_ROOT/knowledge/index.json` and `knowledge/entries/`; Coach uses a restricted `read` to locate entries via the index's signals / metric_refs / topics and then reads the full entry text; no second knowledge store is set up, and research Markdown is never injected wholesale into the context. The Python-side `query_registry` scoring match is **not a conversational retrieval path** — it only generates deterministic knowledge citation annotations on the analysis-artifact side (diagnosis static citations and expected_entry_ref narrowing for family candidates), consumed by overview and regression tests; the two form a division of labor of "model-selected retrieval + local deterministic annotation", not dual-track retrieval;
- General-purpose coding-agent permissions must not be exposed to product users without bounds;
- workspace, filesystem, shell, network and secret permissions follow least privilege;
- When there is no LLM or Coach is unavailable, the deterministic diagnosis loop remains complete.

### 5.1 Product command authority

- Registered product operations that the user's current message explicitly and unambiguously requests (including consequential operations such as deletion) are executed directly, without adding a second confirmation merely because the operation has consequences;
- Consequential operations that Coach infers or proposes on its own, but that the user's current message did not explicitly request, must first have their impact explained and obtain confirmation;
- Command handlers independently perform ownership, capability, state transition, stable-ref reachability, idempotency and audit checks;
- Secret/credential input, OAuth/device-code interactions, system/privacy permissions, file selection, real-world training and subjective facts do not enter Agent execution; they can only be received by the trusted UI, with Coach waiting for verification;
- Coach may use restricted file tools to read and write the current `DATA_ROOT` (`read` / `ls` / `edit` / `grep` / `find` / `write` for unmanaged files), must not escape to arbitrary paths, and must not use `write` to rewrite managed product state (training plans, teaching sessions, scenario memory, calibration, peripheral configuration, KovaaK connection). Such state must go through registered typed product commands. On top of this, the product registers the general-purpose tool `bash` and the networked tools `web_search` / `fetch_page` (signed off 2026-10-10: accepted as a legitimate tool surface under the local single-user security scale). The resulting known accepted surface: `bash` can read any file on the host (including the plaintext Provider key and membership JWT in `config/provider.json`, whose plaintext persistence is itself the local-first trade-off accepted in §5.2), and `fetch_page` can send HTTP to any address — both are treated at the scale of a local single-user desktop app, without cloud-service-level isolation; arbitrary Tauri invoke and simulated input remain unregistered.

The Guidance layer only performs deterministic product orchestration (guiding the user to the correct UI control, prefilling non-sensitive values, waiting for and verifying state); it is not a second Agent runtime.

### 5.2 Provider, model and authentication

Whether Coach is available depends on whether the current local profile has selected and connected a working LLM Provider/model. A Provider may require no authentication, or may require an API key, OAuth, device-code or other authentication methods supported by Pi; authentication happens only between the user and the model service.

Stable boundaries:

- The pinned Pi built-in provider/model catalog is the product catalog; Aiming Cookie does not maintain a second provider/model allow-list, and all built-ins supported by Pi must be dynamically exposed and wired up as selectable options; on this basis, the selectable set for built-in profiles is overlaid with a "discovery layer": a built-in Provider with configured credentials uses those credentials to read its official `/models` in real time, and the discovered ids are persisted to the local `config/discovered-builtin-models.json` and merged into the catalog (metadata is still inherited by id from the pinned Pi catalog, with default capabilities for misses), which does not constitute a second manually maintained allow-list (signed off by Diandian on 2026-10-10, magpie-style dynamic list);
- Beyond the sources above, the product catalog always injects one official membership profile `Aiming Cookie (Recommended)` (`aiming-cookie-relay`, contract frozen 2026-09-19, landed in WP-C; backfilled 2026-10-11): browser login + deep-link ticket exchange obtains a JWT, stored as that profile's credential (following the existing plaintext local contract of `config/provider.json`; the frontend never touches the plaintext JWT); AI requests always target member-gateway's OpenAI-compatible membership endpoint, with the model locked to `deepseek-v4-flash`; membership entitlements (subscription/quota pool/trial) are governed by the real-time delivery from the accounts Worker `/api/me`, and must not be inferred from JWT contents or the URL. This profile is a parallel supply option, not a trimming of the built-in catalog or a second allow-list; the old official relay's per-key-billed balance endpoint has been retired to an `@deprecated` compatibility path, and membership-profile quota is now delivered by `/api/me`;
- Custom profiles use an explicit `OpenAI-compatible` or `Anthropic-compatible` protocol and store at least the provider name, base URL, API key configuration status and model ID; the protocol must not be guessed from URL text. The Anthropic-compatible base URL is the service root address, and Pi is responsible for appending the `/v1` path; a trailing `/v1` in historical input is normalized to the root address on save and at runtime. Before connecting, the model list may be briefly read using the corresponding protocol, but the API key must not enter public responses, logs or browser storage; the current owner/profile's selected provider/model is the local canonical selection;
- The API key may be persisted in plaintext in the app-owned local `config/provider.json` as a local-first trade-off; an OS secure store may be a later enhancement, but is not a prerequisite for implementation or release;
- The UI/API allows set/replace/delete/read credential; in the local app the API key can be read back so the user can confirm the configuration. Statuses such as `configured`, `auth_mode`, `credential_source`, `needs_reauth` and `last_test` are still returned;
- The completion write of an auth/refresh operation to credential state must be bound to the revision at which it started; neither the successful credential nor the failure `needs_reauth` flag of an old operation may overwrite or pollute a new credential the user has since substituted;
- `LLM_PROVIDER` is retained only as a legacy environment compatibility entry and must no longer serve as the source of truth for provider/model; migration must preserve explicit selections and must not silently rewrite the obsolete `deepseek-chat` to another model;
- An active Coach turn may only use the owner's currently selected local profile; the Analysis worker must not load a Provider or generate narration; the new `analysis_result.v2` retains only a `not_requested` / `null` compatibility envelope, and old v1/unversioned narration remains readable; fixed DeepSeek unit-price estimates, `LLM_DAILY_BUDGET_CNY` and legacy `llm_cost_cny` must not gate or account for selected-provider requests unless a provider-specific usage/currency contract is established first;
- The provider/model catalog, API key/ambient auth, OAuth/device-code, and OpenAI-compatible / Anthropic-compatible calls are carried by Pi's provider/model/auth abstractions; Aiming Cookie is responsible for local profile/credential persistence, owner/profile selection, the turn/sidecar bridge, readiness, migration, error presentation and redaction;
- A tested selected Provider must exist at first onboarding and before every Analysis is created; when later Provider requests fail, the saved record is kept, and Coach displays the error and guides the user to fix it in Settings, without falling back to local Provider-less analysis; Provider-to-Provider fallback is not enabled for now;
- Pi coding-agent and general-purpose workspace tools belong to a separate capability boundary and are not automatically registered or exposed because the Pi provider/runtime is adopted; the product registers only an explicitly signed-off set: restricted app-data file tools, typed product commands, and `bash` / `web_search` / `fetch_page` (see §5.1, signed off 2026-10-10);
- First launch uses the non-skippable Provider onboarding as the main path; the Provider and the authorization and enablement of Windows Raw Input/window replay capture are all hard gates for entering the main workspace. Later Provider failure does not fall back to onboarding; the Coach conversation provides the error and a Settings recovery entry.

### 5.3 Coach explanation rich presentation contract (coach_presentation.v1, 2026-10-28)

Coach replies may carry restricted rich UI segments (Generative UI; product semantics in PRD §7 Phase B). Stable contract:

- **Format and splitting**: The model outputs DSL in the body as a ` ```openui-lang ` fenced block (OpenUI official inlineMode), interleaved with text; it is projected directly from the raw reply, without introducing `]]>openui:` host wrapper lines. The sidecar's presentation normalization (`normalizeUserFacingText`) does not apply to openui segments — segments are first cut out by a **stateful splitter**, and the existing normalization and secret redaction are applied only to text segments; DSL is exempt only from format cleaning, not from redaction, budgets or component restrictions. The splitter and the frontend use the same frozen grammar fixture (CRLF, unclosed fences, fence-like text and similar language identifiers must never be misrecognized).
- **Presentation projection**: The presentation boundary consumed by the UI is `coach_presentation.v1`: `{schema_version, message_id, run_id, revision, generation_status, cause?, segments}`; `generation_status ∈ streaming|completed|stopped|interrupted|failed` (generation status, not equal to frontend rendering success); a segment is `{id, kind:"text", text}` or `{id, kind:"openui", library_id, library_version, source}`. Each update transmits a full snapshot, `revision` increases monotonically, and an old revision must not overwrite newer state; the four paths of SSE, polling, completion response and history replay use the same projection semantics. Raw model output is still persisted to disk in full as JSONL, with zero migration of historical messages.
- **Component deny list (library contract; signed off by Diandian on 2026-11-02, reversed from an allow-list to a deny-list model)**: The frontend registers **all presentation components** of the base library (@openuidev/react-ui genui-lib) — the full chart family (Bar/Line/Pie/Scatter/Area/Radar/HorizontalBar/Radial/SingleStackedBar+Series/Point/Slice), tables, tabs, accordions, steppers, tags, lists, the card family, the Image trio, the form input family, Modal, etc. — and safe components added upstream take effect automatically; the sole denied component = `MarkDownRenderer` (it renders arbitrary HTML/scripts, while this app's webview holds the Tauri IPC bridge and the CSP does not restrict script-src, so injected scripts amount to an app takeover). Three restricted overrides must be kept: Markdown presentation in TextContent/Callout goes through the frontend sanitizer (CoachMessageText restricted node tree, not via MarkDownRenderer), and Button/IconButton only carry `@ToAssistant` actions. `library_id + library_version` are still driven from a single constant source for prompt generation and transport validation. Zero iframes (a sandboxed rendering origin is the proper solution for later fully open HTML, to be filed as a separate project), CSP unchanged. The action layer is unchanged: the host onAction only recognizes continue_conversation, Query/Mutation statements are rejected by the rendering state machine (read/write boundary = user gesture), and @OpenUrl/@Run/@Set/@Reset/$binding are not included in the model guide. On the dependency side, @openuidev/react-lang and react-ui must resolve to a single React instance and a single react-lang instance.
- **Budgets**: A single UI segment ≤64 KiB, a single reply defaults to 1 openui segment with ≤2 charts; exceeding limits is not silently dropped — truncation/rejection must be presented with a cause. The existing text truncation budget of the streaming presentation pipeline must not break valid segments (openui segments use a separate budget; see agent-runs partial handling).
- **Failure presentation and diagnostics** (signed off by Diandian on 2026-10-28): Generation status and rendering status are separate. cause must at least distinguish `parse_error / unknown_component / render_error / unsupported_library / budget_exceeded / process_interrupted / stopped`; the interface keeps valid content plus a short, neutral notice, without piling technical errors on the user. Developer diagnostics must record the session, message/run/segment, revision, library version, generation/rendering status, failure stage and stable error code, written to the existing local `logs/frontend.log` and exported with the diagnostics bundle; DSL, user body text, credentials or raw exception content are not recorded. Incomplete content interrupted by a process restart must not be presented as a final result; old snapshot presentation must be marked incomplete. The frontend maintains a local `rendering|ready|degraded|failed` rendering status, and client-side rendering errors must not masquerade as sidecar generation failures.
- **Action permissions**: `@ToAssistant` means "a user gesture initiates a new turn" — a click goes through the existing message-sending flow with user-confirmation semantics, carrying the source marker `{schema_version:"coach_ui_action.v1", interaction_id, message_id, segment_id, kind:"to_assistant", message}`; it is not a general-purpose action bus and must not directly execute product commands. Buttons are disabled in streaming/degraded/interrupted states; history replay does not automatically execute actions; `@OpenUrl`, @Run/@Set/@Reset, Query/Mutation and action context are not opened (input controls such as forms may render, but the submission surface will be opened separately as the action layer expands).
- **Data honesty**: UI segments may only carry analysis data that Coach has already read; chart numbers and text explanations share the same source, preserving units and definitions; DSL expressions are forbidden from recomputing official metrics or generating new measurement conclusions. The acceptance endpoint is reconciling the final presentation on the user path against official data, not merely testing that rendering succeeds.

## 6. Local Ownership and Security

- Desktop local data belongs by default to the current OS user/local profile; the internal `owner/profile` fields express local data isolation and stable references, and do not represent a cloud user identity;
- Windows Raw Input is off by default; first-time enablement must have an explicit opt-in and an explanation of the capture scope;
- Raw Input only allows relative mouse input within the KovaaK process gate; capturing keyboard input, absolute desktop coordinates or background input from other applications is forbidden;
- Automatic screen recording may only capture the KovaaK application window; capturing the full desktop, other application windows or system notifications is forbidden;
- The automatic video main path must keep the WGC surface, color conversion and hardware encoding within the GPU path; degrade independently when hardware encoding is unavailable, the adapter does not match, or the video queue has backpressure; when both tiers of hardware encoder enumeration (global and capture-adapter LUID) are empty or neither is suitable, the automatic path degrades in a controlled manner to the third-tier software encoder (Microsoft H264 Encoder MFT, SYNCMFT|SORTANDFILTER) — the encoder path is recorded in the diagnostics bundle, the replay buffer stays bounded, and the known limit is an encoding tail latency of about 267ms; beyond this, never silently fall back to any other sustained CPU encoding;
- Raw Input traces, MP4s, raw CSV/protobuf and private parser payloads never enter Provider requests or ordinary logs; Coach may only consume bounded normalized results returned by the local broker within the L1-L3 contract;
- The Desktop loopback API is restricted to host/origin exposure; on every launch Tauri generates a random high-entropy launch-scoped token (`AIMING_COOKIE_DESKTOP_TOKEN`), which is not persisted and not written to ordinary logs;
- The Web preview may only be accessed in controlled environments; external VPN/SSO/proxy access control is not packaged as a product account;
- All artifact, Coach and History reads and writes uniformly validate the local profile, stable references and capability;
- Provider secrets never enter AnalysisResult, Coach context/messages, ordinary logs, diagnostics or exports. The app-owned local `config/provider.json` is persisted in plaintext per the local-first contract, and the API key can be read back so the user can confirm it. OAuth/API key state must be recoverable and auditable.
- Queries, navigation, and registered product operations that the user explicitly requests in the current instruction may be executed directly, without an additional second confirmation due to deletion, overwrite or other consequential classification;
- A consequential operation that Coach proactively infers or proposes, but that the user's current message did not explicitly request, must first have its impact explained and receive confirmation;
- Credential/secret input, Provider OAuth/device-code interaction, system and privacy permissions, file selection, real-world training and subjective facts are not registered as Agent-executable operations; they can only be received by trusted UI, with Coach waiting for verification; all Agent operations and guidance results must retain safe, auditable results.

## 7. Operations and Observability

The stable release baseline should cover:

- Lifecycle management for the API, worker, Coach runtime and Desktop child processes;
- liveness/readiness;
- structured logs with correlation ids;
- queue depth, running age, failure, duration, disk usage;
- Recovery from stale jobs, partial imports, orphan workspaces and runtime crashes;
- Capture Coordinator / Run Finalizer state, incomplete capture data, disk usage by type;
- Separate error statistics for process detection, window capture, Raw Input, Stats/Performance, finalization/alignment, CV, storage, Coach, LLM, Provider auth and local capability;
- Layered Gates for core/backend/frontend/Desktop/real material/E2E.

Specific current gaps and the latest verification results are written only in `PROGRESS.md`.

## 8. Evolution Constraints

Ordering principles:

1. First ensure the Capture Coordinator, post-hoc Stats/Performance Run finalization, Raw/MP4 Run-owned evidence, user selection and manual storage management are reliable; then freeze unified time, scenarios, normalized evidence and the bounded Coach broker, and wire up the dedicated analyzers for static/dynamic clicking, continuous tracking and target switching;
2. Complete the full Pi catalog, selected provider/model, local credential persistence, the Provider authentication methods supported at first release and first-time onboarding, then restore the user-reachable analysis workspace, training record selection, video/data linkage, full Provider Settings and the Coach sidebar; OAuth/device-code can be integrated later and does not block the first-release loop;
3. Freeze and implement recovery contracts for source unavailable, Run/trace deletion, import/delete/runtime crash, etc.;
4. Complete Desktop packaging, Windows real-machine verification, static Landing/release distribution and the release pipeline;
5. Complete the cross-family quality, fixture, real Run and Coach usefulness Gates; movement aiming without movement telemetry remains outcome-only;
6. Explicit export/import, cross-platform capture, peripheral recommendations, future vision models and long-term hardware extensions proceed after the core loop is verified.

Never use UI rewrites, the Desktop shell or remote services to mask local data lifecycle problems; and never let the recommendation ecosystem, future vision models or long-term platform extensions block the complete first-release Coach loop.

## 9. Document Relationships

- The PRD determines product goals and scope; this document only elaborates the system contracts.
- The Roadmap determines implementation order and release Gates; Progress records current facts.
- Design materials and historical plans serve only as optional references; they do not authorize an executor, nor do they constitute development process thresholds.
- Code and tests can prove "what has been implemented", but cannot silently modify the long-term boundaries defined in this document.
