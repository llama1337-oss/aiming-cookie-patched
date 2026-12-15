import assert from "node:assert/strict";
import { test } from "node:test";

import {
  getCoachRunActive,
  setCoachRunActive,
  subscribeCoachRunActive,
} from "./coach-run-activity";

// Test cases for the module-level singleton each restore the initial value so nothing leaks between them (node --test runs them sequentially in the same process).

test("setCoachRunActive stores and toggles the active flag", () => {
  const original = getCoachRunActive();
  try {
    setCoachRunActive(false);
    assert.equal(getCoachRunActive(), false);
    setCoachRunActive(true);
    assert.equal(getCoachRunActive(), true);
    setCoachRunActive(false);
    assert.equal(getCoachRunActive(), false);
  } finally {
    setCoachRunActive(original);
  }
});

test("subscribeCoachRunActive notifies only on real change and unsubscribe stops it", () => {
  const original = getCoachRunActive();
  try {
    setCoachRunActive(false);
    const seen: boolean[] = [];
    const unsubscribe = subscribeCoachRunActive(() => seen.push(getCoachRunActive()));
    setCoachRunActive(false); // Same value is idempotent: no broadcast.
    assert.deepEqual(seen, []);
    setCoachRunActive(true);
    setCoachRunActive(true);
    assert.deepEqual(seen, [true]);
    unsubscribe();
    setCoachRunActive(false); // Unsubscribed: no longer receives updates.
    assert.deepEqual(seen, [true]);
    assert.equal(getCoachRunActive(), false);
  } finally {
    setCoachRunActive(original);
  }
});
