import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

// Slow-loading track (workflow D): progressive rendering contract for the settings page.
// Page frame stays mounted, each section has its own local skeleton, requests fire once in parallel, cache renders first then refreshes silently.
const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

test("Settings page frame stays mounted instead of a full-page loading return", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  // Root cause of the blank screen removed: no more whole-page return Loading while loading.
  assert.doesNotMatch(settings, /if \(loading\) return/);
  // The error page may only appear when “refresh failed and no usable content exists”.
  assert.match(settings, /loadError && !catalog && profiles\.length === 0/);
});

test("Settings shows per-section skeletons while each part is pending", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const providerSection = await source("components/task6/ProviderSettingsSection.tsx");
  // Provider section: local skeleton until light data arrives (after the master-detail rework the skeleton
  // renders with the section component; semantics unchanged). i18n batch 4: Loading copy uses a dictionary key.
  assert.match(providerSection, /\{loading \? \(\s*<Loading>\{t\("settings\.provider\.loadingSettings"\)\}<\/Loading>\s*\)/);
  // Capture / storage sections: heavy data waits independently without blocking other sections.
  assert.match(settings, /desktop && capture === null \? <Loading>\{t\("settings\.capture\.loading"\)\}<\/Loading> : null/);
  assert.match(settings, /desktop && storage === null \? <Loading>\{t\("settings\.storage\.loading"\)\}<\/Loading> : null/);
});

test("Settings issues light and heavy requests in one parallel batch", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  // Storage and unfinished captures are requested before the light-data await (no longer a two-stage waterfall).
  assert.match(settings, /const heavyPromise = desktop\s*\?\s*Promise\.all\(\[getStorage\(\), listIncompleteCaptures\(\)\]\)/);
  // The capture 3s race precedent stays unchanged.
  assert.match(settings, /Promise\.race\(\[getCaptureStatus\(\), captureTimeout\]\)/);
  // Light data and runs run in parallel within the same Promise.all.
  assert.match(settings, /listProviderProfiles\(\),\s*\n\s*getProviderCatalog\(\)\.catch\(\(\) => null\),\s*\n\s*getCalibrationProfile\(\),\s*\n\s*desktop \? Promise\.race\(\[getCaptureStatus\(\), captureTimeout\]\) : Promise\.resolve\(null\),\s*\n\s*desktop \? listKovaakRuns\(\)/);
  // Heavy data renders independently once it arrives, without waiting for light data.
  assert.match(settings, /setStorage\(nextStorage\);\s*\n\s*setIncomplete\(nextIncomplete\.items\);/);
});

test("Settings snapshot is stale-while-revalidate with a silent background refresh", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  assert.match(settings, /let settingsSnapshot: SettingsSnapshot \| null = null/);
  assert.match(settings, /if \(!force && settingsSnapshot\)/);
  // Cache-hit path: render first, set loading to false, then refresh silently in the background.
  assert.match(settings, /applySnapshot\(settingsSnapshot\);\s*\n\s*setLoadError\(settingsSnapshot\.catalog === null\);\s*\n\s*setLoading\(false\);\s*\n\s*void refreshRemote\(\)\.catch/);
});
