#!/usr/bin/env node
/**
 * Generates the component reference block of the data-visuals skill from the restricted OpenUI library.
 *
 * Usage (from webapp/frontend):
 *   node --import ../../third_party/pi/node_modules/tsx/dist/loader.mjs scripts/sync-openui-skill-reference.mjs
 *   node --import ../../third_party/pi/node_modules/tsx/dist/loader.mjs scripts/sync-openui-skill-reference.mjs --check
 *
 * The generated block is written back to webapp/coach-runtime/prompts/skills/data-visuals/SKILL.md:
 * component signatures come directly from `coachOpenUILibrary.toSpec()` in library.tsx, sharing the same source as the runtime
 * Renderer; --check only verifies whether the committed file has drifted (exit code 1).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(frontendDir, "..", "..");
const skillPath = join(
  repoRoot,
  "webapp",
  "coach-runtime",
  "prompts",
  "skills",
  "data-visuals",
  "SKILL.md",
);

const { coachOpenUILibrary } = await import("../lib/openui/library.tsx");
const { renderOpenUISkillReference, replaceOpenUISkillReference } = await import(
  "../lib/openui/skill-reference.ts"
);

const current = readFileSync(skillPath, "utf8");
const generated = renderOpenUISkillReference(coachOpenUILibrary);
const next = replaceOpenUISkillReference(current, generated);

if (process.argv.includes("--check")) {
  if (current !== next) {
    console.error(
      "[sync-openui-skill] The component reference in data-visuals/SKILL.md does not match the restricted library; please rerun the generator script.",
    );
    process.exit(1);
  }
  console.log("[sync-openui-skill] Component reference is in sync with the restricted library.");
} else {
  writeFileSync(skillPath, next, "utf8");
  console.log(`[sync-openui-skill] Wrote ${skillPath}`);
}
