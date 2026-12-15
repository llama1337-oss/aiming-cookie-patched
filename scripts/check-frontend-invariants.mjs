#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultOutDir = join(repoRoot, "webapp", "frontend", "out");
const frontendRequire = createRequire(join(repoRoot, "webapp", "frontend", "package.json"));
const ts = frontendRequire("typescript");

const ENV_SYMBOL = "NEXT_PUBLIC_DIAGNOSTICS_UPLOAD_TOKEN";
const HEADER_NAME = "X-AC-Token";
const TAG = "[check-frontend-invariants]";

const outDir = resolve(process.argv[2] ?? defaultOutDir);
const chunksDir = join(outDir, "_next", "static", "chunks");

if (!existsSync(chunksDir)) {
  console.error(`${TAG} Chunk directory not found: ${chunksDir}`);
  console.error(`${TAG} Run a frontend build first (cd webapp/frontend && npm run build:tauri), then validate again.`);
  process.exit(2);
}

function listChunkFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listChunkFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(full);
  }
  return files;
}

const chunkFiles = listChunkFiles(chunksDir).sort();
const program = ts.createProgram(chunkFiles, {
  allowJs: true,
  noLib: true,
  noResolve: true,
  skipLibCheck: true,
});
const checker = program.getTypeChecker();
const violations = [];
const inlined = [];
let headerSeen = false;

for (const file of chunkFiles) {
  const relative = file.slice(outDir.length + 1).replace(/\\/g, "/");
  const source = readFileSync(file, "utf8");
  const sourceFile = program.getSourceFile(file);

  if (source.includes(ENV_SYMBOL)) {
    violations.push(
      relative + ": still contains " + ENV_SYMBOL + " runtime reference — this build did not read .env.production.local at build time (token not inlined)",
    );
  }
  if (!source.includes(HEADER_NAME) || !sourceFile) continue;

  const inspect = (node) => {
    if (
      ts.isPropertyAssignment(node)
      && ts.isStringLiteralLike(node.name)
      && node.name.text === HEADER_NAME
    ) {
      headerSeen = true;
      const value = node.initializer;
      let length = null;
      let expression = value.getText(sourceFile);
      if (ts.isStringLiteralLike(value)) {
        length = value.text.length;
      } else if (ts.isIdentifier(value)) {
        const declaration = checker.getSymbolAtLocation(value)?.valueDeclaration;
        if (
          declaration
          && ts.isVariableDeclaration(declaration)
          && declaration.initializer
          && ts.isStringLiteralLike(declaration.initializer)
        ) {
          length = declaration.initializer.text.length;
        }
        expression = value.text;
      }

      if (length === 0) {
        violations.push(relative + ": " + HEADER_NAME + " value is an empty string (token not inlined)");
      } else if (length != null) {
        inlined.push(relative + ": " + HEADER_NAME + " inlined, value length " + length);
      } else if (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) {
        violations.push(
          relative + ": " + HEADER_NAME + " value comes from a runtime expression (" + expression.slice(0, 24) + "...) — token not inlined",
        );
      } else {
        violations.push(relative + ": " + HEADER_NAME + " value cannot be parsed (" + expression.slice(0, 24) + ")");
      }
    }
    ts.forEachChild(node, inspect);
  };
  inspect(sourceFile);
}

if (!headerSeen && violations.length === 0) {
  violations.push(`${HEADER_NAME} does not appear in any chunk — the diagnostic bundle upload path is missing from the build output`);
}

console.log(`${TAG} Scanning ${chunkFiles.length} chunks: ${chunksDir}`);
for (const line of inlined) console.log(`  OK  ${line}`);
if (violations.length > 0) {
  console.error(`${TAG} ${violations.length} build invariant(s) violated:`);
  for (const line of violations) console.error(`  FAIL ${line}`);
  console.error(
    `${TAG} Hint: make sure webapp/frontend/.env.production.local exists and is read by the build directory (scripts/build-tauri-frontend.ps1 mirrors it into staging).`,
  );
  process.exit(1);
}
console.log(`${TAG} OK: diagnostic bundle upload token was inlined into client chunks at build time`);
