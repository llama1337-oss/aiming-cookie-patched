/**
 * coach_presentation.v1 frontend consumption layer (ARCHITECTURE §5.3).
 *
 * Presentation boundaries are supplied by the sidecar projection (block C); this module does only three things:
 * 1. For raw reply text during the compatibility period, perform openui fence splitting with the same semantics as the frozen contract;
 * 2. Validate segment budget/library identity and derive frontend-local render state (rendering|ready|degraded|failed);
 * 3. Build @ToAssistant gestures into coach_ui_action.v1 (action permissions per the contract).
 *
 * The splitting grammar must match `webapp/coach-runtime/test/fixtures/presentation/split-fixtures.json`
 * exactly (these fixtures constrain both the sidecar and the frontend compatibility layer).
 */

export const COACH_PRESENTATION_SCHEMA = "coach_presentation.v1" as const;
export const OPENUI_FENCE_LANG = "openui-lang";
export const MAX_OPENUI_SEGMENT_BYTES = 64 * 1024;
export const MAX_OPENUI_SEGMENTS = 1;
export const MAX_OPENUI_CHARTS = 2;

/**
 * Component library identity (single source: shared by prompt generation and the runtime Renderer).
 * Values match the frozen values in sidecar `src/presentation/types.ts`;
 * consistency is asserted across files by tests; any change must be synced on both sides.
 */
export const COACH_OPENUI_LIBRARY_ID = "coach-openui";
export const COACH_OPENUI_LIBRARY_VERSION = "1.1.0";

export type CoachGenerationStatus =
  | "streaming"
  | "completed"
  | "stopped"
  | "interrupted"
  | "failed";

/** Frozen cause enum from §5.3 (the frontend render side uses only these values too). */
export type CoachPresentationCause =
  | "parse_error"
  | "unknown_component"
  | "render_error"
  | "unsupported_library"
  | "budget_exceeded"
  | "process_interrupted"
  | "stopped";

export type CoachPresentationTextSegment = {
  id: string;
  kind: "text";
  text: string;
};

export type CoachPresentationOpenUiSegment = {
  id: string;
  kind: "openui";
  library_id: string;
  library_version: string;
  source: string;
};

export type CoachPresentationSegment =
  | CoachPresentationTextSegment
  | CoachPresentationOpenUiSegment;

export type CoachPresentation = {
  schema_version: typeof COACH_PRESENTATION_SCHEMA;
  message_id: string | number | null;
  run_id: string | null;
  /** Monotonically increasing; an old revision must not overwrite newer state. */
  revision: number;
  generation_status: CoachGenerationStatus;
  cause?: CoachPresentationCause;
  segments: CoachPresentationSegment[];
};

export type CoachUiActionV1 = {
  schema_version: "coach_ui_action.v1";
  interaction_id: string;
  message_id: string | number | null;
  segment_id: string;
  kind: "to_assistant";
  message: string;
};

export type OpenUIRenderState = "rendering" | "ready" | "degraded" | "failed";

export type DerivedOpenUIRenderState = {
  state: OpenUIRenderState;
  cause?: CoachPresentationCause;
};

export type SegmentDraft =
  | { kind: "text"; text: string }
  | { kind: "openui"; source: string };

type LinePart = { content: string; eol: string };

function splitLines(input: string): LinePart[] {
  const lines: LinePart[] = [];
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (char === "\n") {
      lines.push({ content: input.slice(start, index), eol: "\n" });
      start = index + 1;
      continue;
    }
    if (char === "\r") {
      if (input[index + 1] === "\n") {
        lines.push({ content: input.slice(start, index), eol: "\r\n" });
        index += 1;
      } else {
        lines.push({ content: input.slice(start, index), eol: "\r" });
      }
      start = index + 1;
    }
  }
  if (start < input.length) lines.push({ content: input.slice(start), eol: "" });
  return lines;
}

type Fence = { char: "`" | "~"; count: number };

function parseFenceLine(line: string): { fence: Fence; info: string } | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  return {
    fence: { char: match[1]![0] as "`" | "~", count: match[1]!.length },
    info: match[2]!,
  };
}

function closingFence(line: string): Fence | null {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!match) return null;
  return { char: match[1]![0] as "`" | "~", count: match[1]!.length };
}

/** Only a backtick fence whose info is exactly openui-lang is a UI segment (case-sensitive). */
function isOpenUIOpener(fence: Fence, info: string): boolean {
  return fence.char === "`" && info.replace(/[ \t]+$/, "") === OPENUI_FENCE_LANG;
}

/**
 * Mid-stream, a partial line may grow into an openui opening fence (e.g. "```openui-la"):
 * hold it back from display so fence markers or half-written DSL do not leak into text.
 */
function isPotentialOpenUIOpener(line: string): boolean {
  const match = /^ {0,3}(`+)(.*)$/.exec(line);
  if (!match) return false;
  const ticks = match[1]!;
  const rest = match[2]!;
  if (ticks.length < 3) return rest.length === 0;
  if (OPENUI_FENCE_LANG.startsWith(rest)) return true;
  return new RegExp(`^${OPENUI_FENCE_LANG}[ \\t]+$`).test(rest);
}

/**
 * Compatibility-period text splitting: same semantics as the frozen fixtures.
 * - openui fence: the opening fence line is consumed together with its newline; DSL source passes through;
 *   the trailing newline of the closing fence line belongs to the following text (frozen fixture semantics).
 * - Plain fence (python/no tag/similar language tag): removed along with its content;
 *   removal swallows one blank line before the fence block (frozen paragraph-collapsing semantics),
 *   and the closing line produces no extra blank line.
 * - Unclosed openui fence: DSL received so far is returned as an in-progress openui segment.
 * - Unclosed plain fence: swallow the remainder after it (consistent with existing normalizeUserFacingText).
 * - CRLF: both detection and content work with CRLF.
 */
export function splitOpenUISegments(input: string): SegmentDraft[] {
  if (!input) return [];
  const lines = splitLines(input);
  const drafts: SegmentDraft[] = [];
  let text = "";

  const flushText = (): void => {
    if (!text) return;
    drafts.push({ kind: "text", text });
    text = "";
  };

  const consumeOpenUI = (openerIndex: number): number => {
    const opener = parseFenceLine(lines[openerIndex]!.content)!.fence;
    let source = "";
    let index = openerIndex + 1;
    let closed = false;
    for (; index < lines.length; index += 1) {
      const line = lines[index]!;
      const close = closingFence(line.content);
      if (close && close.char === opener.char && close.count >= opener.count) {
        closed = true;
        break;
      }
      source += line.content + line.eol;
    }
    flushText();
    // The newline before the closing fence is a structural separator, not part of the DSL.
    if (closed) source = source.replace(/\r\n$/, "").replace(/\n$/, "").replace(/\r$/, "");
    if (source) drafts.push({ kind: "openui", source });
    if (!closed) return lines.length;
    // The newline of the closing fence line belongs to the following text.
    text += lines[index]!.eol;
    return index + 1;
  };

  const consumeOrdinaryFence = (openerIndex: number): number => {
    const opener = parseFenceLine(lines[openerIndex]!.content)!.fence;
    let index = openerIndex + 1;
    let closed = false;
    for (; index < lines.length; index += 1) {
      const close = closingFence(lines[index]!.content);
      if (close && close.char === opener.char) {
        closed = true;
        break;
      }
    }
    if (!closed) return lines.length;
    // Neither the closing line's trailing newline nor the blank line right after it enters text (frozen inter-block
    // collapsing semantics: after removing a plain fence, only the blank line before the fence is kept).
    let next = index + 1;
    if (next < lines.length && lines[next]!.content === "") next += 1;
    return next;
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const parsed = parseFenceLine(line.content);
    if (parsed && isOpenUIOpener(parsed.fence, parsed.info)) {
      index = consumeOpenUI(index);
      continue;
    }
    if (parsed) {
      index = consumeOrdinaryFence(index);
      continue;
    }
    // Last line has no complete newline yet and may grow into an openui opening fence: hold it, do not emit a partial fence.
    const pendingLine =
      index === lines.length - 1 && (line.eol === "" || line.eol === "\r");
    if (pendingLine && isPotentialOpenUIOpener(line.content)) {
      index += 1;
      continue;
    }
    text += line.content + line.eol;
    index += 1;
  }
  flushText();
  return drafts;
}

/**
 * Compatibility-period projection: convert complete/streaming raw text into coach_presentation.v1.
 * Once the sidecar projection is ready, callers pass presentation directly; this function is only a fallback.
 */
export function presentationFromText(
  rawText: string,
  options: {
    messageId?: string | number | null;
    runId?: string | null;
    revision?: number;
    generationStatus?: CoachGenerationStatus;
  } = {},
): CoachPresentation {
  const generationStatus = options.generationStatus ?? "completed";
  const segments: CoachPresentationSegment[] = splitOpenUISegments(rawText).map(
    (draft, index) =>
      draft.kind === "openui"
        ? {
            id: `seg:${index}`,
            kind: "openui",
            library_id: COACH_OPENUI_LIBRARY_ID,
            library_version: COACH_OPENUI_LIBRARY_VERSION,
            source: draft.source,
          }
        : { id: `seg:${index}`, kind: "text", text: draft.text },
  );
  const cause: CoachPresentationCause | undefined =
    generationStatus === "stopped"
      ? "stopped"
      : generationStatus === "interrupted"
        ? "process_interrupted"
        : undefined;
  return {
    schema_version: COACH_PRESENTATION_SCHEMA,
    message_id: options.messageId ?? null,
    run_id: options.runId ?? null,
    revision: options.revision ?? 1,
    generation_status: generationStatus,
    ...(cause ? { cause } : {}),
    segments,
  };
}

/**
 * Runtime validation of the projection sent by the sidecar (SSE/polling/completion responses may come from an older sidecar).
 * Returns null when the shape does not match, so the caller falls back to compatibility-period text splitting; never hand a partial object to
 * the Renderer.
 */
export function asCoachPresentation(value: unknown): CoachPresentation | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.schema_version !== COACH_PRESENTATION_SCHEMA) return null;
  if (typeof candidate.revision !== "number" || !Number.isFinite(candidate.revision)) return null;
  if (
    candidate.generation_status !== "streaming" &&
    candidate.generation_status !== "completed" &&
    candidate.generation_status !== "stopped" &&
    candidate.generation_status !== "interrupted" &&
    candidate.generation_status !== "failed"
  ) {
    return null;
  }
  if (!Array.isArray(candidate.segments)) return null;
  for (const segment of candidate.segments) {
    if (!segment || typeof segment !== "object") return null;
    const item = segment as Record<string, unknown>;
    if (typeof item.id !== "string") return null;
    if (item.kind === "text") {
      if (typeof item.text !== "string") return null;
    } else if (item.kind === "openui") {
      if (
        typeof item.source !== "string" ||
        typeof item.library_id !== "string" ||
        typeof item.library_version !== "string"
      ) {
        return null;
      }
    } else {
      return null;
    }
  }
  return candidate as unknown as CoachPresentation;
}

/**
 * Compatibility-period defense: when the budget is exceeded, the sidecar downgrades the openui segment to text that keeps the source
 * (with cause=budget_exceeded). The presentation layer must never render such text as normal body text, i.e.
 * raw DSL; when it matches a DSL shape, show the cause copy instead.
 */
/**
 * Compatibility-period defense: if budget-downgraded text looks like DSL (statement shape “name = component call”;
 * component names are no longer enumerated, since with the blocklist approach all components are valid), show the cause copy instead.
 */
export function looksLikeOpenUIDSL(text: string): boolean {
  return /^\s*(?:[A-Za-z_$][\w$]*\s*=\s*)?[A-Za-z_$][\w$]*\s*\(/m.test(text);
}

/** Generation status of historical messages: interrupted takes precedence over stopped; otherwise treated as completed. */
export function generationStatusFromMessage(message: {
  interrupted?: boolean;
  stopped?: boolean;
}): CoachGenerationStatus {
  if (message.interrupted) return "interrupted";
  if (message.stopped) return "stopped";
  return "completed";
}

/** sidecar run status → presentation generation status (streaming only for queued/running). */
export function generationStatusFromRunStatus(
  status: "queued" | "running" | "succeeded" | "failed" | "stopped",
): CoachGenerationStatus {
  switch (status) {
    case "queued":
    case "running":
      return "streaming";
    case "stopped":
      return "stopped";
    case "failed":
      return "failed";
    case "succeeded":
      return "completed";
  }
}

/** An old revision does not overwrite newer state (compared within the same message_id). */
export function isStalePresentation(
  previous: CoachPresentation | null | undefined,
  next: CoachPresentation,
): boolean {
  if (!previous) return false;
  if (previous.message_id !== next.message_id || previous.run_id !== next.run_id) return false;
  return next.revision < previous.revision;
}

export function mergeCoachPartialSnapshot<T extends {
  run_ref: string;
  partial_text: string | null;
  partial_presentation?: unknown;
}>(current: T, frame: { text?: unknown; presentation?: unknown }): T & { partial_presentation?: unknown } {
  const presentation = asCoachPresentation(frame.presentation);
  const previous = asCoachPresentation(current.partial_presentation);
  if (presentation && (
    (presentation.run_id != null && presentation.run_id !== current.run_ref) ||
    isStalePresentation(previous, presentation)
  )) return current;
  return {
    ...current,
    ...(typeof frame.text === "string" ? { partial_text: frame.text } : {}),
    ...(presentation ? { partial_presentation: presentation } : {}),
  };
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Number of chart calls in a segment (any *Chart component: Bar/Line/Pie/Scatter/Area/Radar...); used as the frontend fallback for the contract's “≤2 charts” rule. */
export function countOpenUICharts(source: string): number {
  const matches = source.match(/\b[A-Za-z]\w*Chart\s*\(/g);
  return matches ? matches.length : 0;
}

/**
 * Per-segment budget: ≤64 KiB and ≤2 charts. The cross-segment rule “1 openui segment per reply”
 * is enforced by the sidecar projection; the frontend performs a final check on each segment received.
 */
export function openUISegmentBudgetIssue(source: string): "budget_exceeded" | null {
  if (utf8ByteLength(source) > MAX_OPENUI_SEGMENT_BYTES) return "budget_exceeded";
  if (countOpenUICharts(source) > MAX_OPENUI_CHARTS) return "budget_exceeded";
  return null;
}

export type OpenUIErrorLike = {
  code?: string;
  message?: string;
  severity?: "warning";
};

function isErrorLike(error: OpenUIErrorLike): boolean {
  return error.severity !== "warning";
}

function isParseCode(code: string | undefined): boolean {
  return (
    code === "parse_error" ||
    code === "parse-failed" ||
    code === "parse-exception" ||
    code === "no-root" ||
    code === "missing-required" ||
    code === "null-required" ||
    code === "inline-reserved" ||
    code === "excess-args" ||
    code === "type-mismatch" ||
    code === "unknown-function"
  );
}

/**
 * Frontend-local render state machine. Generation state and render state are kept strictly separate:
 * sidecar generation failure/interruption is expressed by generation_status; client parse/render failures
 * are marked with a separate cause and never masquerade as sidecar generation failures.
 */
export function deriveOpenUIRenderState(input: {
  generationStatus: CoachGenerationStatus;
  libraryId: string;
  libraryVersion: string;
  source: string;
  hasParsed: boolean;
  rootPresent: boolean;
  parseErrors?: OpenUIErrorLike[];
  renderErrors?: OpenUIErrorLike[];
  /** Query/Mutation appears in the DSL (first cut: not registered, not wired to toolProvider). */
  hasForbiddenCalls?: boolean;
}): DerivedOpenUIRenderState {
  if (
    input.libraryId !== COACH_OPENUI_LIBRARY_ID ||
    input.libraryVersion !== COACH_OPENUI_LIBRARY_VERSION
  ) {
    return { state: "failed", cause: "unsupported_library" };
  }
  const budget = openUISegmentBudgetIssue(input.source);
  if (budget) return { state: "failed", cause: budget };

  // Query/Mutation are parser built-in calls and are accepted even when not in the library;
  // the first cut explicitly does not register them or wire toolProvider; reject on sight (no silent execution).
  if (input.hasForbiddenCalls) {
    return { state: "failed", cause: "parse_error" };
  }

  // First parse callback has not arrived yet: stay in rendering to avoid a false “chart cannot be displayed” on the first completed frame.
  if (!input.hasParsed) return { state: "rendering" };

  if (input.generationStatus === "streaming") {
    return { state: "rendering" };
  }

  const parseErrors = (input.parseErrors ?? []).filter(isErrorLike);
  const renderErrors = (input.renderErrors ?? []).filter(isErrorLike);
  const hasUnknownComponent = parseErrors.some((error) => error.code === "unknown-component");
  const hasParseError = parseErrors.some((error) => isParseCode(error.code));
  const hasRenderError = renderErrors.some(
    (error) => error.code === "render-error" || error.code === "runtime-error",
  );

  if (input.generationStatus === "stopped" || input.generationStatus === "interrupted") {
    const cause =
      input.generationStatus === "stopped" ? "stopped" : "process_interrupted";
    return { state: input.rootPresent ? "degraded" : "failed", cause };
  }

  if (input.generationStatus === "failed") {
    return { state: input.rootPresent ? "degraded" : "failed" };
  }

  // Terminal-state check on completed: the renderer swallows errors internally, so we cannot rely only on the React boundary.
  if (!input.rootPresent) {
    return {
      state: "failed",
      cause: hasUnknownComponent ? "unknown_component" : "parse_error",
    };
  }
  if (hasUnknownComponent) return { state: "degraded", cause: "unknown_component" };
  if (hasParseError) return { state: "degraded", cause: "parse_error" };
  if (hasRenderError) return { state: "degraded", cause: "render_error" };
  return { state: "ready" };
}

/** @ToAssistant gestures are allowed only when generation is completed and rendering is ready. */
export function canUseOpenUIActions(
  generationStatus: CoachGenerationStatus,
  renderState: OpenUIRenderState,
): boolean {
  return generationStatus === "completed" && renderState === "ready";
}

export const MAX_UI_ACTION_MESSAGE_CHARS = 2_000;

export function isCoachUiActionMessage(message: string): boolean {
  return message.trim().length > 0 && message.length <= MAX_UI_ACTION_MESSAGE_CHARS;
}

let interactionCounter = 0;

function newInteractionId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  interactionCounter += 1;
  return `openui-action-${Date.now().toString(36)}-${interactionCounter.toString(36)}`;
}

/** Build the action source marker from contract §5.3; callers may only use kind=to_assistant. */
export function createCoachUiAction(args: {
  messageId: string | number | null;
  segmentId: string;
  message: string;
}): CoachUiActionV1 {
  return {
    schema_version: "coach_ui_action.v1",
    interaction_id: newInteractionId(),
    message_id: args.messageId,
    segment_id: args.segmentId,
    kind: "to_assistant",
    message: args.message,
  };
}

/**
 * The sole landing point for Renderer.onAction: only continue_conversation (@ToAssistant) is accepted;
 * all other actions (@OpenUrl/custom actions) are rejected even if injected.
 */
export function toAssistantMessageFromEvent(event: {
  type?: string;
  humanFriendlyMessage?: string;
}): string | null {
  if (event.type !== "continue_conversation") return null;
  const message = (event.humanFriendlyMessage ?? "").trim();
  return isCoachUiActionMessage(message) ? message : null;
}
