# Aiming Cookie — Product Requirements Document (PRD)

## 2026-08-10 Launch Product Contract (Currently in Effect)

This section is the final product re-baseline before launch, and it overrides any older preview, fallback and migration descriptions in this document that conflict with it:

- Aiming Cookie is a Provider-backed Agent product. The first-run onboarding does not allow skipping the Provider; only after a Provider is connected and successfully tested, and Windows automatic capture is authorized and enabled, can the user enter the Coach, History and Settings main workspaces.
- At launch, KovaaK Stats/Performance files that existed before installation can be imported and displayed; they do not contain Aiming Cookie's Raw Input or managed MP4, so they are displayed as historical Runs, do not satisfy any analysis tier, and do not create an analysis (signed off 2026-10-24, see §14).
- For new training, Coach automatically selects the highest-quality available analysis path: `telemetry_multimodal` (paired external telemetry ExternalTelemetryRun + Stats + Performance + canonical window; video and Raw Input not required) → `input_native` (Stats + Performance + Raw Input + canonical window). The user does not select a mode manually. Local CV video analysis and the `video_fallback` tier have been retired (2026-10-24, see §14).
- Fallback is an officially available limited analysis, not a fabricated complete result. Every result must display the missing sources and limitations, and prompt the user to fix capture to obtain higher-quality analysis; when neither tier is available, Coach explains that this run cannot be analyzed and what the next step is.
- Each usable Run in a multi-run practice can be analyzed independently; cross-run comparison only uses verified metrics that both sides share, and never presents differences in evidence level as fatigue or aiming changes.
- A Provider later becoming invalid does not force the user back into onboarding; the Coach conversation displays the error and guides the user to Settings to fix it or add a new Provider. Provider fallback is not part of the launch contract for now.

> **Document Positioning** · Established 2026-07-08
> This is Aiming Cookie's **directional anchor** + **record of the original vision**. All downstream documents (spec / plan / subsystem designs) derive from it. If multiple rounds of spec/plan iteration conflict with this document, **this document prevails**; if this document is outdated, update this document rather than patching downstream.
>
> **Maintenance principle**: product-level decisions are written back into this document; subsystem implementation details stay in their respective spec/plan.

### 2026-08-10 Coach-first IA/UI Sync

This section only syncs the confirmed Coach-first information architecture; it adds no analysis capabilities and changes no data contracts: Coach is the default main workspace, `/` is the Coach home page, and `/s?sessionId=<id>` is a specific session; the left Session rail is the only primary navigation, and the only user-visible top-level consumption surfaces are Coach, History and Settings. Tasks and the standalone Analysis page are no longer product pages; old URLs are kept only as bounded compatibility redirects. Analysis remains a local, owner-scoped internal data object: History can display a safe summary on demand or hand the selected record to Coach; metrics, timelines and video evidence appear as deterministic cards only when Coach's explanation needs them. Without video, the conversation keeps a readable centered max width; only when video evidence is opened does it enter the three-column layout of Session rail + central video + right-side Coach.

The desktop product only supports normal-window and maximized/fullscreen use; the Tauri minimum content width is `1180px`, and no separate navigation or Coach layout is maintained for narrower windows. The main consumption content of History and Settings has a max width of `1040px` and is centered in the available area, to avoid being stretched horizontally in fullscreen.

The earlier text below about the "right-side Coach sidebar / top navigation / single main session" is retained only as a record of decision evolution; for current IA, routing or layout, this sync section and [`frontend-uiux-design.md`](frontend-uiux-design.md) prevail.

---

## 1. The Product in One Sentence

A physics + kinematics-based **KovaaK's aim diagnosis + AI Coach**. Desktop application: capture real training input → complete action-level data and fair metrics → traceable candidate diagnoses → AI Coach synthesized explanation and training → long-term progress tracking.

**Product relationship (clarified 2026-07-10; input-native update 2026-07-13; business model revised 2026-09-06)**: This is a single open-source, free product centered on **Aiming Coach**, with no split into free / paid editions, and product capabilities are not charged to users behind a capability wall; on top of this, an **optional official hosted model service (subscription plans)** may be offered as a model supply channel, and whether or not it is purchased does not affect any product capability. In the long run, **Aiming Coach is the persistent relationship and the product operation layer** — reducing the user's cost of learning the interface and workflows; KovaaK Runs, input-native kinematics, video enhancement, deterministic reports and persisted aim performance records are all the Coach's objective observations, basis for professional judgment and long-term medical record, rather than a second product parallel to the Coach.

## 2. Why We Build It (Original Vision)

**The founder's pain**: Diandian is a KovaaK's player himself (DPI 1600 / 51cm per 360° / FOV 103), frustrated that aim training lacks **objective, quantifiable, personalized** diagnosis. Both layers of existing solutions are subjective: the community only exchanges subjective feel ("my aim feels good today", "felt like I over-flicked"), with no data-driven feedback; **personal coaches' teaching also relies on experience and feel and cannot be quantified** — both layers lack objective data. Academic sports science has mature metrics (SPARC, Fitts throughput, submovement), but nobody has productized them for players. Aiming Cookie diagnoses based on kinematic data, which is more objective and scientific than subjective experience.

**Core beliefs**:
1. **Fair metrics** — kinematic quantities comparable across distance/speed (decel_frac / SPARC / linearity / throughput) expose problems more honestly than "hit rate"
2. **The deceleration phase is the core of diagnosis** — the "braking" phase of a flick best reflects control quality (cross-validated by community Zeonlo / Bardpill + neuroscience Becker 2020)
3. **The AI Coach performs personalized synthesized diagnosis** — measurement and complete action-level processed data are the skeleton, and the rule layer provides candidate observations; the Coach must combine supporting evidence, counterexamples, history and the knowledge system to judge "exactly where your problem is, why, and how to train", rather than restating the rule conclusions
4. **Open source and free, trust first** — product capabilities have no paywall; only when evidence and user context support that peripherals may be a limitation can Coach offer optional recommendations. Official purchase links may contain affiliate codes and generate commissions, but commissions must not influence diagnosis, recommendation triggers or product ranking, and commercial relationships must be clearly disclosed

**Evolution of tension perception** (an honest record of the theory): the early vision inferred "hand tension" from recordings (PTC, Pure Tension Coeff), but after review it was confirmed **not to hold** — PTC is actually miss-frame acceleration-error density and does not directly measure muscle tension. The current product uses deceleration-phase quality (SPARC, etc.) as the core diagnosis, and hand tension is left for future validation with a hand camera. The related historical designs have been archived and no longer serve as the product contract.

## 3. Who It's For

**Core users**: serious KovaaK's players, mainly in mainland China, who want objective diagnosis from real training input. Launch covers static/dynamic clicking, continuous tracking and target switching; movement aiming only provides outcome-only observations when player movement telemetry is missing, and does not generate movement mechanics diagnoses. After explicit user enablement, Windows Desktop uniformly captures Raw Input within the KovaaK process gate and maintains a bounded hardware-encoded replay buffer of the KovaaK window; after Stats / Performance arrive, it slices them after the fact into independent Runs, so users do not need to manually record the screen, match CSVs or split consecutive runs in the main path.

**Expansion (later phases)**:
- International users (Phase 3+)
- Long term: power users willing to install a hand camera

**Not for**: users who only want generic chat advice unrelated to their own training and are unwilling to provide any analyzable training evidence. The goal of the automatic capture main path is precisely to eliminate the burden of manual screen recording, CSV pairing and slicing.

## 4. Core Value Proposition

| # | Value | Implementation |
|---|---|---|
| 1 | Fair metrics | decel_frac / SPARC / linearity / throughput / reverse_ratio / path_efficiency, etc. (academic anchors: Balasubramanian 2012 / Fitts / Novak 2002) |
| 2 | Three-layer candidate diagnosis | Observation → candidate mechanism/alternative explanation → prescription (rule engine `advice.py` / `advice_tracking.py`); never upgrades unmeasured causation into fact |
| 3 | AI Coach conversation | A persistent Coach that can invoke app capabilities; it can query the complete action-level processed data of an entire run, look for patterns and counterexamples, and form the final teaching explanation, rather than being a paraphrasing layer for deterministic reports |
| 4 | Long-term progress tracking | Trends + ④ progressive training plan (now carried by coach-runtime's teaching/plan product commands) |
| 5 | Configurable LLM Coach | The current product has no paywall; users select and connect an available LLM provider in Settings (bring your own key, or optionally subscribe to an official hosted plan), and Coach and deterministic diagnosis belong to the same product loop |
| 6 | Persistent Coach lowers learning cost | When a provider is available, the coach agent can step in at any time and invoke the product capabilities owned by the current user; users memorize less of "which menu to click" and rely more on conversation for follow-ups, analysis and planning |
| 7 | Input-native rather than video-dependent | Raw Input + KovaaK Performance / Stats directly generate input kinematics; MP4 is only used for intuitive human-viewable replay and problem localization, and is not an input to any analysis path (tightened alongside CV retirement from 2026-10-24, see §14) |

## 5. Product Form and Phases

### 5.1 Form
- **Open-source, free desktop hybrid application**: the current technical baseline is a Tauri 2 shell + a local analysis runtime (Raw Input / KovaaK data parsing / external telemetry ground-truth projection) + a Coach Agent runtime (based on the in-project Pi source code, taken over by the project and reworked for productization) + an LLM provider that the user selects and connects themselves. The specific open-source license and release obligations are confirmed separately during release preparation; this does not change the direction of making product capabilities freely available.
- **Developed with Web technology, delivered as a desktop application**: for now the Web frontend can be used for fast development and validation, but the final interface is designed as a local desktop application rather than a website; the marketing landing page is separate from the application, and the application logo serves only as a static brand mark and does not carry navigation.
- **Coach-first workspace + left session rail**: Coach is the default main workspace; `/` enters the Coach home page, and `/s/:sessionId` opens the specified session. The left Session rail handles session, History and Settings navigation; the top bar only carries application status and no longer provides a right-side Coach toggle.
- **Local-first + optional account**: the profile, Coach relationship and History all belong to the local profile of the current OS user. Without registering or logging in, all local capabilities and the bring-your-own-Key path remain fully available; the account serves only registration, login and quota management for the official hosted model service (subscription plans). Whether a third-party Provider requires authentication is decided by the Provider itself; if authentication is required, it happens only between the user and the model service they choose.

### 5.2 Phases
| Phase | Form | Business model |
|---|---|---|
| **Internal technical preview** | Controlled environment, flicking-only; validates the Raw + KovaaK window replay buffer within the process gate, post-hoc Run splitting from Stats / Performance, the three analysis modes and the core loop; not a complete v1 | No paywall; users configure an available LLM provider themselves; no commercial recommendations introduced |
| **v1 open-source early release** | Open-source desktop application; supports automatic capture that produces Runs pending analysis, the full Coach loop for static/dynamic clicking, continuous tracking and target switching, an independent manual fallback, Windows Raw Input beta and Provider Settings; movement aiming stays outcome-only when there is no movement telemetry | All product capabilities free; official hosted model plans are an optional subscription and not a gate on product capabilities |
| **B Coach loop deepening** | On top of the launch loop, iterate on the quality and coverage of profiles, training plans, retests and product commands | Remains open-source and free; commercial recommendations are not a prerequisite for the Coach loop |
| **C Recommendations and ecosystem maturity** | Internationalization and a verified peripherals catalog are connected incrementally | Official purchase links may earn commission via affiliate codes; this must be clearly disclosed, and commission must not affect diagnosis, recommendation triggering or ranking |

> "Free" means Aiming Cookie does not charge users for product capabilities; the official hosted model plans (subscriptions) sell a model supply service, not product capabilities. A third-party LLM provider chosen by the user may charge according to its own rules; such fees belong to the independent relationship between the user and the provider and are not Aiming Cookie revenue.

### 5.3 Product Capability Priority Relationships (not the same as the current work queue)

Product capabilities evolve according to the following dependency relationships; the specific work order, current Gate and future milestones are maintained only in `docs/ROADMAP.md`.

1. **Complete Coach diagnostic loop**: automatically capture the Raw + KovaaK window replay buffer and split it post hoc into independent Runs → user confirms one Run → specialized analysis for static/dynamic clicking, continuous tracking or target switching → complete action-level processed data, metrics and candidate diagnoses → Coach synthesizes an explanation based on supporting evidence and counterexamples → local history, plans and retests; movement aiming keeps only outcome-only when there is no movement telemetry; unselected Runs remain pending analysis; the independent manual `MP4 + Stats` fallback has been retired along with CV (2026-10-24, see §14);
2. **Loop reliability and a shared design language**: support for state/failure/recovery, notifications, logs and History, plus unified tokens and base components;
3. **Target-side evidence and quality Gate**: Raw Input handles input kinematics; target-side numeric evidence such as target/crosshair relative error is generated by the paired external telemetry ground-truth projection and constrained by the quality Gate. Local CV visual preprocessing has been retired (2026-10-24, see §14), and MP4 no longer produces any numeric evidence; if any vision model reading of clips is restored in the future, a separate versioned, explicitly authorized contract with a budget cap must be established;
4. **Operations and ecosystem capabilities**: open-source release, Provider / authentication integration, explicit export / import, a verified peripherals catalog, commercial relationship disclosure and affiliate link governance;
5. **Multi-game expansion** (signed off 2026-10-12, see §14): after KovaaK's, integrate **Aim Lab**, positioned as the **full kinematics tier** (target trajectories + player camera trajectory + event stream), with ground truth sourced from Aim Lab's local read-only files (score SQLite + per-run replay), without relying on memory reading or unofficial cloud APIs; the data contract migrates per the existing R08 trigger-based migration (versioned `run_ref` + `source_kind`, an independent source adapter, not stuffed into the KovaaK parser). Aim Lab integration does not block the v1 launch; hand cameras and local capture beyond the existing input contract remain long-term.

The desktop application is not a standalone feature scheduled for the distant future, but the current product delivery form; the order of release engineering such as the installer, signing, notarization and updates is determined by the Roadmap.

### 5.4 Release Form

Before the complete v1, a **flicking-only technical preview in a controlled environment** may be provided to validate the core value chain of Raw + window replay buffer within the KovaaK process gate → post-hoc Run splitting from Stats / Performance → user-confirmed analysis → deterministic Report → optional Coach → minimal History revisit; when automatic sources are insufficient or running on a non-Windows platform, it degrades honestly according to the tier rules in §5.7 (the manual MP4 + Stats fallback has been retired along with CV).

The technical preview must sit behind environment access controls such as a VPN, SSO or a trusted proxy; this preview protection is not a product account system. The technical preview does not mean the Desktop installer, peripheral recommendations or tracking are complete. Minimal History includes at least a list, status/summary, analysis review and terminal analysis deletion; trends, comparison, filtering and import/export belong to the later complete capability.

User-visible Coach relationships and messages must not belong solely to a deletable analysis session; deleting an analysis only makes references become deleted/unavailable and must not delete Coach messages or the long-term profile. For the specific current status, next milestone and Go/No-Go Gate, see `docs/ROADMAP.md` and `docs/PROGRESS.md`.

### 5.5 Open-Source Free and Commercialization Boundaries

| Principle | Description |
|---|---|
| **One open-source product** | Aiming Cookie has only one product identity and one set of capabilities; it is not split into free / paid editions, and core Coach capabilities are not carried by a closed-source premium edition |
| **Product capabilities are not charged for** | Analysis, deterministic diagnosis, Coach, History, the long-term profile, training plans and product commands have no capability wall and do not change with the payment status of official plans; official hosted model plans only affect the model supply channel. When no provider is configured, there is no Coach conversation, AI explanation, long-term profile maintenance, training plan or Coach product commands, but local metrics, deterministic diagnosis, rule-based hints and History remain available |
| **Optional account** | An account is not a prerequisite for using the product: without registering or logging in, local capabilities and the bring-your-own-Key (BYOK) path are fully available. An account is opened voluntarily by the user and is used only for registration, login and quota management of the official hosted model service (subscription plans); the local profile remains the ownership boundary for Desktop data and the Coach relationship |
| **Provider cost and connection method are independent** | Users select and connect an LLM provider themselves; the Provider itself may have no concept of accounts or login, and the connection method can be no authentication, a local endpoint, API key, OAuth or device-code. When authentication is required, it belongs only to the relationship between the user and the Provider. Any fees a third-party provider may incur are defined directly by it; the official hosted model plans are an optional supply channel operated by Aiming Cookie itself, alongside third-party providers, freely chosen by the user |
| **The Pi catalog is the product catalog** | The built-in provider/model catalog of the pinned Pi serves directly as Aiming Cookie's product catalog, with no separate provider/model allow-list; all built-ins supported by Pi should be exposed and usable. A custom OpenAI-compatible profile has the user provide the provider name, base URL, API key and model ID |
| **Affiliate commission is a revenue source** | When Coach has reasonable grounds to believe a peripheral may help the user solve a problem, it may offer optional product recommendations; official purchase links may contain Aiming Cookie's affiliate code and generate commission |
| **Commercial firewall** | Commission, brand partnerships, inventory or conversion rates must never enter diagnosis, recommendation triggering or product ranking; recommendations must state the rationale, uncertainty, free alternatives and the commercial relationship |
| **Purchase is not a product condition** | A user not purchasing, ignoring recommendations or using non-affiliate channels must not degrade Coach, analysis or other product capabilities; when evidence is insufficient, Coach should explicitly advise against purchasing |

**Relationship between Coach and analysis (target model)**:

```text
User ⇄ Resident Aiming Coach (provider available; experientially like a continuous coaching relationship)
              ↑ reads / references
    Analysis records, performance profile, deterministic diagnoses  (context tools and medical record)
```

- Coach conversations **can** dig deep into a specific aim-practice analysis, and **can** also be unbound from any single analysis (e.g., summarizing a week's progress, follow-up training suggestions).
- Coach is the product's **Agent operation layer**: analysis, History, trends, reports, training goals and subsequent app operations are tool capabilities it can invoke; it is not a read-only chat page next to the Report. The current frontend hosts this relationship in the Coach main workspace, with the left Session rail as the only primary navigation; safe Analysis metrics, timelines and evidence can appear as Coach message cards, and only during video walkthroughs does a side-by-side video + conversation area form to the right of the rail.
- **Operation authorization and delegation**: When the user gives an explicit, unambiguous natural-language instruction in the current Coach message for a registered product operation, that instruction is the direct authorization for that single operation; consequential operations, including deletion, no longer require a second confirmation. Consequential operations that Coach proposes on its own, infers from context, or whose parameters remain ambiguous must still first explain their impact and wait for confirmation or clarification. API keys, OAuth/device-code, system and privacy permissions, file selection, real-world training and subjective facts must still be completed or explicitly stated by the user personally; Coach is responsible for preparing, navigating, waiting and verifying, and must never fill in, answer or infer on the user's behalf.
- All delegated actions are still executed only through registered product commands shared with the UI, and retain owner scope, stable references, capability checks, idempotency, auditing and privacy boundaries; adopting Pi does not mean opening shell, filesystem, arbitrary network, DOM or system-control permissions.
- The experience goal approximates "one long coaching relationship"; engineering-wise it relies on a **persisted performance / characteristics profile**, and on **continuity after the agent context window fills up** (summarization, window switching, rebuilding from the profile) — the continuity strategy is to be researched separately and its implementation is not locked down in this PRD.
- **Migration compatibility**: The session-bound chat/route in the current code may be retained during migration as a compatibility layer for legacy data and legacy entry points, but no new dependencies may be added on it, and it must not serve as the final releasable state for the internal preview. Before the internal preview Go, the user-visible Coach relationship and messages must no longer belong solely to a deletable analysis session; the end state is a coaching relationship that can reference 0~N analyses, with interaction driven by agent runs, tool events and product confirmations.

**Deletion semantics (target)**:

| Operation | Behavior |
|---|---|
| Delete a **queued / analyzing** record | **Not allowed** (must wait for completion or failure) |
| Delete a **completed / failed** analysis | Deletes the results and managed artifacts owned by that Analysis; does not delete the KovaaK Run, the Run-owned Raw Input trace or the user's original Stats / Performance files; Coach conversations and long-term memory are retained, with references shown as deleted / unavailable |

### 5.6 First Launch and Default Routing

| Condition | Default landing |
|---|---|
| First launch, onboarding not yet completed | **Activate Coach / Provider onboarding**: first explain Coach's value, third-party Provider costs and data boundaries; connecting a Provider is the mandatory main path |
| Onboarding completed, no analysis history and no discovered Runs | **Enter the Coach main workspace**, showing the auto-capture enabled/standby status; no Provider-less analysis entry point is provided |
| Onboarding completed and the "Intro Session" not yet created | **Automatically create and open the Coach "Intro Session" session** (one-time on first launch; no skip button — the user starting a new conversation/switching to another session counts as skipping, after which it is never auto-created again) |
| Runs pending analysis, other Runs or analysis history exist | **History**, showing training pending analysis at the top, with other training records and analysis records distinguished below |
| Provider not configured or needs recovery | Capture and existing Run/History records may be retained, but no Provider-less Analysis, deterministic report or Coach answer is created; Coach shows only a recoverable "Connect / Reconnect Provider" entry point |
| Records exist and Provider is available | Returning visits go to History or the specified Coach session; session and draft state are preserved, and Coach does not use a standalone right-side toggle as an entry point |

### 5.7 Input and Analysis Modes

The product does not let the user choose between analysis modes. For new Runs, the server automatically selects the highest-quality path based on evidence availability (2026-08-10 decision, superseding the 2026-08-09 fixed multi-source decision); historical records can still display legacy modes:

| Mode | Required inputs | Main outputs | Role of video |
|---|---|---|---|
| **telemetry_multimodal** (when highest available) | KovaaK Run (Stats + Performance) + paired external telemetry (ExternalTelemetryRun) + canonical window; Raw Input and MP4 not required | Target-side evidence from telemetry ground-truth projection (target position/trajectory/spawn-death events) + full Coach; for import and data contract see `docs/EXTERNAL_TELEMETRY_IMPORT.md` | No video needed |
| **input_native** | KovaaK Run (Stats + Performance) + Windows Raw Input + canonical window | Basic native analysis + Coach; without paired telemetry, target-side conclusions are marked unavailable | No video needed; must not claim target-side evidence |

The `multimodal` and `video_fallback` tiers are no longer produced (CV retired 2026-10-24, see §14); legacy mode values in historical records remain readable permanently.

Rules:

- New Runs are automatically selected with downgrade order `telemetry_multimodal > input_native`; the user does not manually select a mode; when neither tier is available, Coach explains that this run cannot be analyzed and what to do next;
- Fallback is an officially usable limited analysis, not a fabricated complete result; every result must show missing sources and limitations, and prompt the user to fix capture to obtain higher-quality analysis;
- Raw Input records only relative `dx/dy`, timestamps and mouse buttons; keyboard input and absolute desktop coordinates are not captured;
- Aiming Cookie does not modify the mouse hardware polling rate; regardless of the polling rate the device reports at, Raw Input's canonical motion time granularity is fixed at 1 ms, up to 1000 Hz. `dx/dy` within the same millisecond are each accumulated into at most one motion record, and no zero-filled records are generated; mouse button press/release edges are not subject to this cap and keep their order. This normalization preserves the net X/Y displacement per millisecond but intentionally does not preserve sub-millisecond path shape; the product must never describe it as a hardware polling rate measurement or as sub-millisecond motion evidence;
- Raw Input is off by default; when first enabled, the user must be clearly informed of the local capture scope, purpose and how to turn it off;
- With paired external telemetry, enter telemetry_multimodal; without telemetry but with Raw Input, enter input_native; neither tier may fabricate target-relative error or visual reaction moments — lower-tier paths may only state conclusions actually supported by their sources;
- Performance / Stats are responsible for scenario identity, challenge time, kill/hit events and available target configuration; Raw Input is responsible for input kinematics; video is used only for intuitive replay and issue localization, not as an analysis input;
- Auto-capture must not rely on a nonexistent real-time Challenge hook; the app continuously captures Raw within the KovaaK process gate, and keeps the encoded stream of the KovaaK window only (hardware encoding preferred; when both hardware encoding tiers are unavailable or incompatible with the capture adapter, it falls back in a controlled manner to software MFT encoding, with the encoder path recorded in the diagnostics bundle) in a bounded replay buffer of the most recent 300 seconds, then uses stable Stats / Performance after the fact to split consecutive runs into independent Runs; the 300 seconds are measured in wall-clock time, but v1 generates permanent Run-owned MP4s only for normal/timescale-only Challenges with `Pause Count = 0`; when `Pause Count > 0` is detected, diagnosable partial/unavailable evidence is retained, no permanent MP4 is generated, and Raw/Performance is not marked as canonical aligned; when this range is exceeded or any source's coverage is incomplete, explicitly downgrade and never fabricate complete Raw / MP4;
- When a single capture produces only one analyzable Run, it is selected by default and awaits user confirmation; when multiple are produced, the user must choose one to start analysis, and the rest remain in History's training pending analysis — they do not enter Tasks, are not merged and are not auto-deleted;
- When multiple sources cannot be reliably aligned, retain the Run's incomplete/failed record and explain the missing cause; never write inferences as measurements;
- New KovaaK scenarios automatically enter the corresponding category analysis pipeline via multi-level identification (2026-08-15 decision): an exact reviewed hash takes the exact fast path; locally verifiable scenario structure (same-name `.sce` and frozen Challenge configuration) confirms static/dynamic; next, the challenge shape (challenge_shape, candidate-level statistical criteria) derived from frozen Stats/Raw facts gives a category candidate; then scenario-name keywords give a category candidate (strafe/track→continuous tracking, switch→target switching, pasu/reload→dynamic clicking, defaulting to static clicking basic analysis when nothing matches); when all fail, it is processed with static clicking basic kinematic analysis and the family is marked unresolved. No identification level blocks category analysis for being "unreviewed"; however, scenario names and statistical shapes are always only candidate hints (they do not constitute scenario identity), and an exact scenario profile remains the sole license for scenario-specific prescriptions and exact benchmarks within a category; target-side numeric evidence such as target-relative error may only come from telemetry ground-truth projection (no visual measurement after CV retirement); when exact calibration is missing, the corresponding limitations must be explicitly retained, and exact conclusions from similar scenarios must never be borrowed;
- Non-Windows platforms must clearly show that Raw Input is unavailable; without paired telemetry, no analysis is created and the corresponding limitation is shown.

### Current Coach Run analysis gate

New Run-based Analysis created from the Coach flow is tiered automatically by
the server: `telemetry_multimodal` requires paired external telemetry
(ExternalTelemetryRun), Stats, Performance (`.perf`), and a resolved canonical
time window; Raw Input and managed KovaaK-window video are not required;
`input_native` requires Stats, Performance, Raw Input, and a resolved
canonical time window. The server selects
`telemetry_multimodal > input_native`; the CV-dependent `multimodal` and
`video_fallback` tiers are retired (2026-10-24) and historical mode values
remain readable.
The source gate returns bounded missing-source codes and never exposes
paths or raw payloads.

Capture-pending and analysis-ready are separate states. A Run with no usable
tier remains retained as a pending/incomplete capture record with explicit
missing reasons; it is not enqueued. Existing historical Analysis rows and
their recorded modes remain readable, but the tier is chosen by the server,
not by the user.

## 6. Core Experience Flows

### 6.1 First-Run Journey (onboarding) — All Users

```
Download and install → Launch (no Aiming Cookie sign-up or login required)
  ↓
Activate Coach / Provider onboarding
  ├ Explain: Aiming Cookie is open source and free; third-party Providers may charge fees
  ├ Explain: once connected, you get explanations, targeted training, long-term follow-up and retests
  ├ Explain: L1-L3 normalized facts, evidence and diagnostic context may be sent to the selected Provider; Raw traces, MP4s, raw CSV / protobuf or private parser payloads are not sent
  ├ Main path: choose a Provider/model from the Pi catalog and, according to its capabilities, connect directly, enter an API key, complete OAuth/device-code authorization, or create a custom OpenAI-compatible profile
  └ While the Provider is not set up, stay in onboarding; do not enter Provider-less analysis
  ↓
Enable Desktop auto-capture and explain its scope
  ├ KovaaK process appears → auto-capture Raw + a bounded replay buffer of the KovaaK window only
  ├ Stats / Performance arrive → sliced after the fact into independent Runs
  └ Any required source unavailable → keep an incomplete Run, waiting for the source to recover or to fail explicitly
  ↓ User switches back from KovaaK to the app
Select this Run
  ├ Only one → selected by default, awaiting confirmation
  └ Two or more → user selects one; the others remain pending analysis
  ↓ Click "Start analysis" to enter the highest available analysis tier automatically selected by the server (telemetry_multimodal / input_native)
processing (local runtime, can run in background / user can switch away)
  ├ Teaching moments: metric explainers + software tutorials
  └ Switch-away fallback: empty-state preview card
  ↓ On completion
Global toast + top-bar badge (no forced navigation)
  ↓
Coach-backed diagnosis (generated once a Provider is available; Run/failure records are still retained)
  ├ Input kinematics + action-level data overview + candidate mechanisms/alternative explanations + metrics + rule-based prescription cues + charts
  ├ Clearly show evidence sources: Raw Input / Performance / Stats / external telemetry
  └ Without telemetry ground truth, do not show or claim target-relative error conclusions
  ↓
Provider available → Coach auto-expands after the first analysis completes
  └ Inspect whole-run actions and counterexamples → observation → plain-language explanation → evidence → training method → expected change → retest
Provider unavailable → keep local metrics, deterministic diagnosis, rule-based hints and History; show "Connect a Provider to activate Coach"
  ↓
history (training pending analysis + training records + analysis records)
```

### 6.1.1 Intro Session — One-Time on First Launch

After onboarding completes, on first entering Coach, the "Intro Session" session is automatically created and opened (one-time first-launch flag; no skip button — starting a new conversation/switching to another session counts as skipping). The session is driven by a one-time intro skill:

- Coach chat collects four questions: which games you play, how long you have practiced KovaaK, self-assessed strengths and weaknesses, and goals; and invites the user to provide a Steam profile link (optional, skippable)
- User basic info (games/experience/self_assessment/goal/steam_profile_url) is validated against an allowlist and saved to `config/user-profile.json`, readable by all subsequent Coach sessions
- Analysis uses only **score-level** data: local KovaaK Stats/Performance, community benchmark (S2) scores and rank placements, progress curves, training time, plus user self-assessment; **action-level assertions are forbidden** (Raw Input/telemetry-level behavioral conclusions may only come from the Run analysis pipeline)
- Output structure: one-sentence type judgment → evidence-backed observations (including a comparison of self-assessment vs. data) → exactly one improvement point → category-level "next step"; **specific prescriptions are only provided after Run analysis (action-level pipeline)**; the Intro Session gives no prescription cards
- No local KovaaK records and no scores found on Steam → skip the benchmark-run flow, provide only usage guidance, and offer a one-click entry to the "community benchmark training list (S2)"
- Copy is generated by the selected Provider model, not hard-coded; any cited numbers must come from the real data fed in; terminology is unified as "community benchmark training list"

### 6.2 Return Journey (with analysis history) — All Users

```
Launch (no product login required) → has Runs or analysis history → History (entered from the left Session rail)
  ├ Top: training pending analysis: select a Run and start analysis
  ├ Training record list: other Runs, source completeness, Raw / MP4 status, analysis status
  ├ Analysis record list + (planned) trends
  ├ Analysis records can be viewed as summaries on this page, or selected and handed to Coach
  └ When a provider is available: enter a Coach session from the left Session rail, or have a contextual action navigate to the current session
  ↓ Branches
View history / create a new draft from the rail / continue the conversation in the Coach main workspace
```

With no Runs and no analysis history, a return visit lands in the **Coach main workspace**, where Coach explains the capture standby state and next steps (consistent with §5.6).

### 6.3 Key States
- **Capture status**: standby, capturing, finalizing, complete and failed are each expressed separately; the optional tray/floating status does not steal focus and can be turned off in Settings
- **Completion notifications**: global toast + top-bar badge (visible on any page, no forced navigation); Run finalization, partial Raw/recording failures and analysis completion are each expressed separately
- **Empty states**: with no Runs, explain how to enable auto-capture and launch KovaaK; with no Raw or telemetry, explain whether analysis conditions are currently met
- **Failure states**: process detection, window recording, Raw Input, Stats/Performance, window switching, input alignment, telemetry pipeline / Provider LLM / network disconnect are each clearly described + retry or fallback
- **Deletion**: in-progress items cannot be deleted; completed/failed analyses can be deleted, without deleting Coach memory by default (§5.5)

## 7. Feature Scope

### v1 (Early Open-Source Release)
- Dedicated analysis for static/dynamic clicking, continuous tracking and target switching (full action-level processed data + fair metrics + candidate diagnosis + Coach synthesized explanation and prescriptions); movement aiming provides outcome-only when player-movement telemetry is missing
- KovaaK Run auto-discovery and local training records (Stats / Performance)
- Windows Desktop auto-capture of Raw Input and a bounded hardware-encoded replay buffer of the KovaaK window only; after Stats / Performance arrive, sliced after the fact into independent Runs pending analysis
- Windows Raw Input opt-in and input-native flicking baseline diagnosis; on non-Windows, clearly state that Raw Input is unavailable and the analysis limitations
- Two analysis modes, telemetry ground truth / input-native; reports show evidence sources and missing coverage
- Coach conversation, long-term profile, training plans and retests (agent loop + KB); once a Provider is available, bounded L1-L3 normalized facts/evidence can be used as ordinary Coach context without adding per-Run consent
- First-run Provider onboarding: value / cost / data-boundary explanation, connection, testing, skipping and recovery
- Enter, edit, test, select and remove LLM providers/models in Settings; fully expose the pinned Pi built-in catalog, and support custom OpenAI-compatible profiles composed of provider name, base URL, API key and model ID
- Local history (trends + list + delete / export / import)
- Storage shows total usage and per-category usage for Run recordings, Raw traces, Analysis artifacts and incomplete capture data; managed manually by the user, with no silent automatic cleanup of Run-owned evidence (Run recordings and Raw are deleted only by explicit user action; Analysis artifacts are cascade-deleted with Run deletion, and have an adjustable, disableable total-size cap with automatic cleanup — default 10GB, cleaning only Analysis artifacts, signed off 2026-10-11)
- Product use does not require sign-up or login; the officially hosted account service is optional (acknowledged as a fait accompli on 2026-10-11, see §9.1)
- Open-source release; all product capabilities free
- Completion notifications + failure states
- Logging (at each layer: local analysis runtime / agent / provider requests)

### Phase B (Deepening the Coach Loop)
- Quality improvements to long-term performance / trait profiles and cross-context continuity
- Rich Coach explanation display (Generative UI, signed off 2026-10-28): while explaining, Coach can generate constrained rich UI sections (layout cards, metric cards, charts, follow-up question buttons), interleaved with the text explanation and streamed; it is positioned as an **explanatory view of the explanation** — not a new measurement source, not a carrier of training plan facts, and not a confirmation credential; numbers must share the same source as the text explanation (analysis data Coach has already read), charts keep units and definitions, and recomputing metrics via the DSL is forbidden. The model outputs a controlled DSL (no HTML/JS), with a version-locked component allowlist; see ARCHITECTURE §5.3 for the system contract
- Deepening of training plans, evidence localization and the retest experience
- Export / import and migration recovery for the local long-term profile
- Third-party knowledge packs: local import, whole-library replacement and profile switching (the official knowledge base is the default always-present profile; a broken pack fails closed back to the official profile); an accompanying knowledge pack SDK (format spec / templates / validator) for third-party aim authors, located in `sdk/knowledge-pack/`; an online knowledge store is deferred

### Phase C (Mature Recommendations and Ecosystem)
- Compliant overseas deployment and improved access experience from mainland China
- Verified peripheral catalog, recommendation explanations and transparent affiliate links; commissions do not affect diagnosis, recommendation triggers or product ranking

### Long Term (not merged into current scope; extension points reserved)
- Hand camera (grip / force application / tremor / fatigue)
- Cross-platform screen recording and general mouse capture; currently only the Windows Desktop process gate (KovaaK's + Aim Lab) Raw Input and training-window recording are committed
- Integration with games other than Aim Lab

## 8. Key UI/UX Decisions

> Product-level decisions; implementation details live in the respective specs / plans.

| # | Decision | Phase |
|---|---|---|
| 1 | First launch enters Provider onboarding first; connecting a Provider is the main path. After onboarding completes, with no Run/Analysis → Coach main workspace, with pending records → History; no longer enters a standalone new-analysis page | v1 |
| 2 | The Desktop main path automatically captures Raw + the KovaaK window replay buffer, and after Stats / Performance arrive, slices them after the fact into independent Runs; the manual MP4 + Stats fallback UI was retired along with CV (2026-10-24, see §14) | v1 |
| 3 | processing can run in the background; teaching moments = metric explainers + software tutorials; empty states show preview cards | v1 |
| 4 | Analysis is retained as an internal local object; users consume results through History safe summaries or Coach explanations. When a Provider is available, Coach can emit deterministic metric, timeline and evidence cards in messages; when not configured, a recoverable activation entry is provided | v1 |
| 5 | coach_dialogue and other product capabilities are permanently free of capability walls and do not change with the payment status of the official hosted plan; Settings manages the user-selected provider, model and authentication status, and the official hosted plan sits alongside bring-your-own-Key as an optional supply channel | All phases |
| 6 | History and Coach long-term data use the local profile as canonical; supports delete / export / import and explicit migration; no account-based cloud sync is planned | All phases |
| 7 | Accounts are an optional capability, not a prerequisite for use: by default local and login-free, with all local capabilities and the bring-your-own-Key path fully available; accounts only serve the official hosted model service (registration, login, subscription and quota management) and do not carry a product cloud identity; a Provider may require no authentication or may use its own supported authentication methods, none of which create a product identity | All phases |
| 8 | Failure states: local analysis runtime / Provider LLM / network disconnection are spelled out separately; Provider failures do not block the local loop | v1 |
| 9 | Logging is cross-cutting: local analysis runtime / agent / Provider requests are separated by layer; secrets never enter ordinary logs | v1 |
| 10 | Automatic KovaaK Run discovery, Windows Raw Input opt-in and KovaaK-window-only automatic screen recording enter v1; without a real-time Challenge hook, use process-gated continuous hardware encoding and a 300-second bounded replay buffer, and slice windows after the fact per Stats / Performance; normal/timescale-only produce permanent MP4s, paused runs fail closed | v1 |
| 11 | Analysis complete: global toast + top-bar badge, no forced navigation | v1 |
| 12 | When a provider is available: a completed analysis can immediately be referenced by Coach; Coach can also start conversations not bound to a single analysis, and operate the capabilities available to the current user through the same product commands as the UI | v1 |
| 13 | Separate memory of source folders for video/CSV upload: **not a code bug** (Chromium sharing directory memory per origin = native browser behavior; the two current independent inputs already remember separately). Forcing isolation would require the File System Access API (a new feature). **The later packaged desktop app does not use a browser, so this issue does not reproduce in the target form** | Won't fix (web interim state; disappears in desktop form) |
| 14 | Deleting analysis records does not cascade-delete Coach memory; a Run's source files still belong to the user. Automatic MP4 / Raw trace can be removed separately by the user per the Storage contract; whole-Run metadata deletion, source-file invalidation and reference relationships remain frozen by the lifecycle spec/plan | v1 target |
| 15 | The persistent Coach is the Agent operation layer; its product capabilities are aligned with the current user, and analyses and performance profiles are context tools. Registered product operations explicitly and unambiguously requested in the user's current message may be executed directly, including consequential operations such as deletion; consequential operations autonomously inferred/proposed by Coach still require confirmation, and secrets/authorization/file selection/real-world and subjective facts are still handled by the user | v1 |
| 16 | MP4 serves intuitive replay and problem localization; it is not an input to any analysis path, and the video compatibility fallback was removed along with CV retirement (2026-10-24) | v1 |
| 17 | Coach may recommend peripherals only when supported by evidence and user context; every commercial recommendation must disclose the affiliate relationship and show the basis, uncertainty and free alternatives; commissions must not influence diagnosis, triggering or ranking | C |
| 18 | A single run is selected by default and awaits confirmation; with multiple runs, one must be selected to start analysis; the remaining Runs are kept as "Training pending analysis" at the top of History, not entering Tasks, not merged, not auto-deleted | v1 |
| 19 | Automatic Raw and automatic MP4 are Run-owned evidence. Settings first shows categorized storage usage, managed manually and separately by the user; no automatic TTL, automatic deletion of the oldest Runs or one-click clear-all | v1 |
| 20 | The only user-visible top-level consumption surfaces are Coach, History and Settings; Tasks and the standalone Analysis page are retired, and old URLs redirect to History. Desktop minimum content width `1180px`, History/Settings max content width `1040px` and centered | v1 |

## 9. Architecture Division of Labor (Desktop Hybrid)

| Layer | Location | Notes |
|---|---|---|
| Capture Coordinator + KovaaK Run parsing + input-native kinematics + telemetry ground-truth projection metric computation | **Local sidecar / Tauri native layer** | Captures Raw and the KovaaK window replay buffer together within the process gate, slicing Runs after the fact per Stats / Performance; analysis sources of truth are telemetry projection and Raw Input, video is used only for replay |
| Coach Agent runtime (agent loop / tool registry / workspace / event stream) | **Local sidecar** | Uses the in-project Pi source as the baseline and allows productizing modifications, not constrained by ongoing compatibility with or following upstream Pi upgrades; Aiming Cookie connects business data through stable domain tools, permission boundaries and persistent Coach state |
| LLM inference requests | **User-selected Provider, local model or official hosted service** | Desktop directly uses the user-configured Provider credential (bring-your-own-Key), or user credentials issued locally under the official hosted plan; model requests go to the user-selected Provider or the official hosted service |
| Landing / release / optional peripheral catalog | **Online surfaces without user identity** | Do not store user profile, Coach, History or credentials; do not establish product accounts or authentication services |
| Official hosted model service (optional subscription) | **Self-built online service** | The only official online surface carrying user identity: account, subscription and quota data serve only model supply, separated from the Desktop local data boundary |

> FastAPI, worker and the Coach sidecar serve local product capabilities; the local runtime must never be turned into a carrier for product accounts, session/JWT or a user database for the sake of reusing existing Web assets. The official hosted model service is an independent external online surface (see 9.1), and its account and subscription data do not enter the Desktop local data boundary. The marketing landing page, release distribution and the future peripheral catalog are separated from the Desktop local data boundary.

### 9.1 Online Surfaces and Identity Boundaries

Aiming Cookie's release and teaching online surfaces do not depend on user identity; the official hosted model service (optional subscription) is the only official online surface carrying user identity:

| Component | Deployment | Notes |
|---|---|---|
| Landing page | Static hosting / CDN | Explains Coach value, Provider costs and data boundaries, provides demos with subtitles/text steps and a download entry; does not collect credentials |
| Desktop installer distribution | Versioned object storage or release hosting | Supports verification, rollback and target-region availability validation |
| Optional peripheral catalog | Static versioned data or identity-less service | Provides only product facts, compatibility info, commercial disclosures and affiliate links; does not store user training profiles |
| Official hosted model service (optional subscription) | Self-built server | Hosts registration/login for optional accounts, subscription plans and model quota management; serves only model supply and subscriptions, does not store user training profiles, Coach data or local credentials |
| Diagnostics bundle upload | Static Worker + object storage (14-day lifecycle) | Hosts diagnostics/bug-report bundles actively submitted by users; gated by a lightweight upload token, with the client degrading to local export on failure |
| Domain | Compliant registration and DNS | Evading ICP filing is not a product goal |

If Provider OAuth/device-code is supported, it must be completed via a reviewed Desktop/local callback or the Provider's official flow; it must never be used as a reason to establish Aiming Cookie user accounts, a central credential broker or an authentication server. Specific hosting, regional availability and compliance obligations are reviewed before release.

## 10. Success Criteria

**Technical preview success**:
- Automatic capture can slice consecutive KovaaK Challenges after the fact into independent Runs; a single run is confirmed by default, with multiple runs one is selected, and the remaining pending Runs can be retrieved in History;
- New Runs automatically select the highest available path server-side per `telemetry_multimodal > input_native`; when no source is available at all, only a failed/pending-completion record is kept;
- Abnormal exits do not leave unrecoverable permanent in-progress states; failures are identifiable, recoverable or retryable;
- Without an LLM, deterministic measurements, candidate observations and rule-based prescriptions remain fully available;
- Analyses and related managed files are deleted according to the rules, without cascade-deleting Coach messages or long-term profiles;
- Storage shows categorized usage; Run-owned automatic recordings and Raw traces are managed only explicitly by the user, with no silent automatic cleanup;
- Controlled access, real-material E2E, key Browser/Desktop interactions, build and health checks pass.

The current, objective Go/No-Go Gates are maintained only in `docs/ROADMAP.md`.

**Product success**:
- v1 stage: the four launch target aim families (static clicking, dynamic clicking, continuous tracking, target switching) each pass their own analysis, quality and knowledge Gates; Provider onboarding and automatic tier capture thresholds are clear, with high retention and feedback quality
- Users find the diagnosis accurate ("this is exactly me") + Coach can proactively discover patterns, counterexamples and priority issues from complete movement data ("understands far more than me looking at metrics and rule reports myself")
- Stage B: Coach can give targeted training methods based on evidence, users are willing to execute them and complete retests, and the long-term profile can support subsequent adjustments
- Stage C: peripheral recommendations are seen by users as relevant, transparent and ignorable; affiliate revenue comes from helpful recommendations, not at the cost of diagnostic trust or training effectiveness

**Technical success**:
- Stable analysis (acceptable failure rate; specific threshold to be calibrated with real data)
- Performance (acceptable local analysis time; threshold calibrated with real data)
- Trustworthy metrics (cross-session comparisons are meaningful for users)
- A Run at the telemetry_multimodal tier must have paired external telemetry, Performance, Stats and canonical window all together (Raw Input and MP4 not required); the input_native tier must have Raw Input, Performance, Stats and canonical window all together; target-relative claims are generated only after the telemetry ground-truth projection passes the quality Gate; Coach can clearly distinguish the four types of evidence (Raw Input, external telemetry, Performance, Stats), and MP4 serves only as replay presentation
- When there is no Raw Input, on non-Windows, or when the user declines authorization, telemetry_multimodal may be entered only if paired telemetry is available; otherwise no analysis is created and the corresponding limitation is shown, without fabricating conclusions from missing sources
- The capture scope, authorization status, disable method and local retention boundary of Raw Input are clearly visible to the user
- Automatic screen recording captures only the KovaaK window, and the timelines of Raw/MP4/Stats/Performance are traceable; consecutive runs are never wrongly merged

## 11. Non-goals (explicitly excluded)

- Standalone Dashboard page (merged into the history trend card)
- Academy (not in navigation until there is real training content)
- Mandatory accounts and account-based cloud identity (accounts are only an option for the officially hosted model service; product use does not require registration or login, and History / Coach data is not cloud-synced via accounts)
- Multi-game support: integration of games other than KovaaK's is long-term; **the only exception is Aim Lab** (signed off for inclusion on 2026-10-12, full motor-learning tier, see §5.3 and §14)
- Hand camera v1 (long-term)
- Raw Input currently does not extend to the keyboard, absolute desktop coordinates or arbitrary background applications; the process gate is extended from KovaaK's to Aim Lab (signed off 2026-10-12, see §5.3), and other non-training processes are still not captured
- Raw Input itself does not directly replace target/crosshair evidence; target-side conclusions can only come from the paired external telemetry ground-truth projection, and without a reliable source no conclusions such as target-relative error or visual reaction moments are output
- Desktop release engineering details (Python bundling, installer, signing, notarization, auto-update; separate plan)
- Capability paywalls, and the practice of tying product capabilities to subscription conditions (except the officially hosted model plans as an optional model-supply service)
- General Benchmark platforms, leaderboard browsing, social comparison, background auto-scraping and arbitrary Benchmark providers are not in v1. v1 only allows, after explicit user consent, manually reading via a Steam Profile URL or 17-digit ID a set of product-reviewed KovaaK training item high scores, item tiers and completion; users may save one connected account of their own locally for later manual refresh. Other Profiles submitted ad hoc in chat are queried only in that turn, and neither identity nor scores are persisted; neither type of identity enters the Coach Provider. The user interface only calls it "KovaaK scores" or "training item scores", without highlighting external authors, course codes or difficulty systems. Coach may use de-identified scores to decide which item to check first, but must not directly diagnose reading, movement mechanics, physical state or peripheral issues from scores or course labels

## 12. Constraints and dependencies

- **Technical boundary**: Raw Input / KovaaK data parsing / external telemetry ground-truth projection + in-project Pi-based Coach runtime + Next.js/React frontend + FastAPI service + Tauri 2 desktop shell; specific versions are governed by dependency files and lockfiles (local CV retired, 2026-10-24, see §14)
- **Division of input sources of truth**: Raw Input measures user input kinematics and real mouse buttons; Performance provides the Challenge time window and automatic pairing anchor; Stats provides scenario, shot, kill/hit events and available configuration; external telemetry (RPM target/camera + OS Raw Input sidecar, paired on the import side as ExternalTelemetryRun) provides direct ground truth for target position/trajectory and spawn-death events, and is the authoritative source of target-side facts (import and data contract in `docs/EXTERNAL_TELEMETRY_IMPORT.md`); MP4 only provides intuitive replay for humans and issue localization and is not an analysis input; no single source may silently impersonate another
- **Privacy and platform**: In the first version, Raw Input is Windows-only, off by default, user opt-in, captured only when a KovaaK process is detected, and saved only locally. After the user enables Coach and selects a Provider, versioned, field-whitelisted L1-L3 facts/evidence may be used as ordinary Coach context; Raw traces, MP4, raw CSV / protobuf, private parser payloads and unknown fields are not sent. Non-Windows must have a usable fallback
- **Compliance**: The Landing page, release distribution and optional peripheral catalog comply with applicable requirements per the actual hosting region; "evading ICP filing" is never a product goal or wording; the specific launch plan is reviewed before release
- **Cost**: All analysis runs locally to reduce server cost; LLM usage cost is an independent relationship between the user and their chosen Provider; costs of the official static site, distribution and peripheral catalog are reviewed per the actual plan before launch
- **Mainland China access**: Optimize experience with lawful and compliant static hosting, release distribution and CDN solutions; actual availability must be verified before release

## 13. Related documents

| Document | Role |
|---|---|
| This PRD | **Direction anchor** (product level) |
| `docs/ARCHITECTURE.md` | Current/target architecture, domain boundaries, stable contracts and evolution order |
| `docs/ROADMAP.md` | Current priorities, next work slice and Go/No-Go Gates |
| `docs/PROGRESS.md` | Recently completed, current blockers, verification and handoff snapshot |
| `docs/design-system.md` | Frontend visual tokens, component boundaries and design asset governance |
| `docs/frontend-uiux-design.md` | Confirmed desktop app skeleton, Coach message card/video workspace and Coach-first IA design |
| `docs/archive/README.md` | Index of retired, frozen and completed materials, for historical tracing only |

## 14. Decision log (key choices + why)

- **Coach explanatory rich display uses OpenUI rather than ZCode-style sandboxed HTML** (2026-10-28, signed off by Diandian): The technical route for Coach-generated rich UI is [OpenUI](https://github.com/thesysdev/openui) (MIT) — the model outputs a constrained OpenUI Lang DSL, and the frontend renders it into its own whitelisted React components, rather than ZCode's "model writes arbitrary HTML + heavy sandbox isolation". Why: constrained components narrow the execution surface (only host-registered components are rendered, strings still need escaping, actions still need validation, the existing red line "arbitrary HTML rendering = XSS surface" is kept, zero iframes, CSP unchanged), the React ecosystem is ready-made (@openuidev/react-lang + react-ui, MIT), and inline chat-stream presentation suits explanation scenarios; a ZCode-style sandbox is pure cost for a single-user desktop product. The model side (GLM) already knows OpenUI Lang, so no compliance verification is done (signed off by Diandian: client-side compatibility only). Rendering quality has lower priority than honest presentation: parse failure/invalid component/over-budget must explicitly degrade and give a cause, never letting an old snapshot impersonate the current turn's result.

- **Windows release version launches with administrator privileges by default** (2026-10-27, signed off by Diandian): On startup the program requests administrator privileges via standard Windows UAC; the shell and its capture, analysis and Coach subprocesses run at the same privilege level, avoiding missing input traces or telemetry reads when the game is elevated but AC runs normally; UAC is not bypassed. If authorization is declined, the app does not start; non-administrator Windows accounts need administrator credentials; if run under another administrator account, the local profile belongs to that account. Capture still requires separate opt-in; UAC consent does not replace capture authorization. Installation scope remains per current user; upgrade installs and uninstalls request privileges as needed when closing elevated processes.

- **Desktop hybrid rather than pure web**: saves analysis server cost + solves concurrency; LLM supports user-supplied Providers, local models and the officially hosted service (live since 2026-09, see §9.1); the account system launched and operates alongside the officially hosted service (signed off 2026-10-11 acknowledging the fait accompli), with no account-based cloud sync; no waste in asset evolution
- **Open-source and free + transparent affiliate commission** (2026-07-13): analysis, Coach, History, training plans and product commands have no paywall; users bear any possible costs of their chosen third-party provider. Products may be recommended only when evidence and context support that a peripheral may be a limitation; official affiliate links may generate commission, but commission must not influence diagnosis, recommendation triggering or ranking
- **History and Coach profile are long-term local-first**: the local profile is the canonical owner; export / import handle explicit migration
- **Transparent affiliate links landed early** (2026-09-11): the "transparent affiliate links" originally planned for Stage C were implemented early — a self-built affiliate-links Worker deployed at `affiliate.example.invalid` (Taobao Affiliate/Pinduoduo link conversion, affiliate keys stored only in Worker Secrets), integrated on demand via Coach `purchase_links.lookup` when evidence supports that a peripheral may be a limitation; the principle that commission does not influence diagnosis, recommendation triggering or ranking is unchanged. This entry records the advancement of this capability relative to the stage division, without changing the stage-division body text
- **No confirmation gate on writing training facts** (2026-09-13): Coach can write training facts directly via native commands (training_plan.item.add / execution.record / retest.record), with no separate confirmation/grant hard gate; write discipline is constrained by the teaching skill's stage contract and prompts. The trusted instruction grant mechanism previously claimed in docs was never implemented; this entry confirms keeping the status quo without building it.
- **scenario.open consent gate stays at the prompt layer** (2026-09-13): "User consent must be obtained before opening a KovaaK scenario" is constrained by the tool description and teaching prompts, with no code-level enforced interception (no over-engineering); a single line of defense is a known and accepted trade-off.
- **Intro Session is one-time and bounded by the score layer** (2026-09-13): after Onboarding, the first launch automatically creates an "Intro Session" session (no skip button; switching away skips it); analysis uses only score-layer data (Stats/Perf, community benchmark S2 rank, duration, progress curve) and user self-assessment, and movement-layer assertions are forbidden; specific prescriptions are reserved for the Run analysis pipeline, and the Intro gives only category-level "next steps"; user basic info is carried by a whitelisted JSON (`config/user-profile.json`). Data-boundary rationale: at Intro time there is no Raw Input/telemetry evidence yet, and lower-tier paths may only declare conclusions they actually support.
- **Third-party knowledge packs and knowledge base SDK** (2026-09-20): the Coach knowledge base supports third-party knowledge packs: whole-base replacement + profile switching; the official knowledge base is the default resident profile, whichever is activated is used, no layered merging, and broken packs fail closed back to the official profile. Knowledge pack content has two layers: data→phenomenon mapping (which metric patterns indicate which problems and how to train) and wiki-like knowledge (explanatory text). Prescription capability is open: third-party packs may use `scenario_prescription`, but may only reference reviewed scenarios in the official scenario registry and cannot create their own scenario profiles. v1 only supports local import (authors distribute zips/repos themselves); an online knowledge store is deferred (candidate Cloudflare static distribution plan, not finalized); the companion SDK (pack format spec + templates + validator) lives in the main repo at `sdk/knowledge-pack/`, aimed at third-party aim authors. Why: let community aim knowledge authors replace "what to teach, how to train" without shaking the deterministic foundation of measurement and diagnosis.
- **External telemetry channel and telemetry_multimodal tier written back to upstream docs** (2026-09-30, retroactive entry): external telemetry was established as the preferred source of target-side evidence — 2026-08-31 the import contract landed (cleaned rounds paired as ExternalTelemetryRun), 2026-09-01 the `telemetry_multimodal` tier entered the source gate (highest priority at the source gate: paired telemetry + Stats + Performance + canonical window, video and Raw Input not required), 2026-09-06 the capture tool was wired into the product (RPM target/camera + OS Raw Input three channels co-resident). The tier order is corrected to `telemetry_multimodal > multimodal > input_native > video_fallback`; target/crosshair-relative error preferably comes from the telemetry ground-truth projection, and MP4/CV preprocessing is demoted to a fallback and source of behavioral details. Basis: the fait accompli of the 09-06 capture wiring and real-machine end-to-end acceptance of two real runs (both analyzed at the telemetry_multimodal tier); this entry is the retroactive decision record writing this capability back into the PRD; import and data contract in `docs/EXTERNAL_TELEMETRY_IMPORT.md`. Why: target position (including spawn/trajectory/lifetime of unhit targets) is the foundational fact for fair metrics and target-side diagnosis; RPM is read-only, zero injection and zero writes, and the risk is acceptable at local single-user scale.
- **Local CV video analysis retired, tiers converged to two: telemetry/input-native** (2026-10-24, signed off by Diandian): the `multimodal` and `video_fallback` tiers are no longer produced; local CV visual preprocessing (video pan/tracking CV subprocess and generic static clicking visual fallback) and the manual `MP4 + Stats` upload fallback are retired together; the automatic degradation order converges to `telemetry_multimodal > input_native`, and when neither tier is available no analysis is created, with Coach explaining the missing sources and fix actions. The only remaining product role of MP4 is intuitive replay for humans and issue localization; it is no longer an input to any analysis path; the only permitted source of target-side numeric evidence is the paired external telemetry ground-truth projection. `multimodal` / `video_fallback` tier values in historical records remain readable permanently. Basis: target-side ground truth has been carried by telemetry projection since 2026-09-30, CV was only a fallback for runs without telemetry, and live video analysis was in fact already unusable; continuing to bundle CV only adds about 53MB to the installer and enlarges the maintenance surface. The pending item was signed off later the same day: runs where both telemetry and Raw Input are unavailable (including Stats-only / Stats+MP4) **get no outcome-only fallback tier; they are blocked directly by the source gate and no analysis is created**, with Coach explaining the missing sources and fix actions — when all evidence is broken, analysis has no value, and an empty completion record is no better than an honest block. Verified against the tier code: no stats-only analysis tier exists (video_fallback likewise requires a managed MP4), and pure Stats files imported before installation are in fact unanalyzable today; the stats-only path previously claimed in this document was docs running ahead of code, and this entry confirms them as display-only records.
- **Provider-first onboarding is a hard threshold** (2026-08-09): on first launch, first explain Coach's value, Provider costs and data boundaries; only after connecting a Provider does the user enter Coach-backed analysis. When the Provider is unavailable, capture can continue, but no Provider-less Analysis or report is generated; on later return visits, the connection is restored from the existing entry points
- **Pi catalog and local credentials** (2026-07-13): the pinned Pi built-in provider/model catalog is the product catalog; Aiming Cookie does not maintain an allow-list; custom OpenAI-compatible profiles are supported. As a local-first trade-off, the API key may be stored in plaintext locally in config/provider.json; a secure store is not a prerequisite Gate, but secrets must never enter AnalysisResult, Coach context/messages, ordinary logs, diagnostics or exports
- **Phased v1 → B → C**: v1 establishes a complete, open-source, free Coach loop; B deepens long-term profiles, training plans and the retest experience; C connects a verified peripheral catalog and transparent affiliate links while preserving trust boundaries
- **Launch aim-family scope and evidence boundaries**: v1 covers static/dynamic clicking, continuous tracking and target switching; Raw Input only establishes input kinematics facts, while target/crosshair/error conclusions must go through external telemetry ground-truth projection and a quality Gate (local visual preprocessing retired as of 2026-10-24). Movement aiming keeps only outcome-only when there is no player movement telemetry.
- **Evolve by dependency rather than cutting features**: keep the roadmap for full Coach, desktop hybrid, explicit export/import, long-term trends and the recommendation ecosystem; first validate the reliability of capture, specialized analyzers and the Coach loop, then expand operational capabilities
- **Unified design system before comprehensive beautification**: executable tokens are centralized in the frontend; pages must not each hardcode visual values. Existing design mockups and Stitch artifacts are kept as reference and do not compete with runtime code as the source of truth
- **The technical preview does not pose as the complete v1**: the controlled preview only validates the core flicking loop; the long-term complete product scope is unchanged, and the release date is determined by Roadmap Gates and real validation
- **Responsibility boundaries**: Domain Core stays deterministic; the Local Analysis Runtime owns jobs, files and local History; the Coach Agent Runtime owns the local long-term relationship, tool orchestration and interaction events; the user-selected Provider owns LLM inference; the online surface only covers Landing, release distribution and the identity-free peripheral catalog
- **A single open-source, free, account-free product**: there are no separate free/paid products, capability walls, registration, login or product authentication servers. First launch goes straight into Provider onboarding; whether or not the user buys peripherals does not affect any product capability
- **Coach and analysis**: in the target state, Coach can span sessions and need not be bound to a single analysis; analyses/performance profiles are context and medical records. The transitional implementation may hang off the analysis session, but the end state is not locked into "conversation subordinate to analysis"
- **Deleting an analysis does not erase Coach memory**: in-progress analyses cannot be deleted; deleting a terminal Analysis only cleans up that Analysis's own results and managed artifacts, and does not delete the KovaaK Run, Run-owned Raw/MP4, user source files or Coach history
- **The always-present Coach is the Agent operation layer**: when a provider is available, the agent can step in at any time and call stable application tools, reducing the user's burden of remembering multi-page flows; the in-project Pi source code is the Coach runtime baseline, which the project may modify directly with no commitment to follow upstream upgrades; existing working workspace, permission or sandbox capabilities are preferably kept and not rewritten without evidence
- **Persistent performance profile + context continuity**: supports the long-term Coach relationship experience; session continuity after the context window fills up is researched separately, and this item does not lock in an implementation
- **Automatic evidence-tier Coach analysis** (2026-08-10, supersedes the 2026-08-09 fixed multi-source decision): for a new Run, the server automatically selects the highest available path by `multimodal > input_native > video_fallback`; all three tiers must be layered by source and display limitations, and must not over-interpret a single source as a complete visual measurement.
- **Generalized scenario dispatch: any map goes through a family pipeline** (2026-08-15): remove the allow-list threshold of "only 4 exactly reviewed hashes can be fully analyzed, everything else is outcome-only". Any scenario enters the corresponding family analysis pipeline via multi-level recognition (exact-hash fast lane → `.sce` structure → challenge-shape candidate (challenge_shape) → name-keyword candidate → static clicking fallback marked with family unresolved); the recognition source (exact_reviewed / structure_verified / challenge_shape / name_heuristic / family_default) is displayed in layers with the result. Exact visual calibration remains the only license for visual conclusions within a family: names and statistical shapes are only candidates and do not constitute identity; without exact calibration, baseline kinematic analysis is used with limitations explicitly retained; only when there is truly no analyzable data (e.g. movement aiming without movement telemetry) does it stay outcome-only. When an analysis completes and the Provider is available, Coach automatically opens a discussion for that analysis once (once per Analysis; the user may ignore it).
- **The final judge of type knowledge is user + Coach** (2026-08-15): multi-factor classification stays flexible, with Coach judging by combining the map name, metric shape and conversation context; when Coach finds a type label suspicious (shape contradicts label, user correction, abbreviation ambiguity such as 1w4ts = one wall four targets small rather than switching), it confirms with the user once, and the confirmed result is written to persistent memory keyed by scenario hash via `scenario_memory.set` (`config/scenario-overrides.json`), valid permanently and placed high in the recognition chain (second only to exact reviewed recognition, overriding the `.sce`/shape/name layers). This layer only grants the user-confirmed family baseline and does not constitute scenario identity or a license for visual conclusions. When a user correction changes the type of a run, Coach proposes, and with consent re-analyzes that run with the correct type: the same Run may keep multiple analyses, and a done analysis only yields to the new one when the classification memory changes its family dispatch (when the family is confirmed unchanged or exact review takes priority, the old analysis is still reused, with no duplicate created).
- **Aim Lab included and positioned as the full-kinematics tier** (signed off 2026-10-12): multi-game changes from "long-term non-goal" to "Aim Lab included first", positioned as the **full-kinematics tier** — full ingestion of target trajectories + player camera (crosshair) trajectories + event stream, rather than outcome-only/visual degradation. Basis: the 2026-10-12 local reverse engineering (report `.zcode/aimlab-re-1012/aimlab-re-report-20261012.md`) confirmed that Aim Lab's per-run scores and complete kinematic timelines are all written to local read-only files (score SQLite `Klutch.bytes`; per-run `Replay/<playId>.avro` contains crosshair trajectory at ~60Hz, target pose time series and the full event stream; 9/9 files decoded byte-exactly and reconciled item by item against the DB). The ground-truth chain is **read-only file parsing**, depending on neither ReadProcessMemory nor unofficial cloud APIs — simpler than KovaaK's existing RPM line and free of version drift. The data contract follows the existing R08 trigger-based migration: a new contract version introduces source-agnostic `run_ref` + `source_kind` (old v2/KovaaK readers remain readable permanently); Aim Lab gets an independent source adapter (must not be stuffed into the KovaaK parser); the full Gate set for the new family is delivered with the integration. The trajectory layer is a volatile source (in-game LRU cleanup), while the score layer is retained long-term; the capture strategy and degradation observability are frozen with the implementation spec. Aim Lab integration does not block the v1 launch.
- **Raw Input canonical motion cap fixed at 1000 Hz** (2026-08-04): the mouse hardware polling rate is not changed; the native layer continues to receive Windows Raw Input, but motion deltas are aggregated per 1 ms before entering the canonical trace. Same-millisecond `dx/dy` are summed separately, and button edges are kept individually in order, so rate limiting loses neither per-millisecond net X/Y displacement nor click edges; sub-millisecond path shape is explicitly not a product analysis fact. The new semantics must be versioned, old traces remain read-only compatible, and mixing two sampling semantics within the same unversioned format is not allowed.
- **Unified main path for automatic capture** (2026-07-18, pause ruling 2026-07-19): the app does not depend on a real-time Challenge hook; instead, within the KovaaK process gate it uniformly captures Raw Input and, using hardware encoding, maintains a bounded replay buffer of only the most recent 300 seconds of the KovaaK window; after Stats / Performance arrive, it is cut after the fact into independent Runs by Challenge time window. v1 only generates permanent MP4s for normal/timescale-only Challenges with `Pause Count = 0`; paused runs with `Pause Count > 0` fail closed, their evidence can only be kept as partial/unavailable, and canonical Raw/Performance alignment cannot be claimed. Exceeding 300 seconds, long interruptions or incomplete source coverage are explicitly degraded. The minimum condition for Analysis is `Stats AND (MP4 OR (Raw + Performance))`; a single run is confirmed, with multiple runs one is chosen and the rest are kept pending analysis; manual `MP4 + Stats` is an independent fallback.
- **Run-owned evidence is managed manually by the user** (2026-07-17): automatic Raw and auto-cut MP4 are saved with the Run and are not deleted with the Analysis. Settings shows usage by category, and the user can separately remove large evidence; there is no silent automatic cleanup and no automatic deletion of the oldest Runs, nor cascading deletion of Run metadata, Analysis or user source files.
