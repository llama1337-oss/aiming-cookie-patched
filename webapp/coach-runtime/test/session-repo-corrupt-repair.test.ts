import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "aiming-cookie-session-corrupt-"));
process.env.DATA_ROOT = dataRoot;

const { getConversationsDir } = await import("../src/app-data.ts");
const {
  ensureSession,
  readSessionMessages,
  sessionExists,
  deleteSessionFile,
} = await import("../src/session-repo.ts");

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

function coachDir(): string {
  return join(getConversationsDir(), "--coach--");
}

function sessionFilePath(threadId: number): string {
  const name = readdirSync(coachDir()).find((file) => file.endsWith(`_${threadId}.jsonl`));
  if (!name) throw new Error(`session file for ${threadId} not found`);
  return join(coachDir(), name);
}

function corruptQuarantineFiles(threadId?: number): string[] {
  if (!existsSync(coachDir())) return [];
  const files = readdirSync(coachDir()).filter((file) => file.includes(".corrupt-"));
  return threadId === undefined ? files : files.filter((file) => file.includes(`_${threadId}.jsonl.corrupt-`));
}

async function appendUserMessage(threadId: number, text: string): Promise<void> {
  const session = await ensureSession(threadId);
  await session.appendMessage({ role: "user", content: [{ type: "text", text }], timestamp: Date.now() });
}

test("a torn trailing line no longer bricks the session: quarantine + truncate rebuild", async () => {
  const threadId = 8101;
  await appendUserMessage(threadId, "First question");
  await appendUserMessage(threadId, "Second question");
  appendFileSync(sessionFilePath(threadId), '{"type":"message","id":"torn', "utf8");

  const messages = await readSessionMessages(threadId);
  assert.deepEqual(
    messages.map((message) => [message.role, message.content]),
    [["user", "First question"], ["user", "Second question"]],
  );

  const quarantined = corruptQuarantineFiles(threadId);
  assert.equal(quarantined.length, 1, `expected one quarantine file, got ${JSON.stringify(quarantined)}`);
  assert.ok(readFileSync(join(coachDir(), quarantined[0]!), "utf8").includes('{"type":"message","id":"torn'));

  await appendUserMessage(threadId, "Third question");
  const messagesAfter = await readSessionMessages(threadId);
  assert.equal(messagesAfter.length, 3);

  const log = readFileSync(join(dataRoot, "coach-error.log"), "utf8");
  assert.match(log, /corrupt_session_repaired .*cause=invalid_entry/);
});

test("a corrupt middle line truncates the session at the last fully valid prefix", async () => {
  const threadId = 8102;
  await appendUserMessage(threadId, "Keep me");
  await appendUserMessage(threadId, "Drop after me");
  const filePath = sessionFilePath(threadId);
  const lines = readFileSync(filePath, "utf8").split("\n");
  lines.splice(2, 0, "{{{ not json at all");
  writeFileSync(filePath, lines.join("\n"), "utf8");

  const messages = await readSessionMessages(threadId);
  assert.deepEqual(
    messages.map((message) => message.content),
    ["Keep me"],
  );
  assert.equal(corruptQuarantineFiles(threadId).length, 1);
  const log = readFileSync(join(dataRoot, "coach-error.log"), "utf8");
  assert.match(log, /corrupt_session_repaired .*cause=invalid_entry/);
});

test("an unreadable header quarantines the whole file so the session can be recreated", async () => {
  const threadId = 8103;
  await appendUserMessage(threadId, "Old");
  const filePath = sessionFilePath(threadId);
  const originalBytes = Buffer.from("not a header at all\n", "utf8");
  writeFileSync(filePath, originalBytes);
  const { openSession } = await import("../src/session-repo.ts");
  assert.equal(await openSession(threadId), null);
  const quarantined = corruptQuarantineFiles(threadId);
  assert.equal(quarantined.length, 1);
  assert.deepEqual(readFileSync(join(coachDir(), quarantined[0]!)), originalBytes);
  assert.equal(await sessionExists(threadId), false);
  await appendUserMessage(threadId, "New");
  assert.equal(await sessionExists(threadId), true);
  const messages = await readSessionMessages(threadId);
  assert.deepEqual(messages.map((message) => message.content), ["New"]);
});

test("an unlisted corrupt header is quarantined on a cold metadata cache", async () => {
  const threadId = 8106;
  await appendUserMessage(threadId, "Old");
  const filePath = sessionFilePath(threadId);
  const originalBytes = Buffer.from("not a header at all\n", "utf8");
  writeFileSync(filePath, originalBytes);

  const coldRepo = await import(`../src/session-repo.ts?cold=${threadId}`);
  assert.equal(await coldRepo.openSession(threadId), null);

  const quarantined = corruptQuarantineFiles(threadId);
  assert.equal(quarantined.length, 1);
  assert.deepEqual(readFileSync(join(coachDir(), quarantined[0]!)), originalBytes);
  assert.equal(existsSync(filePath), false);
  assert.equal((await coldRepo.listSessionIds()).includes(threadId), false);

  await coldRepo.ensureSession(threadId).then((session) =>
    session.appendMessage({ role: "user", content: [{ type: "text", text: "New" }], timestamp: Date.now() }),
  );
  const messages = await coldRepo.readSessionMessages(threadId);
  assert.deepEqual(messages.map((message) => message.content), ["New"]);
});

test("deleting a session clears the lookup caches so it disappears immediately", async () => {
  const threadId = 8104;
  await appendUserMessage(threadId, "Parting words");
  assert.equal(await sessionExists(threadId), true);
  await deleteSessionFile(threadId);
  assert.equal(await sessionExists(threadId), false);
  assert.deepEqual(await readSessionMessages(threadId), []);
});

test("ui message reads are cached per file stat and bust on append", async () => {
  const threadId = 8105;
  const { readSessionMessagesForUi } = await import("../src/session-repo.ts");
  await appendUserMessage(threadId, "One");
  const first = await readSessionMessagesForUi(threadId);
  const second = await readSessionMessagesForUi(threadId);
  assert.equal(first, second);
  await appendUserMessage(threadId, "Two");
  const third = await readSessionMessagesForUi(threadId);
  assert.deepEqual(third.map((message) => message.content), ["One", "Two"]);
});
