import { test, expect } from "@playwright/test";

import { installApiFixtures } from "../fixtures/task7-fixtures";

// Temporary visual check: four-state screenshots of the "new chat home" (empty-chat redesign signed off by Diandian on 0910).
// Artifacts are written to .zcode/, only for manual review this round; not added to the snapshot library.

const out = "C:/Users/wazi/Desktop/Aiming-cookie/.zcode/";

test("coach home renders, chips fill draft, mention opens, send settles", async ({ page }) => {
  await installApiFixtures(page);
  await page.goto("/");

  // Startup restores the last session by default (fixture has message history) — the empty home appears after “New chat”
  await page.getByRole("button", { name: "New chat" }).first().click();
  const hero = page.locator(".task6-empty-hero");
  await expect(hero).toBeVisible();
  await expect(page.locator(".task6-home-greet")).toBeVisible();
  await expect(page.locator(".task6-home-chips .task6-suggestion")).toHaveCount(3);
  await page.screenshot({ path: `${out}ac-home-1-initial.png` });

  // Clicking a chip = fills the draft, does not send directly
  await page.locator(".task6-home-chips .task6-suggestion").first().click();
  await expect(page.locator("#coach-draft")).not.toHaveValue("");
  await page.screenshot({ path: `${out}ac-home-2-chip-fill.png` });
  await page.locator("#coach-draft").fill("");

  // The @ reference button opens the candidate list
  await page.locator(".task6-composer-mention").click();
  await expect(page.locator(".task6-mention-menu")).toBeVisible();
  await page.screenshot({ path: `${out}ac-home-3-mention.png` });
  await page.keyboard.press("Escape");

  // Send: after the transition, return to the regular chat layout; the footer composer takes over
  await page.locator("#coach-draft").fill("Help me look at my recent training status.");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(180);
  await page.screenshot({ path: `${out}ac-home-4-transition.png` });
  await expect(page.locator("footer.task6-composer .task6-composer-input")).toBeVisible();
  await expect(page.locator('.task6-message-entry[data-role="user"]').first()).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}ac-home-5-settled.png` });
  await expect(page.locator(".task6-empty-hero")).toHaveCount(0);
});
