/**
 * Pure display logic for the “Call history” card (no React, no requests).
 *
 * Data source is the local sidecar's GET /v1/usage/records (listCoachUsageRecords in
 * sidecar-coach-data.ts): reads the usage carried by assistant messages in Pi session JSONL directly,
 * purely local, works offline. Functions here only format numbers/times; no requests, no credentials.
 *
 * Display conventions:
 * - a null usage value means the provider did not report it (0 is a real measurement); display falls back to 0;
 * - timestamps are ISO strings, rendered in the **local time zone** (users see their own machine's calendar).
 */

import type { CoachUsageRecord } from "./api";

/** Token count with thousands separators (1,683). Both languages use comma grouping (en-US grouping). */
export function formatTokenCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return new Intl.NumberFormat("en-US").format(Math.trunc(n));
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Same-year check (local time zone). */
function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Record timestamp -> list display time (local time zone):
 * today -> “Today HH:mm”; yesterday -> “Yesterday HH:mm”;
 * within this year -> “MM-DD HH:mm”; earlier -> “YYYY-MM-DD HH:mm”.
 * Invalid timestamps fall back to an empty string (the caller's row shows one less cell; no fabricated time).
 */
export function formatUsageTime(iso: string, now: Date, locale: "zh-CN" | "en-US"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (isSameDay(date, now)) return `${locale === "en-US" ? "Today" : "Today"} ${time}`;
  if (isSameDay(date, yesterday)) return `${locale === "en-US" ? "Yesterday" : "Yesterday"} ${time}`;
  const day = `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  if (date.getFullYear() === now.getFullYear()) return `${day} ${time}`;
  return `${date.getFullYear()}-${day} ${time}`;
}

/**
 * Cache hit rate (percentage, rounded to integer): cache_read/(input+cache_read).
 * Returns null when the denominator is 0 (nothing measured), not 0%; the frontend shows a placeholder for the whole cell.
 */
export function cacheHitRate(input: number, cacheRead: number): number | null {
  const denominator = input + cacheRead;
  if (!Number.isFinite(denominator) || denominator <= 0) return null;
  return Math.round((cacheRead / denominator) * 100);
}

/** Usage values for a single record (null falls back to 0; missing fields also 0). */
export function usageNumbers(record: CoachUsageRecord): {
  input: number;
  output: number;
  cacheRead: number;
} {
  return {
    input: record.usage.input ?? 0,
    output: record.usage.output ?? 0,
    cacheRead: record.usage.cache_read ?? 0,
  };
}
