import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeUserFacingText } from "../src/turn.ts";

// frontend-parity batch 7 (controlled rich rendering, digests §10):
// Normalization switched from "delete characters" to "whitelist passthrough". Passes through list/table/bold/@time;
// still strips H1–H6, code fences, blockquotes, Mermaid, images, and all HTML.
// JSONL stores raw model output; this function only applies to the display path, zero migration for history messages.

test("ordered list markers pass through intact", () => {
  const input = "Training plan:\n1. Warm up 5 minutes\n2) Main task Aim Trainer\n3, Stretch and relax";
  assert.equal(normalizeUserFacingText(input), input);
});

test("unordered list markers pass through intact", () => {
  const input = "Key points:\n- Accuracy first\n* Streak stability\n+ Don't rush the tail end";
  assert.equal(normalizeUserFacingText(input), input);
});

test("GFM tables pass through cell-for-cell", () => {
  const input = [
    "| Scenario | Accuracy | Avg TTK |",
    "| --- | ---: | :--- |",
    "| Aim Trainer | 41.2% | 1.8s |",
    "| Gridshot | 87.0% | 0.9s |",
  ].join("\n");
  assert.equal(normalizeUserFacingText(input), input);
});

test("inline bold and @time markers pass through", () => {
  assert.equal(normalizeUserFacingText("**Kill 6** is the turning point, review @41.2s"), "**Kill 6** is the turning point, review @41.2s");
});

test("heading markers are stripped but heading text survives as plain paragraph", () => {
  assert.equal(normalizeUserFacingText("## This week's focus\n\nContent"), "This week's focus\n\nContent");
  // GFM semantics: # without a following space is not a heading; passed through as-is
  assert.equal(normalizeUserFacingText("##Title"), "##Title");
});

test("fenced code blocks are removed with their content, closed or not", () => {
  assert.equal(normalizeUserFacingText("Before\n```python\nprint('x')\n```\nAfter"), "Before\nAfter");
  // Unclosed fence (mid-stream): residue after the known fence is swallowed too; converges once the final text closes it
  assert.equal(normalizeUserFacingText("Before\n```\nHalf"), "Before");
  // mermaid belongs to the fence family
  assert.equal(normalizeUserFacingText("See chart\n```mermaid\ngraph TD; A-->B;\n```"), "See chart");
});

test("blockquote markers are stripped, quoted text survives", () => {
  assert.equal(normalizeUserFacingText("> A quoted sentence"), "A quoted sentence");
});

test("image syntax disappears entirely", () => {
  assert.equal(normalizeUserFacingText("Result ![screenshot](https://evil.example/x.png)above"), "Result above");
});

test("all HTML is stripped, including event-handler vectors and script blocks", () => {
  // Inline tags stripped, text kept
  assert.equal(normalizeUserFacingText("<b>Bold</b> text"), "Bold text");
  assert.equal(normalizeUserFacingText('<img src=x onerror="alert(1)">'), "");
  // script/style/iframe stripped entirely, tags and content
  assert.equal(normalizeUserFacingText("<script>alert(document.cookie)</script>Body"), "Body");
  assert.equal(normalizeUserFacingText("<style>*{}</style>Body"), "Body");
  assert.equal(normalizeUserFacingText('<iframe src="https://evil.example"></iframe>Body'), "Body");
  // Comments and unclosed tags likewise leave no trace; ordinary comparison operators are unaffected
  assert.equal(normalizeUserFacingText("<!-- comment -->Body <a href='x'"), "Body");
  assert.equal(normalizeUserFacingText("End when 5<6"), "End when 5<6");
});

test("inline code backticks unwrap while keeping content (not in whitelist)", () => {
  assert.equal(normalizeUserFacingText("Press the `Shift` key"), "Press the Shift key");
});

test("normalization is idempotent for the whitelisted shapes", () => {
  const input = "| a | b |\n| - | - |\n1. **Key point** @12.3s";
  const once = normalizeUserFacingText(input);
  assert.equal(once, input);
  assert.equal(normalizeUserFacingText(once), once);
});
