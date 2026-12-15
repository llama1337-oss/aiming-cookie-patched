import assert from "node:assert/strict";
import test from "node:test";

import { loadDefaultCoachSystemPrompt, resolveSystemPrompt } from "../src/load-system-prompt.ts";

test("default coach system prompt loads and stays process-cached (TS-5)", () => {
  // TS-5 baseline: before the fix every call did a synchronous readFileSync (26KB,
  // ~0.3ms per call) on the per-turn hot path; after the fix the first read is
  // cached. The cache is not directly observable (strings are values), so this
  // locks load correctness and composition as a refactoring regression gate.
  const first = loadDefaultCoachSystemPrompt();
  assert.ok(first.length > 1000, "bundled coach-system.md must load");
  assert.equal(loadDefaultCoachSystemPrompt(), first);
  // An explicit request prompt wins verbatim (existing contract).
  assert.equal(resolveSystemPrompt("custom prompt"), "custom prompt");
  // Default: the bundled prompt itself.
  assert.equal(resolveSystemPrompt(), first);
});
