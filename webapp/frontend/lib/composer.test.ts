import assert from "node:assert/strict";
import { test } from "node:test";

import {
  COACH_DRAFT_DEBOUNCE_MS,
  RUN_STOP_REQUESTED_CODE,
  activeMentionQuery,
  applyMentionSelection,
  buildMentionCandidates,
  coachDraftStorageKey,
  filterMentionCandidates,
  hasStopRequestedEvent,
  readCoachDraft,
  readCoachDraftEnvelope,
  stepSentHistory,
  truncateQueuePreview,
  writeCoachDraft,
  writeCoachDraftEnvelope,
} from "./composer";
import { translate } from "./i18n/core";

// frontend-parity batch 5 (composer orchestration): lock down pure helper behavior.
// Spec source: docs/frontend-parity-research-digests.md §11.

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

test("queue chip preview collapses whitespace and truncates at 96 chars", () => {
  assert.equal(truncateQueuePreview("  a\n\nb  c "), "a b c");
  const long = "x".repeat(120);
  const preview = truncateQueuePreview(long);
  assert.equal(preview.length, 97); // 96 + ellipsis
  assert.ok(preview.endsWith("…"));
});

test("draft storage keys follow the three-level scope contract with pane suffix", () => {
  assert.equal(coachDraftStorageKey({ kind: "session", sessionId: 12 }), "aiming-cookie.coach-draft.session.12");
  assert.equal(coachDraftStorageKey({ kind: "pending-convo" }), "aiming-cookie.coach-draft.PENDING_CONVO");
  assert.equal(coachDraftStorageKey({ kind: "new-convo" }), "aiming-cookie.coach-draft.NEW_CONVO");
  // Multi-pane instance suffix prevents cross-writing
  assert.equal(
    coachDraftStorageKey({ kind: "session", sessionId: 12 }, "overlay"),
    "aiming-cookie.coach-draft.session.12.pane-overlay",
  );
});

test("coach draft helpers degrade silently without usable storage and empty writes clear", () => {
  assert.equal(readCoachDraft(null, "k"), "");
  const store = fakeStorage();
  writeCoachDraft(store, "k", "draft");
  assert.equal(readCoachDraft(store, "k"), "draft");
  writeCoachDraft(store, "k", "");
  assert.equal(readCoachDraft(store, "k"), "");
});

// Draft envelope v2 (decision ③: quote blocks persist with the draft; reader stays compatible with v1 plain text).

test("envelope v2 round-trips text plus quotes through the scoped key", () => {
  const store = fakeStorage();
  writeCoachDraftEnvelope(store, "k", { text: "body draft", quotes: [{ id: 3, text: "quote one" }] });
  // Stored value is an explicit v2 envelope
  const raw = store.getItem("k");
  assert.ok(raw?.startsWith("{"));
  assert.deepEqual(JSON.parse(raw as string), { v: 2, text: "body draft", quotes: [{ id: 3, text: "quote one" }] });
  assert.deepEqual(readCoachDraftEnvelope(store, "k"), { text: "body draft", quotes: [{ id: 3, text: "quote one" }] });
});

test("envelope reads accept legacy plain-text drafts with empty quotes", () => {
  const store = fakeStorage(new Map([["k", "legacy plain-text draft"]]));
  assert.deepEqual(readCoachDraftEnvelope(store, "k"), { text: "legacy plain-text draft", quotes: [] });
  assert.deepEqual(readCoachDraftEnvelope(fakeStorage(), "missing"), { text: "", quotes: [] });
});

test("envelope writes clear the key only when text and quotes are both empty", () => {
  const store = fakeStorage();
  writeCoachDraftEnvelope(store, "k", { text: "", quotes: [] });
  assert.equal(store.getItem("k"), null);
  // Persist even when only quote blocks remain
  writeCoachDraftEnvelope(store, "k", { text: "", quotes: [{ id: 1, text: "lone quote" }] });
  assert.deepEqual(readCoachDraftEnvelope(store, "k"), { text: "", quotes: [{ id: 1, text: "lone quote" }] });
  writeCoachDraftEnvelope(store, "k", { text: "", quotes: [] });
  assert.equal(store.getItem("k"), null);
});

test("envelope reads drop malformed quote entries and keep a salvageable draft", () => {
  const malformed = JSON.stringify({ v: 2, text: "hi", quotes: [{ id: 1 }, null, { id: 2, text: "okay" }, 42] });
  const store = fakeStorage(new Map([["k", malformed]]));
  assert.deepEqual(readCoachDraftEnvelope(store, "k"), { text: "hi", quotes: [{ id: 2, text: "okay" }] });
  // Bad JSON or unknown version: fall back to legacy text so user input is never lost
  const broken = fakeStorage(new Map([["k", "{oops"]]));
  assert.deepEqual(readCoachDraftEnvelope(broken, "k"), { text: "{oops", quotes: [] });
  const future = fakeStorage(new Map([["k", JSON.stringify({ v: 99, text: "new version" })]]));
  assert.deepEqual(readCoachDraftEnvelope(future, "k"), { text: JSON.stringify({ v: 99, text: "new version" }), quotes: [] });
});

test("debounce constant stays inside the spec window", () => {
  assert.ok(COACH_DRAFT_DEBOUNCE_MS >= 300 && COACH_DRAFT_DEBOUNCE_MS <= 500);
});

test("mention candidates dedupe tokens, carry human labels and type hints (0911 feedback)", () => {
  const candidates = buildMentionCandidates({
    analysisIds: [3, 5, 3],
    analysisLabels: { 3: "1wall6targets_small · Sep 8 02:58" },
    scenarioNames: ["1wall6targets_small", null, "Gridshot"],
  });
  assert.deepEqual(candidates, [
    // Analysis candidate main label = scenario · run time (human-readable, never the analysis:N machine code),
    // no type hint needed (label is self-explanatory); without metadata fall back to “Analysis #N”.
    { token: "analysis:3", label: "1wall6targets_small · Sep 8 02:58", hint: "" },
    { token: "analysis:5", label: translate("zh-CN", "coach.analysis.fallbackLabel", { id: 5 }), hint: "" },
    // Scenario and analysis candidates are two kinds of reference (mount vs discuss score); same names no longer swallow each other.
    { token: "1wall6targets_small", label: "1wall6targets_small", hint: translate("zh-CN", "coach.mention.scenarioHint") },
    { token: "Gridshot", label: "Gridshot", hint: translate("zh-CN", "coach.mention.scenarioHint") },
  ]);
});

test("mention trigger opens on boundary @, closes on whitespace and mid-word @", () => {
  assert.equal(activeMentionQuery("ok @an", 6), "an"); // caret right after n
  assert.equal(activeMentionQuery("@", 1), ""); // Empty query = full list
  assert.equal(activeMentionQuery("id x@analy", 10), null); // Non-boundary @ does not trigger
  assert.equal(activeMentionQuery("@analysis:3 done", 16), null); // Space closes = tokenization done
  assert.equal(activeMentionQuery("@a b", 4), null);
  assert.equal(activeMentionQuery("", 0), null);
});

test("mention query keeps matching after partial token input", () => {
  assert.equal(activeMentionQuery("re @analysis:3 of", 14), "analysis:3");
});

test("selection replaces the fragment, appends the closing space, and moves the caret", () => {
  const result = applyMentionSelection("go @anarest", 7, "analysis:33");
  assert.equal(result.text, "go analysis:33 rest");
  assert.equal(result.caret, "go analysis:33 ".length);
  // No query is parsed at the new caret after insertion: tokenization (trailing space closes) prevents retriggering
  assert.equal(activeMentionQuery(result.text, result.caret), null);
});

test("mention filtering matches token or label case-insensitively", () => {
  const candidates = buildMentionCandidates({
    analysisIds: [9],
    scenarioNames: ["Gridshot"],
  });
  assert.deepEqual(filterMentionCandidates(candidates, "grid"), [{ token: "Gridshot", label: "Gridshot", hint: translate("zh-CN", "coach.mention.scenarioHint") }]);
  assert.deepEqual(filterMentionCandidates(candidates, "ANALYSIS"), [{ token: "analysis:9", label: translate("zh-CN", "coach.analysis.fallbackLabel", { id: 9 }), hint: "" }]);
  assert.deepEqual(filterMentionCandidates(candidates, ""), candidates);
});

test("sent history stepping walks from newest to oldest and returns past both ends", () => {
  assert.equal(stepSentHistory(3, null, "up"), 2);
  assert.equal(stepSentHistory(3, 2, "up"), 1);
  assert.equal(stepSentHistory(3, 0, "up"), 0);
  assert.equal(stepSentHistory(3, 1, "down"), 2);
  assert.equal(stepSentHistory(3, 2, "down"), null); // Back to the original draft
  assert.equal(stepSentHistory(0, null, "up"), null);
});

// Stopping state derived: stop acceptance is expressed as a type=status / code=run_stop_requested event,
// status stays queued/running until the true terminal state; events persist with run.events and are recoverable.

test("stop-requested detection keys on status events carrying the stop code", () => {
  const stopEvent = { type: "status", code: RUN_STOP_REQUESTED_CODE };
  assert.equal(hasStopRequestedEvent([stopEvent]), true);
  assert.equal(hasStopRequestedEvent([{ type: "status", code: "other" }, stopEvent]), true);
  // Same code but non-status type (e.g. phase/tool) does not count as stop acceptance
  assert.equal(hasStopRequestedEvent([{ type: "phase", code: RUN_STOP_REQUESTED_CODE }]), false);
  assert.equal(hasStopRequestedEvent([]), false);
  assert.equal(
    hasStopRequestedEvent([{ type: "text", code: "partial" }, { type: "tool", code: "browser.open" }]),
    false,
  );
});
