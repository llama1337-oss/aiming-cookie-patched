# Aiming Cookie — Product and Engineering Roadmap

> **Positioning: future sequencing and release conditions.** Product scope is defined by [`PRD.md`](PRD.md), system contracts by [`ARCHITECTURE.md`](ARCHITECTURE.md), and current completion status by [`PROGRESS.md`](PROGRESS.md). This document does not maintain a day-by-day log, commit lists, or test counts.

## 1. Current Release Definition

The current goal is to progressively reach **a complete Desktop Coach loop that users can actually complete**:

```text
process-gated Raw + KovaaK window capture → post-hoc Run finalization / selection
→ static/dynamic clicking, continuous tracking, or target-switching analysis
→ bounded evidence-backed Coach → local history, plan, and retest
```

The project is currently in **closed beta** (released to beta users starting with v0.1.7; as of 2026-09-13 the current version is v1.0.1, with a built-in auto-update pipeline). Capture Coordinator, KovaaK window recording, post-hoc Stats/Performance Run finalization, pending-analysis selection, and Run-owned storage management have an implementation and automated/field verification foundation; Raw Input 1000 Hz canonical normalization has been completed with automated and real-world testing; starting 2026-09-06, the core data capture path added three external telemetry channels (RPM target/camera + OS Raw Input) as persistent companion-hosted processes, while the Raw/window recording main path itself is unchanged. The real Tauri packaging/release pipeline has been validated by the actual releases of v0.1.10–v0.1.15 and v1.0.0, v1.0.1 (installer + NSIS + updater trio + landing page switchover); the engineering Gates still open are Tracking latency and AMD/Intel support (v1 does not make AMD/Intel physical validation a release blocker). For the complete Coach, the backend unified time, scenarios, evidence, dedicated analyzers, profile/plan/retest, and the formal frontend Tasks 1–7 have been built and pass current automated/Focused Desktop verification; input-native is a formal but bounded degraded path (the CV video tier has been retired, see PRD §14), and real-world field and release Gates are still maintained separately. Static, Dynamic, Tracking, and Switching each currently have one active exact scenario, but single-machine NVIDIA evidence does not constitute a commitment to AMD/Intel support.

The complete v1 takes the PRD's static/dynamic clicking, continuous tracking, and target switching as launch scope; movement aiming remains outcome-only when player movement telemetry is missing. The product retains the non-skippable Provider + capture authorization onboarding, local long-term History, Coach, notifications, failure handling, import/export, and transparent affiliate monetization; the local diagnostics loop does not require a product account. The monetization model follows the PRD 2026-09-06 revision (official hosted plans + BYOK dual track; the plan/registration/subscription/payment pages are a self-built sales pipeline, see "Current Priorities").

The current analysis strategy is for Coach to automatically select `telemetry_multimodal > input_native` (starting 2026-10-24 the local CV video tiers `multimodal`/`video_fallback` are retired, see the same-day decision entry in PRD §14). telemetry_multimodal means telemetry ground truth first (paired external telemetry + KovaaK stats + canonical window), and input_native means input evidence first (Stats + Raw Input + canonical window); paired KovaaK telemetry is authoritative for ground truth, and MP4 is kept only as an intuitive replay for humans and for locating problems, and is no longer an input to any analysis path. No user mode selector is provided. When neither tier is available, no Analysis is created, and Coach explains the missing sources and remediation actions. Stats/Performance files that existed before installation can be imported and displayed as historical Runs (which do not satisfy any analysis tier).

## 2. Current Work Priorities

### Signed-Off Schedule (2026-09-13, to execute after the 1.0.1 release)

1. **Test investment (start immediately after release, both items in the same batch)**: progressively rewrite the roughly 759 frontend source-regex tests into behavior-level tests; fill the coverage gaps confirmed by the audit (focus: `reoffset.py`, `lib/desktop.ts`+`lib/updater.ts`, calibration routes; full list in `.zcode/audit-2026-09-13/test-health.md` §3).
2. **Next product update**: startup cleanup sequencing — report readiness to the shell first, then move old-session cleanup to background execution (small change, must be verified on a real machine).
3. **Once the server is ready**: HTTPS for the official hosted service (the client only changes one line of address; prerequisite is configuring the domain and certificate on the server).

### Signed Off, Pending Scheduling (2026-09-14 Diandian decision, timing TBD)

1. **Release update announcement**: after each new release, the app shows a "What's new in this update" announcement dialog (shown only once per version, dismissible), and the landing page adds a matching update announcement/changelog section; content follows a single source of truth keyed to the version number and is produced and verified as part of the release process.

### Current Priorities (2026-09-06 snapshot, not re-reviewed after 1.0.0; completed items move to PROGRESS)

1. **Beta loop**: two beta users retest "official hosted service + AC combination" (v0.1.14 context governance switched to microcompact) + verification that the new version reaches users via auto-update;
2. **Coach wrap-up wiring**: usage panel and Composer next_turn trigger (backend contract and API functions are ready, frontend entry not done); fill in Chinese frontend labels for new tools (bash/grep/find, etc.);
3. **Settings page**: build after the right-side 7-section layout proposal is signed off (Provider master-detail + four-step wizard already released);
4. **Marketing**: Bilibili voiceover script finalized and moving into filming (screen-recording baseline v0.1.14); advance the HyperFrames hook workbench (local standalone project);
5. **Sales pipeline** (signed off as not urgent): complete sales flow for the official hosted plans + BYOK dual track;
6. The Tracking latency Gate and cross-vendor (AMD/Intel) validation keep their existing positioning: not blocking v1.

### P0 — Complete Coach Launch Loop

1. Maintain the merged and field-tested automatic capture, Run finalization, pending Run, Run-owned evidence lifecycle, and Raw Input 1000 Hz canonical normalization; continue to decide release approval based on the real product-path and the currently declared supported NVIDIA path; AMD/Intel remain unverified and support is not promised;
2. Freeze and implement canonical time, ScenarioProfile, private signal/evidence artifacts, a complete action-level processed event table, and a bounded Coach evidence broker; the broker must support fixed exact reads, sorting, filtering, aggregation, co-occurrence, temporal, and counterexample comparisons, and must not expose only representative segments;
3. Establish versioned AnalysisResult and evidence provenance for input-native / multimodal / video-fallback, and ensure MP4 is only preprocessed locally and deterministically into numerical evidence;
4. Complete dedicated analyzers, quality Gates, knowledge/prescriptions, profiles, plans, and retests separately for static clicking, dynamic clicking, continuous tracking, and target switching; movement aiming remains outcome-only without movement telemetry;
5. The frozen Provider/model/auth, Training Plan, History/Analysis command, confirmation, audit/idempotency, and Python↔Pi boundaries are protected by existing contracts and regression tests; non-hard-blocking additional real data/E2E is no longer a prerequisite for starting the formal frontend;
6. Make automatic MP4 a Run-owned intuitive replay and visual evidence; multimodal still computes kinematics only from Raw, and when recording fails, qualifying native results are retained;
7. Show categorized storage usage in Settings, and let users separately manage Run-owned automatic MP4, Raw traces, and incomplete capture data manually; do not enable silent automatic cleanup;
8. Maintain the existing capabilities of native import, managed storage, launch token, runtime lifecycle, KovaaK watcher, and Raw Input opt-in; Windows Steam multi-library discovery, the 50-file bound, and launch-token descendant isolation have completed automated and local-machine Gates;
9. Maintain the completed formal frontend app skeleton, non-skippable Provider + Windows capture authorization onboarding, analysis workspace, Coach sidebar, and Settings; continue to verify the capabilities they consume with real product-path Gates, and when the Provider fails, preserve a recoverable state and guide users to Settings;
10. Frontend reconstruction Tasks 1–7 are complete and archived; subsequent UI features or release changes proceed according to current tasks, stable capabilities, and real product-path Gates, and the UI still does not define backend contracts in reverse.
11. Complete local manual score sync for a limited set of KovaaK training items, de-identified Coach summaries, and the wiring of lower stage → matched retest → higher stage recommendations for the rebuilt guided teaching (`teaching/session.json` state + `teaching` skill + `teaching_session.update` native write command); a locally connected account can be used for later manual refreshes, and Coach can perform non-persisted single-turn ad-hoc queries. The frontend implements onboarding / Settings input and a minimal score view per current tasks, does not build a standalone Benchmark page, and does not highlight external authors, course codenames, or stage systems on the user side.

### P0 — Freeze Local Data Reliability Contracts

Before further expanding features, separately freeze and implement:

- partial workspace and stale session recovery after import interruption/crash;
- rollback-capable/tombstone/reconciliation ordering for DB transactions and file deletion;
- a single source of truth for Desktop CSV/FOV;
- KovaaKRun source unavailable, duplicate discovery, Run/trace deletion, and Analysis reference relationships;
- Raw Input authorization, disabling, unassociated buffer cleanup, trace retention, and orphan reconciliation;
- time alignment, evidence conflicts, and fallback results across Raw Input / Performance / Stats / MP4;
- Capture Coordinator's process gate, GPU-resident hardware encoding, 300-second bounded replay buffer, delayed files, fail-closed for paused runs, post-hoc Run finalization, and idempotent backfill;
- storage accounting, user manual deletion, reference invalidation, and crash recovery for Run-owned automatic MP4 / Raw traces;
- restart, fatal-state, or rebuild strategy after a runtime crash;
- environment isolation of the launch token for child processes.

These involve state machines, security, and data retention, so design decisions, scope of impact, and verification methods must be clarified first; using the superpowers spec/plan process is not required.

### P0 — Existing Backend Prerequisite Hard Endpoint (Reached; New Main Path Excepted)

Versioned Knowledge Registry, Analysis deletion/reconciliation, Windows developer/runtime compatibility, Steam multi-library KovaaK bounded discovery, and launch-token descendant isolation are complete. Since 2026-07-16, only the following four categories of issues may interrupt formal frontend work: startup or build blockers, core path unavailable, data corruption, and security leaks. The unified automatic capture newly confirmed on 2026-07-17 is a "core path change," so Capture Coordinator / Run Finalizer is an explicit exception and does not mean reopening unbounded backend audits.

Other known gaps are uniformly recorded as deferred, and the scope of formal frontend prerequisites is no longer expanded through new backend audits. runtime restart/fatal-state, Raw Input foreground constraints, and more complete cross-process real-data E2E remain Gates before release or before enabling the corresponding user path, but do not block Frontend Task 2 from establishing tokens, theme, and primitives. Raw Input 1000 Hz canonical output and load have been field-tested and are no longer listed as current gaps.

### P1 — Preview and Release Engineering

Completed release engineering deliverables (OpenDesign desktop design and Frontend reconstruction Task 1–7, Raw Input 1000 Hz canonical normalization, landing page and SEO/D1 stats Worker, real screenshots and demo MP4, installer/NSIS packaging chain, the auto-update trio, and actual release verification of v0.1.10–v0.1.15, v1.0.0 and v1.0.1) have been merged into [`PROGRESS.md`](PROGRESS.md) and are not maintained again in this document. Remaining release engineering work:

- supervisor/structured logs/runtime metrics;
- full browser/Desktop E2E and making the real-material Gate routine;
- Windows lifecycle and CI (if they enter the initial release scope).

Worker/stale-job recovery and Coach conversation continue/stop/failed-turn isolation are all protected by regression as completed capabilities; OAuth/device-code and AMD/Intel support are deferred and do not block the current release scope. Passing in Browser does not replace the Tauri or Windows release Gate.

### P1 — Product Loop Quality

- Windows Raw Input settings, capture status, privacy notice and the non-Windows degraded experience;
- automatic capture standby/capturing/organizing/completed/failed states, plus dismissible low-distraction overlay/tray notifications;
- Run list/details, runs pending analysis, source completeness, source unavailable and Run-owned video playback;
- comparison view of input trace, event anchors and video visual evidence;
- History pending-analysis area, trends, comparison, filtering, import/export;
- completion notifications, explicit failure states, retry and recovery feedback;
- Coach long context, performance profile, user-level product commands, explanation chain and training plan;
- first-run Provider onboarding, full Provider/model/auth Settings, not-configured/needs-reauthentication/connection-failed states and secret-safe credential management;
- Landing explains Coach value, Provider cost, the Provider-first data boundary and recovery methods before download, and provides tutorials with subtitles/text steps;
- narrow window, empty state, error state and Provider/Coach runtime unavailable state;
- executable landing points for visual tokens in the new frontend.

### P2 — Post-Validation Extensions

- explicit export / import, migration and recovery of local profiles;
- verified peripheral catalog, recommendation explanations, commercial disclosure and affiliate link governance;
- long-term capabilities such as future vision models, cross-platform/generic capture and hand cameras.

### P3 — Aim Lab Integration (signed off 2026-10-12, full kinematics tier)

Multi-game support changes from a long-term non-goal to bringing in Aim Lab first, positioned as the full kinematics tier (target trajectory + player camera trajectory + event stream); the source of truth is Aim Lab's local read-only files (score SQLite + per-run replay avro), reverse engineering is done (report `.zcode/aimlab-re-1012/aimlab-re-report-20261012.md`), and the data contract follows the existing R08 trigger-based migration (versioned `run_ref` + `source_kind`, an independent source adapter, not stuffed into the KovaaK parser). Does not block the v1 initial release; games other than Aim Lab remain long-term. The work order (Spike 1 real-machine new-run verification → source adapter → new family Gate) will be refined when scheduled.

## 3. Next Executable Slice

Currently referenceable implementation plans (not a mandatory process):

- [`archive/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md`](archive/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md): complete Coach Run facts, processed event tables, visual producer, cross-family analyzer, Knowledge Registry v2, profile/plan/retest and release Gate;
- [`archive/superpowers/plans/2026-07-13-reflek-capability-adoption.md`](archive/superpowers/plans/2026-07-13-reflek-capability-adoption.md): Analysis/evidence correctness, Run/trace and Coach structured capabilities;
- [`archive/superpowers/plans/2026-07-13-coach-productization-provider-management.md`](archive/superpowers/plans/2026-07-13-coach-productization-provider-management.md): explanation/prescription contract, input-native core metrics, Pi provider/model/auth, user-level Coach commands and Provider Settings;

Recommendations for the next slice:

1. RefleK Task 6A backend History/evidence read model and comparability are complete; Task 6B and the formal frontend remain deferred;
2. Pi coding-agent capabilities have been adopted at scale (2026-09, v0.1.14): direct pi harness connection, stock fs tools (read/write/ls/edit/grep/find/bash), pi compaction + microcompact context governance, and a usage statistics endpoint; the only remaining upstream Windows failure is the known pre-existing `skills-loading` issue, which does not block release;
3. Frontend reconstruction Task 1–7 is complete and archived; new UI, Landing or release engineering work proceeds according to the current task, relevant contracts and tests, and must not directly reuse archived conclusions;
4. Analysis deletion/reconciliation Task 1–3 is complete and archived; local file deletion for terminal Analysis (deleting `sessions/{id}.json`, the `analyses/{id}/` output directory and the workspace), managed workspace cleanup and the startup/API Gate are closed out;
5. Windows Desktop pre-frontend Task 1–2 is complete and archived; subsequent slices are decided by the current task and verification results;
6. Keep every change small in scope and verifiable; for new data reliability work, define the contract and tests first, then build directly according to the current task.
7. The local contract for automatic capture has been frozen by [`archive/superpowers/specs/2026-07-17-automatic-run-capture-design.md`](archive/superpowers/specs/2026-07-17-automatic-run-capture-design.md); implementation evidence for the Capture Coordinator, Run Finalizer, Run-owned evidence, pending Run readiness and Storage/recovery is in the completed [`archive/completed/plans/2026-07-19-automatic-run-finalization-v1.md`](archive/completed/plans/2026-07-19-automatic-run-finalization-v1.md). AMD/Intel remain unverified and are not committed as supported in v1; capability consumption already implemented in the formal frontend continues to be protected by contract tests and the real product-path Gate.
8. The complete Coach design materials can be used to cross-check capture integration, upstream docs and the status index; first add Coach consumption of the processed event table and real event/segment comparison, then move on to the visual producer and other family analyzers, with specific slices decided by the current task and verification results.

## 4. Desktop Complete Coach Go/No-Go Gates

### Part A — Internal Beta Gate

**Product Loop**

- Automatic capture, within the KovaaK process gate, obtains Raw and a 300-second hardware-encoded replay buffer of only the KovaaK window, and after Stats/Performance arrives, retroactively slices consecutive Challenges into independent Runs; normal/timescale-only runs produce a permanent MP4, and paused runs with `Pause Count > 0` fail closed;
- A single run is selected by default and awaits confirmation; multiple runs require selecting one; the remaining Runs stay at the top of History pending analysis, and are not entered into Tasks, not merged, and not auto-deleted;
- A Run satisfying any of the telemetry-multimodal, full multimodal, input-native or video-fallback paths can have the corresponding Analysis created automatically by Coach; the user does not choose a mode;
- Both input-native and video-fallback must clearly display missing sources, applicable scope and remediation suggestions, and must not be described as complete multi-source results;
- The user can leave the page during processing, and the completed/failed state can be found again;
- The report shows input mode, evidence provenance and missing scope, and does not interpret Raw Input as a visual measurement of the target;
- When an MP4 exists, the managed video can be played and seeked, and is linked, as intuitive replay/visual evidence, with the diagnosis, data and Coach references;
- History can show Runs pending analysis, other training records, source completeness and terminal analyses;
- First launch requires no product account, but the Provider connection test and Raw Input/window replay capture authorization must be completed; it cannot be skipped to enter local analysis;
- Providers can be fixed or added in Settings; subsequent Provider failures are reported in the Coach conversation, without sending the user back to onboarding or switching to Provider-less analysis;
- When the first analysis completes and a Provider is available, Coach expands automatically; Coach can turn metrics into evidence, plain-language explanations, training cues, expected changes and retests, and can invoke product commands owned by the local profile.
- static clicking has a launch scenario that passes the full Gate; dynamic clicking, continuous tracking and target switching are marked as coming soon; movement aiming shows outcome-only when there is no movement telemetry.
- Coach can read bounded L1-L3 normalized facts/evidence/diagnosis, including fixed query results from the full-run, action-level processed event table; it cannot read Raw, MP4, raw CSV/protobuf, private parser payloads or unknown fields. Coach can check supporting evidence and counterexamples and then independently synthesize candidate diagnoses; current target-side numeric evidence is generated by a local deterministic preprocessor or a paired external telemetry producer; when telemetry is available, ground-truth projection is preferred, with MP4/CV serving as the fallback and source of behavioral detail.

**Data Reliability**

- After a crash during uploading/importing/running, a restart recovers to a usable state;
- Watcher restarts, duplicate discovery and late-arriving Stats/Performance completion remain idempotent;
- Deleting a terminal analysis does not delete user source files, nor Coach history;
- Local profile/ownership boundaries hold independently on Desktop/Web, without relying on product accounts, session/JWT or entitlement.

**Security and Operations**

- Desktop API is loopback-only;
- Raw Input is off by default, explicit opt-in, and captures relative mouse input only within the KovaaK process gate;
- Raw Input traces, MP4, raw CSV/protobuf and private parser payloads stay local only and never enter Coach requests or regular logs; L1-L3 bounded normalized context can be used as regular Coach turn data after the user enables Coach and selects a Provider;
- Automatic recording captures only the KovaaK window, not the full desktop, other applications or system notifications;
- Shell exit or runtime crash leaves no orphan processes;
- Secrets and sensitive paths never enter regular responses or logs.

**Build and Verification**

- Relevant core/backend/frontend/Rust tests pass;
- Frontend production build and Desktop compile/test pass;
- Real-machine Windows verification of Raw Input registration, continuous capture, process gate, start/stop, snapshot updates and exit cleanup;
- On currently declared supported NVIDIA hardware, verify GPU capture/encode, 1080p60, CPU/GPU usage, replay buffer cap and degradation when hardware is unavailable;
- AMD/Intel are explicitly marked as unverified and not committed as supported in v1, and are not an internal beta No-Go condition;
- At least one real-material end-to-end path passes;
- At least the four core paths of single-run normal, multimodal, video fallback and manual fallback are verified.

### Part B — Official Release Gate

The following Gates must be met after the internal beta and before the official release.

**Product Loop**

- The deterministic report is complete without an LLM.

**Data Reliability**

- Source file moved/deleted, missing Raw Input and multi-source time alignment failure have defined states and fallbacks;
- Delayed Stats/Performance, window recording failure, window switch failure, partial finalization and duplicate watcher observations have defined states and idempotent recovery;
- The deletion and reconciliation contract for Run metadata, mouse traces and Analysis references is frozen and implemented;
- Reconciliation is possible after DB and workspace deletion failures;
- Low disk, over-limit, corrupted files and repeated operations have defined outcomes;
- Storage can display total and per-category usage; when the user manually removes Run-owned evidence, Run/Analysis metadata is retained and unavailable references are correctly updated.

**Security and Operations**

- All protected endpoints verify the launch token; the token is not persisted, not leaked to logs, and not propagated to unrelated child processes;
- Web preview is only opened behind an environment access boundary such as VPN, SSO or a trusted proxy; this boundary is not an Aiming Cookie product account.

**Build and Verification**

- Under real 4K/8K mouse input, verify that canonical motion output does not exceed 1000 Hz, that per-millisecond X/Y net displacement and button edges are preserved, and verify the ring buffer, snapshot I/O, memory and analysis latency;
- Key browser and Desktop interactions have automated or explicit manual Gates;
- installer/signing/notarization/updates meet the release requirements of the target platforms.

The internal beta stage only needs to satisfy the Part A Gate. If Part A is not satisfied, the internal beta is not released. The Part B Gate must be satisfied before the official release.

## 5. Maintenance Rules

- The Roadmap only records future priorities, milestones and Gates; once completed, write the results into Progress and archive the plan.
- Dates only go into the Roadmap when there is a real external commitment; for exploratory internal goals, prefer recording order and Gates.
- New work must first be checked against the PRD/Architecture; when a product conflict arises, update the PRD first rather than bypassing it in the Roadmap.
- The Roadmap describes priorities and Gates; it is not a superpowers work-order process that must be followed; actual scope is determined by the current task, code and tests.
