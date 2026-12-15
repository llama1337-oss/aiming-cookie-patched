/**
 * Sidecar Coach data-access layer (Phase 1 simplified).
 *
 * Conversation content lives in Pi JSONL sessions managed by session-repo.ts
 * (JsonlSessionRepo); this module shapes those sessions into the HTTP contract
 * consumed by the frontend. Context attach/detach is removed — Coach reads
 * files directly.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import type http from "node:http";
import { join } from "node:path";

import { ensureAppDataDirs, getConversationsDir } from "./app-data.ts";
import { isRecord } from "./contracts.ts";
import {
  deriveConversationTitle,
  ensureSession,
  listSessionIds,
  nextSessionIdSync,
  readConversationMeta,
  readSessionMessagesForUi,
  SESSION_CWD,
  sessionExists,
  deleteSessionFile,
  truncateSessionFromMessage,
  writeConversationMeta,
  type ConversationMeta,
  type SessionMessage,
} from "./session-repo.ts";
import { hasActiveAgentRunForSession, hasRunRecordForSession } from "./agent-runs.ts";
import { splitPresentation, type CoachGenerationStatus } from "./presentation/index.ts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function ownerIdFromRequest(req: http.IncomingMessage): string {
  const raw = req.headers["x-user-id"];
  if (typeof raw === "string" && raw.trim()) return raw;
  return "desktop-local";
}

/**
 * B0 locale pipeline: request-level X-Locale header (same shape as ownerIdFromRequest). Defaults
 * to zh-CN; invalid values fall back — same convention as frontend lib/i18n normalizeLocale and the Python-side
 * normalize_locale_header. Pure pipeline; no consumers wired up in this wave.
 */
export function localeFromRequest(req: http.IncomingMessage): "zh-CN" | "en-US" {
  return req.headers["x-locale"] === "en-US" ? "en-US" : "zh-CN";
}

export class CoachDataError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Session shaping
// ---------------------------------------------------------------------------

interface SessionOut {
  id: number;
  user_id: string;
  kind: string;
  title: string | null;
  status: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message_preview: string | null;
  /** First turn is persisted but the model-generated name is not ready yet (frontend schedules one delayed refresh). */
  title_pending?: boolean;
  analysis_session_ids: number[];
  /** Non-subject deep-read analyses (@time-link fallback; NOT discussed this time). */
  deep_read_analysis_session_ids: number[];
}

function shapeSession(
  ownerId: string,
  id: number,
  meta: ConversationMeta,
  messages: SessionMessage[],
): SessionOut {
  const lastEntry = messages[messages.length - 1];
  // Sidebar preview searches backward for the last message with body text: a trailing empty stopped marker does not serve as preview.
  const lastVisible = [...messages].reverse().find((message) => message.content.trim().length > 0);
  const title = deriveConversationTitle(messages, meta);
  const updatedAt = lastEntry ? lastEntry.timestamp : meta.updated_at;
  // First turn happened but the auto name is not persisted yet (generating async) → frontend schedules one delayed refresh
  const titlePending = !meta.title_source && messages.some((message) => message.role === "user");
  return {
    id,
    user_id: ownerId,
    kind: id === 1 ? "primary" : "conversation",
    title,
    status: meta.status,
    deleted_at: null,
    created_at: meta.created_at,
    updated_at: updatedAt,
    message_count: messages.length,
    last_message_preview: lastVisible ? previewForMessage(lastVisible) : null,
    title_pending: titlePending || undefined,
    analysis_session_ids: meta.analysis_session_ids ?? [],
    deep_read_analysis_session_ids: meta.deep_read_analysis_session_ids ?? [],
  };
}

/**
 * Sidebar preview must not leak openui DSL. Only assistant messages that actually contain UI sections go through the splitter
 * to take the text segment; all other messages keep the original raw-text preview convention, zero behavior change.
 */
function previewForMessage(message: SessionMessage): string {
  if (message.role !== "assistant") return message.content.slice(0, 240);
  // Fast path: the vast majority of messages have no UI section at all (look-alike markers go through the real split check below).
  if (!message.content.includes("```openui-lang")) return message.content.slice(0, 240);
  const presentation = splitPresentation(message.content, "completed");
  if (!presentation.segments.some((segment) => segment.kind === "openui")) {
    return message.content.slice(0, 240);
  }
  const text = presentation.segments
    .filter((segment): segment is Extract<typeof segment, { kind: "text" }> => segment.kind === "text")
    .map((segment) => segment.text)
    .join("")
    .trim();
  return text.slice(0, 240);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function listCoachSessions(
  ownerId: string,
  opts: { includeArchived?: boolean } = {},
): Promise<{ sessions: SessionOut[] }> {
  ensureAppDataDirs();
  const ids = await listSessionIds();
  const sessions: SessionOut[] = [];
  for (const id of ids) {
    const meta = readConversationMeta(id);
    const messages = await readSessionMessagesForUi(id);
    sessions.push(shapeSession(ownerId, id, meta, messages));
  }

  // Search is done client-side by the frontend SessionRail; the sidecar only
  // filters archived sessions.
  let filtered = sessions;
  if (!opts.includeArchived) {
    filtered = filtered.filter((s) => s.status === "active");
  }

  return { schema_version: "coach_session_list.v1", sessions: filtered } as unknown as { sessions: SessionOut[] };
}

export async function createCoachSession(ownerId: string, title?: string): Promise<SessionOut> {
  ensureAppDataDirs();
  const id = nextSessionIdSync();
  const normalizedTitle = title && title.trim() ? title.trim().slice(0, 120) : "New chat";
  const now = new Date().toISOString();
  await ensureSession(id);
  const meta: ConversationMeta = {
    id,
    title: normalizedTitle,
    status: "active",
    created_at: now,
    updated_at: now,
  };
  writeConversationMeta(id, meta);
  const messages = await readSessionMessagesForUi(id);
  return shapeSession(ownerId, id, meta, messages);
}

export async function updateCoachSession(
  ownerId: string,
  sessionId: number,
  update: { title?: string; status?: "archived" },
): Promise<SessionOut> {
  const meta = readConversationMeta(sessionId);
  if (!(await sessionExists(sessionId))) {
    throw new CoachDataError(404, "Coach session is unavailable");
  }
  if (update.title !== undefined) {
    const title = update.title.trim();
    if (!title) throw new CoachDataError(400, "session title cannot be empty");
    meta.title = title.slice(0, 120);
    // After a manual rename, auto-naming never overwrites again (title_source guard).
    meta.title_source = "user";
  }
  if (update.status === "archived") {
    meta.status = "archived";
  }
  meta.updated_at = new Date().toISOString();
  writeConversationMeta(sessionId, meta);
  const messages = await readSessionMessagesForUi(sessionId);
  return shapeSession(ownerId, sessionId, meta, messages);
}

/**
 * Attach-order ledger (1002 cross-video fix): analysis_refs returned only by session detail,
 * sorted by attached_at ascending. Old pre-upgrade meta only has a union id list — synthesize refs with empty timestamps;
 * the frontend falls back to ordinal approximation for refs with no times, so old sessions behave unchanged.
 */
function analysisRefsFromMeta(meta: ConversationMeta): Array<{ id: number; attached_at: string }> {
  if (meta.analysis_refs?.length) return meta.analysis_refs;
  return (meta.analysis_session_ids ?? []).map((id) => ({ id, attached_at: "" }));
}

/**
 * Generation status for history replay (§5.3: unfinished content interrupted by a process restart must not appear as a final result):
 * - assistant entry itself has stopReason=aborted → stopped;
 * - partial body text immediately before a trailing synthetic interrupt marker → interrupted (the synthetic marker itself has no
 *   body text and projects no presentation);
 * - all other normally persisted replies → completed.
 */
function historyGenerationStatus(entry: SessionMessage, next: SessionMessage | undefined): CoachGenerationStatus {
  if (entry.interrupted) return "interrupted";
  if (entry.stopped) return "stopped";
  if (next?.interrupted) return "interrupted";
  return "completed";
}

export async function getCoachSessionDetail(
  ownerId: string,
  sessionId: number,
): Promise<SessionOut & { messages: Array<Record<string, unknown>>; analysis_refs: Array<{ id: number; attached_at: string }> }> {
  if (!(await sessionExists(sessionId))) {
    throw new CoachDataError(404, "Coach session is unavailable");
  }
  const meta = readConversationMeta(sessionId);
  // During an active run, a trailing assistant turn that “has tool/thinking activity but no body text yet” is a normal
  // in-progress intermediate state: synthesizing an empty stopped marker as usual would make a frontend refresh wrongly show the “Answer stopped”
  // badge (0915 CDP real-device test; badge disappears on its own once the run settles). Real stop markers on earlier turns
  // must be kept, so only this trailing one is suppressed. If memory has a run record for this session (any status)
  // → the trailing turn ended within this process, not a restart interruption; no record (process death cleared the Map) →
  // synthetic marker carries interrupted=true; frontend shows it as such and offers retry.
  const entries = await readSessionMessagesForUi(sessionId, {
    ...(hasActiveAgentRunForSession(sessionId) ? { suppressTrailingInterruptMarker: true } : {}),
    ...(hasRunRecordForSession(sessionId) ? { trailingTurnInProcess: true } : {}),
  });
  const base = shapeSession(ownerId, sessionId, meta, entries);
  const messages = entries.map((entry, index) => ({
    id: index + 1,
    role: entry.role,
    content: entry.content,
    created_at: entry.timestamp,
    legacy_session_id: null,
    ...(entry.stopped ? { stopped: true } : {}),
    ...(entry.interrupted ? { interrupted: true } : {}),
    // coach_presentation.v1 history replay: computed on the fly from raw JSONL with the same splitter,
    // zero migration for old messages; old frontends ignore this field and render content as before.
    ...(entry.role === "assistant" && entry.content.trim()
      ? {
          presentation: splitPresentation(entry.content, historyGenerationStatus(entry, entries[index + 1]), {
            revision: 1,
            messageId: index + 1,
            runId: null,
          }),
        }
      : {}),
  }));
  return { ...base, analysis_refs: analysisRefsFromMeta(meta), messages };
}

/**
 * Edit-and-resend truncation (digests §11 item 7): truncate the session's visible messages to the first `keepMessages`
 * entries and return the full truncated session detail so the frontend can refresh once.
 * An active run would keep appending to the same JSONL — reject first (409 session_busy);
 * the frontend retries after the run ends.
 */
export async function truncateCoachSession(
  ownerId: string,
  sessionId: number,
  keepMessages: number,
): Promise<SessionOut & { messages: Array<Record<string, unknown>> }> {
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    throw new CoachDataError(400, "Coach session id is invalid");
  }
  if (!Number.isInteger(keepMessages) || keepMessages < 0) {
    throw new CoachDataError(400, "keep_messages must be a non-negative integer");
  }
  if (!(await sessionExists(sessionId))) {
    throw new CoachDataError(404, "Coach session is unavailable");
  }
  if (hasActiveAgentRunForSession(sessionId)) {
    throw new CoachDataError(409, "session_busy");
  }
  await truncateSessionFromMessage(sessionId, keepMessages);
  return getCoachSessionDetail(ownerId, sessionId);
}

export async function deleteCoachSession(ownerId: string, sessionId: number): Promise<SessionOut> {
  const meta = readConversationMeta(sessionId);
  meta.status = "archived";
  meta.updated_at = new Date().toISOString();
  writeConversationMeta(sessionId, meta);
  // Remove conversation content but keep meta for audit
  await deleteSessionFile(sessionId);
  return shapeSession(ownerId, sessionId, meta, []);
}

// ---------------------------------------------------------------------------
// Usage records (“Usage records”: per-call details of local Coach AI calls + this month's summary)
// ---------------------------------------------------------------------------

/** Server-side clamp convention for the record count limit (single source of truth). */
export const USAGE_RECORDS_DEFAULT_LIMIT = 50;
export const USAGE_RECORDS_MAX_LIMIT = 200;

/** A single call (one assistant message with usage); all fields snake_case, consistent with other endpoints. */
interface UsageRecordOut {
  session_id: number;
  session_title: string | null;
  model: string | null;
  provider: string | null;
  timestamp: string;
  /** null = provider did not report this number (0 is a real measurement); frontend falls back to 0 when displaying. */
  usage: {
    input: number | null;
    output: number | null;
    cache_read: number | null;
    cache_write: number | null;
    reasoning: number | null;
    total_tokens: number | null;
  };
}

export interface CoachUsageRecordsOut {
  generated_at: string;
  month: {
    /** Local-timezone current month key, e.g. "2026-09". */
    key: string;
    count: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    /** Ratio cache_read/(input+cache_read) (0..1); null when the denominator is 0 (nothing measured). */
    cache_hit_rate: number | null;
  };
  records: UsageRecordOut[];
}

function usageNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Local-timezone month key (no month bleed across timezones: computed from the machine's local calendar, not UTC). */
function localMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function clampUsageLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return USAGE_RECORDS_DEFAULT_LIMIT;
  return Math.min(USAGE_RECORDS_MAX_LIMIT, Math.max(1, Math.trunc(limit)));
}

/** Session title → record title. readConversationMeta returns the fallback title
 *  “New chat” for never-named sessions (both when meta is missing and when the title is empty); that is not a real name — return null
 *  and let the frontend fall back to its own i18n (otherwise an en-US UI would leak a raw sentinel). */
function usageRecordTitle(title: unknown): string | null {
  if (typeof title !== "string") return null;
  const trimmed = title.trim();
  return trimmed && trimmed !== "New chat" ? trimmed : null;
}

/** Single message entry → usage record; returns null when it is not an “assistant message with usage”. */
function usageRecordFromEntry(
  sessionId: number,
  sessionTitle: string | null,
  entry: { type: string; timestamp?: string; message?: unknown },
): UsageRecordOut | null {
  if (entry.type !== "message" || !isRecord(entry.message)) return null;
  const message = entry.message;
  if (message.role !== "assistant" || !isRecord(message.usage)) return null;
  if (typeof entry.timestamp !== "string" || !entry.timestamp) return null;
  const usage = message.usage;
  return {
    session_id: sessionId,
    session_title: sessionTitle,
    model: typeof message.model === "string" ? message.model : null,
    provider: typeof message.provider === "string" ? message.provider : null,
    timestamp: entry.timestamp,
    usage: {
      input: usageNumber(usage.input),
      output: usageNumber(usage.output),
      cache_read: usageNumber(usage.cacheRead),
      cache_write: usageNumber(usage.cacheWrite),
      reasoning: usageNumber(usage.reasoning),
      total_tokens: usageNumber(usage.totalTokens),
    },
  };
}

/**
 * Flattens the model/provider/usage carried by assistant messages across all local Pi sessions, for the user center
 * “Usage records” card showing per-call details and this month's summary (user center wireframe).
 *
 * Conventions:
 * - Reads local JSONL directly, no server dependency: works offline, logged out, and with BYOK,
 *   and uploads nothing;
 * - missing usage fields are recorded as null (provider not reporting ≠ 0); monthly totals count null as 0;
 * - list is sorted by timestamp descending then truncated to limit; monthly summary counts all records (unaffected by truncation);
 * - a single session failing to read (corrupt/deleted file) is just skipped, so one bad file does not take down the whole list;
 * - only the **active branch** is counted: walk from the file's last line back along parentId to the root (consistent with pi Session's
 *   leaf semantics) — orphan lines left by edit-and-resend truncation stay in the file but are not counted, otherwise truncated
 *   calls would be double-counted.
 *
 * Performance note (0928 real device): previously read per session via openSession()+getBranch(); 190
 * files measured 12.5s per call with no cache, so the card sat empty for over ten seconds after opening the user center. Switched to direct file reads +
 * line-level JSON.parse ("usage" substring prefilter), avoiding building a full pi Session per session —
 * measured 364ms at the same data scale. If this ever regresses to seconds, go back to a cache/incremental approach rather than tuning again.
 *
 * Counting convention (0928 review): only raw entries on the active branch (walked back from the last line along parentId),
 * which counts **more** than the old getBranch view: historical calls folded into summaries by pi compaction — those calls
 * really consumed quota, so billing should include them (measured difference: 126 entries in Sept, all in main session #1).
 */
export async function listCoachUsageRecords(limit?: number): Promise<CoachUsageRecordsOut> {
  ensureAppDataDirs();
  const bounded = clampUsageLimit(limit);

  // Enumerate session files: pi naming under --coach--/ ({timestamp}_{id}.jsonl) takes priority, legacy root
  // directory {id}.jsonl as fallback; only one file per id (pi layout takes priority over legacy).
  const dir = getConversationsDir();
  const coachDir = join(dir, `--${SESSION_CWD}--`);
  const files: Array<{ path: string; id: number }> = [];
  if (existsSync(coachDir)) {
    for (const file of readdirSync(coachDir)) {
      const match = file.match(/_(\d+)\.jsonl$/);
      if (match) files.push({ path: join(coachDir, file), id: Number(match[1]) });
    }
  }
  if (existsSync(dir)) {
    for (const file of readdirSync(dir)) {
      const match = file.match(/^(\d+)\.jsonl$/);
      if (match) files.push({ path: join(dir, file), id: Number(match[1]) });
    }
  }

  const records: UsageRecordOut[] = [];
  const seenIds = new Set<number>();
  for (const { path: filePath, id } of files) {
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    let content: string;
    try {
      content = readFileSync(filePath, "utf8");
    } catch {
      continue; // Bad session file: skip this session, other records proceed normally
    }
    // Active branch reconstruction: id → entry map + walk from the last line along parentId to the root. A broken link midway
    // (line referenced by parentId corrupt/missing) naturally stops at the break; cyclic references are guarded by the visited set.
    const byId = new Map<string, { entry: Record<string, unknown>; parent: string | null; raw: string }>();
    let lastId: string | null = null;
    for (const line of content.split("\n")) {
      if (!line.trim()) continue;
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        continue; // Corrupt line: skip
      }
      if (!isRecord(entry) || typeof entry.id !== "string") continue;
      byId.set(entry.id, {
        entry,
        parent: typeof entry.parentId === "string" ? entry.parentId : null,
        raw: line,
      });
      lastId = entry.id;
    }
    if (lastId === null) continue; // No valid entries in the whole file
    const branchIds = new Set<string>();
    let cursor: string | null = lastId;
    while (cursor !== null && byId.has(cursor) && !branchIds.has(cursor)) {
      branchIds.add(cursor);
      cursor = byId.get(cursor)!.parent;
    }

    const meta = readConversationMeta(id);
    const title = usageRecordTitle(meta.title);
    for (const entryId of branchIds) {
      const item = byId.get(entryId)!;
      // Raw line for prefilter: assistant entries with usage always contain both substrings, so most lines skip parsing.
      if (!item.raw.includes('"assistant"') || !item.raw.includes('"usage"')) continue;
      const record = usageRecordFromEntry(id, title, item.entry);
      if (record) records.push(record);
    }
  }
  records.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));

  const monthKey = localMonthKey(new Date());
  let count = 0;
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  for (const record of records) {
    const at = new Date(record.timestamp);
    if (Number.isNaN(at.getTime()) || localMonthKey(at) !== monthKey) continue;
    count += 1;
    input += record.usage.input ?? 0;
    output += record.usage.output ?? 0;
    cacheRead += record.usage.cache_read ?? 0;
  }
  const cacheDenominator = input + cacheRead;

  return {
    generated_at: new Date().toISOString(),
    month: {
      key: monthKey,
      count,
      input_tokens: input,
      output_tokens: output,
      cache_read_tokens: cacheRead,
      cache_hit_rate: cacheDenominator > 0 ? cacheRead / cacheDenominator : null,
    },
    records: records.slice(0, bounded),
  };
}

export async function getCoachPrimary(
  ownerId: string,
  sessionId?: number,
): Promise<{
  thread: { id: number; user_id: string; kind: string; created_at: string; updated_at: string };
  messages: Array<{ id: number; role: string; content: string; created_at: string }>;
  refs: unknown[];
}> {
  const targetId = sessionId ?? 1;
  const entries = await readSessionMessagesForUi(targetId);
  return {
    thread: {
      id: targetId,
      user_id: ownerId,
      kind: "primary",
      created_at: new Date().toISOString(),
      updated_at: entries.length > 0 ? entries[entries.length - 1].timestamp : new Date().toISOString(),
    },
    messages: entries.map((entry, index) => ({
      id: index + 1,
      role: entry.role,
      content: entry.content,
      created_at: entry.timestamp,
    })),
    refs: [],
  };
}
