import { expect, test } from "@playwright/test";

import {
  RUN_MULTIMODAL,
  RUN_NATIVE,
  apiScenario,
  installApiFixtures,
  installDesktopBridge,
} from "../fixtures/task7-fixtures";
import type { KovaaKRunListItem } from "../lib/types";

function pendingRun(id: number): KovaaKRunListItem {
  return {
    ...RUN_NATIVE,
    id,
    run_ref: `run:${id}`,
    source_key: `pending-run-${id}`,
    scenario: `Pending Scenario ${id}`,
    readiness_state: "pending_analysis",
    analysis_count: 0,
  };
}

test.beforeEach(async ({ page }) => {
  await installDesktopBridge(page);
});

test("multi-selected pending runs hand a draft request to the Coach composer", async ({ page }) => {
  // Empty session list = post-restart scenario: the intent navigation should land on a new draft.
  await installApiFixtures(page, apiScenario({
    coachSessions: [],
    runs: [
      { ...RUN_MULTIMODAL, readiness_state: "pending_analysis", analysis_count: 0 },
      { ...RUN_NATIVE, readiness_state: "pending_analysis", analysis_count: 0 },
    ],
  }));
  await page.goto("/history");

  const checkboxes = page.locator("section[aria-labelledby='pending-title'] input[type='checkbox']");
  await expect(checkboxes).toHaveCount(2);
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();

  const coachButton = page.getByRole("button", { name: "Ask Coach to analyze (2)" }).first();
  await expect(coachButton).toBeVisible();

  // Analysis must not be triggered before handing off to Coach.
  let analyzePosted = false;
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/api\/kovaak-runs\/\d+\/analyze$/.test(new URL(request.url()).pathname)) {
      analyzePosted = true;
    }
  });
  await coachButton.click();

  await page.waitForURL((url) => url.pathname === "/");
  const composer = page.locator("#coach-draft");
  await expect(composer).toHaveValue(/Please analyze these training runs: [\s\S]*run:7[\s\S]*;[\s\S]*run:8[\s\S]*, and discuss the main issues and how to improve./);
  expect(analyzePosted).toBe(false);
});

test("a single selected run hands a singular draft to the Coach composer", async ({ page }) => {
  await installApiFixtures(page, apiScenario({
    coachSessions: [],
    runs: [{ ...RUN_MULTIMODAL, readiness_state: "pending_analysis", analysis_count: 0 }],
  }));
  await page.goto("/history");

  await page.locator("section[aria-labelledby='pending-title'] input[type='checkbox']").first().check();
  await page.getByRole("button", { name: "Ask Coach to analyze", exact: true }).first().click();

  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.locator("#coach-draft")).toHaveValue(/Please analyze this training run: [\s\S]*\(run:7\)[\s\S]*\.$/);
});

test("selection is capped at five pending runs with an explicit notice", async ({ page }) => {
  await installApiFixtures(page, apiScenario({
    runs: Array.from({ length: 6 }, (_, index) => pendingRun(index + 1)),
  }));
  await page.goto("/history");

  const checkboxes = page.locator("section[aria-labelledby='pending-title'] input[type='checkbox']");
  await expect(checkboxes).toHaveCount(6);
  for (let index = 0; index < 5; index += 1) {
    await checkboxes.nth(index).check();
  }
  await expect(page.getByRole("button", { name: "Ask Coach to analyze (5)" }).first()).toBeVisible();

  // The 6th checkbox is blocked by the limit: use click (check() would fail since the state does not change).
  await checkboxes.nth(5).click();
  await expect(page.getByText("Select up to 5 entries at once to hand to Coach.")).toBeVisible();
  await expect(checkboxes.nth(5)).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Ask Coach to analyze (5)" }).first()).toBeVisible();
});

test("run records are selectable except when no input tier is available", async ({ page }) => {
  const noTierRun: KovaaKRunListItem = {
    ...RUN_NATIVE,
    id: 9,
    run_ref: "run:9",
    source_key: "no-tier-run",
    scenario: "No Tier Scenario",
    supported_input_modes: [],
    readiness_state: "analyzed",
    analysis_count: 0,
  };
  await installApiFixtures(page, apiScenario({
    coachSessions: [],
    runs: [RUN_NATIVE, noTierRun],
  }));
  await page.goto("/history");

  // The training history section also offers checkboxes; rows with no usable tier are disabled with a reason.
  const checkboxes = page.locator("section[aria-labelledby='runs-title'] input[type='checkbox']");
  await expect(checkboxes).toHaveCount(2);
  await expect(checkboxes.nth(1)).toBeDisabled();
  await expect(checkboxes.nth(1)).toHaveAttribute("title", "Not enough evidence to analyze");

  // Checking a usable training record likewise hands the prompt to Coach.
  await checkboxes.nth(0).check();
  await page.getByRole("button", { name: "Ask Coach to analyze", exact: true }).first().click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.locator("#coach-draft")).toHaveValue(/Please analyze this training run: [\s\S]*\(run:8\)[\s\S]*\.$/);
});

test("finished analysis records can be attached to a Coach draft by analysis ref", async ({ page }) => {
  await installApiFixtures(page, apiScenario({
    coachSessions: [],
    runs: [],
  }));
  await page.goto("/history");

  // Analysis history section: completed analyses can be checked and handed to Coach.
  const analysisBoxes = page.locator("section[aria-labelledby='analysis-title'] input[type='checkbox']");
  await expect(analysisBoxes.first()).toBeVisible();
  await analysisBoxes.first().check();
  await page.getByRole("button", { name: "Ask Coach to analyze", exact: true }).first().click();
  await page.waitForURL((url) => url.pathname === "/");
  // The fixture's default analysis record is analysis:42; the prompt references it via an analysis ref.
  await expect(page.locator("#coach-draft")).toHaveValue(/Please review this analysis: [\s\S]*\(analysis:42\)[\s\S]*\.$/);
});

test("history no longer exposes the run inspector or analysis summary entry points", async ({ page }) => {
  await installApiFixtures(page, apiScenario());
  await page.goto("/history");

  await expect(page.getByRole("button", { name: "View run" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View summary" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Analysis summary" })).toHaveCount(0);

  // Section order: pending training -> analysis history -> training history.
  const pending = page.locator("#pending-title");
  const analysis = page.locator("#analysis-title");
  const runs = page.locator("#runs-title");
  await expect(pending).toBeVisible();
  await expect(analysis).toBeVisible();
  await expect(runs).toBeVisible();
  const pendingBox = await pending.boundingBox();
  const analysisBox = await analysis.boundingBox();
  const runsBox = await runs.boundingBox();
  expect(pendingBox?.y).toBeLessThan(analysisBox?.y ?? Number.POSITIVE_INFINITY);
  expect(analysisBox?.y).toBeLessThan(runsBox?.y ?? Number.POSITIVE_INFINITY);
});
