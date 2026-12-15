import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHANGELOG_URL,
  RELEASE_NOTICE_MAX_ITEMS,
  RELEASE_NOTICE_SEEN_KEY,
  changelogData,
  findReleaseEntryIn,
  readReleaseNoticeSeen,
  shouldShowReleaseNotice,
  splitReleaseItemText,
  visibleReleaseItems,
  writeReleaseNoticeSeen,
  type ChangelogData,
  type ReleaseNoticeItem,
} from "./release-notice";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

const item = (type: ReleaseNoticeItem["type"], zh: string): ReleaseNoticeItem => ({
  type,
  zh,
  en: zh,
});

test("Version comparison: lastSeen missing or different from current version → show; same → don't show", () => {
  assert.equal(shouldShowReleaseNotice(null, "1.3.0"), true);
  assert.equal(shouldShowReleaseNotice("1.2.4", "1.3.0"), true);
  assert.equal(shouldShowReleaseNotice("1.3.0", "1.3.0"), false);
});

test("fail-closed: if current version is unavailable (empty string), never show, even when lastSeen is also empty", () => {
  assert.equal(shouldShowReleaseNotice(null, ""), false);
  assert.equal(shouldShowReleaseNotice("1.3.0", ""), false);
});

test("Clicking “Got it” writes the lastSeen key and reads back the same; reads null when not written", () => {
  const storage = fakeStorage();
  assert.equal(readReleaseNoticeSeen(storage), null);
  writeReleaseNoticeSeen(storage, "1.3.0");
  assert.equal(storage.getItem(RELEASE_NOTICE_SEEN_KEY), "1.3.0");
  assert.equal(readReleaseNoticeSeen(storage), "1.3.0");
  assert.equal(RELEASE_NOTICE_SEEN_KEY, "releaseNotice.lastSeenVersion");
});

test("Entry truncation: the card shows at most the first 3 entries", () => {
  assert.equal(RELEASE_NOTICE_MAX_ITEMS, 3);
  const items = [
    item("new", "One"),
    item("new", "Two"),
    item("imp", "Three"),
    item("fix", "Four"),
  ];
  const visible = visibleReleaseItems(items);
  assert.equal(visible.length, 3);
  assert.deepEqual(visible.map((entry) => entry.zh), ["One", "Two", "Three"]);
});

test("changelog has no block for the current version → don't show (returns null, fail-closed)", () => {
  const data: ChangelogData = {
    versions: [{ version: "1.2.2", date: "2026-09-18", items: [item("fix", "x")] }],
  };
  assert.equal(findReleaseEntryIn(data, "1.3.0"), null);
  assert.equal(findReleaseEntryIn(data, ""), null);
  assert.equal(findReleaseEntryIn(data, "1.2.2")?.version, "1.2.2");
});

test("Split zh main line and “——” sub line; sub line is null when there is no separator", () => {
  assert.deepEqual(splitReleaseItemText("Custom knowledge base——import third-party knowledge packs, training explanations update with the pack"), {
    main: "Custom knowledge base",
    sub: "import third-party knowledge packs, training explanations update with the pack",
  });
  assert.deepEqual(splitReleaseItemText("Several stability issues"), { main: "Several stability issues", sub: null });
});

test("Shared changelog content: the block for the current packaged version (package.json version) exists and can be consumed by the app card (otherwise it never shows after upgrading)", async () => {
  const pkg = (await import("../package.json", { with: { type: "json" } })).default;
  const entry = findReleaseEntryIn(changelogData, pkg.version);
  assert.ok(entry, `changelog.json is missing the v${pkg.version} block`);
  assert.ok(entry.date, "Version block is missing date");
  // No minimum entry count (decided 1003 by Diandian: fixing one big bug is worth a release; a single hotfix entry is a valid shape);
  // Only lock the entry type enum to valid values, so a wrong type in changelog does not break the card badge rendering.
  assert.ok(entry.items.length >= 1);
  for (const releaseItem of entry.items) {
    assert.ok(
      releaseItem.type === "new" || releaseItem.type === "imp" || releaseItem.type === "fix",
      `Unknown entry type: ${String(releaseItem.type)}`,
    );
  }
});

test("Full changelog external link points to the landing page changelog anchor", () => {
  assert.equal(CHANGELOG_URL, "https://aimingcookie.com/#changelog");
});
