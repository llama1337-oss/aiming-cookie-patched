import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clearPendingDeepLink,
  describeMemberDeepLinkUrls,
  peekPendingDeepLink,
  settleMemberPollResult,
  stagePendingDeepLink,
  type MemberDeepLinkHandlers,
} from "./member-deeplink";
import { MEMBER_EXCHANGED_EVENT } from "./contracts";
import type { MemberPollResponse } from "./types";

// Regression for field case 1018: deep-link events can be dropped entirely on the last OS→webview hop (report
// 31f899ed: Rust received 8/8, JS handled 0/8). This covers two new capabilities — a redacted summary of arrival traces
// (ticket values never go into logs) and the wrap-up semantics of the polling fallback (done has the same shape as a successful exchange,
// and the routine no_pending result does not spam logs).

const LOGIN_URL = "aimingcookie://auth?scene=login&ticket=ticket-secret-value&dc=dc-1234";

/** Poll response factory: fills only the fields settleMemberPollResult cares about. */
function pollResponse(partial: MemberPollResponse): MemberPollResponse {
  return partial;
}

function recordingHandlers(): MemberDeepLinkHandlers & {
  refreshed: string[];
  connectionFailed: string[];
} {
  const refreshed: string[] = [];
  const connectionFailed: string[] = [];
  return {
    refreshed,
    connectionFailed,
    onRefreshed: (outcome) => refreshed.push(outcome.kind),
    onConnectionFailed: (message) => connectionFailed.push(message),
  };
}

/** Captures noteMemberDeepLinkEvent traces from console.warn (same text as the frontend ring log). */
async function captureNotes(run: () => Promise<void> | void): Promise<string[]> {
  const lines: string[] = [];
  const original = console.warn;
  console.warn = (message?: unknown) => {
    lines.push(String(message));
  };
  try {
    await run();
  } finally {
    console.warn = original;
  }
  return lines;
}

test("describeMemberDeepLinkUrls summarizes scene/ticket/dc presence without leaking values", () => {
  const line = describeMemberDeepLinkUrls([LOGIN_URL, "https://example.com/not-a-member-link"], "event");
  assert.match(line, /deep-link received \(event\): 2 url\(s\)/);
  assert.match(line, /scene=login ticket=yes dc=yes/);
  assert.match(line, /unparsed/);
  // Ticket and dc values never go into logs (same convention as log_deep_link_receipt on the Rust shell side).
  assert.doesNotMatch(line, /ticket-secret-value|dc-1234/);
  assert.equal(describeMemberDeepLinkUrls(null, "cold-start"), "deep-link received (cold-start): 0 url(s) []");
});

test("settleMemberPollResult keeps waiting on pending/error without touching handlers", async () => {
  for (const result of [pollResponse({ outcome: "pending" }), pollResponse({ outcome: "error", code: "network_error", message: "x" })]) {
    const handlers = recordingHandlers();
    const notes = await captureNotes(() => settleMemberPollResult(result, handlers));
    assert.equal(handlers.refreshed.length, 0);
    assert.equal(handlers.connectionFailed.length, 0);
    assert.equal(notes.length, 0);
  }
});

test("settleMemberPollResult stays quiet for the idle no_pending norm", async () => {
  const handlers = recordingHandlers();
  const notes = await captureNotes(() =>
    settleMemberPollResult(pollResponse({ outcome: "stopped", code: "no_pending", message: "x" }), handlers));
  // no_pending is the normal response when there is no login flow (the global 3s poll hits it often), so it must not spam logs.
  assert.equal(notes.length, 0);
  assert.equal(handlers.refreshed.length, 0);
});

test("settleMemberPollResult logs non-idle terminal stops once without refreshing", async () => {
  const handlers = recordingHandlers();
  const notes = await captureNotes(() =>
    settleMemberPollResult(pollResponse({ outcome: "stopped", code: "ticket_expired", message: "x" }), handlers));
  assert.equal(notes.filter((line) => line.includes("login poll stopped: ticket_expired")).length, 1);
  assert.equal(handlers.refreshed.length, 0);
});

test("settleMemberPollResult completes login on done: refresh, broadcast, staged-link cleanup", async () => {
  // Fake window: poll wrap-up must clear the localStorage stash and broadcast MEMBER_EXCHANGED_EVENT.
  const dispatched: { type: string; member: unknown }[] = [];
  const store = new Map<string, string>();
  const previousWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => (store.has(key) ? store.get(key) ?? null : null),
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
    dispatchEvent: (event: { type: string; detail?: { member?: unknown } }) => {
      dispatched.push({ type: event.type, member: event.detail?.member });
      return true;
    },
  };
  try {
    // Pre-seed one stashed deep-link (simulates the retry leftover stashed by RC1 after the event was swallowed).
    stagePendingDeepLink(LOGIN_URL);
    assert.ok(peekPendingDeepLink());

    const handlers = recordingHandlers();
    const notes = await captureNotes(() =>
      settleMemberPollResult(
        pollResponse({
          outcome: "done",
          ok: true,
          user: { id: "u1", email: "a@example.com", name: null },
          member: true,
          connection_ok: true,
          connection_code: null,
          connection_message: null,
        }),
        handlers,
      ));
    assert.deepEqual(handlers.refreshed, ["exchanged"]);
    assert.equal(handlers.connectionFailed.length, 0);
    // Exchange persisted: stash cleared + success broadcast, once each.
    assert.equal(peekPendingDeepLink(), null);
    assert.equal(dispatched.filter((event) => event.type === MEMBER_EXCHANGED_EVENT && event.member === true).length, 1);
    // The field rate of “event swallowed, rescued by polling” is measured by this log line.
    assert.equal(notes.filter((line) => line.includes("login completed via poll fallback")).length, 1);
  } finally {
    (globalThis as { window?: unknown }).window = previousWindow;
    clearPendingDeepLink();
  }
});

test("settleMemberPollResult surfaces connection test failure on done", async () => {
  const handlers = recordingHandlers();
  await captureNotes(() =>
    settleMemberPollResult(
      pollResponse({
        outcome: "done",
        ok: true,
        user: { id: "u1", email: "a@example.com", name: null },
        member: true,
        connection_ok: false,
        connection_code: "unreachable",
        connection_message: "Unable to connect to the membership gateway.",
      }),
      handlers,
    ));
  assert.deepEqual(handlers.refreshed, ["exchanged"]);
  assert.deepEqual(handlers.connectionFailed, ["Unable to connect to the membership gateway."]);
});
