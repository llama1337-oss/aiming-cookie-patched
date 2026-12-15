// Coach compaction improvement regression lock (three items decided by Diandian on 2026-10-07):
// 1. Trigger line = 80% of window (replaces pi's fixed reserve 16384: with a 1M window the old formula triggered at
//    98.4%, so even a 550k-token session would not compact — proven by the 2026-10-05 production incident);
// 2. Compaction is a separate LLM summary call (may take tens of seconds); started/completed/failed
//    are exposed via the activity channel (agent-runs forwards them as phase events), and the frontend uses them to show
//    a “Organizing session memory” status line;
// 3. The existing fail-open semantics on compaction failure (do not block the chat) must not regress.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-compaction-activity-"));
process.env.DATA_ROOT = dataRoot;

import { createAgentRun, getAgentRun } from "../src/agent-runs.ts";
import { loadPiAgent, loadPiAi } from "../src/pi-source.ts";
import { saveProfile } from "../src/provider-store.ts";
import { ensureSession } from "../src/session-repo.ts";
import { waitForTask } from "../src/task-manager.ts";
import { shouldCompactNow } from "../src/turn.ts";
import type { StreamFn } from "../src/stream-openai-compatible.ts";

// Small-window custom profile: context_window=1000 -> trigger line 800 tokens, a little history is enough
// to trigger compaction; base_url is unreachable (127.0.0.1:9) — all model calls should be intercepted by the injected
// fake stream; any real request that slips through fails to connect immediately and becomes visible.
saveProfile({
  kind: "custom_openai_compatible",
  provider_id: "compaction-fixture",
  provider_name: "Compaction Fixture",
  base_url: "http://127.0.0.1:9/v1",
  credential: { type: "api_key", key: "compaction-fixture-key" },
  model_id: "small-window-fixture",
  context_window: 1000,
  max_tokens: 1024,
});

// ── Synchronously returned fake stream ────────────────────────────────────────────────────────
// pi's ModelsImpl.completeSimple calls .result() directly on the streamSimple return value:
// an async fake returns a Promise, which inevitably throws TypeError on this path. The compaction test fake
// must return the stream object synchronously (the harness main path supports both forms).

type FakeStream = { push(event: unknown): void; end(result: unknown): void };

const FAKE_USAGE = {
  input: 12,
  output: 34,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 46,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const createEventStream = ((await loadPiAi()) as {
  createAssistantMessageEventStream: () => FakeStream;
}).createAssistantMessageEventStream;

function assistantMessage(
  content: Array<Record<string, unknown>>,
  stopReason: "stop" | "error",
  errorMessage?: string,
) {
  return {
    role: "assistant" as const,
    content,
    api: "openai-completions",
    provider: "compaction-fixture",
    model: "small-window-fixture",
    usage: FAKE_USAGE,
    stopReason,
    ...(errorMessage ? { errorMessage } : {}),
    timestamp: 0,
  };
}

/** Returns the stream object synchronously (not a Promise): text blocks advance via text_start/delta/end. */
function fakeStream(
  content: Array<Record<string, unknown>>,
  stopReason: "stop" | "error",
  errorMessage?: string,
): FakeStream {
  const stream = createEventStream();
  const initial = assistantMessage([], stopReason, errorMessage);
  const final = assistantMessage(content, stopReason, errorMessage);
  queueMicrotask(() => {
    stream.push({ type: "start", partial: initial });
    content.forEach((block, contentIndex) => {
      const text = String((block as { text?: unknown }).text ?? "");
      stream.push({ type: "text_start", contentIndex, partial: initial });
      stream.push({ type: "text_delta", contentIndex, delta: text, partial: final });
      stream.push({ type: "text_end", contentIndex, content: text, partial: final });
    });
    stream.push({ type: "done", reason: stopReason, message: final });
    stream.end(final);
  });
  return stream;
}

/** Summary call detection: pi generateSummaryWithUsage always carries SUMMARIZATION_SYSTEM_PROMPT. */
const SUMMARY_SYSTEM_MARKER = "context summarization assistant";

/** Captures the prompt body of each summary call (for cleanup-instruction assertions, 2026-10-07 batch). */
const summaryPrompts: string[] = [];

function compactionStreamFn(summaryMode: "ok" | "error"): StreamFn {
  return (_model, context) => {
    const systemPrompt = (context as { systemPrompt?: unknown } | null)?.systemPrompt;
    if (typeof systemPrompt === "string" && systemPrompt.includes(SUMMARY_SYSTEM_MARKER)) {
      const firstMessage = (context as { messages?: unknown[] } | null)?.messages?.[0] as
        | { content?: Array<{ text?: unknown }> }
        | undefined;
      const promptText = firstMessage?.content?.[0]?.text;
      if (typeof promptText === "string") summaryPrompts.push(promptText);
      if (summaryMode === "error") {
        // Wording deliberately avoids retryable patterns (no status code/overloaded text): the summary fails
        // immediately with no retry backoff, so the test need not wait for pi's 1s/2s compensation delays.
        return fakeStream([], "error", "compaction disabled by test fixture");
      }
      return fakeStream([{ type: "text", text: "Session summary: the user is practicing target switching; next step is a retest." }], "stop");
    }
    return fakeStream([{ type: "text", text: "This is the normal answer after compaction." }], "stop");
  };
}

// History text: ~1900 Chinese chars × 0.7 ≈ 1300 tokens > 1000×80%. The last assistant
// carries a usage of 110 tokens (far below the trigger line), forcing the decision onto the CJK char-estimate fallback layer —
// the same shape as the production incident (usage distorted and underestimated).
const BIG_HISTORY_TEXT =
  "压缩触发测试的历史包袱：这一段中文用于撑起 CJK 感知字符估算，让折叠视图超过小窗口的八成触发线。".repeat(40);

async function seedHistory(threadId: number): Promise<void> {
  const session = await ensureSession(threadId);
  await session.appendMessage({
    role: "user",
    content: [{ type: "text", text: BIG_HISTORY_TEXT }],
    timestamp: Date.now(),
  });
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "Okay, let's continue." }],
    usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 110 },
    stopReason: "stop",
    timestamp: Date.now(),
  });
}

/** Contract assertions for compaction activity frames: phase-shaped events, payload whitelist carries kind/state. */
function assertCompactionEvents(run: NonNullable<ReturnType<typeof getAgentRun>>, expected: string[]): void {
  const events = run.events.filter((event) => event.code.startsWith("compaction_"));
  assert.deepEqual(
    events.map((event) => event.code),
    expected,
    `compaction event codes: ${JSON.stringify(run.events.map((event) => event.code))}`,
  );
  for (const event of events) {
    assert.equal(event.type, "phase");
    const payload = event.payload ?? {};
    assert.equal(payload.kind, "compaction");
    assert.equal(payload.state, event.code.slice("compaction_".length));
    assert.equal(typeof payload.sequence, "number");
  }
}

// ── shouldCompactNow: 80% trigger line ──────────────────────────────────────────

test("shouldCompactNow triggers above 80% of the context window", async () => {
  const { InMemorySessionRepo } = (await loadPiAgent()) as {
    InMemorySessionRepo: new () => { create: () => Promise<any> };
  };

  // 790/1000 = 79%: below the trigger line, no compaction.
  const below = await new InMemorySessionRepo().create();
  await below.appendMessage({ role: "user", content: [{ type: "text", text: "hi" }] });
  await below.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "hello" }],
    usage: { input: 700, output: 50, cacheRead: 40, cacheWrite: 0, totalTokens: 790 },
    stopReason: "stop",
  });
  assert.equal(await shouldCompactNow(below, 1000), false);

  // 810/1000 = 81%: above the trigger line, must compact.
  const above = await new InMemorySessionRepo().create();
  await above.appendMessage({ role: "user", content: [{ type: "text", text: "hi" }] });
  await above.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "hello" }],
    usage: { input: 720, output: 50, cacheRead: 40, cacheWrite: 0, totalTokens: 810 },
    stopReason: "stop",
  });
  assert.equal(await shouldCompactNow(above, 1000), true);
});

test("shouldCompactNow refuses unknown context windows without touching the session", async () => {
  const probes: string[] = [];
  const session = {
    buildContext: async () => {
      probes.push("called");
      return { messages: [] };
    },
  };
  assert.equal(await shouldCompactNow(session, 0), false);
  assert.equal(await shouldCompactNow(session, -5), false);
  assert.deepEqual(probes, []);
});

// ── Compaction activity sequence (agent-runs full path) ────────────────────────────────

test("compaction publishes started→completed activities and the turn succeeds", async () => {
  const threadId = 7601;
  await seedHistory(threadId);
  const created = createAgentRun("compaction-owner", "Let's keep discussing how to practice next", {
    sessionId: threadId,
    streamFn: compactionStreamFn("ok"),
  });
  await waitForTask(created.run_ref);

  const run = getAgentRun("compaction-owner", created.run_ref);
  assert.ok(run);
  assert.equal(run.status, "succeeded", `error: ${JSON.stringify(run.error)}`);
  assertCompactionEvents(run, ["compaction_started", "compaction_completed"]);
  assert.match(run.partial_text ?? "", /normal answer after compaction/);
});

test("compaction failure publishes started→failed and fail-open keeps the dialogue alive", async () => {
  const threadId = 7602;
  await seedHistory(threadId);
  const created = createAgentRun("compaction-owner", "Chat must continue even if compaction fails", {
    sessionId: threadId,
    streamFn: compactionStreamFn("error"),
  });
  await waitForTask(created.run_ref);

  const run = getAgentRun("compaction-owner", created.run_ref);
  assert.ok(run);
  // fail-open: summary failure only persists a failed activity and diagnostic log; the turn still succeeds.
  assert.equal(run.status, "succeeded", `error: ${JSON.stringify(run.error)}`);
  assertCompactionEvents(run, ["compaction_started", "compaction_failed"]);
  assert.match(run.partial_text ?? "", /normal answer after compaction/);
});

// ── Compaction cleanup instructions (2026-10-07 batch): harness.compact carries customInstructions ─
// The summary call prompt must include removal rules (retired scenario name WHJ, internal data-boundary explanations, disclaimer
// statements), to prevent deprecated content from self-reinforcing into future context via compaction summaries (compaction-cleanup.ts).
test("compaction summary call carries the cleanup custom instructions end to end", async () => {
  const threadId = 7603;
  await seedHistory(threadId);
  summaryPrompts.length = 0;
  const created = createAgentRun("compaction-owner", "Compaction with cleanup instructions", {
    sessionId: threadId,
    streamFn: compactionStreamFn("ok"),
  });
  await waitForTask(created.run_ref);

  const run = getAgentRun("compaction-owner", created.run_ref);
  assert.ok(run);
  assert.equal(run.status, "succeeded", `error: ${JSON.stringify(run.error)}`);
  assertCompactionEvents(run, ["compaction_started", "compaction_completed"]);
  assert.ok(summaryPrompts.length > 0, "compaction summary call must have been captured");
  assert.ok(
    summaryPrompts.some((text) => text.includes("Additional focus:") && text.includes("WHJ")),
    "harness.compact must pass the cleanup customInstructions into the summary prompt",
  );
  assert.ok(
    summaryPrompts.some((text) => text.includes("disclaimer") && text.includes("training facts")),
    "cleanup instructions must list the deprecated content classes and the keep-rule",
  );
});
