// B1 controlled retry on empty reply (2026-10-01, root cause confirmed via 12-machine diagnosis): the model occasionally ends normally but with zero body text,
// so the turn layer retries exactly once within the same harness (nudge prompt, copying the next_turn drain pattern).
// Locks down four things:
// 1. Empty reply → retry once → success, and the provider is called exactly twice;
// 2. Retry still empty → existing failure path, userFacing is the layered localized copy (no more leaking raw English strings);
// 3. The nudge is not persisted to session history (the retry request carries it in memory; no fake user message stays in the session);
// 4. The retry request's LLM message list carries no empty assistant entry (the pi conversion layer skips any assistant entry with no body and no
//    tool_calls entirely, and empty replies are not persisted to the session either — so a second 422 cannot happen).
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-empty-reply-retry-"));
process.env.DATA_ROOT = dataRoot;

import { createAgentRun, getAgentRun } from "../src/agent-runs.ts";
import { saveProfile } from "../src/provider-store.ts";
import { readSessionMessages } from "../src/session-repo.ts";
import { waitForTask } from "../src/task-manager.ts";
import { loadPiAi } from "../src/pi-source.ts";
import { streamAssistant } from "./pi-fake-stream.ts";
import type { StreamFn } from "../src/stream-openai-compatible.ts";

saveProfile({
  kind: "builtin",
  provider_id: "opencode-go",
  model_id: "deepseek-v4-flash",
  credential: { type: "api_key", key: "empty-reply-test-key" },
});

const NUDGE_MARKER = "Your previous reply was empty";

/** Concatenate text blocks (simplified test version using the same criterion as turn.ts extractAssistantText). */
function assistantText(message: unknown): string {
  const record = message as { role?: unknown; content?: unknown };
  if (!record || record.role !== "assistant" || !Array.isArray(record.content)) return "";
  return record.content
    .map((block) =>
      block && typeof block === "object" && (block as { type?: unknown }).type === "text"
        ? String((block as { text?: unknown }).text ?? "")
        : "")
    .join("")
    .trim();
}

/** Whether the LLM message list contains an empty assistant entry with “no body and no tool_calls”. */
function hasEmptyAssistantEntry(messages: unknown[]): boolean {
  return messages.some((message) => {
    const record = message as { role?: unknown; content?: unknown };
    if (!record || record.role !== "assistant" || !Array.isArray(record.content)) return false;
    const hasText = assistantText(record).length > 0;
    const hasToolCalls = record.content.some(
      (block) => block && typeof block === "object" && (block as { type?: unknown }).type === "toolCall",
    );
    return !hasText && !hasToolCalls;
  });
}

/** Empty-reply stream with stopReason=error and an errorMessage (gateway error body passthrough form). */
async function errorAssistant(errorMessage: string) {
  const ai = await loadPiAi();
  const createStream = ai.createAssistantMessageEventStream as () => {
    push(event: unknown): void;
    end(result: unknown): void;
  };
  const stream = createStream();
  const final = {
    role: "assistant" as const,
    content: [] as unknown[],
    api: "openai-completions",
    provider: "aiming-cookie-coach-e2e",
    model: "fixture-model",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    stopReason: "error" as const,
    errorMessage,
    timestamp: 0,
  };
  queueMicrotask(() => {
    stream.push({ type: "start", partial: final });
    stream.push({ type: "done", reason: "error", message: final });
    stream.end(final);
  });
  return stream;
}

test("empty reply retries exactly once on the same harness and succeeds", async () => {
  let calls = 0;
  const contexts: Array<{ messages: Array<Record<string, unknown>> }> = [];
  const streamFn: StreamFn = async (_model, context) => {
    calls += 1;
    contexts.push(context as { messages: Array<Record<string, unknown>> });
    if (calls === 1) return streamAssistant([], "stop");
    return streamAssistant([{ type: "text", text: "Full answer after retry." }], "stop");
  };

  const created = createAgentRun("empty-reply-owner", "Tell me about the hit rate this run", { sessionId: 71, streamFn });
  await waitForTask(created.run_ref);

  const run = getAgentRun("empty-reply-owner", created.run_ref);
  assert.ok(run);
  assert.equal(run.status, "succeeded", `retry should succeed, error: ${JSON.stringify(run.error)}`);
  assert.equal(calls, 2, `provider should be called exactly twice (1 retry), got ${calls}`);
  assert.match(run.partial_text ?? "", /Full answer after retry/);

  // Nudge not persisted: the session holds only the original user message and the assistant reply, no fake user message in a system voice.
  const messages = await readSessionMessages(71);
  assert.ok(
    messages.some((message) => message.role === "assistant" && String(message.content).includes("Full answer after retry")),
    `assistant reply should be persisted: ${JSON.stringify(messages.map((message) => message.role))}`,
  );
  assert.equal(
    messages.filter((message) => message.role === "user" && String(message.content).includes(NUDGE_MARKER)).length,
    0,
    `nudge must not be persisted: ${JSON.stringify(messages.map((message) => [message.role, String(message.content).slice(0, 40)]))}`,
  );

  // Retry request carries no empty assistant entry (422 check): the second call's LLM message list
  // contains no empty assistant entry and ends with the nudge user message.
  const retryContext = contexts[1];
  assert.ok(retryContext);
  assert.equal(
    hasEmptyAssistantEntry(retryContext.messages),
    false,
    `retry request must not carry an empty assistant entry: ${JSON.stringify(retryContext.messages)}`,
  );
  const lastMessage = retryContext.messages[retryContext.messages.length - 1] as
    | { role?: unknown; content?: Array<{ type?: unknown; text?: unknown }> }
    | undefined;
  assert.ok(lastMessage);
  assert.equal(lastMessage.role, "user");
  const lastText = Array.isArray(lastMessage.content)
    ? lastMessage.content.map((block) => String(block?.text ?? "")).join("")
    : "";
  assert.match(lastText, new RegExp(NUDGE_MARKER));
});

test("a retry that is empty again fails with the layered Chinese copy", async () => {
  let calls = 0;
  const streamFn: StreamFn = async () => {
    calls += 1;
    return streamAssistant([], "stop");
  };

  const created = createAgentRun("empty-reply-owner", "Another round, still empty", { sessionId: 72, streamFn });
  await waitForTask(created.run_ref);

  const run = getAgentRun("empty-reply-owner", created.run_ref);
  assert.ok(run);
  assert.equal(run.status, "failed");
  assert.equal(calls, 2, `exactly one retry, got ${calls} provider calls`);
  assert.equal(run.error?.retryable, true);
  assert.equal(run.error?.message, "The model returned no content this time. Please try again later.");
});

test("provider error text stays passthrough for gateway classification (A3 channel)", async () => {
  // The userFacing of EmptyAssistantReplyError(fromProviderError=true) must pass through the
  // underlying error body verbatim: frontend gateway error-code routing (contract §5.3) does
  // substring matching on run.error.message. Verified through the real turn chain.
  // 2026-10-06 error layering matrix: once a quota-class code is determined, retryable=false (retrying is
  // pointless); the frontend shows a top-up prompt instead of a retry button — the old true assertion is void under the matrix.
  const streamFn: StreamFn = async () =>
    errorAssistant('403: {"error":{"message":"Pre-hold for this turn exceeds Remaining quota","type":"quota_prehold_insufficient"}}');
  const created = createAgentRun("empty-reply-owner", "Gateway error passthrough", { sessionId: 73, streamFn });
  await waitForTask(created.run_ref);
  const run = getAgentRun("empty-reply-owner", created.run_ref);
  assert.ok(run);
  assert.equal(run.status, "failed");
  assert.equal(run.error?.code, "quota_exhausted", `quota body must classify: ${JSON.stringify(run.error)}`);
  assert.equal(run.error?.retryable, false);
  assert.ok(
    String(run.error?.message ?? "").includes("quota_prehold_insufficient"),
    `gateway body must pass through: ${JSON.stringify(run.error)}`,
  );
});
