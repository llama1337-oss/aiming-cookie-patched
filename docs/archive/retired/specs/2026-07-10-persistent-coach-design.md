# Persistent Coach — Product Migration Boundary

> **Status: product boundary is in effect; the original technical implementation details are frozen, pending a rewrite of the implementation plan after the Pi adoption assessment.**
>
> **Upstream**: `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/superpowers/specs/2026-07-11-pi-agent-coach-runtime-design.md`.
>
> This document no longer authorizes direct changes to the SQLite schema, Python `chat_with_coach`, the Coach API, or frontend pages. The Tasks in the old `docs/archive/retired/plans/2026-07-10-persistent-coach-migration.md` are no longer eligible for execution.

## 1. End-State Product Model

Coach is rebuilt from "a chat attached to a particular analysis session" into a continuous relationship owned by the user:

```text
user
  └─ primary Coach relationship
       ├─ conversation / recoverable interaction state
       └─ references: 0..N completed analyses
```

Must satisfy:

1. The user can ask Coach questions without any analysis reference;
2. The user can attach a completed analysis from the Report and dig deeper within the same long-term relationship;
3. Coach can reference 0~N completed analyses; an analysis is optional context and does not own the conversation;
4. Deleting a `done/failed` analysis deletes only the analysis, its inputs and artifacts; the Coach conversation/relationship is retained, and related references are shown as deleted or unavailable;
5. `queued/running` analyses cannot be deleted;
6. Coach, analysis references and any domain operations are all constrained by the same owner semantics;
7. `/coach` is the end-state entry point; `/sessions/{id}/coach` and `/sessions/{id}/chat` may only serve as a migration compatibility layer.

## 2. Frozen Migration Invariants

- Each user has one primary Coach relationship as the minimal product mental model; this phase provides no multi-thread, folder, archive or thread-deletion UI;
- New capabilities must no longer depend on `chat_messages.session_id` or treat a session as the parent of messages;
- When entering Coach from the Report, the completed analysis is idempotently attached to the same primary relationship, rather than creating a per-session chat;
- Deleted analyses must never enter subsequent Agent context again, nor may reference snapshots retain the original video, CSV, full deterministic result or internal paths;
- The deterministic diagnosis remains the source of truth; when no analysis is available, Coach must acknowledge that it has no current metrics context;
- Whether old chat data is migrated, how it is ordered, whether the Pi session is saved, and when the old routes are removed must all be specified in the replacement plan after the Pi path is chosen, and must never be guessed ad hoc.

## 3. Interaction Boundaries

- `/coach` presents the continuous Coach relationship, currently available/deleted analysis references, and user-understandable interactions produced by the Agent; it should not replicate the old fixed two-column "video + timeline + chat" layout;
- The Report's "Deep dive with Coach" goes to `/coach?analysis=<id>` or an equivalent product-level attach behavior;
- report, video and timeline remain independent capabilities; Coach guides the user to view them via tool results or product intents;
- All state-changing product actions (e.g. deletion, payment, sensitive preferences) must have explicit user confirmation; the specific event protocol is governed by the replacement plan for the chosen Pi path.

## 4. Explicitly Revoked Old Implementation Assumptions

The following appeared in the old design/plan, but none of them are facts until the maximum Pi reuse path is determined:

- SQLite `PRAGMA user_version` necessarily goes from 1 to 2, along with three fixed Coach tables;
- All old `chat_messages` are necessarily migrated, or stored via some `legacy_session_id` field;
- Python `chat_with_coach` is necessarily the new Coach runtime entry point;
- Fixed REST endpoints, a fixed message response shape, and a fixed "most recent 3 refs" context rule;
- Fixed Agent event tables, run/tool-invocation tables, or UI event wire format.

These are not deleted product requirements, but implementation approaches that must be re-chosen by the Pi adoption assessment and a minimal Spike using real reuse evidence.

## 5. Next Steps

First complete the assessment and Spike in `2026-07-11-pi-agent-coach-runtime-design.md`. Once they pass, the new implementation plan must cover:

1. The chosen Pi reuse level and version;
2. The persistence approach for the Coach relationship, history compatibility and analysis deletion;
3. Adapters between Aiming Cookie domain tools and the Python analysis runtime;
4. Cloud LLM proxy, event bridge and the `/coach` UI;
5. Reversible migration/removal steps and tests for the old session-bound chat.
