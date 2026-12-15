import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import {
  DEFAULT_LOCALE,
  DICTIONARIES,
  LOCALE_STORAGE_KEY,
  getLocale,
  interpolate,
  normalizeLocale,
  setLocale,
  subscribeLocale,
  t,
  translate,
  type Locale,
} from "../lib/i18n/core";
import { enUS } from "../lib/i18n/en-US";
import { zhCN } from "../lib/i18n/zh-CN";

// i18n infrastructure contract (established in batch 0; every later extraction batch must keep it all green):
// identical key sets, globally unique keys, key naming rules, missing-key fallback, interpolation behavior, persistence and subscription semantics.
// See .zcode/i18n-conventions.md for the implementation conventions.

const frontendRoot = path.resolve(import.meta.dirname, "..");
const LOCALES = Object.keys(DICTIONARIES) as Locale[];

test("Every locale has exactly the same key set as the zh-CN source dictionary (nothing missing, nothing extra)", () => {
  const sourceKeys = Object.keys(zhCN).sort();
  assert.ok(sourceKeys.length > 0, "zh-CN dictionary is empty — keep at least the sample entries");
  for (const locale of LOCALES) {
    const keys = Object.keys(DICTIONARIES[locale]).sort();
    assert.deepEqual(
      keys,
      sourceKeys,
      `${locale} key set differs from zh-CN: missing [${sourceKeys.filter((key) => !keys.includes(key)).join(", ")}], extra [${keys.filter((key) => !sourceKeys.includes(key)).join(", ")}]`,
    );
  }
});

test("Dictionary keys are globally unique (prevents silent key overwrites when splitting/merging dictionary files later)", () => {
  for (const locale of LOCALES) {
    const keys = Object.keys(DICTIONARIES[locale]);
    assert.equal(new Set(keys).size, keys.length, `${locale} has duplicate keys`);
  }
});

test("Key names follow the lowercase dot-separated namespace convention (at least two segments, each starting with a lowercase letter)", () => {
  for (const key of Object.keys(zhCN)) {
    assert.match(key, /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/, key);
  }
});

test("Dictionary values must not be empty strings (a missing translation should show up as a missing key, not empty copy)", () => {
  for (const locale of LOCALES) {
    for (const [key, value] of Object.entries(DICTIONARIES[locale])) {
      assert.ok(value.trim().length > 0, `${locale}: ${key} is an empty string`);
    }
  }
});

test("Lookup of a missing key returns the key itself unchanged (so gaps are caught by tests and by eye)", () => {
  assert.equal(translate("zh-CN", "missing.key"), "missing.key");
  assert.equal(translate("en-US", "missing.key"), "missing.key");
  // Keys are not processed at all; even odd characters pass through unchanged.
  assert.equal(translate("zh-CN", "missing.{weird"), "missing.{weird");
});

test("Interpolation: {name} placeholders replaced, missing params kept as-is, no params leaves template untouched, $ special sequences not reinterpreted", () => {
  setLocale("zh-CN");
  assert.equal(t("update.prompt.title", { version: "1.2.5" }), "Version 1.2.5 is available");
  assert.equal(t("update.prompt.title", { other: "x" }), "Version {version} is available");
  assert.equal(t("update.prompt.title"), "Version {version} is available");
  assert.equal(interpolate("a {v} b", { v: "$&$`$'" }), "a $&$`$' b");
});

test("t() follows the current locale; en-US uses the en dictionary", () => {
  setLocale("en-US");
  try {
    assert.equal(getLocale(), "en-US");
    assert.equal(t("update.prompt.installNow"), "Update now");
    assert.equal(t("update.prompt.title", { version: "1.2.5" }), "Version 1.2.5 is available");
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test("Locale normalization and default: invalid/missing values always fall back to zh-CN", () => {
  assert.equal(DEFAULT_LOCALE, "zh-CN");
  assert.equal(normalizeLocale(null), "zh-CN");
  assert.equal(normalizeLocale(undefined), "zh-CN");
  assert.equal(normalizeLocale("en"), "zh-CN");
  assert.equal(normalizeLocale(""), "zh-CN");
  assert.equal(normalizeLocale("en-US"), "en-US");
  assert.equal(normalizeLocale("zh-CN"), "zh-CN");
});

test("Locale persistence key follows the theme convention; setLocale notifies subscribers and getLocale reads it back", () => {
  assert.equal(LOCALE_STORAGE_KEY, "aiming-cookie.ui.locale");
  let notified = 0;
  const unsubscribe = subscribeLocale(() => {
    notified += 1;
  });
  try {
    setLocale("en-US");
    assert.equal(getLocale(), "en-US");
    assert.equal(notified, 1);
    setLocale("zh-CN");
    assert.equal(notified, 2);
  } finally {
    unsubscribe();
    setLocale(DEFAULT_LOCALE);
  }
});

test("en-US dictionary locks its key set via satisfies (runtime recheck of the tsc compile-time constraint)", () => {
  // The satisfies in en-US.ts only takes effect under tsc (npm run lint); this ensures that when compilation is bypassed
  // (e.g. running tests directly with tsx) the dictionaries still match key by key.
  assert.deepEqual(Object.keys(enUS).sort(), Object.keys(zhCN).sort());
});

test("Sample component UpdatePrompt uses the dictionary: no bare Chinese literals (comments excepted) and copy comes via useT", async () => {
  const source = await readFile(path.join(frontendRoot, "components", "task3", "UpdatePrompt.tsx"), "utf8");
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(withoutComments, /[\u4e00-\u9fff]/, "UpdatePrompt contains bare Chinese (should go into the lib/i18n/zh-CN.ts dictionary)");
  assert.match(source, /useT\(\)/);
});

test("Batch 3 (task4 + task5) uses the dictionary: no bare Chinese literals (comments excepted)", async () => {
  const stripComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const files = [
    "components/task4/HistoryClient.tsx",
    "components/task5/AnalysisWorkspace.tsx",
    "components/task5/DiagnosisView.tsx",
    "components/task5/DataView.tsx",
    "components/task5/VideoView.tsx",
  ];
  for (const file of files) {
    const source = await readFile(path.join(frontendRoot, file), "utf8");
    assert.doesNotMatch(stripComments(source), /[\u4e00-\u9fff]/, `${file} contains bare Chinese (should go into the lib/i18n/dict/task45.zh.ts shard)`);
  }
});

test("Batch 5 (task7 + app + ui) uses the dictionary: no bare Chinese literals (comments and sentinel constants excepted)", async () => {
  const stripComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const files = [
    "components/task7/CoachVideoPane.tsx",
    "app/error.tsx",
    "app/global-error.tsx",
    "app/layout.tsx",
    "ui/primitives.tsx",
  ];
  for (const file of files) {
    const source = await readFile(path.join(frontendRoot, file), "utf8");
    assert.doesNotMatch(stripComments(source), /[\u4e00-\u9fff]/, `${file} contains bare Chinese (should go into the lib/i18n/dict/task7.zh.ts shard)`);
  }
  // SessionRail special case: the NEW_SESSION_TITLE sentinel is a cross-layer identifier (batch 1 decided to keep the Chinese literal
  // itself, guarded by the sentinel lock in tests/task7-session-rail.test.tsx); strip that line before asserting.
  const rail = await readFile(path.join(frontendRoot, "components/task7/SessionRail.tsx"), "utf8");
  const railWithoutSentinel = stripComments(rail).replace(/export const NEW_SESSION_TITLE = "[^"]*";/, "");
  assert.doesNotMatch(railWithoutSentinel, /[\u4e00-\u9fff]/, "SessionRail contains bare Chinese (should go into the lib/i18n/dict/task7.zh.ts shard; sentinel constant excepted)");
  assert.match(rail, /useT\(\)/);
});

test("Batch 4 (CoachPanel + task6 settings surface) uses the dictionary: no bare Chinese literals (comments excepted)", async () => {
  const stripComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const files = [
    "components/task6/CoachPanel.tsx",
    "components/task6/CoachModelMenu.tsx",
    "components/task6/CoachRunActivity.tsx",
    "components/task6/KnowledgeSettingsSection.tsx",
    "components/task6/ProviderSettingsSection.tsx",
    "components/task6/SettingsWorkspace.tsx",
  ];
  for (const file of files) {
    const source = await readFile(path.join(frontendRoot, file), "utf8");
    assert.doesNotMatch(stripComments(source), /[\u4e00-\u9fff]/, `${file} contains bare Chinese (should go into the lib/i18n/dict/task6.zh.ts shard)`);
  }
  // Components really get copy via useT()/t() (re-render on subscription when the language switches / module-level event callbacks use t()).
  const panel = await readFile(path.join(frontendRoot, "components/task6/CoachPanel.tsx"), "utf8");
  assert.match(panel, /useT\(\)/);
});
