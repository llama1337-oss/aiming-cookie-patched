import { expect, test } from "@playwright/test";

import {
  CAPTURE_STATUS,
  EVIDENCE_SEGMENTS,
  RUN_MULTIMODAL,
  RUN_PENDING_MULTIMODAL,
  analysisSession,
  apiScenario,
  installApiFixtures,
  installDesktopBridge,
  partialAnalysisSession,
  UNAVAILABLE_EVIDENCE_SEGMENTS,
} from "../fixtures/task7-fixtures";

function seekableMp4Analysis() {
  const base = analysisSession();
  const result = base.result;
  if (!result || result.schema_version !== "analysis_result.v2") {
    throw new Error("seekable MP4 fixture requires AnalysisResultV2");
  }
  return analysisSession({
    input_mode: "video_fallback",
    result: { ...result, input_mode: "video_fallback" },
    history: {
      ...base.history!,
      input_mode: "video_fallback",
      source_availability: { ...base.history!.source_availability, mp4: "available" },
      visual_replay: {
        kind: "seekable_mp4",
        available: true,
        seekable: true,
        endpoint: "/api/sessions/42/video",
        artifact_ref: "analysis:42:video",
        reason: null,
      },
    },
  });
}

test.describe("Task 7 failure matrix", () => {
  test("product state service failure does not block the Coach workspace", async ({ page }) => {
    await installApiFixtures(page, apiScenario({ failures: { "/api/product-state": 503 } }));
    await page.goto("/");
    // Startup gate failure lets through: workspace renders normally, failure is not treated as the first-use empty state.
    await expect(page.locator(".task6-messages")).toBeVisible();
    await expect(page.getByLabel("Coach messages").getByText("First stabilize the decel rhythm when approaching the target, then retest the same scenario.", { exact: true })).toBeVisible();
    await expect(page.locator("#coach-draft")).toBeVisible();
  });

  test("Tasks unavailable differs from an empty task list", async ({ page }) => {
    test.skip(true, "Tasks page has been retired (legacy URL redirect → /history); task failure state has no corresponding page");
    await installApiFixtures(page, apiScenario({ failures: { "/api/tasks": 503 } }));
    await page.goto("/tasks");
    await expect(page.locator('.ac-state[role="alert"]')).toContainText("Task status is temporarily unavailable");
    await expect(page.getByText("No analysis tasks yet")).toHaveCount(0);
  });

  test("History failure does not become no records", async ({ page }) => {
    await installApiFixtures(page, apiScenario({ failures: { "/api/sessions": 503 } }));
    await page.goto("/history");
    await expect(page.locator('.ac-state[role="alert"]')).toContainText("History is temporarily unavailable");
    await expect(page.getByText("A failed load isn't shown as an empty list.", { exact: false })).toBeVisible();
  });

  test("capture permission and alignment failures stay adjacent to their source", async ({ page }) => {
    test.skip(true, "/analyze page has been removed with no redirect kept (noted in browser-smoke “legacy Tasks and Analysis URLs redirect”); Run source status UI to be rewritten once the new IA stabilizes");
    await installDesktopBridge(page);
    await installApiFixtures(page, apiScenario({
      capture: { ...CAPTURE_STATUS, raw_input_permission: "denied", runtime_health: "degraded" },
      runs: [{
        ...RUN_PENDING_MULTIMODAL,
        supported_input_modes: ["video_fallback"],
        evidence_availability: { ...RUN_MULTIMODAL.evidence_availability, raw: "permission_denied" },
        alignment: { status: "failed" },
        limitations: ["permission_denied", "alignment_failed"],
      }],
    }));
    await page.goto("/analyze");
    await expect(page.getByText("Permission denied · Coverage 100%", { exact: true })).toBeVisible();
    await expect(page.getByText("Alignment failed", { exact: true })).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Input-native/ })).toBeDisabled();
  });

  for (const [status, copy] of [
    ["queued", "Analysis is waiting to be processed"],
    ["running", "Analysis is generating deterministic results"],
  ] as const) {
    test(`Analysis ${status} uses an explicit processing state`, async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
      await installApiFixtures(page, apiScenario({ analysis: analysisSession({ status, result: null }) }));
      await page.goto("/analysis/42");
      await expect(page.getByText(copy)).toBeVisible();
      await expect(page.getByText("No estimated percentages here.", { exact: false })).toBeVisible();
    });
  }

  test("retryable Analysis failure remains actionable", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
    await installApiFixtures(page, apiScenario({
      analysis: analysisSession({
        status: "failed",
        result: null,
        error: {
          schema_version: "error.v1",
          category: "local_cv_runtime",
          code: "video_failed",
          message: "Video analysis failed; native results are unaffected.",
          retryable: true,
          trace_id: null,
          details: null,
        },
      }),
    }));
    await page.goto("/analysis/42");
    await expect(page.locator('.ac-state[role="alert"]')).toContainText("Analysis didn't finish");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("partial Analysis preserves native results and marks video unavailable", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
    await installApiFixtures(page, apiScenario({
      analysis: partialAnalysisSession(),
      evidenceSegments: UNAVAILABLE_EVIDENCE_SEGMENTS,
    }));
    await page.goto("/analysis/42");
    await expect(page.getByText("Some visual results unavailable")).toBeVisible();
    await expect(page.getByText("Input-native results are kept", { exact: false })).toBeVisible();
    await page.getByRole("tab", { name: "Video" }).click();
    await expect(page.getByText("Visual evidence is currently unavailable")).toBeVisible();
  });

  test("video fallback requests managed playback when EvidenceSegment overlays are unavailable", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
    await installApiFixtures(page, apiScenario({
      analysis: seekableMp4Analysis(),
      failures: { "/api/sessions/42/evidence-segments": 404 },
    }));
    let requestedUrl = "";
    let requestedOwner = "";
    page.on("request", (request) => {
      if (new URL(request.url()).pathname !== "/api/sessions/42/video") return;
      requestedUrl = request.url();
      requestedOwner = request.headers()["x-user-id"] ?? "";
    });

    await page.goto("/analysis/42");
    await page.getByRole("tab", { name: "Video" }).click();
    await expect.poll(() => requestedUrl).not.toBe("");
    expect(new URL(requestedUrl).pathname).toBe("/api/sessions/42/video");
    expect(requestedOwner).toBe(process.env.NEXT_PUBLIC_USER_ID ?? "dev");
  });

  test("EvidenceSegment failure stays local to the timeline and retry preserves the player", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
    await installApiFixtures(page, apiScenario({ analysis: seekableMp4Analysis() }));
    let segmentRequests = 0;
    await page.route("**/api/sessions/42/evidence-segments", async (route) => {
      segmentRequests += 1;
      if (segmentRequests === 1) {
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ detail: "unavailable" }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(EVIDENCE_SEGMENTS) });
    });

    await page.goto("/analysis/42");
    await page.getByRole("tab", { name: "Video" }).click();
    const player = page.locator("video");
    await expect(player).toBeVisible();
    await page.getByRole("button", { name: /^Evidence segment \d+$/ }).click();
    await expect(page.getByText("Evidence segment temporarily unavailable")).toBeVisible();
    await player.evaluate((element) => element.dataset.testPlayer = "retained");

    await page.getByRole("button", { name: "Retry evidence segment" }).click();
    await expect.poll(() => segmentRequests).toBe(2);
    await expect(page.getByText("Evidence segment temporarily unavailable")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Evidence segment/ }).first()).toBeVisible();
    await expect(player).toHaveAttribute("data-test-player", "retained");
  });

  test("an empty EvidenceSegment response remains an empty timeline state", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
    await installApiFixtures(page, apiScenario({ analysis: seekableMp4Analysis() }));
    await page.route("**/api/sessions/42/evidence-segments", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...EVIDENCE_SEGMENTS, segments: [] }),
      });
    });

    await page.goto("/analysis/42");
    await page.getByRole("tab", { name: "Video" }).click();
    await expect(page.locator("video")).toBeVisible();
    await page.getByRole("button", { name: /^Evidence segment \d+$/ }).click();
    await expect(page.getByText("No usable evidence segments")).toBeVisible();
    await expect(page.getByText("Evidence segment temporarily unavailable")).toHaveCount(0);
  });

  test("Desktop managed video preserves the handler route segments", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
    await installDesktopBridge(page);
    await installApiFixtures(page, apiScenario({ analysis: seekableMp4Analysis() }));
    let requestedUrl = "";
    await page.route("http://aiming-cookie-media.localhost/**", async (route) => {
      requestedUrl = route.request().url();
      await route.fulfill({
        status: 410,
        contentType: "application/json",
        body: JSON.stringify({
          schema_version: "managed_video_unavailable.v1",
          availability: "unavailable",
          reason: "managed_video_unavailable",
        }),
      });
    });

    await page.goto("/analysis/42");
    await page.getByRole("tab", { name: "Video" }).click();
    await expect.poll(() => requestedUrl).not.toBe("");
    await expect(page.getByText("Visual evidence is currently unavailable")).toBeVisible();

    expect(new URL(requestedUrl).pathname).toBe("/analysis/42");
    expect(requestedUrl).not.toMatch(/%2F/i);
  });

  test("deleted Analysis reference is unavailable rather than empty", async ({ page }) => {
    test.skip(true, "Standalone Analysis page was retired with the 2026-08-10 Coach-first IA (/analysis/:id only redirects → /history); equivalent assertions to be rewritten for the new IA once Coach cards/History details stabilize");
    await installApiFixtures(page, apiScenario({ failures: { "/api/sessions/42": 404 } }));
    await page.goto("/analysis/42");
    await expect(page.locator('.ac-state[role="alert"]')).toContainText("This analysis is deleted or unavailable");
  });
});
