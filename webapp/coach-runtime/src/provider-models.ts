import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getConfigDir } from "./app-data.ts";
import {
  AIMING_COOKIE_RELAY_MODEL_ID,
  AIMING_COOKIE_RELAY_PROVIDER_ID,
  PROVIDER_CATALOG_SCHEMA,
  isRecord,
  type CoachReasoningEffort,
  type CoachRuntimeProviderProfile,
  type CustomProviderModel,
  type ProviderCatalogModel,
  type ProviderCatalogResponse,
  type ProviderCredential,
} from "./contracts.ts";
import { loadProviderStore } from "./provider-store.ts";
import {
  SnapshotCredentialStore,
  projectProviderAuthCapability,
  type PiAuthProvider,
} from "./provider-auth.ts";
import {
  loadPiAi,
  loadPiAnthropicMessages,
  loadPiOpenAiCompletions,
  loadPiProvidersAll,
} from "./pi-source.ts";
import { parseProviderProfile, ProviderProfileError } from "./provider-profile.ts";
import type { StreamFn } from "./stream-openai-compatible.ts";

export type PiModel = {
  id: string;
  name: string;
  api: string;
  provider: string;
  baseUrl: string;
  reasoning: boolean;
  input: string[];
  contextWindow: number;
  maxTokens: number;
};

type PiAssistantStream = {
  result(): Promise<{ stopReason?: string; errorMessage?: string }>;
};

type PiProvider = PiAuthProvider & {
  stream: (...args: unknown[]) => unknown;
  streamSimple: (...args: unknown[]) => unknown;
};

export type PiModels = {
  getProviders(): readonly PiProvider[];
  getProvider(id: string): PiProvider | undefined;
  getModels(provider?: string): readonly PiModel[];
  getModel(provider: string, modelId: string): PiModel | undefined;
  getAuth(model: PiModel): Promise<{ auth: Record<string, unknown>; source?: string } | undefined>;
  setProvider(provider: PiProvider): void;
  streamSimple(model: PiModel, context: unknown, options?: Record<string, unknown>): PiAssistantStream;
};

export type ResolvedProviderModel = {
  models: PiModels;
  model: PiModel;
  credentialStore: SnapshotCredentialStore;
  hasRuntimeCredential: boolean;
};

function profileCredential(profile: CoachRuntimeProviderProfile): ProviderCredential | undefined {
  if (profile.credential) return profile.credential;
  return profile.api_key ? { type: "api_key", key: profile.api_key } : undefined;
}

async function createBuiltinModels(credentials: SnapshotCredentialStore): Promise<PiModels> {
  const all = (await loadPiProvidersAll()) as {
    builtinModels: (options?: { credentials?: SnapshotCredentialStore }) => PiModels;
  };
  const models = all.builtinModels({ credentials });
  await injectAimingCookieRelayProvider(models);
  return models;
}

/**
 * Aiming Cookie (recommended) — membership tier (WP-C upgrade, contract frozen 2026-09-19).
 *
 * This tier was upgraded from “beta relay (key visible to user, full model lineup, billed per API call)” to an
 * **account subscription tier**: auth is replaced by a JWT obtained via browser login + deep-link ticket exchange (stored in the profile
 * credential, see member-auth.ts), the model is locked to `deepseek-v4.1-flash` (since 1.4.19), and the endpoint is fixed
 * to the ac-gateway member entry on the Guangdong ECS (contract §0: the client AI base_url is
 * `https://member-gateway.example.invalid:8443/member`, and the gateway only passes through `/v1/...`,
 * so we append `/v1` here so OpenAI-compatible calls hit `/member/v1/chat/completions`).
 *
 * The catalog, profile resolution, and dialect inheritance paths all share createBuiltinModels, so we inject here.
 * The model list is fixed to one entry; capabilities/dialect are inherited from Pi's built-in catalog by model_id
 * (deepseek-v4.1-flash carries its own thinkingFormat dialect in the Pi catalog; missing it brings back the "thinking out loud" bug).
 *
 * The base URL can still be overridden via env vars so local dev / e2e can point at a mock:
 * `AC_MEMBER_GATEWAY_BASE_URL` (new) takes precedence; `AC_RELAY_BASE_URL` (old injected name) is kept
 * for one version for compatibility with existing build scripts.
 */
export { AIMING_COOKIE_RELAY_PROVIDER_ID, AIMING_COOKIE_RELAY_MODEL_ID };
/** Tier display name (wireframe ①: pinned as recommended, account subscription, works on login). */
export const AIMING_COOKIE_RELAY_PROVIDER_NAME = "Aiming Cookie (recommended)";
/** Default membership tier endpoint (contract §0); includes /v1 so OpenAI-compatible paths pass through to the gateway. */
export const MEMBER_GATEWAY_BASE_URL = "https://member-gateway.example.invalid:8443/member/v1";

export function relayBaseUrl(): string {
  return process.env.AC_MEMBER_GATEWAY_BASE_URL
    ?? process.env.AC_RELAY_BASE_URL
    ?? MEMBER_GATEWAY_BASE_URL;
}
const AIMING_COOKIE_RELAY_MODEL_IDS = [AIMING_COOKIE_RELAY_MODEL_ID] as const;

async function injectAimingCookieRelayProvider(models: PiModels): Promise<void> {
  const ai = (await loadPiAi()) as {
    createProvider: (options: Record<string, unknown>) => PiProvider;
  };
  const openAiCompletions = (await loadPiOpenAiCompletions()) as {
    stream: (...args: unknown[]) => unknown;
    streamSimple: (...args: unknown[]) => unknown;
  };
  // Capabilities and dialect are inherited from Pi's built-in catalog by model_id (same as resolveCustomProfile's
  // catalogHit): deepseek-v4.1-flash carries its own thinkingFormat dialect in the catalog; missing it would
  // bring back the "thinking out loud" bug. Models not in the catalog get default capabilities.
  const catalogModels = models.getModels() as Array<
    PiModel & { compat?: Record<string, unknown>; thinkingLevelMap?: unknown }
  >;
  const relayModels = AIMING_COOKIE_RELAY_MODEL_IDS.map((modelId) => {
    const catalogHit = catalogModels.find((candidate) => candidate.id === modelId);
    return {
      id: modelId,
      name: catalogHit?.name ?? modelId,
      api: "openai-completions",
      provider: AIMING_COOKIE_RELAY_PROVIDER_ID,
      baseUrl: relayBaseUrl(),
      reasoning: catalogHit ? catalogHit.reasoning === true : true,
      input: catalogHit ? [...catalogHit.input] : ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: catalogHit?.contextWindow ?? CUSTOM_PROVIDER_DEFAULT_CONTEXT_WINDOW,
      maxTokens: catalogHit?.maxTokens ?? CUSTOM_PROVIDER_DEFAULT_MAX_TOKENS,
      // Same as custom profiles (issue #2): the recommended endpoint has no vendor signature string, and vendored pi's
      // fallback supportsDeveloperRole:true for reasoning models sends role:"developer", which strict gateways like DeepSeek
      // reject wholesale with 422. When not in the catalog, explicitly disable developer (getCompat merges only this key).
      ...(catalogHit?.compat
        ? { compat: catalogHit.compat }
        : { compat: { supportsDeveloperRole: false } }),
      ...(catalogHit?.thinkingLevelMap ? { thinkingLevelMap: catalogHit.thinkingLevelMap } : {}),
    };
  });
  const provider = ai.createProvider({
    id: AIMING_COOKIE_RELAY_PROVIDER_ID,
    name: AIMING_COOKIE_RELAY_PROVIDER_NAME,
    baseUrl: relayBaseUrl(),
    auth: {
      // Membership tier credential = JWT from ticket exchange (member-auth.ts writes it into the profile credential).
      // The interactive prompt is kept as a fallback (manually pasting a credential without the login flow); the main path never reaches it.
      apiKey: {
        name: `${AIMING_COOKIE_RELAY_PROVIDER_NAME} token`,
        login: async (interaction: {
          prompt: (prompt: { type: string; message: string }) => Promise<string>;
        }) => ({
          type: "api_key",
          key: await interaction.prompt({
            type: "secret",
            message: `Enter ${AIMING_COOKIE_RELAY_PROVIDER_NAME} token`,
          }),
        }),
        resolve: async ({ credential }: { credential?: { key?: string } }) =>
          credential?.key
            ? { auth: { apiKey: credential.key }, source: "stored credential" }
            : undefined,
      },
    },
    models: relayModels,
    api: {
      stream: openAiCompletions.stream,
      streamSimple: openAiCompletions.streamSimple,
    },
  });
  models.setProvider(provider);
}

export function toCatalogModel(model: PiModel): ProviderCatalogModel {
  return {
    model_id: model.id,
    model_name: model.name,
    api: model.api,
    provider_id: model.provider,
    base_url: model.baseUrl,
    reasoning: model.reasoning,
    reasoning_efforts: supportedUiEffortLevels(model),
    input: [...model.input],
    context_window: model.contextWindow,
    max_tokens: model.maxTokens,
  };
}

export async function listBuiltinProviderCatalog(): Promise<ProviderCatalogResponse> {
  const credentials = new SnapshotCredentialStore("__catalog__");
  const models = await createBuiltinModels(credentials);
  // Official Aiming Cookie is pinned first in the catalog (decided by Diandian before 1.0.0): it is injected after pi's
  // built-in providers, so we reorder at the catalog exit; onboarding and settings share this catalog.
  const providers = models.getProviders();
  const ordered = [
    ...providers.filter((provider) => provider.id === AIMING_COOKIE_RELAY_PROVIDER_ID),
    ...providers.filter((provider) => provider.id !== AIMING_COOKIE_RELAY_PROVIDER_ID),
  ];
  const response: ProviderCatalogResponse = {
    schema_version: PROVIDER_CATALOG_SCHEMA,
    providers: ordered.map((provider) => ({
      ...projectProviderAuthCapability(provider),
      base_url: provider.baseUrl ?? null,
      models: models.getModels(provider.id).map(toCatalogModel),
    })),
  };
  return mergeDiscoveredBuiltinModelsIntoCatalog(response);
}

/**
 * Discovery layer overlay (magpie-style dynamic list, 2026-10-10): overlays the list discovered from the provider's official
 * /models with the user's credential and persisted, onto the catalog exit — ids already in the catalog are skipped (snapshot metadata
 * is more complete), only uncatalogued ids are appended, with metadata inherited from the catalog via projectCustomModelReasoning
 * and default capabilities on miss. Disk read only, no network; without a discovery layer the catalog is returned as is.
 */
async function mergeDiscoveredBuiltinModelsIntoCatalog(
  response: ProviderCatalogResponse,
): Promise<ProviderCatalogResponse> {
  const discovered = loadDiscoveredBuiltinModels();
  if (Object.keys(discovered.providers).length === 0) return response;
  for (const entry of response.providers) {
    const overlay = discovered.providers[entry.provider_id];
    if (!overlay || overlay.models.length === 0) continue;
    const known = new Set(entry.models.map((model) => model.model_id));
    const delta = overlay.models.filter((item) => !known.has(item.model_id));
    if (delta.length === 0) continue;
    const enriched = await projectCustomModelReasoning(delta);
    entry.models.push(
      ...enriched.map((item) => ({
        model_id: item.model_id,
        model_name: item.model_id,
        api: overlay.api,
        provider_id: entry.provider_id,
        base_url: overlay.base_url,
        reasoning: item.reasoning,
        reasoning_efforts: item.reasoning_efforts,
        input: ["text"],
        context_window: item.context_window ?? CUSTOM_PROVIDER_DEFAULT_CONTEXT_WINDOW,
        max_tokens: item.max_tokens ?? CUSTOM_PROVIDER_DEFAULT_MAX_TOKENS,
      }) satisfies ProviderCatalogModel),
    );
  }
  return response;
}

const CUSTOM_MODEL_DISCOVERY_TIMEOUT_MS = 10_000;
const CUSTOM_MODEL_MAX_ITEMS = 200;

// UI effort whitelist = the five CoachReasoningEffort levels in contracts; xhigh/max are Pi-internal
// levels not exposed to users (the type comment in contracts.ts is the contract).
const UI_REASONING_EFFORTS: readonly CoachReasoningEffort[] = ["minimal", "low", "medium", "high", "off"];

// UI semantic levels the model truly supports: semantically mirrors pi getSupportedThinkingLevels
// (third_party/pi/packages/ai/src/models.ts, driven by the catalog thinkingLevelMap)
// then ∩ the UI whitelist. May be empty — kimi-k3-type models have all five levels null and only max (outside whitelist),
// and pi doesn't even support off (a clamped off request still runs max); in that case the UI shows only “Default”,
// never falsely claiming any level is selectable. No async loadPiAi call: toCatalogModel must stay synchronous
// (listBuiltinProviderCatalog passes it directly to .map, and provider-profile.ts calls it directly in two places);
// consistency with pi's implementation is locked by the per-model reconciliation test in provider-models.test.ts —
// if pi's implementation changes, the test fails, preventing the UI lie of "selected level ≠ actual running level".
function supportedUiEffortLevels(
  model: PiModel & { thinkingLevelMap?: Record<string, unknown> },
): CoachReasoningEffort[] {
  const supported = !model.reasoning
    ? ["off"]
    : ["off", "minimal", "low", "medium", "high", "xhigh", "max"].filter((level) => {
        const mapped = model.thinkingLevelMap?.[level];
        if (mapped === null) return false;
        if (level === "xhigh" || level === "max") return mapped !== undefined;
        return true;
      });
  return supported.filter((level): level is CoachReasoningEffort =>
    (UI_REASONING_EFFORTS as readonly string[]).includes(level),
  );
}

// Many OpenAI-compatible endpoints (e.g. DeepSeek) omit context_window/max_tokens
// from their /models response; fall back to the same capability pair the vendored
// pi coding-agent applies to custom providers (model-registry.ts).
const CUSTOM_PROVIDER_DEFAULT_CONTEXT_WINDOW = 128_000;
const CUSTOM_PROVIDER_DEFAULT_MAX_TOKENS = 16_384;

/**
 * Read a custom Provider `/models` list without persisting its API key.
 * Mirrors the removed Python discovery helper; this is a plain HTTP proxy, not
 * a Pi capability.
 */
export async function fetchCustomProviderModels(
  protocol: "openai-completions" | "anthropic-messages",
  baseUrl: string,
  apiKey: string,
  timeoutMs: number = CUSTOM_MODEL_DISCOVERY_TIMEOUT_MS,
): Promise<CustomProviderModel[]> {
  const headers: Record<string, string> =
    protocol === "anthropic-messages"
      ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }
      : { Authorization: `Bearer ${apiKey}` };
  const normalizedBase =
    protocol === "anthropic-messages"
      ? baseUrl.trim().replace(/\/+$/, "").replace(/\/v1$/, "")
      : baseUrl.trim().replace(/\/+$/, "");
  const modelPath = protocol === "anthropic-messages" ? "/v1/models" : "/models";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  timeout.unref?.();
  try {
    const response = await fetch(`${normalizedBase}${modelPath}`, { headers, signal: controller.signal });
    // Encode the status code into the text (like "(HTTP 401)") so upstream probes can classify 401/403/404 as
    // needs_reauth / model_unavailable instead of always showing "connection failed".
    if (!response.ok) throw new Error(`custom provider models request failed (HTTP ${response.status})`);
    const body = await response.json();
    if (!isRecord(body) || !Array.isArray(body.data)) {
      throw new Error("custom provider models response is invalid");
    }
    const models: CustomProviderModel[] = [];
    for (const item of body.data) {
      if (!isRecord(item)) continue;
      const modelId = item.id;
      if (typeof modelId !== "string" || !modelId.trim()) continue;
      if (models.some((candidate) => candidate.model_id === modelId)) continue;
      const contextWindow =
        typeof item.context_window === "number" && Number.isSafeInteger(item.context_window) && item.context_window > 0
          ? item.context_window
          : null;
      const maxTokens =
        typeof item.max_tokens === "number" && Number.isSafeInteger(item.max_tokens) && item.max_tokens > 0
          ? item.max_tokens
          : null;
      models.push({ model_id: modelId.trim(), context_window: contextWindow, max_tokens: maxTokens });
      if (models.length === CUSTOM_MODEL_MAX_ITEMS) break;
    }
    return models;
  } finally {
    clearTimeout(timeout);
  }
}

// Fix 1003: custom profile model discovery lacked reasoning metadata — the frontend effort menu's
// showEffortSection = currentModel?.reasoning === true was always false, so custom
// provider reasoning models (including our own relay deepseek-v4.1-flash) never showed the effort
// knob and could only use the runtime default high. Same source as resolveCustomProfile's runtime catalog
// lookup (pi built-in catalog / models.dev): on hit inherit reasoning, on miss treat as
// "thinking" (default true, same as resolveCustomProfile fallback), keeping the UI knob's
// visibility consistent with actual reasoning behavior. Metadata lookup needs no credential (credentials only affect OAuth model
// list membership, not reasoning/thinkingLevelMap metadata).
export async function projectCustomModelReasoning(
  models: CustomProviderModel[],
): Promise<CustomProviderModel[]> {
  const all = (await loadPiProvidersAll()) as {
    builtinModels: (options?: { credentials?: unknown }) => { getModels(): PiModel[] };
  };
  const catalogModels = all.builtinModels().getModels();
  return models.map((model) => {
    const catalogHit = catalogModels.find((candidate) => candidate.id === model.model_id);
    return {
      ...model,
      reasoning: catalogHit ? catalogHit.reasoning === true : true,
      // On catalog miss the real level table is unknown, so offer all five levels (same semantics as the "thinks by default" fallback;
      // unsupported selections are clamped at runtime by pi clampThinkingLevel).
      reasoning_efforts: catalogHit ? supportedUiEffortLevels(catalogHit) : [...UI_REASONING_EFFORTS],
    };
  });
}

// ---- Built-in provider discovery layer (magpie-style dynamic list, decided by Diandian 2026-10-10) ----------
// The list is queried live from the provider's official /models endpoint (using the user's stored credential); metadata is still by id
// Fall back to the pinned Pi catalog; the snapshot is always the floor. Membership tier is locked to a single model (contract §0) and does not participate.

const DISCOVERED_BUILTIN_MODELS_FILE = "discovered-builtin-models.json";
const DISCOVERED_BUILTIN_MODELS_SCHEMA = "builtin_discovered_models.v1";

type DiscoveredBuiltinProviderEntry = {
  models: CustomProviderModel[];
  /** Endpoint actually used during discovery (provider.baseUrl or the first model's baseUrl). */
  base_url: string | null;
  /** Protocol inferred from the first model's api during discovery; synthesized runtime models dispatch streams by it. */
  api: "openai-completions" | "anthropic-messages";
  discovered_at: string;
};

type DiscoveredBuiltinModelsDocument = {
  schema_version: typeof DISCOVERED_BUILTIN_MODELS_SCHEMA;
  providers: Record<string, DiscoveredBuiltinProviderEntry>;
};

function discoveredBuiltinModelsPath(): string {
  return join(getConfigDir(), DISCOVERED_BUILTIN_MODELS_FILE);
}

function emptyDiscoveredBuiltinModels(): DiscoveredBuiltinModelsDocument {
  return { schema_version: DISCOVERED_BUILTIN_MODELS_SCHEMA, providers: {} };
}

function loadDiscoveredBuiltinModels(): DiscoveredBuiltinModelsDocument {
  const path = discoveredBuiltinModelsPath();
  if (!existsSync(path)) return emptyDiscoveredBuiltinModels();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!isRecord(raw) || raw.schema_version !== DISCOVERED_BUILTIN_MODELS_SCHEMA || !isRecord(raw.providers)) {
      return emptyDiscoveredBuiltinModels();
    }
    return raw as DiscoveredBuiltinModelsDocument;
  } catch {
    return emptyDiscoveredBuiltinModels();
  }
}

function saveDiscoveredBuiltinModels(document: DiscoveredBuiltinModelsDocument): void {
  const dir = getConfigDir();
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(dir, `.${DISCOVERED_BUILTIN_MODELS_FILE}.tmp`);
  writeFileSync(tmpPath, JSON.stringify(document, null, 2), "utf8");
  renameSync(tmpPath, discoveredBuiltinModelsPath());
}

/** Resolve the endpoint/credentials/protocol needed to discover a builtin provider, using the same chain as probe. */
async function resolveBuiltinProviderConnection(
  providerId: string,
  credential: ProviderCredential | undefined,
): Promise<{ baseUrl: string; apiKey: string; protocol: "openai-completions" | "anthropic-messages" }> {
  const credentialStore = new SnapshotCredentialStore(providerId, credential);
  const models = await createBuiltinModels(credentialStore);
  const provider = models.getProvider(providerId);
  if (!provider) {
    throw new ProviderProfileError("unknown_provider", `Unknown provider: ${providerId}`);
  }
  const firstModel = models.getModels(providerId)[0];
  // Most builtin providers carry base_url at the catalog level; a few (e.g. opencode-go) carry the endpoint per model,
  // so fall back to the first model's baseUrl.
  const baseUrl = provider.baseUrl ?? firstModel?.baseUrl ?? null;
  if (!baseUrl) {
    throw new ProviderProfileError("invalid_profile", `Provider ${providerId} has no base URL to probe`);
  }
  let apiKey = credential?.type === "api_key" && credential.key ? credential.key : null;
  if (!apiKey) {
    const auth = firstModel ? await models.getAuth(firstModel) : undefined;
    const resolved = auth?.auth?.apiKey;
    apiKey = typeof resolved === "string" && resolved ? resolved : null;
  }
  if (!apiKey) throw new Error("Provider credential is unavailable");
  const protocol = firstModel?.api === "anthropic-messages" ? "anthropic-messages" : "openai-completions";
  return { baseUrl, apiKey, protocol };
}

/**
 * Discover a builtin provider's model list live and persist the discovery layer: the id list follows the endpoint;
 * when the endpoint returns an empty list, keep the existing discovery layer (do not overwrite the last valid list).
 */
export async function discoverBuiltinProviderLive(
  providerId: string,
  credential: ProviderCredential | undefined,
  timeoutMs: number = CUSTOM_MODEL_DISCOVERY_TIMEOUT_MS,
): Promise<CustomProviderModel[]> {
  const connection = await resolveBuiltinProviderConnection(providerId, credential);
  const models = await fetchCustomProviderModels(
    connection.protocol,
    connection.baseUrl,
    connection.apiKey,
    timeoutMs,
  );
  if (models.length > 0) {
    const document = loadDiscoveredBuiltinModels();
    document.providers[providerId] = {
      models,
      base_url: connection.baseUrl,
      api: connection.protocol,
      discovered_at: new Date().toISOString(),
    };
    saveDiscoveredBuiltinModels(document);
  }
  return models;
}

const BUILTIN_CATALOG_REFRESH_TTL_MS = 6 * 60 * 60 * 1000;
let builtinCatalogRefreshLastKickAt = 0;

function builtinCatalogRefreshThrottled(now: number, lastKickAt: number, ttlMs: number): boolean {
  return now - lastKickAt < ttlMs;
}

/** Test hook: reset the TTL throttle state of background refresh. */
export function resetBuiltinCatalogRefreshForTest(): void {
  builtinCatalogRefreshLastKickAt = 0;
}

/**
 * Background refresh entry point at catalog read (fire-and-forget): only one real refresh per TTL; failures only log
 * the cause — when the discovery layer cannot be fetched, the catalog still returns snapshot + last discovery overlay, an observable degradation.
 * Forced refresh goes through refreshConfiguredBuiltinProviders (POST /v1/providers/catalog/refresh).
 */
export function kickBuiltinCatalogRefresh(now: number = Date.now()): void {
  if (builtinCatalogRefreshThrottled(now, builtinCatalogRefreshLastKickAt, BUILTIN_CATALOG_REFRESH_TTL_MS)) return;
  builtinCatalogRefreshLastKickAt = now;
  void refreshConfiguredBuiltinProviders().catch((error: unknown) => {
    console.error(
      "[builtin-model-discovery] background refresh failed:",
      error instanceof Error ? error.message : String(error),
    );
  });
}

/**
 * Force one round of discovery for all builtin providers with configured credentials (deduplicated; membership tier skipped).
 * One provider failing does not affect others; returns ok/detail per provider for the caller to log.
 */
export async function refreshConfiguredBuiltinProviders(): Promise<
  Array<{ provider_id: string; ok: boolean; detail: string | null }>
> {
  const store = loadProviderStore();
  const targets = new Map<string, ProviderCredential | undefined>();
  for (const entry of store.profiles) {
    if (entry.kind !== "builtin") continue;
    if (entry.provider_id === AIMING_COOKIE_RELAY_PROVIDER_ID) continue;
    if (!targets.has(entry.provider_id)) targets.set(entry.provider_id, profileCredential(entry));
  }
  return Promise.all(
    [...targets.entries()].map(async ([providerId, credential]) => {
      try {
        await discoverBuiltinProviderLive(providerId, credential);
        return { provider_id: providerId, ok: true, detail: null };
      } catch (error) {
        return {
          provider_id: providerId,
          ok: false,
          detail: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}

/**
 * Discovery-layer pass-through (the other half of the relaxed allowlist gate): for a model_id not in the pinned catalog but
 * discovered with this user's credentials, synthesize a runtime model on the spot via the chain “catalog hit inherits wholesale / miss gets default capabilities (supportsDeveloperRole:
 * false)” — same semantics as resolveCustomProfile. Not registered into the
 * provider: pi's streamSimple finds the provider by model.provider and dispatches the implementation by model.api,
 * so the synthesized object can stream directly; overlay.api comes from that provider's first model's api,
 * so the protocol always matches.
 */
function synthesizeDiscoveredBuiltinModel(
  models: PiModels,
  providerId: string,
  modelId: string,
): PiModel | undefined {
  const overlay = loadDiscoveredBuiltinModels().providers[providerId];
  const item = overlay?.models.find((candidate) => candidate.model_id === modelId);
  if (!overlay || !item || !overlay.base_url) return undefined;
  const catalogModels = models.getModels() as Array<
    PiModel & { compat?: Record<string, unknown>; thinkingLevelMap?: unknown }
  >;
  const catalogHit = catalogModels.find((candidate) => candidate.id === modelId);
  return {
    id: modelId,
    name: catalogHit?.name ?? modelId,
    api: overlay.api,
    provider: providerId,
    baseUrl: overlay.base_url,
    reasoning: catalogHit ? catalogHit.reasoning === true : true,
    input: catalogHit ? [...catalogHit.input] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: item.context_window ?? catalogHit?.contextWindow ?? CUSTOM_PROVIDER_DEFAULT_CONTEXT_WINDOW,
    maxTokens: item.max_tokens ?? catalogHit?.maxTokens ?? CUSTOM_PROVIDER_DEFAULT_MAX_TOKENS,
    ...(catalogHit?.compat
      ? { compat: catalogHit.compat }
      : { compat: { supportsDeveloperRole: false } }),
    ...(catalogHit?.thinkingLevelMap ? { thinkingLevelMap: catalogHit.thinkingLevelMap } : {}),
  };
}

async function resolveBuiltinProfile(
  profile: Extract<CoachRuntimeProviderProfile, { kind: "builtin" }>,
): Promise<ResolvedProviderModel> {
  const credential = profileCredential(profile);
  const credentialStore = new SnapshotCredentialStore(profile.provider_id, credential);
  const models = await createBuiltinModels(credentialStore);
  if (!models.getProvider(profile.provider_id)) {
    throw new ProviderProfileError("unknown_provider", `Unknown provider: ${profile.provider_id}`);
  }
  // Relaxed allowlist gate (magpie-style dynamic list): ids not in the pinned catalog but present in the discovery layer pass,
  // so the create/PUT/model-switch gates and the catalog overlay see the same selectable set.
  const model = models.getModel(profile.provider_id, profile.model_id)
    ?? synthesizeDiscoveredBuiltinModel(models, profile.provider_id, profile.model_id);
  if (!model) {
    throw new ProviderProfileError(
      "unknown_model",
      `Unknown model for provider ${profile.provider_id}: ${profile.model_id}`,
    );
  }
  return {
    models,
    model,
    credentialStore,
    hasRuntimeCredential: credential !== undefined,
  };
}

async function resolveCustomProfile(
  profile: Extract<
    CoachRuntimeProviderProfile,
    { kind: "custom_openai_compatible" | "custom_anthropic_compatible" }
  >,
): Promise<ResolvedProviderModel> {
  const credential = profileCredential(profile);
  if (!credential || credential.type !== "api_key" || !credential.key) {
    throw new ProviderProfileError("invalid_profile", "Custom provider API key credential is unavailable");
  }
  const credentialStore = new SnapshotCredentialStore(profile.provider_id, credential);
  const ai = (await loadPiAi()) as {
    createModels: (options?: { credentials?: SnapshotCredentialStore }) => PiModels;
    createProvider: (options: Record<string, unknown>) => PiProvider;
  };
  const openAiCompletions = (await loadPiOpenAiCompletions()) as {
    stream: (...args: unknown[]) => unknown;
    streamSimple: (...args: unknown[]) => unknown;
  };
  const anthropicMessages = (await loadPiAnthropicMessages()) as {
    anthropicMessagesApi: () => {
      stream: (...args: unknown[]) => unknown;
      streamSimple: (...args: unknown[]) => unknown;
    };
  };
  const api = profile.kind === "custom_anthropic_compatible"
    ? "anthropic-messages"
    : "openai-completions";
  // Look up capabilities and dialect in pi's builtin catalog (models.dev metadata, updated with pi versions); don't guess
  // from names: match by discovered model_id, and on a hit inherit reasoning, the thinkingFormat
  // dialect, the reasoning_content passback flag and level mapping wholesale (e.g. deepseek-v4.1-flash carries
  // thinkingFormat:"deepseek" and the passback flag — their absence was the root cause of the "speaking aloud" recurrence,
  // audit #24). Models not in the catalog are treated as "thinking": Pi's clampThinkingLevel
  // converges for those that truly don't support it; degraded retry on parameter errors from extreme endpoints waits for real cases.
  const catalogModels = (await createBuiltinModels(credentialStore)).getModels();
  const catalogHit = (
    catalogModels as Array<
      PiModel & { compat?: Record<string, unknown>; thinkingLevelMap?: unknown }
    >
  ).find((candidate) => candidate.id === profile.model_id);
  const model: PiModel & {
    cost: Record<string, number>;
    compat?: Record<string, unknown>;
    thinkingLevelMap?: unknown;
  } = {
    id: profile.model_id,
    name: catalogHit?.name ?? profile.model_id,
    api,
    provider: profile.provider_id,
    baseUrl: profile.base_url,
    reasoning: catalogHit ? catalogHit.reasoning === true : true,
    input: catalogHit ? [...catalogHit.input] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: profile.context_window ?? catalogHit?.contextWindow ?? CUSTOM_PROVIDER_DEFAULT_CONTEXT_WINDOW,
    maxTokens: profile.max_tokens ?? catalogHit?.maxTokens ?? CUSTOM_PROVIDER_DEFAULT_MAX_TOKENS,
    // Without compat for uncataloged models, vendored pi falls back for reasoning models to
    // supportsDeveloperRole:true (non-OpenRouter endpoints), sending strict gateways like DeepSeek
    // role:"developer" and getting the whole request rejected with 422. The system role is the
    // lowest common denominator of OpenAI-compatible gateways; explicitly disable developer here (pi's getCompat merges only this key).
    ...(catalogHit?.compat
      ? { compat: catalogHit.compat }
      : { compat: { supportsDeveloperRole: false } }),
    ...(catalogHit?.thinkingLevelMap ? { thinkingLevelMap: catalogHit.thinkingLevelMap } : {}),
  };
  const provider = ai.createProvider({
    id: profile.provider_id,
    name: profile.provider_name,
    baseUrl: profile.base_url,
    auth: {
      apiKey: {
        name: `${profile.provider_name} API key`,
        resolve: async ({ credential: stored }: { credential?: { key?: string } }) =>
          stored?.key
            ? { auth: { apiKey: stored.key }, source: "stored credential" }
            : undefined,
      },
    },
    models: [model],
    api: profile.kind === "custom_anthropic_compatible"
      ? anthropicMessages.anthropicMessagesApi()
      : {
          stream: openAiCompletions.stream,
          streamSimple: openAiCompletions.streamSimple,
        },
  });
  const models = ai.createModels({ credentials: credentialStore });
  models.setProvider(provider);
  const resolved = models.getModel(profile.provider_id, profile.model_id);
  if (!resolved) {
    throw new ProviderProfileError("unknown_model", "Custom provider model construction failed");
  }
  return {
    models,
    model: resolved,
    credentialStore,
    hasRuntimeCredential: true,
  };
}

export async function resolveProviderModel(rawProfile: unknown): Promise<ResolvedProviderModel> {
  const profile = parseProviderProfile(rawProfile);
  return profile.kind === "builtin" ? resolveBuiltinProfile(profile) : resolveCustomProfile(profile);
}

/**
 * Model-free connectivity probe (Diandian 0911 two-step wizard): builtin tiers hit the catalog
 * base_url's /models to verify the key and connectivity before a model is chosen. Protocol is inferred from the catalog's first model's api;
 * when the runtime has no api_key, fall back to credential-layer resolution (including env/system-level credentials); if neither exists,
 * treat credentials as unavailable. Connectivity yields the list: the discovered model list is persisted to the discovery layer and returned as-is
 * (2026-10-10 magpie-style dynamic list; previously discarded after fetching). Errors pass through raw text
 * (redacted upstream before reporting); fall back to fixed copy only when unavailable.
 */
export async function probeBuiltinProvider(
  providerId: string,
  credential: ProviderCredential | undefined,
  timeoutMs: number = CUSTOM_MODEL_DISCOVERY_TIMEOUT_MS,
): Promise<CustomProviderModel[]> {
  try {
    return await discoverBuiltinProviderLive(providerId, credential, timeoutMs);
  } catch (error) {
    // ProviderProfileError (unknown_provider/invalid_profile) passes through as-is: the route
    // classifies it as model_unavailable (typed without any network call); only transport-layer errors are wrapped in a plain
    // Error showing fixed copy.
    if (error instanceof ProviderProfileError) throw error;
    throw new Error(
      error instanceof Error && error.message
        ? error.message
        : "Failed to connect to the provider endpoint. Check your network and API Key",
    );
  }
}

/**
 * Custom-tier variant of the model-free connectivity probe: the protocol is unknown (exactly what the probe answers), so
 * try /models with OpenAI-compatible then Anthropic-compatible protocols in turn; any response counts as
 * connected (key and endpoint both verified). An endpoint responding with an empty list also counts as connected.
 */
export async function probeCustomProvider(
  rawBaseUrl: string,
  apiKey: string,
  timeoutMs: number = CUSTOM_MODEL_DISCOVERY_TIMEOUT_MS,
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new ProviderProfileError("invalid_profile", "model.base_url must be a valid HTTP(S) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ProviderProfileError("invalid_profile", "model.base_url must be a valid HTTP(S) URL");
  }
  // Per-protocol base_url normalization (whether to strip trailing /v1) is handled inside fetchCustomProviderModels;
  // no pre-trimming here, to avoid OpenAI-compatible endpoints losing the /v1 prefix.
  let lastError: unknown;
  for (const protocol of ["openai-completions", "anthropic-messages"] as const) {
    try {
      await fetchCustomProviderModels(protocol, rawBaseUrl, apiKey, timeoutMs);
      return;
    } catch (error) {
      // Retry with the next protocol; report connection failure only if both fail (passing through the last underlying error).
      lastError = error;
    }
  }
  throw new Error(
    lastError instanceof Error && lastError.message
      ? lastError.message
      : "Failed to connect to the provider endpoint. Check the Base URL and API Key",
  );
}

export function createModelsStreamFn(models: PiModels): StreamFn {
  return (model, context, options) =>
    models.streamSimple(model as PiModel, context, options);
}
