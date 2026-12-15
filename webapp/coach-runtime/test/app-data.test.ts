import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { getDataRoot, resolveDataRoot } from "../src/app-data.ts";

// The single source of truth for the effective data root is the Rust shell (the storage-location pointer may move the root to a custom drive);
// after the shell resolves it, it injects DATA_ROOT into all three processes; the sidecar only does “use it if present, fall back to the dev
// directory only if absent”, and the fallback must happen only when truly not injected — treating an empty string as injected makes the sidecar write into the process
// cwd (the install directory in packaged builds), polluting the user machine.

test("injected DATA_ROOT is the effective root, resolved as-is", () => {
  assert.equal(resolveDataRoot("D:\\ACData", "C:\\repo"), resolve("D:\\ACData"));
  assert.equal(resolveDataRoot("/mnt/data/aiming", "/repo"), resolve("/mnt/data/aiming"));
  // Leading/trailing whitespace is shell/env-var transport noise and does not constitute a different path.
  assert.equal(resolveDataRoot("  D:\\ACData  ", "C:\\repo"), resolve("D:\\ACData"));
});

test("missing or blank DATA_ROOT falls back to the local development app-data dir", () => {
  assert.equal(resolveDataRoot(undefined, "C:\\repo"), resolve("C:\\repo", "app-data"));
  assert.equal(resolveDataRoot("", "C:\\repo"), resolve("C:\\repo", "app-data"));
  assert.equal(resolveDataRoot("   ", "C:\\repo"), resolve("C:\\repo", "app-data"));
  assert.equal(resolveDataRoot("\t\n", "C:\\repo"), resolve("C:\\repo", "app-data"));
});

test("getDataRoot honors the injected root instead of the process cwd", () => {
  const previous = process.env.DATA_ROOT;
  const injected = resolve("aiming-cookie-app-data-test");
  try {
    process.env.DATA_ROOT = injected;
    assert.equal(getDataRoot(), injected);
  } finally {
    if (previous === undefined) delete process.env.DATA_ROOT;
    else process.env.DATA_ROOT = previous;
  }
});
