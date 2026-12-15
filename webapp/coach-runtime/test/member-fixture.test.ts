import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// UI-state fixture from plan §4.2: AC_MEMBER_FIXTURE must be set before modules are imported
// (the fixture reads the env var once at module load, matching the sidecar lifetime).
// node --test runs each test file in its own process, so changing the env var here does not pollute other tests.
const testRoot = join(process.env.TEMP ?? process.env.TMP ?? ".", `ac-member-fixture-${process.pid}-${Date.now()}`);
process.env.DATA_ROOT = testRoot;
process.env.AC_ACCOUNTS_BASE_URL = "http://127.0.0.1:1";
process.env.AC_MEMBER_GATEWAY_BASE_URL = "http://127.0.0.1:1/v1";
process.env.AC_MEMBER_FIXTURE = "lost";

const memberAuth = await import("../src/member-auth.ts");

test("fixture mode serves the lost state (both pools drained) without any network", async () => {
  if (process.env.TEMP) mkdirSync(testRoot, { recursive: true });
  try {
    const result = await memberAuth.fetchMemberMe();
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.me.status, "expired");
    assert.equal(result.ok && result.me.member, false);
    assert.equal(result.ok && result.me.pools.sub?.pct, 0);
    assert.equal(result.ok && result.me.pools.boost, null);
    // Under the fixture the connectivity test passes directly, no need to start the gateway.
    assert.deepEqual(await memberAuth.testMemberConnection(), { ok: true });
    assert.equal(memberAuth.storedMemberJwt(), "fixture-member-jwt");
  } finally {
    rmSync(testRoot, { recursive: true, force: true });
  }
});
