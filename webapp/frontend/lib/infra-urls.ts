/**
 * Infrastructure domains (inlined at build time, read-only at runtime): real values come from infra-urls.local.txt
 * at the repo root (a gitignored local file, KEY=VALUE format) and are baked into NEXT_PUBLIC_* at build time
 * via the env key in next.config.ts; public source builds lack this file and fall back to the example.invalid placeholder —
 * membership external links will not open, but other features are unaffected. Real domains are never committed
 * (see “Infrastructure domain injection” in docs/DEVELOPMENT.md).
 */
export const ACCOUNTS_BASE_URL = (
  process.env.NEXT_PUBLIC_ACCOUNTS_BASE_URL ?? "https://accounts.example.invalid"
).replace(/\/+$/, "");
