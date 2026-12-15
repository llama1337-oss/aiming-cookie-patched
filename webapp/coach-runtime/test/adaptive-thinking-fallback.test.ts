// adaptive-thinking-fallback tests (2026-10-12 in-the-wild haiku-5.5 case): Anthropic
// new model families deprecate thinking.type.enabled (they require adaptive + output_config.effort),
// so BYOK unknown models on the old protocol always get 400. The fetch layer detects the signature -> performs surgery on the request body and resends once.
// All dependencies are injected (fake base fetch + fake logger); unit tests use zero real network.
import assert from "node:assert/strict";
import test from "node:test";

const { rewriteThinkingEnabledBody, isThinkingUnsupportedResponse, createAdaptiveThinkingFetch } =
  await import("../src/adaptive-thinking-fallback.ts");
const { classifyCoachFailureCode, isRetryableFailureCode } = await import("../src/turn.ts");

const ANTHROPIC_400_BODY =
  '400 {"type":"error","error":{"type":"invalid_request_error","message":"\\"thinking.type.enabled\\" is not supported for this model. Use \\"thinking.type.adaptive\\" and \\"output_config.effort\\" to control thinking behavior."},"request_id":"req_011CfxG9R9NKvpqvWs8oQwz9"}';

function okResponse(text: string): Response {
  return new Response(text, { status: 200 });
}

function errorResponse(status: number, text: string): Response {
  return new Response(text, { status });
}

// ── rewriteThinkingEnabledBody: request body surgery ──────────────────────────────────

test("rewrite converts thinking.enabled to adaptive, keeps display, drops budget_tokens", () => {
  const body = JSON.stringify({
    model: "claude-haiku-5-5",
    max_tokens: 1024,
    thinking: { type: "enabled", budget_tokens: 1024, display: "summarized" },
    messages: [{ role: "user", content: "hi" }],
  });
  const out = rewriteThinkingEnabledBody(body);
  assert.ok(out);
  const parsed = JSON.parse(out) as { thinking: Record<string, unknown> };
  assert.equal(parsed.thinking.type, "adaptive");
  assert.equal(parsed.thinking.display, "summarized");
  assert.ok(!("budget_tokens" in parsed.thinking));
  // The surgery only touches thinking; all other fields stay as-is.
  const original = JSON.parse(body) as Record<string, unknown>;
  assert.equal(parsed.model, original.model);
  assert.equal(parsed.max_tokens, original.max_tokens);
});

test("rewrite returns null for non-thinking, adaptive, and non-JSON bodies (idempotent, no loop)", () => {
  assert.equal(rewriteThinkingEnabledBody("not json"), null);
  assert.equal(rewriteThinkingEnabledBody(JSON.stringify({ model: "x", messages: [] })), null);
  assert.equal(
    rewriteThinkingEnabledBody(JSON.stringify({ thinking: { type: "adaptive" }, messages: [] })),
    null,
  );
  assert.equal(
    rewriteThinkingEnabledBody(JSON.stringify({ thinking: { type: "disabled" }, messages: [] })),
    null,
  );
});

// ── isThinkingUnsupportedResponse: response signature detection ─────────────────────────────

test("matches anthropic thinking-unsupported 400 body", () => {
  assert.equal(isThinkingUnsupportedResponse(400, ANTHROPIC_400_BODY), true);
});

test("does not match other 400s, other statuses, or empty bodies", () => {
  assert.equal(isThinkingUnsupportedResponse(400, '400 {"error":{"message":"prompt is too long: 200000 tokens > 200000"}}'), false);
  assert.equal(isThinkingUnsupportedResponse(404, ANTHROPIC_400_BODY), false);
  assert.equal(isThinkingUnsupportedResponse(500, ANTHROPIC_400_BODY), false);
  assert.equal(isThinkingUnsupportedResponse(400, ""), false);
});

// ── createAdaptiveThinkingFetch: one self-healing resend ────────────────────────────────

test("retries once with rewritten body on thinking-unsupported 400 and returns the retry response", async () => {
  const calls: Array<{ body?: unknown }> = [];
  const base = (async (_input: string | URL, init?: RequestInit) => {
    calls.push({ body: init?.body });
    if (calls.length === 1) return errorResponse(400, ANTHROPIC_400_BODY);
    return okResponse("streamed");
  }) as typeof globalThis.fetch;
  const logs: string[] = [];
  const fetch = createAdaptiveThinkingFetch(base, { writeLog: (line) => logs.push(line) });

  const init: RequestInit = {
    method: "POST",
    body: JSON.stringify({ model: "claude-haiku-5-5", thinking: { type: "enabled", budget_tokens: 1024 } }),
  };
  const res = await fetch("https://api.anthropic.com/v1/messages", init);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  const retryBody = JSON.parse(String(calls[1]!.body)) as { thinking: Record<string, unknown> };
  assert.equal(retryBody.thinking.type, "adaptive");
  assert.ok(!("budget_tokens" in retryBody.thinking));
  // Diagnostic lines are written to coach-error.log (carried out with the bug report bundle).
  assert.equal(logs.length, 1);
  assert.ok(logs[0]!.includes("[adaptive-fallback]"));
});

test("second thinking-unsupported 400 is returned as-is (no loop)", async () => {
  const calls: Array<unknown> = [];
  const base = (async (_input: string | URL, init?: RequestInit) => {
    calls.push(init?.body);
    return errorResponse(400, ANTHROPIC_400_BODY);
  }) as typeof globalThis.fetch;
  const fetch = createAdaptiveThinkingFetch(base, { writeLog: () => {} });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    body: JSON.stringify({ model: "x", thinking: { type: "enabled", budget_tokens: 1024 } }),
  });
  assert.equal(res.status, 400);
  assert.equal(calls.length, 2);
});

test("non-matching 400 and bodyless requests pass through untouched", async () => {
  let calls = 0;
  const base = (async () => {
    calls += 1;
    return errorResponse(400, '400 {"error":{"message":"prompt is too long"}}');
  }) as typeof globalThis.fetch;
  const fetch = createAdaptiveThinkingFetch(base, { writeLog: () => {} });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    body: JSON.stringify({ model: "x", thinking: { type: "enabled" } }),
  });
  assert.equal(res.status, 400);
  assert.equal(calls, 1);

  const res2 = await fetch("https://api.anthropic.com/v1/models", { method: "GET" });
  assert.equal(res2.status, 400);
  assert.equal(calls, 2);
});

// ── C: stable classification codes and retryable semantics ────────────────────────────────────────────────

test("classifyCoachFailureCode maps thinking-protocol 400 to model_protocol_unsupported (order guard)", () => {
  // Full original in-the-wild string from bug report bundle 20261012-192831-5e704b84 (pi splices the HTTP body verbatim into the Error).
  assert.equal(classifyCoachFailureCode(new Error(ANTHROPIC_400_BODY)), "model_protocol_unsupported");
  // Not captured by the broad auth/quota/overload patterns: invalid_request_error contains "invalid" but
  // the auth family requires invalid api key; 400 is not in the 429/50x family.
  assert.equal(classifyCoachFailureCode(new Error('400 invalid_request_error: max_tokens too large')), "turn_failed");
});

test("model_protocol_unsupported is not retryable (deterministic failure)", () => {
  assert.equal(isRetryableFailureCode("model_protocol_unsupported"), false);
});
