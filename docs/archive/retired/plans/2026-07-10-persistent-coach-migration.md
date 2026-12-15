# Persistent Coach Migration — Frozen Legacy Work Plan

> **Status: must not be executed. The persistent Coach migration goal was promoted to internal preview P0 on 2026-07-11, but this file must be replaced by a new implementation plan produced after the Pi assessment/Spike.**
>
> After 2026-07-11, Coach was confirmed to adopt full Pi source takeover and productization as the default runtime approach. The original plan, without verifying the Pi source code, prematurely froze SQLite v2, a Python `chat_with_coach` adapter, a fixed REST API and a fixed frontend chat implementation, and is therefore no longer a valid implementation plan.
>
> **Valid upstream**: `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/superpowers/specs/2026-07-10-persistent-coach-design.md`, `docs/superpowers/specs/2026-07-11-pi-agent-coach-runtime-design.md`.

## 1. Goals That Remain Valid

- Coach is carried by a user-owned primary relationship, not by an analysis session;
- Coach can reference 0~N completed analyses and also supports conversations without any analysis;
- `/coach` is the final entry point; the old session Coach/chat exists only for compatibility migration;
- Deleting done/failed analyses does not delete Coach conversations/relationships; queued/running analyses cannot be deleted;
- Domain semantics such as deterministic diagnosis, owner/state/delete/billing must not be handed to the LLM or replaced by Pi's generic runtime.

## 2. Invalidated Assumptions That Must Not Be Executed

The following assumptions from the original Tasks 1–6 of this file are all invalidated:

1. Fixed upgrade of SQLite `user_version` 1 → 2;
2. Fixed `coach_threads` / `coach_messages` / `coach_thread_analysis_refs` table schemas;
3. Fixed algorithm for migrating the old `chat_messages` into the new tables;
4. Fixed conversion of Python `chat_with_coach` into the long-term Coach runtime;
5. Fixed `/api/coach/primary...` REST responses and a static frontend chat page;
6. Fixed self-designed run, tool event, context window and session persistence before Pi was verified.

They may be re-adopted later, but must be proven by source assessment and Spike, not copied from this file.

## 3. Prerequisite Sequence for the Replacement Plan (Not Execution Tasks)

1. **Pi source takeover assessment (read-only)**: pin the baseline version/package to be incorporated, verify licenses and third-party dependencies, and mark modules to keep, modify or delete;
2. **Minimal Spike (isolated)**: use the real taken-over Pi source, one read-only analysis tool and the Aiming Cookie LLM proxy to validate streaming, tool progress, recovery and the Python adapter boundary;
3. **Architecture ruling**: fix the source directory/process boundaries, the coding-agent capability removal/modification list and the product data division of responsibilities; following Pi upstream upgrades is no longer a constraint;
4. **Replacement implementation plan**: then break down single-Task work contracts for persistent Coach, tools, event bridge, compatibility migration and the `/coach` UI;
5. **Implementation**: begins only after Diandian explicitly designates a single Task from the replacement plan.

## 4. Reason for Retention

This file is kept in the repository as a traceable record of "which technical decisions were frozen prematurely," to prevent it from later being mistaken for implementation facts of the new PRD. It must not be referenced as an executable plan by Fast/executor, automation or subsequent documents.
