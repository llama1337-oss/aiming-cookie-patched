/**
 * Global broadcast of Coach run activity (single in-process source, not persisted to disk).
 *
 * CoachPanel reports via AppShell when a run enters/leaves queued|running
 * (handled in handleCoachActiveRunChange); installing an update or changing the storage location restarts the app
 * and interrupts in-flight runs, so the related entry points guard on this: the UpdatePrompt install button is disabled,
 * and SettingsWorkspace rejects storage location changes outright.
 *
 * Module-level singleton + useSyncExternalStore subscription (same pattern as i18n locale): the value is always
 * a boolean and set returns early on an unchanged value, so subscribers only re-render on real changes.
 */

import { useSyncExternalStore } from "react";

let coachRunActive = false;
const listeners = new Set<() => void>();

/** Report a run activity change (run enters/leaves queued|running); idempotent for the same value, no broadcast. */
export function setCoachRunActive(active: boolean): void {
  if (coachRunActive === active) return;
  coachRunActive = active;
  for (const listener of listeners) listener();
}

export function getCoachRunActive(): boolean {
  return coachRunActive;
}

export function subscribeCoachRunActive(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React-side read: re-renders when the run activity state changes. */
export function useCoachRunActive(): boolean {
  return useSyncExternalStore(subscribeCoachRunActive, getCoachRunActive);
}
