import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-agent-runs-retry-"));
process.env.DATA_ROOT = dataRoot;

import { createAgentRun, getAgentRun, retryAgentRun } from "../src/agent-runs.ts";
import { saveProfile } from "../src/provider-store.ts";
import { readSessionMessages } from "../src/session-repo.ts";
import { waitForTask } from "../src/task-manager.ts";
import { streamAssistant } from "./pi-fake-stream.ts";

saveProfile({
  kind: "builtin",
  provider_id: "opencode-go",
  model_id: "deepseek-v4-flash",
  credential: { type: "api_key", key: "retry-test-key" },
});

const CONTENT = "Please rerun the analysis that just failed";

test("retrying a failed run does not duplicate the user message in the persistent session", async () => {
  // First attempt: Provider error reply -> run fails with a retryable error.
  // Retries: normal text reply.
  let providerCalls = 0;
  const streamFn = async () => {
    providerCalls += 1;
    if (providerCalls === 1) {
      return streamAssistant([], "error");
    }
    return streamAssistant([{ type: "text", text: "Analysis re-queued." }], "stop");
  };

  const created = createAgentRun("retry-owner", CONTENT, { sessionId: 61, streamFn });
  await waitForTask(created.run_ref);

  const failed = getAgentRun("retry-owner", created.run_ref);
  assert.ok(failed);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error?.retryable, true, `failure should be retryable: ${JSON.stringify(failed.error)}`);

  const retried = retryAgentRun("retry-owner", created.run_ref);
  assert.ok(retried);
  await waitForTask(retried.run_ref);

  const final = getAgentRun("retry-owner", retried.run_ref);
  assert.ok(final);
  assert.equal(final.status, "succeeded", `retry should succeed, error: ${JSON.stringify(final.error)}`);

  // The persistent session must hold exactly one user message with the
  // retried content — not one per attempt.
  const messages = await readSessionMessages(61);
  const duplicates = messages.filter((message) => message.role === "user" && message.content === CONTENT);
  assert.equal(duplicates.length, 1, `expected 1 user message, got ${duplicates.length}: ${JSON.stringify(messages.map((m) => m.role))}`);
});

test("retry inherits contextRefs so the retried turn keeps its pinned analysis", async () => {
  // contextRefs is a RunRecord-level field (frontend reference menu); createAgentRun only applies it to the first
  // turn; retryAgentRun used to omit it when building newRecord → the retried turn had
  // context_refs=undefined and the pinned topic was lost. analysis_refs is the observable projection of context_refs in this
  // run's state (turn.ts records context_refs as topic-level participation).
  let providerCalls = 0;
  const streamFn = async () => {
    providerCalls += 1;
    if (providerCalls === 1) return streamAssistant([], "error");
    return streamAssistant([{ type: "text", text: "Rerun with the original topic." }], "stop");
  };

  const created = createAgentRun("retry-owner", "Rerun the topic analysis from just now", {
    sessionId: 63,
    streamFn,
    contextRefs: ["analysis:7"],
  });
  await waitForTask(created.run_ref);

  const failed = getAgentRun("retry-owner", created.run_ref);
  assert.ok(failed);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error?.retryable, true);

  const retried = retryAgentRun("retry-owner", created.run_ref);
  assert.ok(retried);
  await waitForTask(retried.run_ref);

  const final = getAgentRun("retry-owner", retried.run_ref);
  assert.ok(final);
  assert.equal(final.status, "succeeded", `retry should succeed, error: ${JSON.stringify(final.error)}`);
  assert.ok(
    final.analysis_refs.includes("analysis:7"),
    `retried turn must keep the pinned analysis: ${JSON.stringify(final.analysis_refs)}`,
  );
});

test("a stream that resolves with stopReason=error and partial text fails retryably", async () => {
  // Observed shape on 2026-08-21: when the provider stream drops midway, the harness resolves a
  // partial message with stopReason=error instead of throwing. A half-finished reply must not be delivered as a complete answer:
  // the run must end as a retryable failure, with the partial text kept as partial.
  const created = createAgentRun("retry-owner", "Talk about the problems in this run", {
    sessionId: 62,
    streamFn: async () =>
      streamAssistant([{ type: "text", text: "First look at accuracy in this run: kill 6 was only 41%, which counts as" }], "error"),
  });
  await waitForTask(created.run_ref);

  const failed = getAgentRun("retry-owner", created.run_ref);
  assert.ok(failed);
  assert.equal(failed.status, "failed", `run should fail, error: ${JSON.stringify(failed.error)}`);
  assert.equal(failed.error?.retryable, true);
  assert.ok(
    (failed.partial_text ?? "").includes("which counts as"),
    `partial text should be preserved: ${JSON.stringify(failed.partial_text)}`,
  );
});
