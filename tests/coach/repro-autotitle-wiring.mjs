// Regression for auto-title P0 (0911 audit §12.1): the wiring in agent-runs.ts
// used to pass {profile, needsReauth} where maybeAutoTitleSession expects
// {models, fallbackModel}; the resulting TypeError was swallowed inside
// session-title.ts and the title was never written. Shape A below now runs the
// REAL wiring path (resolveSessionTitleProviders) and must reach the stream
// gate; shape B stays as the direct-shape control.
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "autotitle-repro-"));
process.env.DATA_ROOT = tmp;

const { maybeAutoTitleSession } = await import("../../webapp/coach-runtime/src/session-title.ts");
const { resolveSessionTitleProviders } = await import("../../webapp/coach-runtime/src/agent-runs.ts");

const metaDir = path.join(tmp, "conversations");
fs.mkdirSync(metaDir, { recursive: true });
const metaPath = path.join(metaDir, "999.meta.json");
fs.writeFileSync(metaPath, JSON.stringify({ id: 999, title: "New chat", status: "active", created_at: new Date().toISOString(), updated_at: new Date().toISOString() }));

// shape A: what loadDefaultProviderProfile returns (agent-runs.ts) — resolved
// through the actual wiring helper before reaching maybeAutoTitleSession.
const profile = {
  kind: "custom_openai_compatible",
  provider_id: "repro-provider",
  provider_name: "Repro Provider",
  base_url: "http://127.0.0.1:9",
  credential: { type: "api_key", key: "repro-key" },
  model_id: "deepseek-v4-flash",
};
const titleProviders = await resolveSessionTitleProviders(profile);
console.log("=== shape A (profile resolved via resolveSessionTitleProviders) ===");
console.log("Resolved providers.models available:", typeof titleProviders.models?.getModels === "function");
console.log("Resolved fallbackModel.id:", titleProviders.fallbackModel?.id);

// Stub only the network boundary: reaching streamSimple IS the stream gate.
let streamReached = false;
const spyModels = Object.create(titleProviders.models);
spyModels.streamSimple = () => {
  streamReached = true;
  return { result: async () => ({ content: [{ type: "text", text: "Wiring regression title" }], stopReason: "stop" }) };
};

await maybeAutoTitleSession(999, "Hello", "Got it", { models: spyModels, fallbackModel: titleProviders.fallbackModel });

const metaAfter = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
console.log("stream gate reached:", streamReached);
console.log("meta.title written:", JSON.stringify(metaAfter.title), " title_source:", metaAfter.title_source ?? "none");

// control: correct shape reaches the model resolution
let streamReachedB = false;
const shapeB = {
  models: {
    getModels: () => [{ id: "test-model" }],
    getAuth: async () => ({}),
    streamSimple: () => { streamReachedB = true; return { result: async () => ({ content: [{ type: "text", text: "Test title" }], stopReason: "stop" }) }; },
  },
  fallbackModel: { id: "test-model" },
};
const meta2Path = path.join(metaDir, "998.meta.json");
fs.writeFileSync(meta2Path, JSON.stringify({ id: 998, title: "New chat", status: "active", created_at: new Date().toISOString(), updated_at: new Date().toISOString() }));
await maybeAutoTitleSession(998, "Hello", "Got it", shapeB);
const meta2 = JSON.parse(fs.readFileSync(meta2Path, "utf-8"));
console.log("=== shape B (SessionTitleProviders, the expected shape) ===");
console.log("stream called:", streamReachedB, " meta.title written:", JSON.stringify(meta2.title), " title_source:", meta2.title_source);

if (!streamReached || metaAfter.title_source !== "auto" || !streamReachedB) {
  console.error("FAIL: wiring regression did not pass");
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}
console.log("PASS: shape A reached the stream gate via real wiring and wrote the title");
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
