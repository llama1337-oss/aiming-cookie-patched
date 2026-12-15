import { useCallback, useEffect, useSyncExternalStore } from "react";

import {
  DEFAULT_LOCALE,
  getLocale,
  loadStoredLocale,
  setLocale,
  subscribeLocale,
  translate,
  type Locale,
  type MessageKey,
  type TranslateFn,
  type TranslateParams,
} from "./core";

// Static export has no SSR snapshot to read, so the hydration frame must match prerender: always return the default zh-CN.
const getServerLocale = (): Locale => DEFAULT_LOCALE;

export interface UseLocaleResult {
  locale: Locale;
  setLocale: (locale: Locale) => void;
}

/**
 * Locale state hook: the first frame (prerender + hydration) is always zh-CN; after mount an effect syncs
 * the saved preference from localStorage, so existing zh users and e2e are undisturbed while en users switch after mount.
 */
export function useLocale(): UseLocaleResult {
  useEffect(() => {
    loadStoredLocale();
  }, []);
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getServerLocale);
  const updateLocale = useCallback((next: Locale) => setLocale(next), []);
  return { locale, setLocale: updateLocale };
}

/** Standard entry point for reading copy inside components: re-renders along with the subscription when the locale changes. */
export function useT(): TranslateFn {
  const { locale } = useLocale();
  return useCallback(
    (key: MessageKey, params?: TranslateParams) => translate(locale, key, params),
    [locale],
  );
}
