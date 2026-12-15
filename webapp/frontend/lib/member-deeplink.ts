"use client";

/**
 * Deep-link listener (contract §3.3-8/9): **not only during Onboarding**: once in the main UI
 * we must still handle scene=subscribe/booster (refresh /api/me) and scene=login (refresh after exchange).
 *
 * Single-instance dedup (§3.3-5) has two layers:
 * 1. This hook records a URL string in the session's seen set only **after handling settles**
 *    (browser retries / plugin duplicate broadcasts);
 * 2. The sidecar's member-auth records consumed tickets and validates the dc binding (§3.3-4),
 *    so a repeated exchange is structurally rejected without hitting the server again.
 *
 * Failure handling (semantics after the RC1 fix): rejections and degradations still show no error (§3.3-7), but **one-time
 * tickets are no longer silently lost on transient failures**: when the sidecar is not ready or the network blips, exchange throws
 * `DesktopRuntimeUnavailableError` (or returns network_error); the ticket has not been
 * consumed yet, so the raw URL is stashed in localStorage and retried periodically by the listener, cleared on success or terminal rejection;
 * terminal rejections (dc mismatch / already consumed / expired) still degrade to “refresh membership status”.
 *
 * Polling fallback (1018 field case, made global): deep-link events can be lost entirely on the last OS→webview hop
 * (2026-10-18 report 31f899ed: Rust side received 8/8, frontend handled 0/8, and none of the server's
 * 19 claims was consumed). The pending dc in the sidecar's disk state makes polling the shared completion channel
 * for every login entry point (settings page / main UI / cold start): when the event is swallowed, login completes at most one
 * polling interval late, and this no longer belongs only to the onboarding waiting page.
 */

import { useEffect, useRef } from "react";

import { exchangeMemberTicket, fetchMemberStatus, pollMemberLogin } from "@/lib/api";
import { MEMBER_EXCHANGED_EVENT } from "@/lib/contracts";
import { isDesktopRuntime } from "@/lib/desktop";
import { logFrontendError } from "@/lib/frontend-log";
import { canExchange, parseMemberDeepLink, type MemberDeepLink } from "@/lib/member";
import type { MemberPollResponse } from "@/lib/types";

export type MemberDeepLinkOutcome =
  | { kind: "exchanged"; member: boolean; email: string }
  | { kind: "refreshed" }
  | { kind: "ignored"; reason: string };

export interface MemberDeepLinkHandlers {
  /** Called after a successful exchange (or degraded refresh): the caller refetches /api/me and refreshes the UI. */
  onRefreshed: (outcome: MemberDeepLinkOutcome) => void;
  /** Ticket exchange succeeded but the connection test failed → ①b state 3 (Onboarding only). */
  onConnectionFailed?: (message: string) => void;
}

// ── Stash-and-retry for one-time tickets (RC1 fix) ────────────────────────────────────
// The previous implementation added the URL to seen before handling; when the sidecar was not ready the exchange failure was silently swallowed,
// and the one-time ticket could never be consumed again (paid users stuck logged out after sign-up). Now: only when handling
// settles (success / terminal rejection) is it marked seen; transient failures stash the raw URL in localStorage,
// and the listener retries at a fixed interval. The stash expires after 10 minutes, since the ticket itself expires too;
// retrying after that is pointless.

const PENDING_STORAGE_KEY = "aiming-cookie.member.deeplink.pending";
const PENDING_TTL_MS = 10 * 60_000;
/** Stash retry cadence: first check 3s after mount, then every 5s. The failure path is a fast local rejection, so the cost is negligible. */
export const PENDING_FIRST_RETRY_DELAY_MS = 3_000;
export const PENDING_RETRY_INTERVAL_MS = 5_000;
/** Retry cap for consuming the stashed ticket before overwriting device_code (used by OnboardingFlow), to prevent infinite loops. */
export const PENDING_MAX_ATTEMPTS = 3;
/**
 * Global login polling cadence (1018 field case): with no login flow the sidecar short-circuits no_pending locally
 * without going online; with a pending dc it matches the onboarding waiting page's 3s polling.
 */
export const MEMBER_LOGIN_POLL_INTERVAL_MS = 3_000;

export interface PendingDeepLinkEntry {
  url: string;
  /** Time of first stash (TTL baseline; re-stashing the same URL does not refresh it). */
  stagedAt: number;
  /** Cumulative transient failure count (caps consumption attempts before overwrite). */
  attempts: number;
}

/** Terminal codes among the sidecar's structured rejection codes, where retrying cannot yield a different result. */
export function isTerminalExchangeCode(code: string): boolean {
  return (
    code === "no_ticket"
    || code === "dc_mismatch"
    || code === "already_consumed"
    || code === "invalid_ticket"
    || code === "ticket_expired"
    || code === "device_code_invalid"
    || code === "device_code_claimed"
    || code === "device_code_expired"
  );
}

/**
 * Disposition of a single handling result: success and terminal rejection are both settled (clear stash + mark seen); only transient
 * failures keep the URL for a later retry. Both forms of network_error are safe: when the sidecar cannot reach the account service
 * the ticket is not consumed, so retrying works; when the account service returns 5xx the ticket is already recorded as consumed, so the retry
 * gets the already_consumed terminal state and settles immediately.
 */
export function pendingDispositionFor(outcome: MemberDeepLinkOutcome): "settled" | "retry" {
  if (outcome.kind !== "ignored") return "settled";
  return outcome.reason === "runtime_unavailable" || outcome.reason === "network_error"
    ? "retry"
    : "settled";
}

/** Unified observable trace for silent-drop paths: immediately visible in console + frontend ring log (persisted to disk in packaged builds). */
export function noteMemberDeepLinkEvent(message: string): void {
  console.warn(`[member-deeplink] ${message}`);
  logFrontendError("member-deeplink", message);
}

function pendingStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Read the unconsumed stashed deep-link; clear it and return null if expired/corrupt. */
export function peekPendingDeepLink(): PendingDeepLinkEntry | null {
  const storage = pendingStorage();
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(PENDING_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let entry: PendingDeepLinkEntry | null = null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const candidate = parsed as Partial<PendingDeepLinkEntry>;
      if (typeof candidate.url === "string" && candidate.url) {
        entry = {
          url: candidate.url,
          stagedAt: typeof candidate.stagedAt === "number" ? candidate.stagedAt : 0,
          attempts: typeof candidate.attempts === "number" ? candidate.attempts : 0,
        };
      }
    }
  } catch {
    entry = null;
  }
  if (!entry || !entry.stagedAt || Date.now() - entry.stagedAt > PENDING_TTL_MS) {
    clearPendingDeepLink();
    return null;
  }
  return entry;
}

/** Clear the stash; when url is given, only clear a stash for that same URL (avoid clearing a different, newly arrived ticket). */
export function clearPendingDeepLink(url?: string): void {
  const storage = pendingStorage();
  if (!storage) return;
  if (url === undefined) {
    try {
      storage.removeItem(PENDING_STORAGE_KEY);
    } catch {
      /* Storage unavailable: nothing to clear */
    }
    return;
  }
  const entry = peekPendingDeepLink();
  if (entry && entry.url === url) {
    try {
      storage.removeItem(PENDING_STORAGE_KEY);
    } catch {
      /* Storage unavailable: nothing to clear */
    }
  }
}

/** Stash a deep-link that was not consumed successfully; re-stashing the same URL only increments the count and does not refresh the TTL baseline. */
export function stagePendingDeepLink(url: string): void {
  const storage = pendingStorage();
  if (!storage) return;
  const current = peekPendingDeepLink();
  const entry: PendingDeepLinkEntry = current && current.url === url
    ? { url, stagedAt: current.stagedAt, attempts: current.attempts + 1 }
    : { url, stagedAt: Date.now(), attempts: 0 };
  try {
    storage.setItem(PENDING_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    /* Storage unavailable: fall back to the old behavior of “wait for browser retry / single-instance replay” */
  }
}

/**
 * Handle a parsed deep-link. This is the function exposed to callers, for unit tests and manual triggering
 * (“click here to reopen” does not go through this function; it only reopens the browser page).
 */
export async function handleMemberDeepLink(
  link: MemberDeepLink,
  handlers: MemberDeepLinkHandlers,
): Promise<MemberDeepLinkOutcome> {
  // §3.2 trigger 2: no ticket (fallback form of the payment-success redirect) or not exchangeable → refresh only.
  if (link.scene === "open" || !canExchange(link)) {
    await fetchMemberStatus().catch(() => null);
    const outcome: MemberDeepLinkOutcome = { kind: "refreshed" };
    handlers.onRefreshed(outcome);
    return outcome;
  }
  try {
    const result = await exchangeMemberTicket({ ticket: link.ticket, dc: link.dc });
    if (!result.ok) {
      // Any failed validation degrades to a refresh without an error (§3.3-3/4/5/7); but it must leave an observable trace,
      // no more silent swallowing (RC1 fix requirement).
      noteMemberDeepLinkEvent(`exchange rejected: ${result.code}; downgrade to refresh`);
      await fetchMemberStatus().catch(() => null);
      const outcome: MemberDeepLinkOutcome = { kind: "ignored", reason: result.code };
      handlers.onRefreshed(outcome);
      return outcome;
    }
    if (result.connection_ok === false && handlers.onConnectionFailed) {
      handlers.onConnectionFailed(result.connection_message ?? "Connection test failed.");
    }
    // Login success broadcast (window event, same pattern as other internal events in lib/contracts): AppShell
    // uses it to send unsubscribed users straight to the official tier details in settings. Silently skipped in test environments without window.
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(MEMBER_EXCHANGED_EVENT, { detail: { member: result.member } }));
    }
    const outcome: MemberDeepLinkOutcome = {
      kind: "exchanged",
      member: result.member,
      email: result.user.email,
    };
    handlers.onRefreshed(outcome);
    return outcome;
  } catch (error) {
    // Desktop runtime/sidecar temporarily unreachable: ticket not consumed, left for the caller to stash and retry.
    noteMemberDeepLinkEvent(
      `exchange deferred (runtime unavailable): ${error instanceof Error ? error.message : String(error)}`,
    );
    const outcome: MemberDeepLinkOutcome = { kind: "ignored", reason: "runtime_unavailable" };
    handlers.onRefreshed(outcome);
    return outcome;
  }
}

/**
 * Redacted summary of the arrival trace: only records the count and whether scene/ticket/dc **are present** (same convention as the shell's Rust-side
 * log_deep_link_receipt); raw URLs and ticket values never go into logs. In the 1018 report
 * it was exactly this missing trace that meant “did the event reach JS” could only be inferred by three-way elimination.
 */
export function describeMemberDeepLinkUrls(urls: string[] | null, source: string): string {
  const list = urls ?? [];
  const parts = list.map((url) => {
    const link = parseMemberDeepLink(url);
    return link
      ? `scene=${link.scene} ticket=${link.ticket ? "yes" : "no"} dc=${link.dc ? "yes" : "no"}`
      : "unparsed";
  });
  return `deep-link received (${source}): ${list.length} url(s) [${parts.join(", ")}]`;
}

/**
 * Unified handling of polling results (1018 field case): `done` has the same semantics as a successful deep-link exchange
 * (broadcast + refresh + clear stash) and leaves an observable trace; this log line directly measures the field rate of “event
 * swallowed, rescued by polling”; `stopped/no_pending` is the normal return when there is no login flow
 * and is not logged (it would flood at polling cadence); other terminal states are logged once.
 */
export function settleMemberPollResult(
  result: MemberPollResponse,
  handlers: MemberDeepLinkHandlers,
): void {
  if (result.outcome === "pending" || result.outcome === "error") return;
  if (result.outcome === "stopped") {
    if (result.code !== "no_pending") {
      noteMemberDeepLinkEvent(`login poll stopped: ${result.code}`);
    }
    return;
  }
  noteMemberDeepLinkEvent(
    `login completed via poll fallback (member=${result.member ? "yes" : "no"}, connection=${result.connection_ok === false ? "failed" : "ok"})`,
  );
  // The ticket exchange was already persisted by the sidecar (JWT stored, pending cleared): retrying the stashed deep-link is pointless now.
  clearPendingDeepLink();
  if (result.connection_ok === false && handlers.onConnectionFailed) {
    handlers.onConnectionFailed(result.connection_message ?? "Connection test failed.");
  }
  // Login success broadcast: same event as handleMemberDeepLink, so AppShell's “unsubscribed users go straight to
  // the official tier in settings” handling treats both channels the same. Silently skipped in test environments without window.
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(MEMBER_EXCHANGED_EVENT, { detail: { member: result.member } }));
  }
  handlers.onRefreshed({
    kind: "exchanged",
    member: result.member,
    email: result.user.email,
  });
}

/**
 * Desktop listens on mount: cold-start URL (plugin get_current) + runtime events (argv broadcasts forwarded by
 * single-instance). No listener is installed in browser preview mode.
 */
export function useMemberDeepLinks(handlers: MemberDeepLinkHandlers, enabled = true): void {
  // Each URL is handled only once (marked only after handling settles): single-instance and the plugin may each
  // broadcast the same URL once; transient failures are not marked, and stash retries and replays trigger handling again.
  const seenRef = useRef(new Set<string>());
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  // Polling in-flight gate: on slow networks the sidecar account request can take up to the 20s timeout; prevents fixed
  // intervals from stacking requests (same guard as the OnboardingFlow waiting page).
  const pollInflightRef = useRef(false);

  useEffect(() => {
    if (!enabled || !isDesktopRuntime()) return undefined;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    const process = async (urls: string[] | null): Promise<void> => {
      const fresh = (urls ?? []).filter((url) => !seenRef.current.has(url));
      if (!fresh.length) return;
      // Any other scheme/host/parse failure is silently ignored (§3.3-1): not a one-time credential,
      // so mark it skipped directly.
      const sourceUrl = fresh.find((url) => parseMemberDeepLink(url) !== null);
      if (!sourceUrl) {
        for (const url of fresh) seenRef.current.add(url);
        return;
      }
      const link = parseMemberDeepLink(sourceUrl);
      if (!link) return; // Unreachable: sourceUrl is already guaranteed to parse
      const outcome = await handleMemberDeepLink(link, handlersRef.current);
      if (pendingDispositionFor(outcome) === "retry") {
        // RC1: ticket not consumed; stash it and retry once the sidecar is ready. Do not mark seen,
        // so a browser retry / single-instance replay will also trigger handling again.
        stagePendingDeepLink(sourceUrl);
        return;
      }
      for (const url of fresh) seenRef.current.add(url);
      clearPendingDeepLink(sourceUrl);
    };

    // Stashed retry (RC1): first failures while the sidecar is not ready are caught here. Polling is the most robust substitute for a “ready
    // signal” (same idea as the backoff retry in capture recovery); a failure is just one fast local rejection.
    const retryPending = () => {
      if (disposed) return;
      const entry = peekPendingDeepLink();
      if (!entry || seenRef.current.has(entry.url)) return;
      void process([entry.url]);
    };
    const firstRetry = window.setTimeout(retryPending, PENDING_FIRST_RETRY_DELAY_MS);
    const retryTimer = window.setInterval(retryPending, PENDING_RETRY_INTERVAL_MS);

    void (async () => {
      try {
        const { getCurrent, onOpenUrl } = await import("@tauri-apps/plugin-deep-link");
        if (disposed) return;
        unlisten = await onOpenUrl((urls) => {
          // Always leave a trace on arrival (observability gap from the 1018 report): next report can tell directly whether the event reached JS.
          noteMemberDeepLinkEvent(describeMemberDeepLinkUrls(urls, "event"));
          void process(urls);
        });
        if (disposed) {
          unlisten();
          unlisten = null;
          return;
        }
        // Cold start launched via protocol: the URL in argv was already read into current during plugin setup.
        const current = await getCurrent();
        if (current && current.length) {
          noteMemberDeepLinkEvent(describeMemberDeepLinkUrls(current, "cold-start"));
        }
        if (!disposed) await process(current);
      } catch {
        // Silent when the plugin is unavailable (browser preview / not registered): deep-link is inherently a fallible path.
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
      window.clearTimeout(firstRetry);
      window.clearInterval(retryTimer);
    };
  }, [enabled]);

  // Global polling fallback (1018 field case): pending dc is persisted in sidecar disk state; when the deep-link
  // event chain is swallowed, this finishes the job — covering logins started from the settings page (previously only the onboarding
  // waiting page polled) and pending dc left over after restart. Steady-state cost is one local
  // sidecar call per cycle (with no login flow, no_pending short-circuits locally, no network).
  useEffect(() => {
    if (!enabled || !isDesktopRuntime()) return undefined;
    let disposed = false;
    const tick = async (): Promise<void> => {
      if (disposed || pollInflightRef.current) return;
      pollInflightRef.current = true;
      try {
        settleMemberPollResult(await pollMemberLogin(), handlersRef.current);
      } catch {
        // Transient failures such as sidecar not ready: keep polling and ask again next round.
      } finally {
        pollInflightRef.current = false;
      }
    };
    const timer = window.setInterval(() => void tick(), MEMBER_LOGIN_POLL_INTERVAL_MS);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [enabled]);
}
