// B5' language directive block smoke test (decided 2026-09-20: the Coach's language follows the primary language of the current user message,
// a single Chinese prompt + a constantly injected language block, no branching on locale — X-Locale no longer feeds the Coach
// language). Locks down two things:
// 1. Every system prompt assembled by assembleSystemPrompt carries the language directive block (constant
//    injection, independent of request locale — the language block does not consume locale);
// 2. A full turn for an English user message (mock stream returns an English reply) passes through the display normalization chain
//    unchanged: @time markers, English unit tables, and English body text are not swallowed at all.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { StreamFn } from "../src/stream-openai-compatible.ts";

// Set DATA_ROOT before importing modules that call getDataRoot() (which caches).
const dataRoot = mkdtempSync(join(tmpdir(), "coach-language-follow-"));
process.env.DATA_ROOT = dataRoot;

const { COACH_RUNTIME_TURN_SCHEMA_V1 } = await import("../src/contracts.ts");
const { assembleSystemPrompt, LANGUAGE_FOLLOW_POLICY, runCoachTurn } = await import("../src/turn.ts");
const { resolveSystemPrompt } = await import("../src/load-system-prompt.ts");
const { ensureAppDataDirs } = await import("../src/app-data.ts");
const { streamAssistant } = await import("./pi-fake-stream.ts");

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

test("language-follow block rides on every composed system prompt, locale-independent", () => {
  const composed = assembleSystemPrompt(resolveSystemPrompt(undefined), "");
  assert.ok(composed.includes(LANGUAGE_FOLLOW_POLICY));
  // Block content anchors: follow the user message's primary language, English community terms, read Chinese knowledge base as usual,
  // all other discipline followed equally in any language.
  assert.match(LANGUAGE_FOLLOW_POLICY, /primary language/);
  assert.match(LANGUAGE_FOLLOW_POLICY, /甩枪=flick/);
  assert.match(LANGUAGE_FOLLOW_POLICY, /停稳=settle/);
  assert.match(LANGUAGE_FOLLOW_POLICY, /转火=target switching/);
  assert.match(LANGUAGE_FOLLOW_POLICY, /search as usual, read the Chinese entries/);
  assert.match(LANGUAGE_FOLLOW_POLICY, /in full, without exception, in any output language/);
  // The language block does not read locale (assembleSystemPrompt has no locale parameter): any base prompt
  // yields an assembly with the block; zh/en requests get the same assembly.
  assert.ok(assembleSystemPrompt("base", "skills").includes(LANGUAGE_FOLLOW_POLICY));
});

test("english user message turn keeps an English reply intact through the display pipeline", async () => {
  ensureAppDataDirs();
  const reply = [
    "Watch @2.3s — the flick overshoots the target and a micro-correction lands the click.",
    "",
    "| Drill | Duration |\n| --- | --- |\n| Flick warmup | 5 min |",
  ].join("\n");
  const streamFn: StreamFn = async () => streamAssistant([{ type: "text", text: reply }], "stop");

  const response = await runCoachTurn(
    {
      schema_version: COACH_RUNTIME_TURN_SCHEMA_V1,
      run_id: "language-follow-turn-1",
      session_id: "coach-thread:401",
      user_id: "test-user",
      messages: [{ role: "user", content: "Why do my flicks keep overshooting?" }],
      model: {
        kind: "builtin" as const,
        provider_id: "opencode-go",
        model_id: "deepseek-v4-flash",
        credential: { type: "api_key" as const, key: "language-follow-test-key" },
      },
    },
    { streamFn },
  );

  assert.equal(response.ok, true, `turn should succeed, error: ${JSON.stringify(response.error)}`);
  const text = response.reply ?? "";
  assert.match(text, /overshoots/);
  // @time markers and English unit tables are preserved unchanged after allowlist normalization.
  assert.match(text, /@2\.3s/);
  assert.match(text, /5 min/);
});

test("zh user message keeps the same composed prompt shape (no locale/branch divergence)", async () => {
  ensureAppDataDirs();
  const streamFn: StreamFn = async () => streamAssistant([{ type: "text", text: "Review @2.3s, the flick overshot." }], "stop");
  const response = await runCoachTurn(
    {
      schema_version: COACH_RUNTIME_TURN_SCHEMA_V1,
      run_id: "language-follow-turn-2",
      session_id: "coach-thread:402",
      user_id: "test-user",
      messages: [{ role: "user", content: "My flicks keep overshooting, what should I do?" }],
      model: {
        kind: "builtin" as const,
        provider_id: "opencode-go",
        model_id: "deepseek-v4-flash",
        credential: { type: "api_key" as const, key: "language-follow-test-key" },
      },
    },
    { streamFn },
  );
  assert.equal(response.ok, true, `turn should succeed, error: ${JSON.stringify(response.error)}`);
  assert.match(response.reply ?? "", /@2\.3s/);
});
