import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Each run gets a fresh data root so the repo checkout stays clean.
const dataRoot = mkdtempSync(join(tmpdir(), "aiming-cookie-compaction-fallback-test-"));
process.env.DATA_ROOT = dataRoot;

const { registerCompactionFallback } = await import("../src/compaction-fallback.ts");
const { loadPiAgent } = await import("../src/pi-source.ts");
const { shouldCompactNow } = await import("../src/turn.ts");

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

// ── Test scaffolding ────────────────────────────────────────────────────────────

interface HookEvent {
  preparation: Record<string, unknown>;
  signal?: AbortSignal;
  customInstructions?: string;
}

interface SummaryCall {
  promptText: string;
  systemPrompt: string | undefined;
}

/** fake models: completeSimple records the prompt of each summary call; failOnCall specifies
 * which call returns stopReason=error (simulates a mid-chain chunk failure). */
function createSummaryRecorder(replies: string[], failOnCall?: number) {
  const calls: SummaryCall[] = [];
  const models = {
    completeSimple: async (_model: unknown, context: { systemPrompt?: string; messages: unknown[] }) => {
      const index = calls.length;
      const text = (context.messages[0] as { content?: Array<{ type?: string; text?: string }> })
        ?.content?.[0]?.text;
      calls.push({ promptText: typeof text === "string" ? text : "", systemPrompt: context.systemPrompt });
      if (failOnCall !== undefined && index === failOnCall) {
        return { role: "assistant", content: [], stopReason: "error", errorMessage: "boom" };
      }
      return {
        role: "assistant",
        content: [{ type: "text", text: replies[Math.min(index, replies.length - 1)] ?? "Summary" }],
        stopReason: "stop",
        usage: { input: 100 + index, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 110 + index },
      };
    },
  };
  return { models, calls };
}

/** Register the hook and capture the handler; return a directly callable entry point. */
function captureHook(options: {
  models: unknown;
  estimateMessage: (message: unknown) => number;
  thresholdTokens?: number;
  chunkTokens?: number;
  model?: unknown;
  thinkingLevel?: unknown;
}) {
  let handler: ((event: HookEvent) => Promise<{ compaction?: Record<string, unknown> } | undefined>) | undefined;
  registerCompactionFallback(
    {
      on: (type: string, h: typeof handler) => {
        assert.equal(type, "session_before_compact");
        handler = h;
      },
    } as never,
    { model: { id: "fake" }, ...options } as never,
  );
  if (!handler) throw new Error("handler not captured");
  return (event: HookEvent) => handler!(event);
}

const messageOf = (text: string) => ({ role: "user", content: [{ type: "text", text }] });
// Estimator stub: 50 "tokens" per message (content-independent, makes chunk boundaries easy to construct).
const EST_50 = () => 50;

function preparationOf(messages: unknown[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    firstKeptEntryId: "kept-entry-1",
    messagesToSummarize: messages,
    turnPrefixMessages: [],
    isSplitTurn: false,
    tokensBefore: 123_456,
    previousSummary: undefined,
    fileOps: undefined,
    ...overrides,
  };
}

// ── Under threshold: return undefined, use pi's native single-pass summary ──────────────────────────

test("below threshold the hook returns undefined so pi native single-call path stays intact", async () => {
  const { models, calls } = createSummaryRecorder(["Should not be called"]);
  const invoke = captureHook({ models, estimateMessage: EST_50, thresholdTokens: 1_000, chunkTokens: 400 });
  // 4 messages × 50 = 200 ≤ 1000 → undefined
  const result = await invoke({ preparation: preparationOf([messageOf("a"), messageOf("b"), messageOf("c"), messageOf("d")]) });
  assert.equal(result, undefined);
  assert.equal(calls.length, 0);
});

// ── Over threshold: chunked chained summary ──────────────────────────────────────────────────

test("above threshold messages are chunked and summaries chain via previousSummary", async () => {
  const { models, calls } = createSummaryRecorder(["Chunk one summary", "Chunk two summary", "Chunk three summary"]);
  const invoke = captureHook({ models, estimateMessage: EST_50, thresholdTokens: 100, chunkTokens: 110 });
  const result = await invoke({
    preparation: preparationOf([messageOf("m1"), messageOf("m2"), messageOf("m3"), messageOf("m4"), messageOf("m5")]),
  });

  // 5 messages × 50 = 250 > 100 → chunked; 2 per chunk (2×50=100 ≤ 110, 3rd starts a new chunk) → 3 calls
  assert.equal(calls.length, 3);
  // Chunk 1 has no prior context; chunks 2/3 carry the previous chunk summary in the prompt (previousSummary chained UPDATE)
  assert.ok(!calls[0].promptText.includes("Chunk one summary"), "first chunk must not carry a previous summary");
  assert.ok(calls[1].promptText.includes("Chunk one summary"), "second chunk must chain first summary");
  assert.ok(calls[2].promptText.includes("Chunk two summary"), "third chunk must chain second summary");
  // Each chunk prompt contains only that chunk's messages
  assert.ok(calls[0].promptText.includes("m1") && calls[0].promptText.includes("m2"));
  assert.ok(!calls[0].promptText.includes("m3"));
  // CompactResult: last chunk summary is the final output, usage is the sum of three chunks (110+111+112)
  assert.ok(result && result.compaction);
  assert.equal(result.compaction.summary, "Chunk three summary");
  assert.equal((result.compaction.usage as { totalTokens: number }).totalTokens, 333);
  assert.equal(result.compaction.firstKeptEntryId, "kept-entry-1");
  assert.equal(result.compaction.tokensBefore, 123_456);
});

// ── split-turn turnPrefixMessages merged into the chunk chain (fidelity fallback path loses no content) ───

test("split-turn prefix messages are folded into the chunk chain", async () => {
  const { models, calls } = createSummaryRecorder(["Chunk one summary", "Chunk two summary"]);
  const invoke = captureHook({ models, estimateMessage: EST_50, thresholdTokens: 100, chunkTokens: 110 });
  const result = await invoke({
    preparation: preparationOf([messageOf("m1"), messageOf("m2")], {
      turnPrefixMessages: [messageOf("prefix1"), messageOf("prefix2")],
      isSplitTurn: true,
    }),
  });
  // 4 messages × 50 = 200 > 100 → two chunks; prefix messages enter the chain (no content lost)
  assert.equal(calls.length, 2);
  assert.ok(calls[1].promptText.includes("prefix"), "prefix messages must be summarized, not dropped");
  assert.ok(result && result.compaction);
  assert.equal(result.compaction.summary, "Chunk two summary");
});

// ── Mid-chain chunk failure: throws (harness.compact fails as a whole, chat not blocked) ─────────────────

test("a failing chunk rejects the handler so compaction fails loudly", async () => {
  const { models } = createSummaryRecorder(["Chunk one summary", "Chunk two summary"], 1);
  const invoke = captureHook({ models, estimateMessage: EST_50, thresholdTokens: 100, chunkTokens: 110 });
  await assert.rejects(
    invoke({ preparation: preparationOf([messageOf("m1"), messageOf("m2"), messageOf("m3"), messageOf("m4")]) }),
    /Chunked compaction summary failed \(chunk 2\/2\)/,
  );
});

// ── fileOps mirror: append file list tags to the end of summary ────────────────────────────

test("fileOps ledger is mirrored onto the chunked summary", async () => {
  const { models } = createSummaryRecorder(["Final summary"]);
  const invoke = captureHook({
    models,
    estimateMessage: () => 10_000, // A single chunk already exceeds the threshold
    thresholdTokens: 1_000,
    chunkTokens: 50_000,
  });
  const result = await invoke({
    preparation: preparationOf([messageOf("m1")], {
      fileOps: { read: new Set(["a.ts", "b.ts"]), edited: new Set(["c.ts"]) },
    }),
  });
  assert.ok(result && result.compaction);
  const compaction = result.compaction as { summary: string; details: { readFiles: string[]; modifiedFiles: string[] } };
  assert.equal(
    compaction.summary,
    "Final summary\n\n<read-files>\na.ts\nb.ts\n</read-files>\n\n<modified-files>\nc.ts\n</modified-files>",
  );
  assert.deepEqual(compaction.details.readFiles, ["a.ts", "b.ts"]);
  assert.deepEqual(compaction.details.modifiedFiles, ["c.ts"]);
});

// ── Compaction cleanup instructions (2026-10-07 batch): chunked chain summary must carry strip rules ─────────────────
// When the event has no customInstructions (e.g. compaction triggered inside pi), inject cleanup instructions as fallback,
// and every chunk summary prompt must carry them (compaction-cleanup.ts).
test("chunked summaries carry the compaction cleanup instructions when the event has none", async () => {
  const { models, calls } = createSummaryRecorder(["Chunk one summary", "Chunk two summary"]);
  const invoke = captureHook({ models, estimateMessage: EST_50, thresholdTokens: 100, chunkTokens: 110 });
  // 4 messages × 50 = 200 > 100 → two chunks, event has no customInstructions.
  await invoke({
    preparation: preparationOf([messageOf("m1"), messageOf("m2"), messageOf("m3"), messageOf("m4")]),
  });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.ok(call.promptText.includes("Additional focus:"), "summary prompt must carry custom instructions");
    assert.ok(call.promptText.includes("WHJ"), "retired scenario-name keywords must be in the cleanup rules");
    assert.ok(call.promptText.includes("disclaimer"), "disclaimer keywords must be in the cleanup rules");
    assert.ok(call.promptText.includes("training facts"), "the keep-rule must preserve training facts");
  }
});

test("event-provided customInstructions pass through to the summary calls unchanged", async () => {
  const { models, calls } = createSummaryRecorder(["Chunk one summary", "Chunk two summary"]);
  const invoke = captureHook({ models, estimateMessage: EST_50, thresholdTokens: 100, chunkTokens: 110 });
  await invoke({
    preparation: preparationOf([messageOf("m1"), messageOf("m2"), messageOf("m3"), messageOf("m4")]),
    customInstructions: "focus on aim training facts",
  });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.ok(call.promptText.includes("Additional focus: focus on aim training facts"));
  }
});

// ── Single message exceeds chunk limit: in-chunk truncation fallback (industry safeguard) ───────────────────────────

test("a single message larger than one chunk is truncated in-chunk and the chain completes", async () => {
  const { models, calls } = createSummaryRecorder(["Chunk one summary", "Chunk two summary"]);
  // Estimator converts by text characters (English chars/4 convention), close to the real path.
  const textOf = (m: unknown): number => {
    const content = (m as { content?: unknown }).content;
    if (typeof content === "string") return content.length;
    if (Array.isArray(content)) {
      return content.reduce((sum: number, b) => {
        const text = (b as { text?: unknown })?.text;
        return sum + (typeof text === "string" ? text.length : 0);
      }, 0);
    }
    return 0;
  };
  const estimator = (m: unknown) => Math.ceil(textOf(m) / 4);
  const invoke = captureHook({ models, estimateMessage: estimator, thresholdTokens: 100, chunkTokens: 60 });

  // Monster body (880 chars ≈ 220 tokens ≫ 60 per chunk) + one normal message that starts a new chunk.
  const head = "Head content must be kept".repeat(30);
  const tail = "Tail content must be cut off".repeat(100);
  const monster = `${head}${tail}`;
  const normal = messageOf("Normal message continues the chunk chain.".repeat(10));
  const preparation = preparationOf([messageOf(monster), normal]);

  const result = await invoke({ preparation });

  // Truncation in effect: chunk 1 prompt keeps the head, has the truncation marker, excludes the tail.
  assert.equal(calls.length, 2, "truncated monster + next message should form two chunks");
  assert.ok(calls[0].promptText.includes(head.slice(0, 20)), "chunk keeps the head of the oversized message");
  assert.ok(calls[0].promptText.includes("message truncated"), "chunk carries the truncation marker");
  assert.ok(!calls[0].promptText.includes("Tail content"), "chunk must not contain the dropped tail");
  // Chain completes normally: chunk 2 carries the previous summary, final output is the last chunk summary.
  assert.ok(calls[1].promptText.includes("Chunk one summary"), "chain continues after the oversized message");
  assert.ok(calls[1].promptText.includes("Normal message continues the chunk chain"), "next message rides the following chunk");
  assert.ok(result && result.compaction);
  assert.equal(result.compaction.summary, "Chunk two summary");
  // Session data untouched: preparation's original messages are still complete (truncation only happens on the summary prompt copy).
  const original = (preparation.messagesToSummarize[0] as { content: Array<{ text: string }> }).content[0].text;
  assert.equal(original.length, monster.length);
});

// ── Harness-level equivalent oversized session integration: monster session → harness.compact() rescued by chunking ────

test("harness-level monster session compacts via chunked summaries and leaves the folded view small", async () => {
  const { AgentHarness, InMemorySessionRepo } = (await loadPiAgent()) as {
    AgentHarness: new (opts: Record<string, unknown>) => {
      on: (type: string, handler: unknown) => unknown;
      compact: () => Promise<unknown>;
    };
    InMemorySessionRepo: new () => { create: () => Promise<any> };
  };

  // Monster session: 40 pairs × ~11K Chinese chars ≈ 896K chars ≈ 627K tokens (CJK 0.7)
  // — matches the 620K-token shape measured on 0908; last assistant carries sliding-window-era distorted
  // usage (~30K).
  const STALE_WINDOW_USAGE = { input: 30_000, output: 500, cacheRead: 0, cacheWrite: 0, totalTokens: 30_500 };
  const chineseText = "教练对话历史模拟：瞄准训练复盘要兼顾灵敏度、场景识别与转火决策。".repeat(400);
  const session = await new InMemorySessionRepo().create();
  for (let i = 0; i < 40; i++) {
    await session.appendMessage({ role: "user", content: [{ type: "text", text: chineseText }] });
    await session.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: chineseText }],
      usage: STALE_WINDOW_USAGE,
      stopReason: "stop",
    });
  }

  // The fixed check must trigger (old code returned false here → sent everything → 2.5MB+ request body).
  assert.equal(await shouldCompactNow(session, 128_000), true);

  const { models, calls } = createSummaryRecorder(Array.from({ length: 24 }, (_, i) => `Chunk ${i + 1} summary`));
  const fakeModel = { id: "fake-model", maxTokens: 0 };
  const harness = new AgentHarness({ session, models, model: fakeModel, tools: [] });
  // Default params (96K threshold / 48K per chunk); estimator approximates by message count per chunk (7K each) →
  // 80 messages × 7K = 560K → ≥3 chunks.
  registerCompactionFallback(harness as never, { models, model: fakeModel, estimateMessage: () => 7_000 });

  await harness.compact();

  // compaction entry persisted: summary is the last chunk output, usage is the sum of chunks.
  const branch = await session.getBranch();
  const entry = branch[branch.length - 1] as {
    type: string;
    summary: string;
    usage?: { totalTokens: number };
  };
  assert.equal(entry.type, "compaction");
  assert.ok(entry.summary.length > 0);
  assert.ok(calls.length >= 3, `expected >=3 chunk calls, got ${calls.length}`);
  const fullText = 40 * 2 * chineseText.length;
  for (const call of calls) {
    assert.ok(call.promptText.length < fullText / 2, "each chunk prompt must be far smaller than the full history");
  }
  assert.ok((entry.usage?.totalTokens ?? 0) > 0, "compaction entry should carry summed chunk usage");

  // After compaction the folded view falls below threshold: no re-compaction every turn (cache guardrail).
  assert.equal(await shouldCompactNow(session, 128_000), false);
});
