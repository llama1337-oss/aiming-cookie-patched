import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "aiming-cookie-session-ui-marker-"));
process.env.DATA_ROOT = dataRoot;

const { createAgentRun, getAgentRun, stopAgentRun } = await import("../src/agent-runs.ts");
const { getCoachSessionDetail } = await import("../src/sidecar-coach-data.ts");
const { ensureSession, readConversationMeta, readSessionMessagesForUi, truncateSessionFromMessage, writeConversationMeta } = await import("../src/session-repo.ts");
const { waitForTask } = await import("../src/task-manager.ts");

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

const label = (message: { role: string; content: string; stopped?: boolean }) =>
  `${message.role}:${message.content}${message.stopped ? "#stopped" : ""}`;

const labelEx = (message: { role: string; content: string; stopped?: boolean; interrupted?: boolean }) =>
  `${message.role}:${message.content}${message.stopped ? "#stopped" : ""}${message.interrupted ? "#interrupted" : ""}`;

async function seedOngoingTrailingTurn(threadId: number): Promise<void> {
  const session = await ensureSession(threadId);
  const stamp = Date.now();
  const text = (role: string, value: string) =>
    session.appendMessage({ role, content: [{ type: "text", text: value }], timestamp: stamp });
  await text("user", "u0");
  await text("assistant", "a0");
  await text("user", "u1");
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "toolCall", id: "call-old", name: "read", arguments: {} }],
    stopReason: "aborted",
    timestamp: stamp,
  });
  await text("user", "u2");
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "toolCall", id: "call-live", name: "read", arguments: {} }],
    timestamp: stamp,
  });
}

test("suppressTrailingInterruptMarker drops only the trailing marker, keeping historical ones", async () => {
  const threadId = 831;
  await seedOngoingTrailingTurn(threadId);

  assert.deepEqual(
    (await readSessionMessagesForUi(threadId)).map(label),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped"],
  );
  assert.deepEqual(
    (await readSessionMessagesForUi(threadId, { suppressTrailingInterruptMarker: true })).map(label),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2"],
  );
});

test("getCoachSessionDetail suppresses the trailing marker while a run is active and restores it after stop", async () => {
  const threadId = 832;
  await seedOngoingTrailingTurn(threadId);

  const run = createAgentRun("marker-owner", "Help me arrange a training plan", { sessionId: threadId });
  await waitForTask(run.run_ref);
  assert.equal(getAgentRun("marker-owner", run.run_ref)?.status, "queued");

  const active = await getCoachSessionDetail("marker-owner", threadId);
  assert.deepEqual(
    active.messages.map((message) => label(message as { role: string; content: string; stopped?: boolean })),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2"],
    "Must not synthesize the “Reply stopped” trailing marker while a run is active",
  );

  await stopAgentRun("marker-owner", run.run_ref);
  const settled = await getCoachSessionDetail("marker-owner", threadId);
  assert.deepEqual(
    settled.messages.map((message) => label(message as { role: string; content: string; stopped?: boolean })),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped"],
  );
});

test("without any run record, synthesized markers are interrupted and real aborted text is only stopped", async () => {
  const threadId = 833;
  const session = await ensureSession(threadId);
  const stamp = Date.now();
  const text = (role: string, value: string) =>
    session.appendMessage({ role, content: [{ type: "text", text: value }], timestamp: stamp });
  await text("user", "u0");
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "half" }],
    stopReason: "aborted",
    timestamp: stamp,
  });
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "toolCall", id: "call-tail", name: "read", arguments: {} }],
    timestamp: stamp,
  });

  assert.deepEqual(
    (await readSessionMessagesForUi(threadId)).map(labelEx),
    ["user:u0", "assistant:half#stopped", "assistant:#stopped#interrupted"],
  );
});

test("with an in-process run record, trailingTurnInProcess clears interrupted only on the trailing marker", async () => {
  const threadId = 834;
  await seedOngoingTrailingTurn(threadId);

  const run = createAgentRun("marker-owner-b", "Help me warm up", { sessionId: threadId });
  await waitForTask(run.run_ref);
  await stopAgentRun("marker-owner-b", run.run_ref);

  assert.deepEqual(
    (await readSessionMessagesForUi(threadId, { trailingTurnInProcess: true })).map(labelEx),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped"],
  );
});

test("trailingTurnInProcess bypasses the ui stat cache in both directions", async () => {
  const threadId = 835;
  await seedOngoingTrailingTurn(threadId);
  assert.deepEqual(
    (await readSessionMessagesForUi(threadId)).map(labelEx),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped#interrupted"],
  );
  assert.deepEqual(
    (await readSessionMessagesForUi(threadId, { trailingTurnInProcess: true })).map(labelEx),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped"],
  );

  const freshId = 836;
  await seedOngoingTrailingTurn(freshId);
  assert.deepEqual(
    (await readSessionMessagesForUi(freshId, { trailingTurnInProcess: true })).map(labelEx),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped"],
  );
  assert.deepEqual(
    (await readSessionMessagesForUi(freshId)).map(labelEx),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped#interrupted"],
  );
});

test("getCoachSessionDetail marks the trailing tool-only turn as interrupted after a restart", async () => {
  const threadId = 837;
  await seedOngoingTrailingTurn(threadId);

  const detail = await getCoachSessionDetail("marker-owner-d", threadId);
  assert.deepEqual(
    detail.messages.map((message) => labelEx(message as { role: string; content: string; interrupted?: boolean; stopped?: boolean })),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:#stopped#interrupted"],
  );
});

test("a restart before the first assistant event offers a retry for the unanswered prompt", async () => {
  const threadId = 851;
  const session = await ensureSession(threadId);
  const id = await session.appendMessage({ role: "user", content: [{ type: "text", text: "u0" }], timestamp: Date.now() });
  assert.deepEqual((await readSessionMessagesForUi(threadId)).map(labelEx), ["user:u0"]);
  writeConversationMeta(threadId, {
    ...readConversationMeta(threadId),
    pending_reply: { run_ref: "previous-process", user_entry_id: id },
  });

  for (const opts of [{ suppressTrailingInterruptMarker: true }, { trailingTurnInProcess: true }]) {
    assert.deepEqual((await readSessionMessagesForUi(threadId, opts)).map(labelEx), ["user:u0"]);
  }
  const restored = await getCoachSessionDetail("marker-owner", threadId);
  assert.deepEqual(restored.messages.map(({ role, interrupted }) => [role, interrupted]), [
    ["user", undefined],
    ["assistant", true],
  ]);
  await truncateSessionFromMessage(threadId, 1);
  assert.deepEqual((await readSessionMessagesForUi(threadId)).map(labelEx), ["user:u0"]);
});

test("a turn cut off mid-text (partial reply + open tool activity) also gets an interrupted marker", async () => {
  const threadId = 838;
  const session = await ensureSession(threadId);
  const stamp = Date.now();
  const text = (role: string, value: string) =>
    session.appendMessage({ role, content: [{ type: "text", text: value }], timestamp: stamp });
  await text("user", "u0");
  await text("assistant", "a0");
  await text("user", "Analyze this run");
  await session.appendMessage({
    role: "assistant",
    content: [
      { type: "text", text: "Let me reread the event-level data" },
      { type: "toolCall", id: "call-read", name: "read", arguments: {} },
    ],
    timestamp: stamp,
  });
  await session.appendMessage({
    role: "toolResult",
    toolCallId: "call-read",
    toolName: "read",
    content: [{ type: "text", text: "...large file..." }],
    timestamp: stamp,
  });

  assert.deepEqual(
    (await readSessionMessagesForUi(threadId)).map(labelEx),
    [
      "user:u0",
      "assistant:a0",
      "user:Analyze this run",
      "assistant:Let me reread the event-level data",
      "assistant:#stopped#interrupted",
    ],
  );

  assert.deepEqual(
    (await readSessionMessagesForUi(threadId, { trailingTurnInProcess: true })).map(labelEx),
    [
      "user:u0",
      "assistant:a0",
      "user:Analyze this run",
      "assistant:Let me reread the event-level data",
      "assistant:#stopped",
    ],
  );
});

test("mid-text cut-off marker settles at the next user turn and does not fire for completed or stopped turns", async () => {
  const threadId = 839;
  const session = await ensureSession(threadId);
  const stamp = Date.now();
  const text = (role: string, value: string) =>
    session.appendMessage({ role, content: [{ type: "text", text: value }], timestamp: stamp });
  await text("user", "u0");
  await session.appendMessage({
    role: "assistant",
    content: [
      { type: "text", text: "Old half-finished reply" },
      { type: "toolCall", id: "call-old", name: "read", arguments: {} },
    ],
    timestamp: stamp,
  });
  await text("user", "u1");
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "Reading the data first" }, { type: "toolCall", id: "call-ok", name: "read", arguments: {} }],
    timestamp: stamp,
  });
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "This is the final conclusion" }],
    timestamp: stamp,
  });
  await text("user", "u2");
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "Words before the interruption" }],
    stopReason: "aborted",
    timestamp: stamp,
  });

  assert.deepEqual(
    (await readSessionMessagesForUi(threadId)).map(labelEx),
    [
      "user:u0",
      "assistant:Old half-finished reply",
      "assistant:#stopped",
      "user:u1",
      "assistant:Reading the data first",
      "assistant:This is the final conclusion",
      "user:u2",
      "assistant:Words before the interruption#stopped",
    ],
  );
});
