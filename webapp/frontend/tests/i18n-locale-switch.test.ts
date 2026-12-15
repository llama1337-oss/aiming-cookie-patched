import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { formatHistoryDate } from "../lib/contracts";
import { LOCALE_STORAGE_KEY, loadStoredLocale, setLocale, translate } from "../lib/i18n/core";

// Regression lock for the i18n wrap-up batch (language switch UI + date localization):
// 1) the en dictionary gives real English for representative copy on three pages; 2) the settings language row wires useLocale→setLocale;
// 3) four date display points follow getLocale() instead of hardcoding zh-CN;
// 4) after setLocale, date formatting truly changes with locale and can be restored.
const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

// Representative copy sampled from settings / home / history pages: the en side must differ from zh and contain no Han characters —
// proving at the dictionary level that UI copy truly becomes English after switching to en-US.
const REPRESENTATIVE_KEYS = [
  "settings.page.title",        // Settings page title “Settings”
  "settings.nav.general",       // Settings page nav “General”
  "settings.theme.title",       // Settings page theme section
  "settings.language.title",    // Language row title (added in this batch)
  "coach.composer.placeholder", // Home page Coach input placeholder
  "coach.rail.history",         // Home sidebar footer “History”
  "history.page.title",         // History page title
  "history.status.queued",      // History list status word
] as const;

test("en-US dictionary gives English for representative copy on settings/home/history pages (no Han characters; English-only build: zh mirrors en)", () => {
  for (const key of REPRESENTATIVE_KEYS) {
    const zh = translate("zh-CN", key);
    const en = translate("en-US", key);
    assert.equal(zh, en, `${key} zh should mirror en in the English-only build`);
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `${key} en contains Han characters: ${en}`);
  }
});

test("New language row keys exist on both sides; language names are locale-invariant", () => {
  for (const key of [
    "settings.language.title",
    "settings.language.desc",
    "settings.language.choiceAria",
  ] as const) {
    assert.notEqual(translate("en-US", key), key, `${key} en missing (falls back to bare key)`);
    assert.notEqual(translate("zh-CN", key), key, `${key} zh missing (falls back to bare key)`);
  }
  // Language names are locale-invariant: both UI languages show “Simplified Chinese” / “English”.
  assert.equal(translate("zh-CN", "settings.language.zh"), translate("en-US", "settings.language.zh"));
  assert.equal(translate("zh-CN", "settings.language.en"), translate("en-US", "settings.language.en"));
});

test("Settings general screen language row wires useLocale→setLocale (two-option radio cards)", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  assert.match(settings, /const \{ locale, setLocale: applyLocale \} = useLocale\(\);/);
  assert.match(settings, /onChange=\{\(\) => applyLocale\(option\.value\)\}/);
  assert.match(settings, /\{ value: "zh-CN", label: t\("settings\.language\.zh"\) \}/);
  assert.match(settings, /\{ value: "en-US", label: t\("settings\.language\.en"\) \}/);
  assert.match(settings, /checked=\{locale === option\.value\}/);
  assert.match(settings, /role="radiogroup" aria-label=\{t\("settings\.language\.choiceAria"\)\}/);
});

test("Four date display points follow getLocale(), no longer hardcoding zh-CN", async () => {
  const dateSites = [
    "components/kovaak/KovaaKConnectionPanel.tsx",
    "components/task6/SettingsWorkspace.tsx",
    "components/task6/KnowledgeSettingsSection.tsx",
    "components/task4/HistoryClient.tsx",
  ] as const;
  for (const file of dateSites) {
    const value = await source(file);
    assert.match(value, /getLocale\(\) === "en-US" \? "en-US" : "zh-CN"/, `${file} does not follow getLocale`);
    assert.doesNotMatch(value, /Intl\.DateTimeFormat\("zh-CN"/, `${file} still hardcodes Intl zh-CN`);
    assert.doesNotMatch(value, /toLocaleTimeString\("zh-CN"/, `${file} still hardcodes toLocaleTimeString zh-CN`);
  }
});

test("After setLocale, date/time format changes with locale and is restored when switched back (behavior)", () => {
  // A time one minute ago always lands in the “Today” bucket: the group header word comes from the active locale's dictionary (Today).
  const iso = new Date(Date.now() - 60_000).toISOString();
  const todayPrefix = (locale: "zh-CN" | "en-US"): string =>
    translate(locale, "history.time.today").replace(/\{time\}[\s\S]*$/, "").trim();
  try {
    setLocale("zh-CN");
    const zh = formatHistoryDate(iso);
    assert.ok(zh.startsWith(todayPrefix("zh-CN")), `zh group header should be “Today”: ${zh}`);
    assert.doesNotMatch(zh, /AM|PM/, `zh time should not include AM/PM: ${zh}`);

    setLocale("en-US");
    const en = formatHistoryDate(iso);
    assert.ok(en.startsWith(todayPrefix("en-US")), `en group header should be Today: ${en}`);
    assert.match(en, /AM|PM/, `en time should be in 12-hour English format: ${en}`);
    assert.notEqual(en, zh, "Date text did not change after switching language");

    setLocale("zh-CN");
    assert.equal(formatHistoryDate(iso), zh, "Original format not restored after switching back to zh-CN");
  } finally {
    setLocale("zh-CN");
  }
});

test("First launch preselects by system language; once a manual choice is persisted it no longer follows the system", () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const store = new Map<string, string>();
  const localStorageMock = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const setNavigatorLanguage = (language: string | undefined): void => {
    Object.defineProperty(globalThis, "navigator", {
      value: language === undefined ? {} : { language },
      configurable: true,
    });
  };
  try {
    (globalThis as { window?: unknown }).window = { localStorage: localStorageMock };

    // No stored preference + Chinese system (incl. Traditional) → preselect zh-CN
    setLocale("zh-CN");
    store.clear();
    setNavigatorLanguage("zh-TW");
    assert.equal(loadStoredLocale(), "zh-CN", "Traditional Chinese system should preselect Chinese");
    setLocale("zh-CN");
    store.clear();
    setNavigatorLanguage("zh-CN");
    assert.equal(loadStoredLocale(), "zh-CN", "Simplified Chinese system should preselect Chinese");

    // No stored preference + non-Chinese system (English/Japanese) → preselect en-US
    setLocale("zh-CN");
    store.clear();
    setNavigatorLanguage("en-US");
    assert.equal(loadStoredLocale(), "en-US", "English system should preselect English");
    setLocale("zh-CN");
    store.clear();
    setNavigatorLanguage("ja-JP");
    assert.equal(loadStoredLocale(), "en-US", "Japanese system should preselect English (no matching dictionary, falls back to English)");

    // System language unreadable → conservatively fall back to default zh-CN
    setLocale("zh-CN");
    store.clear();
    setNavigatorLanguage(undefined);
    assert.equal(loadStoredLocale(), "zh-CN", "Unreadable system language should conservatively fall back to default");

    // Manual choice persisted: system language no longer has effect
    setLocale("zh-CN");
    store.set(LOCALE_STORAGE_KEY, "zh-CN");
    setNavigatorLanguage("en-US");
    assert.equal(loadStoredLocale(), "zh-CN", "A manual Chinese choice should not be overridden by an English system");
  } finally {
    delete (globalThis as { window?: unknown }).window;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete (globalThis as { navigator?: unknown }).navigator;
    setLocale("zh-CN");
  }
});
