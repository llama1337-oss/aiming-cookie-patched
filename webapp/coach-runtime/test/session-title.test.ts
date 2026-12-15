import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Each run gets a fresh data root so the repo checkout stays clean.
const dataRoot = mkdtempSync(join(tmpdir(), "aiming-cookie-session-title-test-"));
process.env.DATA_ROOT = dataRoot;

const { readConversationMeta, writeConversationMeta, deriveConversationTitle } = await import(
  "../src/session-repo.ts"
);
const { sanitizeSessionTitle, maybeAutoTitleSession } = await import("../src/session-title.ts");

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

test("sanitizeSessionTitle strips quotes/prefixes/trailing punctuation and truncates", () => {
  assert.equal(sanitizeSessionTitle("据枪稳定性诊断"), "据枪稳定性诊断");
  assert.equal(sanitizeSessionTitle("「据枪稳定性诊断」"), "据枪稳定性诊断");
  assert.equal(sanitizeSessionTitle("关于压枪节奏的问题。"), "压枪节奏的问题");
  assert.equal(sanitizeSessionTitle("标题：据枪稳定性诊断\n补充说明"), "据枪稳定性诊断");
  assert.equal(sanitizeSessionTitle("  \n  "), null);
  assert.equal(sanitizeSessionTitle("这是一个特别特别特别特别特别特别特别特别特别特别特别长的标题需要被截断"), length24());
});

function length24(): string {
  return "这是一个特别特别特别特别特别特别特别特别特别特别特别长的标题需要被截断".slice(0, 24);
}

test("deriveConversationTitle: named meta takes priority over first-sentence truncation; default falls back through the degradation chain", () => {
  const messages = [
    { role: "user", content: "帮我看看最近压枪为什么总是往下掉" },
    { role: "assistant", content: "OK, let's take it step by step." },
  ];
  // Unnamed: degrade to first-sentence truncation
  assert.equal(
    deriveConversationTitle(messages, { id: 1, title: "New chat", status: "active", created_at: "", updated_at: "" }),
    "帮我看看最近压枪为什么总是往下掉",
  );
  // After auto naming: meta.title takes priority
  assert.equal(
    deriveConversationTitle(messages, {
      id: 1,
      title: "Recoil rhythm diagnosis",
      title_source: "auto",
      status: "active",
      created_at: "",
      updated_at: "",
    }),
    "Recoil rhythm diagnosis",
  );
  // No messages and unnamed: fall back to meta.title ("New chat")
  assert.equal(
    deriveConversationTitle([], { id: 1, title: "New chat", status: "active", created_at: "", updated_at: "" }),
    "New chat",
  );
});

test("maybeAutoTitleSession: user naming is never overwritten, auto happens only once, success persists", async () => {
  const models = {
    getModels: () => [{ id: "deepseek-v4-flash", provider: "relay" }],
    getAuth: async () => ({ auth: { apiKey: "k" } }),
    streamSimple: (_model: unknown, _context: unknown, _options: unknown) => ({
      async result() {
        return { content: [{ type: "text", text: "「压枪节奏诊断」" }], stopReason: "stop" };
      },
    }),
  };
  const providers = { models, fallbackModel: { id: "gpt-5.5" } };

  // First time: write the auto title (quotes stripped)
  writeConversationMeta(9001, {
    id: 9001,
    title: "New chat",
    title_source: null,
    status: "active",
    created_at: "",
    updated_at: "",
  });
  await maybeAutoTitleSession(9001, "压枪总往下掉怎么办", "我们先看弹道数据。", providers as never);
  assert.equal(readConversationMeta(9001).title, "压枪节奏诊断");
  assert.equal(readConversationMeta(9001).title_source, "auto");

  // Second time: the auto guard applies, no further call (a different fake title can't be written either)
  const guarded = { ...providers, models: { ...models, streamSimple: () => ({ async result() { return { content: [{ type: "text", text: "Should not be written" }] }; } }) } };
  await maybeAutoTitleSession(9001, "Another question", "Reply", guarded as never);
  assert.equal(readConversationMeta(9001).title, "压枪节奏诊断");

  // User naming: never automatically overwritten
  writeConversationMeta(9002, {
    id: 9002,
    title: "My own name",
    title_source: "user",
    status: "active",
    created_at: "",
    updated_at: "",
  });
  await maybeAutoTitleSession(9002, "Question", "Reply", providers as never);
  assert.equal(readConversationMeta(9002).title, "My own name");
  assert.equal(readConversationMeta(9002).title_source, "user");
});

test("maybeAutoTitleSession: model failure falls back silently, title_source not written (next run naturally retries)", async () => {
  const failing = {
    getModels: () => [],
    getAuth: async () => ({ auth: { apiKey: "k" } }),
    streamSimple: () => ({
      async result() {
        return { content: [{ type: "text", text: "" }], stopReason: "error", errorMessage: "boom" };
      },
    }),
  };
  writeConversationMeta(9003, {
    id: 9003,
    title: "New chat",
    title_source: null,
    status: "active",
    created_at: "",
    updated_at: "",
  });
  await maybeAutoTitleSession(9003, "Question", "Reply", failing as never);
  const meta = readConversationMeta(9003);
  assert.equal(meta.title_source, null);
  assert.equal(meta.title, "New chat");
});

test("English sanitizing: quotes/About-style prefixes/trailing punctuation/word-boundary truncation; Chinese behavior unchanged", () => {
  assert.equal(sanitizeSessionTitle("「Flick accuracy」", 48), "Flick accuracy");
  assert.equal(sanitizeSessionTitle("\"Tracking diagnosis.\"", 48), "Tracking diagnosis");
  assert.equal(sanitizeSessionTitle("About: settling issues", 48), "settling issues");
  assert.equal(sanitizeSessionTitle("Title: Flick stability", 48), "Flick stability");
  // Word-boundary truncation: never cut half a word, no trailing space
  const long = "Understanding micro corrections and settling behavior in dynamic scenarios";
  const cut = sanitizeSessionTitle(long, 48)!;
  assert.ok(cut.length <= 48, `Truncation exceeds budget: ${cut}`);
  assert.match(cut, /^Understanding micro corrections and settling/, `Truncation should keep whole words: ${cut}`);
  assert.doesNotMatch(cut, /\s$/, "Truncation should not leave a trailing space");
  // zh default budget of 24 characters unchanged
  assert.equal(
    sanitizeSessionTitle("这是一个特别特别特别特别特别特别特别特别特别特别特别长的标题需要被截断"),
    length24(),
  );
});

test("maybeAutoTitleSession: title language follows the student message language (en messages use the English prompt and English labels)", async () => {
  const captured: Array<{ systemPrompt: string; userContent: string }> = [];
  const models = {
    getModels: () => [{ id: "deepseek-v4-flash", provider: "relay" }],
    getAuth: async () => ({ auth: { apiKey: "k" } }),
    streamSimple: (_model: unknown, context: { systemPrompt: string; messages: Array<{ content: string }> }) => {
      captured.push({ systemPrompt: context.systemPrompt, userContent: context.messages[0]!.content });
      return {
        async result() {
          return { content: [{ type: "text", text: "\"Flick accuracy decline\"" }], stopReason: "stop" };
        },
      };
    },
  };
  writeConversationMeta(9004, {
    id: 9004,
    title: "New chat",
    title_source: null,
    status: "active",
    created_at: "",
    updated_at: "",
  });
  await maybeAutoTitleSession(
    9004,
    "Why does my flick accuracy keep dropping on static targets?",
    "Your deceleration phase is too long.",
    { models, fallbackModel: { id: "gpt-5.5" } } as never,
  );
  const meta = readConversationMeta(9004);
  assert.equal(meta.title, "Flick accuracy decline", "English title should be persisted (with quote stripping)");
  assert.equal(meta.title_source, "auto");
  assert.match(captured[0]!.systemPrompt, /You are a session title generator/);
  assert.match(captured[0]!.userContent, /^Student: /);
  assert.match(captured[0]!.userContent, /\nCoach: /);
  assert.match(captured[0]!.userContent, /\n\nTitle:$/);
  assert.doesNotMatch(captured[0]!.userContent, /[\u4e00-\u9fff]/, "English-path prompt should not contain Chinese labels");
});

test("maybeAutoTitleSession: Chinese messages still use the Chinese prompt (behavior unchanged verbatim)", async () => {
  const captured: Array<{ systemPrompt: string; userContent: string }> = [];
  const models = {
    getModels: () => [{ id: "deepseek-v4-flash", provider: "relay" }],
    getAuth: async () => ({ auth: { apiKey: "k" } }),
    streamSimple: (_model: unknown, context: { systemPrompt: string; messages: Array<{ content: string }> }) => {
      captured.push({ systemPrompt: context.systemPrompt, userContent: context.messages[0]!.content });
      return {
        async result() {
          return { content: [{ type: "text", text: "压枪节奏诊断" }], stopReason: "stop" };
        },
      };
    },
  };
  writeConversationMeta(9005, {
    id: 9005,
    title: "New chat",
    title_source: null,
    status: "active",
    created_at: "",
    updated_at: "",
  });
  await maybeAutoTitleSession(9005, "压枪总往下掉怎么办", "我们先看弹道数据。", {
    models,
    fallbackModel: { id: "gpt-5.5" },
  } as never);
  assert.equal(readConversationMeta(9005).title, "压枪节奏诊断");
  assert.match(captured[0]!.systemPrompt, /You are a session title generator/);
  assert.match(captured[0]!.userContent, /^Student: /);
  assert.match(captured[0]!.userContent, /\n\nTitle:$/);
});

test("sanitizeSessionTitle strips stream-corruption fingerprints (█/U+FFFD), gives up if stripped to empty", () => {
  // Output of only block chars/replacement chars: stripped to empty → null (no corrupted title produced).
  assert.equal(sanitizeSessionTitle("\u2588".repeat(24)), null);
  assert.equal(sanitizeSessionTitle("\uFFFD".repeat(24)), null);
  assert.equal(sanitizeSessionTitle("\u2588\uFFFD「压枪节奏诊断」\u2588"), "压枪节奏诊断");
  // Stripped one by one when embedded in the text; the rest of the sanitizing chain (prefix/trailing punctuation) still applies.
  assert.equal(sanitizeSessionTitle("关于\uFFFD\uFFFD压枪节奏的问题。"), "压枪节奏的问题");
  // A single █ from the engine no longer goes to the sidebar as-is.
  assert.equal(sanitizeSessionTitle("据枪\u2588稳定性诊断"), "据枪稳定性诊断");
});
