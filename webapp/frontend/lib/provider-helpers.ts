import { useCallback, useEffect, useState } from "react";

import { t } from "./i18n/core";
import type {
  CustomProviderKind,
  CustomProviderModel,
  CustomProviderModelDiscoveryResponse,
  CustomProviderModelListRequest,
  ProviderAuthMode,
  ProviderAuthOperation,
} from "@/lib/types";

export function isCustomProviderKind(kind: string): kind is CustomProviderKind {
  return kind === "custom_openai_compatible" || kind === "custom_anthropic_compatible";
}

/** Aiming Cookie membership tier (sidecar-injected managed built-in provider, account subscription, WP-C upgrade). */
export const OFFICIAL_RELAY_PROVIDER_ID = "aiming-cookie-relay";

/** Dictionary key for the membership tier display name (wireframe ①: pinned as recommended, account subscription, ready to use after sign-in); resolved via officialRelayProviderLabel(). */
export const OFFICIAL_RELAY_PROVIDER_LABEL_KEY = "member.provider.relayLabel";

/** Membership tier display name (resolved via t() against the current locale at call time). */
export function officialRelayProviderLabel(): string {
  return t(OFFICIAL_RELAY_PROVIDER_LABEL_KEY);
}

/** Membership tier detection: details use the membership-specific template (plan/remaining quota/manage button), with no Base URL / API key rows. */
export function isOfficialRelayProfile(profile: { provider_id?: string | null; kind: string }): boolean {
  return !isCustomProviderKind(profile.kind) && profile.provider_id === OFFICIAL_RELAY_PROVIDER_ID;
}

/** Membership tier auth uses account subscription (browser sign-in + deep-link), not an API key form. */
export function isMemberAccountProfile(profile: { provider_id?: string | null; kind: string }): boolean {
  return isOfficialRelayProfile(profile);
}

export function isAuthTerminal(operation: ProviderAuthOperation): boolean {
  return ["succeeded", "failed", "cancelled", "timed_out"].includes(operation.status);
}

export function firstAuthMode(modes: ProviderAuthMode[] | undefined): ProviderAuthMode {
  if (modes?.includes("api_key")) return "api_key";
  if (modes?.includes("oauth")) return "oauth";
  return modes?.[0] ?? "api_key";
}

type CustomModelDiscover = (
  input: Omit<CustomProviderModelListRequest, "protocol">,
  opts: { signal?: AbortSignal },
) => Promise<CustomProviderModelDiscoveryResponse>;

export function useCustomModelDiscovery(options: {
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  discover: CustomModelDiscover;
}) {
  const [models, setModels] = useState<CustomProviderModel[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "loaded" | "manual">("idle");
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [needsProtocolChoice, setNeedsProtocolChoice] = useState(false);
  const [protocolConfirmed, setProtocolConfirmed] = useState(false);
  const [kind, setKind] = useState<CustomProviderKind>("custom_openai_compatible");
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!options.enabled || !options.baseUrl.trim() || !options.apiKey.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setState("loading");
      setMessage("");
      setError(false);
      void options.discover({
        base_url: options.baseUrl.trim(),
        api_key: options.apiKey,
      }, { signal: controller.signal })
        .then((response) => {
          if (controller.signal.aborted) return;
          setKind(response.protocol === "anthropic-messages" ? "custom_anthropic_compatible" : "custom_openai_compatible");
          setProtocolConfirmed(true);
          setModels(response.models);
          if (response.models.length) {
            setState("loaded");
          } else {
            setState("manual");
            setMessage(t("settings.provider.discovery.emptyModels"));
          }
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setModels([]);
          setNeedsProtocolChoice(true);
          setProtocolConfirmed(false);
          setState("manual");
          setMessage(t("settings.provider.discovery.protocolFailed"));
          setError(true);
        });
    }, 500);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [options.baseUrl, options.apiKey, options.enabled, options.discover, reloadTick]);

  const reset = useCallback(() => {
    setModels([]);
    setState("idle");
    setMessage("");
    setError(false);
    setNeedsProtocolChoice(false);
    setProtocolConfirmed(false);
  }, []);

  /** Manual “Fetch models” entry: reruns discovery once (keeping the existing debounce and abort semantics). */
  const refresh = useCallback(() => {
    setReloadTick((tick) => tick + 1);
  }, []);

  const confirmProtocol = useCallback((nextKind: CustomProviderKind) => {
    setKind(nextKind);
    setProtocolConfirmed(true);
  }, []);

  const enterManualMode = useCallback(() => {
    setState("manual");
    setMessage("");
  }, []);

  return { models, state, message, error, needsProtocolChoice, protocolConfirmed, kind, reset, refresh, confirmProtocol, enterManualMode };
}
