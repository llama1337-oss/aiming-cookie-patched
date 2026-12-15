import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { isRecord } from "../src/contracts.ts";
import type { StreamFn } from "../src/stream-openai-compatible.ts";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-tool-gate-"));
process.env.DATA_ROOT = dataRoot;

// These modules resolve DATA_ROOT at import time, so they load after it is set.
const { createAgentRun, getAgentRun } = await import("../src/agent-runs.ts");
const { saveProfile } = await import("../src/provider-store.ts");
const { ensureSession } = await import("../src/session-repo.ts");
const { waitForTask } = await import("../src/task-manager.ts");
const { streamAssistant } = await import("./pi-fake-stream.ts");

saveProfile({
  kind: "builtin",
  provider_id: "opencode-go",
  model_id: "deepseek-v4-flash",
  credential: { type: "api_key", key: "tool-gate-run-key" },
});

test("the Coach model is never offered shell or file-mutation tools", async () => {
  const sessionId = 71;
  await ensureSession(sessionId);

  let offered: string[] = [];
  const streamFn: StreamFn = async (_model, context) => {
    const tools: unknown[] = isRecord(context) && Array.isArray(context.tools) ? context.tools : [];
    offered = tools.map((tool) => (isRecord(tool) ? String(tool.name) : ""));
    return streamAssistant([{ type: "text", text: "ok" }], "stop");
  };

  const run = createAgentRun("tool-gate-owner", "hello", { sessionId, streamFn });
  await waitForTask(run.run_ref);
  const final = getAgentRun("tool-gate-owner", run.run_ref);
  assert.equal(final?.status, "succeeded", `run should succeed, error: ${JSON.stringify(final?.error)}`);

  assert.ok(offered.includes("read"), `read-only tools stay available: ${offered.join(",")}`);
  for (const name of ["bash", "write", "edit"]) {
    assert.ok(!offered.includes(name), `${name} must not reach the Coach: ${offered.join(",")}`);
  }
});
