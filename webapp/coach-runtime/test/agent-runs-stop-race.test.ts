/**
 * Coach stop race behavior regression (formalized from 2026-10-16 system review #2).
 *
 * Contract: stopping before initialization consumes no provider stream and persists no assistant reply; a stop that
 * has not truly finished does not fake a stopped terminal state (stays running + exactly one run_stop_requested event),
 * the same-session concurrency gate does not reopen, and resending is allowed only after real completion; stopping midway keeps the generated partial,
 * with no complete late reply; the stop signal cancels the standalone compaction summary LLM call and after stopping no longer
 * enters prompt/retry; stop completion gives listeners exactly one onDone, and a single listener exception does not
 * break the broadcast.
 *
 * Fully local: turn streams are all in-process fakes; the profile points at a loopback dead port, so any leaked real
 * request immediately surfaces as ECONNREFUSED — zero outbound calls. All waits are bounded to prevent hangs.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-stop-race-"));
process.env.DATA_ROOT = dataRoot;

import {
  createAgentRun,
  getAgentRun,
  stopAgentRun,
  subscribeAgentRun,
  type AgentRunEvent,
} from "../src/agent-runs.ts";
import { isTaskActive } from "../src/task-manager.ts";
import { ensureSession, readSessionMessages } from "../src/session-repo.ts";
import { saveProfile } from "../src/provider-store.ts";
import { loadPiAi } from "../src/pi-source.ts";
import type { StreamFn } from "../src/stream-openai-compatible.ts";

// Small-window custom profile: context_window=1000 → compaction trigger line 800 tokens (used by T6).
// Other cases have tiny history and will not trigger compaction; base_url is unreachable (127.0.0.1:9), so all
// model calls should be intercepted by the injected fake stream; any leaked real request fails to connect immediately and surfaces.
saveProfile({
  kind: "custom_openai_compatible",
  provider_id: "stop-race-fixture",
  provider_name: "Stop Race Fixture",
  base_url: "http://127.0.0.1:9/v1",
  credential: { type: "api_key", key: "stop-race-test-key" },
  model_id: "stop-race-fixture-model",
  context_window: 1000,
  max_tokens: 1024,
});

// ── Test infrastructure ─────────────────────────────────────────────────────────────

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForCond(name: string, cond: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error(`bounded wait exceeded: ${name}`);
    await delay(20);
  }
}

/** Bounded wait for task completion (equivalent to waitForTask but with a timeout, to prevent hangs). */
async function waitForTaskSettled(runRef: string, timeoutMs = 15_000): Promise<void> {
  await waitForCond(`task settled: ${runRef}`, () => !isTaskActive(runRef), timeoutMs);
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type FakeStream = { push(event: unknown): void; end(result: unknown): void };

const createEventStream = ((await loadPiAi()) as {
  createAssistantMessageEventStream: () => FakeStream;
}).createAssistantMessageEventStream;

const FAKE_USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function assistantMessage(
  text: string,
  stopReason: "stop" | "aborted" | "error",
  errorMessage?: string,
) {
  return {
    role: "assistant" as const,
    content: [{ type: "text", text }],
    api: "openai-completions",
    provider: "stop-race-fixture",
    model: "stop-race-fixture-model",
    usage: FAKE_USAGE,
    stopReason,
    ...(errorMessage ? { errorMessage } : {}),
    timestamp: 0,
  };
}

function signalOf(options: unknown): AbortSignal | undefined {
  return (options as { signal?: AbortSignal } | undefined)?.signal;
}

/**
 * Synchronous fake stream with a complete reply: start → text_delta(text) → done(stop).
 * With abortAware=false it fully ignores the cancel signal (builds a pathological provider where “stop cannot finish”).
 */
function fullReplyStreamFn(text: string, abortAware = false): StreamFn {
  return (_model, _context, options) => {
    const stream = createEventStream();
    const signal = signalOf(options);
    queueMicrotask(() => {
      if (abortAware && signal?.aborted) {
        const aborted = assistantMessage("", "aborted", "aborted before start");
        stream.push({ type: "done", reason: "aborted", message: aborted });
        stream.end(aborted);
        return;
      }
      const initial = assistantMessage("", "stop");
      const final = assistantMessage(text, "stop");
      stream.push({ type: "start", partial: initial });
      stream.push({ type: "text_start", contentIndex: 0, partial: initial });
      stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: final });
      stream.push({ type: "text_end", contentIndex: 0, content: text, partial: final });
      stream.push({ type: "done", reason: "stop", message: final });
      stream.end(final);
    });
    return stream;
  };
}

function stopEventCount(events: AgentRunEvent[], code: string): number {
  return events.filter((event) => event.code === code).length;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (b && typeof b === "object" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : ""))
      .join("");
  }
  return "";
}

/** Recursively read message entries from the given thread's session JSONL (the pi repo layout is in subdirectories,
 * file names are `<uuid>_<threadId>.jsonl` or legacy `<threadId>.jsonl`). */
function dumpSessionMessages(threadId: number): Array<{ role: string; text: string; stopReason?: string }> {
  const convDir = join(dataRoot, "conversations");
  let jsonlText = "";
  const dump = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) dump(p);
      else if (entry.name.match(new RegExp(`(?:^|_)${threadId}\\.jsonl$`))) {
        jsonlText += readFileSync(p, "utf8");
      }
    }
  };
  dump(convDir);
  return jsonlText
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as { type?: string; message?: { role?: string; content?: unknown; stopReason?: string } })
    .filter((e) => e.type === "message")
    .map((e) => ({
      role: e.message?.role ?? "?",
      text: extractText(e.message?.content),
      stopReason: e.message?.stopReason,
    }));
}

// ── T1 Stop before initialization ─────────────────────────────────────────────────────

test("stop before initialization: no provider call, no assistant reply lands, resend works after settle", async () => {
  const owner = "stop-race-1";
  const threadId = 4101;
  const gate = deferred();
  let streamStarted = false;
  const gatedStreamFn: StreamFn = (_model, _context, options) => {
    streamStarted = true;
    const stream = createEventStream();
    const signal = signalOf(options);
    void (async () => {
      await gate.promise;
      const final = signal?.aborted
        ? assistantMessage("", "aborted", "aborted by test")
        : assistantMessage("LATE_FULL_REPLY_T1", "stop");
      stream.push({ type: "done", reason: final.stopReason, message: final });
      stream.end(final);
    })();
    return stream;
  };

  try {
    const run1 = createAgentRun(owner, "USER_MESSAGE_ONE", { sessionId: threadId, streamFn: gatedStreamFn });
    // Synchronous stop: lands in the window before harness registration (stopCoachTurn finds nothing to abort).
    await stopAgentRun(owner, run1.run_ref);
    await waitForTaskSettled(run1.run_ref);

    const run = getAgentRun(owner, run1.run_ref);
    assert.ok(run);
    assert.equal(run.status, "stopped", "run must end stopped");
    assert.equal(streamStarted, false, "provider stream must never be consumed after a pre-init stop");
    assert.equal(stopEventCount(run.events, "run_stop_requested"), 1, "exactly one run_stop_requested event");
    assert.equal(stopEventCount(run.events, "run_stopped"), 1, "terminal run_stopped event present");
    assert.equal(stopEventCount(run.events, "run_succeeded"), 0, "no success event on a stopped run");

    const messages = dumpSessionMessages(threadId);
    assert.ok(messages.some((m) => m.role === "user" && m.text === "USER_MESSAGE_ONE"), "user message persists");
    assert.ok(
      !messages.some((m) => m.role === "assistant"),
      "no assistant reply may land for a run stopped before initialization",
    );

    // Resend after completion: the same-session concurrency gate lets it through, and the new turn completes normally.
    const run2 = createAgentRun(owner, "USER_MESSAGE_TWO", {
      sessionId: threadId,
      streamFn: fullReplyStreamFn("REPLY_TWO"),
    });
    await waitForTaskSettled(run2.run_ref);
    const done2 = getAgentRun(owner, run2.run_ref);
    assert.ok(done2);
    assert.equal(done2.status, "succeeded", `resend must succeed, error: ${JSON.stringify(done2.error)}`);
    const visible = await readSessionMessages(threadId);
    assert.deepEqual(
      visible.map((m) => `${m.role}:${m.content}`),
      ["user:USER_MESSAGE_ONE", "user:USER_MESSAGE_TWO", "assistant:REPLY_TWO"],
      "active branch must be user1 → user2 → reply2 with no late reply from run1",
    );
  } finally {
    gate.resolve();
  }
});

// ── T2 Stop midway after registration: keep partial, no complete late reply ─────────────────────

test("registered mid-stream stop keeps the generated partial and never lands a complete late reply", async () => {
  const owner = "stop-race-2";
  const threadId = 4102;
  const partialText = "PARTIAL_KEPT_T2";
  // Abort-aware fake stream: emits partial first, and on abort finishes with aborted + the generated text
  // (real provider abort semantics); the complete ending is never generated.
  const midStreamFn: StreamFn = (_model, _context, options) => {
    const stream = createEventStream();
    const signal = signalOf(options);
    queueMicrotask(() => {
      const initial = assistantMessage("", "stop");
      const partial = assistantMessage(partialText, "stop");
      stream.push({ type: "start", partial: initial });
      stream.push({ type: "text_start", contentIndex: 0, partial: initial });
      stream.push({ type: "text_delta", contentIndex: 0, delta: partialText, partial });
      const finishAborted = () => {
        const final = assistantMessage(partialText, "aborted");
        stream.push({ type: "done", reason: "aborted", message: final });
        stream.end(final);
      };
      if (signal?.aborted) finishAborted();
      else signal?.addEventListener("abort", finishAborted, { once: true });
    });
    return stream;
  };

  const run = createAgentRun(owner, "USER_MESSAGE_MID", { sessionId: threadId, streamFn: midStreamFn });
  await waitForCond("partial streamed", () => (getAgentRun(owner, run.run_ref)?.partial_text ?? "").includes(partialText));

  await stopAgentRun(owner, run.run_ref);
  await waitForTaskSettled(run.run_ref);

  const done = getAgentRun(owner, run.run_ref);
  assert.ok(done);
  assert.equal(done.status, "stopped");
  assert.ok(
    (done.partial_text ?? "").includes(partialText),
    "already generated partial must be preserved in run state",
  );
  assert.equal(stopEventCount(done.events, "run_stop_requested"), 1);
  assert.equal(stopEventCount(done.events, "run_stopped"), 1);
  assert.equal(stopEventCount(done.events, "run_succeeded"), 0);

  const assistantEntries = dumpSessionMessages(threadId).filter((m) => m.role === "assistant");
  assert.deepEqual(
    assistantEntries.map((m) => m.text),
    [partialText],
    "session JSONL must hold exactly the generated partial — never a complete late reply",
  );
});

// ── T3 Stop cannot finish: no faked terminal state, concurrency gate does not reopen (repro L1 formalized) ────────

test("stop that cannot finalize keeps status running, keeps the session gate closed, and allows resend only after settle", async () => {
  const owner = "stop-race-3";
  const threadId = 4103;
  const gate = deferred();
  let streamStarted = false;
  // Pathological provider: ignores the cancel signal and hangs on the gate; after the gate is released it keeps pushing text_delta
  // up to the complete text and then done (late delta + late done shapes, building the exact shape where
  // the truncation guard fails if lastRawPartialText advances with late deltas).
  const stubbornStreamFn: StreamFn = () => {
    streamStarted = true;
    const stream = createEventStream();
    void (async () => {
      const initial = assistantMessage("", "stop");
      const partial = assistantMessage("PARTIAL_L3", "stop");
      stream.push({ type: "start", partial: initial });
      stream.push({ type: "text_start", contentIndex: 0, partial: initial });
      stream.push({ type: "text_delta", contentIndex: 0, delta: "PARTIAL_L3", partial });
      await gate.promise;
      const fullText = "REPLY_OF_STOPPED_RUN_L3";
      stream.push({
        type: "text_delta",
        contentIndex: 0,
        delta: fullText.slice("PARTIAL_L3".length, 18),
        partial: assistantMessage(fullText.slice(0, 18), "stop"),
      });
      stream.push({
        type: "text_delta",
        contentIndex: 0,
        delta: fullText.slice(18),
        partial: assistantMessage(fullText, "stop"),
      });
      const final = assistantMessage(fullText, "stop");
      stream.push({ type: "done", reason: "stop", message: final });
      stream.end(final);
    })();
    return stream;
  };

  try {
    const run1 = createAgentRun(owner, "USER_MESSAGE_L3", { sessionId: threadId, streamFn: stubbornStreamFn });
    await waitForCond("run1 streaming", () => streamStarted && (getAgentRun(owner, run1.run_ref)?.partial_text ?? "").includes("PARTIAL_L3"));

    const stopped = await stopAgentRun(owner, run1.run_ref);
    assert.ok(stopped);
    assert.equal(stopped.status, "running", "stop must NOT fake a stopped terminal while the turn task is still live");
    assert.equal(stopEventCount(stopped.events, "run_stop_requested"), 1, "exactly one stop_requested event");
    assert.equal(isTaskActive(run1.run_ref), true, "turn task must still be live");
    assert.equal(stopped.finished_at, null, "no finished_at may be written before real settlement");

    assert.throws(
      () => createAgentRun(owner, "USER_MESSAGE_L3_B", { sessionId: threadId, streamFn: fullReplyStreamFn("REPLY_B") }),
      (error: unknown) => error instanceof Error && (error as { code?: string }).code === "session_busy",
      "second same-session send must be rejected while the stopped-but-live turn holds the session",
    );

    // Resending is allowed only after real completion.
    gate.resolve();
    await waitForTaskSettled(run1.run_ref);
    const settled = getAgentRun(owner, run1.run_ref);
    assert.ok(settled);
    assert.equal(settled.status, "stopped", "run settles stopped once the turn task actually ends");
    assert.ok(
      (settled.partial_text ?? "").includes("PARTIAL_L3"),
      "the partial the user saw stays in run state",
    );
    // Persistence boundary: the late complete text (including late delta advances) must not enter the session; what is persisted must be
    // the partial frozen before the stop, with stopReason marked aborted (not keeping the late done's
    // stop normal terminal state).
    const jsonlAfter = dumpSessionMessages(threadId).filter((m) => m.role === "assistant");
    assert.deepEqual(
      jsonlAfter.map((m) => ({ text: m.text, stopReason: m.stopReason })),
      [{ text: "PARTIAL_L3", stopReason: "aborted" }],
      "session must hold only the frozen pre-stop partial, marked aborted — never the late full reply",
    );

    const run2 = createAgentRun(owner, "USER_MESSAGE_L3_C", {
      sessionId: threadId,
      streamFn: fullReplyStreamFn("REPLY_L3_C"),
    });
    await waitForTaskSettled(run2.run_ref);
    const done2 = getAgentRun(owner, run2.run_ref);
    assert.ok(done2);
    assert.equal(done2.status, "succeeded", `resend after settle must succeed, error: ${JSON.stringify(done2.error)}`);
    const visible = await readSessionMessages(threadId);
    assert.ok(
      !visible.some((m) => m.role === "assistant" && m.content.includes("REPLY_OF_STOPPED_RUN_L3")),
      "stopped run's complete reply must never appear in the active branch",
    );
  } finally {
    gate.resolve();
  }
});

// ── T5 Listener cleanup on stop completion and exactly one onDone ──────────────────────────

test("stop finalization notifies listeners once, survives a throwing listener, and late subscribers get the terminal snapshot", async () => {
  const owner = "stop-race-5";
  const threadId = 4105;
  const partialText = "PARTIAL_T5";
  const midStreamFn: StreamFn = (_model, _context, options) => {
    const stream = createEventStream();
    const signal = signalOf(options);
    queueMicrotask(() => {
      const initial = assistantMessage("", "stop");
      const partial = assistantMessage(partialText, "stop");
      stream.push({ type: "start", partial: initial });
      stream.push({ type: "text_delta", contentIndex: 0, delta: partialText, partial });
      const finishAborted = () => {
        const final = assistantMessage(partialText, "aborted");
        stream.push({ type: "done", reason: "aborted", message: final });
        stream.end(final);
      };
      if (signal?.aborted) finishAborted();
      else signal?.addEventListener("abort", finishAborted, { once: true });
    });
    return stream;
  };

  const run = createAgentRun(owner, "USER_MESSAGE_T5", { sessionId: threadId, streamFn: midStreamFn });
  const doneA: Array<unknown> = [];
  const doneB: Array<unknown> = [];
  // Listener A throws in onActivity: must not break the broadcast, nor affect the exactly-once onDone.
  const unsubscribeA = subscribeAgentRun(owner, run.run_ref, {
    onActivity: () => {
      throw new Error("listener boom");
    },
    onDone: (state) => doneA.push(state.status),
  });
  const unsubscribeB = subscribeAgentRun(owner, run.run_ref, { onDone: (state) => doneB.push(state.status) });
  assert.ok(unsubscribeA);
  assert.ok(unsubscribeB);

  await waitForCond("partial streamed", () => (getAgentRun(owner, run.run_ref)?.partial_text ?? "").includes(partialText));
  await stopAgentRun(owner, run.run_ref);
  await waitForTaskSettled(run.run_ref);
  await delay(20);

  assert.deepEqual(doneA, ["stopped"], "throwing listener must still receive exactly one onDone");
  assert.deepEqual(doneB, ["stopped"], "healthy listener must receive exactly one onDone");

  // Subscribe after completion: immediately (deferred) receives the terminal snapshot, without keeping a persistent subscription.
  let lateDone: string | null = null;
  const unsubscribeLate = subscribeAgentRun(owner, run.run_ref, { onDone: (state) => { lateDone = state.status; } });
  assert.ok(unsubscribeLate);
  await delay(20);
  assert.equal(lateDone, "stopped");
  unsubscribeLate();
  unsubscribeA();
  unsubscribeB();
});

// ── T6 Stop during compaction: summary call is truly canceled, does not enter prompt ─────────────────

const SUMMARY_SYSTEM_MARKER = "context summarization assistant";

test("stop during compaction cancels the summary LLM call and the turn stops without prompting", async () => {
  const owner = "stop-race-6";
  const threadId = 4106;
  // History text exceeds the 1000×80% trigger line (same convention as turn-compaction-activity).
  const bigHistoryText =
    "压缩触发测试的历史包袱：这一段中文用于撑起 CJK 感知字符估算，让折叠视图超过小窗口的八成触发线。".repeat(40);
  const session = await ensureSession(threadId);
  await session.appendMessage({
    role: "user",
    content: [{ type: "text", text: bigHistoryText }],
    timestamp: Date.now(),
  });
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "Okay, let's continue." }],
    usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 110 },
    stopReason: "stop",
    timestamp: Date.now(),
  });

  let summaryCalls = 0;
  let normalPromptCalls = 0;
  const compactionAwareStreamFn: StreamFn = (_model, context, options) => {
    const systemPrompt = (context as { systemPrompt?: unknown } | null)?.systemPrompt;
    const stream = createEventStream();
    const signal = signalOf(options);
    if (typeof systemPrompt === "string" && systemPrompt.includes(SUMMARY_SYSTEM_MARKER)) {
      summaryCalls += 1;
      queueMicrotask(() => {
        const initial = assistantMessage("", "error");
        stream.push({ type: "start", partial: initial });
        // The summary call only finishes when it receives the injected stop signal: pi compact's standalone LLM request
        // must be truly canceled with stop (fetch-level abort injection), otherwise the test's bounded wait times out.
        const finishAborted = () => {
          const final = assistantMessage("", "error", "summary aborted by stop-race test");
          stream.push({ type: "done", reason: "error", message: final });
          stream.end(final);
        };
        if (signal?.aborted) finishAborted();
        else signal?.addEventListener("abort", finishAborted, { once: true });
      });
      return stream;
    }
    normalPromptCalls += 1;
    queueMicrotask(() => {
      const final = assistantMessage("COMPACTION_RACE_REPLY", "stop");
      stream.push({ type: "done", reason: "stop", message: final });
      stream.end(final);
    });
    return stream;
  };

  const run = createAgentRun(owner, "USER_MESSAGE_T6", { sessionId: threadId, streamFn: compactionAwareStreamFn });
  await waitForCond("compaction started", () =>
    (getAgentRun(owner, run.run_ref)?.events ?? []).some((event) => event.code === "compaction_started"));

  const stopped = await stopAgentRun(owner, run.run_ref);
  await waitForTaskSettled(run.run_ref);

  const done = getAgentRun(owner, run.run_ref);
  assert.ok(done);
  assert.equal(done.status, "stopped");
  assert.equal(stopEventCount(done.events, "run_stop_requested"), 1, "exactly one stop_requested event (old code: none)");
  assert.deepEqual(
    done.events.filter((event) => event.code.startsWith("compaction_")).map((event) => event.code),
    ["compaction_started"],
    "compaction started then was cancelled via the injected signal (failed activity is deterministically suppressed by the abort guard on activity broadcast; the fail-open skip still logs)",
  );
  assert.equal(normalPromptCalls, 0, "turn must never prompt after a stop during compaction");
  assert.equal(stopEventCount(done.events, "run_succeeded"), 0);
  assert.ok(
    !dumpSessionMessages(threadId).some((m) => m.role === "assistant" && m.text.includes("COMPACTION_RACE_REPLY")),
    "no complete reply may land for a run stopped during compaction",
  );
  assert.equal(summaryCalls, 1, "summary call must have been made exactly once before cancellation");
});
