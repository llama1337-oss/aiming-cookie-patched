import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// Packaging-environment divergence iron rule #1 (learned in practice 2026-09-13; see the three packaging iron rules in docs/DEVELOPMENT.md):
// once the sidecar is compiled into a single exe, import.meta-relative paths land inside bun's virtual file system,
// so native commands that read on-disk data files (knowledge/, artifacts/) must resolve them via
// AIMING_COOKIE_RESOURCE_ROOT; repo-relative paths are only a development fallback.
// This pin guarantees that any future file reading repo data by the REPO_ROOT convention is also wired to the env front door,
// otherwise the packaged build cannot read the data and tools go silently unavailable (Node unit tests can't catch it; it only blows up on real machines).
test("native data file reads declare the packaged resource-root path", () => {
  const srcDir = join(import.meta.dirname, "..", "src");
  const offenders = readdirSync(srcDir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => ({ name, text: readFileSync(join(srcDir, name), "utf8") }))
    .filter(({ text }) => /REPO_ROOT/.test(text))
    .filter(({ text }) => !/AIMING_COOKIE_RESOURCE_ROOT/.test(text))
    .map(({ name }) => name);
  assert.deepEqual(offenders, []);
});
