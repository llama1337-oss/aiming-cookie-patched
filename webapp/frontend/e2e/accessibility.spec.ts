import { expect, test } from "@playwright/test";

import {
  apiScenario,
  analysisSession,
  installApiFixtures,
} from "../fixtures/task7-fixtures";

function seekableAnalysis() {
  const base = analysisSession();
  if (!base.result || base.result.schema_version !== "analysis_result.v2" || !base.history) throw new Error("seekable fixture requires v2 history");
  return analysisSession({
    input_mode: "multimodal",
    result: { ...base.result, input_mode: "multimodal" },
    history: {
      ...base.history,
      input_mode: "multimodal",
      source_availability: { ...base.history.source_availability, mp4: "available" },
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

test.describe("Task 7 accessibility", () => {
  test("landmarks, skip link, focus order, and visible focus are keyboard-operable", async ({ page }) => {
    await installApiFixtures(page);
    await page.goto("/");
    await expect(page.getByRole("banner")).toHaveCount(1);
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("navigation")).toHaveCount(1);

    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();

    const historyButton = page.getByRole("button", { name: "Training history" });
    await historyButton.focus();
    const outline = await historyButton.evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: Number.parseFloat(style.outlineWidth), style: style.outlineStyle };
    });
    expect(outline.width).toBeGreaterThanOrEqual(2);
    expect(outline.style).not.toBe("none");
  });

  test("desktop pointer target sizes follow the approved 36/32 control-height contract", async ({ page }) => {
    await installApiFixtures(page);
    await page.goto("/settings");
    const failures = await page.evaluate(() => {
      const checks = [
        { selector: ".ac-button:not([data-size='compact'])", minimum: 36 },
        { selector: ".ac-button[data-size='compact']", minimum: 32 },
        // The full-width top bar was removed globally (decided 0910): the three buttons float in the global overlay and still keep a 36px hit area.
        { selector: ".task3-wincontrols-global button", minimum: 36 },
        { selector: ".ac-icon-button", minimum: 32 },
      ];
      return checks.flatMap(({ selector, minimum }) =>
        Array.from(document.querySelectorAll<HTMLElement>(selector)).flatMap((element) => {
          const rect = element.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0 || rect.height >= minimum) return [];
          return [{ selector, minimum, height: rect.height, label: element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "" }];
        }),
      );
    });
    expect(failures).toEqual([]);
  });

  test("Coach workspace keeps the composer and session actions keyboard-operable", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 720 });
    await installApiFixtures(page);
    await page.goto("/");
    const composer = page.locator("#coach-draft");
    await composer.focus();
    await expect(composer).toBeFocused();
    await composer.fill("Explain this training run for me");
    await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    const newConversation = page.getByRole("button", { name: "New chat" });
    await newConversation.focus();
    await expect(newConversation).toBeFocused();
  });

  test("History sends selected Analysis context to Coach without opening an Analysis page", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 720 });
    await installApiFixtures(page);
    await page.goto("/history");
    // After checking an analysis record, the “Ask Coach to analyze” button appears (analysis and training share the same entry).
    await page.getByRole("checkbox", { name: /Select analysis/ }).check();
    await page.getByRole("button", { name: "Ask Coach to analyze" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("#coach-draft")).toBeVisible();
  });

  test("reduced motion and the supported desktop width remain usable on the Coach workspace", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installApiFixtures(page);
    await page.setViewportSize({ width: 1180, height: 720 });
    await page.goto("/");
    const transitions = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>(".ac-button, .task7-session-rail button, .task6-composer-send"))
        .filter((element) => element.getBoundingClientRect().width > 0)
        .map((element) => ({
          duration: getComputedStyle(element).transitionDuration,
          property: getComputedStyle(element).transitionProperty,
        })),
    );
    // reduced-motion contract: duration converges to a 120ms fade, properties limited to
    // the opacity/color family (no position/size animation).
    expect(transitions.every(({ duration }) => duration === "0s" || duration === "0.12s")).toBe(true);
    const safeProperties = ["opacity", "color", "background-color", "border-color"];
    expect(transitions.every(({ property }) =>
      property.split(", ").every((name) => safeProperties.includes(name)),
    )).toBe(true);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await expect(page.getByText("Aiming Cookie", { exact: true })).toBeVisible();
  });

  test("onboarding dropdowns expose listbox state at the supported desktop width", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 720 });
    await installApiFixtures(page, apiScenario({
      providerStatus: { profile_id: null, configured: false, status: "unconfigured", message: "No provider configured" },
    }));
    await page.goto("/onboarding");

    const provider = page.getByRole("button", { name: "Choose a Provider" });
    await provider.focus();
    await page.keyboard.press("ArrowDown");
    await expect(provider).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("listbox", { name: "Provider options" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(provider).toHaveAttribute("aria-expanded", "false");

    await provider.click();
    await page.getByRole("listbox", { name: "Provider options" }).getByRole("option", { name: /Custom Provider/ }).click();
    await page.getByPlaceholder("https://provider.example/v1").fill("https://provider.example/v1");
    await page.locator('input[type="password"]').fill("custom-secret");
    const model = page.getByRole("button", { name: "Choose a model" });
    await expect(model).toBeEnabled();
    await model.click();
    await expect(page.getByRole("listbox", { name: "Model options" })).toBeVisible();
    await expect(page.locator(".task3-onboarding-status")).toHaveAttribute("aria-live", "polite");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("Coach video controls and the analysis timeline stay keyboard-operable", async ({ page }) => {
    const keyWarnings: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes('unique "key" prop')) {
        keyWarnings.push(message.text());
      }
    });
    // Explanation cards and the event timeline were retired in the UX consolidation; video entry now goes through
    // @timestamp links in messages (or the item-name button in the “This discussion” bar).
    await installApiFixtures(page, apiScenario({
      analysis: seekableAnalysis(),
      coachPrimary: {
        thread: { id: 1, user_id: "dev", kind: "primary", created_at: "2026-08-10T00:00:00Z", updated_at: "2026-08-10T00:00:00Z" },
        messages: [{
          id: 1,
          role: "assistant",
          content: "Use the timeline and video to look at the slowdown around @12.5s this run.",
          created_at: "2026-08-10T00:00:00Z",
          legacy_session_id: null,
          context_refs: [],
        }],
        refs: [{ id: 1, analysis_session_id: 42, status: "active", attached_at: "2026-08-10T00:00:00Z", deleted_at: null }],
      },
    }));
    await page.goto("/");
    await page.getByRole("button", { name: "@12.5s" }).click();
    await expect(page.getByRole("region", { name: "Video evidence player" })).toBeVisible();
    await expect(page.getByRole("button", { name: "▶" })).toBeVisible();
    const timeline = page.getByRole("slider", { name: "Analysis timeline" });
    await timeline.focus();
    await expect(timeline).toBeFocused();
    await timeline.press("Home");
    const before = Number(await timeline.inputValue());
    await timeline.press("ArrowRight");
    expect(Number(await timeline.inputValue())).toBeGreaterThan(before);
    expect(keyWarnings).toEqual([]);
  });

test("Settings keeps an explicit keyboard-operable exit at the supported width", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 720 });
    await installApiFixtures(page);
    await page.goto("/settings");
    const exit = page.getByRole("button", { name: "Exit settings" });
    await exit.focus();
    await expect(exit).toBeFocused();
    await exit.click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  // Full Tab walkthrough: every keyboard-reachable interactive element must have a visible focus indicator
  // (outline or box-shadow ring); “focusable but invisible” is not accepted.
  for (const route of ["/", "/settings", "/history"] as const) {
    test(`keyboard tab traversal keeps focus visible on ${route}`, async ({ page }) => {
      await page.setViewportSize({ width: 1180, height: 720 });
      await installApiFixtures(page);
      await page.goto(route);
      await page.waitForTimeout(400);

      const probe = () =>
        page.evaluate(() => {
          const active = document.activeElement;
          if (!active || !(active instanceof HTMLElement) || active === document.body) return null;
          const style = getComputedStyle(active);
          // The focus indicator may be drawn on the element itself or on an outer :focus-within container.
          let hasOutline = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 1;
          let hasRing = style.boxShadow !== "none";
          let node: HTMLElement | null = active;
          for (let depth = 0; depth < 4 && node && !(hasOutline || hasRing); depth += 1) {
            node = node.parentElement;
            if (!node || node === document.body) break;
            const ps = getComputedStyle(node);
            hasOutline ||= ps.outlineStyle !== "none" && Number.parseFloat(ps.outlineWidth) >= 1;
            hasRing ||= ps.boxShadow !== "none";
          }
          const label = (active.getAttribute("aria-label") ?? active.textContent ?? "").trim().slice(0, 40);
          return {
            key: `${active.tagName}#${active.id}.${String(active.className).slice(0, 60)}:${label}`,
            label,
            ok: hasOutline || hasRing,
            reason: `outline=${style.outlineStyle}/${style.outlineWidth} shadow=${style.boxShadow}`,
          };
        });

      const gaps: Array<{ tag: string; label: string; reason: string }> = [];
      const seen = new Set<string>();
      for (let step = 0; step < 60; step += 1) {
        await page.keyboard.press("Tab");
        const state = await probe();
        if (!state) continue;
        if (seen.has(state.key)) break;
        seen.add(state.key);
        if (!state.ok) gaps.push({ tag: state.key, label: state.label, reason: state.reason });
      }
      expect(seen.size, `visited only: ${[...seen].join(" | ")}`).toBeGreaterThanOrEqual(5);
      expect(gaps, JSON.stringify(gaps, null, 1)).toEqual([]);
    });
  }
});
