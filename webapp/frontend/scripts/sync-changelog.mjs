#!/usr/bin/env node
/**
 * Sync the repo-level single source of truth design/opendesign-landing/changelog.json into
 * webapp/frontend/lib/changelog.generated.json.
 *
 * Background: when the in-app update announcement card imports the repo-level changelog.json directly, Turbopack
 * does not resolve modules outside the frontend project root (tsc passes, but next build fails module resolution),
 * so we persist a copy using the same “commit the generated file” pattern as lib/api-types.generated.ts;
 * the predev / prebuild hooks refresh it automatically, or run `npm run sync-changelog` to sync manually.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.resolve(frontendRoot, "../../design/opendesign-landing/changelog.json");
const target = path.join(frontendRoot, "lib", "changelog.generated.json");

const parsed = JSON.parse(readFileSync(source, "utf8"));
if (!Array.isArray(parsed.versions)) {
  throw new Error(`[sync-changelog] changelog.json is missing the versions array: ${source}`);
}
for (const entry of parsed.versions) {
  if (typeof entry.version !== "string" || !Array.isArray(entry.items)) {
    throw new Error(`[sync-changelog] changelog.json has an invalid version block (missing version or items): ${source}`);
  }
}
writeFileSync(target, `${JSON.stringify(parsed, null, 2)}\n`);
console.log(`[sync-changelog] Synced ${parsed.versions.length} version blocks → lib/changelog.generated.json`);
