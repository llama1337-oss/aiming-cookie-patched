import assert from "node:assert/strict";
import { test } from "node:test";

import type { MemberMe } from "@/lib/types";

// readMemberCache reads the cache once at module load: install window/localStorage first, then dynamically
// import (node has no window; without it we hit the SSR empty branch and cannot test the persistence path).
type LocalStorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};
const store = new Map<string, string>();
(globalThis as unknown as { window: { localStorage: LocalStorageLike } }).window = {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  },
};

const MEMBER_CACHE_KEY = "aiming-cookie.member.cache";

const goodMe = {
  user: { id: "u1", email: "user@example.com", name: null },
  member: true,
  plan: "standard",
  status: "active",
  cancel_at_period_end: false,
  period_start: null,
  period_end: null,
  dunning: false,
  pools: { sub: null, boost: null },
  current_pool: null,
  boost_buyable: false,
  server_time: "2026-10-03T00:00:00Z",
} satisfies MemberMe;

test("readMemberCache returns the stored object when the cache shape is intact", async () => {
  const { readMemberCache } = await import("@/lib/member-state");
  store.set(MEMBER_CACHE_KEY, JSON.stringify(goodMe));
  assert.deepEqual(readMemberCache(), goodMe);
});

test("readMemberCache silently discards corrupt caches (missing user / pools, member not boolean)", async () => {
  const { readMemberCache } = await import("@/lib/member-state");
  const cases: unknown[] = [];
  // Missing user (me.user.email at member.ts:325 has no guard).
  const { user: _user, ...withoutUser } = goodMe;
  cases.push(withoutUser);
  // Missing pools (me.pools.sub at member.ts:111 has no guard).
  const { pools: _pools, ...withoutPools } = goodMe;
  cases.push(withoutPools);
  // member is not a boolean.
  cases.push({ ...goodMe, member: "yes" });
  // user is not an object / email is not a string / pools is not an object.
  cases.push({ ...goodMe, user: "u1" });
  cases.push({ ...goodMe, user: { ...goodMe.user, email: 42 } });
  cases.push({ ...goodMe, pools: "oops" });
  for (const broken of cases) {
    store.set(MEMBER_CACHE_KEY, JSON.stringify(broken));
    assert.equal(readMemberCache(), null, JSON.stringify(broken));
  }
});

test("isMemberCacheShape rejects non-object payloads", async () => {
  const { isMemberCacheShape } = await import("@/lib/member-state");
  for (const value of [null, "x", 42, true, undefined]) {
    assert.equal(isMemberCacheShape(value), false, String(value));
  }
});
