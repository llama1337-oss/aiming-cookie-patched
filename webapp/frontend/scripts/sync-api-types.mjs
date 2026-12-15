#!/usr/bin/env node
/**
 * Sync script for the single source of truth of the frontend/backend type contract.
 *
 * Flow: use the Python in the repo-root .venv to export the FastAPI OpenAPI schema (isolated DATA_ROOT,
 * never touches real data), then generate lib/api-types.generated.ts with openapi-typescript.
 *
 * Usage:
 *   node scripts/sync-api-types.mjs           # regenerate and overwrite api-types.generated.ts
 *   node scripts/sync-api-types.mjs --check   # only verify the committed file matches the current schema; exit code 1 on mismatch
 */
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(frontendDir, "..", "..");
const outputPath = join(frontendDir, "lib", "api-types.generated.ts");

const pythonExe =
  process.platform === "win32"
    ? join(repoRoot, ".venv", "Scripts", "python.exe")
    : join(repoRoot, ".venv", "bin", "python");
if (!existsSync(pythonExe)) {
  console.error(`[sync-api-types] Repo virtualenv interpreter not found: ${pythonExe}`);
  process.exit(2);
}

const exportSchemaTo = (jsonPath) => {
  const pythonCode = `
import json, os
from webapp.backend.app import app
with open(os.environ["AIMING_OPENAPI_OUT"], "w", encoding="utf-8", newline="\\n") as f:
    json.dump(app.openapi(), f, ensure_ascii=False, indent=2, sort_keys=True)
`;
  // DATA_ROOT / KOVAAK_INSTALL_DIR are isolated per docs/DEVELOPMENT.md conventions, so importing backend has no side effects.
  const dataRoot = mkdtempSync(join(jsonPath, "aiming-sync-data-"));
  const result = spawnSync(
    pythonExe,
    ["-c", pythonCode],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        AIMING_OPENAPI_OUT: join(jsonPath, "openapi.json"),
        DATA_ROOT: dataRoot,
        KOVAAK_INSTALL_DIR: join(dataRoot, "missing-kovaak"),
      },
      encoding: "utf8",
    },
  );
  rmSync(dataRoot, { recursive: true, force: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`[sync-api-types] Failed to export OpenAPI schema:\n${result.stderr}`);
    process.exit(2);
  }
};

const generateTypes = async (jsonPath) => {
  const { default: openapiTS, astToString } = await import("openapi-typescript");
  const ast = await openapiTS(pathToFileURL(jsonPath));
  // Normalize to LF line endings for byte-level consistency across platforms (the --check sync test depends on it).
  return `${astToString(ast).replace(/\r\n/g, "\n")}`;
};

const check = process.argv.includes("--check");
// Temp dirs always go to the system tmp: falling back to repoRoot would drop leaked files into the repo root during concurrent test windows.
const tempDir = mkdtempSync(join(tmpdir(), "aiming-openapi-sync-"));
try {
  exportSchemaTo(tempDir);
  const jsonPath = join(tempDir, "openapi.json");
  const generated = await generateTypes(jsonPath);

  if (check) {
    if (!existsSync(outputPath)) {
      console.error(`[sync-api-types] Missing ${outputPath}; run npm run sync-types to regenerate.`);
      process.exit(1);
    }
    const committed = readFileSync(outputPath, "utf8").replace(/\r\n/g, "\n");
    if (committed !== generated) {
      console.error("[sync-api-types] lib/api-types.generated.ts does not match the current backend OpenAPI schema; run npm run sync-types to regenerate.");
      process.exit(1);
    }
    console.log("[sync-api-types] In sync with the backend OpenAPI schema.");
    process.exit(0);
  }

  writeFileSync(outputPath, generated.replace(/\r\n/g, "\n"), { encoding: "utf8" });
  const schema = JSON.parse(readFileSync(jsonPath, "utf8"));
  console.log(
    `[sync-api-types] Generated ${outputPath} (paths=${Object.keys(schema.paths ?? {}).length}, schemas=${Object.keys(schema.components?.schemas ?? {}).length})`,
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
