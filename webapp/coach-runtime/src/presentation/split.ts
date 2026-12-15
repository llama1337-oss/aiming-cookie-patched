/**
 * Stateful splitter: cuts raw model output into coach_presentation.v1 segments.
 *
 * Grammar (ARCHITECTURE §5.3, frozen fixtures:
 * test/fixtures/presentation/split-fixtures.json):
 * - Only ``` fences whose language tag is exactly `openui-lang` are UI sections; case-sensitive,
 *   the tag must directly follow the fence marker (trailing whitespace allowed), and lookalike tags
 *   such as `openui-langs` do not match. `~~~openui-lang` is not a UI section (OpenUI inlineMode uses backticks);
 *   it is treated as a normal fence and stripped by text normalization (the safe degradation direction).
 * - Normal fences (python/mermaid/no tag) are still stripped together with their content inside text
 *   segments, per the existing stripFencedBlocks semantics. The scanner only tracks normal fence open/close so that
 *   an `openui-lang` line inside a normal code block is not mistaken for a UI section.
 * - Unclosed openui fence: DSL received so far is emitted as a buffering openui segment (streaming
 *   semantics). A fence prefix at line start not yet fully decided (e.g. a just-arrived "```openui-la")
 *   is held back from display so half-written DSL does not leak into text.
 * - CRLF: fence detection and DSL content both work with CRLF; the newline ending a closing fence line belongs to
 *   the following text (frozen fixture semantics); the opening fence line is consumed together with its newline.
 * - Text segments only get normalizeUserFacingText + secret redaction; openui segments pass the raw text
 *   through (redaction only, no format cleanup).
 * - Budget: a single openui segment ≤64 KiB, 1 section per reply. Over-budget sections are not silently dropped;
 *   they degrade to text keeping the raw content, and the projection layer carries cause=budget_exceeded (frontend renders it).
 */

import { redactRuntimeSecrets } from "../provider-profile.ts";
import { normalizeUserFacingText } from "./normalize-text.ts";
import {
  COACH_OPENUI_LIBRARY_ID,
  COACH_OPENUI_LIBRARY_VERSION,
  COACH_PRESENTATION_SCHEMA,
  MAX_OPENUI_SEGMENT_BYTES,
  MAX_OPENUI_SEGMENTS,
  OPENUI_FENCE_LANG,
  TEXT_SEGMENT_TRANSPORT_LIMIT,
  type CoachGenerationStatus,
  type CoachPresentation,
  type CoachPresentationCause,
  type CoachPresentationSegment,
} from "./types.ts";

type Fence = { char: "`" | "~"; count: number };

type SegmentDraft =
  | { kind: "text"; text: string }
  | { kind: "openui"; source: string };

export type SplitPresentationOptions = {
  /**
   * revision: on the live path the caller passes it monotonically (turn partial revisions map
   * one-to-one to projections); if omitted, PresentationSplitter counts internally, +1 per snapshot.
   * History replay / single-shot projection passes 1.
   */
  revision?: number;
  messageId?: string | number | null;
  runId?: string | null;
  /** Secret redaction word list; applied to both text and openui segments (DSL is not exempt from redaction). */
  secrets?: string[];
  /** Test only: override the openui segment budget. */
  maxOpenUiBytes?: number;
  /** Test only: override the max number of openui sections. */
  maxOpenUiSegments?: number;
};

/** Fence marker of a line (without newline); info string is returned as-is. */
function parseFenceLine(line: string): { fence: Fence; info: string } | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  return {
    fence: { char: match[1]![0] as "`" | "~", count: match[1]!.length },
    info: match[2]!,
  };
}

/** Closing line: fence marker of the same character + trailing whitespace, no info string. */
function closingFence(line: string): Fence | null {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!match) return null;
  return { char: match[1]![0] as "`" | "~", count: match[1]!.length };
}

/** Exact openui opening fence: backtick fence whose info, after trimming trailing whitespace, equals `openui-lang` verbatim. */
function isOpenUiOpener(fence: Fence, info: string): boolean {
  return fence.char === "`" && info.replace(/[ \t]+$/, "") === OPENUI_FENCE_LANG;
}

/** `openui-lang` followed by trailing whitespace: in-line prefix form of the full tag. */
const OPENUI_FENCE_LANG_TRAILING_RE = new RegExp(`^${OPENUI_FENCE_LANG}[ \\t]+$`);

/**
 * Whether a not-yet-complete line could still grow into an openui opening fence. If so, the snapshot holds the line back,
 * keeping the fence marker or a partial language tag out of text (prevents DSL leakage).
 */
function isPotentialOpenUiFencePrefix(line: string): boolean {
  const candidate = line.endsWith("\r") ? line.slice(0, -1) : line;
  const match = /^ {0,3}(`+)(.*)$/.exec(candidate);
  if (!match) return false;
  const ticks = match[1]!;
  const rest = match[2]!;
  // Fewer than 3 backticks: can only still become a fence if it is all backticks.
  if (ticks.length < 3) return rest.length === 0;
  if (OPENUI_FENCE_LANG.startsWith(rest)) return true;
  return OPENUI_FENCE_LANG_TRAILING_RE.test(rest);
}

/** Remove exactly one trailing newline (CRLF/LF/CR); the newline before a closing fence is a structural separator, not DSL. */
function stripTrailingLineTerminator(text: string): string {
  return text.replace(/\r?\n$/, "").replace(/\r$/, "");
}

function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

const LEADING_WS_RE = /^\s*/;
const TRAILING_WS_RE = /\s*$/;

/**
 * Apply the existing normalization to text segments but keep leading/trailing whitespace: fixtures froze the semantics that
 * “newlines between sections belong to the text segment” (e.g. the "\n\n" before a fence), and normalizeUserFacingText's
 * .trim() would eat them. Core content still goes through the same function, so behavior does not diverge.
 */
function normalizeTextSegment(raw: string, secrets: string[]): string {
  const redacted = redactRuntimeSecrets(raw, secrets);
  if (!redacted.trim()) return "";
  const leading = LEADING_WS_RE.exec(redacted)?.[0] ?? "";
  const trailing = TRAILING_WS_RE.exec(redacted)?.[0] ?? "";
  const core = redacted.slice(leading.length, redacted.length - trailing.length);
  const normalized = normalizeUserFacingText(core);
  if (!normalized) return "";
  return `${leading}${normalized}${trailing}`;
}

function statusCause(generationStatus: CoachGenerationStatus): CoachPresentationCause | null {
  if (generationStatus === "stopped") return "stopped";
  if (generationStatus === "interrupted") return "process_interrupted";
  return null;
}

/**
 * Line-by-line stateful scan. One instance serves one message only: push appends a shard, snapshot returns a full
 * snapshot (may be called repeatedly, idempotent).
 */
export class PresentationSplitter {
  private readonly secrets: string[];
  private readonly maxOpenUiBytes: number;
  private readonly maxOpenUiSegments: number;
  private raw = "";
  private cursor = 0;
  /** text = body; fence = inside a normal fence (openui not recognized); openui = inside a UI section. */
  private mode: "text" | "fence" | "openui" = "text";
  private normalFenceChar: "`" | "~" = "`";
  private openFence: Fence = { char: "`", count: 3 };
  private textBuf = "";
  private dslBuf = "";
  /** After a normal fence closes, swallow one immediately following blank line (frozen fixture semantics for normal fence stripping). */
  private skipBlankAfterNormalFence = false;
  private acceptedOpenUi = 0;
  private finalized: SegmentDraft[] = [];
  private degraded = false;
  private revision = 0;

  constructor(options: { secrets?: string[]; maxOpenUiBytes?: number; maxOpenUiSegments?: number } = {}) {
    this.secrets = [...(options.secrets ?? [])];
    this.maxOpenUiBytes = options.maxOpenUiBytes ?? MAX_OPENUI_SEGMENT_BYTES;
    this.maxOpenUiSegments = options.maxOpenUiSegments ?? MAX_OPENUI_SEGMENTS;
  }

  push(chunk: string): void {
    if (!chunk) return;
    this.raw += chunk;
    this.#scan();
  }

  snapshot(generationStatus: CoachGenerationStatus, options: SplitPresentationOptions = {}): CoachPresentation {
    const drafts = [...this.finalized];
    let degraded = this.degraded;

    if (this.mode === "openui") {
      // Unclosed (mid-stream): all DSL received so far goes into the buffering openui segment.
      // Exception (confirmed on a real device, 1102): model output ends exactly with a closing fence line and no newline after it —
      // the line scan only accepts complete lines, so this last line never reaches #scan; if not stripped here,
      // the closing fence leaks into the DSL source (frontend parse fails entirely, 0 statements). Stripping criteria match
      // closingFence semantics (fence marker + trailing whitespace, same character, not shorter than the opening fence).
      // snapshot does not consume state (idempotency contract): if a later push grows this line into a non-closing line
      // with info, the next snapshot naturally merges it back into the DSL.
      const tail = this.raw.slice(this.cursor);
      const tailMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(tail);
      const tailIsClosingFence =
        tailMatch !== null &&
        tailMatch[1]![0] === this.openFence.char &&
        tailMatch[1]!.length >= this.openFence.count;
      const source = redactRuntimeSecrets(
        stripTrailingLineTerminator(this.dslBuf + (tailIsClosingFence ? "" : tail)),
        this.secrets,
      );
      if (source) {
        if (this.acceptedOpenUi < this.maxOpenUiSegments && utf8ByteLength(source) <= this.maxOpenUiBytes) {
          drafts.push({ kind: "openui", source });
        } else {
          degraded = true;
          drafts.push({ kind: "text", text: source });
        }
      }
    } else {
      // The tail inside a normal fence goes to text as usual (normalization strips it with its content); in text mode
      // only the last partial line that “could become an openui opening fence” is held back.
      const tail = this.raw.slice(this.cursor);
      const pendingTail = this.mode === "text"
        ? (isPotentialOpenUiFencePrefix(tail) || (this.skipBlankAfterNormalFence && tail.trim() === "") ? "" : tail)
        : tail;
      const pending = this.textBuf + pendingTail;
      if (pending) {
        const normalized = normalizeTextSegment(pending, this.secrets);
        if (normalized) drafts.push({ kind: "text", text: normalized });
      }
    }

    const segments: CoachPresentationSegment[] = drafts.map((draft, index) =>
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

    const revision = options.revision ?? (this.revision += 1);
    this.revision = Math.max(this.revision, revision);
    const cause = degraded
      ? "budget_exceeded"
      : statusCause(generationStatus);

    return {
      schema_version: COACH_PRESENTATION_SCHEMA,
      message_id: options.messageId ?? null,
      run_id: options.runId ?? null,
      revision,
      generation_status: generationStatus,
      ...(cause ? { cause } : {}),
      segments,
    };
  }

  #scan(): void {
    for (;;) {
      const nl = this.raw.indexOf("\n", this.cursor);
      if (nl === -1) return;
      const lineEnd = nl + 1;
      const rawLine = this.raw.slice(this.cursor, nl);
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

      // The blank line right after a normal fence closes disappears with the fence (only one line swallowed; fixture
      // lookalike-fences-not-matched froze the result “only one blank line between segments”).
      if (this.mode === "text" && this.skipBlankAfterNormalFence) {
        if (line.trim() === "") {
          this.skipBlankAfterNormalFence = false;
          this.cursor = lineEnd;
          continue;
        }
        this.skipBlankAfterNormalFence = false;
      }

      if (this.mode === "openui") {
        const close = closingFence(line);
        if (close && close.char === this.openFence.char && close.count >= this.openFence.count) {
          this.#finalizeOpenUi();
          this.mode = "text";
          // The newline of a closing fence belongs to the following text (frozen fixture semantics).
          this.cursor = rawLine.endsWith("\r") ? nl - 1 : nl;
          continue;
        }
        this.dslBuf += this.raw.slice(this.cursor, lineEnd);
        this.cursor = lineEnd;
        continue;
      }

      if (this.mode === "text") {
        const parsed = parseFenceLine(line);
        if (parsed && isOpenUiOpener(parsed.fence, parsed.info)) {
          this.#flushText();
          this.openFence = parsed.fence;
          this.dslBuf = "";
          this.mode = "openui";
          this.cursor = lineEnd;
          continue;
        }
        if (parsed) {
          this.normalFenceChar = parsed.fence.char;
          this.mode = "fence";
        }
      } else if (closingFence(line)?.char === this.normalFenceChar) {
        // Normal fence close: same criteria as stripFencedBlocks (closing line of same character, length not compared).
        this.mode = "text";
        this.skipBlankAfterNormalFence = true;
      }

      this.textBuf += this.raw.slice(this.cursor, lineEnd);
      this.cursor = lineEnd;
    }
  }

  #flushText(): void {
    if (!this.textBuf) return;
    const normalized = normalizeTextSegment(this.textBuf, this.secrets);
    this.textBuf = "";
    if (normalized) this.finalized.push({ kind: "text", text: normalized });
  }

  #finalizeOpenUi(): void {
    const source = stripTrailingLineTerminator(this.dslBuf);
    this.dslBuf = "";
    const redacted = redactRuntimeSecrets(source, this.secrets);
    if (!redacted) return;
    if (this.acceptedOpenUi < this.maxOpenUiSegments && utf8ByteLength(redacted) <= this.maxOpenUiBytes) {
      this.acceptedOpenUi += 1;
      this.finalized.push({ kind: "openui", source: redacted });
      return;
    }
    this.degraded = true;
    this.finalized.push({ kind: "text", text: redacted });
  }
}

/**
 * One-shot projection from the full raw text (history replay, completed state, tests). The streaming path uses
 * PresentationSplitter with incremental push; both are entry points to the same state machine.
 */
export function splitPresentation(
  rawText: string,
  generationStatus: CoachGenerationStatus,
  options: SplitPresentationOptions = {},
): CoachPresentation {
  const splitter = new PresentationSplitter({
    secrets: options.secrets,
    ...(options.maxOpenUiBytes !== undefined ? { maxOpenUiBytes: options.maxOpenUiBytes } : {}),
    ...(options.maxOpenUiSegments !== undefined ? { maxOpenUiSegments: options.maxOpenUiSegments } : {}),
  });
  splitter.push(rawText);
  return splitter.snapshot(generationStatus, options);
}

/**
 * Terminal re-projection: keep existing segments, only replace generation_status/revision.
 * The agent-runs complete/fail/stop paths finalize using the last streaming snapshot.
 */
export function projectGenerationStatus(
  presentation: CoachPresentation | null,
  generationStatus: CoachGenerationStatus,
  options: { revision?: number; messageId?: string | number | null; runId?: string | null } = {},
): CoachPresentation | null {
  if (!presentation) return null;
  const cause = presentation.cause ?? statusCause(generationStatus);
  return {
    ...presentation,
    generation_status: generationStatus,
    revision: options.revision ?? presentation.revision + 1,
    ...(options.messageId !== undefined ? { message_id: options.messageId } : {}),
    ...(options.runId !== undefined ? { run_id: options.runId } : {}),
    ...(cause ? { cause } : {}),
  };
}

/**
 * Streaming transport budget (SSE/polling/NDJSON): text segments keep the existing 12KB truncation; openui segments
 * use an independent 64KiB budget. Over-budget openui becomes text with a cause instead of cutting a valid
 * section in half. Completion responses and history replay skip this (one-shot full payload, not re-sent).
 */
export function applyPresentationTransportBudget(presentation: CoachPresentation): CoachPresentation {
  let degraded = presentation.cause === "budget_exceeded";
  let openuiCount = 0;
  const segments: CoachPresentationSegment[] = [];
  for (const segment of presentation.segments) {
    if (segment.kind === "openui") {
      openuiCount += 1;
      if (openuiCount > MAX_OPENUI_SEGMENTS || utf8ByteLength(segment.source) > MAX_OPENUI_SEGMENT_BYTES) {
        degraded = true;
        segments.push({ id: segment.id, kind: "text", text: segment.source });
        continue;
      }
      segments.push(segment);
      continue;
    }
    segments.push(
      segment.text.length > TEXT_SEGMENT_TRANSPORT_LIMIT
        ? { ...segment, text: segment.text.slice(0, TEXT_SEGMENT_TRANSPORT_LIMIT) }
        : segment,
    );
  }
  return degraded ? { ...presentation, segments, cause: "budget_exceeded" } : { ...presentation, segments };
}
