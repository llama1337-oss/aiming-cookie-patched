/**
 * Select-to-quote (quote-reply) pure logic module.
 *
 * Spec source: docs/quote-feature-research.md (§2 interaction spec / §3 data flow /
 * §3.4 assembly format and length budget / §5 test strategy). Does not import React; tested directly with node:test.
 * All DOM probe parameters are injectable, so selection checks and popover geometry are coverable without a DOM.
 *
 * Decisions made:
 * ① quote-only sending is forbidden (composeQuotedContent returns null for an empty body);
 * ② in chips / edit-and-resend paths, quotes degrade to plain text (implemented where CoachPanel wires it up);
 * ③ quote blocks are persisted with the draft (draft envelope v2, see lib/composer.ts).
 */

import { DICTIONARIES, t, type MessageKey } from "./i18n/core";

// ── Constants ────────────────────────────────────────────────────────────────

/** Dictionary key for the quote section header (i18n batch 1): compose generates it per current locale; rendering goes through quoteHeader(). */
export const QUOTE_HEADER_KEY: MessageKey = "coach.quote.header";

/**
 * All known variants of the quote section header (dictionary values per locale; reading the static dictionary at module load
 * does not count as freezing locale state). parse accepts all of them so historical messages display across locales.
 */
const QUOTE_HEADER_VARIANTS: readonly string[] = Object.values(DICTIONARIES).map(
  (dict) => dict[QUOTE_HEADER_KEY],
);

/** Quote section header for the current locale (used for rendering and assembly). Deliberately not a `#` heading — batch 7
    normalization strips heading markers (research §3.4). */
export function quoteHeader(): string {
  return t(QUOTE_HEADER_KEY);
}

function isQuoteHeaderLine(line: string): boolean {
  return QUOTE_HEADER_VARIANTS.includes(line);
}
/** Per-line blockquote prefix; a marker native to the model, with clear boundaries. */
export const QUOTE_PREFIX = "> ";
/** Max length of a single quote (UTF-16 code units, consistent with sidecar slice semantics); longer ones are rejected with a notice. */
export const QUOTE_MAX_CHARS = 2000;
/**
 * Total pre-send budget: the sidecar silently applies `slice(0, 12_000)` to content, cutting from the tail,
 * so prepended quotes would silently swallow the end of the body — this must be visibly rejected on the sending side (research §3.4/§6.4).
 * Reserve ~1000 of headroom for the sidecar's internal wrapping, to avoid sending right at the hard limit.
 */
export const SEND_BUDGET_CHARS = 11000;

/** A single quote block in the composer (separate state array, not mixed into the textarea string). */
export type CoachQuote = { id: number; text: string };

// ── Snapshot (selection → quote block) ──────────────────────────────────────────────

/**
 * Normalize quoted source text: fold CRLF into LF, and strip a leading `>` (plus a following space) from each line.
 * A leading `>` is a structural marker of the assembly format; if the source text carries one it breaks the compose/parse
 * round-trip (research §5.1 defensive requirement).
 */
export function stripQuoteMarkers(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      if (line === ">") return "";
      return line.replace(/^> ?/, "");
    })
    .join("\n");
}

export type QuoteSnapshot =
  | { ok: true; text: string }
  | { ok: false; reason: "empty" | "too_long" };

/**
 * Snapshot taken when clicking “Quote”: uses the plain text the browser has already flattened from the rendered rich text
 * (what you see is what you quote), trims both ends, strips structural markers, rejects empty, and rejects text over the limit.
 * Note this takes the DOM display text, not the raw model output stored by the sidecar — this is the intended behavior,
 * locked in by round-trip and contract tests (research §2.2).
 */
export function snapshotQuote(raw: string): QuoteSnapshot {
  const text = stripQuoteMarkers(raw).trim();
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > QUOTE_MAX_CHARS) return { ok: false, reason: "too_long" };
  return { ok: true, text };
}

// ── Assembly and parsing (builder and parser share constants, locked by round-trip) ──────────────

/**
 * Final shape of the sent user content (research §3.4):
 *
 * ```
 * [Quote Coach]
 * > First line of first section
 * > Second line
 *
 * [Quote Coach]
 * > Another section
 *
 * (user body)
 * ```
 *
 * Returns null when: there is no content at all; or **there are quotes but the body is empty** (decision ①,
 * quote-only sending is forbidden). Without quotes, returns the trimmed body as-is.
 */
export function composeQuotedContent(input: { quotes: readonly CoachQuote[]; text: string }): string | null {
  const body = input.text.trim();
  const quotes = input.quotes.filter((quote) => quote.text.trim().length > 0);
  if (!body) return null;
  if (quotes.length === 0) return body;
  const sections = quotes.map((quote) =>
    [
      quoteHeader(),
      ...quote.text.split("\n").map((line) => (line.length > 0 ? `${QUOTE_PREFIX}${line}` : ">")),
    ].join("\n"),
  );
  return `${sections.join("\n\n")}\n\n${body}`;
}

export type ParsedQuotedContent = { quotes: string[]; text: string };

const MALFORMED: ParsedQuotedContent = { quotes: [], text: "" };

/**
 * Display parsing: only recognizes the fixed shape “`[Quote Coach]\n> …` appearing consecutively at the start of content”;
 * everything else is returned as body (conservative false negatives, research §6.5). Legacy messages and edited chip
 * text naturally fail to match the leading chain and pass through as-is for backward compatibility.
 */
export function parseQuotedContent(content: string): ParsedQuotedContent {
  if (!QUOTE_HEADER_VARIANTS.some((header) => content.startsWith(header))) return { quotes: [], text: content };
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const quotes: string[] = [];
  let i = 0;
  while (i < lines.length && isQuoteHeaderLine(lines[i]!)) {
    i += 1;
    const quoteLines: string[] = [];
    while (i < lines.length && (lines[i] === ">" || lines[i].startsWith(QUOTE_PREFIX))) {
      quoteLines.push(lines[i] === ">" ? "" : lines[i].slice(QUOTE_PREFIX.length));
      i += 1;
    }
    // No blockquote lines after the header: not a shape we produce, so fall back to the original text entirely.
    if (quoteLines.length === 0) return { quotes: [], text: content };
    quotes.push(quoteLines.join("\n"));
    // Quote sections are separated by one blank line; missing ones are also accepted (manually edited strings).
    if (i < lines.length && lines[i] === "") i += 1;
  }
  if (quotes.length === 0) return { quotes: [], text: content };
  return { quotes, text: lines.slice(i).join("\n").trim() };
}

/**
 * Pre-send budget check: reject if quotes + body together exceed the budget (caller shows a user-visible notice),
 * instead of relying on the sidecar's silent tail truncation.
 */
export function isWithinSendBudget(composed: string): boolean {
  return composed.length <= SEND_BUDGET_CHARS;
}

// ── Selection check (DOM probe injected version) ─────────────────────────────────────────

/** Minimal element probe: real Elements satisfy it naturally; node:test fakes it with literal objects. */
export interface SelectionProbeElement {
  getAttribute(name: string): string | null;
}

export type AssistantSelectionProbe<E extends SelectionProbeElement> = {
  /** Whether the selection is collapsed (collapsed = no valid selection). */
  collapsed: boolean;
  /** Raw output of selection.toString(). */
  selectedText: string;
  /** Message articles found by walking up from anchorNode / focusNode respectively. */
  anchorArticle: E | null;
  focusArticle: E | null;
};

export type AssistantSelectionTarget<E extends SelectionProbeElement> = { article: E; text: string };

/**
 * Necessary and sufficient conditions for a valid selection (research §2.1): not collapsed, non-empty after trim, anchor/focus both belong
 * to the same `article[data-role="assistant"]`, and that article is not a streaming message
 * (streaming partial articles carry data-streaming="true"). Selections in other containers (user bubbles,
 * training cards, tool steps, discussion bars) always yield null = no popover.
 */
export function evaluateAssistantSelection<E extends SelectionProbeElement>(
  probe: AssistantSelectionProbe<E>,
): AssistantSelectionTarget<E> | null {
  if (probe.collapsed) return null;
  const text = probe.selectedText.trim();
  if (!text) return null;
  if (!probe.anchorArticle || probe.anchorArticle !== probe.focusArticle) return null;
  if (probe.anchorArticle.getAttribute("data-role") !== "assistant") return null;
  if (probe.anchorArticle.getAttribute("data-streaming") === "true") return null;
  return { article: probe.anchorArticle, text };
}

// ── DOM adapter (thin shell for component wiring; outside node:test coverage) ────────────────

/** Walk up from any event target / selection endpoint to find the assistant message article container. */
export function messageArticleFromNode(node: Node | null): HTMLElement | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  return el ? el.closest<HTMLElement>('article[data-role="assistant"]') : null;
}

export type SelectionAnchorRect = { cx: number; top: number; bottom: number } | null;

/**
 * Get the viewport anchor of the selection's first line (horizontal midpoint + top/bottom edges). WKWebView quirk mitigation
 * (research §6.1): Range.getClientRects may return an empty collection at collapsed boundaries — first take
 * the first non-zero rect in rects, fall back to getBoundingClientRect, and if still invalid return null
 * so no popover is shown. Only this one bounding value is consumed; no per-rect layout.
 */
export function selectionAnchorRect(selection: Selection | null): SelectionAnchorRect {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const rect =
    Array.from(range.getClientRects()).find((item) => item.width > 0 || item.height > 0) ??
    range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return null;
  return { cx: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom };
}
