# Pi Agent Coach Runtime Assessment + Isolated Spike — Fast Executable Work Drawing

> **Status: awaiting Diandian's Task-by-Task approval. This document is an assessment/Spike implementation contract, not a formal Coach migration plan.**
>
> **Upstream sources of truth**: `docs/PRD.md`, `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/superpowers/specs/2026-07-11-pi-agent-coach-runtime-design.md`, the current code, and the Pi source code proposed for assessment.
>
> **Supersession**: This document neither unfreezes nor replaces `docs/archive/retired/plans/2026-07-10-persistent-coach-migration.md`. The old plan remains forbidden from execution. Only after the Task 6 assessment is approved by Diandian and the architecture owner may a separate formal migration replacement plan be written.

## 0. Executor start command

The Fast model must not start until it has received **one Task number** explicitly given by Diandian. After receiving it, it must first echo back verbatim:

```text
Task: <number + title>
Depends on: <completed Tasks>
Allowed files: <list each one; never write vague scopes such as "related files">
Tests first: <the exact checks to write/run first for this Task>
Frozen decisions: the sources, protocols, errors, retry, persistence and security boundaries already frozen for this Task; must not be re-chosen independently
Stop rule: if any source-code fact does not match, tests cannot run, the file scope needs to expand, or a new architecture/product/schema/migration/default decision arises, stop immediately and report
```

Execute only one Task at a time. After a Task passes, you must stop; never automatically continue to the next Task, and never commit or push.

---

## 1. Goal

Without modifying the formal schema, database, Coach API, frontend routes or business code, use the real Pi source code proposed for adoption to complete an isolated, deletable Spike that verifies and leaves reviewable evidence for:

```text
Coach fixture user message
→ Spike-only fake Aiming Cookie LLM proxy wire
→ Pi Agent loop
→ read-only analysis summary tool
→ Node → Python stdio JSONL fixture adapter
→ assistant token + tool start/progress/end + stable error event
→ JSONL runtime session persisted to disk
→ after process restart, restore completed transcript and identify unfinished run
```

The final deliverable is not a product feature but a source-code assessment capable of supporting an architecture ruling. Fast is not responsible for approving the adoption source, nor for designing the formal Coach data model.

## 2. Success criteria

After all six Tasks are complete, all of the following must hold simultaneously:

1. The candidate upstream URL, commit, package version, license and package list all have command evidence;
2. The Spike depends only on the candidate source checkout; it does not copy Pi source code and does not vendor `node_modules`;
3. The fake stream drives the real `Agent` from `@earendil-works/pi-agent-core`, not a self-written agent loop;
4. A read-only tool can produce real Pi `tool_execution_start/update/end` events, mapped to stable Spike events;
5. The fake proxy adapter covers text streaming, usage, cancellation and stable errors, and asserts at most one network call per request;
6. Node/Python consistently use stdio JSONL to complete fixture summary, progress, error and cancellation verification;
7. The Pi JSONL session can restore completed messages after re-instantiation; a leftover `running` marker may only be identified as interrupted and must never automatically replay tools;
8. The assessment fills in the module disposition table, process boundaries, state ownership, event mapping, deletion/modification surface, sandbox evidence, license/dependency obligations and the candidate list of files for formal adoption;
9. Zero changes to the formal `webapp/backend`, `webapp/frontend`, and existing schema/API/UI/routes;
10. No real API key used, no paid model called, no real user data accessed.

## 3. Verified current state (2026-07-11)

The following facts were verified when this plan was written. Fast must re-verify them in Task 1 and must not merely copy the conclusions:

### 3.1 Aiming Cookie

- The repository currently has no existing directory convention for `spikes/` or `docs/superpowers/assessments/`; this document explicitly creates them, and Fast is forbidden from choosing other directories.
- The formal Python contracts live in `webapp/backend/contracts.py`, which already has `analysis_result.v1`, `artifact_manifest.v1`, `error.v1`.
- The current Coach still has a session-bound implementation; it must not be modified during the Spike phase.
- Formal Node/TS product dependencies currently exist only in `webapp/frontend`; the Spike must not install Pi dependencies into the frontend.

### 3.2 Candidate Pi source baseline

The **assessment/Spike candidate baseline** frozen by this plan is:

| Field | Frozen value |
|---|---|
| Local checkout | `/tmp/aiming-cookie-pi-assessment` |
| upstream candidate | `https://github.com/earendil-works/pi.git` |
| commit | `3ea064ea2a0f01965923ce32e1bd17466c502b23` |
| branch snapshot | `main`, shallow checkout |
| commit subject | `fix: support Bedrock API key login` |
| package version | `0.80.6` |
| Node engine | `>=22.19.0` |
| license | MIT; Copyright (c) 2025 Mario Zechner |

This is only the proposed assessment baseline; it does not mean the formal vendor source has been approved. If Diandian or the architecture owner requests evaluation of a different upstream, Fast must stop and must not clone, switch to, or "pick a more official" repository on its own.

### 3.3 Verified Pi capabilities

- `packages/agent/src/agent.ts`: `Agent`, subscriptions, cancellation, custom `streamFn`;
- `packages/agent/src/agent-loop.ts`: real agent/tool loop;
- `packages/agent/src/types.ts`: `AgentEvent`, `AgentTool.execute`, `AbortSignal`, `onUpdate`;
- `packages/agent/src/harness/session/jsonl-storage.ts`: JSONL session create/open;
- `packages/agent/src/harness/session/session.ts`: messages and custom entries;
- `packages/agent/src/harness/env/nodejs.ts`: Node filesystem/shell execution environment;
- `packages/agent/src/proxy.ts`: evidence of Pi's built-in proxy utility;
- `packages/coding-agent`: CLI/TUI, project trust, extensions, RPC, coding prompt, and coding tools such as read/bash/edit/write/find/grep/ls;
- `packages/tui`, `packages/orchestrator`: not part of this Spike runtime.

Current judgment: the Spike starts from `packages/ai + packages/agent`; `coding-agent` serves only as evidence for source coupling and deletion/modification assessment, not as Spike runtime.

### 3.4 Upstream baseline checks already run

In the candidate checkout:

```bash
npm run test --workspace @earendil-works/pi-agent-core -- --reporter=dot
```

Result: 16 test files and 180 tests all passed. This result serves only as evidence at the time of plan writing; Task 1 must re-run it.

## 4. Global frozen decisions

The following decisions apply to all of Tasks 1–6, and Fast must not change them:

1. **The isolation directory is fixed as** `spikes/pi-coach-runtime/`; the final assessment is fixed as `docs/superpowers/assessments/2026-07-11-pi-agent-coach-runtime-assessment.md`.
2. The Spike runtime uses only `packages/ai` and `packages/agent` from the candidate checkout; `coding-agent`, `tui`, `orchestrator` must not be wired into the runtime chain.
3. Do not copy `/tmp` source into the repository, do not create symlinks, do not commit `node_modules`, and do not install dependencies in the formal frontend/backend.
4. Spike tests explicitly locate the source via `PI_SOURCE_DIR=/tmp/aiming-cookie-pi-assessment`; if the source path is missing or the identity does not match, stop.
5. TypeScript tests use the `tsx` loader already installed in the candidate checkout; never switch to Jest/Vitest for convenience, and never add a test runner to the formal project.
6. The Spike event version is fixed as `coach_runtime_event.v0`, for verification only; it is not a formal product contract and must not be written into `webapp/*`.
7. The Node/Python Spike boundary is fixed as **one subprocess per request + stdin/stdout JSONL**; never switch to HTTP, socket, gRPC, queues or a long-lived daemon.
8. The Python adapter reads only in-repo fixtures; it must not import `webapp.backend.db`, access SQLite, or read real analysis files.
9. The fake LLM proxy wire is fixed as NDJSON from a local test server; it is not the formal cloud API. Never use a real key, real endpoint or paid model.
10. Spike retry is fixed at **0**: the proxy adapter allows only one `fetch` per call, with no backoff; formal retry ownership is left to a later architecture plan.
11. The Spike does not implement a formal timeout default. The caller only passes an `AbortSignal`; tests cancel actively. The formal timeout value is left for a later ruling.
12. Stable errors reuse the field shape and existing category set of `error.v1`, but are declared independently within the Spike; do not import or modify the formal Python contract.
13. The tool is fixed as read-only `get_analysis_summary`; never add write/delete/retry/billing/confirmation side effects.
14. Pi JSONL stores only the runtime transcript and Spike run markers; it is not a persistent Coach store, and no Coach table is designed.
15. The recovery guarantee covers only: restoring completed messages and identifying unfinished runs. **No promise of mid-token or mid-tool continuation**, and tools are never automatically replayed.
16. Task 6 may only provide an evidence-backed recommendation and blockers; the final go/no-go is approved by Diandian and the architecture owner.

## 5. Shared Spike contracts (fields must not be changed by Fast)

### 5.1 `error.v1`-shaped Spike error

```ts
type SpikeErrorV1 = {
  schema_version: "error.v1";
  category:
    | "input_validation"
    | "local_cv_runtime"
    | "llm_provider"
    | "network_cloud"
    | "storage_disk"
    | "internal_unknown";
  code: string;
  message: string;
  retryable: boolean;
  trace_id: string | null;
  details: unknown | null;
};
```

Fixed error mapping:

| Scenario | category | code | retryable |
|---|---|---|---|
| fake proxy HTTP non-2xx | `llm_provider` | `proxy_http_error` | `false` |
| fake proxy NDJSON invalid | `llm_provider` | `proxy_protocol_error` | `false` |
| proxy fetch network failure | `network_cloud` | `proxy_network_error` | `true` |
| AbortSignal cancellation | `network_cloud` | `proxy_aborted` | `true` |
| Python invalid request | `input_validation` | `analysis_request_invalid` | `false` |
| fixture analysis does not exist | `local_cv_runtime` | `analysis_not_found` | `false` |
| Python output/exit abnormal | `local_cv_runtime` | `analysis_adapter_failed` | `false` |
| runtime JSONL cannot be read/written | `storage_disk` | `runtime_session_storage_failed` | `false` |
| unclassified Spike exception | `internal_unknown` | `spike_internal_error` | `false` |

Never put stack traces, API keys, or absolute user data paths into `message` or `details`.

### 5.2 Spike UI/runtime event envelope

Every event must have:

```ts
type SpikeRuntimeEvent = {
  schema_version: "coach_runtime_event.v0";
  run_id: string;
  sequence: number;       // starts at 1 for each run, strictly increasing
  emitted_at: string;     // injected clock; tests use a fixed ISO string
  type: string;
  payload: Record<string, unknown>;
};
```

This Spike allows only the following `type` values:

| type | payload |
|---|---|
| `run.started` | `{}` |
| `assistant.delta` | `{ text: string }`, only from Pi `message_update.assistantMessageEvent.type === "text_delta"` |
| `assistant.completed` | `{ stop_reason: string, usage: object | null }` |
| `tool.started` | `{ tool_call_id: string, tool_name: string, input: unknown }` |
| `tool.progress` | `{ tool_call_id: string, tool_name: string, details: unknown }` |
| `tool.completed` | `{ tool_call_id: string, tool_name: string, ok: boolean, details: unknown }` |
| `run.error` | `{ error: SpikeErrorV1 }` |
| `run.completed` | `{}` |
| `run.interrupted` | `{ previous_run_id: string }` |

Pi's `agent_start/end` and message/tool events may be used by the mapper; never pass through the entire raw event, thinking content, provider payload or secret headers.

### 5.3 Fake proxy wire `fake_llm_proxy.v0`

Request:

```json
{
  "schema_version": "fake_llm_proxy.v0",
  "run_id": "run-1",
  "model": "fixture-model",
  "messages": [],
  "tools": []
}
```

The Response is NDJSON, one of the following per line:

```json
{"type":"start"}
{"type":"text_delta","delta":"text"}
{"type":"tool_call","id":"tool-1","name":"get_analysis_summary","arguments":{"analysis_id":"analysis-fixture-1"}}
{"type":"done","stop_reason":"stop","usage":{"input":10,"output":4,"total_tokens":14}}
{"type":"error","code":"fixture_provider_error","message":"fixture provider failed"}
```

Rules:

- Each response must end with `done` or `error`;
- For a tool-call turn, `done.stop_reason` must be `toolUse`; for the final text turn it is `stop`;
- The adapter converts the wire into a Pi `AssistantMessageEventStream` and must not bypass the Pi loop;
- usage records only fixture values; it does not compute prices or write billing.

### 5.4 Python stdio wire `analysis_tool_stdio.v0`

stdin is exactly one line:

```json
{"protocol":"analysis_tool_stdio.v0","request_id":"req-1","operation":"get_analysis_summary","analysis_id":"analysis-fixture-1"}
```

stdout may have multiple lines, in order:

```json
{"protocol":"analysis_tool_stdio.v0","request_id":"req-1","type":"progress","stage":"loading_fixture","message":"Loading analysis fixture"}
{"protocol":"analysis_tool_stdio.v0","request_id":"req-1","type":"result","summary":{"analysis_id":"analysis-fixture-1","schema_version":"analysis_result.v1","summary_type":"flicking","diagnosis":{},"notes":[]}}
```

Failure terminal line:

```json
{"protocol":"analysis_tool_stdio.v0","request_id":"req-1","type":"error","error":{"schema_version":"error.v1","category":"local_cv_runtime","code":"analysis_not_found","message":"Analysis fixture not found","retryable":false,"trace_id":null,"details":null}}
```

Python process logs may only be written to stderr; stdout must never output non-JSON. Node finishes upon receiving one terminal `result/error`; multiple terminal events, protocol mismatch, non-JSON, or non-zero exit are all `analysis_adapter_failed`.

### 5.5 Runtime marker

Written to Pi `Session.appendCustomEntry("aiming_cookie_run.v0", data)`:

```ts
type RunMarker = {
  run_id: string;
  status: "running" | "completed" | "interrupted";
};
```

Before starting a new run, if the last marker of this type is `running`, only append the corresponding `interrupted` marker and emit `run.interrupted`; never call `Agent.continue()`, and never re-execute any tool.

## 6. Shared test command

Tasks 2–5 all run from the repository root:

```bash
PI_SOURCE_DIR=/tmp/aiming-cookie-pi-assessment \
TSX_TSCONFIG_PATH=/tmp/aiming-cookie-pi-assessment/tsconfig.json \
node --import /tmp/aiming-cookie-pi-assessment/node_modules/tsx/dist/loader.mjs \
  --test spikes/pi-coach-runtime/test/*.test.ts
```

If shell expansion order prevents running a single file only, replace the last path with the exact test file. Never silently switch to another runner.

---

# Task 1 — Freeze candidate source provenance and module inventory

## Goal

Re-verify the candidate source identity, buildable/testable state, license and package boundaries, producing evidence that later Tasks can reference. This Task writes no Spike code.

## Depends on

None.

## Allowed files

Only the following may be created:

- `spikes/pi-coach-runtime/UPSTREAM.md`
- `spikes/pi-coach-runtime/assessment/source-inventory.md`
- `spikes/pi-coach-runtime/assessment/license-notes.md`

Do not modify this work drawing.

## Tests first / evidence first

Before writing any file, run the following in order and keep a summary of the output:

```bash
test -d /tmp/aiming-cookie-pi-assessment/.git
git -C /tmp/aiming-cookie-pi-assessment remote get-url origin
git -C /tmp/aiming-cookie-pi-assessment rev-parse HEAD
git -C /tmp/aiming-cookie-pi-assessment status --short --branch
node -e 'const p=require("/tmp/aiming-cookie-pi-assessment/package.json"); console.log(p.engines?.node, p.workspaces)'
node -e 'for (const n of ["ai","agent","coding-agent","tui","orchestrator"]) { const p=require(`/tmp/aiming-cookie-pi-assessment/packages/${n}/package.json`); console.log(p.name,p.version) }'
sed -n '1,40p' /tmp/aiming-cookie-pi-assessment/LICENSE
npm run test --workspace @earendil-works/pi-agent-core -- --reporter=dot
```

The working directory of the last command must be `/tmp/aiming-cookie-pi-assessment`.

## Frozen decisions

- Identity must match §3.2 exactly; a `.git` suffix difference in the remote is not considered a difference; any other difference means stop;
- If the checkout has tracked source changes, stop immediately; ignored/untracked `dist` generated by builds is not written into the evidence baseline;
- `ai + agent` are the Spike runtime candidates; `coding-agent` is assessment only; `tui + orchestrator` are excluded;
- Do not run `git pull/fetch/checkout/reset/clean`, and do not install or upgrade dependencies;
- license-notes records only verbatim facts and items pending legal review; it gives no legal conclusions.

## Implementation steps

1. `UPSTREAM.md` records: URL, commit, commit subject, package version, Node engine, checkout path, verification commands, verification date; prominently state "candidate for assessment/Spike, not approved production vendor baseline".
2. `source-inventory.md` builds a table with the following columns and fills in real source paths row by row:
   - `Capability`
   - `Entry/API`
   - `Package`
   - `Spike disposition` (runtime / evidence-only / excluded)
   - `Evidence`
3. The inventory must cover at least: Agent loop, streamFn, AgentEvent, tool registry/execute/update, abort, JSONL storage, Session, harness, proxy utility, coding tools, RPC, project trust, extension loader, TUI, orchestrator, workspace/sandbox/container evidence.
4. The workspace/sandbox rows must distinguish: facts built into core, coding-agent/extension/container examples, and items not yet proven; never write "Pi natively provides a Coach sandbox".
5. `license-notes.md` records the root LICENSE, copyright, whether a NOTICE was found, a summary of the direct dependencies of the five packages, and the to-do of generating a third-party inventory before formal vendoring.
6. Every judgment in the documents must carry a real file path; content sourced only from a README must be marked `README-only`.

## Verification

Repeat the Tests first commands, and run:

```bash
rg -n "candidate|3ea064ea2a0f01965923ce32e1bd17466c502b23|0.80.6|MIT|packages/agent|packages/coding-agent|sandbox" \
  spikes/pi-coach-runtime/UPSTREAM.md \
  spikes/pi-coach-runtime/assessment/source-inventory.md \
  spikes/pi-coach-runtime/assessment/license-notes.md
```

## Acceptance checklist

- [ ] identity matches the frozen values, and the agent upstream tests pass;
- [ ] every key capability has a real source entry point;
- [ ] the runtime/evidence-only/excluded boundaries are explicit;
- [ ] no sandbox inference has been written up as a verified fact;
- [ ] no source code copied, no dependencies installed, only Allowed files changed;
- [ ] `git status --short` has been reported, then stop.

## Stop conditions

- any of remote, commit, version or license does not match;
- the checkout has tracked source modifications;
- Node does not satisfy `>=22.19.0`;
- the agent baseline tests fail;
- continuing would require network access, switching upstream, or modifying the candidate source code.

---

# Task 2 — Real Pi Agent loop + read-only fixture tool + event mapper

## Goal

Use a fake in-memory `streamFn` to drive the real Pi `Agent`, execute one read-only fixture tool, and map token and tool lifecycle into §5.2 events.

## Depends on

Task 1 is complete and approved.

## Allowed files

Only the following may be newly created:

- `spikes/pi-coach-runtime/package.json`
- `spikes/pi-coach-runtime/tsconfig.json`
- `spikes/pi-coach-runtime/src/contracts.ts`
- `spikes/pi-coach-runtime/src/pi-source.ts`
- `spikes/pi-coach-runtime/src/fake-stream.ts`
- `spikes/pi-coach-runtime/src/analysis-summary-tool.ts`
- `spikes/pi-coach-runtime/src/event-mapper.ts`
- `spikes/pi-coach-runtime/test/agent-loop.test.ts`
- `spikes/pi-coach-runtime/test/event-mapper.test.ts`

Never generate `package-lock.json`, because this directory has no independent dependency installation.

## Tests first

First create the two test files; test names must be exactly:

`test/agent-loop.test.ts`

- `real Pi Agent emits token and tool lifecycle for the read-only fixture tool`
- `read-only fixture tool forwards progress and returns deterministic summary`
- `tool failure maps to one stable run.error without leaking stack`

`test/event-mapper.test.ts`

- `mapper emits coach_runtime_event.v0 with monotonic sequence`
- `mapper only exposes approved event types and payload fields`
- `mapper ignores thinking and raw provider payloads`

First run both tests and record that they fail due to missing implementation; if the failure is caused by the loader/source identity rather than missing implementation, stop immediately.

## Frozen decisions

- `pi-source.ts` may only dynamically import `packages/ai/src/index.ts` and `packages/agent/src/index.ts` under `process.env.PI_SOURCE_DIR`; it must never fall back to the npm registry;
- when `PI_SOURCE_DIR` is missing, throw an explicit error; never scan home/tmp by default;
- the fake stream is fixed at two turns: the first turn produces a `get_analysis_summary` tool call, the second turn produces the text `fixture coach answer`;
- the tool's only parameter is `{ analysis_id: string }`, and it only accepts `analysis-fixture-1`;
- the Task 2 tool reads the in-module constant fixture directly, does not read files and does not spawn Python; the execution boundary is only replaced in Task 4;
- the tool's `onUpdate` is called exactly once, with details `{ stage: "loading_fixture" }`;
- the event mapper uses an injected clock, fixed to `2026-07-11T00:00:00.000Z` in tests;
- do not map thinking, do not implement confirmation, do not add new event types.

## Exact implementation

1. `package.json` contains only:

```json
{
  "name": "aiming-cookie-pi-coach-runtime-spike",
  "private": true,
  "type": "module"
}
```

2. `tsconfig.json` uses `target: ES2022`, `module/moduleResolution: NodeNext`, `strict: true`, `noEmit: true`, and only includes `src/**/*.ts` and `test/**/*.ts`; it does not extend the frontend config.
3. `contracts.ts` only declares the §5.1/§5.2 Spike types, `makeSpikeError`, and minimal runtime field checks; introducing a formal schema library is forbidden.
4. `pi-source.ts`:
   - validate env;
   - dynamically import using `pathToFileURL(join(root, ...)).href`;
   - export `loadPiAi()` and `loadPiAgent()`;
   - do not cache mutable state across tests.
5. `fake-stream.ts`: use Pi AI's `AssistantMessageEventStream` or `createAssistantMessageEventStream`, and emit `start/text_delta/toolcall_*/done` following the real protocol in the Pi source; never return a custom simplified Promise.
6. `analysis-summary-tool.ts`: use the Pi `AgentTool` shape and a TypeBox schema; the result content is short model-readable JSON, details is the structured summary; throw indicates failure.
7. `event-mapper.ts`:
   - `createEventMapper({ runId, clock, emit })` holds the sequence internally;
   - input is the real `AgentEvent`;
   - map strictly according to §5.2;
   - an assistant error produces only one `run.error`;
   - create new objects before output; never attach original Pi message/event objects to the payload.
8. The agent-loop test must instantiate a real `new Agent({ streamFn, initialState: { tools: [...] } })`, subscribe the mapper, and call `prompt(...)`; never call the tool directly to fake a passing integration.
9. A separate tool unit test may call `execute` directly to verify the single progress.

## Verification

```bash
PI_SOURCE_DIR=/tmp/aiming-cookie-pi-assessment \
TSX_TSCONFIG_PATH=/tmp/aiming-cookie-pi-assessment/tsconfig.json \
node --import /tmp/aiming-cookie-pi-assessment/node_modules/tsx/dist/loader.mjs \
  --test \
  spikes/pi-coach-runtime/test/agent-loop.test.ts \
  spikes/pi-coach-runtime/test/event-mapper.test.ts
```

Then run the Task 1 upstream agent baseline test to confirm the candidate source code has not been polluted.

## Acceptance checklist

- [ ] tests go red first, then green;
- [ ] the real Pi Agent completes the two tool-use turns;
- [ ] token/tool start/progress/end all come from real Pi events;
- [ ] sequence is strictly increasing, and the payload has no thinking/provider/raw event;
- [ ] the stable error contains no stack/absolute paths;
- [ ] no `node_modules`, lockfile, or copied source code;
- [ ] only Allowed files changed; report status, then stop.

## Stop conditions

- the Pi event/type API does not match this document;
- completion requires modifying the candidate Pi source code;
- coding-agent or a new npm dependency must be introduced;
- the TypeBox import cannot be resolved from the candidate checkout;
- a new event/error/default decision is needed.

---

# Task 3 — Fake LLM cloud proxy adapter contract

## Goal

Use a local fake HTTP server to verify that the §5.3 NDJSON wire can be converted into a Pi stream, covering text, tool call, usage, cancellation, protocol errors, and zero retries.

## Depends on

Task 2 is complete and approved.

## Allowed files

Only the following may be newly created:

- `spikes/pi-coach-runtime/src/proxy-stream.ts`
- `spikes/pi-coach-runtime/test/proxy-stream.test.ts`
- `spikes/pi-coach-runtime/test/proxy-agent-integration.test.ts`

Task 2 files must not be refactored in passing; if the real integration requires modifications, stop and request an expanded scope.

## Tests first

Test names must be exactly:

`test/proxy-stream.test.ts`

- `proxy adapter maps NDJSON text and usage into a Pi assistant stream`
- `proxy adapter maps one tool call into Pi toolUse without argument loss`
- `proxy adapter aborts the single fetch and emits proxy_aborted`
- `proxy adapter performs zero retries after HTTP failure`
- `proxy adapter rejects malformed or unterminated NDJSON with proxy_protocol_error`

`test/proxy-agent-integration.test.ts`

- `real Pi Agent completes proxy tool turn and final text turn`

Write tests first, using Node's built-in `http.createServer()` listening on a random port on `127.0.0.1`; never listen on a public address. Run first and record the missing-implementation failures.

## Frozen decisions

- the adapter public API is fixed as:

```ts
createProxyStreamFn(options: {
  endpoint: string;
  runId: string;
  fetchImpl?: typeof fetch;
}): StreamFn
```

- use Node's built-in `fetch`; do not add an HTTP client dependency;
- `Authorization`, API keys, and billing/user identity are not part of this Spike's request;
- each Pi provider call corresponds to one POST; no retry on failure;
- cancellation is driven only by the `options.signal` passed in by Pi;
- the adapter must follow the Pi `StreamFn` contract: ordinary provider/runtime failures are encoded as a terminal `error` event and an error AssistantMessage, never ending with a rejected promise;
- the fake server counts requests; the HTTP failure test must assert it is 1;
- do not write timeout values, do not implement backoff, do not read environment secrets.

## Exact implementation

1. Convert the Pi context into a §5.3 request, sending only model id, messages, and tools; tests assert there is no secret/header dump.
2. POST headers may only be `content-type: application/json` and `accept: application/x-ndjson`.
3. Split lines incrementally per chunk, allowing the last line with or without a trailing newline; ignore empty lines.
4. Map wire events into Pi `AssistantMessageEvent`:
   - `start` → `start`;
   - `text_delta` → the necessary `text_start/text_delta/text_end` lifecycle;
   - `tool_call` → the necessary `toolcall_start/toolcall_delta/toolcall_end`;
   - `done` → final AssistantMessage, preserving fixture usage;
   - `error`/HTTP/parse/abort → final error AssistantMessage.
5. When generating the AssistantMessage, provider is fixed to `aiming-cookie-proxy-fixture`, model is taken from the request model, and cost is all 0; never estimate prices.
6. `proxy-agent-integration` must reuse the Task 2 tool and mapper, with a real `Agent.prompt()` completing two proxy requests.

## Verification

Run `proxy-stream.test.ts` and `proxy-agent-integration.test.ts`, then run the full §6 command.

## Acceptance checklist

- [ ] text/tool/usage wire all enter the real Pi stream;
- [ ] abort terminates fetch;
- [ ] HTTP failure request count is exactly 1;
- [ ] malformed/unterminated streams fail stably;
- [ ] no real endpoint/key/token consumption;
- [ ] only Allowed files changed; report status, then stop.

## Stop conditions

- the Pi `StreamFn` contract does not match the plan;
- formal cloud proxy auth, billing, retry, or timeout must be defined;
- tests require network access or a real model;
- Task 2/formal product files must be modified.

---

# Task 4 — Node → Python read-only analysis adapter boundary

## Goal

Change Task 2's in-module fixture tool to call a fixed stdio JSONL Python adapter, verifying progress/result/error/cancel; still no access to the formal DB/API.

## Depends on

Task 3 is complete and approved.

## Allowed files

Allowed to create:

- `spikes/pi-coach-runtime/fixtures/analysis-result.v1.json`
- `spikes/pi-coach-runtime/python/analysis_adapter.py`
- `spikes/pi-coach-runtime/src/python-analysis-client.ts`
- `spikes/pi-coach-runtime/test/python-analysis-client.test.ts`

Allowed to modify:

- `spikes/pi-coach-runtime/src/analysis-summary-tool.ts`
- `spikes/pi-coach-runtime/test/agent-loop.test.ts`
- `spikes/pi-coach-runtime/test/proxy-agent-integration.test.ts`

No other files may be modified.

## Tests first

First add the test names:

- `Python adapter returns one progress event and deterministic analysis_result.v1 summary`
- `Python adapter returns analysis_not_found for an unknown fixture id`
- `Node client maps malformed stdout and nonzero exit to analysis_adapter_failed`
- `Node client terminates the child when AbortSignal is aborted`
- `real Pi tool forwards Python progress into tool.progress`

First change the two existing agent integration tests to inject the Python client, then run them and record the failures caused by the missing client.

## Frozen decisions

- the Python executable defaults to `python3`; tests may inject the executable/path; never create a venv or pip install;
- spawn one process per tool call; write one line to stdin, then close it;
- cwd is fixed to `spikes/pi-coach-runtime`; the adapter may only read the fixed relative path `fixtures/analysis-result.v1.json`;
- the fixture must match the existing `analysis_result.v1` shape, but must not import the formal Python contract;
- the summary only takes: `schema_version`, `summary_type`, `deterministic.diagnosis`, `notes`; never send figures/timeline/artifact paths to the model;
- `analysis_id` only accepts `analysis-fixture-1`;
- on abort, Node sends `SIGTERM` and waits for the child to close; this Task does not define a kill timeout/SIGKILL fallback; if the child cannot exit, stop and report;
- stderr is only for test diagnostics and does not enter product event/error details.

## Exact fixture

`analysis-result.v1.json` contains at least:

```json
{
  "schema_version": "analysis_result.v1",
  "analysis_version": "flicking_fair_summary.v1",
  "summary_type": "flicking",
  "created_at": "2026-07-11T00:00:00Z",
  "completed_at": "2026-07-11T00:01:00Z",
  "input": {"cm_per_360": 34.5, "fov": 103.0},
  "deterministic": {
    "diagnosis": {"summary": {"fixture_signal": "stable"}},
    "figures": {},
    "timeline": []
  },
  "narration": {"status": "not_requested", "text": null, "provider": null, "model": null, "usage": null},
  "artifact_manifest": {"schema_version": "artifact_manifest.v1", "inputs": [], "outputs": []},
  "notes": ["fixture-only"],
  "normalization_issues": []
}
```

## Exact implementation

1. Python uses the standard library `json/sys/pathlib`; catch expected protocol errors at the top level and output one terminal error; tracebacks to stdout are forbidden.
2. Python first fully validates the request protocol/operation/request_id/analysis_id, then outputs progress; invalid requests must not emit progress first.
3. Node client public API:

```ts
getAnalysisSummary(request: {
  requestId: string;
  analysisId: string;
  signal?: AbortSignal;
  onProgress?: (progress: { stage: string; message: string }) => void;
}): Promise<AnalysisSummary>
```

4. Node uses `spawn` with an argument array, not a concatenated shell string; parse stdout line by line; validate protocol and request_id.
5. Change the tool factory to explicitly inject the client, not spawning at module import time; tool `onUpdate` uses Python progress; the terminal result is written into tool details/content.
6. Agent integration tests must continue to instantiate the real Pi Agent and assert `tool.progress.payload.details.stage === "loading_fixture"`.

## Verification

```bash
printf '%s\n' '{"protocol":"analysis_tool_stdio.v0","request_id":"manual-1","operation":"get_analysis_summary","analysis_id":"analysis-fixture-1"}' | \
  python3 spikes/pi-coach-runtime/python/analysis_adapter.py
```

The manual output must be exactly valid JSONL progress + result. Then run the full §6 tests.

## Acceptance checklist

- [ ] success/progress/not-found/malformed/nonzero/abort all have tests;
- [ ] tool progress comes from the Python adapter;
- [ ] the summary contains no figures/timeline/artifact path;
- [ ] no access to DB, API, or real analysis;
- [ ] no Python dependencies installed;
- [ ] only Allowed files changed; report status, then stop.

## Stop conditions

- completion requires HTTP/socket/daemon;
- `webapp/backend` must be imported or modified;
- child process cancellation cannot terminate reliably;
- formal permission, owner, delete, or data retention semantics must be defined;
- the file scope must be expanded.

---

# Task 5 — Runtime JSONL recovery and ownership boundary

## Goal

Use Pi's built-in JSONL session to persist the Spike runtime transcript/run marker, verifying reopen recovery and interrupted classification, without implementing automatic continuation.

## Depends on

Task 4 is complete and approved.

## Allowed files

Only the following may be newly created:

- `spikes/pi-coach-runtime/src/runtime-session.ts`
- `spikes/pi-coach-runtime/src/run-spike.ts`
- `spikes/pi-coach-runtime/test/runtime-session.test.ts`
- `spikes/pi-coach-runtime/test/recovery.test.ts`

Never commit `.jsonl` files produced by tests; tests may only write to the OS temp dir and must clean up the temporary directory in their own finally using `fs.rm(path, { recursive: true })`. Deleting project files must still never use `rm -rf`.

## Tests first

Test names must be exactly:

- `Pi JSONL session reopens completed user assistant and tool-result transcript`
- `recovery marks a stale running marker interrupted without replaying the tool`
- `a completed marker does not emit run.interrupted on reopen`
- `storage failure maps to runtime_session_storage_failed`
- `end-to-end Spike emits approved events and recovers the completed transcript`

Write the tests first and record the failures caused by the missing implementation.

## Frozen decisions

- Use the candidate source's `NodeExecutionEnv`, `JsonlSessionStorage`, `Session`; never write a separate JSONL storage;
- session header metadata only writes `{ purpose: "pi-coach-runtime-spike" }`;
- runtime session id/run id are injected by the caller and fixed in tests; product IDs are not defined here;
- Subscribe to Pi `message_end` and append user/assistant/toolResult in order; each event is written only once;
- Write `running` before the run starts, and write `completed` after a normal `agent_end` with no error;
- A process crash leaving `running` behind is expected evidence; on reopen, only mark it `interrupted`;
- Do not resume mid-token or mid-tool, and do not automatically prompt/continue/replay;
- `.jsonl` is Pi runtime state, not the Coach canonical conversation/store;
- `run-spike.ts` is a fixture CLI; it does not listen on ports and does not connect to the webapp.

## Exact implementation

1. `runtime-session.ts` exposes:

```ts
openOrCreateRuntimeSession(options: {
  env: unknown;
  filePath: string;
  sessionId: string;
}): Promise<RuntimeSessionHandle>

recoverInterruptedRun(handle: RuntimeSessionHandle): Promise<{ previousRunId: string } | null>
```

2. If the file exists, use `JsonlSessionStorage.open`, otherwise `create`; never swallow storage errors.
3. Find the last `customType === "aiming_cookie_run.v0"` marker; append an `interrupted` with the same run id only if the last state is `running`.
4. Provide a subscriber that persists Pi `message_end` to disk in order; the test asserts that `Session.buildContext().messages` after reopening contains the completed transcript.
5. The interrupted test wraps tool execute with a counting spy and asserts after reopen that the count is still 0.
6. `run-spike.ts` assembles the Task 3 proxy adapter, Task 4 tool, Task 2 mapper and runtime session; all endpoint/session path/run id values are passed in as explicit parameters, and no secrets are read.
7. The end-to-end test starts a local fake proxy + Python fixture, completes a run, destroys the objects, then rebuilds the session and verifies the transcript.

## Verification

Run the full §6 test suite, then confirm the repository contains no Spike runtime artifacts:

```bash
find spikes/pi-coach-runtime -type f \( -name '*.jsonl' -o -name '*.log' \) -print
```

Expected: no output.

## Acceptance checklist

- [ ] Completed transcripts can be reopened;
- [ ] Stale running is marked interrupted;
- [ ] Recovery does not execute tools and does not auto-continue;
- [ ] Storage errors are mapped stably;
- [ ] The end-to-end chain uses fake proxy + Python fixture + Pi Agent + Pi JSONL;
- [ ] No runtime artifacts are committed;
- [ ] Only Allowed files are changed; report status and then stop.

## Stop conditions

- The Pi Session API does not match the plan;
- Restoring a completed transcript requires modifying Pi source;
- "Recovery" is only possible by automatically replaying tools;
- Designing Coach DB/schema/migration/retention is required;
- The file scope needs to be expanded.

---

# Task 6 — Evidence-backed assessment and go/no-go recommendation

## Goal

Produce architecture review material based solely on the source and test evidence from Tasks 1–5. Never continue implementing, vendoring or modifying the product.

## Depends on

Tasks 1–5 are all complete and each has been approved.

## Allowed files

Allowed to create:

- `spikes/pi-coach-runtime/EVIDENCE.md`
- `docs/superpowers/assessments/2026-07-11-pi-agent-coach-runtime-assessment.md`

Allowed to modify:

- `spikes/pi-coach-runtime/assessment/source-inventory.md`
- `spikes/pi-coach-runtime/assessment/license-notes.md`

Never modify code, tests, specs, PRD, Architecture, or old/new plans.

## Tests first / evidence first

Before writing documents, run in order:

1. All Task 1 identity and upstream baseline checks;
2. The full §6 Spike test suite;
3. `git diff --check`;
4. `git status --short`;
5. Check that the formal directories were not modified by this plan's Tasks:

```bash
git diff --name-only -- webapp/backend webapp/frontend
```

This command may show Diandian's pre-existing changes; you must compare against the pre-Task status, and must neither attribute pre-existing changes to the Spike nor overwrite them.

## Frozen decisions

- assessment allows only four module dispositions: `Keep`, `Modify`, `Disable`, `Delete`; when evidence is insufficient write `Blocked`, never guess;
- The recommendation may be one of `GO`, `CONDITIONAL GO`, `NO-GO`, but it does not equal approval;
- License conclusions must be marked as a technical inventory or pending legal review;
- "Full source takeover is the default starting point" remains in effect; a Spike failure must not automatically switch to external dependency + adapter;
- Do not automatically promote `coach_runtime_event.v0`, `fake_llm_proxy.v0`, `analysis_tool_stdio.v0` to product v1;
- Do not write formal schema/API/UI/migration Tasks; only list input contracts and blockers for subsequent plans.

## Required `EVIDENCE.md` structure

1. Environment and exact commands;
2. Source identity;
3. Test matrix (test name → capability → result);
4. Event samples (redacted, fixture only);
5. Recovery evidence;
6. Known failures/limitations;
7. Changed files;
8. Checks not run.

Never write "all good" without listing commands and counts.

## Required assessment structure

### A. Executive decision

- recommendation;
- Proven;
- Not proven;
- blockers;
- Next steps that Diandian/the architecture owner must approve.

### B. Source baseline and takeover scope

- URL/commit/version/license;
- package include/exclude;
- Recommended directory for the formal source (give only one evidence-backed recommendation; do not create the directory);
- provenance/patch/maintenance policy inputs.

### C. Module disposition table

Cover at minimum, row by row, spec §3: Agent loop, tool registry, event stream, session/compaction/recovery, extensions, RPC/process boundary, workspace/sandbox/container, shell/file/coding tools, TUI/CLI/project trust, system prompt, auth/provider config, LLM proxy adapter, Python adapter, source provenance.

The columns are fixed as:

| Module/capability | Real source entry | Disposition | Evidence | Required product change | Blocker |
|---|---|---|---|---|---|

### D. Coding surface removal matrix

List item by item `read/bash/edit/write/find/grep/ls`, arbitrary extension loading, project trust, coding system prompt, CLI/TUI, RPC, telemetry/update/provider attribution; explain the basis for default-off, removal or modification.

### E. Process and trust boundaries

Must clearly diagram:

```text
Web/Desktop shell
  ↕ versioned product events (future contract)
Node/TS Coach sidecar (Pi runtime)
  ↕ approved domain-tool IPC
Python analysis runtime
  ↕ owner-checked Aiming Cookie domain access (future; not proven by Spike)
Aiming Cookie cloud LLM proxy
```

State separately who owns auth, billing, owner check, delete semantics, retry, timeout, secrets and sandbox.

### F. State ownership table

Distinguish at minimum: Coach canonical conversation, Pi runtime transcript, run interruption marker, analysis result, artifact files, usage/billing, workspace files. Each row states canonical owner, runtime cache, delete behavior, Spike evidence, and formal open items.

### G. Event mapping and product gaps

- Pi source event → Spike event;
- token/tool progress/error proven;
- Where confirmation, result intent, reconnect/backpressure, mid-run resume are not proven, explicitly mark them as blocker/gap;
- Never describe confirmation without a source event as an "existing capability".

### H. LLM proxy findings

- stream/usage/cancel/error/zero-retry evidence;
- Open items for formal auth, billing, retry ownership, timeout, rate limit, observability;
- State explicitly that the fake wire is not the formal cloud contract.

### I. Recovery findings

- completed transcript reopen;
- stale running classification;
- mid-token/mid-tool continuation not supported/not proven;
- Division of responsibilities between the Pi runtime session and the Coach canonical store.

### J. Workspace/sandbox findings

Must cite real source code. State explicitly which capabilities are in core and which exist only in coding-agent/extensions/container examples, and what Desktop and internal preview each still lack. Never substitute README marketing for deployment verification.

### K. License and dependency obligations

- MIT text/copyright;
- Whether a NOTICE exists;
- Status of the direct/transitive third-party inventory;
- Source distribution/attribution to-dos;
- Explicitly state "pending legal review".

### L. Proposed formal takeover file/package list

List separately:

- Recommended for inclusion and kept as unchanged as possible;
- Recommended for inclusion with productization modifications;
- Evidence reference only, not included in the runtime;
- Disabled/deleted;
- Still blocked.

Must be precise down to package and key files; never write just "Pi core".

### M. Inputs to the future replacement migration plan

List only the contracts and Task boundaries the subsequent plan must freeze; do not write directly executable formal schema/API/UI migration steps.

### N. Final stop gate

State explicitly: until approved by Diandian/the architecture owner, never vendor source, change schema/migration/API/UI, unfreeze old plans, or start the formal Coach migration.

## Verification

```bash
rg -n "recommendation|Proven|Not proven|Blocked|Agent loop|coding|sandbox|confirmation|mid-token|license|retry|billing|canonical|never" \
  spikes/pi-coach-runtime/EVIDENCE.md \
  docs/superpowers/assessments/2026-07-11-pi-agent-coach-runtime-assessment.md

git diff --check
git status --short
```

## Acceptance checklist

- [ ] All required sections exist;
- [ ] Every key judgment has a source path or test evidence;
- [ ] Proven/inferred/unverified are clearly distinguished;
- [ ] confirmation, sandbox, mid-run recovery are not overstated;
- [ ] License does not pose as legal advice;
- [ ] No formal product changes or new migration plan;
- [ ] Only Allowed files are changed; report status and then stop to await a ruling.

## Stop conditions

- Any of Tasks 1–5 is incomplete or failed verification;
- Evidence is contradictory;
- A conclusion can only be reached with a real key/real user data;
- New product/schema/migration/security/default decisions are required;
- Files outside Allowed files need to be modified.

---

## 7. Required completion report for every Task

After completing each Task, Fast must use the following format; never just say "done":

```md
## Task completed
- Task: <number + title>

## Changed files
- <each path; mark new/modified>

## Tests first
- <command run first>
- Initial result: <expected failure/baseline result and reason>

## Verification
- `<exact command>` → <pass/fail + test count or key output>

## Acceptance checklist
- [x]/[ ] <each item>

## Deviations / risks
- None
# Or list item by item; any contract deviation must not be self-rationalized

## Checks not run
- <each item; None if none>

## Workspace
- This Task's own changes: <paths>
- Diandian's pre-existing changes: <summarize only, do not modify>
- `git status --short`: <paste or accurate summary>

## Stop
- Stopped; next Task not executed; no commit/push.
```

## 8. Global stop conditions

Stop and report if any of the following occurs:

- No explicit Task number received;
- A dependency Task is not approved;
- The candidate Pi identity changes;
- Network access, real keys, paid models or real user data are required;
- Modifying the Pi candidate source, formal backend/frontend, schema, migration, API, UI or routes is required;
- Installing/upgrading formal dependencies or vendoring `node_modules` is required;
- Deciding on your own about upstream, retry, timeout, security, owner, delete, billing, retention or product defaults is required;
- Tests cannot be run with the commands in this document;
- Allowed files need to be expanded;
- Pre-existing workspace changes conflict with this Task's files;
- This document is found to conflict with the PRD/CLAUDE/Architecture/latest spec.

## 9. Rollback

- All Task 1–5 artifacts are isolated in `spikes/pi-coach-runtime/`; if the assessment is rejected, the directory is deleted with the system `trash` after separate approval by Diandian; Fast must never delete it on its own.
- The Task 6 assessment is an evidence document; if rejected, Diandian decides whether to keep or archive it.
- This plan never modified formal schema/API/UI, so rollback should not involve database migrations, routes or product code.
- Never use `rm -rf`, `git reset`, `git checkout`, or overwrite Diandian's pre-existing changes.
