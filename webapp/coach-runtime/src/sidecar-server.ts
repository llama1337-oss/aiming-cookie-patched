import { createHash, timingSafeEqual } from "node:crypto";
import { appendFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";

import { getDataRoot } from "./app-data.ts";
import { failureResponse, makeError, type CoachRuntimeTurnSchema, isRecord } from "./contracts.ts";
import {
  activePackDisplayName,
  lastActiveKnowledgeFallbackReason,
  loadActiveKnowledgeRegistry,
  resolveActiveKnowledge,
} from "./knowledge-active.ts";
import { materializeKnowledgeDir } from "./knowledge-materialize.ts";
import { validateKnowledgeRegistry, REGISTRY_SCHEMA_VERSION_V3 } from "./knowledge-registry.ts";
import {
  CoachDataError,
  createCoachSession,
  deleteCoachSession,
  getCoachSessionDetail,
  listCoachSessions,
  listCoachUsageRecords,
  localeFromRequest,
  ownerIdFromRequest,
  truncateCoachSession,
  updateCoachSession,
} from "./sidecar-coach-data.ts";
import {
  ProviderAuthOperationManager,
  ProviderAuthRequestError,
} from "./provider-auth.ts";
import { getProviderProfileStatus, testProviderConnection } from "./provider-profile.ts";
import { kickBuiltinCatalogRefresh, listBuiltinProviderCatalog, refreshConfiguredBuiltinProviders } from "./provider-models.ts";
import { handleProviderProfileRequest } from "./provider-profiles.ts";
import { loadProfile } from "./provider-store.ts";
import { readSessionStats, readSessionMessages } from "./session-repo.ts";
import { ensureIntroSession, readIntroSessionFlag } from "./intro-session.ts";
import { introKickoffPrompt, type IntroKickoffLocale } from "./intro-kickoff.ts";
import { parseCoachUiActionV1 } from "./presentation/index.ts";
import { notifyTurnConsumed, startUsageReportLoop } from "./usage-reporter.ts";
import {
  runCoachTurn,
  stopCoachTurn,
  type CoachActivityUpdate,
  type CoachPartialRevision,
  type CoachTurnTiming,
} from "./turn.ts";
import type { CoachRuntimeTurnResponse } from "./contracts.ts";
import { applyPresentationTransportBudget } from "./presentation/index.ts";
import {
  AgentRunError,
  createAgentRun,
  getAgentRun,
  getAgentRunEventsSince,
  steerAgentRun,
  stopAgentRun,
  retryAgentRun,
  decideConfirmation,
  hasActiveAgentRunForSession,
  resumeWaitingRuns,
  subscribeAgentRun,
} from "./agent-runs.ts";

export const DEFAULT_SIDECAR_HOST = "127.0.0.1";
export const DEFAULT_SIDECAR_PORT = 8765;

// Desktop launch token (ARCHITECTURE “per-launch token”): Tauri generates 32 random bytes on every launch
// as hex, injected into this process via the AIMING_COOKIE_DESKTOP_TOKEN env; every route except healthz
// requires the X-Aiming-Cookie-Desktop-Token header. Fail-closed when the env is not configured
// (always 401), same convention as require_desktop_token in backend/auth.py. When running
// `bun start-sidecar.ts` manually during development, supply this env yourself.
const DESKTOP_TOKEN_ENV = "AIMING_COOKIE_DESKTOP_TOKEN";
const DESKTOP_TOKEN_HEADER = "x-aiming-cookie-desktop-token";

// CORS allowlist echo: cross-origin reads are only allowed for the app's own origins (Tauri WebView's Windows
// http(s)://tauri.localhost and macOS tauri://localhost) and the local Next dev port,
// the same set as the CORS_ORIGINS that runtime.rs passes to Python. Origins outside the list get no
// ACAO, so the browser refuses to read the response; local tools without an Origin (curl, etc.) are unaffected by CORS,
// but still pass through the desktop token gate.
const CORS_ALLOWED_ORIGINS = new Set([
  "http://tauri.localhost",
  "https://tauri.localhost",
  "tauri://localhost",
  "http://localhost:3000",
  "http://localhost:3001",
]);

function corsAllowedOrigin(req: http.IncomingMessage): string | null {
  const origin = req.headers.origin;
  return typeof origin === "string" && CORS_ALLOWED_ORIGINS.has(origin) ? origin : null;
}

// Constant-time comparison: hash both sides to fixed-length sha256 before timingSafeEqual, so length differences do not short-circuit early
// (matches the hmac.compare_digest semantics in backend/auth.py).
function tokensMatch(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

function desktopTokenAuthorized(req: http.IncomingMessage, url: URL): boolean {
  const expected = process.env[DESKTOP_TOKEN_ENV] ?? "";
  if (!expected) return false; // Fail-closed: reject everything if the token is not configured.
  const headerValues = req.headers[DESKTOP_TOKEN_HEADER];
  const header = Array.isArray(headerValues) ? headerValues[0] : headerValues;
  if (typeof header === "string" && header && tokensMatch(header, expected)) return true;
  // EventSource cannot send custom headers: only the SSE subscription route may pass the same
  // token via a query parameter as a fallback (loopback only; the token is never persisted to disk or logged).
  if (url.pathname.endsWith("/stream")) {
    const queryToken = url.searchParams.get("desktop_token");
    if (queryToken && tokensMatch(queryToken, expected)) return true;
  }
  return false;
}

const defaultAuthOperations = new ProviderAuthOperationManager();

// Auto-start for the first Intro Session message: the mechanism closest to the existing “auto-start after analysis completes” —
// the sidecar synthesizes an internal kickoff instruction to create one Agent run (the instruction is filtered out when the UI reads
// messages, so the user never sees a fake user message). Concurrent/duplicate POSTs are deduplicated by the in-flight guard +
// the active-run check in agent-runs; if the session already has messages, the kickoff is treated as done.
//
// Before sending the kickoff, confirm “the current profile's credentials actually resolve right now”: runAgentTurn only checks
// that the profile exists; with missing credentials it silently suspends as provider_waiting, the in-memory run is lost after an app restart,
// and once the one-shot flag is set the Intro Session stays blank forever. Credential checks reuse provider-profile's
// status projection (getProviderProfileStatus → Models.getAuth), same semantics as “available” on the settings page.
let introKickoffInFlight: Promise<{ runRef: string | null; providerReady: boolean }> | null = null;

async function isActiveProviderReady(): Promise<boolean> {
  const profile = loadProfile();
  if (!profile) return false;
  const status = await getProviderProfileStatus(profile);
  return status.status === "ready";
}

function ensureIntroKickoffRun(
  ownerId: string,
  sessionId: number,
  locale: IntroKickoffLocale,
): Promise<{ runRef: string | null; providerReady: boolean }> {
  if (introKickoffInFlight) return introKickoffInFlight;
  introKickoffInFlight = (async () => {
    // Credentials unavailable right now: do not create a run (it would only suspend as provider_waiting and be lost on restart);
    // let the frontend retry on its next mount re-check based on provider_ready=false (self-healing).
    const providerReady = await isActiveProviderReady();
    if (!providerReady) return { runRef: null, providerReady: false };
    if (hasActiveAgentRunForSession(sessionId)) return { runRef: null, providerReady };
    const messages = await readSessionMessages(sessionId);
    if (messages.length > 0) return { runRef: null, providerReady };
    // Bilingual kickoff: the intro turn is synthesized by the system on the user's behalf, using the app locale (X-Locale),
    // and the Coach then follows the kickoff language (= this turn's user message language). The locale is also passed through with the run
    // record (RunRecord.locale, B0 pipeline convention).
    const run = createAgentRun(ownerId, introKickoffPrompt(locale), { sessionId, locale });
    return { runRef: run.run_ref, providerReady };
  })().finally(() => {
    // The guard only covers a single create call; clear it afterwards so later attempts (e.g. after a sidecar restart) can recover.
    introKickoffInFlight = null;
  });
  return introKickoffInFlight;
}

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    req.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}

function writeJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    // ACAO is set uniformly via setHeader at the handleSidecarRequest entry based on the Origin allowlist,
    // so no * is returned here; Allow-Headers must include the desktop token header for the preflight to allow the actual request.
    "Access-Control-Allow-Headers":
      "content-type,x-user-id,x-locale,x-aiming-cookie-desktop-token",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

const COACH_RUNTIME_STREAM_SCHEMA = "coach_runtime_stream.v1" as const;

type TurnRunner = (
  request: unknown,
  options?: {
    onPartial?: (partial: CoachPartialRevision) => Promise<void> | void;
    onActivity?: (activity: CoachActivityUpdate) => Promise<void> | void;
    onComplete?: (timing: CoachTurnTiming) => Promise<void> | void;
  },
) => Promise<CoachRuntimeTurnResponse>;

function writeNdjsonFrame(res: http.ServerResponse, frame: unknown): void {
  res.write(`${JSON.stringify(frame)}\n`);
}

const AGENT_RUN_STREAM_SCHEMA = "coach_agent_run_stream.v1" as const;

function writeSseEvent(res: http.ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function acceptsNdjson(req: http.IncomingMessage): boolean {
  const accept = req.headers.accept;
  if (typeof accept !== "string") return false;
  return accept.split(",").some((value) => {
    const [mediaType, ...parameters] = value.trim().split(";");
    if (mediaType.trim().toLowerCase() !== "application/x-ndjson") return false;
    return !parameters.some((parameter) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/i.test(parameter));
  });
}

function schemaForPath(_pathname: string): CoachRuntimeTurnSchema {
  return "coach_runtime_turn.v1";
}

function turnStatusCode(response: { ok: boolean; error: { code?: string } | null }): number {
  if (response.ok) return 200;
  if (
    response.error?.code === "invalid_profile" ||
    response.error?.code === "unknown_provider" ||
    response.error?.code === "unknown_model"
  ) {
    return 400;
  }
  return 500;
}

async function parseJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const rawBody = await readRequestBody(req);
  try {
    return rawBody.trim() ? JSON.parse(rawBody) : null;
  } catch {
    throw new Error("request body is not valid JSON");
  }
}

function writeCoachDataError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof CoachDataError) {
    writeJson(res, error.statusCode, { detail: error.message });
    return;
  }
  writeJson(res, 500, {
    detail: error instanceof Error ? error.message : "Coach data operation failed",
  });
}

function writeAuthError(res: http.ServerResponse, error: unknown): void {
  if (error instanceof ProviderAuthRequestError) {
    writeJson(res, error.statusCode, {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
      },
    });
    return;
  }
  writeJson(res, 500, {
    ok: false,
    error: {
      code: "auth_operation_failed",
      message: "Authentication operation failed",
    },
  });
}

function operationRoute(pathname: string):
  | { operationId: string; action: "status" | "input" | "take_result" | "retry" }
  | undefined {
  const match = pathname.match(/^\/v1\/auth\/operations\/([^/]+)(?:\/(input|take-result|retry))?$/);
  if (!match) return undefined;
  return {
    operationId: decodeURIComponent(match[1]),
    action:
      match[2] === "input"
        ? "input"
        : match[2] === "take-result"
          ? "take_result"
          : match[2] === "retry"
            ? "retry"
            : "status",
  };
}

export async function handleSidecarRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  authOperations: ProviderAuthOperationManager = defaultAuthOperations,
  turnRunner: TurnRunner = runCoachTurn,
): Promise<void> {
  const host = req.headers.host ?? "127.0.0.1";
  const url = new URL(req.url ?? "/", `http://${host}`);

  // CORS allowlist echo: attached to res before any writeHead, so all later responses (including streaming and
  // error paths) carry it automatically; origins outside the list get no ACAO.
  const allowedOrigin = corsAllowedOrigin(req);
  if (allowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  }

  if (req.method === "OPTIONS") {
    // Preflight skips the token gate (browser preflights do not carry custom headers); the actual request still goes through the gate.
    res.writeHead(204, {
      "Access-Control-Allow-Headers":
        "content-type,x-user-id,x-locale,x-aiming-cookie-desktop-token",
      "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    });
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/healthz") {
    writeJson(res, 200, { ok: true });
    return;
  }

  // Desktop token gate: all routes other than healthz and CORS preflight (including 404) pass the gate first.
  if (!desktopTokenAuthorized(req, url)) {
    writeJson(res, 401, {
      ok: false,
      error: {
        code: "auth.desktop_token_invalid",
        message: "Desktop runtime token is invalid or missing",
      },
    });
    return;
  }

  // Loopback parity endpoint (kb-sdk C6): the backend pack-import flow POSTs a
  // candidate pack's registry JSON here and treats the TS validator as the
  // parity oracle. A failed validation is a 200 payload, not an error status;
  // only a malformed request body is a client error.
  if (req.method === "POST" && url.pathname === "/knowledge/validate") {
    let parsed: unknown;
    try {
      parsed = await parseJsonBody(req);
    } catch (error) {
      writeJson(res, 400, {
        ok: false,
        error: {
          code: "invalid_json",
          message: error instanceof Error ? error.message : String(error),
        },
      });
      return;
    }
    try {
      // Packs are v3-only (parity with Python validate_pack): the shared
      // validator still dispatches v1/v2 for historical official assets, so
      // a pack registry must be gated to v3 before validation.
      if (
        !isRecord(parsed)
        || parsed.schema_version !== REGISTRY_SCHEMA_VERSION_V3
      ) {
        writeJson(res, 200, {
          valid: false,
          errors: [
            "knowledge/registry.json must declare schema_version "
              + `'${REGISTRY_SCHEMA_VERSION_V3}'; packs cannot ship legacy v1/v2 `
              + "registries (see sdk/knowledge-pack/SPEC.md)",
          ],
        });
        return;
      }
      validateKnowledgeRegistry(parsed);
      writeJson(res, 200, { valid: true });
    } catch (error) {
      writeJson(res, 200, {
        valid: false,
        errors: [error instanceof Error ? error.message : String(error)],
      });
    }
    return;
  }

  // Backend-triggered knowledge rematerialization (kb-sdk C3): the activate
  // endpoint POSTs here after writing config/knowledge.json so a pack switch
  // takes effect immediately, without restarting the sidecar process. A
  // fallback to official is a 200 payload (mode/fallbackReason), not an error.
  if (req.method === "POST" && url.pathname === "/knowledge/rematerialize") {
    try {
      writeJson(res, 200, { ok: true, ...rematerializeActiveKnowledge() });
    } catch (error) {
      writeJson(res, 500, {
        ok: false,
        error: {
          code: "rematerialize_failed",
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
    return;
  }

  if (
    req.method === "GET" &&
    (url.pathname === "/v1/auth/capabilities" || url.pathname === "/v1/provider-auth/capabilities")
  ) {
    try {
      writeJson(res, 200, await authOperations.capabilities());
    } catch (error) {
      writeAuthError(res, error);
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/auth/operations") {
    try {
      writeJson(res, 202, await authOperations.start(await parseJsonBody(req)));
    } catch (error) {
      if (error instanceof Error && error.message === "request body is not valid JSON") {
        writeJson(res, 400, { ok: false, error: { code: "invalid_json", message: error.message } });
      } else {
        writeAuthError(res, error);
      }
    }
    return;
  }

  const authRoute = operationRoute(url.pathname);
  if (authRoute) {
    try {
      if (req.method === "GET" && authRoute.action === "status") {
        writeJson(res, 200, authOperations.get(authRoute.operationId));
        return;
      }
      if (req.method === "POST" && authRoute.action === "input") {
        writeJson(
          res,
          200,
          authOperations.submitInput(authRoute.operationId, await parseJsonBody(req)),
        );
        return;
      }
      if (req.method === "POST" && authRoute.action === "retry") {
        writeJson(res, 200, authOperations.retry(authRoute.operationId));
        return;
      }
      if (req.method === "DELETE" && authRoute.action === "status") {
        writeJson(res, 200, authOperations.cancel(authRoute.operationId));
        return;
      }
      if (req.method === "POST" && authRoute.action === "take_result") {
        writeJson(res, 200, authOperations.takeResult(authRoute.operationId));
        return;
      }
    } catch (error) {
      if (error instanceof Error && error.message === "request body is not valid JSON") {
        writeJson(res, 400, { ok: false, error: { code: "invalid_json", message: error.message } });
      } else {
        writeAuthError(res, error);
      }
      return;
    }
  }

  if (
    req.method === "GET" &&
    (url.pathname === "/v1/catalog" || url.pathname === "/v0/providers/catalog" || url.pathname === "/v1/providers/catalog")
  ) {
    // Background refresh of the discovery layer (fire-and-forget, TTL-throttled): does not block the catalog response; if this round
    // fetches nothing, still return snapshot + previous discovery overlay; failures only log the cause.
    kickBuiltinCatalogRefresh();
    try {
      writeJson(res, 200, await listBuiltinProviderCatalog());
    } catch (error) {
      writeJson(
        res,
        500,
        failureResponse(
          makeError({
            category: "provider_catalog",
            code: "catalog_failed",
            message: error instanceof Error ? error.message : String(error),
            retryable: false,
          }),
        ),
      );
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/providers/catalog/refresh") {
    // Force-refresh endpoint for the settings page ⟳ Fetch models: skips the TTL and runs discovery for each built-in
    // provider with configured credentials; one provider failing does not affect others (results are logged), and the catalog is returned as usual.
    try {
      const results = await refreshConfiguredBuiltinProviders();
      for (const result of results) {
        if (!result.ok) {
          console.error(
            `[builtin-model-discovery] refresh failed for ${result.provider_id}: ${result.detail ?? "unknown"}`,
          );
        }
      }
      writeJson(res, 200, await listBuiltinProviderCatalog());
    } catch (error) {
      writeJson(
        res,
        500,
        failureResponse(
          makeError({
            category: "provider_catalog",
            code: "catalog_failed",
            message: error instanceof Error ? error.message : String(error),
            retryable: false,
          }),
        ),
      );
    }
    return;
  }

  if (
    req.method === "POST" &&
    (url.pathname === "/v1/profile/status" || url.pathname === "/v0/providers/test")
  ) {
    try {
      const parsed = await parseJsonBody(req);
      const profile = isRecord(parsed) && "profile" in parsed ? parsed.profile : parsed;
      const response =
        url.pathname === "/v0/providers/test"
          ? await testProviderConnection(profile, {
              timeoutMs: isRecord(parsed) && typeof parsed.timeout_ms === "number"
                ? parsed.timeout_ms
                : undefined,
            })
          : await getProviderProfileStatus(profile);
      const statusCode = url.pathname === "/v0/providers/test" ? 200 : response.ok ? 200 : 400;
      writeJson(res, statusCode, response);
    } catch (error) {
      writeJson(res, 400, {
        ok: false,
        error: {
          code: "invalid_json",
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/turn") {
    let parsed: unknown;
    try {
      parsed = await parseJsonBody(req);
    } catch (error) {
      writeJson(
        res,
        400,
        failureResponse(
          makeError({
            category: "coach_runtime",
            code: "invalid_json",
            message: error instanceof Error ? error.message : String(error),
            retryable: false,
          }),
          [],
          schemaForPath(url.pathname),
        ),
      );
      return;
    }

    if (!acceptsNdjson(req)) {
      const response = await turnRunner(parsed);
      writeJson(res, turnStatusCode(response), response);
      return;
    }

    res.writeHead(200, {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    let timing: CoachTurnTiming | null = null;
    let lastRevision = 0;
    let lastActivitySequence = 0;
    const response = await turnRunner(parsed, {
      onPartial: async (partial) => {
        // A partial is valid when it carries answer text, live thinking, or a
        // rich presentation snapshot (thinking-only revisions and openui-only
        // replies stream with text: null).
        if (
          partial.revision !== lastRevision + 1 ||
          !(partial.text || partial.thinking_text || partial.presentation)
        ) {
          throw new Error("invalid Coach partial revision");
        }
        lastRevision = partial.revision;
        // Match the agent-runs SSE path: a long partial is truncated instead
        // of failing the whole turn. Segment projection happens before truncation: the text segment keeps 12KB,
        // the openui segment gets its own 64KiB (§5.3), so valid UI sections are not damaged by text truncation.
        const safeText = partial.text ? partial.text.slice(0, 12_000) : null;
        writeNdjsonFrame(res, {
          schema_version: COACH_RUNTIME_STREAM_SCHEMA,
          type: "partial",
          revision: partial.revision,
          text: safeText,
          presentation: partial.presentation ? applyPresentationTransportBudget(partial.presentation) : null,
          thinking_text: partial.thinking_text ? partial.thinking_text.slice(0, 12_000) : null,
          elapsed_ms: partial.elapsed_ms,
          provider_rounds: partial.provider_rounds,
        });
      },
      onActivity: async (activity) => {
        if (
          activity.sequence !== lastActivitySequence + 1 ||
          !["thinking", "tool"].includes(activity.kind) ||
          !["started", "completed", "failed"].includes(activity.state) ||
          (activity.tool_call_id !== undefined && typeof activity.tool_call_id !== "string") ||
          (activity.tool_name !== undefined && typeof activity.tool_name !== "string") ||
          (activity.command_name !== undefined && typeof activity.command_name !== "string")
        ) {
          throw new Error("invalid Coach activity update");
        }
        lastActivitySequence = activity.sequence;
        writeNdjsonFrame(res, {
          schema_version: COACH_RUNTIME_STREAM_SCHEMA,
          type: "activity",
          activity,
        });
      },
      onComplete: async (completedTiming) => {
        timing = completedTiming;
      },
    });
    writeNdjsonFrame(res, {
      schema_version: COACH_RUNTIME_STREAM_SCHEMA,
      type: "final",
      response,
      timing,
    });
    res.end();
    return;
  }

  const stopMatch = url.pathname.match(/^\/v1\/turn\/([^/]+)\/stop$/);
  if (req.method === "POST" && stopMatch) {
    const runId = decodeURIComponent(stopMatch[1]);
    writeJson(res, 200, {
      schema_version: "coach_runtime_stop.v1",
      stopped: stopCoachTurn(runId),
    });
    return;
  }

  // ---------------------------------------------------------------------------
  // Agent run lifecycle routes
  // ---------------------------------------------------------------------------

  if (req.method === "POST" && url.pathname === "/v1/agent-runs") {
    try {
      const ownerId = ownerIdFromRequest(req);
      const body = await parseJsonBody(req);
      if (!isRecord(body)) {
        writeJson(res, 400, { detail: "Request body must be a JSON object" });
        return;
      }
      const content = typeof body.content === "string" ? body.content : "";
      const sessionIdValue = body.session_id;
      const sessionId = typeof sessionIdValue === "number" && Number.isInteger(sessionIdValue)
        ? sessionIdValue
        : undefined;
      // Structured analysis references (frontend reference menu): string array passed through as-is; validity is checked by
      // createAgentRun filtering (only accepts analysis:N, capped at 10 entries).
      const contextRefs = Array.isArray(body.context_refs)
        ? body.context_refs.filter((ref): ref is string => typeof ref === "string")
        : undefined;
      // B0 locale pipeline: read the request X-Locale into the run record (passed through with turnRequest).
      const locale = localeFromRequest(req);
      // coach_ui_action.v1 (§5.3): @ToAssistant gesture source marker. Wrong shape
      // returns 400 — a button click is a user gesture; silently dropping it would look like "clicked but nothing happened".
      const uiAction = parseCoachUiActionV1(body.ui_action);
      if (body.ui_action !== undefined && uiAction === null) {
        writeJson(res, 400, { detail: "invalid_ui_action" });
        return;
      }
      const result = createAgentRun(ownerId, content, { sessionId, contextRefs, locale, uiAction });
      writeJson(res, 202, result);
    } catch (error) {
      if (error instanceof AgentRunError) {
        // session_busy (same-session concurrent turn gate, P1-11) uses the same convention as truncate's 409:
        // 409 means “session busy, wait for the run to finish”; 400 is reserved for invalid requests.
        writeJson(res, error.code === "session_busy" ? 409 : 400, { detail: error.code });
      } else if (error instanceof Error && error.message === "request body is not valid JSON") {
        writeJson(res, 400, { detail: error.message });
      } else {
        writeJson(res, 500, { detail: error instanceof Error ? error.message : "Agent run creation failed" });
      }
    }
    return;
  }

  const agentRunStopMatch = url.pathname.match(/^\/v1\/agent-runs\/([^/]+)\/stop$/);
  if (req.method === "POST" && agentRunStopMatch) {
    try {
      const ownerId = ownerIdFromRequest(req);
      const runRef = decodeURIComponent(agentRunStopMatch[1]);
      const result = await stopAgentRun(ownerId, runRef);
      if (result === null) {
        writeJson(res, 404, { detail: "Coach agent run is unavailable" });
      } else {
        writeJson(res, 200, result);
      }
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  // Composer queue/steer passthrough (P3): steer injects during a run, follow-up queues before stop,
  // next-turn queues at the start of the next turn (audit #13; consecutive turns in the same run, run_id unchanged).
  // Pure forwarding to the matching pi AgentHarness entry point, zero persistence; with no running session, use explicit
  // 409 (run_not_steerable) / 404 semantics, never a 500.
  const agentRunQueueMatch = url.pathname.match(/^\/v1\/agent-runs\/([^/]+)\/(steer|follow-up|next-turn)$/);
  if (req.method === "POST" && agentRunQueueMatch) {
    const runRef = decodeURIComponent(agentRunQueueMatch[1]);
    const queueVerb = agentRunQueueMatch[2];
    const kind = queueVerb === "follow-up"
      ? "follow_up" as const
      : queueVerb === "next-turn"
        ? "next_turn" as const
        : "steer" as const;
    try {
      let body: unknown;
      try {
        body = await parseJsonBody(req);
      } catch (error) {
        writeJson(res, 400, { detail: error instanceof Error ? error.message : "Invalid request body" });
        return;
      }
      if (!isRecord(body)) {
        writeJson(res, 400, { detail: "Request body must be a JSON object" });
        return;
      }
      if (typeof body.text !== "string") {
        writeJson(res, 400, { detail: "text is required" });
        return;
      }
      const text = body.text.trim().slice(0, 12_000);
      if (!text) {
        writeJson(res, 400, { detail: "text must be a non-empty string" });
        return;
      }
      let drainMode: "all" | "one-at-a-time";
      if (body.drain_mode !== undefined) {
        if (body.drain_mode !== "all" && body.drain_mode !== "one-at-a-time") {
          writeJson(res, 400, { detail: 'drain_mode must be "all" or "one-at-a-time"' });
          return;
        }
        drainMode = body.drain_mode;
      }
      const ownerId = ownerIdFromRequest(req);
      const result = await steerAgentRun(
        ownerId,
        runRef,
        { kind, text, ...(drainMode !== undefined ? { drain_mode: drainMode } : {}) },
      );
      if (result === null) {
        writeJson(res, 404, { detail: "Coach agent run is unavailable" });
      } else {
        writeJson(res, 200, {
          schema_version: "coach_agent_run_steer.v1",
          run_ref: runRef,
          kind,
          queued: true,
        });
      }
    } catch (error) {
      if (error instanceof AgentRunError) {
        writeJson(res, 409, { detail: error.code });
      } else {
        writeCoachDataError(res, error);
      }
    }
    return;
  }

  const agentRunRetryMatch = url.pathname.match(/^\/v1\/agent-runs\/([^/]+)\/retry$/);
  if (req.method === "POST" && agentRunRetryMatch) {
    try {
      const ownerId = ownerIdFromRequest(req);
      const runRef = decodeURIComponent(agentRunRetryMatch[1]);
      const result = retryAgentRun(ownerId, runRef);
      if (result === null) {
        writeJson(res, 404, { detail: "Coach agent run is unavailable" });
      } else {
        writeJson(res, 202, result);
      }
    } catch (error) {
      if (error instanceof AgentRunError) {
        writeJson(res, 409, { detail: error.code });
      } else {
        writeCoachDataError(res, error);
      }
    }
    return;
  }

  const confirmationDecisionMatch = url.pathname.match(/^\/v1\/confirmations\/([^/]+)\/decision$/);
  if (req.method === "POST" && confirmationDecisionMatch) {
    try {
      const ownerId = ownerIdFromRequest(req);
      const confirmationRef = decodeURIComponent(confirmationDecisionMatch[1]);
      const body = await parseJsonBody(req);
      const decision = isRecord(body) && body.decision === "confirm" ? "confirm"
        : isRecord(body) && body.decision === "reject" ? "reject"
        : undefined;
      if (!decision) {
        writeJson(res, 400, { detail: "decision must be confirm or reject" });
        return;
      }
      const result = decideConfirmation(ownerId, confirmationRef, decision);
      if (result === null) {
        writeJson(res, 404, { detail: "Coach confirmation is unavailable" });
      } else {
        writeJson(res, 200, result);
      }
    } catch (error) {
      if (error instanceof AgentRunError) {
        writeJson(res, 409, { detail: error.code });
      } else {
        writeCoachDataError(res, error);
      }
    }
    return;
  }

  const agentRunStreamMatch = url.pathname.match(/^\/v1\/agent-runs\/([^/]+)\/stream$/);
  if (req.method === "GET" && agentRunStreamMatch) {
    const ownerId = ownerIdFromRequest(req);
    const runRef = decodeURIComponent(agentRunStreamMatch[1]);
    const initial = getAgentRun(ownerId, runRef);
    if (initial === null) {
      writeJson(res, 404, { detail: "Coach agent run is unavailable" });
      return;
    }
    // A stream subscriber replaces the GET poll that used to drive
    // provider-recovery requeue; resume any waiting run before subscribing.
    resumeWaitingRuns(ownerId);
    res.writeHead(200, {
      // ACAO comes from the entry point's Origin allowlist setHeader (SSE carries the desktop token via EventSource query
      // parameter, see desktopTokenAuthorized).
      "Cache-Control": "no-cache",
      "Content-Type": "text/event-stream; charset=utf-8",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
    });
    res.flushHeaders();

    // Catch a late subscriber up with the current partial text (and live
    // thinking) before new revisions stream in.
    if (initial.partial_text || initial.partial_thinking || initial.partial_presentation) {
      writeSseEvent(res, "partial", {
        schema_version: AGENT_RUN_STREAM_SCHEMA,
        type: "partial",
        text: initial.partial_text ?? "",
        presentation: initial.partial_presentation ?? null,
        thinking_text: initial.partial_thinking,
      });
    }

    let closed = false;
    let unsubscribe: () => void = () => {};
    const close = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      res.end();
    };

    const subscribed = subscribeAgentRun(ownerId, runRef, {
      onPartial: (text, thinking, presentation) => {
        if (closed) return;
        writeSseEvent(res, "partial", {
          schema_version: AGENT_RUN_STREAM_SCHEMA,
          type: "partial",
          text,
          presentation: presentation ?? null,
          thinking_text: thinking ?? null,
        });
      },
      onActivity: (event) => {
        if (closed) return;
        writeSseEvent(res, "activity", {
          schema_version: AGENT_RUN_STREAM_SCHEMA,
          type: "activity",
          event,
        });
      },
      onDone: (state) => {
        if (closed) return;
        writeSseEvent(res, "done", {
          schema_version: AGENT_RUN_STREAM_SCHEMA,
          type: "done",
          status: state.status,
          run: state,
        });
        close();
      },
    });
    if (subscribed === null) {
      close();
      return;
    }
    unsubscribe = subscribed;
    res.on("close", close);
    req.on("close", close);
    req.on("aborted", close);
    return;
  }

  const agentRunMatch = url.pathname.match(/^\/v1\/agent-runs\/([^/]+)$/);
  if (req.method === "GET" && agentRunMatch) {
    try {
      const ownerId = ownerIdFromRequest(req);
      const runRef = decodeURIComponent(agentRunMatch[1]);
      resumeWaitingRuns(ownerId);
      // events_since incremental fetch (performance audit TS-1): response is still AgentRunState-shaped,
      // but events only contains events with sequence > cursor, plus latest_sequence for advancing the cursor.
      // Default (no parameter) keeps all events; legacy callers behave unchanged.
      const eventsSinceRaw = url.searchParams.get("events_since");
      if (eventsSinceRaw !== null) {
        const since = Number(eventsSinceRaw);
        if (!Number.isInteger(since) || since < 0) {
          writeJson(res, 400, { detail: "events_since must be a non-negative integer" });
          return;
        }
        const result = getAgentRunEventsSince(ownerId, runRef, since);
        if (result === null) {
          writeJson(res, 404, { detail: "Coach agent run is unavailable" });
        } else {
          writeJson(res, 200, result);
        }
        return;
      }
      const result = getAgentRun(ownerId, runRef);
      if (result === null) {
        writeJson(res, 404, { detail: "Coach agent run is unavailable" });
      } else {
        writeJson(res, 200, result);
      }
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  // ---------------------------------------------------------------------------
  // Intro Session routes (one-time Intro Session)
  // ---------------------------------------------------------------------------

  // Idempotent creation: the first call creates the session and persists the flag, then automatically sends the first Coach message;
  // every later call returns the same session_id, without creating a new one or resending the first message.
  // When the current profile's credentials are unavailable, only the session is created, no kickoff run (run_ref=null,
  // provider_ready=false); the frontend re-POSTs on its next mount check.
  if (req.method === "POST" && url.pathname === "/coach/intro-session") {
    try {
      const ownerId = ownerIdFromRequest(req);
      // Bilingual intro: session title and kickoff are both composed in the requested app language (X-Locale);
      // the first-launch locale is the initial UI language (settings default/system language preselect), default zh-CN.
      const locale = localeFromRequest(req);
      const ensured = await ensureIntroSession(locale);
      const kickoff = await ensureIntroKickoffRun(ownerId, ensured.session_id, locale);
      writeJson(res, 200, {
        session_id: ensured.session_id,
        created: ensured.created,
        run_ref: kickoff.runRef,
        provider_ready: kickoff.providerReady,
      });
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/coach/intro-session") {
    const flag = readIntroSessionFlag();
    // has_messages=false → Intro Session has not started yet (including cases where the flag is set but blocked by the credential gate),
    // so the frontend re-sends one idempotent POST after the provider recovers (self-healing).
    // Emptiness check matches the kickoff guard: readSessionMessages already filters internal kickoff instructions.
    const hasMessages = flag.created && flag.session_id !== null
      ? (await readSessionMessages(flag.session_id)).length > 0
      : false;
    writeJson(res, 200, {
      created: flag.created,
      session_id: flag.session_id,
      has_messages: hasMessages,
    });
    return;
  }

  // ---------------------------------------------------------------------------
  // Coach session routes
  // ---------------------------------------------------------------------------

  if (req.method === "GET" && url.pathname === "/v1/sessions") {
    try {
      const ownerId = ownerIdFromRequest(req);
      const includeArchived = url.searchParams.get("include_archived") === "true";
      writeJson(res, 200, await listCoachSessions(ownerId, { includeArchived }));
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/sessions") {
    try {
      const ownerId = ownerIdFromRequest(req);
      const body = await parseJsonBody(req);
      const title = isRecord(body) && typeof body.title === "string" ? body.title : undefined;
      writeJson(res, 201, await createCoachSession(ownerId, title));
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  // Call history (data source for the user center “Call history” card): read directly from the local Pi session JSONL,
  // using model/provider/usage carried on assistant messages; purely local, no ownerId.
  // limit is clamped server-side to [1,200], default 50.
  if (req.method === "GET" && url.pathname === "/v1/usage/records") {
    try {
      const rawLimit = url.searchParams.get("limit");
      writeJson(res, 200, await listCoachUsageRecords(rawLimit === null ? undefined : Number(rawLimit)));
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  // Session-level token/cost stats (audit #20): passthrough of pi Session.getSessionStats,
  // display-only data — missing session returns 404; underlying fetch failure returns null fields instead of 500.
  const sessionStatsMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/stats$/);
  if (req.method === "GET" && sessionStatsMatch) {
    try {
      const sessionId = Number(decodeURIComponent(sessionStatsMatch[1]));
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        writeJson(res, 400, { detail: "Coach session id is invalid" });
        return;
      }
      const stats = await readSessionStats(sessionId);
      if (stats === null) {
        writeJson(res, 404, { detail: "Coach session is unavailable" });
        return;
      }
      writeJson(res, 200, { session_id: sessionId, stats });
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  const sessionMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)$/);
  if (sessionMatch && (req.method === "GET" || req.method === "PATCH" || req.method === "DELETE")) {
    try {
      const ownerId = ownerIdFromRequest(req);
      const sessionId = Number(decodeURIComponent(sessionMatch[1]));
      if (!Number.isInteger(sessionId) || sessionId <= 0) {
        writeJson(res, 400, { detail: "Coach session id is invalid" });
        return;
      }
      if (req.method === "GET") {
        writeJson(res, 200, await getCoachSessionDetail(ownerId, sessionId));
      } else if (req.method === "DELETE") {
        writeJson(res, 200, await deleteCoachSession(ownerId, sessionId));
      } else {
        const body = await parseJsonBody(req);
        const update: { title?: string; status?: "archived" } = {};
        if (isRecord(body)) {
          if (typeof body.title === "string") update.title = body.title;
          if (body.status === "archived") update.status = "archived";
        }
        writeJson(res, 200, await updateCoachSession(ownerId, sessionId, update));
      }
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  // Edit-and-resend truncation (digests §11 item 7): keep_messages = keep the first N visible messages.
  const sessionTruncateMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/truncate$/);
  if (req.method === "POST" && sessionTruncateMatch) {
    try {
      let body: unknown;
      try {
        body = await parseJsonBody(req);
      } catch (error) {
        writeJson(res, 400, { detail: error instanceof Error ? error.message : "Invalid request body" });
        return;
      }
      if (!isRecord(body)) {
        writeJson(res, 400, { detail: "Request body must be a JSON object" });
        return;
      }
      const sessionId = Number(decodeURIComponent(sessionTruncateMatch[1]));
      const ownerId = ownerIdFromRequest(req);
      writeJson(res, 200, await truncateCoachSession(ownerId, sessionId, body.keep_messages as number));
    } catch (error) {
      writeCoachDataError(res, error);
    }
    return;
  }

  if (await handleProviderProfileRequest(req, res, url, authOperations)) return;

  writeJson(res, 404, { ok: false, error: "not_found" });
}

export function createSidecarServer(options: {
  authOperations?: ProviderAuthOperationManager;
  turnRunner?: TurnRunner;
} = {}): http.Server {
  const authOperations = options.authOperations ?? new ProviderAuthOperationManager();
  const ownsAuthOperations = options.authOperations === undefined;
  // Client-side direct quota push: after a turn finishes successfully (= real consumption), notify usage-reporter to push once.
  // Wrapped outside the runner instead of modifying runCoachTurn — failed/aborted turns do not push (the 60s loop is the fallback),
  // and test-injected turnRunner semantics stay unchanged, just with one extra best-effort side effect.
  const baseTurnRunner = options.turnRunner ?? runCoachTurn;
  const turnRunner: TurnRunner = async (request, turnOptions) => {
    const response = await baseTurnRunner(request, turnOptions);
    if (response.ok) notifyTurnConsumed();
    return response;
  };
  const server = http.createServer((req, res) => {
    handleSidecarRequest(req, res, authOperations, turnRunner).catch((error) => {
      console.error("[sidecar] request failed:", error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : error);
      try {
        appendFileSync(
          join(getDataRoot(), "coach-error.log"),
          `${new Date().toISOString()} [sidecar] ${error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error)}\n`,
          "utf8",
        );
      } catch {
        // Best-effort error capture; never mask the original failure.
      }
      if (res.writableEnded) return;
      const failure = failureResponse(
        makeError({
          category: "coach_runtime",
          code: "unhandled",
          message: "Unhandled sidecar error",
          retryable: false,
        }),
      );
      if (res.headersSent) {
        writeNdjsonFrame(res, {
          schema_version: COACH_RUNTIME_STREAM_SCHEMA,
          type: "final",
          response: failure,
          timing: null,
        });
        res.end();
      } else {
        writeJson(res, 500, failure);
      }
    });
  });
  if (ownsAuthOperations) server.on("close", () => authOperations.dispose());
  return server;
}

export interface KnowledgeRematerializeResult {
  mode: "official" | "pack";
  packId?: string;
  fallbackReason?: string;
}

/**
 * Resolve the active knowledge base and re-materialize it into app-data.
 * Shared by sidecar startup and POST /knowledge/rematerialize so an activate
 * call takes effect immediately instead of at the next process start. A
 * failure must not throw past the caller's error handling: startup treats it
 * as a log, the route answers 5xx.
 */
function rematerializeActiveKnowledge(): KnowledgeRematerializeResult {
  const active = resolveActiveKnowledge();
  const registry = loadActiveKnowledgeRegistry();
  const fallbackReason = lastActiveKnowledgeFallbackReason();
  if (active.mode === "official" && fallbackReason) {
    // Config/pointer-level degradation; bad-pack load failures already
    // logged their own reason inside loadActiveKnowledgeRegistry.
    console.error(`[coach] knowledge active state fell back to official: ${fallbackReason}`);
  }
  materializeKnowledgeDir(undefined, {
    registry,
    packDisplayName: active.mode === "pack" && fallbackReason === null
      ? activePackDisplayName(active.packId)
      : undefined,
  });
  return active.mode === "pack" && fallbackReason === null
    ? { mode: "pack", packId: active.packId }
    : fallbackReason
    ? { mode: "official", fallbackReason }
    : { mode: "official" };
}

export function startSidecarServer(options: {
  host?: string;
  port?: number;
  authOperations?: ProviderAuthOperationManager;
} = {}): http.Server {
  const host = options.host ?? DEFAULT_SIDECAR_HOST;
  const port = options.port ?? DEFAULT_SIDECAR_PORT;
  // Materialize the active knowledge REGISTRY into app-data so the Coach's
  // plain file tools can browse it (knowledge/index.json). Resolution walks
  // DATA_ROOT/config/knowledge.json (kb-sdk C3): a pack whose registry fails
  // to load falls back to the official base, and the fallback reason lands in
  // the startup log. Idempotent and bound to registry_version; a failure must
  // not keep the sidecar from starting. The backend activate endpoint can
  // re-trigger the same routine via POST /knowledge/rematerialize.
  try {
    rematerializeActiveKnowledge();
  } catch (error) {
    console.error("knowledge materialization failed:", error);
  }
  const server = createSidecarServer({ authOperations: options.authOperations });
  // 60s timer loop for client-side direct quota push (zero-network idle when no membership plan); stopped together on close.
  const stopUsageReportLoop = startUsageReportLoop();
  server.on("close", () => stopUsageReportLoop());
  server.listen(port, host);
  return server;
}
