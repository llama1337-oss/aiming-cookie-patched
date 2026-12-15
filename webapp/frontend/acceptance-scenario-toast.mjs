// Focused proof that the Coach scenario ui_event reaches the frontend and
// openKovaakScenario dispatches the Steam deep link (toast shows Rust result).
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require(path.resolve("node_modules/playwright-core/index.js"));
const browser = await chromium.connectOverCDP("http://127.0.0.1:9223");
const page = browser.contexts()[0].pages()[0];
await page.bringToFront();
await page.getByRole("button", { name: "New chat" }).first().click();
await page.waitForTimeout(1200);
const composer = page.locator("textarea[placeholder^='Ask Coach']").first();
await composer.waitFor({ state: "visible", timeout: 15000 });
await composer.click();
await composer.fill("Just open 1wall 6targets small for me, no need to confirm again.");
await page.getByRole("button", { name: "Send" }).first().click();
let toast = null;
const deadline = Date.now() + 180000;
while (Date.now() < deadline && !toast) {
  await page.waitForTimeout(1500);
  const text = await page.evaluate(() => document.body.innerText);
  if (text.includes("KovaaK launch requested")) toast = "KovaaK launch requested. Make sure the target scenario has loaded.";
  if (text.includes("This scenario isn't installed in your local KovaaK")) toast = "This scenario isn't installed in your local KovaaK. Subscribe or download it first.";
}
console.log(JSON.stringify({ toast }));
await browser.close();
