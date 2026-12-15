import assert from "node:assert/strict";
import { test } from "node:test";

import { cacheHitRate, formatTokenCount, formatUsageTime, usageNumbers } from "./member-usage";
import type { CoachUsageRecord } from "./api";

// Pure logic for the “Call history” card (user center wireframe): token thousands separators, local-timezone time labels,
// cache hit rate (denominator 0 → null), null usage values fall back to 0.

test("formatTokenCount adds thousands separators and truncates fractions", () => {
  assert.equal(formatTokenCount(0), "0");
  assert.equal(formatTokenCount(999), "999");
  assert.equal(formatTokenCount(1683), "1,683");
  assert.equal(formatTokenCount(9877), "9,877");
  assert.equal(formatTokenCount(1_234_567), "1,234,567");
  // Theoretical fractional values (provider accounting) are displayed as integers.
  assert.equal(formatTokenCount(12.7), "12");
  // Non-finite numbers never produce the text NaN.
  assert.equal(formatTokenCount(Number.NaN), "0");
  assert.equal(formatTokenCount(Number.POSITIVE_INFINITY), "0");
});

test("formatUsageTime: today / yesterday / this year / earlier, local time", () => {
  const now = new Date(2026, 8, 28, 15, 30, 0); // 2026-09-28 15:30 local
  const at = (y: number, m: number, d: number, h: number, min: number) =>
    new Date(y, m, d, h, min, 0).toISOString();

  // Today (including the midnight boundary: different times on the same local day all count as today).
  assert.equal(formatUsageTime(at(2026, 8, 28, 2, 14), now, "zh-CN"), "Today 02:14");
  assert.equal(formatUsageTime(at(2026, 8, 28, 15, 30), now, "en-US"), "Today 15:30");
  // Yesterday (the day before now; crosses a month boundary).
  assert.equal(formatUsageTime(at(2026, 8, 27, 23, 59), now, "zh-CN"), "Yesterday 23:59");
  assert.equal(formatUsageTime(at(2026, 7, 31, 8, 0), new Date(2026, 8, 1, 12, 0), "en-US"), "Yesterday 08:00");
  // Earlier this year (including the year boundary: a January now viewing last December = last year → includes the year).
  assert.equal(formatUsageTime(at(2026, 0, 5, 9, 5), now, "zh-CN"), "01-05 09:05");
  assert.equal(formatUsageTime(at(2026, 8, 1, 9, 5), now, "en-US"), "09-01 09:05");
  // Earlier: includes the year (crosses years).
  assert.equal(formatUsageTime(at(2025, 11, 31, 23, 0), now, "zh-CN"), "2025-12-31 23:00");
  assert.equal(formatUsageTime(at(2025, 0, 1, 0, 0), now, "en-US"), "2025-01-01 00:00");
  // Invalid timestamp: empty string (nothing is made up).
  assert.equal(formatUsageTime("not-a-date", now, "zh-CN"), "");
});

test("formatUsageTime zero-pads single digits: hour/minute/month/day are all two digits", () => {
  const now = new Date(2026, 0, 1, 0, 5, 0);
  assert.equal(formatUsageTime(new Date(2026, 0, 1, 0, 5, 0).toISOString(), now, "zh-CN"), "Today 00:05");
  // The same date last year does not count as this year (after a year boundary the same MM-DD still includes the year).
  assert.equal(formatUsageTime(new Date(2025, 0, 1, 7, 0, 0).toISOString(), now, "zh-CN"), "2025-01-01 07:00");
});

test("cacheHitRate: rounded percentage, null on a zero denominator", () => {
  assert.equal(cacheHitRate(1000, 3000), 75);
  assert.equal(cacheHitRate(1683, 8192), 83); // 8192/9875 = 82.96…
  assert.equal(cacheHitRate(0, 100), 100); // Fully cache hit
  assert.equal(cacheHitRate(100, 0), 0); // No hits at all (0 is a real measurement)
  // Denominator 0 → null: there is no measurement to compute, so it is not 0%.
  assert.equal(cacheHitRate(0, 0), null);
  assert.equal(cacheHitRate(Number.NaN, 10), null);
});

test("usageNumbers falls back to 0 for unreported (null) fields", () => {
  const record: CoachUsageRecord = {
    session_id: 1,
    session_title: null,
    model: "deepseek-v4-flash",
    provider: "relay-station",
    timestamp: "2026-09-28T02:14:06.913Z",
    usage: { input: 1683, output: null, cache_read: 8192, cache_write: null, reasoning: null, total_tokens: null },
  };
  assert.deepEqual(usageNumbers(record), { input: 1683, output: 0, cacheRead: 8192 });
});
