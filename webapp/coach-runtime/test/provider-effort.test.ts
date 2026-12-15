import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { describe, it } from "node:test";

const dataRoot = mkdtempSync(join(tmpdir(), "coach-provider-effort-"));
process.env.DATA_ROOT = dataRoot;

import {
  parseProviderProfile,
  ProviderProfileError,
  sanitizeProviderProfile,
} from "../src/provider-profile.ts";
import { loadProviderStore, saveProviderStore } from "../src/provider-store.ts";
import { createSidecarServer } from "../src/sidecar-server.ts";
import { DESKTOP_TEST_TOKEN } from "./desktop-token-env.ts";
import { defaultThinkingLevel } from "../src/turn.ts";

describe("parseProviderProfile (reasoning_effort allowlist validation)", () => {
  it("accepts the five valid values and keeps the field", () => {
    for (const effort of ["minimal", "low", "medium", "high", "off"] as const) {
      const profile = parseProviderProfile({
        kind: "builtin",
        provider_id: "opencode-go",
        model_id: "deepseek-v4-flash",
        reasoning_effort: effort,
      });
      assert.equal(profile.reasoning_effort, effort);
    }
  });

  it("custom profile is validated and kept the same way", () => {
    const profile = parseProviderProfile({
      kind: "custom_openai_compatible",
      provider_name: "Local Lab",
      base_url: "https://lab.example/v1",
      model_id: "fixture-model",
      api_key: "k",
      reasoning_effort: "medium",
    });
    assert.equal(profile.reasoning_effort, "medium");
  });

  it("invalid values are rejected outright, not silently swallowed", () => {
    for (const bad of ["ultra", "", 2, true, null]) {
      assert.throws(
        () =>
          parseProviderProfile({
            kind: "builtin",
            provider_id: "opencode-go",
            model_id: "deepseek-v4-flash",
            reasoning_effort: bad,
          }),
        (error: unknown) =>
          error instanceof ProviderProfileError && /reasoning_effort/.test(error.message),
      );
    }
  });
});

describe("profile round trip", () => {
  it("sanitize passes reasoning_effort through and omits the key when unset", () => {
    const withEffort = sanitizeProviderProfile(parseProviderProfile({
      kind: "builtin",
      provider_id: "opencode-go",
      model_id: "deepseek-v4-flash",
      reasoning_effort: "low",
    }));
    assert.equal(withEffort.reasoning_effort, "low");
    const withoutEffort = sanitizeProviderProfile(parseProviderProfile({
      kind: "builtin",
      provider_id: "opencode-go",
      model_id: "deepseek-v4-flash",
    }));
    assert.equal("reasoning_effort" in withoutEffort, false);
  });

  it("provider store round-trips reasoning_effort as-is (no allowlist on read)", () => {
    const profile = parseProviderProfile({
      kind: "builtin",
      provider_id: "opencode-go",
      model_id: "deepseek-v4-flash",
      reasoning_effort: "low",
    });
    saveProviderStore({
      schema_version: 2,
      active_id: 7,
      next_id: 8,
      profiles: [{ id: 7, ...profile }],
    });
    const store = loadProviderStore();
    assert.equal(store.profiles.length, 1);
    assert.equal(store.profiles[0]?.reasoning_effort, "low");
  });
});

describe("defaultThinkingLevel (off / unset tri-state semantics)", () => {
  const reasoningModel = { provider: "opencode-go", reasoning: true };

  it("unset keeps the default fallback: high for reasoning models (deepseek speak-aloud regression red line)", () => {
    assert.equal(defaultThinkingLevel(reasoningModel), "high");
    assert.equal(defaultThinkingLevel(reasoningModel, undefined), "high");
    // Non-reasoning models keep the default off; request shape unchanged.
    assert.equal(defaultThinkingLevel({ provider: "deepseek", reasoning: false }), undefined);
  });

  it("off = thinking explicitly disabled: returns undefined (harness default off)", () => {
    assert.equal(defaultThinkingLevel(reasoningModel, "off"), undefined);
  });

  it("minimal..high are sent as-is; unsupported levels are clamped by Pi clampThinkingLevel", () => {
    assert.equal(defaultThinkingLevel(reasoningModel, "minimal"), "minimal");
    assert.equal(defaultThinkingLevel(reasoningModel, "low"), "low");
    assert.equal(defaultThinkingLevel(reasoningModel, "medium"), "medium");
    assert.equal(defaultThinkingLevel(reasoningModel, "high"), "high");
  });
});

describe("POST /v1/provider-profiles/model (reasoning_effort set on profile and persisted to disk)", () => {
  function request(
    server: http.Server,
    method: string,
    path: string,
    body?: string,
  ): Promise<{ statusCode: number; json: unknown }> {
    return new Promise((resolve, reject) => {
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
          headers: {
            "x-aiming-cookie-desktop-token": DESKTOP_TEST_TOKEN,
            ...(body
              ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
              : undefined),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const raw = Buffer.concat(chunks).toString("utf8");
            resolve({ statusCode: res.statusCode ?? 0, json: raw ? JSON.parse(raw) : null });
          });
        },
      );
      req.on("error", reject);
      if (body) req.write(body);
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

  function switchBody(modelId: string, effort?: string | null): string {
    return JSON.stringify({
      schema_version: "coach_provider_model_switch.v1",
      model_id: modelId,
      ...(effort === undefined ? {} : { reasoning_effort: effort }),
    });
  }

  it("set → switching model without it keeps it → null clears it; invalid value gives 400 and is not persisted", async () => {
    await withServer(async (server) => {
      const created = await request(server, "POST", "/v1/provider-profiles", JSON.stringify({
        kind: "builtin",
        provider_id: "opencode-go",
        model_id: "deepseek-v4-flash",
      }));
      assert.equal(created.statusCode, 201);

      // 1) Set effort: same route and same persistence as model_id; the response profile returns the current value.
      const setRes = await request(server, "POST", "/v1/provider-profiles/model", switchBody("deepseek-v4-flash", "low"));
      assert.equal(setRes.statusCode, 200);
      assert.equal(
        (setRes.json as { profile: Record<string, unknown> | null }).profile?.reasoning_effort,
        "low",
      );
      assert.equal(loadProviderStore().profiles[0]?.reasoning_effort, "low");

      // 2) Switch model without reasoning_effort: effort is a profile-level knob and is not lost on model switch.
      const switchRes = await request(server, "POST", "/v1/provider-profiles/model", switchBody("deepseek-v4-pro"));
      assert.equal(switchRes.statusCode, 200);
      assert.equal(
        (switchRes.json as { profile: Record<string, unknown> | null }).profile?.reasoning_effort,
        "low",
      );
      const afterSwitch = loadProviderStore().profiles[0];
      assert.equal(afterSwitch?.model_id, "deepseek-v4-pro");
      assert.equal(afterSwitch?.reasoning_effort, "low");

      // 3) null = explicitly clear back to “unset”; runtime restores the default high fallback.
      const clearRes = await request(server, "POST", "/v1/provider-profiles/model", switchBody("deepseek-v4-pro", null));
      assert.equal(clearRes.statusCode, 200);
      const clearedProfile = (clearRes.json as { profile: Record<string, unknown> | null }).profile;
      assert.ok(clearedProfile);
      assert.equal("reasoning_effort" in clearedProfile, false);
      assert.equal("reasoning_effort" in (loadProviderStore().profiles[0] ?? {}), false);

      // 4) Invalid value gives 400 and must not modify the saved profile.
      const badRes = await request(server, "POST", "/v1/provider-profiles/model", switchBody("deepseek-v4-pro", "ultra"));
      assert.equal(badRes.statusCode, 400);
      assert.equal("reasoning_effort" in (loadProviderStore().profiles[0] ?? {}), false);
    });
  });
});
