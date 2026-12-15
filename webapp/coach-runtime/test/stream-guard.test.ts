// Streaming repetition circuit breaker (stream guard, 2026-10 █ in-the-wild case) + authoritative FFFD input rejection.
// Locks down coach-runtime behavior for both defense layers:
// 1. Output side: full-replace text with a run of █ ≥200 → breaker aborts (fire-and-forget, same as
//    the user-stop path) → exactly one lower-tier retry on the same harness (nudge not persisted to history); final presentation
//    is never "stopped" (prevents “engine interruption misreported as user stop”, same failure shape as the 2026-10-12 restart
//    incident); thinking level restored after retry; [stream-guard] diagnostic line written to
//    coach-error.log; run events include stream_guard_retried.
// 2. A second trip does not loop: corrupted_stream is a retryable failure, partial carries back the █ text.
// 3. kill-switch: AIMING_COOKIE_STREAM_GUARD=0 disables detection entirely.
// 4. No false positives: legitimate █ under 200 (progress bars) pass through unchanged, no retry.
// 5. Input side: U+FFFD ≥2 → createAgentRun / steerAgentRun reject consistently
//    (invalid_encoding); a single FFFD is allowed.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-stream-guard-"));
process.env.DATA_ROOT = dataRoot;

import { AgentRunError, createAgentRun, getAgentRun, steerAgentRun } from "../src/agent-runs.ts";
import { openSession, readSessionMessages } from "../src/session-repo.ts";
import { saveProfile } from "../src/provider-store.ts";
import { waitForTask } from "../src/task-manager.ts";
import { streamAssistant } from "./pi-fake-stream.ts";
import type { StreamFn } from "../src/stream-openai-compatible.ts";

saveProfile({
  kind: "builtin",
  provider_id: "opencode-go",
  model_id: "deepseek-v4-flash",
  credential: { type: "api_key", key: "stream-guard-test-key" },
});

const BLOCK_RUN = "█".repeat(250);
const SAFE_BAR = "█".repeat(80);

const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * Fake stream that emits start/text_start/text_delta(█) then hangs without finishing: text_delta trips
 * the breaker → harness.abort() synchronously sets signal → the hung next() rejects with AbortError →
 * pi agent-loop goes through emitRunFailure(aborted=true), prompt() resolves an empty message with
 * stopReason="aborted" — exactly the shape the breaker branch must take over (instead of misreporting stopped)
 * from.
 */
function hangingBlockStream(signal: AbortSignal | undefined, blockText: string): unknown {
  const final = {
    role: "assistant" as const,
    content: [{ type: "text", text: blockText }],
    api: "openai-completions",
    provider: "aiming-cookie-coach-e2e",
    model: "fixture-model",
    usage: EMPTY_USAGE,
    stopReason: "stop" as const,
    timestamp: 0,
  };
  const initial = { ...final, content: [] as unknown[] };
  const events = [
    { type: "start", partial: initial },
    { type: "text_start", contentIndex: 0, partial: initial },
    { type: "text_delta", contentIndex: 0, delta: blockText, partial: final },
  ];
  let index = 0;
  return {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<unknown>> {
          if (index < events.length) {
            return Promise.resolve({ value: events[index++]!, done: false });
          }
          return new Promise((_resolve, reject) => {
            const abortError = () =>
              reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }));
            if (signal?.aborted) {
              abortError();
              return;
            }
            signal?.addEventListener("abort", abortError, { once: true });
          });
        },
      };
    },
  };
}

function reasoningOf(options: unknown): string | undefined {
  return (options as { reasoning?: string } | undefined)?.reasoning;
}

function signalOf(options: unknown): AbortSignal | undefined {
  return (options as { signal?: AbortSignal } | undefined)?.signal;
}

test("stream guard aborts a degenerate █ stream and retries exactly once with degraded thinking", async () => {
  rmSync(join(dataRoot, "coach-error.log"), { force: true });
  const reasonings: Array<string | undefined> = [];
  const streamFn: StreamFn = async (_model, _context, options) => {
    reasonings.push(reasoningOf(options));
    if (reasonings.length === 1) return hangingBlockStream(signalOf(options), BLOCK_RUN);
    return streamAssistant([{ type: "text", text: "Full answer after retry." }], "stop");
  };

  const created = createAgentRun("stream-guard-owner", "Tell me about the hit rate this run", { sessionId: 8101, streamFn });
  await waitForTask(created.run_ref);

  const run = getAgentRun("stream-guard-owner", created.run_ref);
  assert.ok(run);
  // Exactly one retry: provider called exactly twice; retry request thinking tier drops one level from high to medium.
  assert.equal(reasonings.length, 2, `exactly one retry, got ${reasonings.length} provider calls`);
  assert.equal(reasonings[0], "high");
  assert.equal(reasonings[1], "medium");

  // Key regression: the breaker path's final presentation is never “user stopped”.
  assert.equal(run.status, "succeeded", `retry should succeed, error: ${JSON.stringify(run.error)}`);
  assert.notEqual(run.error?.code, "stopped");
  assert.ok(
    run.events.every((event) => event.code !== "stopped"),
    `no stopped event expected: ${JSON.stringify(run.events.map((event) => event.code))}`,
  );
  assert.match(run.partial_text ?? "", /Full answer after retry/);
  assert.ok(!(run.partial_text ?? "").includes("Generation stopped"));

  // thinking level restored: session records medium (lower-tier retry) then high (restore).
  const session = await openSession(8101);
  assert.ok(session);
  const entries = (await session.getBranch()) as Array<{ type?: string; thinkingLevel?: string }>;
  const levelChanges = entries
    .filter((entry) => entry.type === "thinking_level_change")
    .map((entry) => entry.thinkingLevel);
  assert.deepEqual(levelChanges, ["medium", "high"]);

  // Diagnostic line written to coach-error.log (machine-readable: run / max_run / action).
  assert.ok(existsSync(join(dataRoot, "coach-error.log")), "coach-error.log must exist after a breaker trip");
  const log = readFileSync(join(dataRoot, "coach-error.log"), "utf8");
  assert.match(log, /\[stream-guard\] run=\S+ max_run=250 action=abort_retry_degraded/);

  // run events include stream_guard_retried (phase event, with user-visible progress copy).
  const guardEvent = run.events.find((event) => event.code === "stream_guard_retried");
  assert.ok(
    guardEvent,
    `stream_guard_retried event expected: ${JSON.stringify(run.events.map((event) => event.code))}`,
  );
  assert.equal(guardEvent.type, "phase");
  assert.equal(
    (guardEvent.payload as { message?: string } | null)?.message,
    "Abnormal output detected, automatically retrying at a lower tier",
  );

  // nudge not persisted to session history; the retried reply is persisted.
  const messages = await readSessionMessages(8101);
  assert.equal(
    messages.filter((message) =>
      message.role === "user" && String(message.content).includes("abnormal garbled characters")
    ).length,
    0,
    `nudge must not be persisted: ${JSON.stringify(messages.map((message) => [message.role, String(message.content).slice(0, 40)]))}`,
  );
  assert.ok(
    messages.some((message) => message.role === "assistant" && String(message.content).includes("Full answer after retry")),
    "assistant retry reply should be persisted",
  );
});

test("a second breaker trip during the retry fails with corrupted_stream instead of looping", async () => {
  rmSync(join(dataRoot, "coach-error.log"), { force: true });
  let calls = 0;
  const streamFn: StreamFn = async (_model, _context, options) => {
    calls += 1;
    return hangingBlockStream(signalOf(options), BLOCK_RUN);
  };

  const created = createAgentRun("stream-guard-owner", "Another round, still garbled", { sessionId: 8102, streamFn });
  await waitForTask(created.run_ref);

  const run = getAgentRun("stream-guard-owner", created.run_ref);
  assert.ok(run);
  assert.equal(calls, 2, `exactly one retry, no loop, got ${calls} provider calls`);
  assert.equal(run.status, "failed");
  assert.notEqual(run.error?.code, "stopped");
  assert.equal(run.error?.code, "corrupted_stream");
  assert.equal(run.error?.retryable, true);
  // domain classification matrix: corrupted_stream is model output degradation, classified as model (not network/storage).
  assert.equal(run.error?.domain, "model");
  assert.ok(
    (run.partial_text ?? "").includes("█".repeat(200)),
    `partial must carry the █ text: ${JSON.stringify((run.partial_text ?? "").slice(0, 60))}`,
  );
});

test("AIMING_COOKIE_STREAM_GUARD=0 disables the breaker entirely", async () => {
  process.env.AIMING_COOKIE_STREAM_GUARD = "0";
  try {
    let calls = 0;
    const streamFn: StreamFn = async () => {
      calls += 1;
      return streamAssistant([{ type: "text", text: `Progress: ${BLOCK_RUN}` }], "stop");
    };
    const created = createAgentRun("stream-guard-owner", "Disable the breaker and retry", { sessionId: 8103, streamFn });
    await waitForTask(created.run_ref);
    const run = getAgentRun("stream-guard-owner", created.run_ref);
    assert.ok(run);
    assert.equal(calls, 1, `no retry when the kill switch is on, got ${calls} provider calls`);
    assert.equal(run.status, "succeeded");
    assert.ok(run.events.every((event) => event.code !== "stream_guard_retried"));
  } finally {
    delete process.env.AIMING_COOKIE_STREAM_GUARD;
  }
});

test("legal █ runs under the threshold pass through untouched", async () => {
  let calls = 0;
  const bar = `Hit rate progress bar this run: ${SAFE_BAR} 62%`;
  const streamFn: StreamFn = async () => {
    calls += 1;
    return streamAssistant([{ type: "text", text: bar }], "stop");
  };
  const created = createAgentRun("stream-guard-owner", "Show the progress bar", { sessionId: 8104, streamFn });
  await waitForTask(created.run_ref);
  const run = getAgentRun("stream-guard-owner", created.run_ref);
  assert.ok(run);
  assert.equal(calls, 1, `no retry for a legal bar, got ${calls} provider calls`);
  assert.equal(run.status, "succeeded");
  assert.ok((run.partial_text ?? "").includes(SAFE_BAR), "the bar must survive verbatim");
  assert.ok(run.events.every((event) => event.code !== "stream_guard_retried"));
});

test("FFFD input guard: two or more replacement chars rejected at create and steer, one passes", async () => {
  // create: ≥2 rejected (invalid_encoding, thrown synchronously like invalid_text).
  assert.throws(
    () => createAgentRun("fffd-owner", "A fine sentence\uFFFD\uFFFD", { sessionId: 8201 }),
    (error: unknown) => error instanceof AgentRunError && error.code === "invalid_encoding",
  );
  assert.throws(
    () => createAgentRun("fffd-owner", "Bad\uFFFD input\uFFFD text", { sessionId: 8202 }),
    (error: unknown) => error instanceof AgentRunError && error.code === "invalid_encoding",
  );

  // create: a single FFFD is allowed.
  const passing = createAgentRun("fffd-owner", "Contains one\uFFFD character but otherwise normal", {
    sessionId: 8203,
    streamFn: () => streamAssistant([{ type: "text", text: "OK." }], "stop"),
  });
  await waitForTask(passing.run_ref);
  const passingRun = getAgentRun("fffd-owner", passing.run_ref);
  assert.ok(passingRun);
  assert.equal(passingRun.status, "succeeded");

  // steer: same criterion (gated stream pins run in running state, harness alive).
  const rounds: Array<{ finish: (text: string) => void }> = [];
  const gated: StreamFn = (_model, _context) => {
    let release!: (text: string) => void;
    const released = new Promise<string>((resolve) => {
      release = resolve;
    });
    rounds.push({ finish: release });
    return released.then((text) => streamAssistant([{ type: "text", text }], "stop"));
  };
  const running = createAgentRun("fffd-owner", "Start answering first", { sessionId: 8204, streamFn: gated });
  for (let attempt = 0; attempt < 500 && rounds.length < 1; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(rounds.length >= 1, "first provider round should be pinned open");

  await assert.rejects(
    () => steerAgentRun("fffd-owner", running.run_ref, { kind: "steer", text: "Steer\uFFFD\uFFFD" }),
    (error: unknown) => error instanceof AgentRunError && error.code === "invalid_encoding",
  );
  // steer with a single FFFD is allowed (reaches harness queue).
  assert.deepEqual(
    await steerAgentRun("fffd-owner", running.run_ref, { kind: "steer", text: "Single\uFFFD allowed" }),
    { queued: true },
  );

  // Drain all gates so the run reaches a terminal state (the steer message starts another round).
  for (let index = 0, guard = 0; guard < 10; guard += 1) {
    if (index >= rounds.length) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (index >= rounds.length) break;
    rounds[index]!.finish("Continued content");
    index += 1;
  }
  await waitForTask(running.run_ref);
});
