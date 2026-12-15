import { appendFileSync } from "node:fs";
import { join } from "node:path";

import { getDataRoot } from "./app-data.ts";

/**
 * Persist provider-auth failure details to coach-error.log (shipped with the issue report bundle via coachErrorLogTail).
 * Best-effort: a failure in the diagnostics channel itself must never break the main login flow.
 */
export function appendCoachErrorLog(line: string): void {
  try {
    appendFileSync(join(getDataRoot(), "coach-error.log"), line + "\n", "utf8");
  } catch {
    // Swallow diagnostic write failures silently: same discipline as net-resilience defaultWriteLog
  }
}
