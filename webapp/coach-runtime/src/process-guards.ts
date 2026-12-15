/**
 * Sidecar process-level fallback handlers (robustness audit P1-12).
 *
 * Previously src/ had zero process.on: by default Bun/Node kill the process immediately on unhandled rejection,
 * and a kill landing mid-appendFile on the session JSONL directly amplifies torn lines (P0-1). This turns
 * “silent suicide” into “traceable degradation”:
 *   - unhandledRejection: write a structured cause code to coach-error.log and keep the process alive —
 *     a single floating promise failure no longer escalates into data corruption;
 *   - uncaughtException: log first, then exit (per the V8 docs: continuing to run after uncaughtException
 *     is unreliable); no sync stdin-close guard is needed — process exit itself is EOF.
 * All dependencies are injectable and tested directly with node:test (no real process events fired).
 */

import { appendFileSync } from "node:fs";
import { join } from "node:path";

import { getDataRoot } from "./app-data.ts";

export type ProcessGuardDeps = {
  /** Defaults to appending one line to coach-error.log; tests inject a collector. */
  writeLog?: (line: string) => void;
  /** Defaults to process.on; tests inject a handler capturer. */
  register?: (signal: "unhandledRejection" | "uncaughtException", handler: (error: unknown) => void) => void;
  /** Defaults to process.exit; tests inject an exit-code capturer. */
  exit?: (code: number) => void;
};

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return `${error.message}${error.stack ? `\n${error.stack}` : ""}`;
  }
  return String(error);
}

export function installProcessGuards(deps: ProcessGuardDeps = {}): void {
  const writeLog = deps.writeLog ?? ((line: string) => {
    // Synchronous append (same convention as all diagnostic logs in the repo), best-effort: a failed log write must never crash a second time;
    // at minimum it stays on stderr.
    try {
      appendFileSync(join(getDataRoot(), "coach-error.log"), `${line}\n`, "utf8");
    } catch {
      try {
        process.stderr.write(`${line}\n`);
      } catch {
        // The process is dying; nothing more can be observed.
      }
    }
  });
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const register = deps.register ?? ((signal, handler) => {
    process.on(signal, handler);
  });

  register("unhandledRejection", (error) => {
    // Traceable degradation: log and stay alive. A rejection does not break the process-state consistency assumptions — unlike
    // uncaughtException, we do not exit here (exiting is exactly what triggers the P0-1 torn writes).
    writeLog(
      `${new Date().toISOString()} [process] unhandledRejection cause=unhandled_rejection`
      + ` error=${describeError(error)}`,
    );
  });
  register("uncaughtException", (error) => {
    // Log, then exit: V8 states process state is unreliable after uncaughtException; continuing to run could
    // cause worse corruption; exiting lets the desktop host detect the exit via the established protocol.
    writeLog(
      `${new Date().toISOString()} [process] uncaughtException cause=uncaught_exception`
      + ` error=${describeError(error)}`,
    );
    exit(1);
  });
}
