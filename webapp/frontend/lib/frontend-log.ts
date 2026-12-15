import { invoke } from "@tauri-apps/api/core";

import { desktopErrorMessage, isDesktopRuntime } from "./desktop";

/**
 * Frontend error ring log: in the packaged WebView, console output is neither visible nor persistent,
 * so we keep an in-memory ring here (also inspectable in the dev browser); in the desktop runtime we also fire-and-forget
 * write to {DATA_ROOT}/logs/frontend.log for the diagnostics bundle to read.
 */
export interface FrontendLogEntry {
  ts: number;
  source: string;
  message: string;
}

const MAX_ENTRIES = 100;
const MAX_MESSAGE_CHARS = 2000;
const GLOBAL_HANDLERS_MARK = "__aimingCookieFrontendLogInstalled";

const entries: FrontendLogEntry[] = [];

function truncateMessage(message: string): string {
  return message.length > MAX_MESSAGE_CHARS ? message.slice(0, MAX_MESSAGE_CHARS) : message;
}

/** On-disk line format: `{epoch_ms} [{source}] {message}`, newlines/tabs replaced with spaces, one entry per line. */
function formatLine(entry: FrontendLogEntry): string {
  return `${entry.ts} [${entry.source}] ${entry.message.replace(/[\r\n\t]/g, " ")}`;
}

function describeError(reason: unknown): string {
  if (reason instanceof Error) return reason.stack || `${reason.name}: ${reason.message}`;
  return typeof reason === "string" ? reason : String(reason);
}

/** Record a frontend error: push into the in-memory ring; in the desktop runtime persist asynchronously, failing silently so business logic is never dragged down. */
export function logFrontendError(source: string, message: string): void {
  const entry: FrontendLogEntry = {
    ts: Date.now(),
    source,
    message: truncateMessage(message),
  };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  if (!isDesktopRuntime()) return;
  void invoke("desktop_append_frontend_log", { entry: formatLine(entry) }).catch((error) => {
    // Rust only returns stable error codes (frontend_log.*), translated to the current language via desktopErrorMessage.
    console.error("[frontend-log] Failed to persist frontend error", desktopErrorMessage(error));
  });
}

/** Snapshot of the in-memory ring (in write order), for in-page debugging and tests. */
export function readFrontendLog(): readonly FrontendLogEntry[] {
  return entries.slice();
}

/** Clear the in-memory ring (for test isolation). */
export function resetFrontendLog(): void {
  entries.length = 0;
}

// Global fallback: attach once at module load; under HMR, a window flag guards against duplicate attachment.
function installGlobalHandlers(): void {
  if (typeof window === "undefined") return;
  const marked = window as unknown as Record<string, unknown>;
  if (marked[GLOBAL_HANDLERS_MARK]) return;
  marked[GLOBAL_HANDLERS_MARK] = true;
  window.addEventListener("error", (event) => {
    const errorEvent = event as ErrorEvent;
    logFrontendError(
      "window.onerror",
      errorEvent.error ? describeError(errorEvent.error) : String(errorEvent.message || "unknown error"),
    );
  });
  window.addEventListener("unhandledrejection", (event) => {
    logFrontendError("unhandledrejection", describeError((event as PromiseRejectionEvent).reason));
  });
}

installGlobalHandlers();
