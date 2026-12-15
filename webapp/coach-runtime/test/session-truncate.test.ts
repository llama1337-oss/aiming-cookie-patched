import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Each run gets a fresh data root so the repo checkout stays clean.
const dataRoot = mkdtempSync(join(tmpdir(), "aiming-cookie-session-truncate-test-"));
process.env.DATA_ROOT = dataRoot;

const { createSidecarServer } = await import("../src/sidecar-server.ts");
const { getCoachSessionDetail, truncateCoachSession } = await import("../src/sidecar-coach-data.ts");
const { ensureSession, readSessionMessages, readSessionMessagesForUi, truncateSessionFromMessage } = await import("../src/session-repo.ts");
const { DESKTOP_TEST_TOKEN } = await import("./desktop-token-env.ts");

function request(server: http.Server, method: string, path: string, body?: string): Promise<{ statusCode: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: (server.address() as { port: number }).port,
        method,
        path,
        headers: {
          "x-aiming-cookie-desktop-token": DESKTOP_TEST_TOKEN,
          ...(body !== undefined ? { "Content-Type": "application/json" } : undefined),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ statusCode: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : null });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function withServer(fn: (server: http.Server) => Promise<void>): Promise<void> {
  const server = createSidecarServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try {
    await fn(server);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

async function seedConversation(threadId: number): Promise<void> {
  const session = await ensureSession(threadId);
  const turns: Array<[string, string]> = [
    ["user", "First message"],
    ["assistant", "Reply one"],
    ["user", "Second message"],
    ["assistant", "Reply two"],
    ["user", "Third message"],
    ["assistant", "Reply three"],
  ];
  for (const [role, text] of turns) {
    await session.appendMessage({ role, content: [{ type: "text", text }], timestamp: Date.now() });
  }
}

test("truncate keeps the prefix and drops the tail on disk state, single-session compatible", async () => {
  await seedConversation(810);
  await truncateSessionFromMessage(810, 2);
  // readSessionMessages walks the branch from leaf: the first two are kept, the rest no longer participate
  assert.deepEqual((await readSessionMessages(810)).map((m) => m.content), ["First message", "Reply one"]);
  // The detail contract reflects the truncation result in sync
  const detail = await getCoachSessionDetail("desktop-local", 810);
  assert.equal(detail.messages.length, 2);

  // Subsequent sends still work: appendMessage chains along the new leaf, history stays linear
  const reopened = await ensureSession(810);
  await reopened.appendMessage({
    role: "user",
    content: [{ type: "text", text: "Edited first message" }],
    timestamp: Date.now(),
  });
  const afterResend = await readSessionMessages(810);
  assert.deepEqual(afterResend.map((m) => m.content), ["First message", "Reply one", "Edited first message"]);
});

test("truncate to zero empties the conversation and accepts a fresh thread", async () => {
  await seedConversation(811);
  await truncateSessionFromMessage(811, 0);
  assert.deepEqual(await readSessionMessages(811), []);
  const reopened = await ensureSession(811);
  await reopened.appendMessage({ role: "user", content: [{ type: "text", text: "restart" }], timestamp: Date.now() });
  assert.deepEqual((await readSessionMessages(811)).map((m) => m.content), ["restart"]);
});

test("truncate beyond current length is an idempotent no-op", async () => {
  await seedConversation(812);
  await truncateSessionFromMessage(812, 99);
  assert.equal((await readSessionMessages(812)).length, 6);
  await truncateSessionFromMessage(813, 0); // Nonexistent session: no-op rather than throwing
});

test("truncate and UI detail share one visible-message enumeration (interrupted-turn markers)", async () => {
  // Stopped turn: assistant has no body but has tool activity → UI synthesizes an empty stopped marker.
  // truncate's keepMessages must count against the same UI list (including markers); when the cut point lands
  // on a marker, the empty assistant raw entry that produces it must be kept, otherwise the marker disappears.
  const threadId = 815;
  const session = await ensureSession(threadId);
  const stamp = Date.now();
  const text = (role: string, value: string) =>
    session.appendMessage({ role, content: [{ type: "text", text: value }], timestamp: stamp });
  await text("user", "u0");
  await text("assistant", "a0");
  await text("user", "u1");
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "toolCall", id: "call-1", name: "read", arguments: {} }],
    stopReason: "aborted",
    timestamp: stamp,
  });
  await text("user", "u2");
  await text("assistant", "a2");

  const label = (message: { role: string; content: string; stopped?: boolean }) =>
    `${message.role}:${message.content}${message.stopped ? "#stopped" : ""}`;

  const ui = await readSessionMessagesForUi(threadId);
  assert.deepEqual(
    ui.map(label),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped", "user:u2", "assistant:a2"],
  );
  const detail = await getCoachSessionDetail("desktop-local", threadId);
  assert.equal(detail.messages.length, ui.length, "detail entry N must share the same source as UI enumeration entry N");

  // keepMessages lands on the marker: keep the first 4 (including the marker); the underlying empty assistant raw entry stays.
  await truncateSessionFromMessage(threadId, 4);
  const afterMarker = await readSessionMessagesForUi(threadId);
  assert.deepEqual(
    afterMarker.map(label),
    ["user:u0", "assistant:a0", "user:u1", "assistant:#stopped"],
  );
  const afterDetail = await getCoachSessionDetail("desktop-local", threadId);
  assert.deepEqual(afterDetail.messages.map((message) => message.id), [1, 2, 3, 4]);
});

test("truncate dropping the marker keeps only the visible prefix", async () => {
  const threadId = 816;
  const session = await ensureSession(threadId);
  const stamp = Date.now();
  await session.appendMessage({ role: "user", content: [{ type: "text", text: "u0" }], timestamp: stamp });
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "thinking", thinking: "Thought but produced no output" }],
    stopReason: "aborted",
    timestamp: stamp,
  });
  await session.appendMessage({ role: "user", content: [{ type: "text", text: "u1" }], timestamp: stamp });

  assert.equal((await readSessionMessagesForUi(threadId)).length, 3);
  // Keeping the first 2 = [u0, marker]; here we keep only the first 1, so the marker is dropped with it.
  await truncateSessionFromMessage(threadId, 1);
  assert.deepEqual(
    (await readSessionMessagesForUi(threadId)).map((message) => message.content),
    ["u0"],
  );
});

test("truncate keeps the trailing toolResult of the last retained turn", async () => {
  // Non-visible entries (toolResult) at the end of a kept turn belong to that turn: the cut point must extend to just before
  // the next visible message, otherwise a dangling call with “toolCall but no toolResult” is left behind.
  const threadId = 817;
  const session = await ensureSession(threadId);
  const stamp = Date.now();
  await session.appendMessage({ role: "user", content: [{ type: "text", text: "u0" }], timestamp: stamp });
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "Let me read it first" }, { type: "toolCall", id: "call-x", name: "read", arguments: {} }],
    stopReason: "toolUse",
    timestamp: stamp,
  });
  await session.appendMessage({
    role: "toolResult",
    toolCallId: "call-x",
    toolName: "read",
    content: [{ type: "text", text: "Result" }],
    isError: false,
    timestamp: stamp,
  });
  await session.appendMessage({ role: "user", content: [{ type: "text", text: "u1" }], timestamp: stamp });

  await truncateSessionFromMessage(threadId, 2);
  // Reopen the session to read the new leaf (the original session object caches the old branch).
  const reopened = await ensureSession(threadId);
  const branch = await reopened.getBranch();
  assert.equal(branch[branch.length - 1]?.type, "message");
  assert.equal(
    (branch[branch.length - 1]?.message as { role?: string } | undefined)?.role,
    "toolResult",
    "cut must keep the toolResult trailing the retained turn",
  );
  assert.deepEqual(
    (await readSessionMessagesForUi(threadId)).map((message) => message.content),
    // After truncation the branch stops at “partial reply + toolResult” (the turn has no final text): the read side faithfully adds an
    // interruption marker (fix for report 1012: an unfinished reply must be visible), with empty-string content.
    ["u0", "Let me read it first", ""],
  );
});

test("truncateCoachSession route wrapper returns the refreshed detail and enforces contracts", async () => {
  await seedConversation(814);
  const detail = await truncateCoachSession("desktop-local", 814, 4);
  assert.deepEqual(detail.messages.map((m) => m.content), ["First message", "Reply one", "Second message", "Reply two"]);

  await assert.rejects(
    () => truncateCoachSession("desktop-local", 814, -1),
    /keep_messages/,
  );
  await assert.rejects(
    () => truncateCoachSession("desktop-local", Number.NaN, 0),
    /session id/,
  );
  await assert.rejects(
    () => truncateCoachSession("desktop-local", 999999, 0),
    (error: unknown) => error instanceof Error && /unavailable/.test(error.message),
  );
});

test("POST /v1/sessions/:id/truncate answers 200 with refreshed detail and explicit errors", async () => {
  await seedConversation(820);
  await withServer(async (server) => {
    const ok = await request(server, "POST", "/v1/sessions/820/truncate", JSON.stringify({ keep_messages: 2 }));
    assert.equal(ok.statusCode, 200);
    assert.deepEqual((ok.json as { messages: Array<{ content: string }> }).messages.map((m) => m.content), [
      "First message",
      "Reply one",
    ]);

    const invalidKeep = await request(server, "POST", "/v1/sessions/820/truncate", JSON.stringify({ keep_messages: -2 }));
    assert.equal(invalidKeep.statusCode, 400);

    const unknownSession = await request(server, "POST", "/v1/sessions/999999/truncate", JSON.stringify({ keep_messages: 0 }));
    assert.equal(unknownSession.statusCode, 404);

    const malformed = await request(server, "POST", "/v1/sessions/820/truncate", "{not-json");
    assert.equal(malformed.statusCode, 400);

    const emptyBody = await request(server, "POST", "/v1/sessions/820/truncate");
    assert.equal(emptyBody.statusCode, 400);
  });
});
