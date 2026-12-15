# Aiming Cookie IA Redesign — Current IA Contract

> **Status: rewritten on 2026-07-10 according to the new `docs/PRD.md`.**
>
> This document supersedes the content in the 2026-07-06 version on "always land on History after login", "`/coach` is a standalone final page detached from analysis context", and treating session-bound chat as the end state. Product scope follows `docs/PRD.md`; the product boundaries of the persistent Coach follow `2026-07-10-persistent-coach-design.md`; technical migration must first complete the replacement implementation plan that follows the Pi adoption assessment.

## 1. Goals and Scope

This spec only freezes the current product IA: default landing, top-level navigation, the relationship between analysis and Coach, and page boundaries in the internal technical preview.

Not decided in this spec:

- Desktop shell, sidecar, IPC, installation and distribution;
- Specific interactions for login, OTP, passwords, subscriptions, and credits;
- Specific algorithms for Coach long-context summarization, window switching, and long-term profiles;
- The capability definition of tracking;
- Page visual mockups or a standalone design language (follow `docs/design-system.md` and `webapp/frontend/app/globals.css`).

## 2. Product IA Constraints

### 2.1 One product; the paywall is only a capability switch

Aiming Cookie has only one main path. Upload analysis, the deterministic Report, and History do not fork by plan; Coach, in-depth LLM explanations, and long-term plans can be unlocked by entitlement, but must not change the default landing for first-time or returning visits.

The internal technical preview is a flicking-only technical validation in a controlled environment, not public registration, payment, or a complete desktop product. It may only be deployed behind an access layer such as VPN, SSO, or a trusted proxy.

### 2.2 Default Routing

| Condition | Default landing | Notes |
|---|---|---|
| No analysis history | Upload | First use must establish an objective record first. Even with Coach entitlement, do not enter an empty Coach page. |
| Has analysis history | History | Returning visits first see existing records and the entry to the next analysis. |
| Actively entering Coach from Report | The current user's persistent Coach | Automatically attaches that completed analysis as an optional reference; does not make the analysis the parent of the conversation. |
| Entering Coach directly | The current user's persistent Coach | Can start a conversation without any analysis reference. |

"Has history" is determined by analysis records readable by the current owner; not by payment, login count, or whether old chat messages exist.

### 2.3 Analysis and Coach

Target relationship:

```text
User ⇄ Persistent Aiming Coach
       ├─ Can reference 0~N completed analyses
       ├─ Reads performance/trait profile
       └─ Maintains a continuous conversation across analyses
Analysis record ─→ deterministic metrics / diagnosis / artifacts
```

- Analysis is optional context for Coach, not the owner of the Coach conversation.
- The Report's "Deep dive with Coach" enters or creates the current user's main Coach thread and attaches that `done` analysis; entering again from the same report must not add a duplicate reference.
- Deleting a `done/failed` analysis deletes that record's inputs and artifacts, but must not delete Coach threads, messages, or long-term profiles. The UI should display the original reference as "Reference to deleted analysis".
- `queued/running` analyses cannot be deleted.
- The existing `/sessions/[id]/coach` is a transitional implementation and may only be kept compatible or redirected during migration; it must not continue to serve as the target interface for new features.

### 2.4 Top-level Navigation

```text
logo · Analyze · History · Coach · Settings/Subscription status
```

- **Analyze**: create a new analysis; points to Upload.
- **History**: analysis records, review, and entry to future trends; it is not a substitute chat log for Coach.
- **Coach**: persistent Coach entry; available with entitlement, shows capability boundaries without entitlement, but does not change the Upload/History default routing.
- **Settings/Subscription status**: future integration point for auth and billing; the internal preview does not pretend to be a completed public subscription experience.

In-progress analyses can still run in the background; navigation should not lock the user on the processing page. Completion notifications and task recovery are implemented by a separate plan.

## 3. Page and Migration Boundaries

| Page/Route | Current target | Migration rules |
|---|---|---|
| `/` | Startup branching: show Upload when there is no history; redirect to `/history` when there is history | Do not branch by plan. |
| `/history` | Local analysis records and review | Deletion follows the PRD's status and artifact semantics. |
| `/sessions/[id]/report` | Deterministic diagnosis report | The Coach CTA enters the persistent thread and attaches the current `done` analysis. |
| `/coach` | Persistent Coach entry | Analysis reference optional; final entry. |
| `/sessions/[id]/coach` | Old session-bound Coach entry | After migration, redirect/remain compatible to `/coach` and attach that session (only if done and the owner matches). |
| `/sessions/[id]` | Analysis processing/failed status | Remains the analysis task page; does not host Coach conversations. |

## 4. Current Implementation Order

1. First complete the Pi adoption assessment and an isolated Spike, pinning the source baseline, inclusion/modification boundaries, and runtime approach;
2. Sol writes the replacement Coach migration implementation plan based on the assessment/Spike evidence, approved by Diandian;
3. Following the approved plan, migrate Coach data ownership and establish an owner-safe thread/message/reference API along with old-route compatibility;
4. Then switch `/coach`, the Report CTA, and History deletion to persistent Coach semantics, verifying that deleting an analysis does not delete Coach;
5. Default routing is completed as a separate, small-scope frontend task, not mixed with the Coach schema work.

The old `docs/archive/retired/plans/2026-07-10-persistent-coach-migration.md` is retired. Any Coach schema, migration, or deletion strategy must wait until after the Pi adoption assessment and be executed by an explicit Task in the replacement implementation plan; Fast/executor must not derive it on its own from this spec.

## 5. Retired Content

The following old directions are no longer a basis for implementation:

- "Always go straight to History after login";
- "First-time paying users can go directly into an empty Coach";
- Designing `/coach` as a page disconnected from historical analyses yet lacking an independently persisted thread;
- Cascade-deleting chat when deleting a session;
- Using dashboard/trend cards or visual mockups as the basis for default routing decisions.
