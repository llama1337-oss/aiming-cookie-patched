import { expect, test, type Locator } from "@playwright/test";

import {
  ANALYSIS_DATA_TRACKING,
  ANALYSIS_FAMILY_FLICKING,
  ANALYSIS_FAMILY_FLICKING_UNAVAILABLE,
  ANALYSIS_FAMILY_SWITCHING,
  ANALYSIS_FAMILY_TRACKING,
  analysisSession,
  apiScenario,
  installApiFixtures,
} from "../fixtures/task7-fixtures";

function familyAnalysis(
  family: "static_clicking" | "continuous_tracking" | "target_switching",
  inputMode: "input_native" | "multimodal" | "video_fallback",
) {
  const base = analysisSession();
  if (!base.result || base.result.schema_version !== "analysis_result.v2") throw new Error("family fixture requires v2");
  return analysisSession({
    result: {
      ...base.result,
      analysis_type: family === "target_switching" ? "target_switching" : family === "continuous_tracking" ? "tracking" : "flicking",
      input_mode: inputMode,
      input_snapshot: {
        ...base.result.input_snapshot,
        scenario_resolution: {
          ...base.result.input_snapshot.scenario_resolution!,
          aim_family: family,
        },
      },
    },
  });
}

async function expectSvgToKeepViewBoxRatio(svg: Locator) {
  const ratios = await svg.evaluate((node) => {
    const element = node as SVGSVGElement;
    const rect = element.getBoundingClientRect();
    const viewBox = element.viewBox.baseVal;
    return {
      rendered: rect.width / rect.height,
      source: viewBox.width / viewBox.height,
    };
  });
  expect(ratios.rendered).toBeCloseTo(ratios.source, 1);
}

test("Analysis Data renders its bounded input-native projection", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  await installApiFixtures(page, apiScenario());
  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();

  await expect(page.getByText("Movement smoothness (SPARC)").first()).toBeVisible();
  await expect(page.getByText("sparc", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Flick by flick" })).toBeVisible();
  await expect(page.getByText("analysis:42:source", { exact: false })).toHaveCount(0);
});

test("Analysis Data labels partial deterministic metrics as descriptive", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  const base = analysisSession();
  if (!base.result || base.result.schema_version !== "analysis_result.v2") {
    throw new Error("Analysis Data fixture requires AnalysisResultV2");
  }
  await installApiFixtures(page, apiScenario({
    analysis: analysisSession({
      result: {
        ...base.result,
        deterministic: {
          ...base.result.deterministic,
          support_status: "partial",
        },
      },
    }),
  }));

  await page.goto("/analysis/42");
  await expect(page.getByText(/Descriptive results/)).toBeVisible();
  await page.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("heading", { name: "Experimental or limited metrics" })).toBeVisible();
  await expect(page.getByText("Movement smoothness (SPARC)", { exact: true }).first()).toBeVisible();
});

test("Analysis Data translates and deduplicates shared limitations", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  const base = analysisSession();
  if (!base.result || base.result.schema_version !== "analysis_result.v2") {
    throw new Error("Analysis Data fixture requires AnalysisResultV2");
  }
  const sparc = base.result.deterministic.metrics?.sparc;
  if (!sparc || typeof sparc !== "object") {
    throw new Error("Analysis Data fixture requires a structured SPARC metric");
  }
  await installApiFixtures(page, apiScenario({
    analysis: analysisSession({
      result: {
        ...base.result,
        deterministic: {
          ...base.result.deterministic,
          limitations: [
            "Exact scenario hash, 1920x1080 resolution and one target bot only.",
            "Unknown or multi-target scenarios remain fail-closed.",
          ],
          metrics: {
            ...base.result.deterministic.metrics,
            sparc: {
              ...sparc,
              limitations: [
                "Exact scenario hash, 1920x1080 resolution and one target bot only.",
                "alignment_latency_reported_separately",
              ],
            },
          },
        },
        input_snapshot: {
          ...base.result.input_snapshot,
          scenario_resolution: {
            ...base.result.input_snapshot.scenario_resolution!,
            limitations: [
              "Exact reviewed scenario hash, 1920x1080 resolution and one target bot only.",
              "Unknown hashes and concurrent target layouts are not classified by this entry.",
            ],
          },
        },
      },
    }),
  }));

  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByText("Applies only to the current reviewed scenario at 1920×1080 with a single-target layout.")).toHaveCount(1);
  await expect(page.getByText("Unknown or multi-target layouts don't produce this kind of conclusion.")).toHaveCount(1);
  await expect(page.getByText("Alignment latency is reported separately and isn't the same as tracking lag.")).toBeVisible();
  await expect(page.getByText("Exact scenario hash", { exact: false })).toBeHidden();
});

test("Tracking Data renders real windows and keeps response timing observational", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  await installApiFixtures(page, apiScenario({
    analysis: familyAnalysis("continuous_tracking", "multimodal"),
    analysisData: ANALYSIS_DATA_TRACKING,
    analysisFamilyData: ANALYSIS_FAMILY_TRACKING,
  }));
  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("heading", { name: "Tracking segments" })).toBeVisible();
  await expect(page.getByText("specific response sources can't be separated", { exact: false })).toBeVisible();
  await expect(page.getByText(/human reaction (?:time|latency)/)).toHaveCount(0);
});

test("Switching Data renders each complete chain and its four bounded metrics", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  await installApiFixtures(page, apiScenario({
    analysis: familyAnalysis("target_switching", "multimodal"),
    analysisFamilyData: ANALYSIS_FAMILY_SWITCHING,
  }));
  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("heading", { name: "Switch chains" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Full switch #1.*Time to switch to the new target.*Switch distance.*Path efficiency.*Post-arrival settle duration/ })).toBeVisible();
});

test("native Flicking keeps real rows while video seek remains unavailable", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  await installApiFixtures(page, apiScenario({
    analysis: familyAnalysis("static_clicking", "input_native"),
    analysisFamilyData: ANALYSIS_FAMILY_FLICKING,
  }));
  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("heading", { name: "Flick by flick" })).toBeVisible();
  await expect(page.getByText("Acceleration phase", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Deceleration phase", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/^Settle 0 ms$/).first()).toBeVisible();
  await page.getByRole("tab", { name: "Video" }).click();
  await expect(page.getByText("No visual evidence available", { exact: true })).toBeVisible();
});

test("Data charts preserve their geometry while Coach resizes the workspace", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  await page.setViewportSize({ width: 1280, height: 820 });
  await installApiFixtures(page, apiScenario());
  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();

  const coach = page.getByRole("complementary", { name: "Coach" });
  const phaseChart = page.locator('svg[viewBox="0 0 360 90"]');
  const pathChart = page.locator('svg[viewBox="0 0 360 110"]');
  await expect(coach).toBeVisible();
  await expectSvgToKeepViewBoxRatio(phaseChart);
  await expectSvgToKeepViewBoxRatio(pathChart);

  const initialWidth = (await phaseChart.boundingBox())?.width ?? 0;
  await page.getByRole("separator", { name: "Resize Coach width" }).press("ArrowRight");
  await expect.poll(async () => (await phaseChart.boundingBox())?.width ?? 0).toBeLessThan(initialWidth);
  await expectSvgToKeepViewBoxRatio(phaseChart);
  await expectSvgToKeepViewBoxRatio(pathChart);

  for (const width of [960, 720]) {
    await page.setViewportSize({ width, height: 820 });
    const dialog = page.getByRole("dialog", { name: "Coach" });
    if (await dialog.isVisible()) await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expectSvgToKeepViewBoxRatio(phaseChart);
    await expectSvgToKeepViewBoxRatio(pathChart);
  }
});

test("Tracking charts use the full card width when formal metrics are absent", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  await page.setViewportSize({ width: 1280, height: 820 });
  await installApiFixtures(page, apiScenario({
    analysis: familyAnalysis("continuous_tracking", "multimodal"),
    analysisData: ANALYSIS_DATA_TRACKING,
    analysisFamilyData: ANALYSIS_FAMILY_TRACKING,
  }));
  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();

  const layout = page.locator('[data-family="tracking"]');
  await expect(layout).toHaveAttribute("data-metrics", "empty");
  const widthShare = await layout.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const detail = node.lastElementChild?.getBoundingClientRect();
    return detail ? detail.width / rect.width : 0;
  });
  expect(widthShare).toBeGreaterThan(0.95);
  await expectSvgToKeepViewBoxRatio(page.locator('svg[viewBox="0 0 360 100"]'));

  await page.setViewportSize({ width: 720, height: 820 });
  const dialog = page.getByRole("dialog", { name: "Coach" });
  if (await dialog.isVisible()) await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(720);
  await expectSvgToKeepViewBoxRatio(page.locator('svg[viewBox="0 0 360 100"]'));
});

test("video-fallback Flicking stays unavailable without replacing generic metrics", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
  await installApiFixtures(page, apiScenario({
    analysis: familyAnalysis("static_clicking", "video_fallback"),
    analysisFamilyData: ANALYSIS_FAMILY_FLICKING_UNAVAILABLE,
  }));
  await page.goto("/analysis/42");
  await page.getByRole("tab", { name: "Data" }).click();

  await expect(page.getByRole("note").filter({ hasText: "Flick" })).toBeVisible();
  await expect(page.getByText("Movement smoothness (SPARC)", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Flick #/)).toHaveCount(0);
});
