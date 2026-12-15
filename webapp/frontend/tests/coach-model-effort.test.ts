import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

const frontendRoot = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(frontendRoot, relativePath), "utf8");
}

test("profile types carry the optional reasoning_effort knob (five UI levels)", async () => {
  const types = await source("lib/types.ts");
  // The five-level semantics match the sidecar contracts: xhigh/max are Pi-internal levels and are not exposed.
  assert.match(types, /export type ProviderReasoningEffort = "minimal" \| "low" \| "medium" \| "high" \| "off";/);
  assert.match(types, /interface ProviderProfileCreate \{[\s\S]*?reasoning_effort\?: ProviderReasoningEffort \| null;/);
  assert.match(types, /interface ProviderProfile \{[\s\S]*?reasoning_effort\?: ProviderReasoningEffort \| null;/);
});

test("switchProviderModel routes effort adjustments through the model switch endpoint", async () => {
  const api = await source("lib/api.ts");
  assert.match(api, /reasoningEffort\?: ProviderReasoningEffort \| null/);
  // Omitted → sidecar keeps the stored effort (switching models does not change effort); null → reset to default.
  assert.match(api, /opts\.reasoningEffort !== undefined \? \{ reasoning_effort: opts\.reasoningEffort \} : \{\}/);
});

test("CoachModelMenu offers a reasoning-gated effort section in the model menu", async () => {
  const menu = await source("components/task6/CoachModelMenu.tsx");
  // Shown only when the current model is confirmed to support reasoning.
  assert.match(menu, /currentModel\?\.reasoning === true/);
  assert.match(menu, /coach\.model\.effortLabel/);
  // Full option set: “Default” = unset (runtime falls back to a high level), “Off” = explicit off.
  // i18n batch 4: level labels are dictionary keys, resolved via t() at render time.
  for (const labelKey of [
    "coach.effort.default",
    "coach.effort.off",
    "coach.effort.minimal",
    "coach.effort.low",
    "coach.effort.medium",
    "coach.effort.high",
  ]) {
    assert.match(menu, new RegExp(`label: "${labelKey}"`));
  }
  // Same route as switching models: attaches the default level, takes effect on the next reply.
  assert.match(menu, /switchProviderModel\(activeModelId, \{ reasoningEffort: nextEffort \}\)/);
});

test("custom profile model discovery projects catalog reasoning so the effort menu can appear", async () => {
  // 1003 fix regression lock: custom-tier model discovery previously omitted reasoning, so the effort menu was
  // always hidden for custom providers (including reasoning models). The projection must pass sidecar metadata through.
  const types = await source("lib/types.ts");
  assert.match(types, /interface CustomProviderModel \{[\s\S]*?reasoning\?: boolean;/);
  const menu = await source("components/task6/CoachModelMenu.tsx");
  assert.match(menu, /reasoning: model\.reasoning === true/);
});

test("effort menu renders model-supported levels instead of a hardcoded five", async () => {
  // 1003 decision by Diandian: hardcoding five levels lies on unsupported models (pi clamp converges silently, checked state
  // ≠ actual running level). The menu filters by catalog reasoning_efforts; missing field falls back to all five levels.
  const types = await source("lib/types.ts");
  assert.match(types, /interface CustomProviderModel \{[\s\S]*?reasoning_efforts\?: ProviderReasoningEffort\[\];/);
  assert.match(types, /interface ProviderCatalogModel \{[\s\S]*?reasoning_efforts\?: ProviderReasoningEffort\[\];/);
  const menu = await source("components/task6/CoachModelMenu.tsx");
  assert.match(menu, /currentModel\?\.reasoning_efforts/);
  assert.match(menu, /option\.value === "" \|\| !supportedEfforts \|\| supportedEfforts\.includes\(option\.value\)/);
  assert.match(menu, /effortOptions\.map\(\(option\)/);
});

test("Settings provider wizard gates the effort select and includes it in the shared payload", async () => {
  const section = await source("components/task6/ProviderSettingsSection.tsx");
  const lib = await source("lib/provider-wizard.ts");
  // Built-in catalog reasoning metadata determines visibility.
  assert.match(section, /wizardModelIsReasoning/);
  assert.match(section, /<Field label=\{t\("settings\.provider\.wizardEffortField"\)\}>/);
  // Dry run and persist share the payload: declared once, effective on both paths (lib pure function buildWizardPayload).
  assert.match(lib, /builtinModelIsReasoning[\s\S]*?draft\.reasoningEffort\s*\?\s*draft\.reasoningEffort/);
});

test("wizard effort select renders model-supported levels with the stored value kept visible", async () => {
  // 1003 decision by Diandian: the wizard dropdown speaks the same language as the composer menu — filter by catalog reasoning_efforts;
  // old sidecars without the field fall back to the full set; a stored level not in the supported list stays displayed (prevents select
  // with no matching option from falsely appearing as “Default”).
  const section = await source("components/task6/ProviderSettingsSection.tsx");
  assert.match(section, /const WIZARD_EFFORT_OPTIONS: ReadonlyArray<\{ value: ProviderReasoningEffort; label: MessageKey \}>/);
  assert.match(section, /wizardModelEfforts\s*\?\s*WIZARD_EFFORT_OPTIONS\.filter/);
  assert.match(section, /: WIZARD_EFFORT_OPTIONS;/);
  assert.match(section, /storedExtra/);
});
