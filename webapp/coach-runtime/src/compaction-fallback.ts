import { loadPiAgent } from "./pi-source.ts";
import { COMPACTION_CLEANUP_CUSTOM_INSTRUCTIONS } from "./compaction-cleanup.ts";

/**
 * Chunked summarization fallback for monster-session compaction (incident 1002 fix, commit B).
 *
 * Background: pi's compact() serializes the history to compact into a **single** LLM summary call.
 * Once the trigger fix (turn.ts shouldCompactNow) restored the compaction decision, sessions left over
 * from the sliding-window era at ~620K tokens hit their first compaction with a serialized prompt
 * far beyond the same model's window (128K) → summary call 400 → compaction fails → full history resent → user stuck in a loop.
 *
 * Mechanism: pi 0.83's session_before_compact hook allows taking over before the harness issues the native
 * summary call (SessionBeforeCompactResult.compaction, the provided branch of agent-harness
 * compact()). When the total to compact exceeds a safety threshold, this module splits the
 * history at message boundaries and calls pi's own generateSummaryWithUsage per chunk (natively
 * supports previousSummary chained UPDATE); the final output is the final summary. Below the threshold it returns
 * undefined, behaving exactly like pi's native single call.
 *
 * Faithfully mirrors the output shape of native compact(): the summary ends with read/modified file
 * list tags, and CompactResult carries usage (accounting = real consumption) and details (so the file ledger for later
 * compactions is not broken). split-turn's turnPrefixMessages are merged into the chained chunks;
 * the native dedicated Turn Context section cannot survive in over-window cases (generateTurnPrefixSummary
 * is not exported from pi-agent-core), so merging into the chain is an acceptable fidelity downgrade.
 */

/** Summary call retries (same as the compaction retry built by the turn.ts harness, audit #19). */
const SUMMARY_RETRY = { enabled: true, maxRetries: 2, baseDelayMs: 1_000 };

/** Chunking is used only when the single-chunk estimate (tokens) exceeds this; otherwise undefined → pi native single summary.
 * 96K + 20K keepRecent + summary prompt still leaves headroom within a 128K window. */
const DEFAULT_THRESHOLD_TOKENS = 96_000;
/** Target estimate per chunk (tokens): serialized content + system prompt + previousSummary chain
 * (the previous chunk's summary goes into the next chunk's prompt) stays well under the 128K window. */
const DEFAULT_CHUNK_TOKENS = 48_000;

export interface CompactionFallbackOptions {
  /** pi Models instance; summary calls go through models.completeSimple (tests inject a fake here). */
  models: unknown;
  /** pi Model (same model as the chat, mirroring native compact behavior). */
  model: unknown;
  thinkingLevel?: unknown;
  /** Per-message token estimate (CJK-aware implementation from turn.ts); injectable in tests. */
  estimateMessage: (message: unknown) => number;
  thresholdTokens?: number;
  chunkTokens?: number;
}

/** Partial shape of pi CompactionPreparation (carried by the hook event). */
interface PreparationLike {
  firstKeptEntryId: string;
  messagesToSummarize: unknown[];
  turnPrefixMessages: unknown[];
  isSplitTurn?: boolean;
  tokensBefore: number;
  previousSummary?: string;
  retainedTail?: unknown[];
  fileOps?: { read?: Set<string>; written?: Set<string>; edited?: Set<string> };
}

/** Partial shape of pi Usage (for aggregating per-chunk usage). */
interface UsageLike {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWrite1h?: number;
  reasoning?: number;
  totalTokens: number;
  cost: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function usageOf(value: unknown): UsageLike {
  const raw = (value ?? {}) as Record<string, unknown>;
  const cost = (raw.cost ?? {}) as Record<string, unknown>;
  return {
    input: num(raw.input),
    output: num(raw.output),
    cacheRead: num(raw.cacheRead),
    cacheWrite: num(raw.cacheWrite),
    totalTokens: num(raw.totalTokens),
    cost: {
      input: num(cost.input),
      output: num(cost.output),
      cacheRead: num(cost.cacheRead),
      cacheWrite: num(cost.cacheWrite),
      total: num(cost.total),
    },
  };
}

function addUsage(first: UsageLike, second: UsageLike): UsageLike {
  const sum: UsageLike = {
    input: first.input + second.input,
    output: first.output + second.output,
    cacheRead: first.cacheRead + second.cacheRead,
    cacheWrite: first.cacheWrite + second.cacheWrite,
    totalTokens: first.totalTokens + second.totalTokens,
    cost: {
      input: first.cost.input + second.cost.input,
      output: first.cost.output + second.cost.output,
      cacheRead: first.cost.cacheRead + second.cost.cacheRead,
      cacheWrite: first.cost.cacheWrite + second.cost.cacheWrite,
      total: first.cost.total + second.cost.total,
    },
  };
  if (first.cacheWrite1h !== undefined || second.cacheWrite1h !== undefined) {
    sum.cacheWrite1h = num(first.cacheWrite1h) + num(second.cacheWrite1h);
  }
  if (first.reasoning !== undefined || second.reasoning !== undefined) {
    sum.reasoning = num(first.reasoning) + num(second.reasoning);
  }
  return sum;
}

/** Mirrors pi computeFileLists: written ∪ edited is modified; read minus those. */
function computeFileLists(fileOps: PreparationLike["fileOps"]): { readFiles: string[]; modifiedFiles: string[] } {
  const modified = new Set([...(fileOps?.edited ?? []), ...(fileOps?.written ?? [])]);
  const readFiles = [...(fileOps?.read ?? [])].filter((f) => !modified.has(f)).sort();
  return { readFiles, modifiedFiles: [...modified].sort() };
}

/** Mirrors pi formatFileOperations output format (ledger compatibility for later compactions). */
function formatFileOperations(readFiles: string[], modifiedFiles: string[]): string {
  const sections: string[] = [];
  if (readFiles.length > 0) sections.push(`<read-files>\n${readFiles.join("\n")}\n</read-files>`);
  if (modifiedFiles.length > 0) sections.push(`<modified-files>\n${modifiedFiles.join("\n")}\n</modified-files>`);
  if (sections.length === 0) return "";
  return `\n\n${sections.join("\n\n")}`;
}

/** Worst-case conversion factor for in-chunk truncation: all-CJK text is ~0.7 token per char, so the char budget
 * is computed once from this (chunkTokens / 0.7), avoiding iterations where truncation still overflows the chunk. */
const CJK_WORST_TOKENS_PER_CHAR = 0.7;

function truncationMarker(cutChars: number): string {
  return `\n\n[... message truncated: ~${cutChars} chars cut for compaction chunk]`;
}

/**
 * In-chunk truncation fallback when a single message alone exceeds the chunk limit (industry-standard defense: Aider/
 * OpenHands/Letta/pi all truncate oversized messages within their chunk, keeping the head and marking it,
 * rather than dropping the whole chunk). pi's serializeConversation already truncates toolResult at 2000 chars,
 * so this only handles oversized user/assistant typed text: only text/thinking content is truncated,
 * non-text blocks like image/toolCall are kept as-is; what is truncated is the copy used for the summary prompt,
 * the session data itself is untouched.
 */
function truncateMessageForChunk(
  message: unknown,
  chunkTokens: number,
  estimateMessage: (message: unknown) => number,
): unknown {
  if (typeof message !== "object" || message === null) return message;
  if (estimateMessage(message) <= chunkTokens) return message;
  const record = message as { content?: unknown };
  // Reserve 100 chars of the budget for the trailing marker itself.
  const budgetChars = Math.max(200, Math.floor(chunkTokens / CJK_WORST_TOKENS_PER_CHAR) - 100);

  if (typeof record.content === "string") {
    const cut = Math.max(0, record.content.length - budgetChars);
    return {
      ...record,
      content: `${record.content.slice(0, budgetChars)}${truncationMarker(cut)}`,
    };
  }
  if (!Array.isArray(record.content)) return message;

  let used = 0;
  let cutChars = 0;
  let markerIndex = -1;
  const blocks = record.content.map((block) => {
    if (typeof block !== "object" || block === null) return block;
    const b = block as { type?: unknown; text?: unknown; thinking?: unknown };
    const key = typeof b.text === "string" ? "text" : typeof b.thinking === "string" ? "thinking" : null;
    if (!key) return block; // Keep non-text blocks (image/toolCall) as-is
    const text = b[key] as string;
    const remaining = budgetChars - used;
    if (remaining <= 0 || text.length > remaining) {
      const kept = Math.max(0, remaining);
      cutChars += text.length - kept;
      used = budgetChars;
      markerIndex = record.content.indexOf(block);
      return { ...b, [key]: text.slice(0, kept) };
    }
    used += text.length;
    return block;
  });
  if (markerIndex < 0) return message;
  const marked = blocks[markerIndex] as { text?: string; thinking?: string };
  const key = typeof marked.text === "string" ? "text" : "thinking";
  blocks[markerIndex] = { ...marked, [key]: `${marked[key]}${truncationMarker(cutChars)}` };
  return { ...record, content: blocks };
}

/** Split at message boundaries: start a new chunk when the cumulative estimate exceeds chunkTokens; when a single message
 * alone exceeds the chunk limit, truncate it in-chunk first (keep head + mark) rather than dropping the whole chunk. */
function chunkMessages(
  messages: unknown[],
  chunkTokens: number,
  estimateMessage: (message: unknown) => number,
): unknown[][] {
  const chunks: unknown[][] = [];
  let current: unknown[] = [];
  let currentTokens = 0;
  for (const message of messages) {
    const bounded = truncateMessageForChunk(message, chunkTokens, estimateMessage);
    const estimate = Math.max(1, estimateMessage(bounded));
    if (current.length > 0 && currentTokens + estimate > chunkTokens) {
      chunks.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(bounded);
    currentTokens += estimate;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Register the session_before_compact fallback on the harness. harness.on is pi 0.83's
 * hook registration surface (on the 0.99 upgrade it becomes events.on via the harness adapter layer; logic unchanged).
 */
export function registerCompactionFallback(
  harness: {
    on: (
      type: "session_before_compact",
      handler: (event: { preparation: PreparationLike; signal?: AbortSignal; customInstructions?: string }) =>
        | Promise<{ compaction?: unknown } | undefined>
        | ({ compaction?: unknown } | undefined),
    ) => unknown;
  },
  options: CompactionFallbackOptions,
): void {
  const thresholdTokens = options.thresholdTokens ?? DEFAULT_THRESHOLD_TOKENS;
  const chunkTokens = Math.min(options.chunkTokens ?? DEFAULT_CHUNK_TOKENS, thresholdTokens);

  harness.on("session_before_compact", async (event) => {
    const preparation = event.preparation;
    const messages = [
      ...(preparation.messagesToSummarize ?? []),
      ...(preparation.turnPrefixMessages ?? []),
    ];
    let totalEstimate = 0;
    for (const message of messages) totalEstimate += Math.max(1, options.estimateMessage(message));

    // Below threshold: return undefined and use pi native single summary (same as current behavior).
    if (totalEstimate <= thresholdTokens) return undefined;

    const { generateSummaryWithUsage, DEFAULT_COMPACTION_SETTINGS } = (await loadPiAgent()) as {
      generateSummaryWithUsage: (
        currentMessages: unknown[],
        models: unknown,
        model: unknown,
        reserveTokens: number,
        signal?: AbortSignal,
        customInstructions?: string,
        previousSummary?: string,
        thinkingLevel?: unknown,
        retry?: unknown,
        callbacks?: unknown,
      ) => Promise<
        | { ok: true; value: { text: string; usage: unknown } }
        | { ok: false; error: { message?: string } }
      >;
      DEFAULT_COMPACTION_SETTINGS: { reserveTokens: number };
    };

    const chunks = chunkMessages(messages, chunkTokens, options.estimateMessage);
    let summary: string | undefined;
    let usage: UsageLike | undefined;
    for (const chunk of chunks) {
      const result = await generateSummaryWithUsage(
        chunk,
        options.models,
        options.model,
        DEFAULT_COMPACTION_SETTINGS.reserveTokens,
        event.signal,
        // Cleanup instructions (2026-10-07): when the caller passes no customInstructions (e.g. pi-internal
        // triggered compaction), inject them as a fallback so every chunk summary carries the stripping rules.
        event.customInstructions ?? COMPACTION_CLEANUP_CUSTOM_INSTRUCTIONS,
        summary,
        options.thinkingLevel,
        SUMMARY_RETRY,
      );
      if (!result.ok) {
        // Throw → harness.compact() fails as a whole → existing catch in turn.ts logs it,
        // without blocking the chat (same semantics as a native summary failure).
        throw new Error(
          `Chunked compaction summary failed (chunk ${chunks.indexOf(chunk) + 1}/${chunks.length}): ${result.error?.message ?? "unknown"}`,
        );
      }
      summary = result.value.text;
      usage = usage ? addUsage(usage, usageOf(result.value.usage)) : usageOf(result.value.usage);
    }

    const { readFiles, modifiedFiles } = computeFileLists(preparation.fileOps);
    const summaryWithFiles = `${summary ?? ""}${formatFileOperations(readFiles, modifiedFiles)}`;

    return {
      compaction: {
        summary: summaryWithFiles,
        firstKeptEntryId: preparation.firstKeptEntryId,
        tokensBefore: preparation.tokensBefore,
        usage,
        retainedTail: preparation.retainedTail,
        details: { readFiles, modifiedFiles },
      },
    };
  });
}
