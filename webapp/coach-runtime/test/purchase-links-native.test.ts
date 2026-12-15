import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// getConfigDir caches DATA_ROOT on first call, so the isolated root must be set before any assertion.
const dataRoot = mkdtempSync(join(tmpdir(), "ac-purchase-links-"));
mkdirSync(join(dataRoot, "config"), { recursive: true });
process.env.DATA_ROOT = dataRoot;

import { executeNativeAffiliate, isNativeAffiliateCommand } from "../src/affiliate-native.ts";

const CONFIG_PATH = join(dataRoot, "config", "affiliate-service.json");

function writeConfig(body: unknown): void {
  writeFileSync(CONFIG_PATH, JSON.stringify(body), "utf-8");
}

const ORIGINAL_FETCH = globalThis.fetch;

test.afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
});

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

test("Official direct-sale platform results map to direct, taking priority over Taobao", async () => {
  writeConfig({ service_url: "https://affiliate.example.com", token: "tok" });
  globalThis.fetch = (async (_url: any, init: any) => {
    assert.equal(init.headers["x-ac-token"], "tok");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            q: "gwolves htx 4k",
            direct: { platform: "direct", title: "HTX Wireless Mouse 4K Edition", url: "https://www.g-wolves.cn/products/htx4k-wireless-gaming-mouse?ref=bzkvvtdy" },
            taobao: null,
            pdd: null,
          },
        ],
      }),
    };
  }) as typeof fetch;

  const result = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ brand: "G-Wolves", model: "HTX 4K" }],
  });
  assert.equal(result.status, "succeeded");
  const links = (result.result as any).links;
  assert.equal(links[0].direct.url, "https://www.g-wolves.cn/products/htx4k-wireless-gaming-mouse?ref=bzkvvtdy");
  assert.equal(links[0].taobao, null);
});

test("isNativeAffiliateCommand only accepts purchase_links.lookup", () => {
  assert.equal(isNativeAffiliateCommand("purchase_links.lookup"), true);
  assert.equal(isNativeAffiliateCommand("eloshapes.query"), false);
});

test("Parameter contract: invalid items and unknown top-level fields are rejected", async () => {
  const noItems = await executeNativeAffiliate("purchase_links.lookup", {});
  assert.equal(noItems.status, "failed");
  assert.equal(noItems.warning_or_error?.code, "invalid_parameters");

  const emptyItems = await executeNativeAffiliate("purchase_links.lookup", { items: [] });
  assert.equal(emptyItems.status, "failed");

  const badItem = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ brand: "Logitech", price: "599" }],
  });
  assert.equal(badItem.status, "failed");

  const blankItem = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ variant: "SE" }],
  });
  assert.equal(blankItem.status, "failed");

  const unknownTop = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ brand: "Logitech", model: "G304" }],
    force: true,
  });
  assert.equal(unknownTop.status, "failed");

  const tooMany = await executeNativeAffiliate("purchase_links.lookup", {
    items: Array.from({ length: 7 }, () => ({ brand: "Razer", model: "Viper" })),
  });
  assert.equal(tooMany.status, "failed");
});

test("Returns unavailable when the service is not configured (Coach uses the fallback chain)", async () => {
  rmSync(CONFIG_PATH, { force: true });
  const result = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ brand: "Logitech", model: "G304" }],
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.warning_or_error?.code, "purchase_links_unavailable");
});

test("Non-https service URLs are treated as not configured", async () => {
  writeConfig({ service_url: "http://affiliate.example.com", token: "t" });
  const result = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ brand: "Logitech", model: "G304" }],
  });
  assert.equal(result.status, "unavailable");
});

test("Hit results are normalized: Taobao projection, pdd miss becomes null", async () => {
  writeConfig({ service_url: "https://affiliate.example.com", token: "tok" });
  globalThis.fetch = (async (_url: any, init: any) => {
    assert.equal(init.headers["x-ac-token"], "tok");
    assert.equal(new URL(String(_url)).pathname, "/links");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            q: "logitech Logitech G304",
            taobao: { platform: "taobao", title: "Logitech G304 wireless mouse", price: "179", sales: "60k+", url: "https://s.click.taobao.com/t?e=x" },
            pdd: { platform: "pdd", miss: true, reason: "no_match" },
          },
        ],
      }),
    };
  }) as typeof fetch;

  const result = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ brand: "Logitech", model: "G304" }],
  });
  assert.equal(result.status, "succeeded");
  const links = (result.result as any).links;
  assert.equal(links.length, 1);
  assert.equal(links[0].taobao.url, "https://s.click.taobao.com/t?e=x");
  assert.equal(links[0].taobao.price, "179");
  assert.equal(links[0].pdd, null);
  assert.deepEqual(links[0].request, { brand: "Logitech", model: "G304" });
});

test("Service 5xx returns unavailable instead of throwing", async () => {
  writeConfig({ service_url: "https://affiliate.example.com", token: "tok" });
  globalThis.fetch = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as typeof fetch;
  const result = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ brand: "Razer", model: "Viper V3 Pro" }],
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.warning_or_error?.code, "purchase_links_unavailable");
});

test("Service response missing results is judged failed", async () => {
  writeConfig({ service_url: "https://affiliate.example.com", token: "tok" });
  globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ error: "bad" }) })) as typeof fetch;
  const result = await executeNativeAffiliate("purchase_links.lookup", {
    items: [{ q: "Logitech G304" }],
  });
  assert.equal(result.status, "failed");
  assert.equal(result.warning_or_error?.code, "purchase_links_invalid_response");
});
