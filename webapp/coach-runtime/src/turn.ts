import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { appendFileSync } from "node:fs";
import { appendFile as appendFileAsync, rename, stat } from "node:fs/promises";

import {
  COACH_RUNTIME_TURN_SCHEMA,
  COACH_RUNTIME_TURN_SCHEMA_V1,
  failureResponse,
  isRecord,
  isToolForbidden,
  makeError,
  successResponse,
  type CoachReasoningEffort,
  type CoachRuntimeMessage,
  type CoachRuntimeProviderProfile,
  type CoachRuntimeTurnResponse,
  type CoachRuntimeTurnSchema,
  type CoachRuntimeToolEvent,
  type CoachRuntimeUsage,
} from "./contracts.ts";
import { skillsExecutionEnv } from "./skills-env.ts";
import { createProductCommandTool } from "./product-command-tools.ts";
import { resolveSystemPrompt } from "./load-system-prompt.ts";
import {
  extractRuntimeSecrets,
  parseProviderProfile,
  ProviderProfileError,
  redactRuntimeSecrets,
} from "./provider-profile.ts";
import { resolveProviderModel, type PiModels, type ResolvedProviderModel } from "./provider-models.ts";
import { loadPiAgent, loadPiNodeEnv } from "./pi-source.ts";
import { getDataRoot } from "./app-data.ts";
import { wrapModelsWithResilientFetch } from "./net-resilience.ts";
import { adaptiveThinkingFetch } from "./adaptive-thinking-fallback.ts";
import { createFindTool, createGrepTool, createLsTool, createReadTool, explicitAnalysisRefsFromText, runScopedAnalysisReads, runScopedSkillReads } from "./fs-tools.ts";
import { createWebSearchTools } from "./web-search-native.ts";
import { extractMessageText } from "./session-repo.ts";
import { isIntroSession } from "./intro-session.ts";
import { registerCompactionFallback } from "./compaction-fallback.ts";
import { COMPACTION_CLEANUP_CUSTOM_INSTRUCTIONS } from "./compaction-cleanup.ts";
import {
  normalizeUserFacingText,
  splitPresentation,
  type CoachPresentation,
} from "./presentation/index.ts";
import type { StreamFn } from "./stream-openai-compatible.ts";

export { normalizeUserFacingText } from "./presentation/index.ts";


type ParsedRequest = {
  schema_version: CoachRuntimeTurnSchema;
  run_id: string;
  user_id: string;
  messages: CoachRuntimeMessage[];
  session_id?: string;
  system_prompt?: string;
  context_refs?: string[];
  locale?: "zh-CN" | "en-US";
  model: CoachRuntimeProviderProfile;
  tool_bridge?: import("./contracts.ts").CoachToolBridge;
};

type TurnOptions = {
  onPartial?: (partial: CoachPartialRevision) => Promise<void> | void;
  onActivity?: (activity: CoachActivityUpdate) => Promise<void> | void;
  onComplete?: (timing: CoachTurnTiming) => Promise<void> | void;
  session?: unknown;
  streamFn?: StreamFn;
  signal?: AbortSignal;
};

export type CoachPartialRevision = {
  revision: number;
  text: string | null;
  presentation?: CoachPresentation | null;
  thinking_text: string | null;
  elapsed_ms: number;
  provider_rounds: number;
};

export type CoachActivityUpdate = {
  sequence: number;
  kind: "thinking" | "tool" | "queue" | "compaction" | "stream_guard";
  state: "started" | "completed" | "failed" | "updated" | "retried";
  message?: string;
  thinking_text?: string | null;
  tool_call_id?: string;
  tool_name?: string;
  command_name?: string;
  ui_event?: Record<string, unknown>;
  args_preview?: string;
  result_preview?: string;
  duration_ms?: number;
  steer_count?: number;
  follow_up_count?: number;
  next_turn_count?: number;
};

export type CoachTurnTiming = {
  total_ms: number;
  first_provider_event_ms: number | null;
  first_text_delta_ms: number | null;
  first_safe_text_ms: number | null;
  provider_rounds: number;
  provider_ms: number;
  provider_round_ms: number[];
  tool_ms: number;
  repair_ms: number;
};


function summarizeForUi(value: unknown, limit: number): string | undefined {
  if (value === null || value === undefined) return undefined;
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  if (!text.trim()) return undefined;
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}


type TurnQueueTarget = {
  enqueue: (kind: CoachQueueKind, text: string) => Promise<void>;
  setDrainMode: (kind: CoachQueueKind, mode: CoachDrainMode) => Promise<void>;
};

const activeTurns = new Map<string, { abort: () => void; queue?: TurnQueueTarget }>();
const stopRequested = new Set<string>();

export function stopCoachTurn(runId: string): boolean {
  const active = activeTurns.get(runId);
  if (!active) return false;
  stopRequested.add(runId);
  active.abort();
  return true;
}


export type CoachQueueKind = "steer" | "follow_up" | "next_turn";

export type CoachDrainMode = "all" | "one-at-a-time";

export type CoachQueueRequest = {
  kind: CoachQueueKind;
  text: string;
  drain_mode?: CoachDrainMode;
};

export type CoachQueueResult =
  | { ok: true }
  | { ok: false; code: "turn_not_active" | string };

function engineErrorCode(error: unknown): string {
  if (error instanceof Error && typeof (error as { code?: unknown }).code === "string") {
    return `engine:${(error as { code: string }).code}`;
  }
  return "engine_error";
}

export async function queueCoachTurnMessage(
  runId: string,
  request: CoachQueueRequest,
): Promise<CoachQueueResult> {
  const active = activeTurns.get(runId);
  const queue = active?.queue;
  if (!queue) return { ok: false, code: "turn_not_active" };
  try {
    if (request.drain_mode !== undefined) {
      await queue.setDrainMode(request.kind, request.drain_mode);
    }
    await queue.enqueue(request.kind, request.text);
    return { ok: true };
  } catch (error) {
    return { ok: false, code: engineErrorCode(error) };
  }
}

export function extractUsage(message: unknown): CoachRuntimeUsage | null {
  if (!isRecord(message) || !isRecord(message.usage)) return null;
  const usage = message.usage;
  const hasAny = ["input", "output", "cacheRead", "cacheWrite", "reasoning", "totalTokens", "cost"]
    .some((key) => usage[key] !== undefined);
  if (!hasAny) return null;
  const num = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  return {
    input_tokens: num(usage.input),
    output_tokens: num(usage.output),
    cache_read_tokens: num(usage.cacheRead),
    cache_write_tokens: num(usage.cacheWrite),
    reasoning_tokens: num(usage.reasoning),
    total_tokens: num(usage.totalTokens),
    cost: typeof usage.cost === "number"
      ? usage.cost
      : isRecord(usage.cost) && typeof usage.cost.total === "number"
        ? usage.cost.total
        : null,
  };
}


const CJK_TOKENS_PER_CHAR = 0.7;
const OTHER_TOKENS_PER_CHAR = 0.25;
const ESTIMATED_IMAGE_CHARS = 4800;

function isCjkCodePoint(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff)
    || (code >= 0x3040 && code <= 0x30ff)
    || (code >= 0xac00 && code <= 0xd7af)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0x20000 && code <= 0x2ffff)
  );
}

function countCjkAwareTokens(text: string): number {
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    if (isCjkCodePoint(text.charCodeAt(i))) cjk += 1;
  }
  return cjk * CJK_TOKENS_PER_CHAR + (text.length - cjk) * OTHER_TOKENS_PER_CHAR;
}

function safeStringifyLength(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return "[unserializable]".length;
  }
}

function estimateMessageTokensCjkAware(message: unknown): number {
  if (!isRecord(message)) return 0;
  const blockContentTokens = (content: unknown): number => {
    if (typeof content === "string") return countCjkAwareTokens(content);
    if (!Array.isArray(content)) return 0;
    let tokens = 0;
    for (const block of content) {
      if (!isRecord(block)) continue;
      if (block.type === "text" && typeof block.text === "string") {
        tokens += countCjkAwareTokens(block.text);
      } else if (block.type === "image") {
        tokens += ESTIMATED_IMAGE_CHARS * OTHER_TOKENS_PER_CHAR;
      }
    }
    return tokens;
  };
  switch (message.role) {
    case "user":
    case "custom":
    case "toolResult":
      return blockContentTokens(message.content);
    case "assistant": {
      if (!Array.isArray(message.content)) return 0;
      let tokens = 0;
      for (const block of message.content) {
        if (!isRecord(block)) continue;
        if (block.type === "text" && typeof block.text === "string") {
          tokens += countCjkAwareTokens(block.text);
        } else if (block.type === "thinking" && typeof block.thinking === "string") {
          tokens += countCjkAwareTokens(block.thinking);
        } else if (block.type === "toolCall") {
          tokens += countCjkAwareTokens(String(block.name ?? "")) + safeStringifyLength(block.arguments) * OTHER_TOKENS_PER_CHAR;
        }
      }
      return tokens;
    }
    case "bashExecution":
      return (
        countCjkAwareTokens(typeof message.command === "string" ? message.command : "")
        + countCjkAwareTokens(typeof message.output === "string" ? message.output : "")
      );
    case "branchSummary":
    case "compactionSummary":
      return typeof message.summary === "string" ? countCjkAwareTokens(message.summary) : 0;
    default:
      return 0;
  }
}

const COMPACTION_TRIGGER_RATIO = 0.8;

export async function shouldCompactNow(session: unknown, contextWindow: number): Promise<boolean> {
  if (typeof contextWindow !== "number" || contextWindow <= 0) return false;
  const { estimateContextTokens } = (await loadPiAgent()) as {
    estimateContextTokens: (messages: unknown[]) => { tokens: number };
  };
  const target = session as { buildContext(options?: unknown): Promise<{ messages: unknown[] }> };
  const messages = (await target.buildContext()).messages;
  const estimate = estimateContextTokens(messages);
  let charEstimate = 0;
  for (const message of messages) {
    charEstimate += estimateMessageTokensCjkAware(message);
  }
  return Math.max(estimate.tokens, charEstimate) > contextWindow * COMPACTION_TRIGGER_RATIO;
}


function parseMessages(raw: unknown): CoachRuntimeMessage[] {
  if (!Array.isArray(raw)) {
    throw new Error("messages must be an array");
  }
  return raw.map((item) => {
    if (!isRecord(item) || (item.role !== "user" && item.role !== "assistant" && item.role !== "system")) {
      throw new Error("Invalid message role");
    }
    if (typeof item.content !== "string") {
      throw new Error("Invalid message content");
    }
    return { role: item.role, content: item.content };
  });
}

function parseRequest(raw: unknown): ParsedRequest {
  if (!isRecord(raw)) {
    throw new Error("Request must be a JSON object");
  }
  const schemaVersion = raw.schema_version;
  if (schemaVersion !== COACH_RUNTIME_TURN_SCHEMA_V1) {
    throw new Error(`Unsupported schema_version: ${String(schemaVersion)}`);
  }
  if (typeof raw.run_id !== "string" || typeof raw.user_id !== "string") {
    throw new Error("run_id and user_id are required strings");
  }

  const messages = parseMessages(raw.messages);
  const sessionId = raw.session_id;
  if (sessionId !== undefined && (typeof sessionId !== "string" || !/^coach-thread:[0-9]+$/.test(sessionId))) {
    throw new Error("session_id must be an opaque Coach thread identity");
  }
  const systemPrompt = typeof raw.system_prompt === "string" ? raw.system_prompt : undefined;
  const toolBridge = raw.tool_bridge;
  if (toolBridge !== undefined && !isRecord(toolBridge)) throw new Error("tool_bridge must be an object");
  const model = parseProviderProfile(raw.model);
  const contextRefs = Array.isArray(raw.context_refs)
    ? (raw.context_refs.filter(
        (ref): ref is string => typeof ref === "string" && /^analysis:[1-9][0-9]*$/.test(ref),
      ).slice(0, 10))
    : undefined;
  const locale = raw.locale === "en-US" || raw.locale === "zh-CN" ? raw.locale : undefined;

  return {
    schema_version: schemaVersion,
    run_id: raw.run_id,
    user_id: raw.user_id,
    messages,
    session_id: sessionId,
    system_prompt: systemPrompt,
    context_refs: contextRefs,
    locale,
    model,
    tool_bridge: toolBridge as ParsedRequest["tool_bridge"],
  };
}


function threadIdFromSessionId(sessionId: string | undefined): number | null {
  const match = sessionId ? /^coach-thread:([1-9][0-9]*)$/.exec(sessionId) : null;
  return match ? Number(match[1]) : null;
}

const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function toHistoryMessage(message: CoachRuntimeMessage, model: ResolvedProviderModel["model"]) {
  if (message.role === "user") {
    return {
      role: "user" as const,
      content: [{ type: "text" as const, text: message.content }],
      timestamp: Date.now(),
    };
  }
  return {
    role: "assistant" as const,
    content: [{ type: "text" as const, text: message.content }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: EMPTY_USAGE,
    stopReason: "stop" as const,
    timestamp: Date.now(),
  };
}

function splitConversation(messages: CoachRuntimeMessage[], model: ResolvedProviderModel["model"]) {
  const conversational = messages.filter((message) => message.role !== "system");
  if (conversational.length === 0) {
    throw new Error("At least one user message is required");
  }
  const last = conversational[conversational.length - 1];
  if (last.role !== "user") {
    throw new Error("Last message must be from user");
  }
  const rawHistory = conversational.slice(0, -1);
  const pairedHistory: CoachRuntimeMessage[] = [];
  for (let index = 0; index + 1 < rawHistory.length;) {
    const user = rawHistory[index];
    const assistant = rawHistory[index + 1];
    if (user.role === "user" && assistant.role === "assistant") {
      pairedHistory.push(user, assistant);
      index += 2;
    } else {
      index += 1;
    }
  }
  const history = pairedHistory.map((message) => toHistoryMessage(message, model));
  return { history, lastMessage: last.content };
}

const COACH_DEBUG_LOG_LIMIT_BYTES = 1_000_000;
let coachDebugChain: Promise<void> = Promise.resolve();

function coachDebugAppend(seq: string): void {
  if (process.env.COACH_DEBUG_CONTEXT_LOG !== "1") return;
  const filePath = join(getDataRoot(), "coach-debug.log");
  coachDebugChain = coachDebugChain
    .then(async () => {
      try {
        const info = await stat(filePath);
        if (info.size > COACH_DEBUG_LOG_LIMIT_BYTES) {
          await rename(filePath, `${filePath}.1`);
        }
      } catch {
      }
      await appendFileAsync(filePath, `${new Date().toISOString()} [buildContext] ${seq}\n`, "utf8");
    })
    .catch(() => {
    });
}



function isMessageEntry(entry: unknown): entry is {
  type: string;
  id: string;
  message: { role: string; content: unknown };
} {
  return isRecord(entry) && entry.type === "message" && isRecord(entry.message);
}

function redactMessage(message: unknown, secrets: string[]): unknown {
  const content = (message as { content?: unknown })?.content;
  if (typeof content === "string") {
    return { ...(message as object), content: redactRuntimeSecrets(content, secrets) };
  }
  if (Array.isArray(content)) {
    return {
      ...(message as object),
      content: content.map((block) =>
        isRecord(block) && block.type === "text" && typeof block.text === "string"
          ? { ...block, text: redactRuntimeSecrets(block.text, secrets) }
          : block,
      ),
    };
  }
  return message;
}

export function wrapCoachSession(
  session: unknown,
  secrets: string[],
  stopBoundary?: () => string | null,
): unknown {
  const target = session as {
    appendMessage(message: unknown): Promise<string>;
    buildContext(options?: unknown): Promise<{ messages: unknown[] }>;
    getBranch(): Promise<unknown[]>;
  };
  return new Proxy(target, {
    get(proxyTarget, prop, receiver) {
      if (prop === "appendMessage") {
        return async (message: unknown): Promise<string | undefined> => {
          const role = (message as { role?: unknown })?.role;
          if (role === "user") {
            const text = extractMessageText((message as { content?: unknown })?.content);
            if (text === EMPTY_REPLY_NUDGE || text === STREAM_GUARD_NUDGE) return undefined;
            const branch = await proxyTarget.getBranch();
            const last = branch[branch.length - 1];
            if (
              isMessageEntry(last) &&
              last.message.role === "user" &&
              extractMessageText(last.message.content) === text
            ) {
              return last.id;
            }
            return proxyTarget.appendMessage(message);
          }
          if (role === "assistant") {
            const assistant = message as { content?: unknown; stopReason?: unknown };
            const text = extractMessageText(assistant.content);
            const hasToolCalls = Array.isArray(assistant.content)
              && assistant.content.some((c) => isRecord(c) && c.type === "toolCall");
            if (!text.trim() && !hasToolCalls) {
              return undefined;
            }
            const boundary = stopBoundary?.() ?? null;
            if (boundary !== null && !hasToolCalls) {
              if (!boundary) return undefined;
              if (text === boundary && assistant.stopReason === "aborted") {
                return proxyTarget.appendMessage(redactMessage(message, secrets));
              }
              return proxyTarget.appendMessage(
                redactMessage(
                  { ...assistant, content: [{ type: "text", text: boundary }], stopReason: "aborted" },
                  secrets,
                ),
              );
            }
            return proxyTarget.appendMessage(redactMessage(message, secrets));
          }
          return proxyTarget.appendMessage(message);
        };
      }
      if (prop === "buildContext") {
        return async (options?: unknown) => {
          const context = await proxyTarget.buildContext(options);
          const messages = context.messages;
          const last = messages[messages.length - 1];
          const withoutCurrent =
            last && (last as { role?: unknown }).role === "user" ? messages.slice(0, -1) : messages;
          let trimmed = withoutCurrent;
          while (trimmed.length > 0) {
            const firstRole = (trimmed[0] as { role?: unknown }).role;
            if (
              firstRole === "user" || firstRole === "system"
              || firstRole === "compactionSummary" || firstRole === "branchSummary"
            ) break;
            trimmed = trimmed.slice(1);
          }
          try {
            const seq = trimmed.map((m) => {
              const role = (m as { role?: unknown }).role;
              const content = (m as { content?: unknown }).content;
              const hasToolCalls = Array.isArray(content)
                && content.some((c) => isRecord(c) && c.type === "toolCall");
              return hasToolCalls ? `${role}(tool_calls)` : role;
            }).join(" → ");
            coachDebugAppend(seq);
          } catch {
          }
          return { ...context, messages: trimmed };
        };
      }
      const value = Reflect.get(proxyTarget, prop, receiver);
      return typeof value === "function" ? value.bind(proxyTarget) : value;
    },
  });
}

export async function appendUserMessageOnce(session: unknown, text: string): Promise<string> {
  const target = session as {
    appendMessage(message: unknown): Promise<string>;
    getBranch(): Promise<unknown[]>;
  };
  const branch = await target.getBranch();
  const last = branch[branch.length - 1];
  if (
    isMessageEntry(last) &&
    last.message.role === "user" &&
    extractMessageText(last.message.content) === text
  ) {
    return last.id;
  }
  return target.appendMessage({
    role: "user",
    content: [{ type: "text", text }],
    timestamp: Date.now(),
  });
}


const SOURCE_SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "prompts", "skills");

function coachSkillsDir(): string {
  const resourceRoot = process.env.AIMING_COOKIE_RESOURCE_ROOT?.trim();
  return resourceRoot ? resolve(resourceRoot, "skills") : SOURCE_SKILLS_DIR;
}



function safePartialReply(
  value: string | null,
  secrets: string[],
): string | null {
  const redacted = normalizeUserFacingText(redactRuntimeSecrets(value ?? "", secrets));
  return redacted || null;
}

function extractBridgeSecrets(rawRequest: unknown): string[] {
  if (!isRecord(rawRequest) || !isRecord(rawRequest.tool_bridge)) return [];
  return [rawRequest.tool_bridge.bearer_token, rawRequest.tool_bridge.desktop_token]
    .filter((value): value is string => typeof value === "string" && value.length > 0);
}


function collectToolEvents(messages: unknown[]): CoachRuntimeToolEvent[] {
  const events: CoachRuntimeToolEvent[] = [];
  for (const message of messages) {
    if (!isRecord(message) || message.role !== "toolResult" || !isRecord(message.details)) continue;
    const event = message.details.event;
    if (isRecord(event) && (event.type === "knowledge" || event.type === "product_command")) {
      events.push(event as CoachRuntimeToolEvent);
    }
  }
  return events;
}


const MANDATORY_POLICY =
  "\n\nMandatory Coach policy: distinguish measured, deterministic_rule, research_supported, community_consensus, and experimental claims; never invent that an action succeeded; never advise ignoring hits, whether a shot hit, or accuracy; write user-facing plain Chinese without exposing canonical timestamps.";

export const TIME_LINK_DISCIPLINE_POLICY =
  "\n\nReplay-guide discipline: @X.Xs time markers are clickable only when the conversation actually has a topic analysis attached (the user referenced analysis:N, or an analysis was created in this discussion, or its video evidence was opened). In conversations without an attached topic analysis, such as pure summaries or cross-run history comparisons, do not output @X.Xs replay guides; if you need to mention a specific moment, describe the time point in words instead (e.g. “at 51 seconds”), and do not fabricate clickable markers.";

export const LANGUAGE_FOLLOW_POLICY = `

## Reply language (this section takes priority over every language statement elsewhere in the prompt)

- First determine the primary language of the current user message, then reply in that same language; use only that one language for the entire reply, without mixing Chinese and English. If the user asks in English, reply entirely in English; if the user asks in Chinese, reply entirely in Chinese.
- All language requirements elsewhere in the prompt such as “reply in Chinese”, “speak in colloquial Chinese”, or “convert English terms into Chinese wording” apply only when the user message is in Chinese; when the user message is in any other language, this section always governs.
- When replying in English, use the aim community's standard English terms directly (one-to-one with the Chinese wording): 甩枪=flick, 停稳=settle, 刹住 (in the stopping context)=stop the mouse dead, 跟枪=tracking, 横移=strafe, 冲过头/拉过头=overshoot, 刻意拉少一点=underaim, 转火=target switching, 目标阅读=target reading, 重新跟住=reacquisition, 复位 (mouse reset)=reset, 预判=prediction, 小修正=micro-correction, 减速段=decel, 动作分段=submovement, 击杀耗时=TTK, 复测=retest, 低敏/高敏=low sens/high sens, 趴握/抓握/指握=palm/claw/fingertip grip, 大臂/手腕=arm/wrist aiming. Research terms likewise must not be copied verbatim; explain them in plain language, adding the original term in parentheses when precision is needed (开环=open-loop, 闭环=closed-loop, 弹道段=ballistic phase, 手动间歇控制=intermittent manual control). Internal vocabulary such as “cue / teaching prompt” still never appears in the conversation; abbreviations such as SPARC and cm/360 are still kept and explained in plain language on first use.
- Apart from the choice of language itself, every discipline and formatting requirement of the prompt is followed in full, without exception, in any output language: usage and limits of @X.Xs replay markers, the wording for source citations, component and format limits of the data chart section, the rule that numbers and facts must not be rewritten, and the teaching-loop phrasing discipline.
- Most content in the knowledge base (knowledge/ directory) and analysis documents (analyses/) is in Chinese: search as usual, read the Chinese entries and documents as usual, and convey their definitions in the language of the user message when explaining; do not refuse to answer because an entry is in Chinese, and do not paste whole passages of Chinese original text into a non-Chinese reply.`;

export function assembleSystemPrompt(basePrompt: string, skillsBlock: string): string {
  return `${basePrompt}\n\n${skillsBlock}\n\n${MANDATORY_POLICY}${TIME_LINK_DISCIPLINE_POLICY}${LANGUAGE_FOLLOW_POLICY}`;
}


class EmptyAssistantReplyError extends Error {
  readonly fromProviderError: boolean;
  constructor(message: string, fromProviderError = false) {
    super(message);
    this.fromProviderError = fromProviderError;
  }
}

const EMPTY_REPLY_NUDGE = "Your previous reply was empty. Please give a complete answer again, and do not repeat this prompt.";

const EMPTY_REPLY_USER_MESSAGE = "The model returned no content this time. Please try again later.";

const STREAM_GUARD_BLOCK_RUN_MIN = 200;
const STREAM_GUARD_NUDGE = "Your previous reply contained abnormal garbled characters. Please give a complete, normal answer again, and do not repeat this prompt.";
const CORRUPTED_STREAM_USER_MESSAGE = "The model output contained abnormal garbled text and automatic retry did not recover it. Please try again.";
const STREAM_GUARD_ACTIVITY_MESSAGE = "Abnormal output detected, automatically retrying at a lower tier";

function maxBlockRun(text: string): number {
  let max = 0;
  let current = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0x2588) {
      current += 1;
      if (current > max) max = current;
    } else {
      current = 0;
    }
  }
  return max;
}

function degradeThinkingLevel(level: string): string | null {
  switch (level) {
    case "high": return "medium";
    case "medium": return "low";
    case "low": return "minimal";
    default: return null;
  }
}

function responseSchemaFor(_rawRequest: unknown): CoachRuntimeTurnSchema {
  return COACH_RUNTIME_TURN_SCHEMA;
}

export function isRetryableFailureCode(failureCode: string): boolean {
  return failureCode === "service_overloaded"
    || failureCode === "network_transient"
    || failureCode === "local_storage_busy"
    || failureCode === "local_storage_corrupt"
    || failureCode === "trial_provisioning";
}

export function classifyCoachFailureCode(error: unknown): string {
  if (error instanceof ProviderProfileError) return error.code;
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/provisioning_in_flight/i.test(message)) return "trial_provisioning";
  if (/thinking[\s\S]{0,60}not supported for this model/i.test(message)) return "model_protocol_unsupported";
  if (/insufficient balance|insufficient_balance|\b402\b/i.test(message)) return "provider_insufficient_balance";
  if (/insufficient_user_quota|insufficient_quota|quota_exhausted|quota_prehold_insufficient|预扣费额度失败|用户额度不足/i.test(message)) return "quota_exhausted";
  if (/authentication_error|invalid[_ ]?api[_ ]?key|unauthorized|\b401\b|auth_expired/i.test(message)) return "provider_auth_invalid";
  if (/rate.?limit|too many requests|overloaded|service.?unavailable|internal.?error|\b429\b|\b50[0234]\b/i.test(message)) return "service_overloaded";
  if (isTransientProviderError(error)) return "network_transient";
  if (/EBUSY|resource busy or locked/i.test(message)) return "local_storage_busy";
  if (/Invalid JSONL session file|invalid_entry|invalid_session/i.test(message)) return "local_storage_corrupt";
  return "turn_failed";
}

function isTransientProviderError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error ?? "").toLowerCase();
  return /terminated|fetch failed|econnreset|econnrefused|socket hang up|etimedout|timeout|network|connection error|unable to connect|connection refused|connection reset|connection closed/.test(message);
}

const STOPPED_USER_MESSAGE = "Generation stopped.";

function userFacingErrorMessage(error: unknown, stopped: boolean): string {
  if (stopped) return STOPPED_USER_MESSAGE;
  if (error instanceof ProviderProfileError) {
    if (error.code === "unknown_model" || error.code === "unknown_provider") {
      return "The selected model is no longer available. Please choose a model again in Settings → Model service.";
    }
    return "Provider configuration is unavailable. Please check it in Settings and try again.";
  }
  if (error instanceof EmptyAssistantReplyError) {
    return error.fromProviderError ? error.message : EMPTY_REPLY_USER_MESSAGE;
  }
  if (/thinking[\s\S]{0,60}not supported for this model/i.test(error instanceof Error ? error.message : String(error ?? ""))) {
    return "The selected model does not support the current request format (the model protocol has been updated). Please switch models, or update the app and try again.";
  }
  return "Coach cannot complete the reply right now. Please try again later.";
}


export function defaultThinkingLevel(
  model: unknown,
  reasoningEffort?: CoachReasoningEffort,
): Exclude<CoachReasoningEffort, "off"> | undefined {
  if (reasoningEffort === "off") return undefined;
  if (reasoningEffort === "minimal" || reasoningEffort === "low"
    || reasoningEffort === "medium" || reasoningEffort === "high") {
    return reasoningEffort;
  }
  if (!isRecord(model)) return undefined;
  return model.reasoning === true ? "high" : undefined;
}

function extractAssistantText(message: unknown): string | null {
  if (!isRecord(message) || message.role !== "assistant") return null;
  const content = message.content;
  if (!Array.isArray(content)) return null;
  const text = content
    .filter((block) => isRecord(block) && block.type === "text" && typeof block.text === "string")
    .map((block) => (block as { text: string }).text.trim())
    .filter((text) => text.length > 0)
    .join("\n");
  return text.length > 0 ? text : null;
}


export async function runCoachTurn(
  rawRequest: unknown,
  options: TurnOptions = {},
): Promise<CoachRuntimeTurnResponse> {
  const turnStartedAt = performance.now();
  const responseSchema = responseSchemaFor(rawRequest);
  const responseRunId = isRecord(rawRequest) && typeof rawRequest.run_id === "string"
    ? rawRequest.run_id
    : null;
  const secrets = [...extractRuntimeSecrets(rawRequest), ...extractBridgeSecrets(rawRequest)];

  let unsubscribe: (() => void) | null = null;
  const analysisRefs: string[] = [];
  const deepReadAnalysisRefs: string[] = [];
  const recordAnalysisRead = (analysisId: number, subject = false) => {
    const ref = `analysis:${analysisId}`;
    if (subject) {
      if (!analysisRefs.includes(ref)) analysisRefs.push(ref);
      const deepIndex = deepReadAnalysisRefs.indexOf(ref);
      if (deepIndex !== -1) deepReadAnalysisRefs.splice(deepIndex, 1);
      return;
    }
    if (!analysisRefs.includes(ref) && !deepReadAnalysisRefs.includes(ref)) {
      deepReadAnalysisRefs.push(ref);
    }
  };
  let activeRunId: string | null = null;
  let partialRevision = 0;
  let thinkingBuffer = "";
  let activitySequence = 0;
  let lastPartialText: string | null = null;
  let lastPresentationSignature: string | null = null;
  let lastRawPartialText: string | null = null;
  let lastPartialAt = 0;
  const streamGuardEnabled = process.env.AIMING_COOKIE_STREAM_GUARD !== "0";
  let breakerTripped = false;
  let breakerRetryUsed = false;
  let breakerMaxRun = 0;
  let firstProviderEventMs: number | null = null;
  let firstTextDeltaMs: number | null = null;
  let firstSafeTextMs: number | null = null;
  let providerRounds = 0;
  let providerMs = 0;
  const providerRoundMs: number[] = [];
  let toolMs = 0;
  let repairMs = 0;
  const providerStarts: number[] = [];
  const toolStarts = new Map<string, number>();
  let collectedToolEvents: CoachRuntimeToolEvent[] = [];
  const stopSignal = options.signal ?? null;
  let abortOnStopSignal: (() => void) | null = null;
  const seenSkillReads = new Set<string>();
  const recordSkillRead = (skillName: string) => {
    if (seenSkillReads.has(skillName)) return;
    seenSkillReads.add(skillName);
    collectedToolEvents.push({ type: "skill", skill_name: skillName });
  };
  const withTerminalPresentation = (
    response: CoachRuntimeTurnResponse,
    rawText: string | null,
    generationStatus: "stopped" | "failed",
    runId: string | null,
  ): CoachRuntimeTurnResponse => {
    response.presentation = rawText === null
      ? null
      : splitPresentation(rawText, generationStatus, {
          revision: partialRevision + 1,
          messageId: runId,
          runId,
          secrets,
        });
    return response;
  };

  try {
    const request = parseRequest(rawRequest);
    const isStopRequested = (): boolean =>
      stopRequested.has(request.run_id) || stopSignal?.aborted === true;
    const stoppedFailureResponse = () =>
      withTerminalPresentation(
        failureResponse(
          makeError({
            category: "coach_runtime",
            code: "stopped",
            message: STOPPED_USER_MESSAGE,
            retryable: true,
          }),
          [],
          request.schema_version,
          collectedToolEvents,
          lastPartialText ? safePartialReply(lastPartialText, secrets) : null,
          request.run_id,
          analysisRefs,
          deepReadAnalysisRefs,
        ),
        lastRawPartialText ?? lastPartialText,
        "stopped",
        request.run_id,
      );
    const resolved = await resolveProviderModel(request.model);
    const { history, lastMessage } = splitConversation(request.messages, resolved.model);

    const { AgentHarness, InMemorySessionRepo, loadSkills, formatSkillsForSystemPrompt } = (await loadPiAgent()) as {
      AgentHarness: new (opts: Record<string, unknown>) => InstanceType<typeof Object> & {
        prompt: (text: string) => Promise<unknown>;
        subscribe: (listener: (event: any, signal?: AbortSignal) => Promise<void> | void) => () => void;
        on: (type: string, handler: (event: any) => unknown) => unknown;
        abort: () => Promise<unknown>;
        steer: (text: string) => Promise<void>;
        followUp: (text: string) => Promise<void>;
        setSteeringMode: (mode: CoachDrainMode) => Promise<void>;
        setFollowUpMode: (mode: CoachDrainMode) => Promise<void>;
        compact: (customInstructions?: string) => Promise<unknown>;
        getThinkingLevel: () => string;
        setThinkingLevel: (level: string) => Promise<void>;
      };
      InMemorySessionRepo: new () => {
        create: () => Promise<{
          appendMessage: (message: unknown) => Promise<string>;
        }>;
      };
      loadSkills: (env: unknown, dirs: string) => Promise<{ skills: unknown[]; diagnostics: unknown[] }>;
      formatSkillsForSystemPrompt: (skills: unknown[]) => string;
    };
    const { NodeExecutionEnv } = (await loadPiNodeEnv()) as {
      NodeExecutionEnv: new (opts: { cwd: string }) => unknown;
    };

    const env = new NodeExecutionEnv({ cwd: getDataRoot() });

    const skills = (await loadSkills(skillsExecutionEnv(env as Record<string, unknown>), coachSkillsDir())).skills;

    const introSessionActive = isIntroSession(threadIdFromSessionId(request.session_id));
    const modelSkills = skills.filter((skill) => (skill as { name?: unknown }).name !== "intro-session");
    const introSkill = introSessionActive
      ? skills.find((skill) => (skill as { name?: unknown }).name === "intro-session")
      : undefined;
    const introSkillBlock = introSkill
      ? `\n\n<intro_session_skill>\n${(introSkill as { content?: unknown }).content ?? ""}\n</intro_session_skill>`
      : "";

    const session = options.session
      ? wrapCoachSession(options.session, secrets, () =>
          isStopRequested() ? (lastRawPartialText ?? "") : null)
      : await (async () => {
          const repo = new InMemorySessionRepo();
          const memorySession = await repo.create();
          for (const historyMessage of history) {
            await memorySession.appendMessage(historyMessage);
          }
          return memorySession;
        })();

    const baseSystemPrompt = resolveSystemPrompt(request.system_prompt);
    const systemPrompt = (context: { resources: { skills?: unknown[] } }) =>
      assembleSystemPrompt(
        baseSystemPrompt + introSkillBlock,
        formatSkillsForSystemPrompt(context.resources.skills ?? []),
      );

    const dataRoot = getDataRoot();
    // Read-only file tools plus product commands and web search. FORBIDDEN_TOOL_NAMES
    // (contracts.ts) gates the list before it reaches the AgentHarness, so shell/exec
    // and file-mutation tools are never offered to the model.
    const tools = [
      await createReadTool(dataRoot),
      await createLsTool(dataRoot),
      await createGrepTool(dataRoot),
      await createFindTool(dataRoot),
      createProductCommandTool(request.tool_bridge ?? null, {
        ownerId: request.user_id,
      }),
      ...await createWebSearchTools(),
    ].filter((tool) => !isToolForbidden(tool.name));

    const harnessModels: PiModels = options.streamFn
      ? Object.assign(Object.create(resolved.models), {
          streamSimple: options.streamFn as PiModels["streamSimple"],
        })
      : wrapModelsWithResilientFetch(resolved.models, adaptiveThinkingFetch());

    if (stopSignal) {
      const baseStreamSimple = harnessModels.streamSimple.bind(harnessModels);
      harnessModels.streamSimple = ((model: unknown, context: unknown, streamOptions?: Record<string, unknown>) => {
        if (streamOptions?.signal) return baseStreamSimple(model, context, streamOptions);
        return baseStreamSimple(model, context, { ...(streamOptions ?? {}), signal: stopSignal });
      }) as PiModels["streamSimple"];
    }

    const thinkingLevel = defaultThinkingLevel(resolved.model, request.model.reasoning_effort);

    const harness = new AgentHarness({
      env,
      session,
      models: harnessModels,
      systemPrompt,
      tools,
      model: resolved.model,
      resources: { skills: modelSkills },
      streamOptions: { maxRetries: 2, timeoutMs: 480_000, maxRetryDelayMs: 15_000 },
      retry: { enabled: true, maxRetries: 2, baseDelayMs: 1_000 },
      ...(thinkingLevel ? { thinkingLevel } : {}),
    });

    registerCompactionFallback(harness, {
      models: harnessModels,
      model: resolved.model,
      thinkingLevel,
      estimateMessage: estimateMessageTokensCjkAware,
    });

    abortOnStopSignal = () => {
      harness.abort().catch((error) => {
        console.error("[coach] harness abort failed", error);
      });
    };
    if (stopSignal) {
      if (stopSignal.aborted) abortOnStopSignal();
      else stopSignal.addEventListener("abort", abortOnStopSignal, { once: true });
    }

    const publishActivity = async (
      activity: Omit<CoachActivityUpdate, "sequence">,
    ): Promise<void> => {
      if (!options.onActivity) return;
      await options.onActivity({ sequence: ++activitySequence, ...activity });
    };

    const publishPartial = async (
      rawText: string | null,
      force = false,
      thinkingChanged = false,
      legacyText?: string | null,
    ): Promise<void> => {
      if (!options.onPartial) return;
      const text = legacyText !== undefined
        ? legacyText
        : (rawText === null ? null : safePartialReply(rawText, secrets));
      const presentation = rawText === null
        ? null
        : splitPresentation(rawText, "streaming", {
            messageId: request.run_id,
            runId: request.run_id,
            secrets,
          });
      const presentationSignature = presentation === null
        ? ""
        : presentation.segments
            .map((segment) => (segment.kind === "openui" ? `o:${segment.source.length}` : `t:${segment.text.length}`))
            .join("|");
      const presentationChanged = presentationSignature !== lastPresentationSignature;
      const hasOpenUi = presentation?.segments.some((segment) => segment.kind === "openui") ?? false;
      if (text === null && !thinkingChanged && !hasOpenUi) return;
      if (text === lastPartialText && !thinkingChanged && !presentationChanged) return;
      const now = performance.now();
      const sentenceBoundary = /[。！？.!?]$/.test(text ?? "");
      const thinkingOnly = text === null || text === lastPartialText;
      if (!force && thinkingOnly && now - lastPartialAt < 200) return;
      if (!force && !thinkingOnly && partialRevision > 0 && now - lastPartialAt < 80 && !sentenceBoundary) return;
      partialRevision += 1;
      lastPartialText = text;
      lastPresentationSignature = presentationSignature;
      lastPartialAt = now;
      firstSafeTextMs ??= Math.max(0, Math.round(now - turnStartedAt));
      await options.onPartial({
        revision: partialRevision,
        text,
        presentation: presentation === null
          ? null
          : {
              ...presentation,
              revision: partialRevision,
              message_id: request.run_id,
              run_id: request.run_id,
            },
        thinking_text: thinkingBuffer || null,
        elapsed_ms: Math.max(0, Math.round(now - turnStartedAt)),
        provider_rounds: providerRounds,
      });
    };

    unsubscribe = harness.subscribe(async (event) => {
      const now = performance.now();
      const eventType: string = event.type;

      if (eventType === "before_provider_request") {
        providerRounds += 1;
        providerStarts.push(now);
        firstProviderEventMs ??= Math.max(0, Math.round(now - turnStartedAt));
        return;
      }

      if (eventType === "message_start" && isRecord(event.message) && event.message.role === "assistant") {
        await publishActivity({
          kind: "thinking",
          state: "started",
          thinking_text: thinkingBuffer.trim() ? thinkingBuffer : null,
        });
        thinkingBuffer = "";
        if (!isStopRequested()) lastRawPartialText = null;
        return;
      }

      if (eventType === "message_end" && isRecord(event.message) && event.message.role === "assistant") {
        const providerStartedAt = providerStarts.shift();
        if (providerStartedAt !== undefined) {
          const roundMs = Math.max(0, Math.round(now - providerStartedAt));
          providerRoundMs.push(roundMs);
          providerMs += roundMs;
        }
        return;
      }

      if (eventType === "tool_execution_start") {
        toolStarts.set(event.toolCallId, now);
        const commandName = isRecord(event.args) && typeof event.args.command_name === "string"
          ? event.args.command_name.slice(0, 96)
          : undefined;
        await publishActivity({
          kind: "tool",
          state: "started",
          tool_call_id: event.toolCallId,
          tool_name: event.toolName,
          command_name: commandName,
          args_preview: summarizeForUi(event.args, 400),
        });
        return;
      }

      if (eventType === "tool_execution_end") {
        const toolStartedAt = toolStarts.get(event.toolCallId);
        if (toolStartedAt !== undefined) {
          toolMs += Math.max(0, now - toolStartedAt);
          toolStarts.delete(event.toolCallId);
        }
        const detailEvent = isRecord(event.result) && isRecord(event.result.details)
          ? event.result.details.event
          : null;
        const commandUiEvent = isRecord(detailEvent) && detailEvent.type === "product_command" && isRecord(detailEvent.ui_event)
          ? detailEvent.ui_event
          : undefined;
        const commandName = isRecord(detailEvent) && typeof detailEvent.command_name === "string"
          ? detailEvent.command_name
          : undefined;
        await publishActivity({
          kind: "tool",
          state: event.isError ? "failed" : "completed",
          tool_call_id: event.toolCallId,
          tool_name: event.toolName,
          ...(commandName ? { command_name: commandName } : {}),
          ...(commandUiEvent ? { ui_event: commandUiEvent } : {}),
          ...(toolStartedAt !== undefined ? { duration_ms: Math.max(0, Math.round(now - toolStartedAt)) } : {}),
          result_preview: summarizeForUi(event.result, 600) ?? (event.isError ? "tool error" : undefined),
        });
        if (isRecord(detailEvent) && (detailEvent.type === "knowledge" || detailEvent.type === "product_command")) {
          collectedToolEvents.push(detailEvent as CoachRuntimeToolEvent);
        }
        return;
      }

      if (eventType === "after_provider_response") {
        const status = (event as { status?: unknown }).status;
        if (typeof status === "number" && status >= 400) {
          try {
            appendFileSync(
              join(getDataRoot(), "coach-error.log"),
              `${new Date().toISOString()} [coach-turn] provider HTTP ${status} run=${request.run_id}\n`,
              "utf8",
            );
          } catch {
          }
        }
        return;
      }

      if (eventType === "queue_update") {
        lastSteerCount = Array.isArray(event.steer) ? event.steer.length : 0;
        lastFollowUpCount = Array.isArray(event.followUp) ? event.followUp.length : 0;
        await publishActivity({
          kind: "queue",
          state: "updated",
          steer_count: lastSteerCount,
          follow_up_count: lastFollowUpCount,
          next_turn_count: Array.isArray(event.nextTurn) ? event.nextTurn.length : nextTurnTexts.length,
        });
        return;
      }

      if (
        eventType === "message_update"
        && isRecord(event.assistantMessageEvent)
        && event.assistantMessageEvent.type === "thinking_delta"
        && typeof event.assistantMessageEvent.delta === "string"
      ) {
        thinkingBuffer = `${thinkingBuffer}${event.assistantMessageEvent.delta}`.slice(-8_000);
        await publishPartial(lastRawPartialText, false, true, lastPartialText);
        return;
      }

      if (eventType === "message_update" && isRecord(event.assistantMessageEvent) && event.assistantMessageEvent.type === "text_delta") {
        firstTextDeltaMs ??= Math.max(0, Math.round(now - turnStartedAt));
        const partialText = extractAssistantText(event.message);
        if (!isStopRequested()) lastRawPartialText = partialText;
        if (streamGuardEnabled && !breakerTripped && partialText !== null) {
          const maxRun = maxBlockRun(partialText);
          if (maxRun >= STREAM_GUARD_BLOCK_RUN_MIN) {
            breakerTripped = true;
            breakerMaxRun = maxRun;
            harness.abort().catch((error) => {
              console.error("[coach] harness abort failed", error);
            });
          }
        }
        await publishPartial(partialText);
        return;
      }
    });

    if (activeTurns.has(request.run_id)) {
      throw new Error("Duplicate active Coach run id");
    }
    activeRunId = request.run_id;
    const nextTurnTexts: string[] = [];
    let lastSteerCount = 0;
    let lastFollowUpCount = 0;
    const queueTarget: TurnQueueTarget = {
      enqueue: async (kind, text) => {
        if (kind === "steer") return harness.steer(text);
        if (kind === "follow_up") return harness.followUp(text);
        nextTurnTexts.push(text);
        await publishActivity({
          kind: "queue",
          state: "updated",
          steer_count: lastSteerCount,
          follow_up_count: lastFollowUpCount,
          next_turn_count: nextTurnTexts.length,
        });
      },
      setDrainMode: (kind, mode) => {
        if (kind === "steer") return harness.setSteeringMode(mode);
        if (kind === "follow_up") return harness.setFollowUpMode(mode);
        return Promise.resolve();
      },
    };
    activeTurns.set(request.run_id, {
      abort: () => {
        harness.abort().catch((error) => {
          console.error("[coach] harness abort failed", error);
        });
      },
      queue: queueTarget,
    });

    if (isStopRequested()) {
      return stoppedFailureResponse();
    }

    try {
      const shouldCompact = isStopRequested()
        ? false
        : await shouldCompactNow(
            session,
            (resolved.model as { contextWindow?: number }).contextWindow ?? 0,
          );
      if (shouldCompact) {
        await publishActivity({ kind: "compaction", state: "started" });
        try {
          await harness.compact(COMPACTION_CLEANUP_CUSTOM_INSTRUCTIONS);
          await publishActivity({ kind: "compaction", state: "completed" });
        } catch (compactionError) {
          await publishActivity({ kind: "compaction", state: "failed" });
          throw compactionError;
        }
      }
    } catch (compactionError) {
      try {
        appendFileSync(
          join(getDataRoot(), "coach-error.log"),
          `${new Date().toISOString()} [coach-turn] compaction skipped: ${compactionError instanceof Error ? compactionError.message : String(compactionError)}\n`,
          "utf8",
        );
      } catch {
      }
    }
    if (isStopRequested()) {
      return stoppedFailureResponse();
    }

    const explicitRefIds = [
      ...explicitAnalysisRefsFromText(
        typeof lastMessage === "string" ? lastMessage : JSON.stringify(lastMessage ?? ""),
      ),
      ...(request.context_refs ?? []).map((ref) => Number(ref.slice("analysis:".length))),
    ];
    for (const id of explicitRefIds) {
      recordAnalysisRead(id, true);
    }
    let replyMessage = await runScopedSkillReads(recordSkillRead, () =>
      runScopedAnalysisReads(recordAnalysisRead, () => harness.prompt(lastMessage)),
    );
    while (nextTurnTexts.length > 0 && !isStopRequested() && !breakerTripped) {
      replyMessage = await runScopedSkillReads(recordSkillRead, () =>
        harness.prompt(nextTurnTexts.shift()!),
      );
    }
    let turnUsage = extractUsage(replyMessage);

    if (isStopRequested()) {
      return stoppedFailureResponse();
    }

    if (isRecord(replyMessage) && replyMessage.stopReason === "error") {
      const interruptedText = extractAssistantText(replyMessage);
      if (interruptedText !== null) {
        return withTerminalPresentation(
          failureResponse(
            makeError({
              category: "coach_runtime",
              code: "provider_stream_interrupted",
              message: "The reply stream was interrupted. The generated part has been kept, and you can retry directly.",
              retryable: true,
            }),
            [],
            request.schema_version,
            collectedToolEvents,
            safePartialReply(interruptedText, secrets),
            request.run_id,
            analysisRefs,
            deepReadAnalysisRefs,
            turnUsage,
          ),
          interruptedText,
          "failed",
          request.run_id,
        );
      }
    }

    let isAborted = isRecord(replyMessage) && replyMessage.stopReason === "aborted";
    let isError = isRecord(replyMessage) && replyMessage.stopReason === "error";
    let rawReply = extractAssistantText(replyMessage);

    if (breakerTripped && !breakerRetryUsed && !isStopRequested()) {
      breakerRetryUsed = true;
      breakerTripped = false;
      try {
        appendFileSync(
          join(getDataRoot(), "coach-error.log"),
          `${new Date().toISOString()} [stream-guard] run=${request.run_id} max_run=${breakerMaxRun} action=abort_retry_degraded\n`,
          "utf8",
        );
      } catch {
      }
      await publishActivity({
        kind: "stream_guard",
        state: "retried",
        message: STREAM_GUARD_ACTIVITY_MESSAGE,
      });
      const originalThinkingLevel = harness.getThinkingLevel();
      const degradedThinkingLevel = degradeThinkingLevel(originalThinkingLevel);
      if (degradedThinkingLevel !== null && degradedThinkingLevel !== originalThinkingLevel) {
        try {
          await harness.setThinkingLevel(degradedThinkingLevel);
        } catch (thinkingError) {
          console.error("[coach] stream guard thinking degrade failed", thinkingError);
        }
      }
      replyMessage = await runScopedSkillReads(recordSkillRead, () =>
        runScopedAnalysisReads(recordAnalysisRead, () => harness.prompt(STREAM_GUARD_NUDGE)),
      );
      if (degradedThinkingLevel !== null && degradedThinkingLevel !== originalThinkingLevel) {
        try {
          await harness.setThinkingLevel(originalThinkingLevel);
        } catch (thinkingError) {
          console.error("[coach] stream guard thinking restore failed", thinkingError);
        }
      }
      turnUsage = extractUsage(replyMessage);
      isAborted = isRecord(replyMessage) && replyMessage.stopReason === "aborted";
      isError = isRecord(replyMessage) && replyMessage.stopReason === "error";
      if (isError && !isAborted) {
        const interruptedText = extractAssistantText(replyMessage);
        if (interruptedText !== null) {
          return withTerminalPresentation(
            failureResponse(
              makeError({
                category: "coach_runtime",
                code: "provider_stream_interrupted",
                message: "The reply stream was interrupted. The generated part has been kept, and you can retry directly.",
                retryable: true,
              }),
              [],
              request.schema_version,
              collectedToolEvents,
              safePartialReply(interruptedText, secrets),
              request.run_id,
              analysisRefs,
              deepReadAnalysisRefs,
              turnUsage,
            ),
            interruptedText,
            "failed",
            request.run_id,
          );
        }
      }
      rawReply = extractAssistantText(replyMessage);
    }

    if (breakerTripped) {
      const corruptedText = extractAssistantText(replyMessage) ?? lastPartialText;
      return withTerminalPresentation(
        failureResponse(
          makeError({
            category: "coach_runtime",
            code: "corrupted_stream",
            message: CORRUPTED_STREAM_USER_MESSAGE,
            retryable: true,
          }),
          [],
          request.schema_version,
          collectedToolEvents,
          corruptedText !== null ? safePartialReply(corruptedText, secrets) : null,
          request.run_id,
          analysisRefs,
          deepReadAnalysisRefs,
          turnUsage,
        ),
        corruptedText,
        "failed",
        request.run_id,
      );
    }

    if (rawReply === null && !isAborted && !isError && !isStopRequested()) {
      replyMessage = await runScopedSkillReads(recordSkillRead, () =>
        runScopedAnalysisReads(recordAnalysisRead, () => harness.prompt(EMPTY_REPLY_NUDGE)),
      );
      turnUsage = extractUsage(replyMessage);
      isAborted = isRecord(replyMessage) && replyMessage.stopReason === "aborted";
      isError = isRecord(replyMessage) && replyMessage.stopReason === "error";
      if (isError && !isAborted) {
        const interruptedText = extractAssistantText(replyMessage);
        if (interruptedText !== null) {
          return withTerminalPresentation(
            failureResponse(
              makeError({
                category: "coach_runtime",
                code: "provider_stream_interrupted",
                message: "The reply stream was interrupted. The generated part has been kept, and you can retry directly.",
                retryable: true,
              }),
              [],
              request.schema_version,
              collectedToolEvents,
              safePartialReply(interruptedText, secrets),
              request.run_id,
              analysisRefs,
              deepReadAnalysisRefs,
              turnUsage,
            ),
            interruptedText,
            "failed",
            request.run_id,
          );
        }
      }
      rawReply = extractAssistantText(replyMessage);
    }

    if (rawReply === null) {
      try {
        appendFileSync(
          join(getDataRoot(), "coach-error.log"),
          `${new Date().toISOString()} [coach-turn] replyMessage=${JSON.stringify(replyMessage)}\n`,
          "utf8",
        );
      } catch {
      }
    }

    if (rawReply === null) {
      if (isAborted) {
        return withTerminalPresentation(
          failureResponse(
            makeError({
              category: "coach_runtime",
              code: "stopped",
              message: STOPPED_USER_MESSAGE,
              retryable: true,
            }),
            [],
            request.schema_version,
            collectedToolEvents,
            lastPartialText ? safePartialReply(lastPartialText, secrets) : null,
            request.run_id,
            analysisRefs,
            deepReadAnalysisRefs,
          ),
          lastRawPartialText ?? lastPartialText,
          "stopped",
          request.run_id,
        );
      }
      const providerError = isRecord(replyMessage) && typeof replyMessage.errorMessage === "string"
        ? replyMessage.errorMessage
        : null;
      throw new EmptyAssistantReplyError(
        isError
          ? providerError ?? "Provider returned an error response"
          : "Provider returned an empty assistant reply",
        isError,
      );
    }

    const redactedReply = redactRuntimeSecrets(rawReply, secrets);
    const reply = normalizeUserFacingText(redactedReply);
    await publishPartial(rawReply, true);

    const response = successResponse(
      reply,
      [],
      request.schema_version,
      collectedToolEvents,
      request.run_id,
      analysisRefs,
      deepReadAnalysisRefs,
      turnUsage,
    );
    response.presentation = splitPresentation(rawReply, "completed", {
      revision: partialRevision + 1,
      messageId: request.run_id,
      runId: request.run_id,
      secrets,
    });
    return response;
  } catch (error) {
    const stopped = stopSignal?.aborted === true
      || (activeRunId !== null && stopRequested.has(activeRunId));
    // eslint-disable-next-line no-console
    console.error("[coach-turn] turn failed:", error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : error);
    try {
      appendFileSync(
        join(getDataRoot(), "coach-error.log"),
        `${new Date().toISOString()} [coach-turn] ${error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error)}\n`,
        "utf8",
      );
    } catch {
    }
    const failureCode = stopped ? "stopped" : classifyCoachFailureCode(error);
    const deterministicFailure =
      failureCode === "quota_exhausted"
      || failureCode === "provider_auth_invalid"
      || failureCode === "provider_insufficient_balance";
    return withTerminalPresentation(
      failureResponse(
        makeError({
          category: "coach_runtime",
          code: failureCode,
          message: userFacingErrorMessage(error, stopped),
          retryable: stopped
            || isRetryableFailureCode(failureCode)
            || (error instanceof EmptyAssistantReplyError && !deterministicFailure),
        }),
        [],
        responseSchema,
        collectedToolEvents,
        lastPartialText ? safePartialReply(lastPartialText, secrets) : null,
        responseRunId,
        analysisRefs,
        deepReadAnalysisRefs,
      ),
      lastRawPartialText ?? lastPartialText,
      stopped ? "stopped" : "failed",
      responseRunId,
    );
  } finally {
    unsubscribe?.();
    if (stopSignal && abortOnStopSignal) stopSignal.removeEventListener("abort", abortOnStopSignal);
    if (activeRunId !== null) {
      activeTurns.delete(activeRunId);
      stopRequested.delete(activeRunId);
    }
    if (options.onComplete) {
      const completedAt = performance.now();
      for (const startedAt of providerStarts.splice(0)) {
        const roundMs = Math.max(0, Math.round(completedAt - startedAt));
        providerRoundMs.push(roundMs);
        providerMs += roundMs;
      }
      for (const startedAt of toolStarts.values()) {
        toolMs += Math.max(0, completedAt - startedAt);
      }
      await options.onComplete({
        total_ms: Math.max(0, Math.round(completedAt - turnStartedAt)),
        first_provider_event_ms: firstProviderEventMs,
        first_text_delta_ms: firstTextDeltaMs,
        first_safe_text_ms: firstSafeTextMs,
        provider_rounds: providerRounds,
        provider_ms: providerMs,
        provider_round_ms: providerRoundMs,
        tool_ms: Math.max(0, Math.round(toolMs)),
        repair_ms: Math.max(0, Math.round(repairMs)),
      });
    }
  }
}
