// 0911 scrollbar position review: History page + Settings page, screenshot while scrolling + measure scrollbar geometry
import pw from "playwright";
const connectOverCDP = (a) => pw.chromium.connectOverCDP(a);

const browser = await connectOverCDP("http://127.0.0.1:9223");
const context = browser.contexts()[0];
const page = context.pages().find((p) => p.url().startsWith("http://tauri.localhost")) ?? context.pages()[0];

// ── History page ──
await page.getByRole("button", { name: /Training history|History/ }).first().click();
await page.waitForURL("**/history**", { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const sc = [...document.querySelectorAll("*")].find(e => e.scrollHeight > e.clientHeight + 200 && getComputedStyle(e).overflowY !== "visible");
  if (sc) sc.scrollTop = 300;
});
await page.waitForTimeout(300);
await page.screenshot({ path: "C:/Users/wazi/Desktop/Aiming-cookie/.zcode/history-shots/30-hist-scrollbar.png" });
const hist = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("*").forEach((el) => {
    if (el.scrollHeight > el.clientHeight + 100) {
      const cs = getComputedStyle(el);
      if (cs.overflowY === "auto" || cs.overflowY === "scroll") {
        const r = el.getBoundingClientRect();
        // Estimate scrollbar width
        const sw = el.offsetWidth - el.clientWidth;
        out.push({ cls: (el.className||"").toString().slice(0,50), x: Math.round(r.x), w: Math.round(r.width), scrollBarW: sw, right: Math.round(r.right), winW: innerWidth });
      }
    }
  });
  return { out, winW: innerWidth, winH: innerHeight };
});
console.log("HISTORY:", JSON.stringify(hist, null, 1));

// ── Settings page ──
await page.getByRole("button", { name: /Settings/ }).first().click();
await page.waitForURL("**/settings**", { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const sc = [...document.querySelectorAll("*")].find(e => e.scrollHeight > e.clientHeight + 200 && getComputedStyle(e).overflowY !== "visible");
  if (sc) sc.scrollTop = 300;
});
await page.waitForTimeout(300);
await page.screenshot({ path: "C:/Users/wazi/Desktop/Aiming-cookie/.zcode/history-shots/31-settings-scrollbar.png" });
const set = await page.evaluate(() => {
  const out = [];
  document.querySelectorAll("*").forEach((el) => {
    if (el.scrollHeight > el.clientHeight + 100) {
      const cs = getComputedStyle(el);
      if (cs.overflowY === "auto" || cs.overflowY === "scroll") {
        const r = el.getBoundingClientRect();
        const sw = el.offsetWidth - el.clientWidth;
        out.push({ cls: (el.className||"").toString().slice(0,50), x: Math.round(r.x), w: Math.round(r.width), scrollBarW: sw, right: Math.round(r.right) });
      }
    }
  });
  return out;
});
console.log("SETTINGS:", JSON.stringify(set, null, 1));
await browser.close();
