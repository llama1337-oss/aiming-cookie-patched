import { chromium } from "@playwright/test";

// Connect via CDP to the real-device WebView and dump suspicious "drag bar" elements along the right edge.
async function main() {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9223");
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0];
  await page.goto("http://localhost:3000/history");
  await page.waitForTimeout(2500);

  const report = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("*")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      // Near the viewport's right edge (±24px) or beyond it, strip-shaped (width ≤ 12px and height ≥ 200px, or width ≤4px)
      const nearRight = r.right > vw - 24;
      const stripish = (r.width <= 12 && r.height >= 200) || r.width <= 4;
      if (nearRight && stripish) {
        out.push(`${el.tagName}.${(el.className || "").toString().slice(0, 60)} rect=${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)} vw=${vw} cursor=${cs.cursor} bg=${cs.backgroundColor}`);
      }
    }
    return out.slice(0, 12);
  });
  console.log("STRIPS:", JSON.stringify(report, null, 1));
  await page.screenshot({ path: "E:\\DevCache\\temp\\history-right-edge.png" });
  console.log("screenshot saved");
  await browser.close();
}

void main();
