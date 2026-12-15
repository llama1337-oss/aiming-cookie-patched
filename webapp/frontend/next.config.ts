import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import type { NextConfig } from "next";

const staticExport = process.env.AIMING_COOKIE_STATIC_EXPORT === "1";

/**
 * Build-time injection of infrastructure domains: reads infra-urls.local.txt at the repo root (a gitignored local file,
 * one KEY=VALUE pair per line) and inlines the values as NEXT_PUBLIC_* via the env keys below. A missing file or key always
 * falls back to the example.invalid placeholder — public source builds take this form, and the build never fails for lack of the local file.
 * Tauri packaging copies this file into .tauri-static/ before building, so we search upward through directories for the repo root
 * instead of hardcoding the relative depth.
 */
const INFRA_ENV_FALLBACKS: Record<string, string> = {
  NEXT_PUBLIC_ACCOUNTS_BASE_URL: "https://accounts.example.invalid",
  NEXT_PUBLIC_MEMBER_GATEWAY_BASE_URL: "https://member-gateway.example.invalid:8443/member/v1",
  NEXT_PUBLIC_AFFILIATE_BASE_URL: "https://affiliate.example.invalid",
};

function loadInfraEnv(): Record<string, string> {
  const resolved = { ...INFRA_ENV_FALLBACKS };
  try {
    let dir = typeof __dirname !== "undefined" ? __dirname : process.cwd();
    for (let depth = 0; depth < 4; depth += 1) {
      const candidate = path.join(dir, "infra-urls.local.txt");
      if (existsSync(candidate)) {
        for (const line of readFileSync(candidate, "utf8").split(/\r?\n/)) {
          const trimmed = line.trim();
          const eq = trimmed.indexOf("=");
          if (trimmed.startsWith("#") || eq <= 0) continue;
          const key = `NEXT_PUBLIC_${trimmed.slice(0, eq).trim()}`;
          const value = trimmed.slice(eq + 1).trim();
          if (key in resolved && value) resolved[key] = value;
        }
        break;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // If the injection file cannot be read, keep the placeholder fallback (see above); do not fail the build.
  }
  return resolved;
}

const infraEnv = loadInfraEnv();

const staticConfig: NextConfig = {
  reactStrictMode: true,
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  env: infraEnv,
};

const serverConfig: NextConfig = {
  reactStrictMode: true,
  env: infraEnv,
  async rewrites() {
    if (process.env.AIMING_COOKIE_API_MODE === "mock") return [];
    return [
      {
        source: "/api/:path*",
        destination: "http://localhost:8000/api/:path*",
      },
    ];
  },
};

const nextConfig: NextConfig = staticExport ? staticConfig : serverConfig;

export default nextConfig;
