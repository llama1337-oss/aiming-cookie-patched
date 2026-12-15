export const COACH_RUNTIME_TURN_SCHEMA_V1 = "coach_runtime_turn.v1" as const;
export const COACH_RUNTIME_TURN_SCHEMA = COACH_RUNTIME_TURN_SCHEMA_V1;
export const PROVIDER_CATALOG_SCHEMA = "coach_provider_catalog.v1" as const;
export const PROVIDER_PROFILE_STATUS_SCHEMA = "coach_provider_profile_status.v1" as const;
export const PROVIDER_AUTH_CAPABILITIES_SCHEMA = "coach_provider_auth_capabilities.v1" as const;
export const PROVIDER_AUTH_OPERATION_SCHEMA = "coach_provider_auth_operation.v1" as const;
export const PROVIDER_AUTH_RESULT_SCHEMA = "coach_provider_auth_result.v1" as const;
export const COACH_DIAGNOSTIC_CONTEXT_V1_SCHEMA = "coach_diagnostic_context.v1" as const;
export const COACH_DIAGNOSTIC_CONTEXT_V2_SCHEMA = "coach_diagnostic_context.v2" as const;
export const COACH_DIAGNOSTIC_CONTEXT_V3_SCHEMA = "coach_diagnostic_context.v3" as const;
export const PROVIDER_MODEL_SWITCH_SCHEMA = "coach_provider_model_switch.v1" as const;

import type { CoachPresentation } from "./presentation/types.ts";

// Model lock for Aiming Cookie's official membership tier (contract §0: the sub and
// boost tokens both map to this one model; since 1.4.19 it is locked to
// deepseek-v4.1-flash, and legacy profiles still on deepseek-v4-flash are migrated
// silently by provider-store's self-healing read). The constants live in contracts
// (the lowest-level shared module) and provider-models re-exports them —
// provider-store's self-healing read needs them, but the store must not depend back
// on the resolver's heavy graph (provider-models statically imports all of pinned Pi).
export const AIMING_COOKIE_RELAY_PROVIDER_ID = "aiming-cookie-relay";
export const AIMING_COOKIE_RELAY_MODEL_ID = "deepseek-v4.1-flash";

/**
 * Tool names that must never reach the Coach model: shell/process execution and
 * file mutation. Text the model reads (fetched pages, web search results, files)
 * must not be able to run commands or rewrite files on the user's machine.
 * Read-only tools (read/ls/grep/find) stay allowed: the Coach reads analyses/,
 * knowledge/ and skills/<name>/SKILL.md through them. Product state changes go
 * through run_product_command.
 *
 * Enforced in turn.ts: the tool list is filtered with isToolForbidden() before it
 * is handed to the AgentHarness, so a forbidden tool is never registered.
 */
export const FORBIDDEN_TOOL_NAMES: ReadonlySet<string> = new Set([
  "bash", "shell", "exec", "write", "edit",
  "write_file", "apply_patch", "filesystem", "coding-agent", "coding_agent",
]);

/** Case-insensitive: "Bash" is the same capability as "bash". */
export function isToolForbidden(name: string): boolean {
  return FORBIDDEN_TOOL_NAMES.has(name.toLowerCase());
}

export type CoachToolBridge = {
  schema_version: "coach_tool_bridge.v1";
  turn_id: string;
  endpoint: string;
  bearer_token: string;
  desktop_token?: string;
  expires_at: string;
  user_message_ref: string;
};

export type CoachRuntimeToolEvent =
  | {
      type: "knowledge";
      registry_version: string;
      topic: string | null;
      issue_signal: string | null;
      entry_refs: string[];
      entry_versions: number[];
      source_refs: string[];
      source_levels: string[];
      section_refs: string[];
      claim_refs: string[];
      claim_levels: string[];
      max_claim_levels: string[];
    }
  | {
      type: "product_command";
      command_id: string;
      command_name: string;
      status: string;
      result_ref: string | null;
      audit_ref: string;
      ui_event: Record<string, unknown> | null;
      warning_or_error: Record<string, unknown> | null;
    }
  | {
      /** A model `read` of SKILL.md counts as loading that skill (the system prompt's
       * available_skills location points at that file); only the first load per run
       * is recorded, for live evaluation and the frontend workflow display. */
      type: "skill";
      skill_name: string;
    };

export type CoachRuntimeMessage = {
  role: "user" | "assistant" | "system";
  content: string;
};

export const TEACHING_TURN_CONTRACT_SCHEMA = "coach_teaching_turn.v1" as const;

export type TeachingPhase =
  | "intake"
  | "hypothesize"
  | "teach"
  | "await_teach_back"
  | "teach_back_repair"
  | "practice_ready"
  | "await_execution_confirmation"
  | "retest_ready"
  | "await_retest_confirmation"
  | "revise"
  | "follow_up"
  | "paused"
  | "stopped_for_discomfort";

export type TeachingQuestionKind =
  | "none"
  | "discriminator"
  | "teach_back"
  | "teach_back_repair"
  | "follow_up";

export type TeachingAllowedCommand =
  | "training_plan.item.add"
  | "training_plan.execution.record"
  | "training_plan.retest.record";

export type TeachingRetestIntent = "none" | "immediate_matched" | "delayed_matched" | "near_transfer";
export type TeachingRetestComparability = "unresolved" | "comparable" | "not_comparable" | "not_requested";
export type TeachingRevisionDecision = "retain" | "lower" | "reject";
export type TeachingEvidenceStrength = "limited" | "supported" | "repeated";
export type TeachingEvidenceKind = "measured" | "self_reported" | "observed" | "inferred" | "external";
export type TeachingEvidence = { kind: TeachingEvidenceKind; text: string; refs: string[] };
export type TeachingCounterevidenceStatus = "not_observed" | "observed";
export type TeachingDiscriminator = {
  kind: "question" | "experiment";
  prompt: string;
};

export type TeachingPreparedPlanItem = {
  diagnosis_ref: string;
  knowledge_ref: string;
  scenario_profile_ref: string;
  baseline_metric_ref: string;
  expected_direction: "lower_better" | "higher_better" | "target_band" | "descriptive_only" | "comparison_only";
  practice_condition: string;
  cue: string;
  dose_guardrail: string;
  matched_retest_ref: string;
  near_transfer_retest_ref: string;
  review_date: string;
};

export type TeachingNextRecommendation = {
  scenario_name: string;
  scenario_profile_ref: string | null;
  message: string;
};

export type TeachingTurnContract = {
  schema_version: typeof TEACHING_TURN_CONTRACT_SCHEMA;
  session_ref: string;
  session_version: number;
  phase: TeachingPhase;
  problem_id: string | null;
  problem_label: string | null;
  evidence_strength: TeachingEvidenceStrength;
  supporting_evidence: Array<string | TeachingEvidence>;
  counterevidence_status: TeachingCounterevidenceStatus;
  counterevidence: string[];
  observation: string | null;
  primary_candidate: string | null;
  alternatives: string[];
  cue: string | null;
  changed_variable: string | null;
  active_item_ref: string | null;
  prepared_plan_ref: string | null;
  prepared_item: TeachingPreparedPlanItem | null;
  next_recommendation: TeachingNextRecommendation | null;
  question_kind: TeachingQuestionKind;
  question: string | null;
  allowed_command: TeachingAllowedCommand | null;
  confirmation_intent: "none" | "execution" | "retest";
  retest: {
    intent: TeachingRetestIntent;
    comparability_required: boolean;
    comparability: TeachingRetestComparability;
    revision_decision: TeachingRevisionDecision | null;
  };
  ratio_sources: Array<{ label: string; value: number }>;
  approved_dose: string | null;
  discriminator: TeachingDiscriminator | null;
  soft_start: boolean;
};

/** Legacy v0 OpenAI-compatible model shape, retained only for migration compatibility. */
export type CoachRuntimeModelConfig = {
  base_url: string;
  api_key_env: string;
  model_id: string;
  context_window: number;
  max_tokens: number;
};

export type ApiKeyCredential = {
  type: "api_key";
  key?: string;
  env?: Record<string, string>;
};

export type OAuthCredential = {
  type: "oauth";
  access: string;
  refresh: string;
  expires: number;
  [key: string]: unknown;
};

/** Pinned Pi's current type-tagged provider credential union. */
export type ProviderCredential = ApiKeyCredential | OAuthCredential;

/**
 * Semantic levels of the profile-level reasoning effort knob exposed to the UI.
 * xhigh/max are Pi-internal levels and are not offered to users; "off" = thinking
 * explicitly disabled, absent = keep the runtime default (reasoning models fall back
 * to a high level; see the deepseek regression background in turn.ts
 * defaultThinkingLevel).
 */
export type CoachReasoningEffort = "minimal" | "low" | "medium" | "high" | "off";

export type BuiltinProviderProfile = {
  kind: "builtin";
  /** User-chosen display name; when absent (legacy profiles) the projection falls back to provider_id. */
  name?: string;
  provider_id: string;
  model_id: string;
  /** Per-profile thinking knob (see CoachReasoningEffort); absent = runtime default. */
  reasoning_effort?: CoachReasoningEffort;
  /** Runtime-only credential injected into a request-scoped Pi CredentialStore. */
  credential?: ProviderCredential;
  /** Migration compatibility; normalized to an api_key credential during parsing. */
  api_key?: string;
};

export type CustomOpenAiCompatibleProfile = {
  kind: "custom_openai_compatible";
  provider_id: string;
  provider_name: string;
  base_url: string;
  model_id: string;
  /** Per-profile thinking knob (see CoachReasoningEffort); absent = runtime default. */
  reasoning_effort?: CoachReasoningEffort;
  /** Limits returned by this Provider's model discovery response. */
  context_window?: number;
  max_tokens?: number;
  /** Persisted model discovery results (Diandian's call, 0912): shown directly on the details page, refreshed when models are fetched. */
  discovered_models?: CustomProviderModel[];
  /** Custom providers require an api_key credential. */
  credential?: ApiKeyCredential;
  /** Migration compatibility; normalized to an api_key credential during parsing. */
  api_key?: string;
};

export type CustomAnthropicCompatibleProfile = {
  kind: "custom_anthropic_compatible";
  provider_id: string;
  provider_name: string;
  base_url: string;
  model_id: string;
  /** Per-profile thinking knob (see CoachReasoningEffort); absent = runtime default. */
  reasoning_effort?: CoachReasoningEffort;
  /** Limits returned by this Provider's model discovery response. */
  context_window?: number;
  max_tokens?: number;
  /** Persisted model discovery results (Diandian's call, 0912): shown directly on the details page, refreshed when models are fetched. */
  discovered_models?: CustomProviderModel[];
  /** Custom providers require an api_key credential. */
  credential?: ApiKeyCredential;
  /** Migration compatibility; normalized to an api_key credential during parsing. */
  api_key?: string;
};

export type CoachRuntimeProviderProfile =
  | BuiltinProviderProfile
  | CustomOpenAiCompatibleProfile
  | CustomAnthropicCompatibleProfile;

export type CoachRuntimeTurnRequest = {
  schema_version: typeof COACH_RUNTIME_TURN_SCHEMA_V1;
  run_id: string;
  /** Stable opaque Coach thread identity forwarded to Pi for provider affinity. */
  session_id?: string;
  user_id: string;
  messages: CoachRuntimeMessage[];
  analysis_summary: string | null;
  system_prompt?: string;
  /** Structured analysis references (picked from the frontend reference menu): same
      effect as analysis:N in the message text, but the user interface no longer shows
      machine codes (Diandian, 0911). */
  context_refs?: string[];
  model: CoachRuntimeProviderProfile;
  tool_bridge?: CoachToolBridge;
  teaching_turn?: TeachingTurnContract;
};

export type CoachRuntimeTurnSchema = typeof COACH_RUNTIME_TURN_SCHEMA_V1;

export type CoachRuntimeError = {
  category: string;
  code: string;
  message: string;
  retryable: boolean;
};

/**
 * Provider usage that pi attaches to every assistant message (audit #20). Missing
 * fields are null, never padded with 0 — 0 is a real measurement, null means "this
 * provider did not report it".
 */
export type CoachRuntimeUsage = {
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  reasoning_tokens: number | null;
  total_tokens: number | null;
  cost: number | null;
};

export type CoachRuntimeTurnResponse = {
  schema_version: CoachRuntimeTurnSchema;
  run_id: string | null;
  ok: boolean;
  reply: string | null;
  partial_reply: string | null;
  error: CoachRuntimeError | null;
  /** Provider usage of the final assistant message; null when unavailable. */
  usage: CoachRuntimeUsage | null;
  notes: string[];
  tool_events: CoachRuntimeToolEvent[];
  /** Analysis ids the turn engaged with via file reads (`analysis:{id}`). */
  analysis_refs: string[];
  /**
   * Non-subject deep reads (`analysis:{id}`): analyses the AI read as history
   * references this turn. Frontend fallback for @time links in summary /
   * comparison conversations where analysis_refs is empty — viewable, but
   * they are NOT "This discussion" subjects.
   */
  deep_read_analysis_refs: string[];
  /**
   * coach_presentation.v1 display projection (ARCHITECTURE §5.3): the final
   * snapshot on the success path; on failure/stop paths the caller closes out with
   * the last streamed snapshot. Legacy callers ignore it.
   */
  presentation?: CoachPresentation | null;
};

export type ProviderAuthMode = "api_key" | "oauth" | "ambient";

export type ProviderApiKeyAuthCapability = {
  name: string;
  interactive: boolean;
};

export type ProviderOAuthAuthCapability = {
  name: string;
  refresh: true;
};

export type ProviderAuthCapability = {
  provider_id: string;
  provider_name: string;
  auth_modes: ProviderAuthMode[];
  api_key_auth: ProviderApiKeyAuthCapability | null;
  oauth_auth: ProviderOAuthAuthCapability | null;
};

export type ProviderAuthCapabilitiesResponse = {
  schema_version: typeof PROVIDER_AUTH_CAPABILITIES_SCHEMA;
  providers: ProviderAuthCapability[];
};

export type ProviderCatalogModel = {
  model_id: string;
  model_name: string;
  api: string;
  provider_id: string;
  base_url: string;
  reasoning: boolean;
  /** UI semantic levels this model actually supports (pi getSupportedThinkingLevels ∩ the five-level allowlist). */
  reasoning_efforts: CoachReasoningEffort[];
  input: string[];
  context_window: number;
  max_tokens: number;
};

export type ProviderCatalogEntry = ProviderAuthCapability & {
  base_url: string | null;
  models: ProviderCatalogModel[];
};

export type ProviderCatalogResponse = {
  schema_version: typeof PROVIDER_CATALOG_SCHEMA;
  providers: ProviderCatalogEntry[];
};

export type CustomProviderModel = {
  model_id: string;
  context_window: number | null;
  max_tokens: number | null;
  /** Catalog metadata projection (fix 1003): decides whether the effort menu is shown; defaults to true when the model is not in the catalog (matches the runtime fallback). */
  reasoning?: boolean;
  /** UI semantic levels this model actually supports; defaults to all five levels when the model is not in the catalog (the runtime clamps as a fallback). */
  reasoning_efforts?: CoachReasoningEffort[];
};

export type ProviderProfileStatus =
  | "unconfigured"
  | "ready"
  | "auth_expired"
  | "needs_reauth"
  | "model_unavailable"
  | "connection_failed";

export type ProviderProfileStatusResponse = {
  schema_version: typeof PROVIDER_PROFILE_STATUS_SCHEMA;
  ok: boolean;
  status: ProviderProfileStatus;
  profile: Record<string, unknown> | null;
  model: ProviderCatalogModel | null;
  credential_source: string | null;
  error: CoachRuntimeError | null;
};

export type ProviderAuthPrompt = {
  prompt_id: string;
  type: "text" | "secret" | "select" | "manual_code";
  message: string;
  placeholder?: string;
  options?: Array<{ id: string; label: string; description?: string }>;
};

export type ProviderAuthEvent =
  | { type: "auth_url"; url: string; instructions?: string }
  | {
      type: "device_code";
      user_code: string;
      verification_uri: string;
      interval_seconds?: number;
      expires_in_seconds?: number;
    }
  | { type: "progress"; message: string };

export type ProviderAuthOperationStatus =
  | "running"
  | "awaiting_input"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "timed_out";

export type ProviderAuthOperation = {
  schema_version: typeof PROVIDER_AUTH_OPERATION_SCHEMA;
  id: string;
  action: "login" | "refresh";
  provider_id: string;
  mode: "api_key" | "oauth" | null;
  status: ProviderAuthOperationStatus;
  prompt: ProviderAuthPrompt | null;
  prompts: ProviderAuthPrompt[];
  events: ProviderAuthEvent[];
  result_available: boolean;
  created_at: number;
  updated_at: number;
  expires_at: number;
  retry_at: number | null;
  retry_attempt: number;
  terminal_at: number | null;
  error: CoachRuntimeError | null;
};

export type ProviderAuthResult = {
  schema_version: typeof PROVIDER_AUTH_RESULT_SCHEMA;
  operation_id: string;
  credential: ProviderCredential;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function makeError(partial: CoachRuntimeError): CoachRuntimeError {
  return partial;
}

export function successResponse(
  reply: string,
  notes: string[] = [],
  schemaVersion: CoachRuntimeTurnSchema = COACH_RUNTIME_TURN_SCHEMA,
  toolEvents: CoachRuntimeToolEvent[] = [],
  runId: string | null = null,
  analysisRefs: string[] = [],
  deepReadAnalysisRefs: string[] = [],
  usage: CoachRuntimeUsage | null = null,
): CoachRuntimeTurnResponse {
  return {
    schema_version: schemaVersion,
    run_id: runId,
    ok: true,
    reply,
    partial_reply: null,
    error: null,
    notes,
    tool_events: toolEvents,
    analysis_refs: analysisRefs,
    deep_read_analysis_refs: deepReadAnalysisRefs,
    usage,
  };
}

export function failureResponse(
  error: CoachRuntimeError,
  notes: string[] = [],
  schemaVersion: CoachRuntimeTurnSchema = COACH_RUNTIME_TURN_SCHEMA,
  toolEvents: CoachRuntimeToolEvent[] = [],
  partialReply: string | null = null,
  runId: string | null = null,
  analysisRefs: string[] = [],
  deepReadAnalysisRefs: string[] = [],
  usage: CoachRuntimeUsage | null = null,
): CoachRuntimeTurnResponse {
  return {
    schema_version: schemaVersion,
    run_id: runId,
    ok: false,
    reply: null,
    partial_reply: partialReply,
    error,
    notes,
    tool_events: toolEvents,
    analysis_refs: analysisRefs,
    deep_read_analysis_refs: deepReadAnalysisRefs,
    usage,
  };
}
