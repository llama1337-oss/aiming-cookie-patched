import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

const frontendRoot = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(frontendRoot, relativePath), "utf8");
}

test("AppShell mounts the release notice card: version comes from the desktop shell getVersion; no popup if changelog has no block or it was already seen", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  // Version source is the same channel as the Settings "App updates" section (@tauri-apps/api/app getVersion),
  // and is only queried in the desktop runtime — a plain browser preview cannot get the version, so it silently skips the popup.
  assert.match(shell, /import \{ getVersion \} from "@tauri-apps\/api\/app"/);
  assert.match(shell, /shellHidden \|\| !isDesktopRuntime\(\)\) return undefined/);
  assert.match(shell, /void getVersion\(\)/);
  // fail-closed: no popup if the changelog has no block for the current version.
  assert.match(shell, /const entry = findReleaseEntry\(version\);/);
  assert.match(shell, /if \(!entry\) return;/);
  // Popup decision and lastSeen persistence go through the same set of pure functions in lib/release-notice.
  assert.match(shell, /shouldShowReleaseNotice\(readReleaseNoticeSeen\(window\.localStorage\), version\)/);
  assert.match(shell, /writeReleaseNoticeSeen\(window\.localStorage, releaseNotice\.version\)/);
  assert.match(shell, /<ReleaseNoticeCard entry=\{releaseNotice\.entry\} onDismiss=\{dismissReleaseNotice\} \/>/);
});

test("Release notice card copy goes through dict keys (no bare Chinese literals) and external links use the controlled openExternalUrl", async () => {
  const component = await source("components/task3/ReleaseNoticeCard.tsx");
  const withoutComments = component
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(withoutComments, /[\u4e00-\u9fff]/, "ReleaseNoticeCard contains bare Chinese (should go into the lib/i18n/dict/task3.zh.ts shard)");
  assert.match(component, /useT\(\)/);
  // "View full changelog" must go through the controlled external-link exit (tauri-plugin-opener); <a target=_blank> is not allowed.
  assert.match(component, /openExternalUrl\(CHANGELOG_URL\)/);
  assert.doesNotMatch(component, /target="_blank"/);
});

test("Release notice card styles: only semantic tokens (no raw color values), entrance animation disabled under reduced-motion", async () => {
  const styles = await source("components/task3/task3.css");
  const notice = styles.slice(styles.indexOf(".task3-release-notice"));
  assert.match(notice, /\.task3-release-notice \{[\s\S]*?position:\s*fixed/);
  assert.match(notice, /box-shadow:\s*var\(--shadow-lifted\)/);
  assert.doesNotMatch(notice.slice(0, 400), /--shadow-overlay/);
  assert.match(notice, /animation: task3-release-notice-in var\(--duration-surface\) var\(--ease-out\)/);
  assert.match(styles, /@keyframes task3-release-notice-in[\s\S]*?opacity:\s*0;[\s\S]*?translateY\(12px\)/);
  const reduced = styles.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/);
  assert.ok(reduced);
  assert.match(reduced[0], /\.task3-release-notice \{\s*animation: none;/);
});
