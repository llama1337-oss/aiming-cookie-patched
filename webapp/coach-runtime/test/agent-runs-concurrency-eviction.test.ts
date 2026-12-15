import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Isolated data root: node --test runs each file in its own process, so the runs Map and session files are only valid within this
// file and do not pollute the checkout directory.
const dataRoot = mkdtempSync(join(tmpdir(), "coach-agent-runs-gate-"));
process.env.DATA_ROOT = dataRoot;

import {
  AgentRunError,
  createAgentRun,
  getAgentRun,
  getAgentRunEventsSince,
  retryAgentRun,
  stopAgentRun,
  sweepTerminalRuns,
} from "../src/agent-runs.ts";
import { saveProfile } from "../src/provider-store.ts";
import { waitForTask } from "../src/task-manager.ts";
import { streamAssistant } from "./pi-fake-stream.ts";

saveProfile({
  kind: "builtin",
  provider_id: "opencode-go",
  model_id: "deepseek-v4-flash",
  credential: { type: "api_key", key: "gate-test-key" },
});

test("createAgentRun refuses a second concurrent turn on the same session (P1-11)", async () => {
  // Occupying run: streamFn hangs, staying running until the test releases it.
  let release: (() => void) | null = null;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const first = createAgentRun("busy-owner", "First question", {
    sessionId: 9001,
    streamFn: async () => {
      await blocked;
      return streamAssistant([{ type: "text", text: "OK" }], "stop");
    },
  });
  try {
    assert.throws(
      () => createAgentRun("busy-owner", "Second question", { sessionId: 9001 }),
      (error: unknown) => error instanceof AgentRunError && error.code === "session_busy",
      "second create on the same session must trip session_busy",
    );
    // The same session from a different owner is also gated (concurrency is per session, not per owner).
    assert.throws(
      () => createAgentRun("other-owner", "Multiple windows", { sessionId: 9001 }),
      (error: unknown) => error instanceof AgentRunError && error.code === "session_busy",
    );
    // A new session is unaffected.
    const other = createAgentRun("busy-owner", "Another session", { sessionId: 9006 });
    await stopAgentRun("busy-owner", other.run_ref);
  } finally {
    release!();
    await stopAgentRun("busy-owner", first.run_ref);
  }
});

test("retryAgentRun trips session_busy while another run is active on the session (P1-11)", async () => {
  // A: provider error on first beat → failed + retryable; B: hangs in progress, occupying the same session;
  // retry(A) must be rejected with session_busy (a retry is also a new turn appended to the same JSONL).
  const failedRun = createAgentRun("retry-gate-owner", "A failed question", {
    sessionId: 9003,
    streamFn: async () => streamAssistant([], "error"),
  });
  await waitForTask(failedRun.run_ref);
  const failed = getAgentRun("retry-gate-owner", failedRun.run_ref);
  assert.ok(failed && failed.status === "failed", `run should fail: ${JSON.stringify(failed?.error)}`);
  assert.equal(failed.error?.retryable, true);

  let release: (() => void) | null = null;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const activeRun = createAgentRun("retry-gate-owner", "A question occupying the session", {
    sessionId: 9003,
    streamFn: async () => {
      await blocked;
      return streamAssistant([{ type: "text", text: "OK" }], "stop");
    },
  });
  try {
    assert.throws(
      () => retryAgentRun("retry-gate-owner", failedRun.run_ref),
      (error: unknown) => error instanceof AgentRunError && error.code === "session_busy",
      "retry must trip session_busy while the session is occupied",
    );
  } finally {
    release!();
    await stopAgentRun("retry-gate-owner", activeRun.run_ref);
  }
});

test("terminal runs are evicted after the TTL sweep (TS-1)", async () => {
  const run = createAgentRun("evict-owner", "Evict me", {
    sessionId: 9004,
    streamFn: async () => streamAssistant([], "error"), // Fast terminal state, no real network
  });
  await waitForTask(run.run_ref); // streamFn error → failed (terminal state)
  const failed = getAgentRun("evict-owner", run.run_ref);
  assert.ok(failed && failed.status === "failed");

  // No eviction before TTL.
  assert.equal(sweepTerminalRuns(Date.now() + 1000), 0);
  assert.ok(getAgentRun("evict-owner", run.run_ref));
  // Evicted after TTL (terminal runs from earlier cases are evicted too, so assert ≥1 rather than an exact value);
  // GET then returns 404 (frontend polling has long stopped).
  assert.ok(sweepTerminalRuns(Date.now() + 31 * 60 * 1000) >= 1);
  assert.equal(getAgentRun("evict-owner", run.run_ref), null);
});

test("getAgentRunEventsSince returns only events past the cursor (TS-1)", async () => {
  const run = createAgentRun("cursor-owner", "incremental fetch", { sessionId: 9005, streamFn: async () => streamAssistant([], "error") });
  await waitForTask(run.run_ref);
  const full = getAgentRunEventsSince("cursor-owner", run.run_ref, 0);
  assert.ok(full);
  assert.ok(full.events.length >= 1, `expected events, got ${JSON.stringify(full.events)}`);
  assert.equal(full.latest_sequence, full.events[full.events.length - 1]!.sequence);

  const incremental = getAgentRunEventsSince("cursor-owner", run.run_ref, full.latest_sequence);
  assert.ok(incremental);
  assert.equal(incremental.events.length, 0);
  assert.equal(incremental.latest_sequence, full.latest_sequence);

  // Unauthorized/unknown run → null (404 semantics unchanged).
  assert.equal(getAgentRunEventsSince("wrong-owner", run.run_ref, 0), null);
  assert.equal(getAgentRunEventsSince("cursor-owner", "agent_run:none", 0), null);
});
