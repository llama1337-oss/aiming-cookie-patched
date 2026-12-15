import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-pi-wiring-"));
process.env.DATA_ROOT = dataRoot;

import { createAgentRun, getAgentRun } from "../src/agent-runs.ts";
import { extractUsage, shouldCompactNow } from "../src/turn.ts";
import { saveProfile } from "../src/provider-store.ts";
import { loadPiAgent, loadPiAi } from "../src/pi-source.ts";
import { waitForTask } from "../src/task-manager.ts";
import { createSidecarServer } from "../src/sidecar-server.ts";
import { streamAssistant } from "./pi-fake-stream.ts";
import { DESKTOP_TEST_TOKEN } from "./desktop-token-env.ts";
import type { StreamFn } from "../src/stream-openai-compatible.ts";

saveProfile({
  kind: "builtin",
  provider_id: "opencode-go",
  model_id: "deepseek-v4-flash",
  credential: { type: "api_key", key: "pi-wiring-test-key" },
});

function request(
  server: http.Server,
  method: string,
  path: string,
  body?: string,
  owner?: string,
): Promise<{ statusCode: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const address = server.address();
    if (!address || typeof address === "string") {
      reject(new Error("server not listening"));
      return;
    }
    const req = http.request(
      {
        host: "127.0.0.1",
        port: address.port,
        method,
        path,
        headers: {
          "x-aiming-cookie-desktop-token": DESKTOP_TEST_TOKEN,
          ...(body || owner
            ? {
                ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}),
                ...(owner ? { "X-User-Id": owner } : {}),
              }
            : undefined),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ statusCode: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : null });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function withServer(run: (server: http.Server) => Promise<void>): Promise<void> {
  const server = createSidecarServer();
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", async () => {
      try {
        await run(server);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        await new Promise<void>((closeResolve) => server.close(() => closeResolve()));
      }
    });
  });
}

// ── Gated fake stream with non-zero usage ────────────────────────────────────────────────

const USAGE = {
  input: 1234,
  output: 567,
  cacheRead: 8,
  cacheWrite: 0,
  totalTokens: 1809,
  cost: { total: 0.0021 },
};

type StreamLike = {
  push(event: unknown): void;
  end(result: unknown): void;
};

type RoundHandle = {
  finish: (text: string) => void;
  contextText: string;
};

function assistantMessage(content: Array<Record<string, unknown>>, stopReason: "stop") {
  return {
    role: "assistant" as const,
    content,
    api: "openai-completions",
    provider: "aiming-cookie-coach-e2e",
    model: "fixture-model",
    usage: USAGE,
    stopReason,
    timestamp: 0,
  };
}

async function makeGatedStreamFn(): Promise<(rounds: RoundHandle[]) => StreamFn> {
  const ai = await loadPiAi();
  const createStream = ai.createAssistantMessageEventStream as unknown as () => StreamLike;
  return (rounds: RoundHandle[]): StreamFn =>
    (_model, context) => {
      const initial = assistantMessage([], "stop");
      let release!: (text: string) => void;
      const released = new Promise<string>((resolve) => {
        release = resolve;
      });
      const stream = createStream();
      void released.then((text) => {
        const final = assistantMessage([{ type: "text", text }], "stop");
        stream.push({ type: "start", partial: initial });
        stream.push({ type: "text_start", contentIndex: 0, partial: initial });
        stream.push({ type: "text_delta", contentIndex: 0, delta: text, partial: final });
        stream.push({ type: "text_end", contentIndex: 0, content: text, partial: final });
        stream.push({ type: "done", reason: "stop", message: final });
        stream.end(final);
      });
      rounds.push({
        finish: (text: string) => {
          release(text);
        },
        contextText: JSON.stringify(context.messages),
      });
      // Held open: nothing is emitted until finish() resolves `released`.
      return Promise.resolve(stream as unknown as ReturnType<StreamFn>);
    };
}

async function waitForRounds(rounds: RoundHandle[], count: number): Promise<void> {
  for (let attempt = 0; attempt < 500 && rounds.length < count; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(rounds.length >= count, `expected ${count} provider rounds, saw ${rounds.length}`);
}

// ── extractUsage (pure function) ──────────────────────────────────────────────────

test("extractUsage maps pi usage fields and normalizes cost object", () => {
  const mapped = extractUsage({
    role: "assistant",
    usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 3, reasoning: 7, totalTokens: 27, cost: { total: 0.5 } },
  });
  assert.deepEqual(mapped, {
    input_tokens: 10,
    output_tokens: 5,
    cache_read_tokens: 2,
    cache_write_tokens: 3,
    reasoning_tokens: 7,
    total_tokens: 27,
    cost: 0.5,
  });
});

test("extractUsage returns null for missing or empty usage", () => {
  assert.equal(extractUsage(null), null);
  assert.equal(extractUsage({ role: "assistant" }), null);
  assert.equal(extractUsage({ role: "assistant", usage: {} }), null);
});

// ── shouldCompactNow (wiring of pi built-in estimation + threshold check) ────────────────────────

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

test("shouldCompactNow follows the last assistant usage against the context window", async () => {
  const { InMemorySessionRepo } = (await loadPiAgent()) as {
    InMemorySessionRepo: new () => { create: () => Promise<any> };
  };

  const big = await new InMemorySessionRepo().create();
  await big.appendMessage({ role: "user", content: [{ type: "text", text: "hi" }] });
  await big.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "hello" }],
    usage: { input: 900_000, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 900_010 },
  });
  assert.equal(await shouldCompactNow(big, 128_000), true);
  assert.equal(await shouldCompactNow(big, 0), false);

  const small = await new InMemorySessionRepo().create();
  await small.appendMessage({ role: "user", content: [{ type: "text", text: "hi" }] });
  await small.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "hello" }],
    usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 110 },
  });
  assert.equal(await shouldCompactNow(small, 128_000), false);
});

// ── 0908 regression lock: first request of an overlong Chinese session with distorted usage must trigger compaction ────────────────
//
// Scenario replica: an old session from the 40-message sliding-window era (2026-08-13~09-24); the last assistant message's
// usage only reflects the request size of the 40-message window at the time (~30K); the JSONL holds the full history.
// Total character count of this case is deliberately chosen in the band where chars/4 is not enough to trigger (400K Chinese chars ->
// naive chars/4 = 100K < 111,616 threshold), locking two layers at once: the old code (usage-only)
// and the naive character fix (chars/4) both return false; only CJK-aware + max can rescue it.
test("shouldCompactNow triggers on stale-usage super-long CJK history (0908 regression lock)", async () => {
  const { InMemorySessionRepo, estimateContextTokens } = (await loadPiAgent()) as {
    InMemorySessionRepo: new () => { create: () => Promise<any> };
    estimateContextTokens: (messages: unknown[]) => { tokens: number };
  };
  const session = await new InMemorySessionRepo().create();

  const STALE_WINDOW_USAGE = { input: 30_000, output: 500, cacheRead: 0, cacheWrite: 0, totalTokens: 30_500 };
  // 10K Chinese chars per message x 40 messages = 400K chars (real ≈0.6 token/char -> ≈240K
  // tokens, exceeding the 128K window; request body at ~5B/token ≈1.2MB — exactly the 413 repro band).
  const chineseText = "教练对话历史模拟：瞄准训练复盘要兼顾灵敏度、场景识别与转火决策。".repeat(400);
  for (let i = 0; i < 40; i++) {
    await session.appendMessage({ role: "user", content: [{ type: "text", text: chineseText }] });
    await session.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: chineseText }],
      usage: STALE_WINDOW_USAGE,
      stopReason: "stop",
    });
  }

  // Precondition proof: pi's usage-based estimate is indeed below the threshold (distorted sliding-window-era number),
  // the old check (usage-only) returns false here -> first request sends the full history directly.
  const context = await session.buildContext();
  const usageEstimate = estimateContextTokens(context.messages);
  assert.ok(usageEstimate.tokens < 111_616, `usage estimate should undershoot: ${usageEstimate.tokens}`);

  // Regression lock: CJK-aware character estimate (400K x 0.7 = 280K) must rescue it.
  assert.equal(await shouldCompactNow(session, 128_000), true);
});

// ── Folding regression lock: after compaction the estimate must be based on the folded view (cache guardrail) ───────────
//
// A naive full-character estimate over getBranch() would always count already-compacted history -> after the first compaction
// re-compaction triggers every turn -> request prefix rewritten every turn, prefix cache fully wasted (0927 cache fix no-go zone).
test("shouldCompactNow estimates on the folded view after compaction (no re-compact loop)", async () => {
  const { InMemorySessionRepo } = (await loadPiAgent()) as {
    InMemorySessionRepo: new () => { create: () => Promise<any> };
  };
  const session = await new InMemorySessionRepo().create();

  // Monster history before compaction (30 messages x ~13K Chinese chars ≈ 390K chars; naive getBranch
  // full-character estimate ≈390K x 0.7 ≈ 273K > threshold — without folding it must false-positive).
  const chineseText = "Historical baggage: this conversation occupied a lot of context before compaction.".repeat(600);
  for (let i = 0; i < 30; i++) {
    await session.appendMessage({ role: "user", content: [{ type: "text", text: chineseText }] });
  }
  // Real compaction entry: firstKeptEntryId points to the last message (entire history compacted).
  const branch = await session.getBranch();
  const lastId = (branch[branch.length - 1] as { id: string }).id;
  await session.appendCompaction("Summary: training review finished, user moved to a new topic.", lastId, 400_000);

  // Append a normal exchange after compaction (post-compaction usage is the real post-fold convention).
  await session.appendMessage({ role: "user", content: [{ type: "text", text: "Let us keep talking about target switching practice." }] });
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "OK, continuing from the conclusion of the previous topic." }],
    usage: { input: 8_000, output: 300, cacheRead: 0, cacheWrite: 0, totalTokens: 8_300 },
    stopReason: "stop",
  });

  // Folded view (summary + kept tail + new conversation) is far below the threshold -> should not compact again.
  // A naive getBranch full estimate (≈390K chars x 0.7 ≈ 273K) would false-positive true here.
  assert.equal(await shouldCompactNow(session, 128_000), false);
});

// ── live: usage surfaced to run state ──────────────────────────────────────────

test("agent run state surfaces provider usage from the final assistant message", async () => {
  const rounds: RoundHandle[] = [];
  const buildStreamFn = await makeGatedStreamFn();

  const run = createAgentRun("wiring-owner-usage", "See how much this turn used", {
    sessionId: 7501,
    streamFn: buildStreamFn(rounds),
  });

  await waitForRounds(rounds, 1);
  rounds[0].finish("Answer body");
  await waitForTask(run.run_ref);

  const done = getAgentRun("wiring-owner-usage", run.run_ref);
  assert.ok(done);
  assert.equal(done.status, "succeeded", `error: ${JSON.stringify(done.error)}`);
  assert.ok(done.usage, "run state must carry usage");
  assert.equal(done.usage?.total_tokens, USAGE.totalTokens);
  assert.equal(done.usage?.input_tokens, USAGE.input);
  assert.equal(done.usage?.cost, USAGE.cost.total);
});

// ── live: next_turn queued as the next round of the same run ────────────────────────────────────

test("POST /v1/agent-runs/:ref/next-turn drains into a same-run follow-on turn", async () => {
  await withServer(async (server) => {
    const rounds: RoundHandle[] = [];
    const buildStreamFn = await makeGatedStreamFn();

    const run = createAgentRun("wiring-owner-nextturn", "Start the first round of discussion", {
      sessionId: 7502,
      streamFn: buildStreamFn(rounds),
    });

    await waitForRounds(rounds, 1);

    const queued = await request(
      server,
      "POST",
      `/v1/agent-runs/${encodeURIComponent(run.run_ref)}/next-turn`,
      JSON.stringify({ text: "Follow-up: expand on the second point right after" }),
      "wiring-owner-nextturn",
    );
    assert.equal(queued.statusCode, 200);
    assert.deepEqual(queued.json, {
      schema_version: "coach_agent_run_steer.v1",
      run_ref: run.run_ref,
      kind: "next_turn",
      queued: true,
    });

    // First round released -> drain loop immediately starts the second round with the same harness (carrying the queued text).
    rounds[0].finish("Round one conclusion");
    await waitForRounds(rounds, 2);
    assert.ok(
      rounds[1].contextText.includes("Follow-up: expand on the second point right after"),
      "next-turn text must lead the follow-on provider round",
    );

    rounds[1].finish("Second round expansion done");
    await waitForTask(run.run_ref);

    const done = getAgentRun("wiring-owner-nextturn", run.run_ref);
    assert.ok(done);
    assert.equal(done.status, "succeeded", `error: ${JSON.stringify(done.error)}`);
  });
});

test("POST /v1/agent-runs/:ref/next-turn answers explicit error codes like steer", async () => {
  await withServer(async (server) => {
    const missing = await request(
      server,
      "POST",
      "/v1/agent-runs/agent_run:does-not-exist/next-turn",
      JSON.stringify({ text: "Late follow-up" }),
    );
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(missing.json, { detail: "Coach agent run is unavailable" });

    const run = createAgentRun("wiring-owner-late", "Finish this round first", {
      sessionId: 7503,
      streamFn: () => streamAssistant([{ type: "text", text: "Done" }], "stop"),
    });
    await waitForTask(run.run_ref);

    const late = await request(
      server,
      "POST",
      `/v1/agent-runs/${encodeURIComponent(run.run_ref)}/next-turn`,
      JSON.stringify({ text: "A message that arrived after the run had already ended" }),
      "wiring-owner-late",
    );
    assert.equal(late.statusCode, 409);
    assert.deepEqual(late.json, { detail: "run_not_steerable" });
  });
});

// ── live: session-level stats endpoint ────────────────────────────────────────────────

test("GET /v1/sessions/:id/stats returns pi session stats; unknown id answers 404", async () => {
  await withServer(async (server) => {
    const created = await request(server, "POST", "/v1/sessions", JSON.stringify({ title: "Stats test" }));
    assert.equal(created.statusCode, 201);
    const sessionId = (created.json as { id: number }).id;

    const stats = await request(server, "GET", `/v1/sessions/${sessionId}/stats`);
    assert.equal(stats.statusCode, 200);
    const body = stats.json as { session_id: number; stats: { messageCount?: unknown } };
    assert.equal(body.session_id, sessionId);
    assert.equal(typeof body.stats.messageCount, "number");

    const missing = await request(server, "GET", "/v1/sessions/999999/stats");
    assert.equal(missing.statusCode, 404);

    const invalid = await request(server, "GET", "/v1/sessions/not-a-number/stats");
    assert.equal(invalid.statusCode, 400);
  });
});
