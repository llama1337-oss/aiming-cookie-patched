"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { getProviderCatalog, listProviderProfiles, listStoredCustomProviderModels, switchProviderModel } from "@/lib/api";
import { useT, type MessageKey } from "@/lib/i18n";
import { IconCheck, IconChevronDown, IconSpark } from "@/ui/icons";
import type { ProviderCatalogV1, ProviderProfile, ProviderReasoningEffort } from "@/lib/types";

interface CoachModelMenuProps {
  /** Surface a failed switch through the CoachPanel Toast. */
  onError: (message: string) => void;
}

function displayName(model: { model_id: string; model_name?: string } | null | undefined): string | null {
  if (!model) return null;
  return model.model_name && model.model_name.trim() ? model.model_name : model.model_id;
}

// Thinking-effort levels: an empty-string value means “default” (unset → the runtime falls back to
// high for reasoning models). “Off” is an explicit off, semantically different from “default”. Writes go to the default profile and take effect on the next
// reply (same semantics as switching models).
// i18n batch 4 (§2c): label is a dictionary key, resolved via t() at render time.
const EFFORT_OPTIONS: Array<{ value: ProviderReasoningEffort | ""; label: MessageKey }> = [
  { value: "", label: "coach.effort.default" },
  { value: "off", label: "coach.effort.off" },
  { value: "minimal", label: "coach.effort.minimal" },
  { value: "low", label: "coach.effort.low" },
  { value: "medium", label: "coach.effort.medium" },
  { value: "high", label: "coach.effort.high" },
];

/** Unified close path for menu open/close: close on outside mousedown + close on Escape (IME
    guard: Esc is not consumed while the IME is confirming a candidate). Shared by the independent model and effort menus. */
function useMenuDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // IME guard: Escape while the IME is confirming a candidate should not close the menu.
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [ref, open, onClose]);
}

/**
 * Composer model and thinking-effort selection (Diandian 0910 decision: split into two independent buttons + independent
 * menus, `… [model name ▾] [effort ▾] [Send]`, interaction pattern copied from the original model menu). Both
 * share the same profile/catalog data (effort hangs off the default profile); switching provider still happens
 * in Settings. builtin providers need a pinned catalog with ≥2 models; custom
 * providers (Diandian 09-08 decision) render from their own /models list, ≥1 is enough. Switching
 * updates the global default profile (persisted by the sidecar); the button reflects the model name parsed from the response.
 *
 * digests §11 item 6: the menu is not disabled along with the running state — it stays switchable while running,
 * and the selection takes effect on the next reply (the next provider request).
 */
export function CoachModelMenu({ onError }: CoachModelMenuProps) {
  const t = useT();
  const [profile, setProfile] = useState<ProviderProfile | null>(null);
  const [catalog, setCatalog] = useState<ProviderCatalogV1 | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const modelRef = useRef<HTMLDivElement | null>(null);
  const effortRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [profiles, nextCatalog] = await Promise.all([listProviderProfiles(), getProviderCatalog()]);
      // With multi-profile storage the menu only operates on the default profile (the one a coach turn actually resolves).
      const active = profiles.profiles.find((entry) => entry.is_default) ?? profiles.profiles[0] ?? null;
      setProfile(active);
      // custom profiles are not in the builtin catalog (Diandian 09-08 decision: the menu works for them too): discover in place
      // that profile's own /models list; the key never leaves the sidecar; failure = menu hidden, composer unaffected.
      if (active && (active.kind === "custom_openai_compatible" || active.kind === "custom_anthropic_compatible")) {
        try {
          const discovered = await listStoredCustomProviderModels(active.id);
          setCatalog({
            providers: [{
              provider_id: active.provider_id,
              provider_name: active.name,
              auth_modes: ["api_key"],
              base_url: active.base_url,
              models: discovered.models.map((model) => ({
                model_id: model.model_id,
                context_window: model.context_window ?? undefined,
                max_tokens: model.max_tokens ?? undefined,
                // 1003 fix: pass through catalog reasoning metadata (sidecar projection, same source as the runtime)
                // — without it the effort menu is always hidden for custom profiles. When an old sidecar lacks this
                // field, === true yields false, keeping the current hidden behavior.
                reasoning: model.reasoning === true,
                reasoning_efforts: model.reasoning_efforts,
              })),
            }],
          });
        } catch {
          setCatalog(null);
        }
      } else {
        setCatalog(nextCatalog);
      }
      return true;
    } catch {
      // The picker is an enhancement; a sidecar hiccup must not break the composer.
      return false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadData().then((loaded) => {
      if (!cancelled && !loaded) {
        setProfile(null);
        setCatalog(null);
      }
    });
    return () => { cancelled = true; };
  }, [loadData]);

  const closeModel = useCallback(() => setModelOpen(false), []);
  const closeEffort = useCallback(() => setEffortOpen(false), []);
  useMenuDismiss(modelRef, modelOpen, closeModel);
  useMenuDismiss(effortRef, effortOpen, closeEffort);

  // Refresh on open so Provider/Model/effort changes made in Settings are reflected immediately.
  const toggleModel = () => {
    if (modelOpen) {
      closeModel();
      return;
    }
    void loadData().then((loaded) => { if (loaded) setModelOpen(true); });
  };

  const toggleEffort = () => {
    if (effortOpen) {
      closeEffort();
      return;
    }
    void loadData().then((loaded) => { if (loaded) setEffortOpen(true); });
  };

  const models = profile
    ? (catalog?.providers.find((entry) => entry.provider_id === profile.provider_id)?.models ?? [])
    : [];
  // builtin keeps the 0827 threshold (switching only makes sense with ≥2 catalog models); custom profiles render with ≥1 —
  // even a single model is worth showing the current model name (Diandian 09-08: no extra restrictions on custom profiles).
  if (!profile) return null;
  const minModels = profile.kind === "builtin" ? 2 : 1;
  if (models.length < minModels) return null;

  const activeModelId = profile.model_id;
  const currentModel = models.find((model) => model.model_id === activeModelId) ?? null;
  const currentName = displayName(currentModel) ?? profile.model_id;

  const handleSelect = async (modelId: string) => {
    if (modelId === activeModelId || switching) return;
    setSwitching(true);
    try {
      const status = await switchProviderModel(modelId);
      const resolvedId = status.model?.model_id ?? modelId;
      // Adopt the sidecar-resolved model id; the catalog maps it to the name.
      setProfile((current) => (current ? { ...current, model_id: resolvedId } : current));
      closeModel();
    } catch (error) {
      onError(error instanceof Error && error.message.trim() ? error.message : t("coach.model.switchFailed"));
    } finally {
      setSwitching(false);
    }
  };

  // Effort hangs off the default profile: passing the current model_id means “change effort only”. null means reset to default.
  const activeEffort = profile.reasoning_effort ?? "";
  const currentEffortLabel = t(EFFORT_OPTIONS.find((option) => option.value === activeEffort)?.label ?? "coach.effort.default");
  const handleEffortSelect = async (effort: ProviderReasoningEffort | "") => {
    if (switching) return;
    const nextEffort: ProviderReasoningEffort | null = effort === "" ? null : effort;
    if ((profile.reasoning_effort ?? null) === nextEffort) return;
    setSwitching(true);
    try {
      await switchProviderModel(activeModelId, { reasoningEffort: nextEffort });
      setProfile((current) => (current ? { ...current, reasoning_effort: nextEffort } : current));
      closeEffort();
    } catch (error) {
      onError(error instanceof Error && error.message.trim() ? error.message : t("coach.model.effortFailed"));
    } finally {
      setSwitching(false);
    }
  };

  // The effort button only appears when the current model is confirmed to support reasoning (catalog metadata).
  const showEffortSection = currentModel?.reasoning === true;

  // Levels are rendered per what the model truly supports (1003 Diandian decision: hardcoding five levels lies on unsupported models —
  // the pi runtime clampThinkingLevel silently clamps, so the checked state ≠ the actual running level). When the catalog lacks
  // reasoning_efforts (old sidecar), fall back to all five levels; “default” is always present = reset to runtime default.
  const supportedEfforts = currentModel?.reasoning_efforts;
  const effortOptions = EFFORT_OPTIONS.filter(
    (option) => option.value === "" || !supportedEfforts || supportedEfforts.includes(option.value),
  );

  return (
    <>
      <div className="task6-composer-model-wrap" ref={modelRef}>
        {/* Model name shown in full (Diandian 0910 decision: no truncation or abbreviation; ellipsis only under heavy squeeze,
            see the container query tiers in task6.css). */}
        <button
          aria-expanded={modelOpen}
          aria-haspopup="menu"
          className="task6-composer-model"
          disabled={switching}
          onClick={toggleModel}
          title={t("coach.model.switchTitle")}
          type="button"
        >
          <span className="task6-composer-model-label">{currentName}</span>
          <IconChevronDown className="task6-composer-model-caret" />
        </button>
        {modelOpen ? (
          <div aria-label={t("coach.model.menuLabel")} className="task6-composer-model-menu" role="menu">
            {models.map((model) => {
              const selected = model.model_id === activeModelId;
              return (
                <button
                  aria-checked={selected}
                  className="task6-composer-model-item"
                  key={model.model_id}
                  onClick={() => void handleSelect(model.model_id)}
                  role="menuitemradio"
                  type="button"
                >
                  <span>{displayName(model) ?? model.model_id}</span>
                  {selected ? <IconCheck className="task6-composer-model-check" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      {showEffortSection ? (
        <div className="task6-composer-effort-wrap" ref={effortRef}>
          {/* Normally shows the text level; when squeezed, the text collapses into the IconSpark icon (CSS container
              query tiers switch it; the button itself never disappears). */}
          <button
            aria-expanded={effortOpen}
            aria-haspopup="menu"
            aria-label={t("coach.model.effortLabel")}
            className="task6-composer-effort"
            disabled={switching}
            onClick={toggleEffort}
            title={t("coach.model.effortTitle", { label: currentEffortLabel })}
            type="button"
          >
            <span className="task6-composer-effort-label">{currentEffortLabel}</span>
            <IconSpark className="task6-composer-effort-glyph" />
            <IconChevronDown className="task6-composer-model-caret" />
          </button>
          {effortOpen ? (
            <div aria-label={t("coach.model.effortMenuLabel")} className="task6-composer-effort-menu" role="menu">
              {effortOptions.map((option) => {
                const selected = activeEffort === option.value;
                return (
                  <button
                    aria-checked={selected}
                    className="task6-composer-model-item"
                    key={option.value || "default"}
                    onClick={() => void handleEffortSelect(option.value)}
                    role="menuitemradio"
                    type="button"
                  >
                    <span>{t(option.label)}</span>
                    {selected ? <IconCheck className="task6-composer-model-check" /> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
