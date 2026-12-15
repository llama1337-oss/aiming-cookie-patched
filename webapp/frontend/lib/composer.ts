/**
 * Pure Composer orchestration helpers (frontend-parity batch 5, digests §11).
 *
 * Holds only independently verifiable pure logic: queue chip preview truncation, three-tier draft persistence keys,
 * @ mention dropdown trigger/filter/insertion, and ↑ send-history index stepping. React state orchestration stays in
 * CoachPanel; nothing here imports React, so node:test can cover it directly.
 */

import { t } from "./i18n/core";
import type { CoachQuote } from "./quote";

// ── Running queue chips (item 1) ────────────────────────────────────────────

/** Chip preview truncated at 96 chars (ellipsis appended when longer); spec source: digests §11. */
export const QUEUE_PREVIEW_MAX_CHARS = 96;

export function truncateQueuePreview(text: string, max: number = QUEUE_PREVIEW_MAX_CHARS): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > max ? `${collapsed.slice(0, max)}…` : collapsed;
}

/** In this batch the queue is frontend-authoritative (engine steer/followUp has no per-item cancel verb): each item is visible, editable and deletable. */
export type QueuedChip = { id: number; text: string; /** Structured analysis references sent along with this message. */ refs?: string[] };

export function removeQueuedChip(items: QueuedChip[], id: number): QueuedChip[] {
  return items.filter((item) => item.id !== id);
}

export function updateQueuedChip(items: QueuedChip[], id: number, text: string): QueuedChip[] {
  return items.map((item) => (item.id === id ? { ...item, text } : item));
}

// ── Stopping-state derivation ───────────────────────────────────────────────

/**
 * Runtime stop contract: once stop is accepted, a
 * type=status / code=run_stop_requested event is appended (phase unchanged); status stays
 * queued/running and only becomes stopped/completed when the task truly ends. The event stays in run.events,
 * so it survives refresh/reconnect. The UI derives “stopping” from it: event present = stop accepted, not yet terminal.
 */
export const RUN_STOP_REQUESTED_CODE = "run_stop_requested";

export function hasStopRequestedEvent(events: Array<{ type: string; code: string }>): boolean {
  return events.some((event) => event.type === "status" && event.code === RUN_STOP_REQUESTED_CODE);
}

// ── Three-tier draft persistence keys (item 4) ──────────────────────────────

/**
 * Three tiers: sessionId per session | PENDING_CONVO pending session | NEW_CONVO new conversation.
 * Multi-pane instances append a pane suffix to avoid overwriting each other; an empty suffix keeps keys stable.
 */
export type CoachDraftScope =
  | { kind: "session"; sessionId: number }
  | { kind: "pending-convo" }
  | { kind: "new-convo" };

export const COACH_DRAFT_STORAGE_PREFIX = "aiming-cookie.coach-draft";
export const COACH_DRAFT_DEBOUNCE_MS = 400;

export function coachDraftStorageKey(scope: CoachDraftScope, paneSuffix?: string): string {
  let key: string;
  switch (scope.kind) {
    case "session":
      key = `${COACH_DRAFT_STORAGE_PREFIX}.session.${scope.sessionId}`;
      break;
    case "pending-convo":
      key = `${COACH_DRAFT_STORAGE_PREFIX}.PENDING_CONVO`;
      break;
    case "new-convo":
      key = `${COACH_DRAFT_STORAGE_PREFIX}.NEW_CONVO`;
      break;
  }
  const suffix = typeof paneSuffix === "string" ? paneSuffix.trim() : "";
  return suffix ? `${key}.pane-${suffix}` : key;
}

function storageAvailable(storage: Storage | null | undefined): storage is Storage {
  try {
    return Boolean(storage && typeof storage.getItem === "function");
  } catch {
    return false;
  }
}

export function readCoachDraft(storage: Storage | null | undefined, key: string): string {
  if (!storageAvailable(storage)) return "";
  try {
    return storage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function writeCoachDraft(storage: Storage | null | undefined, key: string, value: string): void {
  if (!storageAvailable(storage)) return;
  try {
    if (value) storage.setItem(key, value);
    else storage.removeItem(key);
  } catch {
    // Write failures (quota full, private mode, etc.) must be silent: persistence is an enhancement, not a dependency.
  }
}

export function clearCoachDraft(storage: Storage | null | undefined, key: string): void {
  writeCoachDraft(storage, key, "");
}

// ── Draft envelope v2 (selection quote persistence, digests §11 batch 5 + quote-feature research §3.2) ──

/**
 * Decision ③: quote blocks persist with the draft. The stored value is upgraded to a JSON envelope
 * `{ v: 2, text, quotes }`; on read, legacy plain-text values (not starting with `{`) are treated as
 * legacy v1: text as-is, quotes empty. When both text and quotes are empty the key is removed,
 * matching the old writeCoachDraft “clear on empty” semantics.
 */
export type CoachDraftEnvelopeV2 = { v: 2; text: string; quotes: CoachQuote[] };
export type RestoredCoachDraft = { text: string; quotes: CoachQuote[] };

function isCoachQuoteEntry(value: unknown): value is CoachQuote {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { id?: unknown; text?: unknown };
  return typeof candidate.id === "number" && Number.isFinite(candidate.id) && typeof candidate.text === "string";
}

export function readCoachDraftEnvelope(storage: Storage | null | undefined, key: string): RestoredCoachDraft {
  if (!storageAvailable(storage)) return { text: "", quotes: [] };
  let raw: string;
  try {
    raw = storage.getItem(key) ?? "";
  } catch {
    return { text: "", quotes: [] };
  }
  if (!raw) return { text: "", quotes: [] };
  // Not starting with { = legacy v1 plain-text draft.
  if (!raw.startsWith("{")) return { text: raw, quotes: [] };
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; text?: unknown; quotes?: unknown };
    if (parsed.v !== 2) throw new Error("unsupported envelope version");
    return {
      text: typeof parsed.text === "string" ? parsed.text : "",
      quotes: Array.isArray(parsed.quotes) ? parsed.quotes.filter(isCoachQuoteEntry) : [],
    };
  } catch {
    // Starts with { but is not a valid envelope: fall back to legacy text so the user draft is not lost.
    return { text: raw, quotes: [] };
  }
}

export function writeCoachDraftEnvelope(
  storage: Storage | null | undefined,
  key: string,
  value: { text: string; quotes: CoachQuote[] },
): void {
  if (!storageAvailable(storage)) return;
  try {
    if (!value.text.trim() && value.quotes.length === 0) {
      storage.removeItem(key);
      return;
    }
    const envelope: CoachDraftEnvelopeV2 = { v: 2, text: value.text, quotes: value.quotes };
    storage.setItem(key, JSON.stringify(envelope));
  } catch {
    // Write failures (quota full, private mode, etc.) must be silent: persistence is an enhancement, not a dependency.
  }
}

// ── @ mention dropdown (item 3, LibreChat Mention skeleton) ──────────────────

export type MentionCandidate = {
  /** Machine reference (analysis:N, attached structurally on send) or scenario name (written into the body). */
  token: string;
  /** Main dropdown label (human-readable: scenario name · run time). */
  label: string;
  /** Type description on the right side of the dropdown. */
  hint: string;
};

/**
 * Collects mention candidates: analysis:N references come from discussion attachments/in-progress analyses/recently completed analyses;
 * the main label is composed by the caller (scenario name · run time, human-readable, never the analysis:N machine code —
 * 0911 feedback); scenario name candidates come from the training schedule/session snapshot. Duplicates are removed, order is stable.
 */
export function buildMentionCandidates(input: {
  analysisIds?: number[];
  analysisLabels?: Record<number, string | null>;
  scenarioNames?: Array<string | null>;
}): MentionCandidate[] {
  const candidates: MentionCandidate[] = [];
  const seenTokens = new Set<string>();
  const seenLabels = new Set<string>();
  for (const id of input.analysisIds ?? []) {
    if (!Number.isInteger(id) || id <= 0 || seenTokens.has(`analysis:${id}`)) continue;
    seenTokens.add(`analysis:${id}`);
    const composed = input.analysisLabels?.[id];
    const label = composed && composed.trim() ? composed.trim() : t("coach.analysis.fallbackLabel", { id });
    candidates.push({ token: `analysis:${id}`, label, hint: "" });
  }
  for (const name of input.scenarioNames ?? []) {
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed || seenTokens.has(trimmed) || seenLabels.has(trimmed)) continue;
    seenTokens.add(trimmed);
    seenLabels.add(trimmed);
    candidates.push({ token: trimmed, label: trimmed, hint: t("coach.mention.scenarioHint") });
  }
  return candidates;
}

const MENTION_QUERY_ALLOWED = /[\p{L}\p{N}_.:#-]/u;

/**
 * Parses the @ query fragment being typed at the cursor. Returns null (= close dropdown) when there is no trigger,
 * the char before @ is not a boundary (line start or whitespace), or the fragment contains invalid chars (whitespace/a second @, etc.).
 */
export function activeMentionQuery(text: string, caret: number): string | null {
  if (!text || caret <= 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1] ?? "")) return null;
  const queryChars = [...before.slice(at + 1)];
  let query = "";
  for (const char of queryChars) {
    if (/\s/.test(char)) return null; // Already has a space: tokenization done, do not retrigger
    if (char === "@" || !MENTION_QUERY_ALLOWED.test(char)) return null;
    query += char;
  }
  return query;
}

export function filterMentionCandidates(candidates: MentionCandidate[], query: string): MentionCandidate[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return candidates;
  return candidates.filter(
    (candidate) => candidate.token.toLowerCase().includes(needle) || candidate.label.toLowerCase().includes(needle),
  );
}

/**
 * Replaces the "@query" fragment before the cursor with the selected token and appends a trailing space:
 * the space ensures further typing will not re-parse the token as a query (prevents retrigger after tokenization).
 */
export function applyMentionSelection(text: string, caret: number, token: string): { text: string; caret: number } {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return { text, caret };
  const nextText = `${text.slice(0, at)}${token} ${text.slice(caret)}`;
  const nextCaret = at + token.length + 1;
  return { text: nextText, caret: nextCaret };
}

// ── ↑ Send history (item 5, in-memory per session is enough) ────────────────

/**
 * Steps through send history. index===null means not browsing history:
 * up starts from the most recent entry; going past the oldest/newest returns to null (restores the original draft).
 */
export function stepSentHistory(
  historyLength: number,
  index: number | null,
  direction: "up" | "down",
): number | null {
  if (historyLength <= 0) return null;
  if (direction === "up") {
    if (index === null) return historyLength - 1;
    return Math.max(0, index - 1);
  }
  if (index === null) return null;
  const next = index + 1;
  return next >= historyLength ? null : next;
}
