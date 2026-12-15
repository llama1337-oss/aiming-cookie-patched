import { enUS } from "./en-US";
import { zhCN, type MessageKey } from "./zh-CN";

export type { MessageKey };

/** Supported display locales. zh-CN is the source language and default locale: the first frame of the static export (prerender + hydration) is always zh-CN. */
export type Locale = "zh-CN" | "en-US";

export const DEFAULT_LOCALE: Locale = "zh-CN";

// Persistence follows the settings convention in ui/theme-core.ts (aiming-cookie.ui.theme).
export const LOCALE_STORAGE_KEY = "aiming-cookie.ui.locale";

/** Interpolation params: the value source for {name} placeholders in templates. */
export type TranslateParams = Record<string, string | number>;

export type TranslateFn = (key: MessageKey, params?: TranslateParams) => string;

export const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

export function normalizeLocale(value: string | null | undefined): Locale {
  return value === "en-US" ? "en-US" : "zh-CN";
}

const PLACEHOLDER_RE = /\{(\w+)\}/g;

/**
 * {name}-style interpolation: placeholders missing from params are kept verbatim, so missing params are
 * visible in the UI and tests; replace uses the function form so special sequences like $& in values are not reinterpreted.
 */
export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(PLACEHOLDER_RE, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : placeholder,
  );
}

/**
 * Lookup with an explicit locale (the basis of t()): current locale dictionary -> zh-CN source dictionary -> return the key as-is.
 * Returning the key itself when missing is deliberate: keys look like "update.title", so a bare key on screen is caught by tests
 * (tests/i18n-contract.test.ts) and by eye; it also makes pass-through calls that "use the backend's original text as the key"
 * naturally fall back to verbatim output.
 */
export function translate(locale: Locale, key: string, params?: TranslateParams): string {
  const template: string | undefined = DICTIONARIES[locale][key as MessageKey] ?? zhCN[key as MessageKey];
  return template === undefined ? key : interpolate(template, params);
}

// Module-level locale state + subscriptions: the static-export single page has no locale routes and mounts no Provider —
// any component calls useT() directly (see react.ts), and lib/ pure functions use t(). State always starts as zh-CN;
// after mount, loadStoredLocale() syncs the preference from localStorage, avoiding static-export hydration mismatches.
let currentLocale: Locale = DEFAULT_LOCALE;
const localeListeners = new Set<() => void>();

function notifyLocaleListeners(): void {
  for (const listener of localeListeners) listener();
}

export function getLocale(): Locale {
  return currentLocale;
}

/** Switch locale: write to in-memory state and persist (silently skipped when localStorage is unavailable; applies only to this session). */
export function setLocale(locale: Locale): void {
  const next = normalizeLocale(locale);
  currentLocale = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Give up persisting when localStorage is disabled/over quota; this does not affect the current switch.
    }
  }
  notifyLocaleListeners();
}

export function subscribeLocale(listener: () => void): () => void {
  localeListeners.add(listener);
  return () => {
    localeListeners.delete(listener);
  };
}

/**
 * On first launch (user has never manually picked a language), preselect by system language: zh* system -> zh-CN,
 * otherwise -> en-US; if the system language cannot be read, conservatively fall back to the default. Only affects preselection; once a manual choice
 * is persisted (localStorage has a value), the system language is no longer followed.
 */
function inferSystemLocale(): Locale {
  if (typeof navigator === "undefined") return DEFAULT_LOCALE;
  const lang = (navigator.language ?? "").toLowerCase();
  if (!lang) return DEFAULT_LOCALE;
  return lang.startsWith("zh") ? "zh-CN" : "en-US";
}

/** Read the preference back from localStorage (keeps current state when there is no window/no storage/invalid value; idempotent and reentrant). */
export function loadStoredLocale(): Locale {
  if (typeof window === "undefined") return currentLocale;
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === null) {
      // No stored preference = never manually chosen: preselect once by system language.
      const inferred = inferSystemLocale();
      if (inferred !== currentLocale) {
        currentLocale = inferred;
        notifyLocaleListeners();
      }
      return currentLocale;
    }
    const next = normalizeLocale(stored);
    if (next !== currentLocale) {
      currentLocale = next;
      notifyLocaleListeners();
    }
  } catch {
    // Keep the default when localStorage is unavailable.
  }
  return currentLocale;
}

/** Look up with the current locale: prefer useT() in components; use this at non-React call sites (lib/ pure functions). */
export function t(key: MessageKey, params?: TranslateParams): string {
  return translate(currentLocale, key, params);
}
