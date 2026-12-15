import assert from "node:assert/strict";
import { test } from "node:test";

import {
  QUOTE_MAX_CHARS,
  SEND_BUDGET_CHARS,
  composeQuotedContent,
  evaluateAssistantSelection,
  isWithinSendBudget,
  parseQuotedContent,
  quoteHeader,
  snapshotQuote,
  stripQuoteMarkers,
  type CoachQuote,
  type SelectionProbeElement,
} from "./quote";

// Locks down the pure-logic behavior of select-to-quote (quote-reply).
// Spec source: docs/quote-feature-research.md §2.1/§2.2/§3.4/§5.1.

function fakeArticle(attrs: Record<string, string>): SelectionProbeElement {
  return { getAttribute: (name: string) => attrs[name] ?? null };
}

// ── Snapshot (snapshotQuote) ────────────────────────────────────────────────

test("stripQuoteMarkers removes leading blockquote markers and folds CRLF", () => {
  assert.equal(stripQuoteMarkers("> a\r\nb\r\n> c"), "a\nb\nc");
  assert.equal(stripQuoteMarkers(">nested"), "nested");
  // A lone ">" line is an empty quote line; strip it to an empty string
  assert.equal(stripQuoteMarkers("x\n>\ny"), "x\n\ny");
});

test("snapshotQuote trims, rejects empty, and caps at the per-quote limit", () => {
  assert.deepEqual(snapshotQuote("  quote text  "), { ok: true, text: "quote text" });
  // Strip only one layer of structural marker per line: "> > x" keeps the inner layer as quote content
  const nested = snapshotQuote("> > nested bar");
  assert.ok(nested.ok && nested.text === "> nested bar");
  assert.equal(snapshotQuote("   \n\t ").ok, false);
  const tooLong = "L".repeat(QUOTE_MAX_CHARS + 1);
  const verdict = snapshotQuote(tooLong);
  assert.equal(verdict.ok, false);
  assert.ok(!verdict.ok && verdict.reason === "too_long");
  // Exactly at the limit passes
  assert.equal(snapshotQuote("x".repeat(QUOTE_MAX_CHARS)).ok, true);
});

test("snapshotQuote normalizes line-leading markers before storage", () => {
  const snap = snapshotQuote("First line\n> second line with structural marker");
  assert.ok(snap.ok);
  assert.ok(snap.ok && snap.text === "First line\nsecond line with structural marker");
});

// ── Compose (composeQuotedContent) and parse (parseQuotedContent) round-trip ──

const q1: CoachQuote = { id: 1, text: "First quote, first line\nsecond line..." };
const q2: CoachQuote = { id: 2, text: "Another quote" };

test("composed content matches the research §3.4 shape exactly", () => {
  const composed = composeQuotedContent({ quotes: [q1, q2], text: "Help me explain why this sentence is right." });
  assert.ok(composed !== null);
  const header = quoteHeader();
  assert.equal(
    composed,
    [
      header,
      "> First quote, first line",
      "> second line...",
      "",
      header,
      "> Another quote",
      "",
      "Help me explain why this sentence is right.",
    ].join("\n"),
  );
});

test("quote-only composition is forbidden and empty input yields null (decision 1)", () => {
  assert.equal(composeQuotedContent({ quotes: [q1], text: "   \n" }), null);
  assert.equal(composeQuotedContent({ quotes: [], text: "" }), null);
  // With no quotes, the body passes through as-is
  assert.equal(composeQuotedContent({ quotes: [], text: " Just one question " }), "Just one question");
  // Quote objects missing text are excluded from composition
  assert.equal(composeQuotedContent({ quotes: [{ id: 9, text: "" }], text: "Body" }), "Body");
});

test("parse walks consecutive header chains at index 0 only", () => {
  const parsed = parseQuotedContent(composeQuotedContent({ quotes: [q1, q2], text: "Two questions: first?" })!);
  assert.deepEqual(parsed.quotes, ["First quote, first line\nsecond line...", "Another quote"]);
  assert.equal(parsed.text, "Two questions: first?");
});

test("parse falls back to verbatim passthrough for legacy or edited content", () => {
  assert.deepEqual(parseQuotedContent("Plain history message"), { quotes: [], text: "Plain history message" });
  // A header inside the body is not part of the leading chain; keep it as-is
  const midHeader = `Opening line\n${quoteHeader()}\n> Fake quote mixed into the body`;
  assert.deepEqual(parseQuotedContent(midHeader), { quotes: [], text: midHeader });
  // No blockquote line after the header = not our output shape; conservatively fall back as a whole
  const orphan = `${quoteHeader()}\nanything at all`;
  assert.deepEqual(parseQuotedContent(orphan), { quotes: [], text: orphan });
});

test("parse survives defensive normalization of line-leading markers in source quotes", () => {
  const snap = snapshotQuote("Key points\n> originally had nested marker\n>**bold start also stripped**");
  assert.ok(snap.ok);
  const composed = composeQuotedContent({ quotes: [{ id: 1, text: snap.text }], text: "Restate it" });
  const parsed = parseQuotedContent(composed!);
  assert.deepEqual(parsed.quotes, ["Key points\noriginally had nested marker\n**bold start also stripped**"]);
  assert.equal(parsed.text, "Restate it");
});

test("multi-paragraph quotes keep their internal blank lines through round-trip", () => {
  const composed = composeQuotedContent({ quotes: [{ id: 1, text: "Upper paragraph\n\nlower paragraph" }], text: "Q" });
  const parsed = parseQuotedContent(composed!);
  assert.deepEqual(parsed.quotes, ["Upper paragraph\n\nlower paragraph"]);
  assert.equal(parsed.text, "Q");
});

// ── Length budget ────────────────────────────────────────────────────────────

test("send budget accepts at-limit content and rejects beyond it", () => {
  assert.equal(isWithinSendBudget("x".repeat(SEND_BUDGET_CHARS)), true);
  assert.equal(isWithinSendBudget("x".repeat(SEND_BUDGET_CHARS + 1)), false);
});

test("budget guard uses the composed string including serialized quotes", () => {
  // Body alone sits right at the budget, but the composed string crosses it after adding quote-section overhead
  const bigBody = "b".repeat(SEND_BUDGET_CHARS - 12);
  const composed = composeQuotedContent({ quotes: [q2], text: bigBody })!;
  assert.ok(composed.length > SEND_BUDGET_CHARS);
  assert.equal(isWithinSendBudget(composed), false);
});

// ── Selection evaluation (evaluateAssistantSelection) ──────────────────────────────

const doneArticle = fakeArticle({ "data-role": "assistant" });
const streamingArticle = fakeArticle({ "data-role": "assistant", "data-streaming": "true" });

test("a completed assistant article with an uncollapsed non-empty selection qualifies", () => {
  const target = evaluateAssistantSelection({
    collapsed: false,
    selectedText: " Coach conclusion ",
    anchorArticle: doneArticle,
    focusArticle: doneArticle,
  });
  assert.ok(target);
  assert.ok(target!.article === doneArticle);
  assert.equal(target!.text, "Coach conclusion");
});

test("collapsed ranges, whitespace-only text, and cross-article selections never qualify", () => {
  const probe = { collapsed: true, selectedText: "x", anchorArticle: doneArticle, focusArticle: doneArticle };
  assert.equal(evaluateAssistantSelection(probe), null);
  assert.equal(
    evaluateAssistantSelection({ ...probe, collapsed: false, selectedText: "   " }),
    null,
  );
  const another = fakeArticle({ "data-role": "assistant" });
  assert.equal(
    evaluateAssistantSelection({
      collapsed: false,
      selectedText: "across messages",
      anchorArticle: doneArticle,
      focusArticle: another,
    }),
    null,
  );
});

test("selections anchored in user messages are rejected by role and missing containers", () => {
  const userBubble = fakeArticle({ "data-role": "user" });
  assert.equal(
    evaluateAssistantSelection({
      collapsed: false,
      selectedText: "user bubble",
      anchorArticle: userBubble,
      focusArticle: userBubble,
    }),
    null,
  );
  assert.equal(
    evaluateAssistantSelection({ collapsed: false, selectedText: "empty panel area", anchorArticle: null, focusArticle: null }),
    null,
  );
});

test("streaming assistant messages are excluded from quoting", () => {
  assert.equal(
    evaluateAssistantSelection({
      collapsed: false,
      selectedText: "text being generated",
      anchorArticle: streamingArticle,
      focusArticle: streamingArticle,
    }),
    null,
  );
});
