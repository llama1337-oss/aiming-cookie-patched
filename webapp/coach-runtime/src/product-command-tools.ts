import { createHash } from "node:crypto";
import { loadPiAi } from "./pi-source.ts";
import { isRecord, type CoachToolBridge } from "./contracts.ts";
import { NATIVE_READ_COMMANDS, executeNativeRead } from "./product-commands-native.ts";
import { isNativeEvidenceCommand, executeNativeEvidence, predicateStructureError } from "./evidence-native.ts";
import { isNativeWriteCommand, executeNativeWrite, isNativeAnalysisDeleteCommand, executeNativeAnalysisDelete, isNativeAnalysisRetryCommand, executeNativeAnalysisRetry, type NativeWriteResult } from "./product-commands-write.ts";
import { isNativeEloshapesCommand, executeNativeEloshapes } from "./eloshapes-native.ts";
import { isNativeKovaakScoreCommand, executeNativeKovaakScore, normalizeSteamProfileInput } from "./kovaak-scores-native.ts";
import { isNativeKovaakLeaderboardCommand, executeNativeKovaakLeaderboard } from "./kovaak-leaderboard-native.ts";
import { isNativeAffiliateCommand, executeNativeAffiliate } from "./affiliate-native.ts";
import { isNativeScenarioCommand, executeNativeScenario } from "./scenario-native.ts";
import { isNativePythonAnalysisCommand, executeNativePythonAnalysis, isNativeScenarioEvidenceCommand, executeNativeScenarioEvidence } from "./python-analysis.ts";
import { executeIntroNative, isIntroNativeCommand, userProfileUpdateError } from "./intro-context-native.ts";

type TypeBuilder = {
  Literal(value: string): unknown;
  Object(properties: Record<string, unknown>, options?: Record<string, unknown>): unknown;
  Optional(schema: unknown): unknown;
  String(options?: Record<string, unknown>): unknown;
  Union(schemas: unknown[]): unknown;
};

const { Type } = (await loadPiAi()) as { Type: TypeBuilder };

export const PRODUCT_COMMAND_NAMES = [
  "run.list", "run.get", "history.list", "history.trend", "analysis.get",
  "analysis.compare", "navigation.open", "analysis.create_from_run", "analysis.retry", "analysis.delete",
  "analysis.scenario_evidence",
  "training_plan.generate_draft", "training_plan.save", "training_plan.activate",
  "training_plan.pause", "training_plan.adjust", "training_plan.review", "training_plan.item.add",
  "training_plan.execution.record", "training_plan.retest.record", "teaching_session.update",
  "scenario_memory.set",
  "analysis.metrics.distribution", "analysis.evidence.list", "analysis.evidence.signal_window",
  "analysis.evidence.compare", "analysis.run_facts.get", "analysis.outcomes.timeline",
  "analysis.events.list", "analysis.events.get", "analysis.events.rank",
  "analysis.events.filter", "analysis.events.aggregate", "analysis.events.co_occurrence",
  "analysis.events.sequence", "profile.aiming.snapshot",
  "product.readiness.get",
  "kovaak_scores.lookup", "kovaak_scores.refresh_connected",
  "kovaak_leaderboard.lookup",
  "eloshapes.query", "peripheral_profile.get", "peripheral_profile.update",
  "purchase_links.lookup",
  "scenario.open", "scenario.list", "scenario.search",
  "intro_context.get", "user_profile.get", "user_profile.update",
] as const;
type ProductCommandName = typeof PRODUCT_COMMAND_NAMES[number];
type ProductCommandToolOptions = {
  excludedCommands?: readonly ProductCommandName[];
};
const KOVAAK_SCORE_COMMANDS = new Set<ProductCommandName>([
  "kovaak_scores.lookup", "kovaak_scores.refresh_connected",
]);

const WRITE_COMMANDS = new Set<ProductCommandName>([
  "analysis.create_from_run", "analysis.retry", "analysis.delete", "training_plan.generate_draft",
  "training_plan.save", "training_plan.activate", "training_plan.pause", "training_plan.adjust",
  "training_plan.item.add", "training_plan.execution.record", "training_plan.retest.record",
]);
const PRODUCT_COMMAND_STATUSES = new Set([
  "succeeded", "failed", "cancelled", "needs_confirmation", "unavailable",
]);

function validateBridge(bridge: CoachToolBridge): void {
  const url = new URL(bridge.endpoint);
  if (bridge.schema_version !== "coach_tool_bridge.v1" || url.protocol !== "http:" ||
      !["127.0.0.1", "localhost"].includes(url.hostname) || !url.port ||
      url.pathname !== "/api/coach/tools/execute" || url.search || url.hash) {
    throw new Error("Product command bridge is unavailable");
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function stableKey(bridge: CoachToolBridge, commandName: string, parameters: Record<string, unknown>): string {
  return `turn:${createHash("sha256").update(canonicalJson({ turn: bridge.turn_id, commandName, parameters })).digest("hex")}`;
}

function hasExactKeys(parameters: Record<string, unknown>, keys: string[]): boolean {
  const received = Object.keys(parameters);
  return received.length === keys.length && keys.every((key) => Object.hasOwn(parameters, key));
}

// ── Strict parameter contracts ─────────────────────────────────────────
//
// The 2026-08-16 deep test showed that a fully open `parameters` object makes
// wrong shapes either silently ignored (false-positive answers) or opaque
// errors the model cannot self-correct. The command families below get an
// explicit contract: unknown fields are rejected with the allowed list.
// Requiredness/format of table_ref stays in evidence-native so a missing
// table_ref reaches the model as a structured invalid_parameters result.

const ELOSHAPES_FILTER_KEYS = [
  "weight_max", "size_category", "shape", "front_flare",
  "side_curvature", "hump_placement", "hand_compatibility",
  "brand_search", "model_search", "limit",
] as const;

const EVENTS_LIST_SCOPE = new Set(["whole_run", "evidence_segment"]);
const EVENTS_RANK_DIRECTION = new Set(["asc", "desc"]);
const ANALYSIS_REF_RE = /^analysis:\d+$/;

function unsupportedKeysError(
  parameters: Record<string, unknown>,
  allowed: readonly string[],
  commandName: string,
): string | null {
  const unknown = Object.keys(parameters).filter((key) => !allowed.includes(key));
  if (unknown.length === 0) return null;
  return `unsupported fields: ${commandName} does not accept ${unknown.map((key) => `"${key}"`).join(", ")}; allowed fields: ${allowed.join(", ")}`;
}

function requiredStringError(value: unknown, field: string): string | null {
  return typeof value === "string" && value.length > 0 ? null : `unsupported fields: ${field} must be a non-empty string`;
}

function optionalNumberError(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "number" && Number.isFinite(value) ? null : `unsupported fields: ${field} must be a number`;
}

function stringArrayError(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === "string" && item.length > 0)) {
    return `unsupported fields: ${field} must be a non-empty array of strings`;
  }
  return null;
}

function predicatesError(value: unknown, field: string, required: boolean): string | null {
  if (value === undefined || value === null) {
    return required ? `unsupported fields: ${field} is required — an array of {field, operator, value} predicates (at least one)` : null;
  }
  if (!Array.isArray(value) || (required && value.length === 0)) {
    return `unsupported fields: ${field} must be a non-empty array of {field, operator, value} predicates`;
  }
  for (let i = 0; i < value.length; i++) {
    const error = predicateStructureError(value[i], `${field}[${i}]`);
    if (error) return `unsupported fields: ${error}`;
  }
  return null;
}

function eventsCommandError(commandName: ProductCommandName, parameters: Record<string, unknown>): string | null {
  if (commandName === "analysis.events.list") {
    const unknown = unsupportedKeysError(parameters, ["analysis_ref", "scope", "segment_ref", "event_kinds", "limit"], commandName);
    if (unknown) return unknown;
    if (typeof parameters.analysis_ref !== "string" || !ANALYSIS_REF_RE.test(parameters.analysis_ref)) {
      return 'unsupported fields: analysis_ref must be "analysis:<id>"';
    }
    if (parameters.scope !== undefined && parameters.scope !== null && !EVENTS_LIST_SCOPE.has(parameters.scope as string)) {
      return `unsupported fields: scope must be one of ${[...EVENTS_LIST_SCOPE].join(", ")}`;
    }
    return stringArrayError(parameters.event_kinds, "event_kinds") ?? optionalNumberError(parameters.limit, "limit");
  }
  if (commandName === "analysis.events.get") {
    const unknown = unsupportedKeysError(parameters, ["table_ref", "event_ref"], commandName);
    if (unknown) return unknown;
    // table_ref requiredness/format is validated natively so the model gets
    // the structured invalid_parameters result (Bug 5).
    return requiredStringError(parameters.event_ref, "event_ref");
  }
  if (commandName === "analysis.events.rank") {
    const unknown = unsupportedKeysError(parameters, ["table_ref", "field", "direction", "predicates", "limit"], commandName);
    if (unknown) return unknown;
    if (parameters.direction !== undefined && parameters.direction !== null && !EVENTS_RANK_DIRECTION.has(parameters.direction as string)) {
      return `unsupported fields: direction must be one of ${[...EVENTS_RANK_DIRECTION].join(", ")}`;
    }
    return requiredStringError(parameters.field, "field")
      ?? predicatesError(parameters.predicates, "predicates", false)
      ?? optionalNumberError(parameters.limit, "limit");
  }
  if (commandName === "analysis.events.filter") {
    const unknown = unsupportedKeysError(parameters, ["table_ref", "predicates", "limit"], commandName);
    if (unknown) return unknown;
    return predicatesError(parameters.predicates, "predicates", true) ?? optionalNumberError(parameters.limit, "limit");
  }
  if (commandName === "analysis.events.aggregate") {
    const unknown = unsupportedKeysError(parameters, ["table_ref", "fields", "group_by"], commandName);
    if (unknown) return unknown;
    return stringArrayError(parameters.fields, "fields");
  }
  if (commandName === "analysis.events.co_occurrence") {
    const unknown = unsupportedKeysError(parameters, ["table_ref", "left", "right", "relation"], commandName);
    if (unknown) return unknown;
    // left/right are single predicates, not arrays.
    for (const label of ["left", "right"] as const) {
      const error = predicateStructureError(parameters[label], label);
      if (error) return `unsupported fields: ${error}`;
    }
    return null;
  }
  // analysis.events.sequence
  const unknown = unsupportedKeysError(parameters, ["table_ref", "fields", "mode"], commandName);
  if (unknown) return unknown;
  return stringArrayError(parameters.fields, "fields");
}

/** Returns a rejection message for invalid parameters, or null when valid. */
function commandParameterError(commandName: ProductCommandName, parameters: Record<string, unknown>): string | null {
  if (commandName === "kovaak_scores.lookup") {
    if (!hasExactKeys(parameters, ["profile_ref"])) return 'unsupported fields: kovaak_scores.lookup takes exactly "profile_ref"';
    if (typeof parameters.profile_ref !== "string" ||
        !(
          /^steam_profile:[1-9]\d*$/.test(parameters.profile_ref) ||
          /^\d{17}$/.test(parameters.profile_ref) ||
          /^https:\/\/steamcommunity\.com\/profiles\/\d{17}\/?$/.test(parameters.profile_ref)
        )) {
      return "unsupported fields: profile_ref must be a steam_profile ref, a 17-digit Steam ID, or a steamcommunity profile URL";
    }
    return null;
  }
  if (commandName === "kovaak_scores.refresh_connected") {
    return hasExactKeys(parameters, []) ? null : "unsupported fields: kovaak_scores.refresh_connected takes no parameters";
  }
  if (commandName === "kovaak_leaderboard.lookup") {
    const unknown = unsupportedKeysError(
      parameters,
      ["leaderboard_id", "scenario_name", "profile_ref", "score"],
      commandName,
    );
    if (unknown) return unknown;
    const hasId = parameters.leaderboard_id !== undefined && parameters.leaderboard_id !== null;
    const hasName = parameters.scenario_name !== undefined && parameters.scenario_name !== null;
    if (hasId === hasName) {
      return 'unsupported fields: kovaak_leaderboard.lookup requires exactly one of "leaderboard_id" or "scenario_name"';
    }
    if (hasId) {
      if (typeof parameters.leaderboard_id !== "number" || !Number.isInteger(parameters.leaderboard_id) || parameters.leaderboard_id <= 0) {
        return "unsupported fields: leaderboard_id must be a positive integer";
      }
    } else {
      const nameError = requiredStringError(parameters.scenario_name, "scenario_name");
      if (nameError) return nameError;
    }
    const hasProfile = parameters.profile_ref !== undefined && parameters.profile_ref !== null;
    const hasScore = parameters.score !== undefined && parameters.score !== null;
    if (hasProfile && hasScore) {
      return 'unsupported fields: kovaak_leaderboard.lookup accepts only one of "profile_ref" or "score"';
    }
    if (hasProfile) {
      const profileError = requiredStringError(parameters.profile_ref, "profile_ref");
      if (profileError) return profileError;
      if (normalizeSteamProfileInput(parameters.profile_ref as string) === null) {
        return "unsupported fields: profile_ref must be a 17-digit Steam ID or a steamcommunity profile URL";
      }
    }
    if (hasScore && (typeof parameters.score !== "number" || !Number.isFinite(parameters.score) || parameters.score < 0)) {
      return "unsupported fields: score must be a non-negative number";
    }
    return null;
  }
  if (commandName === "eloshapes.query") {
    return unsupportedKeysError(parameters, ELOSHAPES_FILTER_KEYS, commandName)
      ?? optionalNumberError(parameters.weight_max, "weight_max")
      ?? optionalNumberError(parameters.limit, "limit");
  }
  if (commandName === "training_plan.generate_draft") {
    const unknown = unsupportedKeysError(parameters, ["plan_payload", "evidence_refs", "verification_targets"], commandName);
    if (unknown) return unknown;
    if (parameters.plan_payload === undefined || typeof parameters.plan_payload !== "object" || Array.isArray(parameters.plan_payload)) {
      return 'unsupported fields: training_plan.generate_draft requires "plan_payload" (the draft plan object), e.g. {plan_payload: {...}}';
    }
    return null;
  }
  if (commandName === "scenario.open") {
    if (!hasExactKeys(parameters, ["scenario_name"])) return 'unsupported fields: scenario.open takes exactly "scenario_name"';
    return requiredStringError(parameters.scenario_name, "scenario_name");
  }
  if (commandName === "scenario.list") {
    return hasExactKeys(parameters, []) ? null : "unsupported fields: scenario.list takes no parameters";
  }
  if (commandName === "scenario.search") {
    const unknown = unsupportedKeysError(parameters, ["query", "limit"], commandName);
    if (unknown) return unknown;
    const queryError = requiredStringError(parameters.query, "query");
    if (queryError) return queryError;
    if (parameters.limit === undefined || parameters.limit === null) return null;
    if (typeof parameters.limit !== "number" || !Number.isInteger(parameters.limit) || parameters.limit <= 0) {
      return "unsupported fields: limit must be a positive integer";
    }
    return null;
  }
  if (commandName === "intro_context.get") {
    return hasExactKeys(parameters, []) ? null : "unsupported fields: intro_context.get takes no parameters";
  }
  if (commandName === "user_profile.get") {
    return hasExactKeys(parameters, []) ? null : "unsupported fields: user_profile.get takes no parameters";
  }
  if (commandName === "user_profile.update") {
    return userProfileUpdateError(parameters);
  }
  if (commandName.startsWith("analysis.events.")) {
    return eventsCommandError(commandName, parameters);
  }
  return null;
}

function safeCommandEvent(result: Record<string, unknown>, commandName: string) {
  if (result.schema_version !== "coach_product_command_result.v1" || typeof result.command_id !== "string" ||
      typeof result.status !== "string" || !PRODUCT_COMMAND_STATUSES.has(result.status) ||
      typeof result.audit_ref !== "string") {
    throw new Error("Product command returned an invalid result");
  }
  const isKovaakScoreCommand = KOVAAK_SCORE_COMMANDS.has(commandName as ProductCommandName);
  return {
    type: "product_command" as const,
    command_id: result.command_id,
    command_name: commandName,
    status: result.status,
    result_ref: typeof result.result_ref === "string" ? result.result_ref : null,
    audit_ref: result.audit_ref,
    ui_event: !isKovaakScoreCommand && isRecord(result.ui_event) ? result.ui_event : null,
    warning_or_error: !isKovaakScoreCommand && isRecord(result.warning_or_error) ? result.warning_or_error : null,
    ...(result.authorization_source === "explicit_user_request" ? {
      authorization_source: "explicit_user_request" as const,
    } : {}),
  };
}

type NativeCommandResult = {
  // Native commands use the same three-state convention as everything else;
  // "unavailable" (upstream/file missing) is a first-class outcome.
  status: "succeeded" | "failed" | "unavailable";
  result?: unknown;
  result_ref?: string;
  warning_or_error?: { code: string; message: string };
};

// Each subcommand has a row limit (LIST_MAX=200 etc.) but no total byte limit. The cap is calibrated to the fully loaded design case:
// query calibration: signal_window with 4 channels x 600 points serializes to ≈85KB measured, events.list with 200 rows
// ≈32KB; both must pass intact. 96K only blocks truly runaway returns (before capping, a full read of
// evidence.json could reach several hundred KB). Once persisted into the session, results are resent every turn within the window,
// which in practice pushed requests to over a hundred thousand tokens (one root cause of the 2026-09-06 relay-station beta incident).
const COMMAND_RESULT_MAX_CHARS = 96_000;

function capResultText(text: string): string {
  if (text.length <= COMMAND_RESULT_MAX_CHARS) return text;
  return `${text.slice(0, COMMAND_RESULT_MAX_CHARS)
  }\n...[Result exceeded limit and was truncated: original was ${text.length} characters. Re-query with narrower parameters (fewer rows/fields/shorter time window)]`;
}

export { capResultText };

function nativeToToolResult(commandName: string, nativeResult: NativeCommandResult) {
  const uiEvent = isRecord(nativeResult.result)
    && nativeResult.result.schema_version === "coach_ui_event.v1"
    ? nativeResult.result
    : null;
  const event = {
    type: "product_command" as const,
    command_id: `native:${commandName}:${Date.now()}`,
    command_name: commandName,
    status: nativeResult.status,
    result_ref: nativeResult.result_ref ?? null,
    audit_ref: "native",
    ui_event: uiEvent,
    warning_or_error: nativeResult.warning_or_error ?? null,
  };
  const responseText = JSON.stringify({
    schema_version: "coach_product_command_result.v1",
    command_id: event.command_id,
    status: nativeResult.status,
    audit_ref: "native",
    ...(nativeResult.result_ref ? { result_ref: nativeResult.result_ref } : {}),
    ...(nativeResult.result !== undefined ? { result: nativeResult.result } : {}),
    ...(nativeResult.warning_or_error ? { warning_or_error: nativeResult.warning_or_error } : {}),
  });
  return { content: [{ type: "text", text: capResultText(responseText) }], details: { event } };
}

function writeResultToToolResult(commandName: string, result: NativeWriteResult) {
  const event = {
    type: "product_command" as const,
    command_id: result.command_id,
    command_name: commandName,
    status: result.status,
    result_ref: result.result_ref ?? null,
    audit_ref: result.audit_ref,
    ui_event: result.ui_event ?? null,
    warning_or_error: result.warning_or_error ?? null,
  };
  const responseObj: Record<string, unknown> = {
    schema_version: "coach_product_command_result.v1",
    command_id: result.command_id,
    status: result.status,
    audit_ref: result.audit_ref,
  };
  if (result.result_ref !== undefined) responseObj.result_ref = result.result_ref;
  if (result.result !== undefined) responseObj.result = result.result;
  if (result.ui_event) responseObj.ui_event = result.ui_event;
  if (result.warning_or_error) responseObj.warning_or_error = result.warning_or_error;
  return { content: [{ type: "text", text: capResultText(JSON.stringify(responseObj)) }], details: { event } };
}

export function createProductCommandTool(
  bridge: CoachToolBridge | null,
  options: ProductCommandToolOptions & { ownerId?: string } = {},
) {
  const ownerId = options.ownerId ?? "";
  if (bridge) validateBridge(bridge);
  const excludedCommands = new Set(options.excludedCommands ?? []);
  const commandNames = PRODUCT_COMMAND_NAMES.filter((name) => !excludedCommands.has(name));
  const commandSchema = Type.Union(commandNames.map((name) => Type.Literal(name)));

  return {
    name: "run_product_command",
    label: "Run product command",
    description: "Query analysis data, navigate, or prepare training actions. Evidence: call analysis.evidence.list (pass only analysis_ref); it returns each segment_ref and its available_channels. Events: call analysis.events.list (pass analysis_ref and scope); table results include table_ref and field_catalog. KovaaK scores: for kovaak_scores.lookup, pass as profile_ref the user-provided 17-digit Steam ID or steamcommunity.com profile link. Rank/percentile of a scenario among all players: for kovaak_leaderboard.lookup pass either leaderboard_id or scenario_name (one of the two), then optionally pass profile_ref (same format as above) to locate that player's official rank, or pass score to locate a given score; if neither is passed, only the top score, the leaderboard median score and the total player count are returned. Parameter shape essentials: the table_ref of analysis.events.* table commands looks like analysis:<id>:table:<event_kind> (use the raw value returned by events.list); predicates is an array of [{field, operator, value}], operator is one of eq/lt/lte/gt/gte/between/available/unavailable, and filter needs at least one predicate; eloshapes.query only accepts weight_max, size_category, shape, front_flare, side_curvature, hump_placement, hand_compatibility, brand_search, model_search, limit; purchase_links.lookup only accepts items (1-6 of {brand, model, variant?} or {q}) and returns Taobao/Pinduoduo affiliate short purchase links, with the platform set to null when there is no match; scenario.list takes no parameters and returns the list of KovaaK scenario names installed on this machine (to see what the user has installed locally); scenario.search takes query (scenario name keywords) and optional limit (default 10, max 20), fuzzy-searches the official scenario library (175K scenarios), and returns metadata such as scenario name, leaderboard_id and playcount (use it for scenarios not installed locally) — combine the two when recommending: prefer scenarios installed locally from scenario.list, and for ones not installed use scenario.search to find official scenarios and mark them “subscribe/download in KovaaKs first”; scenario.open only accepts scenario_name (a locally installed scenario name) and sends a UI event so the frontend opens KovaaK — **you must get the user's consent before opening; never open it automatically**; training_plan.generate_draft must be passed a plan_payload object; intro_context.get / user_profile.get take no parameters, and user_profile.update only accepts the whitelisted fields games, experience, self_assessment, goal, steam_profile_url. Unknown parameters are rejected with a list of allowed fields. Do not guess refs; only use refs that have been returned. Never submit paths, credentials or arbitrary payloads.",
    parameters: Type.Object({
      command_name: commandSchema,
      parameters: Type.Object({}, { additionalProperties: true }),
      idempotency_key: Type.Optional(Type.String({ maxLength: 256 })),
      instruction_quote: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    }, { additionalProperties: false }),
    async execute(_id: string, params: {
      command_name: ProductCommandName;
      parameters: Record<string, unknown>;
      idempotency_key?: string;
      instruction_quote?: string;
    }, signal?: AbortSignal) {
      if (!commandNames.includes(params.command_name)) {
        throw new Error("Product command is not available for this turn");
      }
      if (!isRecord(params.parameters)) {
        throw new Error("Product command contains unsupported fields");
      }
      const parameterError = commandParameterError(params.command_name, params.parameters);
      if (parameterError) {
        throw new Error(parameterError);
      }

      // Native read commands: read JSON files directly, skip the HTTP bridge.
      if (NATIVE_READ_COMMANDS.has(params.command_name)) {
        const nativeResult = executeNativeRead(params.command_name, params.parameters, ownerId);
        return nativeToToolResult(params.command_name, nativeResult);
      }

      // Native evidence commands: read artifact from filesystem, skip the HTTP bridge.
      if (isNativeEvidenceCommand(params.command_name)) {
        const nativeResult = executeNativeEvidence(params.command_name, params.parameters, ownerId);
        return nativeToToolResult(params.command_name, nativeResult);
      }

      // Native write commands: write JSON files directly, skip the HTTP bridge.
      if (isNativeWriteCommand(params.command_name)) {
        let idempotencyKey = params.idempotency_key;
        if (!idempotencyKey && bridge) {
          idempotencyKey = stableKey(bridge, params.command_name, params.parameters);
        } else if (!idempotencyKey) {
          // No bridge — generate a stable key scoped to owner + command + params.
          idempotencyKey = `native:${createHash("sha256").update(canonicalJson({ owner: ownerId, commandName: params.command_name, parameters: params.parameters })).digest("hex")}`;
        }
        const nativeResult = executeNativeWrite(params.command_name, params.parameters, ownerId, idempotencyKey);
        return writeResultToToolResult(params.command_name, nativeResult);
      }

      // Native analysis delete: HTTP DELETE to the Python backend so the session,
      // managed workspace, and tombstone are removed together, then the local
      // progressive-disclosure directory is cleaned up.
      if (isNativeAnalysisDeleteCommand(params.command_name)) {
        let idempotencyKey = params.idempotency_key;
        if (!idempotencyKey) {
          idempotencyKey = `native:${createHash("sha256").update(canonicalJson({ owner: ownerId, commandName: params.command_name, parameters: params.parameters })).digest("hex")}`;
        }
        const nativeResult = await executeNativeAnalysisDelete(
          params.command_name, params.parameters, ownerId, idempotencyKey, signal,
        );
        return writeResultToToolResult(params.command_name, nativeResult);
      }

      // Native Python analysis trigger: HTTP to the Python backend, skip the bridge.
      if (isNativePythonAnalysisCommand(params.command_name)) {
        let idempotencyKey = params.idempotency_key;
        if (!idempotencyKey) {
          idempotencyKey = `native:${createHash("sha256").update(canonicalJson({ owner: ownerId, commandName: params.command_name, parameters: params.parameters })).digest("hex")}`;
        }
        const nativeResult = await executeNativePythonAnalysis(
          params.command_name, params.parameters, ownerId, idempotencyKey, signal,
        );
        return writeResultToToolResult(params.command_name, nativeResult);
      }

      // [2026-10-04] Coach judgment system, part one: read-only commands for categorized evidence packs (HTTP GET to the
      // Python backend, not queued and not run). No side effects, no idempotency key needed.
      if (isNativeScenarioEvidenceCommand(params.command_name)) {
        const nativeResult = await executeNativeScenarioEvidence(
          params.command_name, params.parameters, ownerId, signal,
        );
        return writeResultToToolResult(params.command_name, nativeResult);
      }

      // Native analysis retry: HTTP POST to the Python backend so the failed
      // session is re-enqueued through the shared product command handler.
      if (isNativeAnalysisRetryCommand(params.command_name)) {
        let idempotencyKey = params.idempotency_key;
        if (!idempotencyKey) {
          idempotencyKey = `native:${createHash("sha256").update(canonicalJson({ owner: ownerId, commandName: params.command_name, parameters: params.parameters })).digest("hex")}`;
        }
        const nativeResult = await executeNativeAnalysisRetry(
          params.command_name, params.parameters, ownerId, idempotencyKey, signal,
        );
        return writeResultToToolResult(params.command_name, nativeResult);
      }

      // Native eloshapes query: read artifact files, skip the HTTP bridge.
      if (isNativeEloshapesCommand(params.command_name)) {
        const nativeResult = executeNativeEloshapes(params.command_name, params.parameters);
        return nativeToToolResult(params.command_name, nativeResult);
      }

      // Native KovaaK scores: async HTTP call to KovaaK API, skip the HTTP bridge.
      if (isNativeKovaakScoreCommand(params.command_name)) {
        // lookup takes the user-provided 17-digit Steam ID or steamcommunity
        // profile URL directly (or a turn-scoped steam_profile ref when the
        // caller supplies one); refresh_connected reads steam_id from config.
        const nativeResult = await executeNativeKovaakScore(
          params.command_name, params.parameters, ownerId,
        );
        return nativeToToolResult(params.command_name, nativeResult);
      }

      // Native KovaaK scenario leaderboard: async HTTP calls to the public
      // kovaaks.com board endpoints (rank + percentile), skip the HTTP bridge.
      if (isNativeKovaakLeaderboardCommand(params.command_name)) {
        const nativeResult = await executeNativeKovaakLeaderboard(
          params.command_name, params.parameters,
        );
        return nativeToToolResult(params.command_name, nativeResult);
      }

      // Native purchase links: async HTTP call to the affiliate-links worker,
      // skip the HTTP bridge. Returns unavailable when not configured or on failure; the skill degradation chain provides the fallback.
      if (isNativeAffiliateCommand(params.command_name)) {
        const nativeResult = await executeNativeAffiliate(params.command_name, params.parameters);
        return nativeToToolResult(params.command_name, nativeResult);
      }

      // Native scenario commands: list local KovaaK scenarios / emit a
      // scenario-open UI event. No HTTP bridge.
      if (isNativeScenarioCommand(params.command_name)) {
        const nativeResult = await executeNativeScenario(params.command_name, params.parameters);
        return nativeToToolResult(params.command_name, nativeResult);
      }

      // Native Intro Session data: talk to the Python backend directly over
      // HTTP (intro-context summary + user-profile read/write).
      if (isIntroNativeCommand(params.command_name)) {
        const nativeResult = await executeIntroNative(
          params.command_name, params.parameters, ownerId, signal,
        );
        return nativeToToolResult(params.command_name, nativeResult);
      }

      if (!bridge) {
        throw new Error("Product command bridge is unavailable");
      }

      // Bridge path for write/evidence commands.
      const isKovaakScoreCommand = KOVAAK_SCORE_COMMANDS.has(params.command_name);
      const body: Record<string, unknown> = {
        command_name: params.command_name,
        parameters: params.parameters,
      };
      if (WRITE_COMMANDS.has(params.command_name)) body.idempotency_key = params.idempotency_key || stableKey(bridge, params.command_name, params.parameters);
      if (params.instruction_quote !== undefined) body.instruction_quote = params.instruction_quote;
      const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${bridge.bearer_token}` };
      if (bridge.desktop_token) headers["X-Aiming-Cookie-Desktop-Token"] = bridge.desktop_token;
      let parsed: unknown;
      try {
        const response = await fetch(bridge.endpoint, { method: "POST", headers, body: JSON.stringify(body), signal });
        parsed = await response.json();
        if (!response.ok) throw new Error("backend rejected command");
      } catch {
        throw new Error("Product command bridge request failed");
      }
      if (!isRecord(parsed)) {
        throw new Error("Product command returned an invalid result");
      }
      const event = safeCommandEvent(parsed, params.command_name);
      const providerResult = { ...parsed };
      delete providerResult.confirmation;
      const responseText = JSON.stringify(providerResult);
      return { content: [{ type: "text", text: responseText }], details: { event } };
    },
  };
}
