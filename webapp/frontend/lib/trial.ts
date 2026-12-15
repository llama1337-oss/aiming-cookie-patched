/**
 * AC client trial state (verification gate): a free “one run analysis + two questions” lets users first prove AC
 * works on their machine before subscribing — avoiding “pay, find it doesn't work, refund, lose the fee”.
 *
 * Data source: the `trial` field of `/api/me` (issued by accounts, tracked server-side). The cross-end contract is explicit:
 * the frontend parses these fields **leniently** — a missing or malformed `trial` is treated as no trial state (null),
 * failing open to the existing path; never crash the client because the /me shape changed.
 *
 * Reporting: `POST /api/trial-events` (body `{ type }`, JWT attached by the proxy, server records idempotently;
 * the contract carries no client key). Locally we only dedupe (reported flag) and retry failures (pending queue, retried on next
 * launch); after a successful report we broadcast a membership refresh so remaining counts catch up with the server ledger.
 *
 * Pure logic (parsing / gating / dedupe planning / storage I/O) is separated from effects (network); the former is unit-testable.
 */

import { postTrialEvent } from "./api";
import { notifyMemberStateChanged } from "./member-state";

/** Reported event types (cross-end contract; do not extend unilaterally). */
export type TrialEventType = "analysis_done" | "question_answered";

/** Leniently parsed trial state (non-null only when /me explicitly provides a usable trial state). */
export interface TrialState {
  active: true;
  analysesRemaining: number;
  questionsRemaining: number;
  verified: boolean;
}

function readTrialRemaining(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/**
 * Lenient parsing of `/api/me` -> trial state. Any shape doubt collapses to null (no trial state):
 * not an object, missing `trial`, `active !== true`, either remaining missing or not a non-negative number —
 * all fail open to the existing path (no trial mode, no reporting, no paywall).
 * When `verified` is missing, derive it as “analysis quota used up” (the gate means “finished one run”).
 */
export function parseTrialState(me: unknown): TrialState | null {
  if (typeof me !== "object" || me === null) return null;
  const trial = (me as { trial?: unknown }).trial;
  if (typeof trial !== "object" || trial === null) return null;
  const raw = trial as Record<string, unknown>;
  if (raw.active !== true) return null;
  const analysesRemaining = readTrialRemaining(raw.analyses_remaining);
  const questionsRemaining = readTrialRemaining(raw.questions_remaining);
  if (analysesRemaining === null || questionsRemaining === null) return null;
  return {
    active: true,
    analysesRemaining,
    questionsRemaining,
    verified: typeof raw.verified === "boolean" ? raw.verified : analysesRemaining <= 0,
  };
}

/** Remaining count for the given event type (no trial state = 0, so the gate naturally fails). */
export function trialRemainingFor(type: TrialEventType, trial: TrialState | null): number {
  if (!trial || !trial.active) return 0;
  return type === "analysis_done" ? trial.analysesRemaining : trial.questionsRemaining;
}

/** Report gate (pure logic): send only in trial state with the corresponding remaining > 0. */
export function shouldReportTrialEvent(type: TrialEventType, trial: TrialState | null): boolean {
  return trialRemainingFor(type, trial) > 0;
}

// ── Local dedupe + failure retry (localStorage; corruption/unavailability silently degrades) ───────────────

export const TRIAL_REPORTED_KEY = "aiming-cookie.trial.reported";
export const TRIAL_PENDING_KEY = "aiming-cookie.trial.pending";

export interface PendingTrialEvent {
  type: TrialEventType;
  /** Dedupe key: `analysis:<id>` for analysis_done, run_ref for question_answered. */
  key: string;
}

export function readReportedTrialKeys(storage: Storage | null | undefined): Set<string> {
  if (!storage) return new Set();
  try {
    const raw = JSON.parse(storage.getItem(TRIAL_REPORTED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

export function markTrialReported(storage: Storage | null | undefined, key: string): void {
  if (!storage) return;
  const done = readReportedTrialKeys(storage);
  done.add(key);
  try {
    storage.setItem(TRIAL_REPORTED_KEY, JSON.stringify([...done]));
  } catch {
    // Failing to write the local dedupe mark does not affect reporting itself (server idempotency is the fallback).
  }
}

export function readPendingTrialEvents(storage: Storage | null | undefined): PendingTrialEvent[] {
  if (!storage) return [];
  try {
    const raw = JSON.parse(storage.getItem(TRIAL_PENDING_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is PendingTrialEvent =>
        typeof item === "object" && item !== null
        && ((item as PendingTrialEvent).type === "analysis_done" || (item as PendingTrialEvent).type === "question_answered")
        && typeof (item as PendingTrialEvent).key === "string",
    );
  } catch {
    return [];
  }
}

export function enqueuePendingTrialEvent(storage: Storage | null | undefined, event: PendingTrialEvent): void {
  if (!storage) return;
  const queue = readPendingTrialEvents(storage);
  if (queue.some((item) => item.type === event.type && item.key === event.key)) return;
  queue.push(event);
  try {
    storage.setItem(TRIAL_PENDING_KEY, JSON.stringify(queue));
  } catch {
    // Queue write failure = give up retrying (best effort); the current report is unaffected.
  }
}

export function removePendingTrialEvent(storage: Storage | null | undefined, event: PendingTrialEvent): void {
  if (!storage) return;
  const queue = readPendingTrialEvents(storage).filter(
    (item) => !(item.type === event.type && item.key === event.key),
  );
  try {
    storage.setItem(TRIAL_PENDING_KEY, JSON.stringify(queue));
  } catch {
    // A write failure leaves an already-reported item behind: when flush hits it again the server is idempotent, harmless.
  }
}

// ── Effects: reporting and launch retry (browser-side; trial snapshot pushed by AppShell with /me) ────

/** Current trial state snapshot; undefined = /me not yet fetched (no reporting; gate treated as closed). */
let activeTrialSnapshot: TrialState | null | undefined;

export function setActiveTrialState(trial: TrialState | null): void {
  activeTrialSnapshot = trial;
}

/** Report plan (pure logic): gate=gate closed (no trial/quota exhausted/unknown), duplicate=already recorded locally, send=can send. */
export function planTrialEvent(
  type: TrialEventType,
  key: string,
  trial: TrialState | null | undefined,
  reported: ReadonlySet<string>,
): "gate" | "duplicate" | "send" {
  if (!shouldReportTrialEvent(type, trial ?? null)) return "gate";
  if (reported.has(key)) return "duplicate";
  return "send";
}

/** In-session retry backoff (1004 deadlock C): if a failed report only waits for "next launch" retry, a user who just finished a run
 *  and opens the subscription page sees verified_at not yet set, so the /me trial state lags — mainland direct CF jitter is real.
 *  4 in-session retries at 30s/60s/120s/300s; only if still failing is it left to the next launch flush. */
const TRIAL_RETRY_DELAYS_MS = [30_000, 60_000, 120_000, 300_000];

function scheduleTrialRetry(type: TrialEventType, key: string, attempt: number): void {
  if (typeof window === "undefined" || attempt >= TRIAL_RETRY_DELAYS_MS.length) return;
  window.setTimeout(() => {
    void postTrialEvent(type)
      .then(() => {
        removePendingTrialEvent(window.localStorage, { type, key });
        notifyMemberStateChanged();
      })
      .catch(() => scheduleTrialRetry(type, key, attempt + 1));
  }, TRIAL_RETRY_DELAYS_MS[attempt]);
}

/**
 * Report one trial event. Success path: mark reported -> enqueue pending -> POST -> dequeue pending ->
 * broadcast membership refresh (remaining counts catch up with the server ledger). Marking comes first (concurrent double triggers send once);
 * POST failure/interruption stays in pending: first in-session backoff retry (deadlock C), then
 * flushPendingTrialEvents on next launch as the fallback.
 */
export async function reportTrialEvent(type: TrialEventType, key: string): Promise<"sent" | "queued" | "duplicate" | "gate"> {
  if (typeof window === "undefined") return "gate";
  const plan = planTrialEvent(type, key, activeTrialSnapshot, readReportedTrialKeys(window.localStorage));
  if (plan !== "send") {
    // 1005 fallback: snapshot undefined (/me not yet returned) != confirmed no trial — for users who use it right after signup, the first
    // /me may arrive before the trial wallet is persisted, so the gate was closed then; enqueue pending and mark locally first, and once the trial state
    // arrives, the session retry / next-launch flushPendingTrialEvents reports it, so usage events are not lost.
    if (activeTrialSnapshot === undefined) {
      markTrialReported(window.localStorage, key);
      enqueuePendingTrialEvent(window.localStorage, { type, key });
      return "queued";
    }
    return plan;
  }
  const storage = window.localStorage;
  markTrialReported(storage, key);
  enqueuePendingTrialEvent(storage, { type, key });
  try {
    await postTrialEvent(type);
  } catch {
    scheduleTrialRetry(type, key, 0);
    return "queued"; // The pending queue is the safety net; dequeued once a retry succeeds.
  }
  removePendingTrialEvent(storage, { type, key });
  notifyMemberStateChanged();
  return "sent";
}

/** Launch retry: resend pending items one by one after gating (trial still active and quota > 0); failures stay queued. */
export async function flushPendingTrialEvents(): Promise<void> {
  if (typeof window === "undefined") return;
  const storage = window.localStorage;
  for (const event of readPendingTrialEvents(storage)) {
    if (!shouldReportTrialEvent(event.type, activeTrialSnapshot ?? null)) continue;
    try {
      await postTrialEvent(event.type);
    } catch {
      continue;
    }
    removePendingTrialEvent(storage, event);
    notifyMemberStateChanged();
  }
}
