# Coach Product Commands, Explanations, and Provider Settings — Design Contract

> Status: active
> Purpose: freeze how Coach owns product capabilities aligned with the current user, how it turns deterministic kinematics into actionable explanations, and how users configure the LLM provider/model/auth.
> Authorization update: the rules in §2.3 and §2.5 of this document concerning explicit natural-language instructions and secondary confirmation have been superseded by the newer and more specific [`2026-08-10-coach-product-operator-guided-workflows-design.md`](2026-08-10-coach-product-operator-guided-workflows-design.md); the remaining command, explanation and Provider boundaries remain in effect.
> Upstream: [`../../PRD.md`](../../PRD.md), [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md), [`../../frontend-uiux-design.md`](../../frontend-uiux-design.md)
> Related contracts: [`2026-07-13-analysis-evidence-coach-context-design.md`](2026-07-13-analysis-evidence-coach-context-design.md), [`2026-07-13-frontend-product-reconstruction-design.md`](2026-07-13-frontend-product-reconstruction-design.md)

## 1. Product Conclusions

1. Coach is a product operation layer, not a read-only summary assistant; it invokes the capabilities owned by the current local profile through stable product commands shared with the UI.
2. Coach must not bypass the local owner/profile, capability, data scope or confirmation policy, nor bypass product boundaries via shell, arbitrary file access or direct database writes; Pi coding-agent/shell/filesystem tools are a separate capability boundary and are not exposed automatically.
3. Aiming Cookie provides no product accounts, login, session/JWT, entitlement or authentication server; whether Coach is available depends solely on whether the Provider/model/auth/runtime is available.
4. First launch uses Provider onboarding as the main path, but allows the user to explicitly skip it and go to local analysis; Provider authentication is a relationship between the user and the model vendor and does not create an Aiming Cookie identity.
5. The pinned Pi built-in provider/model catalog is the product catalog, with no separate Aiming Cookie allow-list; all built-ins supported by Pi should be exposed and usable, while custom OpenAI-compatible profiles are also supported.
6. What the user gets is not a list of metrics but a complete action chain: "observation → plain-language explanation → evidence → diagnosis → training → expected change → retest".
7. input-native is the main kinematics path; MP4 is mainly used for intuitive playback, problem localization and visual evidence. `video_fallback` is retained as a compatibility path and does not mean the long-term product continues to use video as the primary source of truth.

## 2. Coach Product Commands

### 2.1 Shared Command Layer

UI clicks and Coach tool calls must enter the same domain command or application service, which uniformly performs:

- local owner/profile validation;
- capability availability;
- input validation and business rules;
- idempotency, retry and error semantics;
- confirmation policy;
- audit event and result reference.

Never duplicate a separate History, Analysis or Training Plan write path with different behavior for Coach.

### 2.2 Capability Scope

Coach's target capabilities include:

- querying, filtering and comparing Run / Analysis / History;
- opening pages, Analysis, diagnoses, metrics, Flick, video timestamps and evidence;
- creating, retrying and viewing Analysis;
- generating, saving, activating, pausing, adjusting and reviewing Training Plans;
- reading and updating confirmed long-term user profile data;
- managing ordinary product settings explicitly requested by the user;
- returning each command's status, failure domain, recoverable actions and stable result references.

Deletion, Provider credentials, upload/sharing and opening external purchase links still use dedicated high-risk commands and are not mixed with ordinary write operations.

### 2.3 Authorization and Confirmation

Actions fall into three categories:

| Category | Examples | Rule |
|---|---|---|
| Query / navigation | Query History, compare analyses, open Analysis, locate Flick, seek video | Execute directly, no repeated confirmation |
| Ordinary recoverable actions explicitly requested by the user | "Analyze the run I just did", open results, apply a reversible filter, generate a training plan draft | Execute directly when parameters are unambiguous; return a clear result |
| High-consequence or Coach-inferred side effects | Deletion, overwriting a plan, credential changes, Provider OAuth authorization/revocation, upload/sharing, opening external purchase links, write operations not explicitly requested by the user | First display the action, target and consequences; execute after explicit confirmation |

Confirmation must not merely ask "Are you sure?". The confirmation payload must include at least: the command, target object, key parameters, what will change, the parts that cannot be automatically recovered, and a cancel entry.

### 2.4 Command Envelope

```text
coach_product_command.v1
  command_id
  command_name
  actor = coach
  owner_scope
  parameters
  authorization
    source = explicit_user_request | confirmed | system_safe
    user_message_ref?
    confirmation_ref?
  risk = query | navigation | reversible_write | destructive | credential | external | external_purchase
  idempotency_key?
  created_at
```

```text
coach_product_command_result.v1
  command_id
  status = succeeded | failed | cancelled | needs_confirmation | unavailable
  result_ref?
  ui_event?
  warning_or_error?
  audit_ref
```

Tool responses must not return secrets, absolute paths, raw traces or arbitrary internal payloads.

### 2.5 Product Behavior Frozen in Task 5 (2026-07-14)

#### Product Collector and Coach File Capabilities

- The Reflek / Aiming Cookie local collector may scan game data directories outside the workspace that are known to the product or explicitly configured by the user, to discover Performance, Stats CSV, Raw Input and supported associated MP4s; scan results are first registered as owner-scoped Runs / managed artifacts.
- Coach may only operate on registered product objects via stable `run:*`, `analysis:*` and evidence/event refs; it must not gain general directory traversal, arbitrary path reading, shell or filesystem tools.
- Coach may request a refresh of configured data sources, create an Analysis from a registered Run, or open the import interface; any new path is still resolved by the collector or the UI file picker and never enters model parameters, tool results, audit or messages.

#### Training Plan Lifecycle and Version Records

```text
draft -> saved -> active <-> paused
```

- `generate_draft` creates an owner-scoped, stable `plan:*` / version ref; a draft is not yet the current training plan.
- `save` only allows `draft -> saved`; each local profile has at most one `active` plan.
- `activate` executes directly when no other active plan exists; if it would replace an active plan, it first returns `needs_confirmation`, and after confirmation sets the old plan to `paused` and activates the target plan.
- `pause` only allows `active -> paused`.
- `adjust` does not overwrite the plan body in place, but creates an incremented version for the same `plan_id`; it executes directly when explicitly requested by the user and requires confirmation first when inferred autonomously by Coach. Each version stores the adjustment reason, the Analysis/metric/knowledge refs it relies on, and verification targets.
- The `analysis_refs`, `metric_refs`, `diagnosis_refs`, `prescription_refs`, `knowledge_refs` and `evidence_refs` of `diagnostic_context` must each match the ref kind of the same name; version-level `evidence_refs` only accept Analysis/metric/knowledge refs, and one kind of ref must not be put into another semantic field.
- `review` is a read-only comparison and does not automatically complete, pause or adjust a plan; when evidence is not comparable or insufficient, it returns `insufficient_evidence`.
- Task 5 adds no completed, archived, delete or retention states. Old versions are kept read-only; plan/version/transition/audit records in SQLite are the source of truth, while ordinary logs, temporary files or Coach text are not the source of truth for plans.
- Verification targets may only come from deterministic diagnoses and approved prescriptions, and include target metric, expected direction, comparability requirements, retest guidance and insufficient-evidence behavior; uncalibrated metrics must not produce absolute pass thresholds.

#### Analysis Retry and Idempotency

- `error.retryable=false` only forbids automatic retries; a retry is allowed when the user explicitly requests a manual retry and the managed input still exists.
- When the owner already has another queued/running Analysis, no second task is started; `unavailable` is returned along with the active Analysis ref.
- Write commands must provide a stable `idempotency_key`; UI HTTP write entry points pass it via the standard `Idempotency-Key` header and share the same command journal with Coach tools. The journal uses a unique constraint on `(owner, command_name, idempotency_key)`: same key + same parameter digest replays the persisted result; same key + different parameters returns `idempotency_conflict`. Once a unique row's parameter digest is established, it must not be replaced by a later upsert; an application-layer stale lookup cannot bypass this constraint. Before executing side effects, a conservative reservation must be persisted via an insert-only claim; if another claimant has already written the same digest first, the later request replays the existing reservation/result and must not execute the side effect again. A confirmed write must consume the one-time confirmation and write the reservation within the same transaction; if the reservation conflicts with an existing digest, the entire transaction rolls back, leaving no window where "the confirmation is consumed but the journal has no placeholder". If the process is interrupted before the final result is persisted to disk, a retry with the same key returns `unavailable/idempotency_outcome_unknown` and must not automatically replay a write that may already have completed.
- Even if a Pi turn fails during the final reply phase, it must return the safe `tool_events` already completed before that; a non-200 failure body from the real sidecar must also first be validated as a versioned response and propagate these events. Only connection/startup failures that can be proven to have occurred before the request was dispatched may automatically fall back; when the sidecar has received the request but the response is lost or invalid, tool events already exist, or the subprocess fails after starting, the whole turn request must not be replayed to another runtime. In that case, keep the command audit/trace and return a recoverable failure, letting the user check the current state before explicitly retrying.

#### Typed Navigation and MP4 Evidence

- The model must not submit URLs or routes. `ui_event` uses allow-listed semantic targets: History, Analysis section, Flick event, evidence ref or video time.
- Task 5 only generates typed `ui_event`s; the production frontend consumes the events in Task 6 to switch pages, focus events or seek the video.
- input-native / Performance / Stats are the source of truth for computation and diagnosis; MP4 is an optional visual playback and evidence locator. Evidence localization means opening the corresponding Analysis/Flick/evidence and, when an MP4 exists, jumping to the known timestamp; it does not mean Coach re-derives kinematic conclusions from the MP4.

#### Deleted / unavailable refs

- Analysis refs already attached to Coach keep using the existing tombstone to distinguish `deleted`.
- For objects that are not attached and no longer exist, return `unavailable/not_found`; Task 5 adds no global deletion tombstone or retention lifecycle.

## 3. Explanation Contract from Metrics to Training Actions

### 3.1 Layered Responsibilities

- The **kinematics computation layer** produces metric, event, distribution, quality and provenance;
- The **deterministic diagnosis layer** produces observation, issue, priority and allowed prescriptions according to approved rules;
- The **knowledge layer** provides metric semantics, research anchors, community practice, movement cues and applicability limits;
- **Coach** is responsible for organizing language around the user's question, supplementing context and invoking product commands; it does not invent measurements on its own or rewrite deterministic results.

### 3.2 Explanation envelope

Each issue eligible for formal Coach explanation is projected into at least:

```text
coach_issue_explanation.v1
  issue_ref
  title
  priority
  observation
    metric_refs[]
    event_refs[]
    distribution_summary?
    history_comparison?
  plain_language_meaning
  diagnosis
    statement
    claim_level
    supporting_evidence_refs[]
    counterevidence_or_limitations[]
  training
    prescriptions[]
      scenario
      cue
      purpose
      dosage?
      target_metrics[]
      expected_direction[]
      retest_after?
      stop_or_adjust_rule?
      source_level
  expected_result
  verification
    comparable_requirements
    success_signals[]
    insufficient_evidence_behavior
```

### 3.3 Claim level

| claim_level | Permitted wording | Forbidden |
|---|---|---|
| `measured` | "Detected", "This run was" | Inferring physical causes beyond the metric definition |
| `deterministic_rule` | "This evidence indicates / is more consistent with" | Omitting rule applicability conditions or limitations |
| `research_supported` | "Research supports that this movement mechanism is usually associated with..." | Passing off external experimental thresholds directly as this product's healthy ranges |
| `community_consensus` | "Common community practice / worth trying" | Presenting it as measured causation or the single correct school |
| `experimental` | "A possibility yet to be verified" | Driving formal severity, History verdicts or mandatory prescriptions |

Grip tension, physical state, sensitivity causes, and unverified target inference must not use `measured` by default.

### 3.4 Core metric families that must be supported

Integrate in verification order:

1. Flick segmentation, start/peak/end, and movement timing;
2. peak speed, time-to-peak, acceleration/deceleration duration, and `decel_frac`;
3. stopping/settle time, corrective count, reverse ratio;
4. submovement count/overlap;
5. SPARC and other smoothness metrics;
6. path length, path efficiency, straightness;
7. within-run distribution, stability, outliers;
8. historical changes that satisfy the comparability predicate.

Before a metric has completed real calibration, its value, definition, distribution, and individual historical changes may be displayed, but it must not be hard-labeled "healthy/abnormal", and unverified absolute thresholds must not be used to drive severity.

## 4. Knowledge integration

The existing `kovaak_tracker/coach/knowledge.py`, `agent_kb.py`, `advice.py`, `profiles.py`, and `planning.py` are the capability foundation, but they must not be injected as-is into the current Pi Coach without review.

Integration rules:

- Keep progressive retrieval by signal/topic; do not preload all research and community material into every turn's prompt;
- Keep `source_ref` and `source_level`;
- Fix current copy that states tension, physical causes, or preliminary thresholds too definitively;
- The community layer only provides narrator vocabulary, cues, and candidate training methods, and does not on its own produce a deterministic diagnosis;
- Every prescription must be able to answer "what to practice, what to pay attention to, which metric it improves, and how to retest";
- Knowledge versions should be auditable, and historical Coach messages retain the source references actually used at the time.
- Knowledge entries for dynamic clicking, tracking, and switching may only explain observations already supported by the corresponding analyzer/evidence contract; when target identity, motion conditions, or association are unobservable, degrade to outcome-only / unavailable, and knowledge must not fabricate mechanisms, selection, or target-relative claims.

## 5. Provider Settings and authentication

### 5.1 Provider profile

```text
llm_provider_profile.v2
  profile_id
  owner_id / local_profile
  kind = builtin | custom_openai_compatible
  provider_id?          # builtin Pi provider id
  provider_name
  base_url?             # required for custom_openai_compatible
  model_id
  auth_modes[] = api_key | oauth | ambient
  selected
  enabled
  status
  credential_configured
  credential_source?
  needs_reauth?
  last_test?
```

Provider/model metadata for built-in profiles is read dynamically from the pinned Pi catalog; custom OpenAI-compatible profiles require provider name, base URL, API key, and model ID. The API/UI does not return credential contents; API keys only allow set/replace/delete, and OAuth credentials only allow authorize/refresh/revoke/status.

`auth_modes[]` is dynamically projected from pinned Pi `Provider.auth`; Aiming Cookie does not maintain a provider ID allow-list. `device_code` is an interaction dynamically produced by Pi `AuthEvent` during authorize, not a static auth mode; `none` is only presented as a status when the pinned Pi runtime actually resolves that no credential is needed. This phase does not add its own `local` profile kind, nor does it relax the API key requirement for custom OpenAI-compatible.

Completed credentials are persisted by Python/backend per owner/profile; the Pi TypeScript runtime uses an operation-scoped `CredentialStore` to perform login, ambient resolution, and refresh. In-progress browser/device-code operations are local temporary state; after a process restart they are marked interrupted and can be retried, and provider-specific intermediate state such as the PKCE verifier, authorization code, and device-code promise is not persisted or rebuilt.

### 5.2 Provider status

```text
unconfigured
configuring
testing
ready
auth_expired
needs_reauth
connection_failed
model_unavailable
disabled
```

`auth_expired` and `needs_reauth` only apply to Providers that actually require authentication; Providers with `auth_modes = none` must not display login, authorization, or re-authentication status.

Provider failure only affects Coach; local Analysis, History, deterministic Diagnosis, and Training Prescription remain available.

### 5.3 Pi adoption boundary

Pinned Pi currently provides provider factories, the full model catalog, `Models` / `MutableModels`, an injectable `CredentialStore`, API key/ambient auth resolution, an OAuth provider registry, and Anthropic, GitHub Copilot, and OpenAI Codex OAuth/device-code implementations.

Frozen boundary:

- Pi's built-in provider/model catalog is used directly as the product catalog; Aiming Cookie does not copy, trim, or maintain an allow-list, and catalog updates follow the repository's pinned Pi version;
- Every Pi-supported built-in must be listable, selectable, and usable through the corresponding Pi provider/auth path; missing credentials, models, or connection failures are expressed through readiness/status, without hiding the catalog;
- Aiming Cookie is responsible for custom profiles, app-owned local persistence, owner/profile selection, Settings/onboarding, the turn/sidecar bridge, readiness, error presentation, secret redaction, audit, and connection test;
- `LLM_PROVIDER` and `kovaak_tracker/coach/providers.json` serve only as compatibility input; after migration they are no longer the source of truth, and the obsolete `deepseek-chat` must not be silently migrated to another model;
- `LLM_DAILY_BUDGET_CNY`, the fixed DeepSeek unit-price estimate, and `llm_cost_cny` are kept only for legacy data/config compatibility; selected-provider Coach turns and Analysis narration must not be gated by them or write a falsely precise CNY cost. Without a provider-specific usage/currency contract, cost stays unknown/0;
- Pi provider/runtime capability is separated from Pi coding-agent, shell, and filesystem tools; the latter may only be integrated through an independent product command, permission, and confirmation contract.
- A Provider selected by the user and ready may receive normal Coach context, including typed allow-listed Run facts, paginated timeline/events, and bounded derived evidence; this does not require per-Run consent, and does not relax the exclusion boundary for Raw, raw CSV/protobuf, private parsers, MP4, or paths.

### 5.4 Secrets and storage

- As a local-first product, storing API keys in plaintext in app-owned local SQLite/config is accepted; a secure store may be a later hardening/UX option, but is not a Task, onboarding, or release blocker;
- The browser/localStorage does not store long-lived secrets; if the controlled Web preview uses local backend persistence, it must follow the same owner/profile, command, and redaction boundaries as Desktop;
- Environment variables and legacy config serve only as compatibility credential sources; the UI may only display source status;
- API keys, OAuth access/refresh tokens, and other secrets do not enter AnalysisResult, Coach context/message, normal logs, diagnostics, crash reports, exports, or the user's Markdown repository;
- Credential set/replace/delete and OAuth authorize/refresh/revoke use dedicated provider commands that return status but not secrets; in this phase `revoke` only means deleting the Aiming Cookie local credential/logout, and explicitly returns that revocation of the Provider's remote token is not guaranteed by the generic contract;
- OAuth/device-code uses Pi-supported Desktop/local callbacks or the Provider's official flow; if a method requires an Aiming Cookie user account, a central credential broker, or an auth server, that method is not adopted.

### 5.5 First-time Provider onboarding

First-time onboarding and full Settings use the same Provider profile, credential commands, and state machine, but only expose the minimal success path:

```text
Value / cost / data explanation
  → Choose a verified connection method
  → Provider authentication and model selection
  → connection test
  → ready | recoverable failure | explicitly skip into local mode
```

Frozen rules:

- No Aiming Cookie registration or login is required; onboarding completion and the local-mode choice are saved in the local profile;
- Before connecting, explain that Aiming Cookie is open source and free, that third-party Providers may charge, the Coach capabilities gained after connecting, and the local capabilities still available without a Provider;
- API key, OAuth/device-code, and local/custom Providers use structured UI; credentials never enter the Coach conversation;
- Display the full pinned Pi built-in catalog; credential/model/connection readiness for each profile is expressed separately, without using an Aiming Cookie allow-list to hide options;
- Users can skip, cancel, resume, and retry later; `unconfigured` or failure must not block Analysis, History, Diagnosis, and Training Prescription;
- After a successful connection, guide the user to create their first training record, rather than opening an empty chat box with no evidence context;
- When the first Analysis completes and the Provider is ready, the frontend automatically expands Coach once; subsequent launches follow the user's saved expansion state.

## 6. Required tests

- UI and Coach call the same command handler, with consistent local owner/profile, validation, and result;
- explicit user request, needs confirmation, cancel, idempotent retry, and audit result;
- Coach cannot call unregistered product commands, shell, arbitrary files, or coding-agent tools;
- An explanation must include evidence refs, claim level, training target, and verification;
- community/experimental sentinels do not enter measured/deterministic claims;
- Uncalibrated metrics do not produce a formal healthy/abnormal verdict;
- The Provider catalog matches pinned Pi built-ins/models, without passing through a product allow-list;
- Custom OpenAI-compatible profiles validate provider name, base URL, API key, and model ID, and persist the selected provider/model per owner/profile;
- API keys may be stored in plaintext in local SQLite/config, but the Provider API, AnalysisResult, Coach context/message, normal logs, diagnostics, and export do not return or leak API keys, access tokens, refresh tokens, or environment variable values;
- `LLM_PROVIDER/providers.json` compatibility migration is idempotent, and the obsolete `deepseek-chat` is not silently rewritten;
- API key set/replace/delete, OAuth authorize/cancel/timeout/refresh/revoke, local/no-auth provider test;
- The app-owned SQLite connection enables foreign-key enforcement; Provider credentials cannot exist without a profile,
  Training Plan version/transition cannot exist without the corresponding plan/version, and directly writing an orphan child row must fail;
- v11/v12 schema helpers must obey the caller's transaction and must not break rollback with an implicit commit; after a simulated failure
  no half-created Training Plan or Coach command tables may remain;
- First-time onboarding covers value/cost/data explanation, ready, skip, cancel, resume, and connection failure; no product login or account dependency appears;
- Provider/model/credential/sidecar unavailability does not affect deterministic Analysis/History/report;
- A missing/failed MP4 does not affect input-native diagnosis; video-fallback legacy regression tests continue to pass.

## 7. Non-goals

- Do not implement Aiming Cookie product accounts, login, session/JWT, entitlements, auth servers, paywalls, quotas, plans, or checkout;
- Do not turn Coach into a general-purpose coding agent;
- Do not send raw traces or full raw payloads by default;
- Do not introduce an Aiming Cookie provider/model allow-list, a cloud catalog, or silent model substitution into the product;
- Do not remove video-fallback compatibility;
- Do not directly adopt absolute thresholds from research or the community without product-data calibration.
