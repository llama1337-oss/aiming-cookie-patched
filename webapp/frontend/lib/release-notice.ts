// Turbopack does not resolve imports outside the frontend project root; the repo-level single source of truth
// design/opendesign-landing/changelog.json is synced by scripts/sync-changelog.mjs
// (predev / prebuild hooks, or `npm run sync-changelog`) into a locally generated artifact.
import changelogJson from "./changelog.generated.json";

// Single source of data and decision logic for the in-app update notice (bottom-right notification card, wireframe v2 approved 0924).
// Content contract: design/opendesign-landing/changelog.json (shared by the app and the landing page);
// the client UI only consumes the zh field; within zh, the subline is separated from the main line by “——” (the shared schema
// has only two string fields, zh/en; no extra column is added for the subline).

export const RELEASE_NOTICE_SEEN_KEY = "releaseNotice.lastSeenVersion";
export const RELEASE_NOTICE_MAX_ITEMS = 3;
export const CHANGELOG_URL = "https://aimingcookie.com/#changelog";

export type ReleaseNoticeItemType = "new" | "imp" | "fix";

export interface ReleaseNoticeItem {
  type: ReleaseNoticeItemType;
  zh: string;
  en: string;
}

export interface ReleaseNoticeEntry {
  version: string;
  date: string;
  items: ReleaseNoticeItem[];
}

export interface ChangelogData {
  versions: ReleaseNoticeEntry[];
}

/** Changelog content shared with the landing page (design/opendesign-landing/changelog.json). */
export const changelogData = changelogJson as ChangelogData;

/**
 * lastSeen differs from the current version (including never recorded) -> show; current version unavailable -> do not show
 * (fail-closed: stay silent in plain browser preview where there is no version number).
 */
export function shouldShowReleaseNotice(lastSeen: string | null, currentVersion: string): boolean {
  if (!currentVersion) return false;
  return lastSeen !== currentVersion;
}

/** Returns the block only if the current version has a matching block in the changelog; otherwise returns null (do not show). */
export function findReleaseEntryIn(data: ChangelogData, version: string): ReleaseNoticeEntry | null {
  if (!version) return null;
  return data.versions.find((entry) => entry.version === version) ?? null;
}

/** For direct use by components: reads the shared in-repo changelog to find the current version block. */
export function findReleaseEntry(version: string): ReleaseNoticeEntry | null {
  return findReleaseEntryIn(changelogData, version);
}

/** Entry truncation: the card shows at most the first 3 entries; the rest are in “View full changelog”. */
export function visibleReleaseItems(
  items: ReleaseNoticeItem[],
  max: number = RELEASE_NOTICE_MAX_ITEMS,
): ReleaseNoticeItem[] {
  return items.slice(0, max);
}

/** Splits the zh main line from the subline after “——”; sub is null when there is no subline. */
export function splitReleaseItemText(zh: string): { main: string; sub: string | null } {
  const index = zh.indexOf("——");
  if (index === -1) return { main: zh, sub: null };
  return { main: zh.slice(0, index), sub: zh.slice(index + "——".length) || null };
}

export function readReleaseNoticeSeen(storage: Pick<Storage, "getItem">): string | null {
  return storage.getItem(RELEASE_NOTICE_SEEN_KEY);
}

/** After the user clicks “Got it”, mark the current version as seen so it no longer shows on later launches. */
export function writeReleaseNoticeSeen(storage: Pick<Storage, "setItem">, version: string): void {
  storage.setItem(RELEASE_NOTICE_SEEN_KEY, version);
}
