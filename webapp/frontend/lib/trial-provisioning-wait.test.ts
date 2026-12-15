import assert from "node:assert/strict";
import { test } from "node:test";

import {
  TRIAL_WAIT_POLL_INTERVAL_MS,
  TRIAL_WAIT_TIMEOUT_MS,
  nextTrialWaitDelay,
  trialWaitArrived,
  trialWaitVanished,
} from "./trial-provisioning-wait";
import type { MemberMe } from "./types";

function me(overrides: Partial<MemberMe> = {}): MemberMe {
  return {
    user: { id: "u1", email: "u***@gmail.com", name: null },
    member: false,
    plan: null,
    status: "none",
    cancel_at_period_end: false,
    period_start: null,
    period_end: null,
    dunning: false,
    pools: {
      sub: null,
      boost: null,
    },
    current_pool: null,
    boost_buyable: false,
    server_time: "2026-10-11T00:00:00.000Z",
    ...overrides,
  };
}

// ── Arrival check: does not depend on trial.provisioning (fail-open main path) ────────────────

test("trialWaitArrived: any non-empty pool or member=true means credited", () => {
  assert.equal(trialWaitArrived(me({ pools: { sub: { remaining: 300_000, grant: 300_000, pct: 100 }, boost: null } })), true);
  assert.equal(trialWaitArrived(me({ pools: { sub: null, boost: { remaining: 10, grant: 100, pct: 10 } } })), true);
  assert.equal(trialWaitArrived(me({ member: true })), true);
  // All empty (/me shape during the in-flight window): not arrived.
  assert.equal(trialWaitArrived(me()), false);
  // Fetch failed / not logged in (null): not arrived, keep waiting.
  assert.equal(trialWaitArrived(null), false);
});

// ── Early termination: only when all fields are present and explicitly failed (default fail-open) ───────────

test("trialWaitVanished: active + not in flight + no pool + no membership → failed, terminate early", () => {
  assert.equal(
    trialWaitVanished(me({ trial: { active: true, analyses_remaining: 3, questions_remaining: 3, verified_at: null, provisioning: false } })),
    true,
  );
});

test("trialWaitVanished: missing fields / mismatched shape never terminate early (fail-open)", () => {
  // provisioning missing (old Worker does not send the new field) → unknown, wait until full timeout.
  assert.equal(
    trialWaitVanished(me({ trial: { active: true, analyses_remaining: 3, questions_remaining: 3, verified_at: null } })),
    false,
  );
  // provisioning=true (still in flight) → do not terminate.
  assert.equal(
    trialWaitVanished(me({ trial: { active: true, analyses_remaining: 3, questions_remaining: 3, verified_at: null, provisioning: true } })),
    false,
  );
  // active=false (no trial state) → this check does not apply.
  assert.equal(
    trialWaitVanished(me({ trial: { active: false, analyses_remaining: 0, questions_remaining: 0, verified_at: null, provisioning: false } })),
    false,
  );
  // trial absent / me is null → do not terminate.
  assert.equal(trialWaitVanished(me()), false);
  assert.equal(trialWaitVanished(null), false);
});

// ── Polling plan: 5s steps, capped at 120s wall clock ─────────────────────────────────────

test("nextTrialWaitDelay: 5s steps, final step before timeout, stops at deadline", () => {
  assert.equal(TRIAL_WAIT_POLL_INTERVAL_MS, 5_000);
  assert.equal(TRIAL_WAIT_TIMEOUT_MS, 120_000);
  assert.equal(nextTrialWaitDelay(0), 5_000);
  assert.equal(nextTrialWaitDelay(119_000), 1_000);
  assert.equal(nextTrialWaitDelay(120_000), null);
  assert.equal(nextTrialWaitDelay(130_000), null);
});
