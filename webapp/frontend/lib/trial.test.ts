import assert from "node:assert/strict";
import { test } from "node:test";

import {
  TRIAL_PENDING_KEY,
  TRIAL_REPORTED_KEY,
  enqueuePendingTrialEvent,
  markTrialReported,
  parseTrialState,
  planTrialEvent,
  readPendingTrialEvents,
  readReportedTrialKeys,
  removePendingTrialEvent,
  shouldReportTrialEvent,
  trialRemainingFor,
  type PendingTrialEvent,
} from "./trial";

function fakeStorage(entries: Map<string, string> = new Map()): Storage {
  return {
    length: entries.size,
    clear: () => entries.clear(),
    getItem: (key: string) => (entries.has(key) ? (entries.get(key) as string) : null),
    key: () => null,
    removeItem: (key: string) => void entries.delete(key),
    setItem: (key: string, value: string) => void entries.set(key, value),
  } as Storage;
}

function brokenStorage(): Storage {
  return {
    length: 0,
    clear: () => {},
    getItem: () => null,
    key: () => null,
    removeItem: () => {},
    setItem: () => {
      throw new Error("storage disabled");
    },
  } as Storage;
}

const TRIAL = { active: true, analyses_remaining: 1, questions_remaining: 2, verified: false };
const ME = { user: { id: "u", email: "u@g", name: null }, trial: TRIAL };

test("Lenient trial-state parsing: only enter trial mode when the /me trial field has a complete shape", () => {
  const trial = parseTrialState(ME);
  assert.ok(trial);
  assert.equal(trial.active, true);
  assert.equal(trial.analysesRemaining, 1);
  assert.equal(trial.questionsRemaining, 2);
  assert.equal(trial.verified, false);
});

test("Lenient trial-state parsing (fail-open): missing fields or wrong shape are always treated as no trial state", () => {
  // Cross-end contract: /me shape changes must not crash the client; missing trial = no trial state, take the existing path.
  assert.equal(parseTrialState(null), null);
  assert.equal(parseTrialState(undefined), null);
  assert.equal(parseTrialState("nope"), null);
  assert.equal(parseTrialState({ user: {} }), null); // No trial field
  assert.equal(parseTrialState({ trial: "yes" }), null); // Not an object
  assert.equal(parseTrialState({ trial: {} }), null); // active missing
  assert.equal(parseTrialState({ trial: { active: false, analyses_remaining: 1, questions_remaining: 2 } }), null);
  assert.equal(parseTrialState({ trial: { active: true, questions_remaining: 2 } }), null); // Missing analyses_remaining
  assert.equal(parseTrialState({ trial: { active: true, analyses_remaining: "1", questions_remaining: 2 } }), null); // Not a number
  assert.equal(parseTrialState({ trial: { active: true, analyses_remaining: -1, questions_remaining: 2 } }), null); // Negative number
  assert.equal(parseTrialState({ trial: { active: true, analyses_remaining: 1.5, questions_remaining: 2 } })?.analysesRemaining, 1, "Decimals are leniently coerced to integers");
});

test("Lenient trial-state parsing: missing verified is derived from “analysis quota used up”; explicit boolean takes precedence", () => {
  assert.equal(parseTrialState({ trial: { active: true, analyses_remaining: 0, questions_remaining: 2 } })?.verified, true);
  assert.equal(parseTrialState({ trial: { active: true, analyses_remaining: 1, questions_remaining: 2 } })?.verified, false);
  assert.equal(parseTrialState({ trial: { ...TRIAL, verified: true } })?.verified, true);
});

test("Report gate: only passes when logged in, in trial state, and the corresponding remaining>0", () => {
  const trial = parseTrialState(ME);
  assert.ok(trial);
  assert.equal(shouldReportTrialEvent("analysis_done", trial), true);
  assert.equal(shouldReportTrialEvent("question_answered", trial), true);
  assert.equal(shouldReportTrialEvent("analysis_done", null), false, "No trial state does not pass the gate");
  assert.equal(shouldReportTrialEvent("analysis_done", { active: true, analysesRemaining: 0, questionsRemaining: 2, verified: true }), false);
  assert.equal(shouldReportTrialEvent("question_answered", { active: true, analysesRemaining: 1, questionsRemaining: 0, verified: false }), false);
  assert.equal(trialRemainingFor("analysis_done", trial), 1);
  assert.equal(trialRemainingFor("question_answered", trial), 2);
  assert.equal(trialRemainingFor("analysis_done", null), 0);
});

test("Report plan: gate closed / already reported / sendable are three distinct states (concurrent double triggers deduped via reported marker)", () => {
  const trial = parseTrialState(ME);
  assert.ok(trial);
  assert.equal(planTrialEvent("analysis_done", "analysis:42", trial, new Set()), "send");
  assert.equal(planTrialEvent("analysis_done", "analysis:42", trial, new Set(["analysis:42"])), "duplicate");
  assert.equal(planTrialEvent("analysis_done", "analysis:42", null, new Set()), "gate");
  assert.equal(planTrialEvent("analysis_done", "analysis:42", undefined, new Set()), "gate", "Gate treated as closed when /me has not been fetched");
  assert.equal(planTrialEvent("question_answered", "coach-run:1", { active: true, analysesRemaining: 0, questionsRemaining: 0, verified: true }, new Set()), "gate", "No more reports once both are exhausted");
});

test("Local dedup and retry queue: read/write round trip; bad data treated as empty set/empty queue", () => {
  const store = fakeStorage();
  assert.deepEqual([...readReportedTrialKeys(store)], []);
  markTrialReported(store, "analysis:42");
  markTrialReported(store, "coach-run:1");
  assert.deepEqual([...readReportedTrialKeys(store)].sort(), ["analysis:42", "coach-run:1"]);

  const event: PendingTrialEvent = { type: "analysis_done", key: "analysis:42" };
  enqueuePendingTrialEvent(store, event);
  enqueuePendingTrialEvent(store, { type: "question_answered", key: "coach-run:1" });
  enqueuePendingTrialEvent(store, { type: "analysis_done", key: "analysis:42" }, );
  assert.deepEqual(readPendingTrialEvents(store), [event, { type: "question_answered", key: "coach-run:1" }], "Duplicate enqueue with the same key is swallowed");
  removePendingTrialEvent(store, event);
  assert.deepEqual(readPendingTrialEvents(store), [{ type: "question_answered", key: "coach-run:1" }]);

  const broken = brokenStorage();
  assert.deepEqual([...readReportedTrialKeys(broken)], []);
  assert.deepEqual(readPendingTrialEvents(broken), []);
  assert.doesNotThrow(() => markTrialReported(broken, "x"));
  assert.doesNotThrow(() => enqueuePendingTrialEvent(broken, event));
  assert.doesNotThrow(() => removePendingTrialEvent(broken, event));

  const corrupt = fakeStorage(new Map([
    [TRIAL_REPORTED_KEY, "{not json"],
    [TRIAL_PENDING_KEY, "{\"weird\": true}"],
  ]));
  assert.deepEqual([...readReportedTrialKeys(corrupt)], []);
  assert.deepEqual(readPendingTrialEvents(corrupt), []);
});
