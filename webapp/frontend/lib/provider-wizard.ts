/**
 * Pure logic for the LLM provider add wizard (no React, no requests).
 *
 * Contract (Diandian 0911 wireframe sign-off): two-step wizard — (1) pick a type (type cards show only the name, no
 * description subtext; the full vendor catalog is scrollable, no longer four hardcoded cards); (2) name and credentials (display name +
 * API Key, custom adds a Base URL row), with a “Test” button at the bottom: on failure, red text “Connection failed” stays on
 * this step; on success, green text “✓ Connected” and the button turns into “Done”, which writes to the list.
 *
 * The type catalog is derived from the built-in catalog (/v1/providers/catalog), with the membership tier
 * (aiming-cookie-relay) **pinned to the top as “Aiming Cookie (recommended)”** (WP-C: wireframe (1)
 * requires it to appear first in the “Connect model service” dropdown; account subscription, ready after sign-in);
 * when the catalog is missing, fall back to a fixed four entries, with “Custom OpenAI-compatible” always the fallback at the end. Card availability
 * is still grayed out based on catalog presence (the missing-catalog gray-out logic is kept).
 *
 * When the membership tier is selected, wizard step 2 is replaced entirely by a “Sign in and subscribe” flow (opens the system browser + deep-link back),
 * bypassing the API key form; the BYOK (custom provider) path is unchanged.
 *
 * Endpoints for built-in types are determined by the backend vendored catalog per provider_id (the sidecar's
 * parseProviderProfile does not accept a builtin with its own base_url), so for built-in types the wizard
 * only shows a read-only endpoint Preview; only custom types show an editable Base URL.
 *
 * Testing is decoupled from models (Diandian sign-off): the model list is only shown/fetched after a successful test; built-in types
 * can test connectivity without picking a model — sidecar /test runs a model-free connectivity probe for candidates missing a model.
 * Therefore the connectivity-check fingerprint only binds fields that affect the connectivity verdict; later changes to
 * model/name/reasoning effort do not invalidate a passed test.
 */

import { officialRelayProviderLabel, OFFICIAL_RELAY_PROVIDER_ID } from "@/lib/provider-helpers";
import { t, type MessageKey } from "./i18n/core";
import type {
  CustomProviderKind,
  CustomProviderModel,
  ProviderCatalogEntry,
  ProviderCatalogV1,
  ProviderProfileCreate,
  ProviderReasoningEffort,
} from "@/lib/types";

export interface WizardTypeOption {
  id: string;
  label: string;
  /** Custom type: shows an editable Base URL and uses protocol auto-detection. */
  custom: boolean;
}

/**
 * Dictionary key for the custom tier display name (i18n batch 1): brand names (DeepSeek/OpenAI/Anthropic)
 * need no translation; in WIZARD_TYPES only the custom tier label holds a key, resolved at use time via
 * resolveWizardTypeLabel() (not frozen at module load time).
 */
const WIZARD_CUSTOM_TYPE_LABEL_KEY: MessageKey = "settings.provider.wizard.customType";

function resolveWizardTypeLabel(label: string): string {
  return label === WIZARD_CUSTOM_TYPE_LABEL_KEY ? t(WIZARD_CUSTOM_TYPE_LABEL_KEY) : label;
}

export const WIZARD_TYPES: readonly WizardTypeOption[] = [
  { id: "deepseek", label: "DeepSeek", custom: false },
  { id: "openai", label: "OpenAI", custom: false },
  { id: "anthropic", label: "Anthropic", custom: false },
  { id: "custom", label: WIZARD_CUSTOM_TYPE_LABEL_KEY, custom: true },
];

const WIZARD_CUSTOM_FALLBACK: WizardTypeOption = { id: "custom", label: WIZARD_CUSTOM_TYPE_LABEL_KEY, custom: true };

/**
 * Step 1 type card list (Diandian 0911 wireframe sign-off): derives the full vendor
 * catalog from the built-in catalog (excluding the official relay), always ending with the “Custom OpenAI-compatible” fallback; when the catalog is missing,
 * falls back to a fixed four entries. The render layer grays out built-in cards missing from the catalog.
 */
export function wizardTypeOptions(catalog: ProviderCatalogV1 | null): WizardTypeOption[] {
  const builtin = (catalog?.providers ?? [])
    .filter((provider) => provider.provider_id !== OFFICIAL_RELAY_PROVIDER_ID)
    .map((provider) => ({ id: provider.provider_id, label: provider.provider_name, custom: false }));
  if (!builtin.length) return WIZARD_TYPES.map((type) => ({ ...type, label: resolveWizardTypeLabel(type.label) }));
  // Pin the membership tier to the top (wireframe (1)): only if it exists in the catalog; otherwise the list matches old behavior.
  const member = (catalog?.providers ?? []).some((provider) => provider.provider_id === OFFICIAL_RELAY_PROVIDER_ID)
    ? [{ id: OFFICIAL_RELAY_PROVIDER_ID, label: officialRelayProviderLabel(), custom: false }]
    : [];
  return [...member, ...builtin, { ...WIZARD_CUSTOM_FALLBACK, label: resolveWizardTypeLabel(WIZARD_CUSTOM_FALLBACK.label) }];
}

/** Membership tier: step 2 is replaced by the “Sign in and subscribe” flow (no API key form). */
export function isMemberWizardType(typeId: string): boolean {
  return typeId === OFFICIAL_RELAY_PROVIDER_ID;
}

export const WIZARD_STEP_COUNT = 2;

export interface WizardDraft {
  typeId: string;
  name: string;
  /** Only custom types are editable; for built-in types the backend fixes the endpoint per provider_id. */
  baseUrl: string;
  modelId: string;
  apiKey: string;
  reasoningEffort: ProviderReasoningEffort | "";
}

export function emptyWizardDraft(): WizardDraft {
  // No preselected type when the wizard opens (wireframe): “Next” unlocks only after picking a card.
  return { typeId: "", name: "", baseUrl: "", modelId: "", apiKey: "", reasoningEffort: "" };
}

export function isWizardCustom(typeId: string): boolean {
  return WIZARD_TYPES.find((type) => type.id === typeId)?.custom ?? false;
}

/** Whether a built-in type is available in the current catalog (option grayed out when missing from the vendored catalog). */
export function wizardCatalogProvider(
  catalog: ProviderCatalogV1 | null,
  typeId: string,
): ProviderCatalogEntry | undefined {
  return catalog?.providers.find((provider) => provider.provider_id === typeId) ?? undefined;
}

export function wizardDefaultName(catalog: ProviderCatalogV1 | null, typeId: string): string {
  if (isWizardCustom(typeId)) return t("settings.provider.wizard.customProviderName");
  return wizardCatalogProvider(catalog, typeId)?.provider_name ?? "Provider";
}

/**
 * Preview of the actual request URL (pure concatenation, no request). Same joining rules as the sidecar:
 * - OpenAI-compatible: `{base}/chat/completions`, base kept as-is (with or without /v1).
 * - Anthropic-compatible: strip trailing `/v1` from base, then append `/v1/messages`.
 */
export function previewCustomRequestUrl(kind: CustomProviderKind, baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (kind === "custom_anthropic_compatible") {
    return `${trimmed.replace(/\/v1$/, "")}/v1/messages`;
  }
  return `${trimmed}/chat/completions`;
}

/** Read-only endpoint Preview for built-in types (base_url provided by the catalog). */
export function previewBuiltinRequestUrl(
  catalog: ProviderCatalogV1 | null,
  typeId: string,
): string {
  return wizardCatalogProvider(catalog, typeId)?.base_url ?? "";
}

/** Soft warning for duplicate display names (Diandian sign-off: warn only, do not block; case-insensitive). */
export function wizardNameConflicts(name: string, existingNames: readonly string[]): boolean {
  const candidate = name.trim().toLowerCase();
  if (!candidate) return false;
  return existingNames.some((existing) => existing.trim().toLowerCase() === candidate);
}

export interface WizardBuildContext {
  isCustom: boolean;
  /** The kind settled after protocol auto-detection is confirmed for a custom type. */
  customKind: CustomProviderKind;
  /** Models discovered for a custom type (carrying context_window / max_tokens metadata). */
  selectedCustomModel?: CustomProviderModel;
  /** Whether the selected model in the built-in catalog is confirmed to support reasoning (decides whether reasoning_effort is submitted with the form). */
  builtinModelIsReasoning: boolean;
  /** Built-in type is available in the catalog (can only be created if the provider exists). */
  builtinProviderAvailable: boolean;
  /** Fallback name when the form name is empty (same semantics as the old form). */
  defaultName: string;
  /** The first profile is automatically set as current. */
  isFirstProfile: boolean;
}

/**
 * Form fingerprint bound to the connectivity check: covers only fields that affect the connectivity verdict (type, endpoint, Key).
 * The model is chosen only after a successful test, name and reasoning effort do not affect connectivity, and the custom protocol kind is
 * derived from endpoint + Key — none participate: picking a model after the test passes must not invalidate “✓ Connected”
 * (Diandian 0911 sign-off).
 */
export function wizardCheckFingerprint(draft: WizardDraft): string {
  return JSON.stringify({
    typeId: draft.typeId,
    baseUrl: draft.baseUrl.trim(),
    apiKey: draft.apiKey,
  });
}

export type WizardProbeContext = Pick<
  WizardBuildContext,
  "isCustom" | "customKind" | "builtinProviderAvailable" | "defaultName"
>;

/**
 * Candidate payload for the “Test” button: built-ins can test connectivity without a model (the sidecar runs a model-free
 * connectivity probe for candidates missing a model). Returns null when credentials/endpoint are incomplete (button disabled).
 */
export function buildWizardProbePayload(
  draft: WizardDraft,
  context: WizardProbeContext,
): ProviderProfileCreate | null {
  if (context.isCustom) {
    if (!draft.baseUrl.trim() || !draft.apiKey.trim()) return null;
    return {
      name: draft.name.trim() || context.defaultName,
      kind: context.customKind,
      provider_id: null,
      base_url: draft.baseUrl.trim(),
      model_id: "",
      api_key: draft.apiKey || null,
      is_default: false,
    };
  }
  if (!context.builtinProviderAvailable) return null;
  return {
    name: draft.name.trim() || context.defaultName,
    kind: "builtin",
    provider_id: draft.typeId,
    base_url: null,
    model_id: "",
    api_key: draft.apiKey || null,
    is_default: false,
  };
}

/** Form complete: a persist payload can be built (the threshold for “Done” writing to the list). */
export function wizardPayloadReady(draft: WizardDraft, context: WizardBuildContext): boolean {
  if (!draft.modelId.trim()) return false;
  if (context.isCustom) {
    return Boolean(draft.baseUrl.trim() && draft.apiKey.trim());
  }
  return context.builtinProviderAvailable;
}

/**
 * Dry run and persist share the same candidate payload (“Check connection” verifies exactly what will be saved).
 * Returns null when incomplete.
 */
export function buildWizardPayload(
  draft: WizardDraft,
  context: WizardBuildContext,
): ProviderProfileCreate | null {
  if (!wizardPayloadReady(draft, context)) return null;
  return {
    name: draft.name.trim() || context.defaultName,
    kind: context.isCustom ? context.customKind : "builtin",
    provider_id: context.isCustom ? null : draft.typeId,
    base_url: context.isCustom ? draft.baseUrl.trim() : null,
    model_id: draft.modelId.trim(),
    reasoning_effort: !context.isCustom && context.builtinModelIsReasoning && draft.reasoningEffort
      ? draft.reasoningEffort
      : null,
    context_window: context.isCustom ? context.selectedCustomModel?.context_window ?? null : null,
    max_tokens: context.isCustom ? context.selectedCustomModel?.max_tokens ?? null : null,
    api_key: draft.apiKey || null,
    is_default: context.isFirstProfile,
  };
}
