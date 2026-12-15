/**
 * Intro Session kickoff bilingual support (2026-09 i18n wrap-up).
 *
 * Language chain: the system synthesizes the kickoff turn on the user's behalf (the user has not typed yet), so the only language signal is
 * the app language: X-Locale on POST /coach/intro-session (frontend first-launch locale, always sent by
 * apiFetchSidecar) → introKickoffPrompt(locale); the locale is also passed through with the run
 * record (RunRecord.locale). The Coach then follows the kickoff language (language directive block convention:
 * the kickoff is this turn's user message).
 *
 * Separate DATA_ROOT: the intro session happens once per lifetime and must start from the unset state.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-intro-kickoff-locale-"));
process.env.DATA_ROOT = dataRoot;

import { saveProfile } from "../src/provider-store.ts";
import {
  INTRO_KICKOFF_SENTINEL,
  introKickoffPrompt,
  isIntroKickoffMessage,
} from "../src/intro-kickoff.ts";
import { readConversationMeta } from "../src/session-repo.ts";
import { DESKTOP_TEST_TOKEN } from "./desktop-token-env.ts";
import { createSidecarServer } from "../src/sidecar-server.ts";

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

/** zh-CN kickoff locked verbatim (1005 main-quest revamp; the English-only build mirrors the en-US text): must stay byte-for-byte identical to src/intro-kickoff.ts. */
const ZH_PROMPT =
  `${INTRO_KICKOFF_SENTINEL} Start this Intro Session now. Follow the intro-session skill's "main quest from the first message" rule to send the first message: ` +
  "a one-sentence self-introduction, then straight to the main quest (AC needs one real run of data before it can help you; go play one round now — install KovaaK's first if you haven't; come back and call me to analyze it — that round also confirms everything works on your PC), with the main-quest card as the last line. " +
  "While sending it, call intro_context.get and user_profile.get in parallel; if local runs already exist, follow the skill rule and analyze the most recent run right away. " +
  "Do not ask any getting-to-know-you questions (the four questions come only after the first analysis). Do not use any guiding fake user message.";

test("zh kickoff stays byte-identical and remains the default", () => {
  assert.equal(introKickoffPrompt("zh-CN"), ZH_PROMPT);
  assert.equal(introKickoffPrompt(), ZH_PROMPT, "default locale must stay zh-CN");
});

test("en kickoff carries the same instructions in English", () => {
  const en = introKickoffPrompt("en-US");
  // The sentinel is a machine marker shared by both languages: UI filtering matches on it, independent of body language.
  assert.ok(en.startsWith(INTRO_KICKOFF_SENTINEL));
  assert.ok(isIntroKickoffMessage(en), "en kickoff must be filtered from UI reads too");
  assert.equal(en, ZH_PROMPT, "English-only build: the zh-CN kickoff mirrors the en-US text");
  assert.ok(en.includes("main quest"), "en kickoff must carry the main-quest instruction");
  assert.ok(!ZH_PROMPT.includes("What games do you usually play"), "kickoff must NOT ask the old first question (four questions moved later)");
  assert.ok(en.includes("intro_context.get"));
  assert.ok(en.includes("user_profile.get"));
  assert.doesNotMatch(en.slice(INTRO_KICKOFF_SENTINEL.length), /[\u4e00-\u9fff]/, "body must be English");
});

function postJson(
  server: http.Server,
  path: string,
  headers: Record<string, string>,
): Promise<{ statusCode: number; json: unknown }> {
  return new Promise((resolvePromise, reject) => {
    const address = server.address();
    if (!address || typeof address === "string") {
      reject(new Error("server not listening"));
      return;
    }
    const req = http.request(
      {
        host: "127.0.0.1",
        port: address.port,
        method: "POST",
        path,
        headers: { "x-aiming-cookie-desktop-token": DESKTOP_TEST_TOKEN, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolvePromise({ statusCode: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : null });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Extract the kickoff user message from the raw Pi session JSONL (the UI read path filters it out). */
function readKickoffFromSession(sessionId: number): string | null {
  // Pi session store is nested by cwd: conversations/--coach--/<timestamp>_<id>.jsonl.
  const sessionDir = join(dataRoot, "conversations", "--coach--");
  let files: string[];
  try {
    files = readdirSync(sessionDir).filter((file) => file.endsWith(`_${sessionId}.jsonl`));
  } catch {
    return null;
  }
  for (const file of files) {
    let raw: string;
    try {
      raw = readFileSync(join(sessionDir, file), "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as {
          type?: unknown;
          message?: { role?: unknown; content?: unknown };
        };
        if (entry.type !== "message" || entry.message?.role !== "user") continue;
        const content = entry.message.content;
        if (!Array.isArray(content)) continue;
        const text = content
          .filter((part): part is { type: string; text: string } =>
            typeof part === "object" && part !== null && (part as { type?: unknown }).type === "text")
          .map((part) => part.text)
          .join("");
        if (isIntroKickoffMessage(text)) return text;
      } catch {
        // Incomplete line (still being written): wait for the next poll.
      }
    }
  }
  return null;
}

async function waitFor<T>(probe: () => T | null, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test("POST /coach/intro-session with X-Locale: en-US synthesizes the English kickoff and title", async () => {
  // Kickoff is only sent when the provider is usable (credentials checkable offline); the key is fake, just enough to start the run.
  saveProfile({
    kind: "builtin",
    provider_id: "opencode-go",
    model_id: "deepseek-v4-flash",
    credential: { type: "api_key", key: "intro-kickoff-locale-key" },
  });
  const server = createSidecarServer();
  await new Promise<void>((resolvePromise) => server.listen(0, "127.0.0.1", () => resolvePromise()));
  try {
    const headers = { "X-User-Id": "intro-locale-owner", "X-Locale": "en-US" };
    const post = await postJson(server, "/coach/intro-session", headers);
    assert.equal(post.statusCode, 200);
    const body = post.json as {
      session_id: number;
      run_ref: string | null;
      provider_ready: boolean;
    };
    assert.equal(body.provider_ready, true);
    assert.ok(typeof body.run_ref === "string" && body.run_ref.startsWith("agent_run:"));

    // The kickoff user message is persisted before the provider call (agent-runs first
    // does appendUserMessageOnce, then starts the turn), so polling the JSONL lets us assert the language offline.
    const kickoff = await waitFor(() => readKickoffFromSession(body.session_id), 5000);
    assert.equal(kickoff, introKickoffPrompt("en-US"), "kickoff run must carry the English prompt");

    // Session title is bilingual via the same chain: first-launch locale=en-US → Intro Session (pinned by title_source=user).
    assert.equal(readConversationMeta(body.session_id).title, "Intro Session");

    // Cleanup: stop the background run so the fake-credential network turn does not keep running.
    const stop = await postJson(server, `/v1/agent-runs/${encodeURIComponent(body.run_ref!)}/stop`, headers);
    assert.equal(stop.statusCode, 200);
  } finally {
    await new Promise<void>((resolvePromise, reject) =>
      server.close((error) => (error ? reject(error) : resolvePromise())),
    );
  }
});
