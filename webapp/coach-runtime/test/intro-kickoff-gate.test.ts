/**
 * Intro Session provider availability gate + self-healing (PRD §6.1.1).
 *
 * Unit tests focus on sidecar behavior: when the current profile's credentials cannot be resolved right now, no kickoff run is created
 * (run_ref=null, provider_ready=false); re-dispatch stops only once the session actually has a visible message.
 * Uses a dedicated DATA_ROOT: the flag is “once per lifetime”, so it must start from the unset state.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-intro-gate-"));
process.env.DATA_ROOT = dataRoot;

import { saveProfile } from "../src/provider-store.ts";
import { ensureIntroSession } from "../src/intro-session.ts";
import { ensureSession } from "../src/session-repo.ts";
import { DESKTOP_TEST_TOKEN } from "./desktop-token-env.ts";
import { createSidecarServer } from "../src/sidecar-server.ts";

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

function request(
  server: http.Server,
  method: string,
  path: string,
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
        method,
        path,
        headers: { "x-aiming-cookie-desktop-token": DESKTOP_TEST_TOKEN },
      },
      (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolvePromise({ statusCode: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function withServer(run: (server: http.Server) => Promise<void>): Promise<void> {
  const server = createSidecarServer();
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", async () => {
      try {
        await run(server);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        await new Promise<void>((closeResolve) => server.close(() => closeResolve()));
      }
    });
  });
}

test("provider unavailable: session is created but no kickoff run, provider_ready=false", async () => {
  await withServer(async (server) => {
    // Fresh DATA_ROOT: no current profile, and no credentials to resolve.
    const before = await request(server, "GET", "/coach/intro-session");
    assert.deepEqual(before.json, { created: false, session_id: null, has_messages: false });

    const post = await request(server, "POST", "/coach/intro-session");
    assert.equal(post.statusCode, 200);
    const body = post.json as {
      session_id: number;
      created: boolean;
      run_ref: string | null;
      provider_ready: boolean;
    };
    assert.equal(body.created, true);
    assert.ok(Number.isInteger(body.session_id) && body.session_id > 0);
    // Credentials unavailable: never send kickoff (otherwise it would just hang in provider_waiting and be lost on restart).
    assert.equal(body.provider_ready, false);
    assert.equal(body.run_ref, null);

    const after = await request(server, "GET", "/coach/intro-session");
    assert.deepEqual(after.json, {
      created: true,
      session_id: body.session_id,
      has_messages: false,
    });
  });
});

test("provider becomes ready: a later POST self-heals and creates the kickoff run", async () => {
  // The user later configured a provider in settings (built-in profile with a key; credential resolution can be decided offline).
  saveProfile({
    kind: "builtin",
    provider_id: "opencode-go",
    model_id: "deepseek-v4-flash",
    credential: { type: "api_key", key: "intro-gate-key" },
  });

  await withServer(async (server) => {
    const post = await request(server, "POST", "/coach/intro-session");
    assert.equal(post.statusCode, 200);
    const body = post.json as {
      session_id: number;
      created: boolean;
      run_ref: string | null;
      provider_ready: boolean;
    };
    // The flag was already set (session exists), so only re-dispatch kickoff here; do not re-enroll.
    assert.equal(body.created, false);
    assert.equal(body.provider_ready, true);
    assert.ok(typeof body.run_ref === "string" && body.run_ref.startsWith("agent_run:"));

    // Clear the background kickoff so it stops hitting the network and does not affect the next assertion.
    await request(server, "POST", `/v1/agent-runs/${encodeURIComponent(body.run_ref!)}/stop`);
  });
});

test("session already has messages: kickoff is not resent, has_messages=true", async () => {
  const ensured = await ensureIntroSession();
  const session = await ensureSession(ensured.session_id);
  await session.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "Intro Session has started" }],
    timestamp: Date.now(),
  });

  await withServer(async (server) => {
    const status = await request(server, "GET", "/coach/intro-session");
    assert.deepEqual(status.json, {
      created: true,
      session_id: ensured.session_id,
      has_messages: true,
    });

    const post = await request(server, "POST", "/coach/intro-session");
    assert.equal(post.statusCode, 200);
    const body = post.json as { run_ref: string | null; provider_ready: boolean };
    assert.equal(body.run_ref, null, "session with messages must not get another kickoff run");
    assert.equal(body.provider_ready, true);
  });
});
