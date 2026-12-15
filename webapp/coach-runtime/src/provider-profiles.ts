/**
 * Coach sidecar routes for the persisted Provider profiles.
 *
 * `config/provider.json` stores the v2 multi-profile document (see
 * provider-store.ts). `{id}` path segments address one stored profile;
 * collection-level semantics (`/status`, `/model` without a `profile_id`)
 * fall back to the active profile, which is also what Coach turns resolve
 * against. Model and connection semantics reuse the Pi-backed
 * provider-profile.ts helpers.
 */

import http from "node:http";

import {
  PROVIDER_MODEL_SWITCH_SCHEMA,
  isRecord,
  type CoachReasoningEffort,
  type CoachRuntimeProviderProfile,
  type CustomProviderModel,
  type ProviderCredential,
  type ProviderProfileStatusResponse,
} from "./contracts.ts";
import {
  getProviderProfileStatus,
  parseProviderProfile,
  probeProviderConnection,
  ProviderProfileError,
  testProviderConnection,
} from "./provider-profile.ts";
import {
  AIMING_COOKIE_RELAY_PROVIDER_ID,
  fetchCustomProviderModels,
  projectCustomModelReasoning,
  resolveProviderModel,
} from "./provider-models.ts";
import {
  activeProfileId,
  exchangeMemberTicket,
  fetchMemberMe,
  logoutMember,
  pollMemberTicket,
  relayProfileId,
  reportTrialEvent,
  startMemberLogin,
  testMemberConnection,
} from "./member-auth.ts";
import {
  deleteProfileById,
  findStoredProfile,
  loadProviderStore,
  saveProviderStore,
  setActiveProfileId,
  type ProviderProfileStore,
  type StoredProviderProfile,
} from "./provider-store.ts";
import {
  ProviderAuthOperationManager,
  ProviderAuthRequestError,
} from "./provider-auth.ts";

export { DEFAULT_PROFILE_ID } from "./provider-store.ts";

export type ProviderProfileView = {
  id: number;
  name: string;
  provider_id: string;
  kind: "builtin" | "custom_openai_compatible" | "custom_anthropic_compatible";
  base_url: string | null;
  model_id: string;
  reasoning_effort: CoachReasoningEffort | null;
  context_window: number | null;
  max_tokens: number | null;
  /** Model discovery cache (decided by Diandian 0912): custom profiles only; null = never discovered. */
  discovered_models: CustomProviderModel[] | null;
  is_default: boolean;
  configured: boolean;
  credential_configured: boolean;
  has_api_key: boolean;
  status: ProviderProfileStatusResponse["status"];
  created_at: string | null;
  updated_at: string | null;
};

export type ProviderProfileStatusView = {
  profile_id: number | null;
  configured: boolean;
  status: ProviderProfileStatusResponse["status"];
  message: string;
};

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        resolve(raw.trim() ? JSON.parse(raw) : null);
      } catch {
        reject(new Error("request body is not valid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function writeJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    // ACAO is set uniformly by the sidecar-server entry via the Origin allowlist; do not return * here.
    "Access-Control-Allow-Headers": "content-type,x-user-id",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function writeProfileError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof ProviderAuthRequestError) {
    writeJson(res, error.statusCode, { detail: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : "Provider profile operation failed";
  writeJson(res, error instanceof ProviderProfileError ? 400 : 500, { detail: message });
}

function configuredFromStatus(status: ProviderProfileStatusResponse): boolean {
  return (
    status.ok
    && (status.status === "ready"
      || status.status === "auth_expired"
      || status.status === "model_unavailable"
      || status.status === "connection_failed")
  );
}

/**
 * Built-in profile model names must be in the current catalog (C2 jailbreak hole closed, 2026-10-01): /model switch route
 * has always validated via resolveProviderModel, but create/PUT full-profile writes did not — an official
 * profile could be written with any off-list model name, and once persisted it was a dead end with unknown_model. Custom profiles with BYOK
 * free-form names are a designed capability and are not validated. Only checks catalog hits, never touches credentials (key-free dry run).
 * Returns null = pass; otherwise a 400 detail ready to send.
 */
async function builtinModelWhitelistViolation(
  profile: CoachRuntimeProviderProfile,
): Promise<string | null> {
  if (profile.kind !== "builtin") return null;
  try {
    await resolveProviderModel(profile);
    return null;
  } catch (error) {
    if (
      error instanceof ProviderProfileError
      && (error.code === "unknown_model" || error.code === "unknown_provider")
    ) {
      return "The selected model is unavailable. Choose a model from the current Provider catalog";
    }
    throw error;
  }
}

function statusMessage(status: ProviderProfileStatusResponse): string {
  if (status.status === "ready") return "Provider connected successfully";
  if (status.status === "auth_expired") return "Provider OAuth credential has expired";
  if (status.status === "needs_reauth") return "Provider credential needs re-authentication";
  if (status.status === "model_unavailable") return "The current Provider model is unavailable. Please choose another";
  if (status.error?.message) return status.error.message;
  if (status.status === "connection_failed") return "Provider connection test failed. Check your settings and try again";
  return "Coach Provider is not ready yet";
}

function projectStatus(
  result: ProviderProfileStatusResponse,
  profileId: number | null,
): ProviderProfileStatusView {
  return {
    profile_id: profileId,
    configured: configuredFromStatus(result),
    status: result.status,
    message: statusMessage(result),
  };
}

function customFields(profile: CoachRuntimeProviderProfile): {
  base_url: string | null;
  context_window: number | null;
  max_tokens: number | null;
  provider_name: string;
} {
  if (profile.kind === "builtin") {
    // Display name: user-given name first; legacy profiles (no name) fall back to provider_id.
    return { base_url: null, context_window: null, max_tokens: null, provider_name: profile.name ?? profile.provider_id };
  }
  return {
    base_url: profile.base_url,
    context_window: profile.context_window ?? null,
    max_tokens: profile.max_tokens ?? null,
    provider_name: profile.provider_name,
  };
}

async function projectProfile(
  entry: StoredProviderProfile,
  isDefault: boolean,
): Promise<ProviderProfileView> {
  const status = await getProviderProfileStatus(entry);
  const fields = customFields(entry);
  const credential = entry.credential;
  return {
    id: entry.id,
    name: fields.provider_name,
    provider_id: entry.provider_id,
    kind: entry.kind,
    base_url: fields.base_url,
    model_id: entry.model_id,
    reasoning_effort: entry.reasoning_effort ?? null,
    context_window: fields.context_window,
    max_tokens: fields.max_tokens,
    // Model discovery cache (decided by Diandian 0912): settings detail page shows it directly without clicking “Fetch models”.
    discovered_models: (entry.kind === "custom_openai_compatible" || entry.kind === "custom_anthropic_compatible")
      ? entry.discovered_models ?? null
      : null,
    is_default: isDefault,
    configured: configuredFromStatus(status),
    credential_configured: credential !== undefined,
    has_api_key: credential?.type === "api_key" && typeof credential.key === "string" && credential.key.length > 0,
    status: status.status,
    created_at: null,
    updated_at: null,
  };
}

function isActiveProfile(store: ProviderProfileStore, entry: StoredProviderProfile): boolean {
  return store.active_id === entry.id;
}

function activeStoredProfile(store: ProviderProfileStore): StoredProviderProfile | undefined {
  return store.active_id !== null ? findStoredProfile(store, store.active_id) : undefined;
}

function numericRouteId(id: string): number | null {
  const parsed = Number(id);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function routeStoredProfile(store: ProviderProfileStore, id: string): StoredProviderProfile | undefined {
  const numericId = numericRouteId(id);
  return numericId !== null ? findStoredProfile(store, numericId) : undefined;
}

/** Replace the stored entry with `id`, keeping its id and list position. */
function replaceStoredProfile(
  store: ProviderProfileStore,
  id: number,
  profile: CoachRuntimeProviderProfile,
): StoredProviderProfile {
  const updated: StoredProviderProfile = { id, ...profile };
  store.profiles = store.profiles.map((entry) => (entry.id === id ? updated : entry));
  return updated;
}

/** Translate the frontend create/update body into a validated Coach profile. */
function coachProfileFromCreate(raw: unknown): CoachRuntimeProviderProfile {
  if (!isRecord(raw)) {
    throw new ProviderProfileError("invalid_profile", "provider profile must be a JSON object");
  }
  if (raw.kind === "builtin") {
    return parseProviderProfile({
      kind: "builtin",
      // Built-in profiles also persist the user display name (decided by Diandian 0911 #10): missing/blank counts as unnamed,
      // projection falls back to provider_id; non-strings are left to parseProviderProfile for a uniform 400.
      ...(typeof raw.name === "string" && raw.name.trim() ? { name: raw.name.trim() } : {}),
      provider_id: typeof raw.provider_id === "string" ? raw.provider_id : "",
      model_id: typeof raw.model_id === "string" ? raw.model_id : "",
      // reasoning_effort missing/null is treated as unset; invalid values are left to
      // parseProviderProfile enum validation for a uniform 400.
      ...(raw.reasoning_effort === undefined || raw.reasoning_effort === null
        ? {}
        : { reasoning_effort: raw.reasoning_effort }),
      ...(typeof raw.api_key === "string" && raw.api_key.trim() ? { api_key: raw.api_key.trim() } : {}),
    });
  }
  if (raw.kind === "custom_openai_compatible" || raw.kind === "custom_anthropic_compatible") {
    return parseProviderProfile({
      kind: raw.kind,
      // The HTTP create contract uses `name` (frontend ProviderProfileCreate);
      // the runtime profile shape uses `provider_name`.
      provider_name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Custom Provider",
      provider_id: typeof raw.provider_id === "string" && raw.provider_id.trim() ? raw.provider_id.trim() : undefined,
      base_url: typeof raw.base_url === "string" ? raw.base_url : "",
      model_id: typeof raw.model_id === "string" ? raw.model_id : "",
      ...(raw.reasoning_effort === undefined || raw.reasoning_effort === null
        ? {}
        : { reasoning_effort: raw.reasoning_effort }),
      context_window: typeof raw.context_window === "number" ? raw.context_window : undefined,
      max_tokens: typeof raw.max_tokens === "number" ? raw.max_tokens : undefined,
      // Model discovery cache (decided by Diandian 0912): overwrite only if present in the request body; otherwise the caller
      // merges with the stored cache (prevents full-profile updates like rename/URL change from silently wiping the cached list).
      ...(Array.isArray(raw.discovered_models)
        ? {
            discovered_models: (raw.discovered_models as unknown[]).filter(isRecord).map((item) => ({
              model_id: typeof item.model_id === "string" ? item.model_id : "",
              context_window: typeof item.context_window === "number" ? item.context_window : null,
              max_tokens: typeof item.max_tokens === "number" ? item.max_tokens : null,
            })).filter((item) => item.model_id),
          }
        : {}),
      api_key: typeof raw.api_key === "string" ? raw.api_key : "",
    });
  }
  throw new ProviderProfileError("invalid_profile", "model.kind must select a supported provider profile kind");
}

function profileWithApiKey(profile: CoachRuntimeProviderProfile, apiKey: string): CoachRuntimeProviderProfile {
  const key = apiKey.trim();
  if (!key) throw new ProviderProfileError("invalid_profile", "api_key must not be blank");
  if (profile.kind === "builtin") {
    return parseProviderProfile({
      kind: "builtin",
      ...(profile.name !== undefined ? { name: profile.name } : {}),
      provider_id: profile.provider_id,
      model_id: profile.model_id,
      ...(profile.reasoning_effort !== undefined ? { reasoning_effort: profile.reasoning_effort } : {}),
      api_key: key,
    });
  }
  return parseProviderProfile({
    kind: profile.kind,
    provider_id: profile.provider_id,
    provider_name: profile.provider_name,
    base_url: profile.base_url,
    model_id: profile.model_id,
    ...(profile.reasoning_effort !== undefined ? { reasoning_effort: profile.reasoning_effort } : {}),
    context_window: profile.context_window,
    max_tokens: profile.max_tokens,
    api_key: key,
  });
}

function profileWithoutCredential(profile: CoachRuntimeProviderProfile): CoachRuntimeProviderProfile {
  if (profile.kind === "builtin") {
    return {
      kind: "builtin",
      ...(profile.name !== undefined ? { name: profile.name } : {}),
      provider_id: profile.provider_id,
      model_id: profile.model_id,
      ...(profile.reasoning_effort !== undefined ? { reasoning_effort: profile.reasoning_effort } : {}),
    };
  }
  return {
    kind: profile.kind,
    provider_id: profile.provider_id,
    provider_name: profile.provider_name,
    base_url: profile.base_url,
    model_id: profile.model_id,
    ...(profile.reasoning_effort !== undefined ? { reasoning_effort: profile.reasoning_effort } : {}),
    context_window: profile.context_window,
    max_tokens: profile.max_tokens,
  };
}

function profileWithCredential(
  profile: CoachRuntimeProviderProfile,
  credential: ProviderCredential,
): CoachRuntimeProviderProfile {
  if (profile.kind === "builtin") {
    return parseProviderProfile({
      kind: "builtin",
      ...(profile.name !== undefined ? { name: profile.name } : {}),
      provider_id: profile.provider_id,
      model_id: profile.model_id,
      ...(profile.reasoning_effort !== undefined ? { reasoning_effort: profile.reasoning_effort } : {}),
      credential,
    });
  }
  return parseProviderProfile({
    kind: profile.kind,
    provider_id: profile.provider_id,
    provider_name: profile.provider_name,
    base_url: profile.base_url,
    model_id: profile.model_id,
    ...(profile.reasoning_effort !== undefined ? { reasoning_effort: profile.reasoning_effort } : {}),
    context_window: profile.context_window,
    max_tokens: profile.max_tokens,
    credential,
  });
}

function profileIdAction(pathname: string):
  | { id: string; action: "root" | "default" | "test" | "api-key" | "credential" | "authorize" | "take-result" }
  | null {
  const match = /^\/v1\/provider-profiles\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/.exec(pathname);
  if (!match) return null;
  const id = decodeURIComponent(match[1]);
  const sub = match[2];
  const sub2 = match[3];
  if (!sub) return { id, action: "root" };
  if (sub === "default") return { id, action: "default" };
  if (sub === "test") return { id, action: "test" };
  if (sub === "auth" && sub2 === "api-key") return { id, action: "api-key" };
  if (sub === "auth" && sub2 === "credential") return { id, action: "credential" };
  if (sub === "auth" && sub2 === "authorize") return { id, action: "authorize" };
  if (sub === "auth" && sub2 === "take-result") return { id, action: "take-result" };
  return null;
}

export async function handleProviderProfileRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  authOperations: ProviderAuthOperationManager,
): Promise<boolean> {
  const pathname = url.pathname;
  if (!pathname.startsWith("/v1/provider-profiles")) return false;

  // Collection and default-status routes take precedence over {id} routes.
  if (req.method === "GET" && pathname === "/v1/provider-profiles/status") {
    try {
      const store = loadProviderStore();
      const entry = activeStoredProfile(store);
      if (!entry) {
        writeJson(res, 200, projectStatus(
          { schema_version: "coach_provider_profile_status.v1", ok: false, status: "unconfigured", profile: null, model: null, credential_source: null, error: null },
          null,
        ));
        return true;
      }
      writeJson(res, 200, projectStatus(await getProviderProfileStatus(entry), entry.id));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  // ── Aiming Cookie membership profile (WP-C, contract §2/§3/§7.1-8) ─────────────────────────
  // The three-step ticket exchange and membership state live entirely in the sidecar: the JWT only goes into the provider profile credential store,
  // the frontend gets structured state and never touches the plaintext JWT (② chip / ②c user center data source).

  /** Start device_code: returns login_url for Tauri to open in the system browser. */
  if (req.method === "POST" && pathname === "/v1/provider-profiles/member/login/start") {
    try {
      const result = await startMemberLogin();
      writeJson(res, result.ok ? 200 : 502, result);
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  /** Deep link arrives: exchange ticket + dc for JWT + connectivity test. All rejections are 200 + structured code. */
  if (req.method === "POST" && pathname === "/v1/provider-profiles/member/exchange") {
    try {
      const body = await readJsonBody(req);
      const exchange = await exchangeMemberTicket({
        ticket: isRecord(body) && typeof body.ticket === "string" ? body.ticket : null,
        dc: isRecord(body) && typeof body.dc === "string" ? body.dc : null,
      });
      if (!exchange.ok) {
        // The failed branch is not an error: the caller downgrades to the “no ticket” path (§3.2 trigger 2).
        writeJson(res, 200, { ok: false, code: exchange.code, message: exchange.message });
        return true;
      }
      // On exchange success the JWT has already been written to the relay profile credentials by member-auth (§3.2 trigger 1 step 7),
      // so run the connectivity test right after, reporting “login + subscription + connectivity” to the wizard in one go.
      const connection = await testMemberConnection();
      writeJson(res, 200, {
        ok: true,
        user: exchange.user,
        member: exchange.member,
        profile_id: relayProfileId(),
        connection_ok: connection.ok,
        connection_code: connection.ok ? null : connection.code,
        connection_message: connection.ok ? null : connection.message,
      });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  /** Polling fallback (1009 field case): when the browser swallows the deep link, the waiting page periodically asks whether dc has been claimed.
   *  done has the same shape as exchange success (with connectivity test); pending/stopped/error are all 200 + outcome. */
  if (req.method === "POST" && pathname === "/v1/provider-profiles/member/poll") {
    try {
      const result = await pollMemberTicket();
      if (result.outcome !== "done") {
        writeJson(res, 200, result);
        return true;
      }
      const connection = await testMemberConnection();
      writeJson(res, 200, {
        outcome: "done",
        ok: true,
        user: result.user,
        member: result.member,
        connection_ok: connection.ok,
        connection_code: connection.ok ? null : connection.code,
        connection_message: connection.ok ? null : connection.message,
      });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  /** Membership status (sole data source for ②/②c/④/⑨); not logged in → 200 + logged_in:false. */
  if (req.method === "GET" && pathname === "/v1/provider-profiles/member/me") {
    try {
      const result = await fetchMemberMe();
      if (!result.ok) {
        writeJson(res, 200, {
          ok: false,
          logged_in: result.code !== "unauthorized",
          code: result.code,
          message: result.message,
        });
        return true;
      }
      writeJson(res, 200, {
        ok: true,
        logged_in: true,
        profile_id: relayProfileId(),
        active_profile_id: activeProfileId(),
        me: result.me,
      });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  /** Connectivity test / ①b state 2 direct fast path: hit the gateway with the stored JWT. */
  if (req.method === "POST" && pathname === "/v1/provider-profiles/member/test") {
    try {
      const result = await testMemberConnection();
      writeJson(res, 200, result);
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  /** Verification gate count reporting (sidecar proxy for contract §7.1-15): body {type} → accounts /api/trial-events. */
  if (req.method === "POST" && pathname === "/v1/provider-profiles/member/trial-events") {
    try {
      const body = await readJsonBody(req);
      const type = isRecord(body) ? body.type : null;
      if (type !== "analysis_done" && type !== "question_answered") {
        writeJson(res, 200, { ok: false, code: "bad_request", message: "Invalid event type." });
        return true;
      }
      const result = await reportTrialEvent(type);
      if (!result.ok) {
        writeJson(res, 200, { ok: false, code: result.code, message: result.message });
        return true;
      }
      writeJson(res, 200, { ok: true });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  /** Log out (④b): clears only membership credentials; switches to BYOK if present, otherwise Coach is grayed out. */
  if (req.method === "POST" && pathname === "/v1/provider-profiles/member/logout") {
    try {
      const result = logoutMember();
      writeJson(res, 200, { ok: true, ...result, active_profile_id: activeProfileId() });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/v1/provider-profiles/custom/models") {
    try {
      const body = await readJsonBody(req);
      // Stored-profile mode (decided by Diandian 09-08: the Coach model menu works for custom profiles too):
      // the key never leaves the sidecar; discover in place using the profile's stored credentials; protocol inferred from profile kind.
      if (isRecord(body) && body.protocol === undefined && body.base_url === undefined) {
        const profileIdRaw = body.profile_id;
        if (typeof profileIdRaw !== "number" || !Number.isSafeInteger(profileIdRaw) || profileIdRaw <= 0) {
          writeJson(res, 400, { detail: "profile_id must be a positive integer" });
          return true;
        }
        const store = loadProviderStore();
        const entry = findStoredProfile(store, profileIdRaw);
        if (!entry) {
          writeJson(res, 404, { detail: "Provider profile does not exist" });
          return true;
        }
        if (entry.kind !== "custom_openai_compatible" && entry.kind !== "custom_anthropic_compatible") {
          writeJson(res, 400, { detail: "Only custom Providers support model discovery" });
          return true;
        }
        const apiKey = entry.credential?.type === "api_key" && typeof entry.credential.key === "string"
          ? entry.credential.key
          : null;
        if (!apiKey) {
          writeJson(res, 400, { detail: "This Provider has no saved API Key yet" });
          return true;
        }
        const protocol = entry.kind === "custom_anthropic_compatible" ? "anthropic-messages" : "openai-completions";
        // Reasoning metadata projection (1003 fix): effort menu visibility depends on it, same source as runtime.
        const models = await projectCustomModelReasoning(
          await fetchCustomProviderModels(protocol, entry.base_url, apiKey),
        );
        // Decided by Diandian 0912: cache a copy of discovery results so the detail page shows them without clicking “Fetch models”;
        // Later "Fetch models" actions only update this saved list.
        entry.discovered_models = models;
        saveProviderStore(store);
        writeJson(res, 200, { models });
        return true;
      }
      if (!isRecord(body)
        || (body.protocol !== "openai-completions" && body.protocol !== "anthropic-messages")
        || typeof body.base_url !== "string"
        || typeof body.api_key !== "string") {
        writeJson(res, 400, { detail: "custom model discovery input is invalid" });
        return true;
      }
      const models = await projectCustomModelReasoning(
        await fetchCustomProviderModels(body.protocol, body.base_url, body.api_key),
      );
      writeJson(res, 200, { models });
    } catch (error) {
      writeJson(res, 502, { detail: "Could not read the model list for this provider" });
    }
    return true;
  }

  // Raycast-style verify-then-save: for a "complete candidate profile not yet persisted", run the same
  // connectivity/credential checks as /{id}/test. Read-only dry run — no branch touches the
  // provider store; the response reuses the existing status projection (profile_id is always null).
  if (req.method === "POST" && pathname === "/v1/provider-profiles/test") {
    try {
      const body = await readJsonBody(req);
      // Model-free connectivity probe (Diandian 0911 two-step wizard): when the candidate profile has no model selected yet,
      // only verify provider existence, credentials and endpoint reachability; once a model is selected, run the full dry run.
      if (isRecord(body) && !(typeof body.model_id === "string" && body.model_id.trim())) {
        writeJson(res, 200, projectStatus(await probeProviderConnection(body), null));
        return true;
      }
      const profile = coachProfileFromCreate(body);
      writeJson(res, 200, projectStatus(await testProviderConnection(profile), null));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (req.method === "GET" && pathname === "/v1/provider-profiles") {
    try {
      const store = loadProviderStore();
      const views = await Promise.all(
        store.profiles.map((entry) => projectProfile(entry, isActiveProfile(store, entry))),
      );
      writeJson(res, 200, { profiles: views });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/v1/provider-profiles") {
    try {
      const body = await readJsonBody(req);
      const profile = coachProfileFromCreate(body);
      const whitelistViolation = await builtinModelWhitelistViolation(profile);
      if (whitelistViolation !== null) {
        writeJson(res, 400, { detail: whitelistViolation });
        return true;
      }
      // Upsert: a body id addressing an existing profile updates that profile;
      // anything else appends a new one. Other stored profiles are untouched,
      // and appending never changes the active profile unless none is set.
      const requestedId = isRecord(body)
        && typeof body.id === "number"
        && Number.isSafeInteger(body.id)
        && body.id > 0
        ? body.id
        : null;
      const store = loadProviderStore();
      const existing = requestedId !== null ? findStoredProfile(store, requestedId) : undefined;
      if (existing) {
        // When a full-profile upsert carries no saved model list, keep the stored list (same retention rule as PUT).
        const mergedProfile: CoachRuntimeProviderProfile
          = !Array.isArray((profile as { discovered_models?: unknown }).discovered_models)
            && (existing.kind === "custom_openai_compatible" || existing.kind === "custom_anthropic_compatible")
            && existing.discovered_models
            ? { ...profile, discovered_models: existing.discovered_models }
            : profile;
        const updated = replaceStoredProfile(store, existing.id, mergedProfile);
        saveProviderStore(store);
        writeJson(res, 200, await projectProfile(updated, isActiveProfile(store, updated)));
        return true;
      }
      const entry: StoredProviderProfile = { id: requestedId ?? store.next_id, ...profile };
      store.profiles.push(entry);
      store.next_id = Math.max(store.next_id, entry.id + 1);
      if (store.active_id === null) store.active_id = entry.id;
      saveProviderStore(store);
      writeJson(res, 201, await projectProfile(entry, isActiveProfile(store, entry)));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/v1/provider-profiles/model") {
    try {
      const body = await readJsonBody(req);
      if (!isRecord(body)
        || body.schema_version !== PROVIDER_MODEL_SWITCH_SCHEMA
        || typeof body.model_id !== "string"
        || !body.model_id.trim()) {
        writeJson(res, 400, { detail: "model switch body must include schema_version and a non-empty model_id" });
        return true;
      }
      // reasoning_effort is a profile-level knob: omitted = keep the stored value (switching models keeps the effort),
      // null = reset to "unset", anything else must be one of the five enum levels. Same gating as model_id,
      // persisted together, takes effect on the next reply.
      const effortRaw = body.reasoning_effort;
      if (effortRaw !== undefined && effortRaw !== null
        && effortRaw !== "minimal" && effortRaw !== "low"
        && effortRaw !== "medium" && effortRaw !== "high" && effortRaw !== "off") {
        writeJson(res, 400, { detail: "reasoning_effort must be minimal|low|medium|high|off or null when supplied" });
        return true;
      }
      // `profile_id` scopes the switch to one stored profile; without it the
      // active profile (the one Coach turns use) is switched.
      const profileIdRaw = body.profile_id;
      const requestedProfileId = profileIdRaw === undefined
        ? undefined
        : typeof profileIdRaw === "number" && Number.isSafeInteger(profileIdRaw) && profileIdRaw > 0
          ? profileIdRaw
          : null;
      if (requestedProfileId === null) {
        writeJson(res, 400, { detail: "profile_id must be a positive integer when supplied" });
        return true;
      }
      const store = loadProviderStore();
      const entry = requestedProfileId !== undefined
        ? findStoredProfile(store, requestedProfileId)
        : activeStoredProfile(store);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      // Switch within the current Provider: provider_id and credential are
      // preserved; only model_id changes.
      const updated = { ...entry, model_id: body.model_id.trim() };
      if (effortRaw === null) {
        delete updated.reasoning_effort;
      } else if (effortRaw !== undefined) {
        updated.reasoning_effort = effortRaw;
      }
      // Reject a model that cannot resolve (builtin: must exist in the pinned
      // catalog; custom: must still construct a resolvable provider) before
      // writing, so the UI capability stays consistent with what is persisted.
      try {
        await resolveProviderModel(updated);
      } catch (error) {
        if (error instanceof ProviderProfileError) {
          // Only suggest switching models when the model/provider is not in the catalog; profile state or
          // credential problems pass the underlying reason through, so users are not misled into trying models one by one.
          if (error.code === "unknown_model" || error.code === "unknown_provider") {
            writeJson(res, 400, { detail: "The selected model is unavailable. Choose a model from the current Provider catalog" });
          } else {
            writeJson(res, 400, { detail: error.message });
          }
          return true;
        }
        throw error;
      }
      replaceStoredProfile(store, entry.id, updated);
      saveProviderStore(store);
      writeJson(res, 200, await getProviderProfileStatus(updated));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  const route = profileIdAction(pathname);
  if (!route) return false;

  if (route.action === "root" && req.method === "GET") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      writeJson(res, 200, await projectProfile(entry, isActiveProfile(store, entry)));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "root" && req.method === "PUT") {
    try {
      const body = await readJsonBody(req);
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      // PUT is a full-profile update, but when the body carries no new credential (no api_key field or blank) we must
      // keep the original stored credential: OnboardingFlow re-running the connect step prefills the existing profile
      // without resending the key, and a blind full replace would silently wipe the saved key (seen in 2026-08 internal testing).
      // Explicit key changes send a body with api_key; clearing credentials goes through DELETE auth/credential.
      // OAuth credentials have no key to backfill, so reattach the object directly.
      const suppliesApiKey = isRecord(body)
        && typeof body.api_key === "string"
        && body.api_key.trim().length > 0;
      // PUT is a full-profile update: when the body carries no name, keep the stored built-in display name, so that
      // full updates outside the rename flow do not silently reset the user's name to provider_id (same rule as credential retention).
      const suppliesName = isRecord(body)
        && typeof body.name === "string"
        && body.name.trim().length > 0;
      const requestBody: unknown = !suppliesName && entry.kind === "builtin" && entry.name
        ? { ...(isRecord(body) ? body : {}), name: entry.name }
        : body;
      // discovered_models follows the credential retention rule (Diandian 0912 decision): when a full update carries no
      // saved model list, keep the stored list, so renaming/changing the URL does not silently wipe the model list.
      const suppliesDiscoveredModels = isRecord(body) && Array.isArray(body.discovered_models);
      const requestBodyWithModels: unknown = !suppliesDiscoveredModels
        && (entry.kind === "custom_openai_compatible" || entry.kind === "custom_anthropic_compatible")
        && entry.discovered_models
        ? { ...(isRecord(requestBody) ? requestBody : {}), discovered_models: entry.discovered_models }
        : requestBody;
      let profile: CoachRuntimeProviderProfile;
      if (!suppliesApiKey && entry.credential?.type === "api_key") {
        profile = coachProfileFromCreate({
          ...(isRecord(requestBodyWithModels) ? requestBodyWithModels : {}),
          api_key: entry.credential.key,
        });
      } else {
        profile = coachProfileFromCreate(requestBodyWithModels);
        if (!suppliesApiKey && entry.credential) {
          profile = profileWithCredential(profile, entry.credential);
        }
      }
      const whitelistViolation = await builtinModelWhitelistViolation(profile);
      if (whitelistViolation !== null) {
        writeJson(res, 400, { detail: whitelistViolation });
        return true;
      }
      const updated = replaceStoredProfile(store, entry.id, profile);
      saveProviderStore(store);
      writeJson(res, 200, await projectProfile(updated, isActiveProfile(store, updated)));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "root" && req.method === "DELETE") {
    try {
      const numericId = numericRouteId(route.id);
      const store = loadProviderStore();
      const entry = numericId !== null ? findStoredProfile(store, numericId) : undefined;
      if (!entry) {
        writeJson(res, 200, { deleted: false, id: numericId ?? route.id });
        return true;
      }
      // Deleting the active profile promotes the first remaining one; deleting
      // the last profile clears the active selection.
      deleteProfileById(store, entry.id);
      saveProviderStore(store);
      writeJson(res, 200, { deleted: true, id: entry.id });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "default" && req.method === "POST") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      setActiveProfileId(store, entry.id);
      saveProviderStore(store);
      writeJson(res, 200, await projectProfile(entry, true));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "test" && req.method === "POST") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      const result = await testProviderConnection(entry);
      writeJson(res, 200, projectStatus(result, entry.id));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "api-key" && req.method === "PUT") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      const body = await readJsonBody(req);
      const apiKey = isRecord(body) && typeof body.api_key === "string" ? body.api_key : "";
      const updated = replaceStoredProfile(store, entry.id, profileWithApiKey(entry, apiKey));
      saveProviderStore(store);
      writeJson(res, 200, await projectProfile(updated, isActiveProfile(store, updated)));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  // "Show key" for the eye button (Diandian 0912 decision): during testing the key is visible to the user,
  // GET returns the stored plaintext; local sidecar only, using the same profile auth path as delete.
  if (route.action === "credential" && req.method === "GET") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      const apiKey = entry.credential?.type === "api_key" && typeof entry.credential.key === "string"
        ? entry.credential.key
        : null;
      if (!apiKey) {
        writeJson(res, 404, { detail: "This Provider has no saved API Key yet" });
        return true;
      }
      writeJson(res, 200, { schema_version: "coach_provider_credential.v1", api_key: apiKey });
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "credential" && req.method === "DELETE") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      const updated = replaceStoredProfile(store, entry.id, profileWithoutCredential(entry));
      saveProviderStore(store);
      writeJson(res, 200, await projectProfile(updated, isActiveProfile(store, updated)));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "authorize" && req.method === "POST") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      const body = await readJsonBody(req);
      const mode = isRecord(body) && (body.mode === "api_key" || body.mode === "oauth") ? body.mode : undefined;
      if (!mode) {
        writeJson(res, 400, { detail: "mode must be api_key or oauth" });
        return true;
      }
      const operation = await authOperations.start({
        action: "login",
        mode,
        provider_id: entry.provider_id,
      });
      writeJson(res, 202, operation);
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  if (route.action === "take-result" && req.method === "POST") {
    try {
      const store = loadProviderStore();
      const entry = routeStoredProfile(store, route.id);
      if (!entry) {
        writeJson(res, 404, { detail: "Provider profile does not exist" });
        return true;
      }
      const body = await readJsonBody(req);
      const operationId = isRecord(body) && typeof body.operation_id === "string" ? body.operation_id : "";
      if (!operationId) {
        writeJson(res, 400, { detail: "operation_id is required" });
        return true;
      }
      const result = authOperations.takeResult(operationId);
      const updated = replaceStoredProfile(store, entry.id, profileWithCredential(entry, result.credential));
      saveProviderStore(store);
      writeJson(res, 200, await projectProfile(updated, isActiveProfile(store, updated)));
    } catch (error) {
      writeProfileError(res, error);
    }
    return true;
  }

  return false;
}
