/**
 * Native purchase-links command.
 *
 * purchase_links.lookup — sends recommendation candidates (brand + model) to the self-hosted affiliate-links
 * Worker (CF Workers, affiliate.example.invalid) in exchange for commission-bearing purchase short links
 * from Taobao Union / Pinduoduo Duoduoke. Affiliate keys live only in Worker Secrets; the client only gets short links.
 *
 * Service URL and token are read from affiliate-service.json in the config directory ({service_url, token});
 * when unconfigured or the service fails, returns unavailable, and Coach follows the peripherals skill fallback chain back to
 * the static JD direct link (jd_canonical_url from eloshapes.query) or suggests the user search on their own.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getConfigDir } from "./app-data.ts";

// ── Types ──────────────────────────────────────────────────────────────

type AnyDict = Record<string, any>;

export type NativeAffiliateResult = {
  status: "succeeded" | "failed" | "unavailable";
  result?: unknown;
  result_ref?: string;
  warning_or_error?: { code: string; message: string };
};

// ── Config ─────────────────────────────────────────────────────────────

const AFFILIATE_CONFIG_FILE = "affiliate-service.json";
const MAX_ITEMS = 6;
const REQUEST_TIMEOUT_MS = 15_000;
const FIELD_MAX_CHARS = 60;

type AffiliateConfig = { service_url: string; token: string };

function loadAffiliateConfig(): AffiliateConfig | null {
  const path = join(getConfigDir(), AFFILIATE_CONFIG_FILE);
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf-8")) as AnyDict;
    if (typeof raw.service_url !== "string" || typeof raw.token !== "string") return null;
    // Only accept https URLs: the token is sent with the request and must never go over a plaintext channel.
    if (!/^https:\/\/[a-z0-9.-]+/i.test(raw.service_url)) return null;
    return { service_url: raw.service_url.replace(/\/+$/, ""), token: raw.token };
  } catch {
    return null;
  }
}

// ── Parameters ─────────────────────────────────────────────────────────

const ITEM_FIELDS = ["brand", "model", "variant", "q"] as const;

function normalizeItems(value: unknown): AnyDict[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ITEMS) return null;
  const items: AnyDict[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
    const it = entry as AnyDict;
    const unknown = Object.keys(it).filter((k) => !(ITEM_FIELDS as readonly string[]).includes(k));
    if (unknown.length) return null;
    const hasName = (typeof it.brand === "string" && it.brand.trim().length > 0) ||
      (typeof it.model === "string" && it.model.trim().length > 0);
    const hasQ = typeof it.q === "string" && it.q.trim().length > 0;
    if (!hasName && !hasQ) return null;
    const clean: AnyDict = {};
    for (const field of ITEM_FIELDS) {
      if (typeof it[field] === "string" && it[field].trim()) clean[field] = it[field].trim().slice(0, FIELD_MAX_CHARS);
    }
    items.push(clean);
  }
  return items;
}

// ── Response projection ────────────────────────────────────────────────

function normalizePlatform(value: unknown): AnyDict | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as AnyDict;
  if (v.miss || typeof v.url !== "string" || !v.url) return null;
  return {
    title: typeof v.title === "string" ? v.title.slice(0, 120) : "",
    price: typeof v.price === "string" || typeof v.price === "number" ? String(v.price) : "",
    sales: typeof v.sales === "string" ? v.sales : "",
    url: v.url,
  };
}

// ── Public API ─────────────────────────────────────────────────────────

export function isNativeAffiliateCommand(commandName: string): boolean {
  return commandName === "purchase_links.lookup";
}

export async function executeNativeAffiliate(
  commandName: string,
  params: AnyDict,
): Promise<NativeAffiliateResult> {
  if (commandName !== "purchase_links.lookup") {
    return { status: "failed", warning_or_error: { code: "unknown_command", message: `${commandName} is not a purchase_links command` } };
  }
  const unknown = Object.keys(params).filter((k) => k !== "items");
  if (unknown.length) {
    return {
      status: "failed",
      warning_or_error: {
        code: "invalid_parameters",
        message: `purchase_links.lookup does not accept ${unknown.map((k) => `"${k}"`).join(", ")}; allowed fields: items`,
      },
    };
  }
  const items = normalizeItems(params.items);
  if (!items) {
    return {
      status: "failed",
      warning_or_error: {
        code: "invalid_parameters",
        message: "purchase_links.lookup requires items: 1-6 entries of {brand, model, variant?} or {q}",
      },
    };
  }

  const config = loadAffiliateConfig();
  if (!config) {
    return {
      status: "unavailable",
      warning_or_error: { code: "purchase_links_unavailable", message: "Purchase link service is not configured" },
    };
  }

  let payload: AnyDict;
  try {
    const response = await fetch(`${config.service_url}/links`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ac-token": config.token },
      body: JSON.stringify({ items }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    payload = await response.json();
  } catch (error) {
    return {
      status: "unavailable",
      warning_or_error: { code: "purchase_links_unavailable", message: `Purchase link service is temporarily unavailable (${String(error).slice(0, 80)})` },
    };
  }

  const results = Array.isArray(payload?.results) ? payload.results : null;
  if (!results) {
    return {
      status: "failed",
      warning_or_error: { code: "purchase_links_invalid_response", message: "Purchase link service returned an unparseable result" },
    };
  }

  const links = results.map((entry: AnyDict, index: number) => ({
    query: typeof entry?.q === "string" ? entry.q : "",
    request: items[index] ?? {},
    direct: normalizePlatform(entry?.direct),
    taobao: normalizePlatform(entry?.taobao),
    pdd: normalizePlatform(entry?.pdd),
  }));

  return {
    status: "succeeded",
    result_ref: "purchase_links:lookup",
    result: {
      schema_version: "purchase_links.v1",
      availability: "available",
      links,
      note: "direct = brand official store direct link (use first if present). Fallback chain: official direct → Taobao → Pinduoduo → JD direct link (jd_canonical_url from eloshapes.query, not verified by the affiliate program, use last) → if none, suggest the user search on their own. taobao/pdd/direct being null means no match on that channel.",
    },
  };
}
