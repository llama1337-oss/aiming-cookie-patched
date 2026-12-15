"use client";

/**
 * Single client-side entry point for membership state (shared by ②/②b/②c/④/⑧/⑨).
 *
 * Refresh triggers (brief ⑥: quota polling every 60s, reads `/api/me`): startup, window focus, 60s polling,
 * deep-link return events; any 401 silently degrades to the signed-out state (contract §7.1-8), never shows an error.
 * Account service unreachable (network/upstream failure) means “unknown”, not “signed out”: keep the last value and cache
 * (1003 user report: after an update restart the first probe failed and rendered as a logout; it was actually mainland direct-to-Cloudflare
 * jitter — the same network path as “updates only go smoothly behind a VPN”).
 *
 * BYOK users are unaffected throughout: this hook only reads membership state and never changes any provider config.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { fetchMemberStatus } from "@/lib/api";
import type { MemberMe, MemberStatusResponse } from "@/lib/types";

/** Quota polling interval (brief ⑥; the contract requires /api/me as the only display source). */
export const MEMBER_POLL_INTERVAL_MS = 60_000;

/**
 * Membership state change broadcast (sign-out / deep-link ticket exchange success / connectivity test done): all
 * `useMemberState` instances refetch immediately instead of waiting for the next 60s cycle. A window event rather than module state,
 * because sidecar-side changes (ticket exchange) happen outside this process.
 */
export const MEMBER_STATE_CHANGED_EVENT = "aiming-cookie:member-changed";

export function notifyMemberStateChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(MEMBER_STATE_CHANGED_EVENT));
}

export interface MemberState {
  /** null = signed out / not fetched yet (signed out is normal, not an error). */
  me: MemberMe | null;
  /** The server has given a definite answer (signed in or not). false + me=null = still loading; UI should show a loading state. */
  resolved: boolean;
  /** Whether the last read failed (account service unreachable); UI need not show it, for diagnostics. */
  unavailable: boolean;
  /** Manual refresh (called on deep-link return, after sign-out, after a Coach turn ends). */
  refresh: () => Promise<MemberMe | null>;
}

/** Module-level cache + localStorage persistence (Diandian 0928: the user center shows the last data on open, without flashing
 * a “signed out/not subscribed” skeleton — including after app restart; local single-user app, member/plan/pct contain no API keys,
 * same sensitivity as session JSONL). Shared by all useMemberState instances; any corruption silently degrades. */
const MEMBER_CACHE_KEY = "aiming-cookie.member.cache";

/** Cache shape gate: consumers (me.pools.* / me.user.email) have no field guards, so a half-broken cache
 * would throw TypeError on first render (blank screen that a restart does not fix); validate up to the key fields here. */
export function isMemberCacheShape(parsed: unknown): parsed is MemberMe {
  if (typeof parsed !== "object" || parsed === null) return false;
  const value = parsed as {
    member?: unknown;
    user?: unknown;
    pools?: unknown;
  };
  if (typeof value.member !== "boolean") return false;
  if (typeof value.user !== "object" || value.user === null || typeof (value.user as { email?: unknown }).email !== "string") return false;
  return typeof value.pools === "object" && value.pools !== null;
}

export function readMemberCache(): MemberMe | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(MEMBER_CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isMemberCacheShape(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeMemberCache(me: MemberMe | null): void {
  if (typeof window === "undefined") return;
  try {
    if (me === null) window.localStorage.removeItem(MEMBER_CACHE_KEY);
    else window.localStorage.setItem(MEMBER_CACHE_KEY, JSON.stringify(me));
  } catch {
    // Write failure does not affect display (in-memory cache remains).
  }
}

let memberMeCache: MemberMe | null = typeof window === "undefined" ? null : readMemberCache();

/** Three-state resolution (pure function, for unit tests): successful sign-in replaces, account service unreachable keeps the old value,
 * only a definite server “signed out” clears. Keeping the cache on unavailable is this file's iron rule —
 * rendering “unknown” as “signed out” is exactly the logout from the 1003 user report. */
export type MemberStatusAction =
  | { kind: "signed-in"; me: MemberMe }
  | { kind: "unavailable"; keep: MemberMe | null }
  | { kind: "signed-out" };

export function reduceMemberStatus(
  prev: MemberMe | null,
  status: MemberStatusResponse,
): MemberStatusAction {
  if (status.ok && status.logged_in) return { kind: "signed-in", me: status.me };
  if (!status.ok && status.logged_in) return { kind: "unavailable", keep: prev };
  return { kind: "signed-out" };
}

export function useMemberState(enabled = true): MemberState {
  const [me, setMe] = useState<MemberMe | null>(memberMeCache);
  // Whether the server has given a definite answer (signed in or not): while false, UI should show loading instead of “signed out”.
  const [resolved, setResolved] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const mountedRef = useRef(true);

  const load = useCallback(async (): Promise<MemberMe | null> => {
    try {
      const status = await fetchMemberStatus();
      if (!mountedRef.current) return null;
      const action = reduceMemberStatus(memberMeCache, status);
      setResolved(true);
      if (action.kind === "signed-in") {
        memberMeCache = action.me;
        writeMemberCache(action.me);
        setMe(action.me);
        setUnavailable(false);
        return action.me;
      }
      if (action.kind === "unavailable") {
        // “Unknown” != “signed out”: keep the last value and cache; unavailable lets the UI show a degraded hint.
        setUnavailable(true);
        return memberMeCache;
      }
      // Server's definite answer is “signed out” (unauthorized): clear cache and state.
      memberMeCache = null;
      writeMemberCache(null);
      setMe(null);
      setUnavailable(false);
      return null;
    } catch {
      // Desktop runtime/sidecar not ready: keep the last value, do not flash a signed-in state to signed out.
      if (mountedRef.current) setUnavailable(true);
      return null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, MEMBER_POLL_INTERVAL_MS);
    const onFocus = () => {
      void load();
    };
    const onChanged = () => {
      void load();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener(MEMBER_STATE_CHANGED_EVENT, onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(MEMBER_STATE_CHANGED_EVENT, onChanged);
    };
  }, [enabled, load]);

  return { me, resolved, unavailable, refresh: load };
}
