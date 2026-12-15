import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { DICTIONARIES, type Locale } from "../lib/i18n/core";

// Source assertions for usage records (new user-center card + new sidecar endpoint), in the same style as
// tests/coach-send-poll-resilience.test.ts: lock wiring and ordering;
// behavior assertions live in lib/member-usage.test.ts and on the coach-runtime side.
const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

const USAGE_KEYS = [
  "member.center.usage.title",
  "member.center.usage.monthCount",
  "member.center.usage.statInput",
  "member.center.usage.statOutput",
  "member.center.usage.statCacheHit",
  "member.center.usage.empty",
  "member.center.usage.more",
  "member.center.usage.less",
  "member.center.usage.untitled",
  "member.center.usage.rowTokens",
];

test("api client exposes getCoachUsageRecords hitting /v1/usage/records", async () => {
  const api = await source("lib/api.ts");
  assert.match(api, /export async function getCoachUsageRecords\(/);
  assert.match(api, /`\/v1\/usage\/records\$\{query \? `\?\$\{query\}` : ""\}`/);
  // limit goes via a query param (server clamps to [1,200]).
  assert.match(api, /params\.set\("limit"/);
  // Non-ok throws apiError (same error convention as other sidecar endpoints).
  const fnChunk = api.slice(
    api.indexOf("export async function getCoachUsageRecords("),
    api.indexOf("export async function getCoachSession("),
  );
  assert.match(fnChunk, /if \(!res\.ok\) throw await apiError\(res\);/);
  // Contract types are file-local (precedent convention before entering the backend OpenAPI).
  assert.match(api, /export interface CoachUsageRecordsResponse/);
  assert.match(api, /export interface CoachUsageRecord /);
});

test("MemberCenter renders the usage card between the booster card and the account card", async () => {
  const center = await source("components/task3/MemberCenter.tsx");
  const boosterAt = center.indexOf("MEMBER_COPY.boosterBuyBody");
  const accountAt = center.indexOf('className="task3-member-account-card"');
  assert.ok(boosterAt !== -1, "booster card must exist");
  assert.ok(accountAt !== -1, "account card must exist");
  // Rendered in two places: the unsubscribed branch (after the unsubscribed card) and the member branch (after the top-up pack card, before the account card) —
  // 0928 real-device test: the current account is in the unsubscribed state, so rendering only in the member branch would hide the whole card.
  const occurrences = center.split("<MemberUsageCard />").length - 1;
  assert.equal(occurrences, 2, "usage card must render in both logged-in branches");
  const unsubscribedAt = center.indexOf("MEMBER_COPY.notSubscribedCenterBody");
  const firstUsageAt = center.indexOf("<MemberUsageCard />");
  const memberBranchAt = center.indexOf(") : me ? (");
  const secondUsageAt = center.indexOf("<MemberUsageCard />", memberBranchAt);
  assert.ok(unsubscribedAt !== -1 && firstUsageAt > unsubscribedAt, "unsubscribed branch must render the usage card after the upsell card");
  // Wireframe order (member branch): top-up pack card → usage records card → account card.
  assert.ok(secondUsageAt !== -1, "member branch must render the usage card");
  assert.ok(boosterAt < secondUsageAt, "member branch: usage card must come after the booster card");
  assert.ok(secondUsageAt < accountAt, "member branch: usage card must come before the account card");
});

test("usage card fetches on mount with an AbortController and fails soft", async () => {
  const center = await source("components/task3/MemberCenter.tsx");
  assert.match(center, /getCoachUsageRecords\(\{ limit: 50, signal: controller\.signal \}\)/);
  assert.match(center, /return \(\) => controller\.abort\(\);/);
  // If fetching fails the whole card is not rendered (browser mock env has no sidecar; no error shown).
  assert.match(center, /if \(!data\) return null;/);
  // Show first 5 entries by default + “Show more” to expand.
  assert.match(center, /const USAGE_VISIBLE_ROWS = 5;/);
  assert.match(center, /data\.records\.slice\(0, USAGE_VISIBLE_ROWS\)/);
  assert.match(center, /member\.center\.usage\.more/);
  assert.match(center, /member\.center\.usage\.less/);
  // Empty-state copy (card still renders when records is empty).
  assert.match(center, /member\.center\.usage\.empty/);
});

test("usage card styles live in task3.css and use CSS variables only (no hard-coded colors)", async () => {
  const css = await source("components/task3/task3.css");
  assert.match(css, /\.task3-member-usage-card \{/);
  assert.match(css, /\.task3-member-usage-chip \{/);
  assert.match(css, /\.task3-member-usage-row \{/);
  // This block must not hard-code color values (dark/light themes rely only on variables).
  const blockStart = css.indexOf(".task3-member-usage-card {");
  const block = css.slice(blockStart, css.length);
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,6}\b/, "Usage records style block must not hard-code hex colors");
  assert.doesNotMatch(block, /rgb\(|hsl\(/, "Usage records style block must not hard-code rgb/hsl colors");
  // Time column has fixed width + tabular-nums (wireframe: numbers align across rows).
  assert.match(block, /\.task3-member-usage-time \{[\s\S]*?font-variant-numeric: tabular-nums;/);
});

test("usage keys exist in both dictionaries (zh-CN source and en-US)", () => {
  for (const locale of Object.keys(DICTIONARIES) as Locale[]) {
    for (const key of USAGE_KEYS) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(DICTIONARIES[locale], key),
        `${locale} is missing ${key}`,
      );
    }
  }
});

test("usage keys interpolate their placeholders in both locales", async () => {
  const { translate } = await import("../lib/i18n/core");
  for (const locale of Object.keys(DICTIONARIES) as Locale[]) {
    assert.doesNotMatch(
      translate(locale, "member.center.usage.monthCount", { count: 12, month: 9 }),
      /\{(?:count|month)\}/,
      `${locale} monthCount has unreplaced placeholders`,
    );
    assert.doesNotMatch(
      translate(locale, "member.center.usage.rowTokens", { input: "1,683", output: 2, cache: "8,192" }),
      /\{(?:input|output|cache)\}/,
      `${locale} rowTokens has unreplaced placeholders`,
    );
  }
});
