// Self-healing layer for the Anthropic thinking protocol in Coach model requests (2026-10-12 in-the-wild haiku-5.5 case:
// bug report bundle 20261012-192831-5e704b84; BYOK direct connection with claude-haiku-5-5 always returned 400).
// Background: newer Anthropic model families deprecate thinking.type.enabled (they require adaptive +
// output_config.effort); pi's built-in catalog flags models with forceAdaptiveThinking —
// new models missing from the catalog use the old enabled protocol and are always rejected. The adaptive retry does not depend on catalog updates,
// so future new models are covered too (peers like Cline/Aider chase the catalog via releases; users always break during the gap).
//
// Shape: wraps fetch (same layer and precedent as net-resilience). On a 400 whose response body matches
// the “thinking not supported by this model” signature, and when the request body contains thinking.type=enabled,
// the request body is rewritten into adaptive form (keep display, drop budget_tokens — adaptive
// means the model decides its own thinking budget) and resent once. The request was never accepted by the server (400 rejection,
// usage=0), so resending incurs no double billing. For a body already adaptive, rewrite returns null, so no loop is possible.
// When self-healing triggers, one [adaptive-fallback] diagnostic line is written to coach-error.log, carried out with the bug report bundle
// via coachErrorLogTail (degradation observability contract).
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { getDataRoot } from "./app-data.ts";
import { coachFetch, type FetchLike } from "./net-resilience.ts";

/** Signature in the upstream 400 response body for “this model does not support this thinking form” (the error text is the spec). */
const THINKING_UNSUPPORTED_PATTERN = /thinking[\s\S]{0,60}not supported for this model/i;

function defaultWriteLog(line: string): void {
  try {
    appendFileSync(join(getDataRoot(), "coach-error.log"), line + "\n", "utf8");
  } catch {
    // Best-effort diagnostic; never mask the request flow.
  }
}

export interface AdaptiveThinkingFetchDeps {
  writeLog?: (line: string) => void;
}

/**
 * Request body rewrite: thinking:{type:"enabled",budget_tokens,display} →
 * thinking:{type:"adaptive",display}. All other fields are kept as is. Returns null = not applicable
 * (not JSON, no thinking, or already adaptive/disabled — idempotent, prevents resend loops).
 */
export function rewriteThinkingEnabledBody(body: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const thinking = record.thinking;
  if (typeof thinking !== "object" || thinking === null) return null;
  const t = thinking as Record<string, unknown>;
  if (t.type !== "enabled") return null;
  const next: Record<string, unknown> = { type: "adaptive" };
  if (typeof t.display === "string") next.display = t.display;
  return JSON.stringify({ ...record, thinking: next });
}

/** Whether a 400 response matches the “this model does not support this thinking form” signature. */
export function isThinkingUnsupportedResponse(status: number, bodyText: string): boolean {
  return status === 400 && THINKING_UNSUPPORTED_PATTERN.test(bodyText);
}

/**
 * Wraps the base fetch: when a 400 matches the signature and the request body can be rewritten, rewrite thinking and resend once,
 * returning the resent response. The resend goes straight to base (rewritten body gives rewrite=null, so no second self-heal).
 */
export function createAdaptiveThinkingFetch(
  base: FetchLike,
  deps: AdaptiveThinkingFetchDeps = {},
): FetchLike {
  const writeLog = deps.writeLog ?? defaultWriteLog;
  return (async (input: string | URL, init?: RequestInit) => {
    const res = await base(input, init);
    if (res.status !== 400 || typeof init?.body !== "string" || !init.body) return res;
    let upstreamText: string;
    try {
      upstreamText = await res.clone().text();
    } catch {
      return res;
    }
    if (!isThinkingUnsupportedResponse(res.status, upstreamText)) return res;
    const rewritten = rewriteThinkingEnabledBody(init.body);
    if (rewritten === null) return res;

    let model = "unknown";
    try {
      model = String((JSON.parse(init.body) as Record<string, unknown>).model ?? "unknown");
    } catch {
      // model is only used for the diagnostic line; a parse failure does not affect self-healing.
    }
    writeLog(
      `${new Date().toISOString()} [adaptive-fallback] model=${model} upstream=${upstreamText.slice(0, 200)} action=retry_with_adaptive_thinking`,
    );
    return base(input, { ...init, body: rewritten });
  }) as FetchLike;
}

let singleton: FetchLike | null = null;

/** Production entry: the self-healing layer wraps outside the resilient fetch (protocol self-healing comes after its network rescue). */
export function adaptiveThinkingFetch(): FetchLike {
  if (!singleton) singleton = createAdaptiveThinkingFetch(coachFetch());
  return singleton;
}
