import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_TABLE_COLUMNS,
  formatTimecode,
  formatTimecodeRange,
  parseBoldSegments,
  parseRichText,
  parseTimeSegments,
  type RichInline,
} from "./rich-text";

// frontend-parity batch 7 (controlled rich rendering, digests §10): locks restricted-parser behavior.
// Streaming tolerance: unclosed tables/lists render what has arrived without dropping text; after a fence opens, content
// is hidden (same semantics as sidecar normalization). Typography red line: the parser must never insert spaces.

const flat = (segments: RichInline[]): string => segments.map((s) => s.text).join("");

test("plain paragraphs pass through verbatim without space insertion", () => {
  const nodes = parseRichText("Hit rate 41.2%, kill 6 was the turning point.");
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].kind, "paragraph");
  assert.equal(flat(nodes[0].kind === "paragraph" ? nodes[0].segments : []), "Hit rate 41.2%, kill 6 was the turning point.");
});

// ── Controlled named links (purchase link rendering, 2026-09-11) ──────────────────────────────

test("whitelisted https named link parses into a link segment", () => {
  const segments = parseBoldSegments("Taobao here: [Darmoshark M3 Micro Pro](https://s.click.taobao.com/t?e=m%3D2%26s%3Dx) see for yourself");
  assert.equal(segments.length, 3);
  assert.equal(segments[0].text, "Taobao here: ");
  assert.equal(segments[1].link, "https://s.click.taobao.com/t?e=m%3D2%26s%3Dx");
  assert.equal(segments[1].text, "Darmoshark M3 Micro Pro");
  assert.equal(segments[2].text, " see for yourself");
});

test("non-whitelisted host and http links stay literal text", () => {
  const text = "a [x](https://evil.example.com/t) b [y](http://s.click.taobao.com/t) c";
  const segments = parseBoldSegments(text);
  assert.equal(flat(segments), text);
  assert.ok(segments.every((s) => !s.link));
});

test("unclosed link shape stays literal mid-stream, nothing swallowed", () => {
  const text = "Link here: [Darmoshark M3 Micro Pro](https://s.click.taobao.com/t?e=x";
  const segments = parseBoldSegments(text);
  assert.equal(flat(segments), text);
});

test("javascript: and bare-domain shapes never become links", () => {
  const text = "[click me](javascript:alert(1)) and [x](https://sub.item.jd.com/a.html)";
  const segments = parseBoldSegments(text);
  assert.equal(flat(segments), text);
  assert.ok(segments.every((s) => !s.link));
});

test("whitelisted bare https URL links through (identity answer fallback, 1.0.0)", () => {
  const text = "His profile is here: https://space.bilibili.com/14425468 , check it out if you want to follow.";
  const segments = parseBoldSegments(text);
  assert.equal(flat(segments), text);
  const link = segments.find((s) => s.link);
  assert.ok(link);
  assert.equal(link.link, "https://space.bilibili.com/14425468");
  assert.equal(link.text, "https://space.bilibili.com/14425468");
});

test("bare URL at end of text and before newline both terminate cleanly", () => {
  const segments = parseBoldSegments("Profile: https://space.bilibili.com/14425468");
  assert.ok(segments.some((s) => s.link === "https://space.bilibili.com/14425468"));
  const multiline = parseBoldSegments("Line one https://item.jd.com/1000123.html\nLine two");
  assert.ok(multiline.some((s) => s.link === "https://item.jd.com/1000123.html"));
});

test("non-whitelisted bare https URL stays literal text", () => {
  const text = "Just look at https://evil.example.com/x first";
  const segments = parseBoldSegments(text);
  assert.equal(flat(segments), text);
  assert.ok(segments.every((s) => !s.link));
});

// ── steam:// deep links (community benchmark training list, 2026-09-13 intro session) ─────────────

test("bare steam:// deep link links through with query separators intact", () => {
  const url =
    "steam://run/824270/?action=jump-to-playlist;sharecode=KovaaKsScreamingPulledEgg";
  const segments = parseBoldSegments(`Install this training list: ${url} done.`);
  const link = segments.find((s) => s.link);
  assert.ok(link);
  assert.equal(link.link, url);
  assert.equal(link.text, url);
});

test("named steam:// link parses even without an https shape", () => {
  const segments = parseBoldSegments(
    "[One-click install into KovaaK](steam://run/824270/?action=jump-to-playlist;sharecode=KovaaKsScreamingPulledEgg)",
  );
  assert.equal(segments.length, 1);
  assert.equal(segments[0].text, "One-click install into KovaaK");
  assert.match(segments[0].link ?? "", /^steam:\/\/run\/824270\//);
});

test("other custom schemes and host-less steam links stay literal text", () => {
  const text = "Don't click steam: or file:///etc/passwd and ftp://example.com/x";
  const segments = parseBoldSegments(text);
  assert.equal(flat(segments), text);
  assert.ok(segments.every((s) => !s.link));
});

// ── Blockquotes (degraded form of the structured “Next step”) ────────────────────────────────────

test("consecutive blockquote lines fold into one blockquote node", () => {
  const nodes = parseRichText("Body\n\n> Next step\n> Focus on flick scenarios\n\nTail");
  assert.deepEqual(nodes.map((n) => n.kind), ["paragraph", "blockquote", "paragraph"]);
  const quote = nodes[1];
  assert.ok(quote.kind === "blockquote");
  assert.deepEqual(quote.children.map((c) => c.kind), ["paragraph"]);
  const para = quote.children[0];
  assert.ok(para.kind === "paragraph");
  assert.equal(flat(para.segments), "Next step\nFocus on flick scenarios");
});

test("unclosed blockquote renders the partial inner content without swallowing", () => {
  const nodes = parseRichText("> Half a quote still here");
  assert.equal(nodes.length, 1);
  assert.ok(nodes[0].kind === "blockquote");
  const para = nodes[0].children[0];
  assert.ok(para.kind === "paragraph");
  assert.equal(flat(para.segments), "Half a quote still here");
});

test("named link shape wins over bare URL detection (no double processing)", () => {
  const text = "Link: [Bilibili profile](https://space.bilibili.com/14425468) keep it";
  const segments = parseBoldSegments(text);
  assert.equal(segments.length, 3);
  assert.equal(segments[0].text, "Link: ");
  assert.equal(segments[1].text, "Bilibili profile");
  assert.equal(segments[1].link, "https://space.bilibili.com/14425468");
  assert.equal(segments[2].text, " keep it");
});

test("bold and named link can coexist in one paragraph", () => {
  const nodes = parseRichText("**First one** [Zaopin Z1 Pro](https://s.click.taobao.com/t?e=z) 209 yuan");
  const p = nodes[0];
  assert.ok(p.kind === "paragraph");
  const segs = p.segments;
  assert.ok(segs.some((s) => s.bold && s.text === "First one"));
  assert.ok(segs.some((s) => s.link === "https://s.click.taobao.com/t?e=z"));
});

test("paired ** renders bold segments; multi-run paragraphs keep newlines", () => {
  const nodes = parseRichText("Conclusion first: **main task all correct**.\nThen look at details");
  const p = nodes[0];
  assert.ok(p.kind === "paragraph");
  assert.deepEqual(p.segments.map((s) => [s.text, s.bold]), [
    ["Conclusion first: ", false],
    ["main task all correct", true],
    [".\nThen look at details", false],
  ]);
});

test("unclosed ** stays literal and swallows nothing (streaming tolerance)", () => {
  assert.deepEqual(parseBoldSegments("Half **key point still here"), [
    { text: "Half **key point still here", bold: false },
  ]);
  // Once the closing fragment arrives, a single re-parse converges
  assert.deepEqual(parseBoldSegments("Half **key point still here**"), [
    { text: "Half ", bold: false },
    { text: "key point still here", bold: true },
  ]);
});

test("ordered lists keep numbering semantics across 1./1)/1、 markers", () => {
  const nodes = parseRichText("1. Warm-up\n2) Main task\n3、Stretch");
  assert.equal(nodes.length, 1);
  assert.ok(nodes[0].kind === "list");
  assert.equal(nodes[0].ordered, true);
  assert.equal(nodes[0].items.length, 3);
  assert.equal(flat(nodes[0].items[2].segments), "Stretch");
});

test("unordered lists nest by two-space indent and dedent pops back", () => {
  const nodes = parseRichText("- A\n- B\n  - B1\n  - B2\n- C");
  const root = nodes[0];
  assert.ok(root.kind === "list" && !root.ordered);
  assert.equal(root.items.length, 3);
  const nested = root.items[1].children;
  assert.equal(nested.length, 1);
  assert.ok(nested[0].kind === "list");
  assert.equal(nested[0].items.length, 2);
  assert.equal(flat(nested[0].items[1].segments), "B2");
});

test("blank lines between items continue the same loose list", () => {
  const nodes = parseRichText("1. Day one\n\n2. Day two");
  assert.ok(nodes[0].kind === "list");
  assert.equal(nodes[0].items.length, 2);
});

test("indented continuation lines append into their item", () => {
  const nodes = parseRichText("- Main item\n  Continuation note\n- Next");
  const list = nodes[0];
  assert.ok(list.kind === "list");
  assert.equal(list.items.length, 2);
  assert.match(flat(list.items[0].segments), /Main item\nContinuation note/s);
});

test("GFM tables parse header, alignment row, numeric columns and escaped pipes", () => {
  const nodes = parseRichText(
    "| Scenario | Hit rate | Note |\n| --- | ---: | --- |\n| Aim Trainer | 41.2% | split with \\| |\n| Gridshot | 87 | two numeric columns",
  );
  assert.equal(nodes.length, 1);
  const t = nodes[0];
  assert.ok(t.kind === "table");
  assert.equal(t.header?.length, 3);
  assert.deepEqual(t.numericCols, [false, true, false]);
  assert.equal(flat(t.rows[0][2]), "split with |");
});

test("english unit cells (min/sec/m/ms and plurals) count as numeric columns", () => {
  // English tables after the Coach follows the user message language: numeric column detection must not fail because units are English.
  const nodes = parseRichText(
    "| Drill | Duration | Time under target |\n| --- | ---: | --- |\n| Flick warmup | 5 min | 1.8s |\n| Tracking block | 10 mins | 12 sec |",
  );
  const t = nodes[0];
  assert.ok(t.kind === "table");
  assert.deepEqual(t.numericCols, [false, true, true]);
});

test("streaming partial tables render what arrived, one piece at a time", () => {
  // Header row only (separator row not yet arrived): render conservatively as a paragraph, no guessing column structure, no dropped text
  const head = parseRichText("| Scenario | Hit rate |")[0];
  assert.equal(head.kind, "paragraph");
  // Header + separator row arrived, only one data row so far
  const partial = parseRichText("| Scenario | Hit rate |\n| --- | --- |\n| Gridshot | 87 |")[0];
  assert.ok(partial.kind === "table");
  assert.equal(partial.rows.length, 1);
});

test(`tables wider than ${MAX_TABLE_COLUMNS} columns degrade to faithful paragraphs`, () => {
  const header = ["c1", "c2", "c3", "c4", "c5", "c6"].join(" | ");
  const delim = ["---", "---", "---", "---", "---", "---"].join(" | ");
  const row = ["a", "b", "c", "d", "e", "f"].join(" | ");
  const nodes = parseRawForTest(`| ${header} |\n| ${delim} |\n| ${row} |`);
  assert.equal(nodes.length, 1);
  const p = nodes[0];
  assert.ok(p.kind === "paragraph");
  assert.match(flat(p.segments), /c6/); // Information fidelity: degrade the whole block rather than truncate
});

test("fence blocks hide content until closed, then disappear entirely", () => {
  const open = parseRawForTest("Before\n```\nhalf the code");
  assert.equal(open.length, 1);
  assert.equal(flat((open[0] as { segments: RichInline[] }).segments), "Before");
  const closed = parseRawForTest("Before\n```js\ncode()\n```\nAfter");
  assert.equal(closed.length, 2);
  assert.equal(flat((closed[1] as { segments: RichInline[] }).segments), "After");
});

test("malicious HTML passes through as inert literal data (React escapes downstream)", () => {
  const hostile = 'pre<b>mid<img src=x onerror="alert(1)">post<script>alert(1)</script>';
  const nodes = parseRichText(hostile);
  const joined = nodes
    .flatMap((node) =>
      node.kind === "paragraph"
        ? node.segments
        : node.kind === "list"
          ? node.items.flatMap((item) => item.segments)
          : [],
    )
    .map((segment) => segment.text)
    .join("");
  // The parser does no HTML interpretation and has no html node kind; source passes through character for character,
  // with React escaping as the safety fallback.
  assert.ok(joined.includes('<img src=x onerror="alert(1)">'));
  assert.ok(!joined.includes("<safe placeholder"));
});

test("list/table/bold structures coexist inside one reply like a training plan", () => {
  const plan = [
    "This week's plan:",
    "",
    "1. **Warm-up** 5 minutes",
    "2. Main task",
    "",
    "| Action | Count |",
    "| --- | :--- |",
    "| Gridshot | 3 |",
    "",
    "Review afterwards @41.2s",
  ].join("\n");
  const nodes = parseRichText(plan);
  assert.deepEqual(
    nodes.map((node) => node.kind),
    ["paragraph", "list", "table", "paragraph"],
  );
});

// ── helpers ──────────────────────────────────────────────────────────────

function parseRawForTest(text: string): ReturnType<typeof parseRichText> {
  return parseRichText(text);
}

// ── @time timecodes (video panel review upgrade P0.3, brief D7) ────────────────────────

test("timecode format keeps one decimal for fractional seconds and pads minutes", () => {
  assert.equal(formatTimecode(51.5), "00:51.5");
  assert.equal(formatTimecode(0), "00:00");
  assert.equal(formatTimecode(38), "00:38");
  assert.equal(formatTimecode(59.96), "01:00"); // Round half up at the tenths place
  assert.equal(formatTimecode(75.04), "01:15");
});

test("timecode carries into h:mm:ss beyond one hour", () => {
  assert.equal(formatTimecode(3671.2), "1:01:11");
  assert.equal(formatTimecode(3600), "1:00:00");
});

test("timecode range floors both ends to whole seconds with en dash", () => {
  assert.equal(formatTimecodeRange(38.2, 43.7), "00:38–00:43");
  assert.equal(formatTimecodeRange(0, 9.9), "00:00–00:09");
});

test("parseTimeSegments extracts point chips with raw label and millisecond target", () => {
  const segments = parseTimeSegments("First look at the flick at @51.5s, then the follow-through.");
  assert.deepEqual(
    segments.map((segment) => segment.chip?.kind ?? null),
    [null, "point", null],
  );
  const chip = segments[1].chip;
  assert.ok(chip && chip.kind === "point");
  if (chip && chip.kind === "point") {
    assert.equal(chip.raw, "@51.5s");
    assert.equal(chip.label, "00:51.5");
    assert.equal(chip.timeMs, 51500);
  }
});

test("parseTimeSegments supports range tokens and keeps plain text untouched", () => {
  const segments = parseTimeSegments("@38.2-43.7s is the signal window, before @3s is warm-up.");
  const rangeChip = segments.find((segment) => segment.chip?.kind === "range")?.chip;
  assert.ok(rangeChip && rangeChip.kind === "range");
  if (rangeChip && rangeChip.kind === "range") {
    assert.equal(rangeChip.raw, "@38.2-43.7s");
    assert.equal(rangeChip.label, "00:38–00:43");
    assert.equal(rangeChip.startMs, 38200);
    assert.equal(rangeChip.endMs, 43700);
  }
  // Text without matches is untouched; the original (including the @ marker) stays in the text field.
  assert.deepEqual(parseTimeSegments("A passage with no time markers."), [
    { text: "A passage with no time markers." },
  ]);
});
