import assert from "node:assert/strict";
import { test } from "node:test";

import { buildCoachAnalysisDraft, formatHistoryDate } from "../lib/contracts";

function run(overrides: Partial<Parameters<typeof buildCoachAnalysisDraft>[0]["runs"][number]> = {}) {
  return {
    run_ref: "run:1",
    scenario: "KovaaK's Smooth Tracking",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

test("draft for a single run quotes scenario, relative time and the run ref", () => {
  const draft = buildCoachAnalysisDraft({ runs: [run()], analyses: [] });
  assert.match(draft, /^Please analyze this training run: /);
  assert.match(draft, /KovaaK's Smooth Tracking, Today \d{2}:\d{2} \(run:1\)/);
  assert.match(draft, /, and discuss the main issues and how to improve\.$/);
});

test("draft for multiple runs switches to the plural lead and joins with ;", () => {
  const draft = buildCoachAnalysisDraft({
    runs: [
      run({ run_ref: "run:1", scenario: "Scenario A" }),
      run({ run_ref: "run:2", scenario: "Scenario B" }),
    ],
    analyses: [],
  });
  assert.match(draft, /^Please analyze these training runs: Scenario A, Today \d{2}:\d{2} \(run:1\); Scenario B, Today \d{2}:\d{2} \(run:2\), and discuss the main issues and how to improve\.$/);
});

test("draft for finished analyses asks the Coach to read them by analysis ref", () => {
  const single = buildCoachAnalysisDraft({
    runs: [],
    analyses: [run({ run_ref: "analysis:3", scenario: "Scenario C" })],
  });
  assert.match(single, /^Please review this analysis: Scenario C, Today \d{2}:\d{2} \(analysis:3\), and discuss the main issues and how to improve\.$/);

  const plural = buildCoachAnalysisDraft({
    runs: [],
    analyses: [
      run({ run_ref: "analysis:3", scenario: "Scenario C" }),
      run({ run_ref: "analysis:4", scenario: "Scenario D" }),
    ],
  });
  assert.match(plural, /^Please review these analyses: Scenario C, Today \d{2}:\d{2} \(analysis:3\); Scenario D, Today \d{2}:\d{2} \(analysis:4\), and discuss the main issues and how to improve\.$/);
});

test("draft mixes pending runs and finished analyses in one request", () => {
  const draft = buildCoachAnalysisDraft({
    runs: [run({ run_ref: "run:7", scenario: "Scenario A" })],
    analyses: [run({ run_ref: "analysis:3", scenario: "Scenario C" })],
  });
  assert.match(draft, /^Please analyze this training run: Scenario A, Today \d{2}:\d{2} \(run:7\), Please review this analysis: Scenario C, Today \d{2}:\d{2} \(analysis:3\), and discuss the main issues and how to improve\.$/);
});

test("long scenario names are truncated but refs stay complete", () => {
  const longScenario = "KovaaK's_tile_flick_strafe Tracking challenge with a very long scenario name";
  const draft = buildCoachAnalysisDraft({ runs: [run({ run_ref: "run:9", scenario: longScenario })], analyses: [] });
  assert.ok(!draft.includes(longScenario));
  assert.match(draft, /\(run:9\)/);
});

test("five max-length selections degrade to time+ref form within the 240-char intent limit", () => {
  // Only the long date form (e.g. Dec 31 14:32, 11 chars) + scenario names truncated to 24 chars can push 5 entries past 240,
  // triggering the degraded branch that drops scenario names and keeps only time+ref. Pick a past date with a two-digit month and day,
  // so it always lands in the long month/day form and is never Today/Yesterday.
  let longDate = new Date();
  longDate.setDate(longDate.getDate() - 400);
  while (!(longDate.getMonth() >= 9 && longDate.getDate() >= 10)) {
    longDate.setDate(longDate.getDate() - 1);
  }
  const longDateIso = longDate.toISOString();
  const draft = buildCoachAnalysisDraft({
    runs: Array.from({ length: 3 }, (_, i) => run({
      run_ref: `run:${i + 1}`,
      scenario: `Very long scenario name test very long scenario name test very long scenario name test ${i}`,
      created_at: longDateIso,
    })),
    analyses: Array.from({ length: 2 }, (_, i) => run({
      run_ref: `analysis:${i + 1}`,
      scenario: `Very long scenario name test very long scenario name test very long scenario name test A${i}`,
      created_at: longDateIso,
    })),
  });
  assert.ok(draft.length <= 240, `draft length ${draft.length} exceeds the intent limit`);
  assert.ok(!draft.includes("Very long scenario name test"), "expected the degraded time+ref form without scenario names");
  for (const ref of ["run:1", "run:2", "run:3", "analysis:1", "analysis:2"]) {
    assert.match(draft, new RegExp(`\\(${ref}\\)`));
  }
});

test("missing fields fall back without dropping the ref", () => {
  const draft = buildCoachAnalysisDraft({ runs: [run({ scenario: null, created_at: null })], analyses: [] });
  assert.match(draft, /Time unknown \(run:1\)/);
  assert.equal(buildCoachAnalysisDraft({ runs: [], analyses: [] }), "");
});

test("formatHistoryDate renders relative buckets and passes through unknown input", () => {
  assert.equal(formatHistoryDate(null), "Time unknown");
  assert.equal(formatHistoryDate(undefined), "Time unknown");
  assert.equal(formatHistoryDate("not-a-date"), "not-a-date");
  const today = new Date();
  assert.match(formatHistoryDate(today.toISOString()), /^Today \d{2}:\d{2}$/);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  assert.match(formatHistoryDate(yesterday.toISOString()), /^Yesterday \d{2}:\d{2}$/);
});
