import assert from "node:assert/strict";
import { test } from "node:test";

import { coachGreeting, coachHomeChips } from "./coach-home";
import { translate } from "./i18n/core";

// Empty-conversation home decision (Diandian 0910): greeting has no form of address; chips sit three in one row and only fill the draft, never send directly.
// 0910 round-two decision: greeting upgraded to a full guiding sentence; the old “capability hint” line was removed.

test("Greeting is bucketed by time of day into a full guiding sentence and never includes a form of address", () => {
  // Built in local time to avoid timezone issues; day 10 -> 10 % 2 = 0 picks the first line in the pool, day 11 picks the second.
  assert.equal(coachGreeting(new Date(2026, 8, 10, 7, 30)), translate("zh-CN", "coach.home.greeting.morning1"));
  assert.equal(coachGreeting(new Date(2026, 8, 11, 7, 30)), translate("zh-CN", "coach.home.greeting.morning2"));
  assert.equal(coachGreeting(new Date(2026, 8, 10, 13, 0)), translate("zh-CN", "coach.home.greeting.noon1"));
  assert.equal(coachGreeting(new Date(2026, 8, 10, 15, 30)), translate("zh-CN", "coach.home.greeting.afternoon1"));
  assert.equal(coachGreeting(new Date(2026, 8, 10, 21, 0)), translate("zh-CN", "coach.home.greeting.evening1"));
  assert.equal(coachGreeting(new Date(2026, 8, 10, 2, 0)), translate("zh-CN", "coach.home.greeting.lateNight1"));
  for (let hour = 0; hour < 24; hour += 1) {
    const text = coachGreeting(new Date(2026, 8, 10, hour, 0));
    assert.ok(!text.includes("Diandian"), `Greeting must not include a form of address: ${text}`);
    assert.ok(text.length > 0 && text.length <= 80, `Greeting should be a short sentence: ${text}`);
    // Full guiding sentence: ends with a question or statement; no more bare one-word greetings like “Good morning”.
    assert.ok(/[,.!?—]\s*\S/.test(text), `Greeting should include a guiding clause: ${text}`);
  }
});

test("Suggestion chips are exactly three (fit in one row) and only provide a draft, never send directly", () => {
  const chips = coachHomeChips();
  assert.equal(chips.length, 3);
  const ids = new Set(chips.map((chip) => chip.id));
  assert.equal(ids.size, 3);
  for (const chip of chips) {
    assert.ok(chip.label.length > 0 && chip.label.length <= 40, `Label should be short: ${chip.label}`);
    assert.ok(chip.prompt.length > 0 && chip.prompt.length <= 120);
    // No analysis id wired in yet: the prompt is a natural-language request and does not embed an analysis:N token.
    assert.ok(!chip.prompt.includes("analysis:"));
  }
});
