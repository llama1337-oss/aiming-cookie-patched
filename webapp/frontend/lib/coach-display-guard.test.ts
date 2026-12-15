import assert from "node:assert/strict";
import { test } from "node:test";

import {
  COACH_DISPLAY_GUARD_DENSITY_MIN_CHARS,
  COACH_DISPLAY_GUARD_DENSITY_THRESHOLD,
  COACH_DISPLAY_GUARD_MIN_BLOCK_RUN,
  COACH_SEND_MIN_REPLACEMENT_CHARS,
  countReplacementChars,
  detectCorruptedReply,
} from "./coach-display-guard";

// Display-layer block-character guard (lib/coach-display-guard.ts): locks the threshold boundaries of the two criteria (run/density)
// and the merged-count convention. █=U+2588, replacement char=U+FFFD.

test("run threshold boundary: 63 does not match, 64 matches", () => {
  const below = detectCorruptedReply("\u2588".repeat(COACH_DISPLAY_GUARD_MIN_BLOCK_RUN - 1));
  assert.equal(below.hit, false);
  assert.equal(below.maxRun, 63);
  const at = detectCorruptedReply("\u2588".repeat(COACH_DISPLAY_GUARD_MIN_BLOCK_RUN));
  assert.equal(at.hit, true);
  assert.equal(at.maxRun, 64);
});

test("█ and U+FFFD counted together: interleaving within one segment still counts as one run", () => {
  // 32+32 separately is under 64; merged it exactly hits the threshold — locks the merge convention.
  const merged = detectCorruptedReply(
    "\u2588".repeat(32) + "\uFFFD".repeat(32),
  );
  assert.equal(merged.hit, true);
  assert.equal(merged.maxRun, 64);
  // Two segments separated by normal characters are not merged: 40+40 still does not match (text <120, density path not involved).
  const separated = detectCorruptedReply(
    "\u2588".repeat(40) + "abc" + "\u2588".repeat(40),
  );
  assert.equal(separated.hit, false);
  assert.equal(separated.maxRun, 40);
});

test("Density path: ≥120 chars with ratio ≥30% matches, 29% does not", () => {
  assert.ok(COACH_DISPLAY_GUARD_DENSITY_MIN_CHARS === 120);
  assert.ok(COACH_DISPLAY_GUARD_DENSITY_THRESHOLD === 0.3);
  // 42 blocks + 98 normal = 140 chars, density exactly 0.30 → match; run is only 1.
  const at = detectCorruptedReply("x\u2588".repeat(42) + "y".repeat(56));
  assert.equal(at.len, 140);
  assert.equal(at.maxRun, 1);
  assert.ok(Math.abs(at.density - 0.3) < 1e-9);
  assert.equal(at.hit, true);
  // 41 blocks + 99 normal = 140 chars, density ≈0.293 → no match.
  const below = detectCorruptedReply("x\u2588".repeat(41) + "y".repeat(58));
  assert.equal(below.len, 140);
  assert.equal(below.hit, false);
  // Density counts only non-whitespace chars: whitespace is excluded from the denominator and does not dilute the ratio (120 spaces + 42 blocks + 98 letters is still exactly 0.30, match).
  const withSpaces = detectCorruptedReply(" ".repeat(120) + "\u2588".repeat(42) + "a".repeat(98));
  assert.equal(withSpaces.len, 260);
  assert.ok(Math.abs(withSpaces.density - COACH_DISPLAY_GUARD_DENSITY_THRESHOLD) < 1e-9);
  assert.equal(withSpaces.hit, true);
});

test("Short text with high ratio does not trigger density path (avoid false positives on short replies)", () => {
  const short = detectCorruptedReply("\u2588\u2588\uFFFD\u2588");
  assert.ok(short.len < COACH_DISPLAY_GUARD_DENSITY_MIN_CHARS);
  assert.equal(short.hit, false);
  assert.ok(short.density > COACH_DISPLAY_GUARD_DENSITY_THRESHOLD);
});

test("Normal text does not match (mixed Chinese/English, punctuation and newlines)", () => {
  const normal = detectCorruptedReply(
    "教练建议先降低灵敏度，再逐步提高命中率。\nTry lowering your sensitivity first, then build up speed.\n",
  );
  assert.equal(normal.hit, false);
  assert.equal(normal.maxRun, 0);
  assert.equal(normal.density, 0);
  assert.equal(detectCorruptedReply("").hit, false);
});

test("countReplacementChars counts only U+FFFD, not █", () => {
  assert.equal(countReplacementChars("\uFFFD\uFFFD\u2588\u2588"), 2);
  assert.equal(countReplacementChars("Normal text"), 0);
  assert.equal(countReplacementChars(""), 0);
  assert.ok(COACH_SEND_MIN_REPLACEMENT_CHARS === 2);
});
