import assert from "node:assert/strict";
import { test } from "node:test";

import type { MemberMe, MemberStatusResponse } from "@/lib/types";
import { reduceMemberStatus } from "@/lib/member-state";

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

const signedIn: MemberStatusResponse = {
  ok: true,
  logged_in: true,
  profile_id: 7,
  active_profile_id: 7,
  me: goodMe,
};
const unavailable: MemberStatusResponse = {
  ok: false,
  logged_in: true,
  code: "unavailable",
  message: "Account service is temporarily unreachable.",
};
const signedOut: MemberStatusResponse = {
  ok: false,
  logged_in: false,
  code: "unauthorized",
  message: "Not signed in to Aiming Cookie.",
};

test("Sign-in success: replace me (reduceMemberStatus only decides, never touches the cache)", () => {
  const action = reduceMemberStatus(null, signedIn);
  assert.deepEqual(action, { kind: "signed-in", me: goodMe });
});

test("Account service unreachable: keep last value — “Unknown” must never render as “Not signed in” (1003 lost-login feedback)", () => {
  const kept = reduceMemberStatus(goodMe, unavailable);
  assert.deepEqual(kept, { kind: "unavailable", keep: goodMe });
  // Cold start without cache: keep=null; the UI shows unreachable/loading, not the cleared not-signed-in state.
  const cold = reduceMemberStatus(null, unavailable);
  assert.deepEqual(cold, { kind: "unavailable", keep: null });
});

test("Server confirms not signed in (unauthorized): only then is clearing allowed", () => {
  const action = reduceMemberStatus(goodMe, signedOut);
  assert.deepEqual(action, { kind: "signed-out" });
});
