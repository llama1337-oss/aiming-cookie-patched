import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ACTIVE_RUN_STORAGE_KEY,
  activeRunRefForSession,
  clearActiveRunRef,
  pinActiveRunRef,
  readActiveRunPins,
} from "./coach-run-resume";

// 0919 P2 defect (refresh after sending -> run disappears from the UI while the server keeps running it): pinning of in-flight runs.
// Behavior contract: persist on acceptance, overwrite within the same session, release on terminal state, silently degrade on corrupted/unavailable storage.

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

test("In-flight run pinning: persist on acceptance, read back by session, release on terminal state", () => {
  const store = fakeStorage();
  assert.equal(activeRunRefForSession(store, 173), null);

  pinActiveRunRef(store, 173, "agent_run:abc", 1_700_000_000_000);
  assert.equal(activeRunRefForSession(store, 173), "agent_run:abc");
  assert.deepEqual(readActiveRunPins(store), [
    { sessionId: 173, runRef: "agent_run:abc", pinnedAt: 1_700_000_000_000 },
  ]);

  // Pinning again in the same session = overwrite the old value (resending/retrying the first message yields a new run_ref), no stacking.
  pinActiveRunRef(store, 173, "agent_run:def");
  assert.equal(activeRunRefForSession(store, 173), "agent_run:def");
  assert.equal(readActiveRunPins(store).length, 1);

  // Other sessions are unaffected (each session pins its own).
  pinActiveRunRef(store, 174, "agent_run:ghi");
  assert.equal(activeRunRefForSession(store, 174), "agent_run:ghi");
  assert.equal(activeRunRefForSession(store, 173), "agent_run:def");

  // Terminal-state release clears only this session; once emptied the key is removed too (no empty-array garbage left behind).
  clearActiveRunRef(store, 173);
  assert.equal(activeRunRefForSession(store, 173), null);
  assert.equal(activeRunRefForSession(store, 174), "agent_run:ghi");
  clearActiveRunRef(store, 174);
  assert.equal(store.getItem(ACTIVE_RUN_STORAGE_KEY), null);
});

test("In-flight run pinning: invalid input is not persisted, corrupted data degrades silently", () => {
  const store = fakeStorage();
  // Non-positive session ids / ids without the agent_run prefix are always rejected (avoid writing garbage into storage).
  pinActiveRunRef(store, 0, "agent_run:abc");
  pinActiveRunRef(store, -1, "agent_run:abc");
  pinActiveRunRef(store, 173, "run:abc");
  pinActiveRunRef(store, 173.5, "agent_run:abc");
  assert.equal(store.getItem(ACTIVE_RUN_STORAGE_KEY), null);

  // Corrupted JSON / non-array / bad entries inside the array: bad data does not affect good entries.
  store.setItem(ACTIVE_RUN_STORAGE_KEY, "{ not json");
  assert.deepEqual(readActiveRunPins(store), []);
  store.setItem(ACTIVE_RUN_STORAGE_KEY, JSON.stringify({ sessionId: 173, runRef: "agent_run:abc" }));
  assert.deepEqual(readActiveRunPins(store), []);
  store.setItem(ACTIVE_RUN_STORAGE_KEY, JSON.stringify([
    { sessionId: "173", runRef: "agent_run:abc", pinnedAt: 1 },
    { sessionId: 174, runRef: "agent_run:ok", pinnedAt: 2 },
  ]));
  assert.deepEqual(readActiveRunPins(store).map((pin) => pin.runRef), ["agent_run:ok"]);
  assert.equal(activeRunRefForSession(store, 174), "agent_run:ok");
});

test("In-flight run pinning: degradation contract for unavailable storage and the entry cap", () => {
  // Private mode (setItem throws): all reads and writes are silent, nothing is thrown.
  const broken = brokenStorage();
  pinActiveRunRef(broken, 173, "agent_run:abc");
  assert.equal(activeRunRefForSession(broken, 173), null);
  clearActiveRunRef(broken, 173);
  assert.deepEqual(readActiveRunPins(broken), []);
  assert.doesNotThrow(() => pinActiveRunRef(null, 173, "agent_run:abc"));

  // Entry cap: the newest 8 entries are kept; the oldest session's pin is naturally evicted.
  const store = fakeStorage();
  for (let i = 1; i <= 10; i += 1) pinActiveRunRef(store, i, `agent_run:r${i}`, i);
  const pins = readActiveRunPins(store);
  assert.equal(pins.length, 8);
  assert.deepEqual(pins.map((pin) => pin.sessionId), [3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(activeRunRefForSession(store, 2), null);
  assert.equal(activeRunRefForSession(store, 10), "agent_run:r10");
});
