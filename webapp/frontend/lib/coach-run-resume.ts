/**
 * Pinning of the "in-flight run" for re-attach after refresh/restart (0919 P2 defect).
 *
 * Symptom: refreshing the page after sending a message (within the window where the stop button has just appeared) makes the run
 * vanish from the UI entirely (no stop button, no streaming, no "generating" hint), while the server-side turn finishes normally and the reply
 * is persisted. The user has to switch away and back to see the reply; it feels like the message "sank without a trace".
 *
 * Root cause: run state lives only in CoachPanel memory, so after a refresh nobody knows this session still has an in-flight
 * agent-run; SSE is not resubscribed and the terminal state is never reconciled (not even the persisted messages get fetched).
 * Here we pin "session -> in-flight run_ref" in localStorage: write it when a send is accepted, clear it when the turn reaches
 * a terminal state; read it back on page load/session binding and re-attach via GET /v1/agent-runs/:ref.
 *
 * Pure logic with no React dependency (same style as the draft envelope in composer.ts), tested directly with node:test.
 * Persistence is an enhancement, not a functional dependency: unavailable storage/corrupt data always silently degrades to "no pin".
 */

/** localStorage key: array of { sessionId, runRef, pinnedAt }, newest last. */
export const ACTIVE_RUN_STORAGE_KEY = "aiming-cookie.coach-active-runs";
/** Max number of pins: only "a few recently active sessions" can be re-attached after refresh; prevents unbounded growth. */
const ACTIVE_RUN_PINS_MAX = 8;

export interface ActiveRunPin {
  sessionId: number;
  runRef: string;
  pinnedAt: number;
}

function storageAvailable(storage: Storage | null | undefined): storage is Storage {
  try {
    return Boolean(storage && typeof storage.getItem === "function");
  } catch {
    return false;
  }
}

function isActiveRunPin(value: unknown): value is ActiveRunPin {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { sessionId?: unknown; runRef?: unknown; pinnedAt?: unknown };
  return Number.isInteger(candidate.sessionId)
    && (candidate.sessionId as number) > 0
    && typeof candidate.runRef === "string"
    && candidate.runRef.startsWith("agent_run:")
    && typeof candidate.pinnedAt === "number";
}

/** Read all pins; corrupt data is treated as empty (one corrupt entry does not affect the others). */
export function readActiveRunPins(storage: Storage | null | undefined): ActiveRunPin[] {
  if (!storageAvailable(storage)) return [];
  let raw: string | null;
  try {
    raw = storage.getItem(ACTIVE_RUN_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isActiveRunPin) : [];
  } catch {
    return [];
  }
}

function writeActiveRunPins(storage: Storage, pins: ActiveRunPin[]): void {
  try {
    if (pins.length === 0) {
      storage.removeItem(ACTIVE_RUN_STORAGE_KEY);
      return;
    }
    storage.setItem(ACTIVE_RUN_STORAGE_KEY, JSON.stringify(pins.slice(-ACTIVE_RUN_PINS_MAX)));
  } catch {
    // Write failures (quota full, private mode, etc.) must be silent: persistence is an enhancement, not a functional dependency.
  }
}

/** The in-flight run_ref currently pinned for this session; returns null if none. */
export function activeRunRefForSession(storage: Storage | null | undefined, sessionId: number): string | null {
  if (!Number.isInteger(sessionId) || sessionId <= 0) return null;
  const pins = readActiveRunPins(storage);
  for (let i = pins.length - 1; i >= 0; i -= 1) {
    const pin = pins[i];
    if (pin.sessionId === sessionId) return pin.runRef;
  }
  return null;
}

/** Write a pin (overwrites the old value for the same session; the newest goes to the end). */
export function pinActiveRunRef(
  storage: Storage | null | undefined,
  sessionId: number,
  runRef: string,
  now: number = Date.now(),
): void {
  if (!storageAvailable(storage)) return;
  if (!Number.isInteger(sessionId) || sessionId <= 0) return;
  if (typeof runRef !== "string" || !runRef.startsWith("agent_run:")) return;
  const kept = readActiveRunPins(storage).filter((pin) => pin.sessionId !== sessionId);
  writeActiveRunPins(storage, [...kept, { sessionId, runRef, pinnedAt: now }]);
}

/** Remove a session's pin (turn reached terminal state, run lost, etc.). */
export function clearActiveRunRef(storage: Storage | null | undefined, sessionId: number): void {
  if (!storageAvailable(storage)) return;
  writeActiveRunPins(storage, readActiveRunPins(storage).filter((pin) => pin.sessionId !== sessionId));
}
