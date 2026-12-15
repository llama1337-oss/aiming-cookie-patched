// Build-time landing page domain injection for CF Pages (0929 fix for the placeholder domain on the production login button):
// In source, the accounts domain is the example.invalid placeholder (public repo red line: zero real domains);
// during the cloud build, the Pages env var ACCOUNTS_BASE_URL replaces it with the real domain.
// If the env var is missing, skip silently (local/PR previews keep the placeholder; the build does not fail).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER = "https://accounts.example.invalid";
const landingRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "design",
  "opendesign-landing",
);
const target = process.env.ACCOUNTS_BASE_URL?.trim();
if (!target || !/^https:\/\/[a-z0-9.-]+$/i.test(target)) {
  console.log("[landing-inject] ACCOUNTS_BASE_URL not set or invalid, skipping injection (placeholder domain kept)");
  process.exit(0);
}
let replaced = 0;
for (const file of ["index.html", "en/index.html"]) {
  const path = join(landingRoot, file);
  const source = readFileSync(path, "utf8");
  const count = source.split(PLACEHOLDER).length - 1;
  if (!count) continue;
  writeFileSync(path, source.split(PLACEHOLDER).join(target));
  replaced += count;
  console.log(`[landing-inject] ${file}: ${count} occurrence(s) → ${target}`);
}
console.log(`[landing-inject] Done, ${replaced} occurrence(s) in total`);
