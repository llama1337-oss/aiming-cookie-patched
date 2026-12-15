/**
 * “KovaaK's not detected” guidance check (1002 dead-loop cleanup, option A).
 *
 * Background: onboarding does not check whether KovaaK is installed. New users without KovaaK land on the main UI and can
 * chat, but never produce any training data → never complete the trial verification (play one run) → stuck at the paywall,
 * with no hint at any point. This module gives the two guidance cards (Coach home empty state, History empty state) a shared
 * “should show” check and data fetch.
 *
 * Signal convention (verified against webapp/backend/routes.py):
 * - `{connected}` from `/api/kovaak-connection` means the user has linked a Steam profile
 *   (score sync), **not** “installed”, so it is not used;
 * - `stats.source` from `/api/kovaak-local-directories` (desktop-token settings API)
 *   is the real install signal: environment (env var override)/confirmed
 *   (manually confirmed in Settings)/automatic (auto-discovered), any hit = installed; only
 *   `unavailable` = data directory not found.
 *
 * fail-open: if the request fails or the shape is wrong, always “do not show” — a false positive would block existing users
 * behind a bogus prompt, a false negative only loses one card, so prefer false negatives.
 */

import { useEffect, useState } from "react";

import { getKovaaKLocalDirectories } from "./api";
import { isDesktopRuntime } from "./desktop";
import type { KovaaKLocalDirectoriesV1 } from "./types";

/** KovaaK's Steam store page (guidance card external link, opens in a new window). */
export const KOVAAK_STEAM_URL = "https://store.steampowered.com/app/824270/KovaaKs/";

/**
 * Whether to show the guidance card: shown only when the stats directory (where KovaaK writes training CSVs) cannot be found.
 * performance directory alone being unavailable does not count — if stats exists, treat it as installed; only the leaderboard
 * data directory is not configured, so we should not claim “not detected”.
 */
export function shouldShowKovaakInstallGuide(
  directories: KovaaKLocalDirectoriesV1 | null | undefined,
): boolean {
  return directories?.stats?.source === "unavailable";
}

/**
 * Guidance card data hook: desktop build checks once on mount; rechecks when the window regains focus/returns to foreground
 * (the natural moment after the user finishes installing from Steam); while the directory is still missing, polls every 30s so
 * the card disappears automatically after “Settings → KovaaK manually confirm directory”. Stops polling once detected —
 * backend directory resolution is a blocking scan for large stats directories, so avoid wasted requests. Browser preview cannot reach
 * the desktop-token API, so no check (false).
 */
export function useKovaakInstallGuide(): boolean {
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!isDesktopRuntime()) return undefined;
    let cancelled = false;
    const check = async (): Promise<void> => {
      try {
        const directories = await getKovaaKLocalDirectories();
        if (!cancelled) setMissing(shouldShowKovaakInstallGuide(directories));
      } catch {
        if (!cancelled) setMissing(false);
      }
    };
    void check();
    const refresh = (): void => {
      void check();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = missing ? window.setInterval(check, 30_000) : undefined;
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [missing]);

  return missing;
}
