import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DISCUSSION_BAR_MAX_PINNED,
  discussionChipLabel,
  groupDiscussionChips,
  type DiscussionChip,
} from "./discussion-bar";
import { translate } from "./i18n/core";

// “This discussion” attachment bar inline/overflow grouping (decided 0905): only the first 3 completed chips are shown inline,
// the rest collapse into a dropdown; copy matches the existing chips exactly; ordering semantics unchanged.

function chip(id: number): DiscussionChip {
  return { id, label: `Scenario ${id}` };
}

test("discussion bar pins the first three finished chips in array order", () => {
  const { pinned, overflow } = groupDiscussionChips([chip(1), chip(2), chip(3), chip(4), chip(5)]);
  assert.deepEqual(pinned.map((entry) => entry.id), [1, 2, 3]);
  // Overflow group goes into the dropdown menu in original order.
  assert.deepEqual(overflow.map((entry) => entry.id), [4, 5]);
});

test("discussion bar skips the overflow toggle when finished chips fit the flat row", () => {
  // Exactly 3: all inline, overflow empty (caller renders no arrow).
  const exact = groupDiscussionChips([chip(1), chip(2), chip(3)]);
  assert.equal(exact.pinned.length, DISCUSSION_BAR_MAX_PINNED);
  assert.deepEqual(exact.overflow, []);
  // An empty list is equally safe.
  const empty = groupDiscussionChips([]);
  assert.deepEqual(empty.pinned, []);
  assert.deepEqual(empty.overflow, []);
  // The limit is overridable (unused by current callers, only for pure-function completeness).
  const wider = groupDiscussionChips([chip(1), chip(2)], 5);
  assert.equal(wider.pinned.length, 2);
  assert.deepEqual(wider.overflow, []);
});

test("discussion chip label matches the original chip copy", () => {
  assert.equal(discussionChipLabel(7, { scenario: "Gridshot", runId: 12 }), "Gridshot · run 12");
  // No run number: scenario name only.
  assert.equal(discussionChipLabel(7, { scenario: "Gridshot", runId: null }), "Gridshot");
  // Missing scenario name falls back to “Analysis #id” (consistent with the original chip's ?? fallback).
  assert.equal(
    discussionChipLabel(7, { scenario: null, runId: 3 }),
    translate("zh-CN", "coach.analysis.fallbackLabel", { id: 7 }) + translate("zh-CN", "coach.discussion.runSuffix", { runId: 3 }),
  );
  assert.equal(discussionChipLabel(7, undefined), translate("zh-CN", "coach.analysis.fallbackLabel", { id: 7 }));
});
