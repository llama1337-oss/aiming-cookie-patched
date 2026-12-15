import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { StreamFn } from "../src/stream-openai-compatible.ts";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-agent-runs-domain-"));
process.env.DATA_ROOT = dataRoot;

const { createAgentRun, getAgentRun } = await import("../src/agent-runs.ts");
const { saveProfile } = await import("../src/provider-store.ts");
const { ensureSession } = await import("../src/session-repo.ts");
const { waitForTask } = await import("../src/task-manager.ts");
const { streamAssistant } = await import("./pi-fake-stream.ts");

saveProfile({
  kind: "builtin",
  provider_id: "opencode-go",
  model_id: "deepseek-v4-flash",
  credential: { type: "api_key", key: "domain-mapping-run-key" },
});

// Regression lock: the turn response error has no domain field (it uses category/code). Previously reading
// error.domain was always undefined, so network failures like stream interruptions were collapsed into "model".
test("a stream-interrupted turn failure maps to the network domain", async () => {
  const sessionId = 81;
  await ensureSession(sessionId);

  // stopReason "error" sends the turn down the provider_stream_interrupted failure path
  // (partial body + retryable), matching the first form of a real provider stream disconnecting midway.
  const streamFn: StreamFn = async () =>
    streamAssistant([{ type: "text", text: "The reply stopped halfway" }], "error");

  const created = createAgentRun("domain-owner", "A question during network jitter", { sessionId, streamFn });
  await waitForTask(created.run_ref);

  const failed = getAgentRun("domain-owner", created.run_ref);
  assert.ok(failed);
  assert.equal(failed.status, "failed", `run should fail, error: ${JSON.stringify(failed.error)}`);
  assert.equal(failed.error?.code, "provider_stream_interrupted");
  assert.equal(failed.error?.domain, "network", `stream interruption is network-class, got: ${JSON.stringify(failed.error)}`);
  assert.equal(failed.error?.retryable, true, "stream interruption keeps its retryable signal");
});
