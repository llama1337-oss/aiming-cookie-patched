import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

const frontendRoot = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(frontendRoot, relativePath), "utf8");
}

test("lib/api exposes a dry-run provider test against the dedicated sidecar route", async () => {
  const api = await source("lib/api.ts");
  assert.match(api, /export async function testProviderProfileDraft\(/);
  // Dry run reuses the collection-level shape of the existing test endpoint family; do not invent a second parallel API.
  assert.match(api, /\/v1\/provider-profiles\/test"/);
  assert.match(api, /body: JSON\.stringify\(profile\)/);
  // Return value reuses the existing ready/error status projection type.
  assert.match(api, /Promise<ProviderProfileStatus>/);
});

test("Settings provider wizard gates adding behind a passing dry run", async () => {
  const section = await source("components/task6/ProviderSettingsSection.tsx");
  assert.match(section, /testProviderProfileDraft/);
  // Before the test passes the button reads “Test”; only after passing does it become “Done”. Done requires a complete payload
  // (including the model selected after a successful test).
  assert.match(section, /disabled=\{wizardVerified \? !wizardPayload : !wizardProbePayload\}/);
  assert.match(section, /wizardVerified \? t\("settings\.provider\.wizardFinish"\) : t\("settings\.provider\.wizardTest"\)/);
  // Verification result is bound to the form fingerprint: any further change invalidates it and returns to the unverified state.
  assert.match(section, /wizardCheck\.fingerprint !== wizardFingerprint[\s\S]{0,80}abort\(\)/);
  assert.match(section, /wizardVerified = wizardCheck\.phase === "done"\s*\n\s*&& wizardCheck\.passed\s*\n\s*&& wizardCheck\.fingerprint === wizardFingerprint/);
  // Freeze the probe candidate and fingerprint at submit time; form changes in the meantime must not unlock saving.
  assert.match(section, /const payload = wizardProbePayload;\s*\n\s*const fingerprint = wizardFingerprint;/);
});

test("Settings provider wizard reports dry-run results inline instead of toast-only", async () => {
  const section = await source("components/task6/ProviderSettingsSection.tsx");
  // Step 2's inline live text carries the main result feedback: green text on success, red text on failure, staying on this step.
  assert.match(section, /<p className="task6-ok" aria-live="polite">\{t\("settings\.provider\.wizardCheckPassed"\)\}<\/p>/);
  assert.match(section, /<Notice tone="error">\{t\("settings\.provider\.wizardCheckFailed"\)\}<\/Notice>/);
  assert.match(section, /settings\.provider\.wizardCheckPassedDetail/);
  assert.match(section, /settings\.provider\.wizardCheckFailedDetail/);
  // While validation is in progress, clicking again cancels without freezing the UI; Toast is only auxiliary feedback for other actions.
  assert.match(section, /settings\.provider\.wizardCheckingHint/);
  assert.match(section, /[Ii]f controller\.signal\.aborted|\(controller\.signal\.aborted\)/);
});
