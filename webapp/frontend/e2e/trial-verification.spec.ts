import { expect, test } from "@playwright/test";

import {
  READY_PROVIDER_STATUS,
  apiScenario,
  installApiFixtures,
  memberTrialMe,
} from "../fixtures/task7-fixtures";

// AC client trial state (verification gate): a free "one analysis + two questions" first proves AC works, then subscription is unlocked.
// Fully browser fixture (mock /me with trial state + trial-events bookkeeping); no dependency on the real membership service.
test.describe("AC trial state (verification gate)", () => {
  // Playwright context defaults to en-US (with no stored preference the app preselects by system language); here we explicitly
  // pin zh-CN so assertions do not drift with the runtime system language.
  test.use({ locale: "zh-CN" });
  test("Remaining count visible → analysis_done reported and marked verified → two questions used up shows paywall with two exits", async ({ page }) => {
    const scenario = apiScenario({
      // The trial user has no Provider profile (BYOK not configured), so the paywall can appear.
      profiles: { profiles: [] },
      providerStatus: { ...READY_PROVIDER_STATUS, profile_id: null, configured: false, status: "unconfigured" },
      memberMe: memberTrialMe(1, 2),
    });
    await installApiFixtures(page, scenario);

    // 1. User center shows the trial card: convention is "trial quota arrived / trial in progress"; remaining count no longer shown.
    await page.goto("/account");
    await expect(page.getByText("Free trial", { exact: true })).toBeVisible();
    await expect(page.getByText("Free trial in progress — finish one analysis to make sure everything works")).toBeVisible();
    await expect(page.getByText("First analysis received ✓")).toHaveCount(0);

    // 2. Simulate analysis terminal state done: AppShell listens to the existing analysis-complete event and reports analysis_done
    //    (fixture mirrors the server decrementing analyses_remaining→0 and setting verified); a successful report
    //    broadcasts a membership state refresh, and the user center's "First analysis received ✓" then appears.
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("aiming-cookie:analysis-auto-teach", {
        detail: { analysis_ref: "analysis:42" },
      }));
    });
    await expect.poll(() => scenario.trialEvents.map((event) => event.type)).toContain("analysis_done");
    await expect(page.getByText("First analysis received ✓")).toBeVisible();

    // 3. Simulate two Coach replies landing successfully (internal event dispatched when CoachPanel run succeeded,
    //    run_ref as dedup key) — both questions used up.
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("aiming-cookie:trial-question-answered", {
        detail: { run_ref: "coach-run:1" },
      }));
    });
    await expect.poll(() => scenario.trialEvents.length).toBe(2);
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("aiming-cookie:trial-question-answered", {
        detail: { run_ref: "coach-run:2" },
      }));
    });
    await expect.poll(() => scenario.trialEvents.length).toBe(3);

    // 4. Both allowances at 0, no subscription, no BYOK: Coach input area shows the paywall, positive close,
    //    two exit buttons = subscribe (external link) / BYOK (Button href → link role, goes to settings).
    await page.goto("/");
    await expect(page.getByText("Trial complete — AC runs on your computer")).toBeVisible();
    await expect(page.getByRole("button", { name: "Subscribe to AC membership" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Use your own API key (BYOK)" })).toBeVisible();
  });

  test("Duplicate completion events are reported only once (local dedup); server idempotency is the fallback in accounts", async ({ page }) => {
    const scenario = apiScenario({
      profiles: { profiles: [] },
      providerStatus: { ...READY_PROVIDER_STATUS, profile_id: null, configured: false, status: "unconfigured" },
      memberMe: memberTrialMe(1, 2),
    });
    await installApiFixtures(page, scenario);
    await page.goto("/");
    await expect(page.getByText("Trial complete — AC runs on your computer")).toHaveCount(0);
    await page.evaluate(() => {
      for (let i = 0; i < 3; i += 1) {
        window.dispatchEvent(new CustomEvent("aiming-cookie:analysis-auto-teach", {
          detail: { analysis_ref: "analysis:42" },
        }));
      }
    });
    await expect.poll(() => scenario.trialEvents.length).toBe(1);
    await expect.poll(() => scenario.memberMe && extractTrial(scenario.memberMe).analyses_remaining).toBe(0);
  });

  // Notify right after login (Diandian 0926 field test: did not know what the free quota was or why it existed): when /me first
  // returns a full trial state, a bottom-right Toast explains the "one run + two questions" verification gate; a localStorage
  // dedup key ensures it shows only once and reloads do not bother again. Wait for the trial card first (proves /me parsed) before asserting,
  // to avoid mistaking "not loaded yet" for "not shown".
  test("Full trial shows welcome toast on first load, not again after reload (localStorage dedup)", async ({ page }) => {
    const scenario = apiScenario({
      runs: [],
      tasks: [],
      sessions: [],
      coachSessions: [],
      profiles: { profiles: [] },
      providerStatus: { ...READY_PROVIDER_STATUS, profile_id: null, configured: false, status: "unconfigured" },
      memberMe: memberTrialMe(1, 2),
    });
    await installApiFixtures(page, scenario);

    await page.goto("/account");
    await expect(page.getByText("Free trial", { exact: true })).toBeVisible();
    await expect(page.getByText("Your new-user trial quota has arrived")).toBeVisible();

    await page.reload();
    await expect(page.getByText("Free trial", { exact: true })).toBeVisible();
    await expect(page.getByText("Your new-user trial quota has arrived")).toHaveCount(0);
  });

  // Login succeeded and not subscribed (Diandian 0926 acceptance: after login, did not know where to see quota): device exchange
  // success event drives AppShell straight to /settings?provider=official#llm-provider, and the official profile
  // details naturally show the trial block (remaining count + explanation + go run one). Browser mode does not use real
  // deep-link (isDesktopRuntime=false); following this file's existing CustomEvent pattern, we simulate
  // the internal event lib/member-deeplink dispatches on exchange success.
  test("Login succeeded and not subscribed: go straight to the official profile details in settings and show the trial block", async ({ page }) => {
    const scenario = apiScenario({
      runs: [],
      tasks: [],
      sessions: [],
      coachSessions: [],
      profiles: { profiles: [] },
      providerStatus: { ...READY_PROVIDER_STATUS, profile_id: null, configured: false, status: "unconfigured" },
      memberMe: memberTrialMe(1, 2),
    });
    await installApiFixtures(page, scenario);

    // Wait for app hydration (sidebar "New chat" visible) before dispatching, so the event does not land before listeners mount.
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New chat" })).toBeVisible();
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("aiming-cookie:member-exchanged", {
        detail: { member: false },
      }));
    });
    await expect(page).toHaveURL(/\/settings\?provider=official#llm-provider$/);
    await expect(page.getByText("Free trial", { exact: true })).toBeVisible();
    await expect(page.getByText("Free trial in progress — finish one analysis to make sure everything works")).toBeVisible();
    await expect(page.getByText("Go to Training history and run one analysis")).toBeVisible();

    // Subscribed login does not hijack navigation: keep the current landing spot (still on Coach home).
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New chat" })).toBeVisible();
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("aiming-cookie:member-exchanged", {
        detail: { member: true },
      }));
    });
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/$/);
  });

  // Regression lock confirmed in 0926 integration testing: the official relay managed profile auto-created on member login does not count as BYOK —
  // with only the relay profile, the paywall must still appear (otherwise brand-new users see no exit after the trial is used up).
  // Scenario uses empty runs/sessions: the fixture's default pending-analysis records would trigger the startup route jump to History
  // (which does not mount CoachPanel), turning the assertion into a routing race; real users see the paywall on any
  // route that mounts CoachPanel; here we pin it to Coach home.
  test("Paywall still shows when only the official relay managed profile exists (relay profile not exempt)", async ({ page }) => {
    const scenario = apiScenario({
      runs: [],
      tasks: [],
      sessions: [],
      coachSessions: [],
      profiles: {
        profiles: [{
          id: 1,
          name: "Aiming Cookie",
          provider_id: "aiming-cookie-relay",
          kind: "builtin",
          base_url: null,
          model_id: "deepseek-v4.1-flash",
          is_default: true,
          configured: true,
          credential_configured: true,
          has_api_key: true,
          status: "ready",
        }],
      },
      providerStatus: { ...READY_PROVIDER_STATUS, profile_id: 1 },
      memberMe: memberTrialMe(0, 0),
    });
    await installApiFixtures(page, scenario);
    await page.goto("/");
    await expect(page.getByText("Trial complete — AC runs on your computer")).toBeVisible();
    await expect(page.getByRole("button", { name: "Subscribe to AC membership" })).toBeVisible();
  });

  // Inverse: when the user actually configured their own profile (provider_id not relay), no paywall even after the trial is used up.
  test("No paywall after trial is used up when own Provider (BYOK) is configured", async ({ page }) => {
    const scenario = apiScenario({
      runs: [],
      tasks: [],
      sessions: [],
      coachSessions: [],
      profiles: {
        profiles: [{
          id: 1,
          name: "My relay",
          provider_id: "custom",
          kind: "custom_openai_compatible",
          base_url: "https://api.example.com",
          model_id: "deepseek-v4.1-flash",
          is_default: true,
          configured: true,
          credential_configured: true,
          has_api_key: true,
          status: "ready",
        }],
      },
      providerStatus: { ...READY_PROVIDER_STATUS, profile_id: 1 },
      memberMe: memberTrialMe(0, 0),
    });
    await installApiFixtures(page, scenario);
    await page.goto("/");
    await expect(page.getByText("Trial complete — AC runs on your computer")).toHaveCount(0);
  });
});

function extractTrial(memberMe: unknown): { analyses_remaining: number; questions_remaining: number } {
  const me = memberMe as { me: { trial: { analyses_remaining: number; questions_remaining: number } } };
  return me.me.trial;
}
