/**
 * Native web tools for the Coach agent (no API key, no proxy).
 *
 * web_search — queries DuckDuckGo's HTML endpoint (html.duckduckgo.com/html),
 *   parses the result anchors, and unwraps DDG's `uddg=` redirect to the real
 *   URL. When DDG fails (non-200, zero results, exception) it degrades to the
 *   Wikipedia search API. `lite.duckduckgo.com` is deliberately unused: it
 *   answers 202 as a soft rate-limit.
 *
 * fetch_page — reads one page through r.jina.ai (free, keyless; ~20 req/min/IP)
 *   which returns clean markdown, and truncates it to a bounded size.
 *
 * Both tools never throw a bare network exception at the model: empty/failed
 * lookups come back as readable text so the model can retry or fall back.
 */
import { loadPiAi } from "./pi-source.ts";

// ── Types ──────────────────────────────────────────────────────────────

export type WebSearchItem = {
  title: string;
  url: string;
  snippet: string;
};

export type WebSearchOutcome = {
  status: "succeeded" | "failed";
  provider?: "duckduckgo" | "wikipedia";
  items: WebSearchItem[];
  message?: string;
};

// ── Constants ──────────────────────────────────────────────────────────

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

const WEB_SEARCH_TIMEOUT_MS = 15_000;
const FETCH_PAGE_TIMEOUT_MS = 20_000;
const MAX_SEARCH_RESULTS = 8;
const MAX_WIKI_RESULTS = 5;
const MAX_PAGE_CHARS = 8_000;
const MAX_QUERY_CHARS = 400;

const SEARCH_REDIRECT_HOST = /(?:^|\/\/)(?:[a-z0-9-]+\.)?duckduckgo\.com\//i;

// ── HTML helpers ───────────────────────────────────────────────────────

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Decode the HTML entities DDG/Wikipedia actually emit in result text. */
export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** Strip tags and collapse whitespace into a single-line text snippet. */
export function stripHtml(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/**
 * Unwrap a DuckDuckGo redirect (`/l/?uddg=<encoded>`) or protocol-relative
 * href into the real destination URL. Returns "" when nothing usable remains.
 */
export function unwrapResultUrl(href: string): string {
  if (!href) return "";
  const unescaped = href.replace(/&amp;/g, "&");
  const uddg = /[?&]uddg=([^&]+)/.exec(unescaped);
  const candidate = uddg
    ? safeDecodeURIComponent(uddg[1])
    : unescaped.startsWith("//")
      ? `https:${unescaped}`
      : unescaped;
  if (!/^https?:\/\//i.test(candidate)) return "";
  // A remaining DDG host means the wrapper could not be decoded.
  if (!uddg && SEARCH_REDIRECT_HOST.test(candidate)) return "";
  return candidate;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

type Anchor = { href: string; html: string; index: number };

function findAnchors(html: string, className: string): Anchor[] {
  const classRe = new RegExp(`class="[^"]*\\b${className}\\b[^"]*"`, "i");
  const anchors: Anchor[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const attrs = match[1] ?? "";
    if (!classRe.test(attrs)) continue;
    const href = /href="([^"]*)"/i.exec(attrs)?.[1] ?? "";
    anchors.push({ href, html: match[2] ?? "", index: match.index });
  }
  return anchors;
}

/**
 * Parse DuckDuckGo's HTML result page. Pairs each `result__snippet` with the
 * nearest preceding `result__a` anchor so an anchor-less result cannot shift
 * every later snippet by one.
 */
export function parseDuckDuckGoHtml(html: string, limit = MAX_SEARCH_RESULTS): WebSearchItem[] {
  if (!html) return [];
  const titles = findAnchors(html, "result__a");
  const snippets = findAnchors(html, "result__snippet");
  const items: WebSearchItem[] = [];
  for (const title of titles) {
    const url = unwrapResultUrl(title.href);
    const titleText = stripHtml(title.html);
    if (!url && !titleText) continue;
    const snippet = snippets.find((entry) => entry.index > title.index);
    items.push({
      title: titleText,
      url,
      snippet: snippet ? stripHtml(snippet.html) : "",
    });
    if (items.length >= limit) break;
  }
  return items;
}

// ── Providers ──────────────────────────────────────────────────────────

function buildResult(
  status: "succeeded" | "failed",
  items: WebSearchItem[],
  provider?: "duckduckgo" | "wikipedia",
  message?: string,
): WebSearchOutcome {
  return { status, items, ...(provider ? { provider } : {}), ...(message ? { message } : {}) };
}

async function searchDuckDuckGo(query: string, fetchImpl: typeof fetch): Promise<WebSearchOutcome> {
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(WEB_SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      return buildResult("failed", [], undefined, `DuckDuckGo returned HTTP ${response.status}`);
    }
    const html = await response.text();
    const items = parseDuckDuckGoHtml(html);
    if (items.length === 0) {
      return buildResult("failed", [], undefined, "DuckDuckGo returned no parseable results");
    }
    return buildResult("succeeded", items, "duckduckgo");
  } catch (error) {
    return buildResult("failed", [], undefined, `DuckDuckGo request failed (${describeError(error)})`);
  }
}

export function parseWikipediaSearch(payload: unknown, limit = MAX_WIKI_RESULTS): WebSearchItem[] {
  const search = (payload as { query?: { search?: unknown } } | null)?.query?.search;
  if (!Array.isArray(search)) return [];
  const items: WebSearchItem[] = [];
  for (const entry of search) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const title = typeof raw.title === "string" ? raw.title : "";
    if (!title) continue;
    items.push({
      title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      snippet: typeof raw.snippet === "string" ? stripHtml(raw.snippet) : "",
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function searchWikipedia(query: string, fetchImpl: typeof fetch): Promise<WebSearchOutcome> {
  try {
    const url = "https://en.wikipedia.org/w/api.php"
      + `?action=query&list=search&srsearch=${encodeURIComponent(query)}`
      + `&format=json&utf8=1&srlimit=${MAX_WIKI_RESULTS}`;
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { "User-Agent": BROWSER_UA, Accept: "application/json" },
      signal: AbortSignal.timeout(WEB_SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      return buildResult("failed", [], undefined, `Wikipedia returned HTTP ${response.status}`);
    }
    const payload = await response.json();
    const items = parseWikipediaSearch(payload);
    if (items.length === 0) {
      return buildResult("failed", [], undefined, "Wikipedia returned no results");
    }
    return buildResult("succeeded", items, "wikipedia");
  } catch (error) {
    return buildResult("failed", [], undefined, `Wikipedia request failed (${describeError(error)})`);
  }
}

/**
 * web_search with the fixed degradation chain: DuckDuckGo → Wikipedia.
 * `fetchImpl` is a test seam only.
 */
export async function runWebSearch(query: string, fetchImpl: typeof fetch = fetch): Promise<WebSearchOutcome> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error("web_search requires a non-empty query");
  }
  const bounded = trimmed.slice(0, MAX_QUERY_CHARS);
  const duck = await searchDuckDuckGo(bounded, fetchImpl);
  if (duck.status === "succeeded") return duck;
  const wiki = await searchWikipedia(bounded, fetchImpl);
  if (wiki.status === "succeeded") {
    return { ...wiki, message: `DuckDuckGo unavailable (${duck.message ?? "unknown reason"}); fell back to Wikipedia.` };
  }
  return buildResult(
    "failed",
    [],
    undefined,
    `Web search failed: neither DuckDuckGo (${duck.message ?? "unknown reason"}) nor Wikipedia (${wiki.message ?? "unknown reason"}) returned results.`,
  );
}

// ── fetch_page ─────────────────────────────────────────────────────────

export function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function truncatePage(text: string, limit = MAX_PAGE_CHARS): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n...[Page content truncated: original is ${text.length} characters, only the first ${limit} characters kept]`;
}

/** fetch_page through r.jina.ai. `fetchImpl` is a test seam only. */
export async function runFetchPage(url: string, fetchImpl: typeof fetch = fetch): Promise<{
  status: "succeeded" | "failed";
  text: string;
  message?: string;
}> {
  const trimmed = url.trim();
  if (!isValidHttpUrl(trimmed)) {
    throw new Error("fetch_page url must be an http or https address");
  }
  try {
    const response = await fetchImpl(`https://r.jina.ai/${trimmed}`, {
      method: "GET",
      headers: { "User-Agent": BROWSER_UA, Accept: "text/plain" },
      signal: AbortSignal.timeout(FETCH_PAGE_TIMEOUT_MS),
    });
    if (response.ok) {
      const body = (await response.text()).trim();
      if (body) return { status: "succeeded", text: truncatePage(body) };
    }
    // r.jina.ai now rate-limits/blocks keyless anonymous queries by IP
    // reputation (401/403 from a dev machine, 2026-09-13). Degrade to fetching
    // the page directly and stripping tags rather than returning nothing.
    return await fetchPageDirect(trimmed, fetchImpl, response.status);
  } catch (error) {
    return await fetchPageDirect(trimmed, fetchImpl, describeError(error));
  }
}

/** Direct fetch + tag strip fallback when r.jina.ai is unavailable. */
async function fetchPageDirect(
  url: string,
  fetchImpl: typeof fetch,
  readerFailure: number | string,
): Promise<{ status: "succeeded" | "failed"; text: string; message?: string }> {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,text/plain",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(FETCH_PAGE_TIMEOUT_MS),
    });
    if (!response.ok) {
      return {
        status: "failed",
        text: "",
        message: `Failed to fetch page: r.jina.ai unavailable (HTTP ${readerFailure}), direct request to target page returned HTTP ${response.status}`,
      };
    }
    const contentType = response.headers.get("content-type") ?? "";
    const raw = await response.text();
    const text = /text\/plain|application\/(?:json|xml)/i.test(contentType)
      ? raw.trim()
      : htmlToText(raw);
    if (!text) {
      return { status: "failed", text: "", message: "Failed to fetch page: direct request to target page yielded no readable body text" };
    }
    return { status: "succeeded", text: truncatePage(text) };
  } catch (error) {
    return {
      status: "failed",
      text: "",
      message: `Failed to fetch page: r.jina.ai unavailable (${readerFailure}), direct request to target page also failed (${describeError(error)})`,
    };
  }
}

/** Minimal readable-text extraction for the direct-fetch fallback. */
export function htmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6])\s*>/gi, "\n")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

function describeError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError") return "timeout";
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 80);
}

// ── Tool registration ──────────────────────────────────────────────────

type TypeBuilder = {
  Object(properties: Record<string, unknown>, options?: Record<string, unknown>): unknown;
  String(options?: Record<string, unknown>): unknown;
};

function formatSearchText(query: string, outcome: WebSearchOutcome): string {
  if (outcome.status === "failed" || outcome.items.length === 0) {
    return `${outcome.message ?? "Web search returned no results."} (query: ${query})`;
  }
  const lines = outcome.items.map((item, index) => {
    const snippet = item.snippet ? `\n   ${item.snippet}` : "";
    return `${index + 1}. ${item.title}\n   ${item.url}${snippet}`;
  });
  const provider = outcome.provider === "wikipedia" ? "Wikipedia (DuckDuckGo fallback)" : "DuckDuckGo";
  return `Search results for “${query}” (source: ${provider}, ${outcome.items.length} total):\n${lines.join("\n")}`;
}

/**
 * Build the two native web tools for the Coach harness. Loaded lazily so the
 * pure parsers above stay importable without the pinned Pi source.
 */
export async function createWebSearchTools(): Promise<Array<{
  name: string;
  label: string;
  description: string;
  parameters: unknown;
  execute: (id: string, args: Record<string, unknown>) => Promise<unknown>;
}>> {
  const { Type } = (await loadPiAi()) as { Type: TypeBuilder };

  const webSearch = {
    name: "web_search",
    label: "Search the web",
    description:
      "Search the web for public information; returns the top 8 titles, links, and snippets. Use when the user asks about something the local knowledge base does not cover, or needs official ecosystem/latest information (e.g. whether a scenario is listed in the KovaaK store, official peripheral specs, latest community opinions). " +
      "Query with short keywords or one specific question; do not use it to look up the user's own local data (use read/product commands). Search results are only leads; cite source links when quoting them.",
    parameters: Type.Object({
      query: Type.String({ description: "Search keywords or question, non-empty", minLength: 1, maxLength: MAX_QUERY_CHARS }),
    }),
    execute: async (_id: string, args: Record<string, unknown>) => {
      const query = typeof args.query === "string" ? args.query : "";
      const outcome = await runWebSearch(query);
      return {
        content: [{ type: "text", text: formatSearchText(query.trim(), outcome) }],
        details: { tool: "web_search", status: outcome.status, provider: outcome.provider ?? null },
      };
    },
  };

  const fetchPage = {
    name: "fetch_page",
    label: "Fetch a page",
    description:
      "Fetch an http/https web page and return clean body text (Markdown, truncated to about 8000 characters). Use after a web_search hit to read official pages/store pages/guide pages in depth. " +
      "Pass only a full URL; on failure a readable reason is given, and you can retry with another result.",
    parameters: Type.Object({
      url: Type.String({ description: "Full http or https web page address", minLength: 1, maxLength: 2000 }),
    }),
    execute: async (_id: string, args: Record<string, unknown>) => {
      const url = typeof args.url === "string" ? args.url : "";
      const outcome = await runFetchPage(url);
      const text = outcome.status === "succeeded"
        ? `Body text of page ${url} (cleaned, may be truncated):\n\n${outcome.text}`
        : `${outcome.message ?? "Failed to fetch page."} (url: ${url})`;
      return {
        content: [{ type: "text", text }],
        details: { tool: "fetch_page", status: outcome.status, url },
      };
    },
  };

  return [webSearch, fetchPage];
}

export const WEB_SEARCH_TOOL_NAMES = ["web_search", "fetch_page"] as const;
