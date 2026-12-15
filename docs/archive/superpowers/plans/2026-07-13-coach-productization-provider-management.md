# Coach Productization and Provider Management — Implementation Plan

> Status: active (Diandian explicitly authorized in the current 2026-07-13 session to proceed in the order recommended by this plan, and confirmed that Task 1 may be extended per the audit recommendation to the real tracking and Python fallback production branches; execution must still do only one Task at a time and comply with Allowed files, Tests first and Stop rule).
> Depends on spec: [`../specs/2026-07-13-coach-product-commands-explanations-provider-design.md`](../specs/2026-07-13-coach-product-commands-explanations-provider-design.md)
> Related specs: [`../specs/2026-07-13-analysis-evidence-coach-context-design.md`](../specs/2026-07-13-analysis-evidence-coach-context-design.md), [`../specs/2026-07-13-frontend-product-reconstruction-design.md`](../specs/2026-07-13-frontend-product-reconstruction-design.md)

## Goal

Advance the current "single analysis summary tool + environment-variable provider" into:

```text
Deterministic input-native metrics / History
  → Traceable explanations and training prescriptions
  → Pi knowledge + product command tools
  → User-configurable Provider/model/auth
  → First-run Provider onboarding
  → Formal Coach sidebar / Settings
```

In the input-native path, MP4 mainly serves intuitive replay, problem localization and visual evidence; the existing video-fallback is retained for compatibility regression and is not a focus for new algorithms in this plan.

## Frozen decisions

1. Coach product commands and the UI share domain handlers; capabilities align with the current local profile and are not merely a collection of read-only tools.
2. Ordinary recoverable actions explicitly requested by the user in the current turn may be executed directly; high-consequence, credential, external-state and Coach-self-inferred side-effect actions require confirmation.
3. Coach does not on its own interpret metrics as bodily causes; claim level, evidence refs, limitations and source level must be auditable.
4. Uncalibrated metrics may be used for values, distributions and individual historical changes; generic health thresholds must never be hard-coded.
5. The product provides no accounts, login, session/JWT, entitlement or auth server; first launch uses Provider onboarding as the main path but it can be explicitly skipped to go into local analysis. An unconfigured or failing Provider affects only Coach, not deterministic Analysis, History or reports.
6. The pinned Pi built-in provider/model catalog is the complete product catalog; no separate Aiming Cookie allow-list is set up; every Pi-supported built-in must be exposed and usable.
7. A custom OpenAI-compatible profile must include provider name, base URL, API key and model ID; the selected provider/model of the current owner/profile is the local canonical state.
8. API keys may be stored in plaintext in app-owned local SQLite/config; a secure store is not a Gate; secrets still must never enter AnalysisResult, Coach context/message, ordinary logs, diagnostics or export.
9. `LLM_PROVIDER/providers.json` is kept only for compatibility and is not the source of truth; the obsolete `deepseek-chat` must never be silently migrated to another model.
10. Adopt only Pi provider/runtime capabilities; do not automatically bring Pi coding-agent tools or filesystem/shell permissions into the product.

## Task 1 — Explanation / claim / prescription contract

> Implementation status: completed (2026-07-13). Real Flicking and Tracking producers, canonical Coach projection, Pi-consumable context and the Python fallback sink are all covered; uncalibrated rules fail closed to `experimental/info`, and pass raw/path/secret sentinel regression.

### Purpose

Make deterministic diagnosis output a complete "observation, explanation, evidence, claim level, training, expected change and retest" structure, and correct the overly strong tension/body/health-threshold wording in old rules.

### Allowed files

- `kovaak_tracker/advice.py`
- `kovaak_tracker/advice_tracking.py`
- `kovaak_tracker/coach/diagnosis.py`
- `kovaak_tracker/coach/profiles.py`
- `kovaak_tracker/coach/knowledge.py`
- `kovaak_tracker/coach/agent_kb.py` only for source-level/wording corrections required by tests
- `kovaak_tracker/coach/agent.py`
- `kovaak_tracker/coach/agent_tools.py`
- `kovaak_tracker/coach/planning.py`
- `kovaak_tracker/coach/report.py`
- focused tests under `tests/coach/**`
- `webapp/backend/coach_context.py`
- `webapp/tests/test_coach_context.py`

### Tests first

- issue explanation includes metric/event refs, plain-language meaning, claim level, limitations;
- prescription includes cue, purpose, target metric, expected direction and verification;
- `community_consensus` / `experimental` must not be serialized as `measured`;
- kinematic phenomena such as SPARC/reverse must never directly output "tension problem measured";
- uncalibrated thresholds do not produce formal "healthy/abnormal" or severity;
- canonical Coach projection keeps safe explanation fields and does not leak raw/path/secret.

### Stop rule

- New health thresholds, diagnostic causality or training doses would need to be invented;
- The user's existing uncommitted research documents from this round would need to be modified;
- experimental results would need to be upgraded to deterministic;
- Analysis/Run ownership would need to change.

## Task 2 — Input-native flick segmentation and core metrics

> Implementation status: completed (2026-07-13). Segmentation uses the Raw Input left-button rising edge as an auditable anchor; real millisecond timing, raw-count geometry, discrete correction/reversal facts, SPARC resampling, distributions and descriptive outlier refs have entered AnalysisResult v2 and deterministic diagnosis. Release limitations remain for Windows real-machine, real high polling-rate hardware, SPARC cross-polling comparability, noise floor and target-relative facts.

### Purpose

Implement Flick events and the user-confirmed core kinematic metrics in evidence-first order, so the explanation layer has real data to use.

### Allowed files

- `kovaak_tracker/native_flicking_analysis.py`
- `kovaak_tracker/performance_parser.py`
- `webapp/backend/worker.py`
- `webapp/backend/contracts.py`
- `webapp/backend/coach_context.py` only for projecting new safe distribution/outlier fields
- focused tests in `tests/test_native_flicking_analysis.py`, `tests/test_performance_parser.py`, `webapp/tests/test_worker.py`, `webapp/tests/test_contracts.py`
- `webapp/tests/test_coach_context.py` only for the new metric projection fields

### Tests first

- flick start/peak/end, movement/accel/decel/settle timing;
- peak speed, time-to-peak, decel fraction;
- corrective/reverse/submovement counts and overlap;
- SPARC/smoothness;
- path length/efficiency/straightness;
- per-flick distribution, outlier refs, coverage/quality/limitations;
- high polling-rate, same-ms, nonuniform sampling correctness;
- Without target/video facts, no target-relative error or overshoot is generated.

### Stop rule

- Unvalidated segmentation thresholds or absolute health ranges would need to be adopted;
- Fixtures cannot distinguish algorithm correctness from empirical tuning;
- A decision would require a Windows real machine but there is no reproducible capture fixture;
- MP4 would need to become a prerequisite for input-native success.

## Task 3 — Full Pi catalog, local provider profiles, and selected turn routing

> Implementation status: completed (2026-07-13). The complete pinned Pi catalog, owner-scoped local profile, custom OpenAI-compatible profile, local plaintext API key persistence, selected `coach_runtime_turn.v1`, sidecar catalog/status/test, Provider failure isolation and SQLite v9 migration are wired up; Python `423 passed, 3 skipped`, Pi runtime `24 passed`, TypeScript checks and `git diff --check` pass. OAuth/device-code and the formal Provider UI are left for subsequent Tasks. 2026-07-15 correctness correction: Coach and video-fallback narration no longer go through the fixed DeepSeek backend/CNY budget; they use only the owner's selected profile, and legacy cost stays 0 until a provider-specific usage/currency contract is established.

### Purpose

Use the pinned Pi provider/model catalog directly as the dynamic product catalog and remove the Aiming Cookie allow-list; implement the custom OpenAI-compatible profile (provider name, base URL, API key, model ID), local plaintext credential persistence and owner/profile selected provider/model. Thread the selection state through the Python service/engine, turn payload, Pi sidecar and readiness, and demote `LLM_PROVIDER/providers.json` to an explicit, idempotent compatibility migration with no silent model substitution.

### Allowed files

- `webapp/coach-runtime/src/pi-source.ts`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/src/sidecar-server.ts`
- `webapp/coach-runtime/src/provider-models.ts` (new)
- `webapp/coach-runtime/src/provider-profile.ts` (new)
- `webapp/coach-runtime/test/**`
- `webapp/backend/config.py`
- `webapp/backend/db.py`
- `webapp/backend/provider_store.py` (new)
- `webapp/backend/provider_commands.py` (new; provider/profile selection and credential mutation entry)
- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_engine.py`
- `webapp/backend/coach_service.py`
- `webapp/backend/health.py`
- `webapp/backend/routes.py`
- `webapp/backend/schemas.py`
- `webapp/backend/worker.py` only for compatibility narration/provider failure fallback
- `kovaak_tracker/coach/providers.py` and `kovaak_tracker/coach/providers.json` only for compatibility adapter/migration; they must not remain source of truth
- `webapp/tests/test_coach_runtime.py`
- `webapp/tests/test_coach_runtime_status.py`
- `webapp/tests/test_routes_coach.py`
- `webapp/tests/test_db.py`
- `webapp/tests/test_health.py`
- new focused provider store/command/service tests

### Tests first

- built-in provider/model catalog matches the repository-pinned Pi catalog without an Aiming Cookie allow-list; every Pi built-in is listable/selectable and routed through its Pi provider path;
- custom OpenAI-compatible profile requires provider name, base URL, API key, model ID and validates URL/model identity without returning the API key;
- profile, credential configured state and selected provider/model persist per owner/local profile across restart; plaintext local SQLite/config persistence is accepted, while API/ordinary logs/diagnostics/export/context/message sentinel scans remain clean;
- provider command set/replace/delete/select/test enforces owner/profile and never returns secret;
- Coach service/engine builds each turn from the selected provider/model; sidecar and subprocess receive the same versioned turn contract and no fixed DeepSeek default;
- sidecar `/healthz` and backend Coach status distinguish process liveness from provider/model/credential readiness; Coach not-ready does not fail app `/readyz` or deterministic product readiness;
- `LLM_PROVIDER/providers.json` compatibility migration is explicit and idempotent; unknown or obsolete `deepseek-chat` remains unavailable/needs-selection rather than being silently remapped;
- provider/model/credential/sidecar failure does not block Analysis, History, deterministic report/prescription;
- Pi coding-agent, shell, filesystem tools are absent from the product tool registry.

### Stop rule

- An Aiming Cookie provider/model allow-list, cloud catalog, product accounts, user session/JWT, entitlement, cloud billing or auth server would need to be reintroduced;
- An obsolete/unknown provider or model would need to be silently replaced with another selection;
- owner/profile isolation, turn/sidecar contract consistency or secret redaction cannot be maintained;
- Pi coding-agent, shell, filesystem permissions would need to be automatically exposed;
- The provider-specific OAuth/device-code flow would need to be implemented in this Task instead of being left for Task 4.

## Task 4 — Pi auth/OAuth/device-code and optional credential UX

> Implementation status: completed (2026-07-14). Auth capabilities are dynamically projected directly from the pinned Pi `Provider.auth`; API-key/ambient, OAuth/device-code callbacks, refresh, cancel/timeout, owner/profile credential persistence, local-only revoke, readiness isolation and secret redaction are wired up. Completed credentials persist to SQLite v10; in-progress auth operations are kept only in memory per the frozen design and are explicitly interrupted after restart. 2026-07-15 correctness correction: pinned Pi `ModelsError("auth"|"oauth")` is stably mapped to `needs_reauth` in profile status, keeping the secret-free profile/model projection, and is no longer misreported as `unconfigured`; the canonical store rejects URL userinfo in custom OpenAI-compatible `base_url`, preventing embedded credentials from entering the public profile/API; a refresh failure may only mark `needs_reauth` according to the credential revision captured by the operation, and an old operation must never pollute a newer credential written later. The formal onboarding/Settings UI is still to be wired in by frontend reconstruction Task 3/6.

### Purpose

On top of Task 3's complete Pi catalog, local profile and credential persistence, wire up Pi-supported API key/ambient auth, OAuth and device-code flows, and provide optional credential management UX. A secure store may serve as later hardening but is not a Gate for this Task; no auth method may require an Aiming Cookie account, central broker or product session.

### Frozen implementation boundaries

- Pi `Provider.auth`, `AuthLoginCallbacks`, `CredentialStore` and OAuth refresh are the source of truth for auth behavior; Aiming Cookie maintains no provider/auth allow-list and does not rewrite OAuth/device-code flows per provider ID;
- The Python backend continues to own owner/profile and canonical persistence of completed credentials; the TypeScript sidecar only runs Pi auth operations, uses a request/operation-scoped credential store, and does not write SQLite directly;
- Completed API key/OAuth credentials are stored in plaintext in local SQLite per owner/profile; in-progress login operations are kept only in local sidecar/backend memory, explicitly become `interrupted` after restart and allow retry; recovery of OAuth PKCE/device-code intermediate state is not implemented;
- `device_code` is an interaction event dynamically emitted during Pi login, not an Aiming Cookie static provider allow-list or a separate credential type;
- `revoke` is explicitly defined in this Task as deleting the Aiming Cookie local credential/logout, returning `remote_revoked=false`; it does not claim to have revoked the Provider's server-side token;
- custom OpenAI-compatible profiles continue to require an API key; `local` / `auth_modes=none` is not silently extended in this Task; only built-in no-auth/ambient states actually supported by the pinned Pi runtime may be presented dynamically;
- product timeout: interactive authorize at most 15 minutes (if Pi returns an earlier expiry, the earlier value is used), refresh and connection test at most 30 seconds; terminal auth operations are retained in the sidecar for 5 minutes for the backend to read results;
- status only resolves profile/model/credential/ambient readiness and sends no LLM completion; only an explicit connection test may generate Provider requests and costs.

### Allowed files

- `webapp/coach-runtime/src/pi-source.ts`
- `webapp/coach-runtime/src/provider-models.ts`
- `webapp/coach-runtime/src/provider-profile.ts`
- `webapp/coach-runtime/src/provider-auth.ts` (new)
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/src/sidecar-server.ts`
- `webapp/coach-runtime/test/**`
- `webapp/backend/db.py`
- `webapp/backend/provider_store.py`
- `webapp/backend/provider_commands.py` (new)
- `webapp/backend/provider_auth.py` (new)
- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_service.py`
- `webapp/backend/coach_engine.py` only for shared credential-aware error redaction
- `webapp/backend/health.py`
- `webapp/backend/routes.py`
- `webapp/backend/schemas.py`
- focused Python/TypeScript tests and fixtures
- optional frontend credential controls only through the separately authorized frontend reconstruction Task; no mandatory Rust secure-store dependency

### Tests first

- Pi API key/ambient auth resolution and provider-scoped isolation;
- OAuth browser/device-code authorization success, cancel, 15-minute timeout, state mismatch, refresh, needs re-auth, local-only revoke;
- optional API key set/replace/delete/status UX never reads back secret and works with Task 3 local persistence;
- completed credential state persists per owner/profile; in-flight operation restart is explicit `interrupted` rather than pretending to resume provider-specific state; concurrent authorize/refresh/revoke/delete is serialized;
- auth/credential events, ordinary logs, diagnostics, Coach context/message and export contain no secret;
- no flow creates or requires Aiming Cookie account, session/JWT, central credential broker or cloud LLM proxy;
- auth unavailable/expired only changes Coach readiness and recovery action, not Analysis, History or deterministic report readiness;
- Provider status performs no completion request; explicit connection test uses a 30-second maximum; Pi catalog/auth capability projection contains no product allow-list or provider-specific branch.

### Stop rule

- Provider auth requires an Aiming Cookie product account, central credential broker, user auth server, paid entitlement or cloud LLM proxy;
- the implementation requires making the OS secure store a prerequisite, or forbids the local SQLite/config credential persistence already confirmed in Task 3;
- Pi pinned source does not support the claimed provider auth flow and no explicit local adapter contract exists;
- credential UX cannot preserve owner/profile isolation, explicit consent, cancellation or secret redaction;
- authentication failure would block deterministic product paths or global app readiness.

## Task 5 — Pi knowledge tools and user-level product commands

**Status: complete (2026-07-14).** Implemented topic-progressive knowledge seed capability, the Pi three-tool registry, owner-scoped shared product commands, Training Plan SQLite lifecycle/version, typed navigation/evidence locator, turn-scoped loopback bridge, confirmation, append-only audit and independent idempotency replay; for verification see [`../../PROGRESS.md`](../../PROGRESS.md). 2026-07-15 correctness correction: all app-owned SQLite connections now explicitly enable foreign-key enforcement, so the DDL relationships of Provider profile/credential and Training Plan/version/transition actually take effect, and an orphan child write-failure regression was added; the v11/v12 multi-statement schema helper now executes statement by statement inside the caller's transaction, instead of `executescript()` implicitly committing and breaking rollback; Training Plan diagnostic/context and version evidence refs are now forced to match the frozen ref kind; the command journal's SQLite writes now atomically reject the same key with a different digest, a later-arriving reservation claimant with the same digest only replays the existing record, and a confirmed reservation conflict rolls back the confirmation consumption; the Pi product-command bridge and the Python command boundary now both detect embedded absolute paths/URLs across the entire string, and both model-argument dispatch and backend results entering the model are fail-closed. Decoupling of the Versioned Knowledge Registry from the product-command bridge has been completed and archived by an independent completed plan; Task 5 currently consumes the canonical Registry, the stable contract is in the active Registry spec, and the current verification status is in [`../../PROGRESS.md`](../../PROGRESS.md). Task 6 not started.

### Purpose

Migrate the existing diagnosis/progress/planning knowledge capability into the current Pi Coach, and wire in user-level product commands.

### Allowed files

- `webapp/coach-runtime/src/turn.ts`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/analysis-summary-tool.ts`
- `webapp/coach-runtime/src/knowledge-tools.ts` (new)
- `webapp/coach-runtime/src/product-command-tools.ts` (new)
- `webapp/coach-runtime/test/**`
- `webapp/backend/coach_context.py`
- `webapp/backend/coach_engine.py`
- `webapp/backend/coach_runtime.py`
- `webapp/backend/coach_service.py`
- `webapp/backend/coach_store.py`
- `webapp/backend/coach_commands.py` (new)
- `webapp/backend/training_plan_store.py` (new)
- `webapp/backend/routes.py`, `schemas.py`, `db.py`, `history_trends.py`, `kovaak_run_store.py`, `queue.py` only for shared command handlers and stable read/write models
- focused Coach/History/Analysis/plan tests

### Frozen decisions (confirmed by Diandian on 2026-07-14)

- The local collector may scan out-of-workspace game data directories that are known to the product or configured by the user; Coach only operates on Run, Analysis and artifact refs already registered by the collector/UI, and gets no arbitrary path, shell or filesystem tool.
- Training Plan lifecycle is fixed as `draft -> saved -> active <-> paused`; at most one active plan per owner; replacing the active plan must be confirmed; adjust creates an incremented version and saves the rationale, evidence refs and verification targets; review is read-only; this Task adds no completed/archive/delete/retention.
- Ordinary recoverable actions explicitly requested by the user are executed directly; write operations autonomously inferred by Coach and destructive/credential/external actions return `needs_confirmation`.
- Manual retry can override `retryable=false`, but must preserve managed inputs; when another queued/running Analysis already exists, return `unavailable`; write commands replay or conflict by owner + command + idempotency key.
- `ui_event` is an allow-listed semantic target and does not accept model-provided URLs/paths; Task 5 generates events, Task 6 frontend consumes them.
- MP4 is an optional visual replay/evidence locator; input-native, Performance and Stats are the primary sources of truth for computation and diagnosis.
- Training Plan versions, state transitions, rationales and references use stable SQLite records; temporary files or Coach text are not used as the source of truth.

### Tests first

- Retrieve knowledge progressively by the current issue/topic, without fully preloading;
- source_ref/source_level/claim discipline enters the final answer constraints;
- History/query/navigation share handlers with the UI;
- an explicit user request to create an Analysis is not confirmed again;
- destructive/credential/external/Coach-inferred writes return `needs_confirmation`;
- save/activate/pause/adjust Training Plan and verification targets;
- each typed ref field of the Training Plan diagnostic context rejects the wrong kind, and version evidence only accepts Analysis/metric/knowledge refs;
- command idempotency, owner, audit, unavailable/deleted refs;
- the tool allow-list does not include bash/read/write/edit/coding-agent.

### Stop rule

- requires adding unfrozen delete/retention or Training Plan lifecycle;
- requires Coach to write the database directly or call a shell;
- requires treating KB community content as deterministic ground truth;
- requires skipping owner/confirmation/audit.

## Task 6 — Provider Settings and Coach sidebar wiring

**Status: deferred.** Diandian explicitly ruled on 2026-07-14 that the formal frontend is handled last; first complete the versioned Knowledge Registry, Coach/Analysis/data backend real E2E and the Desktop/runtime Gate in the Roadmap. While prerequisites are not closed and not re-authorized, do not execute this Task.

### Purpose

After formal frontend Task 3 has established minimal Provider onboarding, wire in full Provider Settings, Coach explanation references, product command status and training plan operations.

### Allowed files

Use the Allowed files of Task 6 of the active frontend reconstruction plan; this Task does not separately expand the frontend scope.

### Tests first

- Provider list/status/add/edit/test/select/API key replace-delete/OAuth/device-code/local provider;
- secrets are never echoed back or persisted in the frontend;
- Provider not configured, needs re-auth and connection failed are recoverable; Providers that need no authentication do not show auth status; Settings and onboarding share state, and when the first Analysis completes and the Provider is ready, Coach auto-expands once;
- Coach explanation shows clickable evidence, claim level, training target and verification;
- query/navigation/direct action/confirmation/result/error event;
- provider failures do not affect local Analysis/History;
- wide/medium/narrow, keyboard, focus, reduced motion and screenshot Gate.

### Stop rule

- frontend reconstruction Task 2–5 prerequisites not completed;
- Task 3/4/5 capability APIs not yet implemented;
- the UI would need to fake provider/auth/command success;
- requires restoring the old CoachClient, Settings or session-bound route.

## Global verification Gate

- Python full suite;
- Pi coach-runtime tests;
- frontend type/test/build;
- Rust fmt/check/clippy/test;
- secret/path/raw trace sentinel audit;
- active docs local-link check;
- Browser + Desktop provider/Coach/Analysis real flow;
- Windows Raw Input real-machine and high-rate fixture Gate before removing Preview.
