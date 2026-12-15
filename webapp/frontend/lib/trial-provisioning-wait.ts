"use client";

/**
 * Wait orchestration while trial/membership quota is in flight (2026-10-11 race fix, signed off by Diandian):
 * when a run fails with code=trial_provisioning, the error card slot shows an “initializing card” instead, polling
 * /api/me (via useMemberState().refresh, i.e. the sidecar-proxied accounts /api/me),
 * and auto-retries the original turn once credited; wall-clock timeout degrades to explicit copy (no silent hang/silent pass).
 *
 * Arrival check does not depend on trial.provisioning (additive field, undefined when the Worker omits it):
 * any non-empty pool or member=true means credited. The provisioning field is only used for “early termination”
 * (in-flight gone and not credited = failed); when missing, never terminate early and wait the full timeout — fail-open.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { MemberMe } from "./types";

/** Poll interval: once immediately, then every 5s (default signed off in plan §10-Q4). */
export const TRIAL_WAIT_POLL_INTERVAL_MS = 5_000;
/** Total timeout (wall clock): 120s, covering the 60s polling fallback path when the doorbell is off (plan §10-Q4). */
export const TRIAL_WAIT_TIMEOUT_MS = 120_000;

export type TrialWaitPhase = "idle" | "waiting" | "arrived" | "timed_out";

/** Arrived: any pool non-empty (after fulfillment completes and writes the grant, /me shows 100%) or already a member. */
export function trialWaitArrived(me: MemberMe | null): boolean {
  if (!me) return false;
  return Boolean(me.pools.sub ?? me.pools.boost) || me.member;
}

/**
 * Early termination (requires the trial.provisioning field): trial view still active, but no in-flight order,
 * and no pools or membership → the grant has failed and waiting will not help. When the field is absent (undefined)
 * always false (wait the full timeout, fail-open).
 */
export function trialWaitVanished(me: MemberMe | null): boolean {
  if (!me) return false;
  const trial = me.trial;
  if (!trial || trial.active !== true) return false;
  if (trial.provisioning !== false) return false;
  return !me.member && me.pools.sub == null && me.pools.boost == null;
}

/** Polling plan (pure logic, testable): returns the step of the next poll delay sequence. */
export function nextTrialWaitDelay(elapsedMs: number, intervalMs = TRIAL_WAIT_POLL_INTERVAL_MS): number | null {
  if (elapsedMs >= TRIAL_WAIT_TIMEOUT_MS) return null;
  return Math.min(intervalMs, TRIAL_WAIT_TIMEOUT_MS - elapsedMs);
}

export interface TrialProvisioningWaitHandle {
  phase: TrialWaitPhase;
  /** runRef currently bound to the wait (switching runs while waiting resets automatically). */
  runRef: string | null;
  /** Milliseconds waited (for rendering seconds). */
  elapsedMs: number;
  /** Start waiting (bind runRef, enter waiting). */
  begin: (runRef: string) => void;
  /** Reset back to idle. */
  reset: () => void;
}

/**
 * Wait orchestration hook. All deps are injected for testing and reuse:
 * - refresh: useMemberState().refresh (fetches /api/me and updates the global cache)
 * - onArrived: credited callback (CoachPanel passes () => retry(runRef))
 * - onTimedOut: timeout callback (renders the fallback card; the caller logs)
 */
export function useTrialProvisioningWait(deps: {
  refresh: () => Promise<MemberMe | null>;
  onArrived: (runRef: string) => void;
  onTimedOut: (runRef: string) => void;
  intervalMs?: number;
  timeoutMs?: number;
  now?: () => number;
}): TrialProvisioningWaitHandle {
  const { refresh, intervalMs = TRIAL_WAIT_POLL_INTERVAL_MS, timeoutMs = TRIAL_WAIT_TIMEOUT_MS, now = Date.now } = deps;
  const [state, setState] = useState<{ phase: TrialWaitPhase; runRef: string | null; elapsedMs: number }>({
    phase: "idle",
    runRef: null,
    elapsedMs: 0,
  });
  const callbacks = useRef(deps);
  callbacks.current = deps;

  const begin = useCallback((runRef: string) => {
    setState({ phase: "waiting", runRef, elapsedMs: 0 });
  }, []);

  const reset = useCallback(() => {
    setState({ phase: "idle", runRef: null, elapsedMs: 0 });
  }, []);

  useEffect(() => {
    if (state.phase !== "waiting" || !state.runRef) return;
    const runRef = state.runRef;
    const startedAt = now();
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      const me = await callbacks.current.refresh().catch(() => null);
      if (cancelled) return;
      const elapsed = now() - startedAt;
      if (trialWaitArrived(me)) {
        setState((s) => (s.runRef === runRef && s.phase === "waiting" ? { ...s, phase: "arrived" } : s));
        callbacks.current.onArrived(runRef);
        return;
      }
      if (trialWaitVanished(me) || elapsed >= timeoutMs) {
        setState((s) => (s.runRef === runRef && s.phase === "waiting" ? { ...s, phase: "timed_out", elapsedMs: elapsed } : s));
        callbacks.current.onTimedOut(runRef);
        return;
      }
      setState((s) => (s.runRef === runRef && s.phase === "waiting" ? { ...s, elapsedMs: elapsed } : s));
      const delay = nextTrialWaitDelay(elapsed, intervalMs);
      if (delay !== null) timer = setTimeout(() => void tick(), delay);
    };
    let timer = setTimeout(() => void tick(), 0); // First check immediately
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [state.phase, state.runRef, intervalMs, timeoutMs, now]);

  return { ...state, begin, reset };
}
