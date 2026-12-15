/**
 * Membership heartbeat remaining-quota push (usage-reporter): the sidecar echoes back accounts' own snapshot truth value,
 * keeping usage_snapshots.updated_at fresh (the refund gate usage_stale depends on it; refund.ts 5-minute window).
 *
 * History (decided 2026-09-27): the remaining quota for /api/me is now pushed directly by the client; the poller (/internal/usage)
 * is kept as the refund reconciliation fallback. Two push triggers: a) after a Coach turn finishes successfully (real consumption),
 * b) a 60s timer loop (same cadence as the frontend /api/me polling).
 *
 * 2026-10-04 fix (R3): the original implementation called the relay's `GET /v1/dashboard/billing/subscription`
 * to compute remaining itself. That endpoint always returns hard_limit_usd=1e8 for unlimited tokens, and its semantics are
 * "total=remain+used" rather than remaining; the pushed 5e13 was swallowed by clamp+MIN, so the direct push only refreshed
 * the timestamp. Now it is a **truth echo**: GET /api/me fetches pools.sub.remaining as shown by the server
 * (the authoritative value the ECS pusher writes to usage_snapshots; when the snapshot is missing it is the server's own full-quota
 * fallback), and POSTs it back unchanged to /api/me/usage-report. The client no longer fabricates any value;
 * under the MIN/clamp fallback the echo is a no-op on data; net effect = heartbeat.
 *
 * - Push target: `POST /api/me/usage-report` (JWT auth, INTERFACE.md §7.1-17).
 *   grant is not decided by the client: the server treats quota_grants as authoritative and clamps over-issued remaining back.
 * - best-effort: any failure is silent (only one redacted log line, never the JWT), never affecting
 *   the chat path; 30s minimum interval + in-flight dedup, so overlapping turn-end and timer loop push only once.
 * - Membership tier only: with no relay JWT (BYOK/not logged in/fixture walkthrough) skip directly, zero network.
 */

import { ACCOUNTS_BASE_URL, memberFixtureActive, storedMemberJwt } from "./member-auth.ts";

/** Minimum interval between two push chains: below the 60s loop cadence, so overlapping turn-end and loop push only once. */
export const MIN_PUSH_INTERVAL_MS = 30_000;
/** Timer loop cadence (matches the /api/me polling in frontend member-state). */
export const USAGE_REPORT_INTERVAL_MS = 60_000;
const HTTP_TIMEOUT_MS = 10_000;

export type UsagePushResult =
  | { ok: true; remaining: number }
  | {
      ok: false;
      skipped: true;
      reason: "no_member_profile" | "throttled" | "snapshot_unavailable" | "push_failed";
    };

/**
 * Parse the GET /api/me response -> sub pool remaining echo value. Missing sub pool (trial/no snapshot, no grant) or
 * a value that is not a non-negative finite number returns null, and the caller silently skips this round. The client never rewrites values: what is pushed
 * is the truth value shown by the server (or its full-quota fallback); the remaining-quota convention is always defined by server-side clamping.
 */
export function parseMeSubRemaining(body: unknown): number | null {
  if (typeof body !== "object" || body === null) return null;
  const pools = (body as { pools?: unknown }).pools;
  if (typeof pools !== "object" || pools === null) return null;
  const sub = (pools as { sub?: unknown }).sub;
  if (typeof sub !== "object" || sub === null) return null;
  const remaining = (sub as { remaining?: unknown }).remaining;
  if (typeof remaining !== "number" || !Number.isFinite(remaining) || remaining < 0) return null;
  return remaining;
}

/** Throttle check: skip if less than minIntervalMs since the last dispatch (the first call always passes). */
export function throttled(lastPushAt: number, now: number, minIntervalMs: number): boolean {
  return lastPushAt > 0 && now - lastPushAt < minIntervalMs;
}

function log(message: string): void {
  // Single line, redacted: only counts and HTTP status, never the JWT / sk-.
  console.log(`[usage-report] ${message}`);
}

async function fetchSubRemainingEcho(jwt: string): Promise<number | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  timeout.unref?.();
  try {
    const response = await fetch(`${ACCOUNTS_BASE_URL}/api/me`, {
      headers: { Authorization: `Bearer ${jwt}` },
      signal: controller.signal,
    });
    if (response.status !== 200) return null;
    const body: unknown = await response.json().catch(() => null);
    return parseMeSubRemaining(body);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

let lastDispatchAt = 0;
let inFlight: Promise<UsagePushResult> | null = null;

/**
 * Push once (query relay remaining -> push to accounts). Concurrent calls on the same chain are merged into one;
 * skipped if less than 30s since the last dispatch. Failures always return a structured result, never throw.
 */
export function pushMemberUsageOnce(): Promise<UsagePushResult> {
  if (inFlight) return inFlight;
  const now = Date.now();
  if (throttled(lastDispatchAt, now, MIN_PUSH_INTERVAL_MS)) {
    return Promise.resolve({ ok: false, skipped: true, reason: "throttled" });
  }
  const run = dispatch();
  inFlight = run;
  void run.finally(() => {
    if (inFlight === run) inFlight = null;
  });
  return run;
}

async function dispatch(): Promise<UsagePushResult> {
  lastDispatchAt = Date.now();
  if (memberFixtureActive()) return { ok: false, skipped: true, reason: "no_member_profile" };
  const jwt = storedMemberJwt();
  if (!jwt) return { ok: false, skipped: true, reason: "no_member_profile" };

  const remaining = await fetchSubRemainingEcho(jwt);
  if (remaining === null) {
    log("sub snapshot unavailable, skipped");
    return { ok: false, skipped: true, reason: "snapshot_unavailable" };
  }
  try {
    const response = await fetch(`${ACCOUNTS_BASE_URL}/api/me/usage-report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ remaining }),
    });
    if (response.status !== 200) {
      log(`push rejected (HTTP ${response.status})`);
      return { ok: false, skipped: true, reason: "push_failed" };
    }
    log(`echoed remaining=${remaining}`);
    return { ok: true, remaining };
  } catch {
    log("push failed (network)");
    return { ok: false, skipped: true, reason: "push_failed" };
  }
}

/** Turn-end hook (called by sidecar-server after a successful turn): fire-and-forget, never blocks the reply. */
export function notifyTurnConsumed(): void {
  void pushMemberUsageOnce().catch(() => {});
}

/** 60s timer loop; returns a stop function (cleaned up on server close, used for tests/shutdown). */
export function startUsageReportLoop(intervalMs: number = USAGE_REPORT_INTERVAL_MS): () => void {
  const timer = setInterval(() => {
    void pushMemberUsageOnce().catch(() => {});
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** For tests: clear module-level throttle and in-flight state. */
export function resetUsageReporterForTest(): void {
  lastDispatchAt = 0;
  inFlight = null;
}
