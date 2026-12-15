/**
 * Aiming Cookie membership (WP-C): deep-link ticket exchange, JWT custody, `/api/me` fetch, sign-out.
 *
 * Contract source of truth: `Desktop\accounts\INTERFACE.md` v2 (§1 JWT, §2 three-step exchange, §3 deep-link
 * nine checks, §7.1-8 `/api/me` frozen schema). This module is the only client-side entry for membership state:
 *
 * - **Entitlements are never inferred from the URL** (§3.3-6): the deep-link carries only a one-time ticket and device_code;
 *   membership/percentages always come from the exchange response or `/api/me`.
 * - **dc binding check** (§3.3-4): a ticket is accepted only if the URL `dc` equals the local pending device_code;
 *   on mismatch or no local dc (a forwarded link) the ticket is discarded and treated as “no ticket”.
 * - **One-time** (§3.3-5): after a successful exchange the local pending dc is cleared immediately; if the same ticket
 *   arrives again (single-instance forwarding, browser retry) it must not be exchanged again; return `already_consumed`.
 * - The JWT is stored in the provider credential store (relay profile credential in `config/provider.json`,
 *   following the existing plaintext local contract); the frontend never touches the plaintext JWT.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "./contracts.ts";
import { getConfigDir } from "./app-data.ts";
import {
  AIMING_COOKIE_RELAY_MODEL_ID,
  AIMING_COOKIE_RELAY_PROVIDER_ID,
  MEMBER_GATEWAY_BASE_URL,
} from "./provider-models.ts";
import {
  findStoredProfile,
  loadProviderStore,
  saveProviderStore,
  type ProviderProfileStore,
  type StoredProviderProfile,
} from "./provider-store.ts";

/** accounts Worker domain (contract §0). Tests and local mocks override the base URL via env var. */
export const ACCOUNTS_BASE_URL = (process.env.AC_ACCOUNTS_BASE_URL ?? "https://accounts.example.invalid").replace(/\/+$/, "");

/**
 * UI state fixtures (the “three /api/me fixtures” in plan §4.2): enabled during dev/integration with
 * `AC_MEMBER_FIXTURE=<scenario>`; all membership reads use local constants with zero network,
 * so states ①②②c④⑧⑨ can each be walked through without an accounts Worker.
 * Production builds do not set this env var → behavior is identical to it not existing.
 *
 * Scenarios: `member` (Standard 62%) · `canceled` (canceled, not yet expired + top-up pack 100%)
 * · `booster` (expired + top-up pack 45%) · `lost` (both pools empty) · `dunning` (payment failed)
 * · `free` (signed in, not subscribed) · `byok` (not signed in, pure BYOK).
 */
const MEMBER_FIXTURE = process.env.AC_MEMBER_FIXTURE ?? "";

function fixtureMe(): MemberMe | null {
  const base = {
    user: { id: "fixture-user", email: "u***@gmail.com", name: null },
    member: true,
    plan: "standard" as const,
    status: "active" as const,
    cancel_at_period_end: false,
    period_start: "2026-09-20T00:00:00.000Z",
    period_end: "2026-10-20T00:00:00.000Z",
    dunning: false,
    pools: {
      sub: { remaining: 3_875_000, grant: 6_250_000, pct: 62 },
      boost: null,
    },
    current_pool: "sub" as const,
    boost_buyable: true,
    server_time: new Date().toISOString(),
  };
  switch (MEMBER_FIXTURE) {
    case "member":
      return base;
    case "canceled":
      return {
        ...base,
        status: "canceled",
        cancel_at_period_end: true,
        pools: { sub: base.pools.sub, boost: { remaining: 6_250_000, grant: 6_250_000, pct: 100 } },
        boost_buyable: false,
      };
    case "booster":
      return {
        ...base,
        member: false,
        status: "expired",
        pools: { sub: { remaining: 0, grant: 6_250_000, pct: 0 }, boost: { remaining: 2_812_500, grant: 6_250_000, pct: 45 } },
        current_pool: "boost",
        boost_buyable: false,
      };
    case "lost":
      return {
        ...base,
        member: false,
        status: "expired",
        pools: { sub: { remaining: 0, grant: 6_250_000, pct: 0 }, boost: null },
        current_pool: null,
        boost_buyable: false,
      };
    case "dunning":
      return { ...base, dunning: true };
    case "free":
      return {
        ...base,
        member: false,
        status: "none",
        plan: null,
        period_start: null,
        period_end: null,
        pools: { sub: null, boost: null },
        current_pool: null,
        boost_buyable: false,
      };
    default:
      return null;
  }
}

const MEMBER_STATE_FILE = "member.json";
const MEMBER_STATE_SCHEMA = 1;
/** Number of consumed tickets retained: used only for dedup (§3.3-5), never for any entitlement decision. */
const CONSUMED_TICKET_LIMIT = 20;
const HTTP_TIMEOUT_MS = 20_000;

export type MemberMe = {
  user: { id: string; email: string; name: string | null };
  member: boolean;
  plan: "standard" | "plus" | null;
  status: "active" | "canceled" | "expired" | "refunded" | "none";
  cancel_at_period_end: boolean;
  period_start: string | null;
  period_end: string | null;
  dunning: boolean;
  pools: {
    sub: { remaining: number; grant: number; pct: number } | null;
    boost: { remaining: number; grant: number; pct: number } | null;
  };
  current_pool: "sub" | "boost" | null;
  boost_buyable: boolean;
  server_time: string;
  /** Verification gate trial state (contract §7.1-8 v2.1): lenient passthrough — incomplete fields = null, frontend fails open. */
  trial: {
    active: boolean;
    analyses_remaining: number;
    questions_remaining: number;
    verified_at: string | null;
    /** In-flight trial shipment (accounts §7.1-8 v2.2 increment; absent = unknown, not used in decisions). */
    provisioning?: boolean;
  } | null;
};

export type MemberExchangeResult =
  | { ok: true; jwt: string; user: { id: string; email: string; name: string | null }; member: boolean }
  | { ok: false; code: MemberExchangeErrorCode; message: string };

export type MemberExchangeErrorCode =
  /** ticket and dc not paired, or no local pending dc (forwarded link) → treat as “no ticket”. */
  | "no_ticket"
  /** Locally saved pending device_code does not match the URL (§3.3-4) → discard ticket. */
  | "dc_mismatch"
  /** The same ticket was already consumed (§3.3-5) → idempotent, no repeat exchange. */
  | "already_consumed"
  | "invalid_ticket"
  | "ticket_expired"
  | "device_code_invalid"
  | "device_code_claimed"
  | "device_code_expired"
  | "network_error";

/**
 * Polling fallback result (opened for field case 1009, RFC 8628 device flow style): when the deep-link is swallowed
 * by the browser (protocol prompt declined/blocked by policy), the waiting page periodically asks whether the dc was claimed.
 * - `pending`: sign-in not yet completed on the website → frontend keeps polling;
 * - `done`: claim complete, JWT stored (same persist path as a successful exchange) → frontend advances the wizard;
 * - `stopped`: terminal (dc invalid/ticket expired/no local pending dc) → frontend stops polling and shows guidance;
 * - `error`: network jitter → frontend **keeps** polling (next round may succeed; this is exactly what this channel rescues).
 */
export type MemberPollResult =
  | { outcome: "pending" }
  | { outcome: "done"; jwt: string; user: { id: string; email: string; name: string | null }; member: boolean }
  | { outcome: "stopped"; code: "no_pending" | "device_code_invalid" | "ticket_expired"; message: string }
  | { outcome: "error"; code: "network_error"; message: string };

type MemberStateFile = {
  schema_version: typeof MEMBER_STATE_SCHEMA;
  pending: { device_code: string; login_url: string; started_at: number } | null;
  consumed_tickets: string[];
};

function memberStatePath(): string {
  return join(getConfigDir(), MEMBER_STATE_FILE);
}

function emptyMemberState(): MemberStateFile {
  return { schema_version: MEMBER_STATE_SCHEMA, pending: null, consumed_tickets: [] };
}

/** Read local membership interaction state; missing/corrupt self-heals to empty (deep-links routinely drop events, no error). */
export function loadMemberState(): MemberStateFile {
  const path = memberStatePath();
  if (!existsSync(path)) return emptyMemberState();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!isRecord(raw)) return emptyMemberState();
    const pendingRaw = raw.pending;
    const pending = isRecord(pendingRaw) && typeof pendingRaw.device_code === "string" && pendingRaw.device_code
      ? {
          device_code: pendingRaw.device_code,
          login_url: typeof pendingRaw.login_url === "string" ? pendingRaw.login_url : "",
          started_at: typeof pendingRaw.started_at === "number" ? pendingRaw.started_at : 0,
        }
      : null;
    return {
      schema_version: MEMBER_STATE_SCHEMA,
      pending,
      consumed_tickets: Array.isArray(raw.consumed_tickets)
        ? raw.consumed_tickets.filter((item): item is string => typeof item === "string").slice(-CONSUMED_TICKET_LIMIT)
        : [],
    };
  } catch {
    return emptyMemberState();
  }
}

function saveMemberState(state: MemberStateFile): void {
  const dir = getConfigDir();
  mkdirSync(dir, { recursive: true });
  const path = memberStatePath();
  const tmpPath = join(dir, `.${MEMBER_STATE_FILE}.tmp`);
  writeFileSync(tmpPath, JSON.stringify({
    schema_version: state.schema_version,
    pending: state.pending,
    consumed_tickets: state.consumed_tickets.slice(-CONSUMED_TICKET_LIMIT),
  }, null, 2), "utf8");
  renameSync(tmpPath, path);
}

async function requestJson(
  path: string,
  init: { method: string; body?: unknown; headers?: Record<string, string>; baseUrl?: string },
): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  timeout.unref?.();
  try {
    const response = await fetch(`${init.baseUrl ?? ACCOUNTS_BASE_URL}${path}`, {
      method: init.method,
      headers: {
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(init.headers ?? {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { status: response.status, body };
  } finally {
    clearTimeout(timeout);
  }
}

/** Stored JWT (relay profile credential). null = not signed in or credential missing. */
export function storedMemberJwt(): string | null {
  if (fixtureMe()) return "fixture-member-jwt";
  const store = loadProviderStore();
  const entry = store.profiles.find((profile) => profile.provider_id === AIMING_COOKIE_RELAY_PROVIDER_ID);
  const credential = entry?.credential;
  return credential?.type === "api_key" && typeof credential.key === "string" && credential.key
    ? credential.key
    : null;
}

/** Whether fixture walkthrough mode is on (AC_MEMBER_FIXTURE): usage-reporter skips real network based on this. */
export function memberFixtureActive(): boolean {
  return fixtureMe() !== null;
}

/** id of the relay profile in the profile store (null if absent). */
export function relayProfileId(): number | null {
  const store = loadProviderStore();
  return store.profiles.find((profile) => profile.provider_id === AIMING_COOKIE_RELAY_PROVIDER_ID)?.id ?? null;
}

/** Fallback profile display name: same copy source as the provider-models catalog name. */
const AIMING_COOKIE_RELAY_PROVIDER_NAME_FALLBACK = "Aiming Cookie";

/**
 * Write the JWT into the relay profile credential (create it if absent). The first profile becomes current automatically;
 * if a current profile already exists it is left alone — users who configured BYOK keep running their chosen profile after
 * signing in (②c switches back on sign-out). Returns the profile id.
 */
export function storeMemberJwt(jwt: string): number {
  const store = loadProviderStore();
  const existing = store.profiles.find((profile) => profile.provider_id === AIMING_COOKIE_RELAY_PROVIDER_ID);
  if (existing) {
    existing.credential = { type: "api_key", key: jwt };
    if (!existing.model_id) existing.model_id = AIMING_COOKIE_RELAY_MODEL_ID;
    saveProviderStore(store);
    return existing.id;
  }
  const entry: StoredProviderProfile = {
    id: store.next_id,
    kind: "builtin",
    name: AIMING_COOKIE_RELAY_PROVIDER_NAME_FALLBACK,
    provider_id: AIMING_COOKIE_RELAY_PROVIDER_ID,
    model_id: AIMING_COOKIE_RELAY_MODEL_ID,
    credential: { type: "api_key", key: jwt },
  };
  store.profiles.push(entry);
  store.next_id = Math.max(store.next_id, entry.id + 1);
  if (store.active_id === null) store.active_id = entry.id;
  saveProviderStore(store);
  return entry.id;
}

/** Clear the relay profile credential; returns the fallback profile after sign-out (auto-switches to BYOK if available). */
export function clearMemberJwt(): { relay_id: number | null; fallback_profile_id: number | null } {
  const store = loadProviderStore();
  const relay = store.profiles.find((profile) => profile.provider_id === AIMING_COOKIE_RELAY_PROVIDER_ID);
  if (!relay) return { relay_id: null, fallback_profile_id: activeUsableProfileId(store, null) };
  delete relay.credential;
  const fallback = relay.id === store.active_id ? activeUsableProfileId(store, relay.id) : null;
  if (fallback !== null) store.active_id = fallback;
  saveProviderStore(store);
  return { relay_id: relay.id, fallback_profile_id: fallback };
}

/** First non-relay profile still holding a credential (BYOK fallback target); null if none (Coach greyed out). */
function activeUsableProfileId(store: ProviderProfileStore, excludeId: number | null): number | null {
  const candidate = store.profiles.find(
    (profile) => profile.id !== excludeId
      && profile.provider_id !== AIMING_COOKIE_RELAY_PROVIDER_ID
      && profile.credential !== undefined,
  );
  return candidate?.id ?? null;
}

/**
 * Exchange step one (contract §2): create a device_code and save it as the “local pending dc” —
 * the deep-link dc binding check (§3.3-4) relies on this local record.
 */
export async function startMemberLogin(): Promise<
  { ok: true; device_code: string; login_url: string; expires_in: number } | { ok: false; message: string }
> {
  try {
    const { status, body } = await requestJson("/api/device/start", { method: "POST", body: {} });
    if (status !== 200 || !isRecord(body)
      || typeof body.device_code !== "string" || !body.device_code
      || typeof body.login_url !== "string" || !body.login_url) {
      return { ok: false, message: `Failed to create sign-in session (HTTP ${status})` };
    }
    const state = loadMemberState();
    state.pending = {
      device_code: body.device_code,
      login_url: body.login_url,
      started_at: Date.now(),
    };
    saveMemberState(state);
    return {
      ok: true,
      device_code: body.device_code,
      login_url: body.login_url,
      expires_in: typeof body.expires_in === "number" ? body.expires_in : 600,
    };
  } catch {
    return { ok: false, message: "Cannot reach the account service. Check your network and try again." };
  }
}

/**
 * Exchange step two (contract §2/§3.3): exchange ticket + dc for a JWT.
 *
 * Every rejection path returns a structured code and never throws — missed deep-links, expired tickets,
 * and dc mismatches are routine (§3.3-7); callers always fall back to “fetch /api/me with the local JWT”.
 */
export async function exchangeMemberTicket(input: {
  ticket?: string | null;
  dc?: string | null;
}): Promise<MemberExchangeResult> {
  const ticket = typeof input.ticket === "string" ? input.ticket.trim() : "";
  const dc = typeof input.dc === "string" ? input.dc.trim() : "";
  const state = loadMemberState();
  // §3.3-3: ticket and dc must be paired; only one present → ignore the ticket.
  if (!ticket || !dc) {
    return { ok: false, code: "no_ticket", message: "No usable sign-in ticket." };
  }
  // §3.3-5: the same ticket arriving again (single-instance forwarding/browser retry) is not exchanged again.
  if (state.consumed_tickets.includes(ticket)) {
    // No longer swallowed silently (RC1 fix requirement): leave an observability trace, but never log ticket/dc in plaintext.
    console.warn("[member-auth] drop ticket: already consumed");
    return { ok: false, code: "already_consumed", message: "This sign-in ticket has already been processed." };
  }
  // §3.3-4: dc binding check (prevents session fixation) — no local pending dc, or dc mismatch → discard ticket.
  if (!state.pending || state.pending.device_code !== dc) {
    console.warn(`[member-auth] drop ticket: dc mismatch (pending=${state.pending ? "set" : "none"})`);
    return { ok: false, code: "dc_mismatch", message: "Sign-in ticket does not match the originating device; ignored." };
  }

  let status: number;
  let body: unknown;
  try {
    const result = await requestJson("/api/device/exchange", {
      method: "POST",
      body: { device_code: dc, ticket },
    });
    status = result.status;
    body = result.body;
  } catch {
    return { ok: false, code: "network_error", message: "Cannot reach the account service. Please try again later." };
  }

  if (status !== 200 || !isRecord(body) || typeof body.jwt !== "string" || !body.jwt) {
    // Mark the ticket consumed even on failure: browser 410/401 retries should not keep hitting the server.
    state.consumed_tickets = [...state.consumed_tickets, ticket].slice(-CONSUMED_TICKET_LIMIT);
    if (status === 404) {
      saveMemberState(state);
      return { ok: false, code: "device_code_invalid", message: "Sign-in session not found. Please start sign-in again." };
    }
    if (status === 401) {
      saveMemberState(state);
      return { ok: false, code: "invalid_ticket", message: "Invalid sign-in ticket. Please start sign-in again." };
    }
    if (status === 410) {
      // 410 covers device_code expired/already claimed as well as ticket expired; the copy reflects the action the client
      // can take (go through sign-in again), without distinguishing server-side reasons.
      saveMemberState(state);
      return { ok: false, code: "ticket_expired", message: "Sign-in ticket expired. Please start sign-in again." };
    }
    saveMemberState(state);
    return { ok: false, code: "network_error", message: `Sign-in not completed (HTTP ${status}).` };
  }

  const user = isRecord(body.user) ? body.user : {};
  const jwt = body.jwt;
  storeMemberJwt(jwt);
  // §3.3-5: on successful exchange, clear the local pending dc and record the ticket as consumed.
  const next = loadMemberState();
  next.pending = null;
  next.consumed_tickets = [...next.consumed_tickets, ticket].slice(-CONSUMED_TICKET_LIMIT);
  saveMemberState(next);
  return {
    ok: true,
    jwt,
    user: {
      id: typeof user.id === "string" ? user.id : "",
      email: typeof user.email === "string" ? user.email : "",
      name: typeof user.name === "string" ? user.name : null,
    },
    member: body.member === true,
  };
}

/**
 * Polling fallback (opened for field case 1009): the waiting page periodically queries accounts with the local pending dc (§2 poll endpoint);
 * once claimed → exchange the JWT and store it directly (same persist semantics as a successful exchange: clear pending).
 * Never throws; network failures return `error` so the frontend keeps polling — transient jitter is exactly what this channel rescues.
 */
export async function pollMemberTicket(): Promise<MemberPollResult> {
  const state = loadMemberState();
  if (!state.pending) {
    return { outcome: "stopped", code: "no_pending", message: "No sign-in in progress. Please start again." };
  }
  let status: number;
  let body: unknown;
  try {
    ({ status, body } = await requestJson("/api/device/poll", {
      method: "POST",
      body: { device_code: state.pending.device_code },
    }));
  } catch {
    return { outcome: "error", code: "network_error", message: "Account service is temporarily unreachable; will keep retrying." };
  }

  if (status === 200 && isRecord(body) && body.status === "pending") {
    return { outcome: "pending" };
  }
  if (status === 200 && isRecord(body) && typeof body.jwt === "string" && body.jwt) {
    const user = isRecord(body.user) ? body.user : {};
    storeMemberJwt(body.jwt);
    const next = loadMemberState();
    next.pending = null;
    saveMemberState(next);
    return {
      outcome: "done",
      jwt: body.jwt,
      user: {
        id: typeof user.id === "string" ? user.id : "",
        email: typeof user.email === "string" ? user.email : "",
        name: typeof user.name === "string" ? user.name : null,
      },
      member: body.member === true,
    };
  }
  if (status === 404) {
    // Row deleted: most likely the deep link was already consumed elsewhere (or the dc never existed). The frontend re-checks via /api/me.
    // 1018: clear the local pending on terminal state — with the global polling fallback always running, an uncleared dead dc would make every poll
    // hit the server over the network (404/410 will never yield a different result); once cleared, polling short-circuits locally to no_pending.
    clearStalePending();
    return { outcome: "stopped", code: "device_code_invalid", message: "Login session is no longer valid. Please start the login again." };
  }
  if (status === 410) {
    clearStalePending();
    return { outcome: "stopped", code: "ticket_expired", message: "Login has expired. Please start the login again." };
  }
  return { outcome: "error", code: "network_error", message: `Login query failed (HTTP ${status}); will keep retrying.` };
}

/** After a terminal poll result (404/410), clear the locally pending dc: this login flow is dead, and keeping it only makes polling keep hitting the network. */
function clearStalePending(): void {
  const next = loadMemberState();
  if (!next.pending) return;
  next.pending = null;
  saveMemberState(next);
}

/** `/api/me` (contract §7.1-8): the single source of truth for membership status. 401 → silently degrade to logged out. */
export async function fetchMemberMe(): Promise<
  { ok: true; me: MemberMe } | { ok: false; code: "unauthorized" | "unavailable"; message: string }
> {
  const fixture = fixtureMe();
  if (fixture) return { ok: true, me: fixture };
  const jwt = storedMemberJwt();
  if (!jwt) return { ok: false, code: "unauthorized", message: "Not signed in to Aiming Cookie." };
  let status: number;
  let body: unknown;
  try {
    const result = await requestJson("/api/me", { method: "GET", headers: { Authorization: `Bearer ${jwt}` } });
    status = result.status;
    body = result.body;
  } catch {
    return { ok: false, code: "unavailable", message: "Cannot reach the account service. Please try again later." };
  }
  if (status === 401) return { ok: false, code: "unauthorized", message: "Login session has expired." };
  if (status !== 200 || !isRecord(body)) {
    return { ok: false, code: "unavailable", message: `Membership status is temporarily unavailable (HTTP ${status}).` };
  }
  const poolsRaw = isRecord(body.pools) ? body.pools : {};
  const pool = (value: unknown): MemberMe["pools"]["sub"] => {
    if (!isRecord(value)) return null;
    const remaining = typeof value.remaining === "number" ? value.remaining : 0;
    const grant = typeof value.grant === "number" ? value.grant : 0;
    const pct = typeof value.pct === "number" ? value.pct : 0;
    return { remaining, grant, pct };
  };
  const user = isRecord(body.user) ? body.user : {};
  const plan = body.plan === "standard" || body.plan === "plus" ? body.plan : null;
  const statusValue = body.status === "active" || body.status === "canceled" || body.status === "expired"
    || body.status === "refunded" || body.status === "none"
    ? body.status
    : "none";
  const trialRaw = isRecord(body.trial) ? body.trial : null;
  const trial = trialRaw && trialRaw.active === true
    && typeof trialRaw.analyses_remaining === "number"
    && typeof trialRaw.questions_remaining === "number"
    ? {
        active: true,
        analyses_remaining: trialRaw.analyses_remaining,
        questions_remaining: trialRaw.questions_remaining,
        verified_at: typeof trialRaw.verified_at === "string" ? trialRaw.verified_at : null,
        // In-flight trial provisioning order (trial-provision-race §3.4): lenient passthrough — non-boolean =>
        // undefined (when the field is missing, fail open and do not inject; the frontend already tolerates undefined).
        provisioning: trialRaw.provisioning === true ? true : trialRaw.provisioning === false ? false : undefined,
      }
    : null;
  return {
    ok: true,
    me: {
      user: {
        id: typeof user.id === "string" ? user.id : "",
        email: typeof user.email === "string" ? user.email : "",
        name: typeof user.name === "string" ? user.name : null,
      },
      member: body.member === true,
      plan,
      status: statusValue,
      cancel_at_period_end: body.cancel_at_period_end === true,
      period_start: typeof body.period_start === "string" ? body.period_start : null,
      period_end: typeof body.period_end === "string" ? body.period_end : null,
      dunning: body.dunning === true,
      pools: { sub: pool(poolsRaw.sub), boost: pool(poolsRaw.boost) },
      current_pool: body.current_pool === "sub" || body.current_pool === "boost" ? body.current_pool : null,
      boost_buyable: body.boost_buyable === true,
      server_time: typeof body.server_time === "string" ? body.server_time : new Date().toISOString(),
      trial,
    },
  };
}

/**
 * `/api/trial-events` (contract §7.1-15): verification gate count reporting. Idempotency and the deduction floor are both server-side;
 * the client only cares about delivery. Failures fall back to the frontend pending re-report, so no retry here.
 */
export async function reportTrialEvent(
  type: "analysis_done" | "question_answered",
): Promise<
  { ok: true } | { ok: false; code: "unauthorized" | "bad_request" | "unavailable"; message: string }
> {
  const jwt = storedMemberJwt();
  if (!jwt) return { ok: false, code: "unauthorized", message: "Not signed in to Aiming Cookie." };
  let status: number;
  try {
    const result = await requestJson("/api/trial-events", {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}` },
      body: { type },
    });
    status = result.status;
  } catch {
    return { ok: false, code: "unavailable", message: "Cannot connect to the account service." };
  }
  if (status === 401) return { ok: false, code: "unauthorized", message: "Login session has expired." };
  if (status === 400) return { ok: false, code: "bad_request", message: "Invalid event type." };
  if (status !== 200) return { ok: false, code: "unavailable", message: `Report failed (HTTP ${status}).` };
  return { ok: true };
}

/**
 * Connectivity test (contract §3.2 trigger 1 final step / §2 gateway): call the gateway `/v1/models` with the JWT.
 * 401 → JWT invalid (prompt re-login); any other non-2xx → connection failed (①b state 3, account and subscription unaffected).
 */
export async function testMemberConnection(): Promise<
  { ok: true } | { ok: false; code: "unauthorized" | "unreachable"; message: string }
> {
  if (fixtureMe()) return { ok: true };
  const jwt = storedMemberJwt();
  if (!jwt) return { ok: false, code: "unauthorized", message: "No usable login credentials." };
  try {
    // The gateway connectivity test must hit the membership gateway (the JWT is issued by the gateway). Cannot use relayBaseUrl():
    // packaged builds use --define to inline process.env.AC_RELAY_BASE_URL as the relay's direct address,
    // and a gateway JWT sent to the relay always gets 401 → constant false “credentials invalid” reports (same family of pitfall as 0928 usage-reporter).
    const gatewayBase = (process.env.AC_MEMBER_GATEWAY_BASE_URL ?? MEMBER_GATEWAY_BASE_URL).replace(/\/+$/, "");
    const { status } = await requestJson("/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${jwt}` },
      baseUrl: gatewayBase,
    });
    if (status === 401) return { ok: false, code: "unauthorized", message: "Login credentials are no longer valid. Please sign in again." };
    if (status < 200 || status >= 300) {
      return { ok: false, code: "unreachable", message: `Connection test failed (HTTP ${status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, code: "unreachable", message: "Network error or service temporarily unavailable." };
  }
}

/** Sign out (④b): clears only membership credentials; profiles and all other settings are kept. */
export function logoutMember(): { ok: true; fallback_profile_id: number | null; relay_profile_id: number | null } {
  const result = clearMemberJwt();
  return { ok: true, fallback_profile_id: result.fallback_profile_id, relay_profile_id: result.relay_id };
}

/** For tests/diagnostics: the currently active profile id. */
export function activeProfileId(): number | null {
  const store = loadProviderStore();
  return store.active_id !== null && findStoredProfile(store, store.active_id) ? store.active_id : null;
}
