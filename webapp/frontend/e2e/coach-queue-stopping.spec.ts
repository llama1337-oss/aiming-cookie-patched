import { expect, test, type Page, type Route } from "@playwright/test";

import { apiScenario, installApiFixtures, installDesktopBridge } from "../fixtures/task7-fixtures";

// Pin zh-CN so assertions don't drift with the host system language (same as trial-verification.spec).
test.use({ locale: "zh-CN" });

// Real component-level regression for Coach queue cross-session isolation + stopping-state UI
// (.zcode/system-review-20261016/REPORT.md items 2/4).
// The whole chain uses the real AppShell + CoachPanel + SessionRail: the route layer mocks the agent-runs
// contract (create/query/stop, status flips, run_stop_requested event); the SSE stream is aborted so the
// frontend uses the existing polling fallback. Everything is isolated in this page's routes: no real sidecar, no real model,
// no outbound calls. Assertions target user-visible behavior and actual API payloads, not source regexes.

type FixtureEvent = {
  schema_version: "coach_agent_run_event.v1";
  event_ref: string;
  sequence: number;
  type: "status";
  phase: string;
  code: string;
  message: string;
  payload: null;
  created_at: string;
};

type FixtureRun = {
  schema_version: "coach_agent_run.v1";
  run_ref: string;
  session_id: number;
  parent_run_ref: null;
  attempt: number;
  status: "queued" | "running" | "succeeded" | "failed" | "stopped";
  phase: string;
  partial_text: string | null;
  error: null;
  analysis_refs: string[];
  events: FixtureEvent[];
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

const NOW = "2026-10-17T10:00:00Z";
const STOP_REQUESTED_CODE = "run_stop_requested";

/**
 * Layers agent-runs behavior mocks on top of installApiFixtures (later registrations win; uncovered
 * requests fall back to existing fixtures). stop is mocked per the 2026-10-17 runtime contract:
 * on acceptance it appends a type=status/code=run_stop_requested event, status stays
 * queued/running, and the true terminal state is flipped explicitly by the test (or immediately via stopTerminatesImmediately).
 */
async function installAgentRunFixture(
  page: Page,
  opts: { stopTerminatesImmediately?: boolean; stopDelayMs?: number } = {},
) {
  const runs = new Map<string, FixtureRun>();
  const posts: Array<{ content: string; sessionId: number | null }> = [];
  let runSeq = 0;
  let eventSeq = 0;

  const fulfill = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  const runByRoute = (route: Route): FixtureRun | undefined => {
    const segments = new URL(route.request().url()).pathname.split("/").filter(Boolean);
    return runs.get(decodeURIComponent(segments[2] ?? ""));
  };

  // SSE is not mocked: abort makes the frontend use the polling fallback (1s cadence), equivalent behavior and highly deterministic.
  await page.route(/\/v1\/agent-runs\/[^/]+\/stream/, (route) => route.abort());

  // POST /v1/agent-runs: create a run, record the payload (content + session_id).
  await page.route(/\/v1\/agent-runs$/, async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const body = request.postDataJSON() as { content?: string; session_id?: number };
    runSeq += 1;
    const run: FixtureRun = {
      schema_version: "coach_agent_run.v1",
      run_ref: `run:e2e${runSeq}`,
      session_id: body.session_id ?? 1,
      parent_run_ref: null,
      attempt: 1,
      status: "running",
      phase: "text_generation",
      partial_text: "Generating...",
      error: null,
      analysis_refs: [],
      events: [],
      created_at: NOW,
      started_at: new Date().toISOString(),
      finished_at: null,
    };
    runs.set(run.run_ref, run);
    posts.push({ content: body.content ?? "", sessionId: body.session_id ?? null });
    await fulfill(route, run);
  });

  // POST /v1/agent-runs/:ref/stop: append a stop event; status stays unchanged per the contract.
  await page.route(/\/v1\/agent-runs\/[^/]+\/stop/, async (route) => {
    const run = runByRoute(route);
    if (!run) return fulfill(route, { detail: "Not found" }, 404);
    if (run.status === "queued" || run.status === "running") {
      eventSeq += 1;
      run.events = [...run.events, {
        schema_version: "coach_agent_run_event.v1",
        event_ref: `evt:${eventSeq}`,
        sequence: eventSeq,
        type: "status",
        phase: run.phase,
        code: STOP_REQUESTED_CODE,
        message: "stop requested",
        payload: null,
        created_at: NOW,
      }];
      if (opts.stopTerminatesImmediately) {
        run.status = "stopped";
        run.phase = "completed";
        run.finished_at = NOW;
      }
    }
    if (opts.stopDelayMs) await new Promise((resolve) => setTimeout(resolve, opts.stopDelayMs));
    await fulfill(route, run);
  });

  // GET /v1/agent-runs/:ref: return the current mutable state (polling observes flips from this).
  // Registered last = matched first; requests of other shapes fall back to the specific handlers above.
  await page.route(/\/v1\/agent-runs\/[^/]+/, async (route) => {
    const request = route.request();
    const segments = new URL(request.url()).pathname.split("/").filter(Boolean);
    if (request.method() === "GET" && segments.length === 3) {
      const run = runs.get(decodeURIComponent(segments[2] ?? ""));
      if (!run) return fulfill(route, { detail: "Not found" }, 404);
      return fulfill(route, run);
    }
    return route.fallback();
  });

  const mutate = (ref: string, status: FixtureRun["status"]) => {
    const run = runs.get(ref);
    if (!run) throw new Error(`fixture run missing: ${ref}`);
    run.status = status;
    run.phase = "completed";
    run.finished_at = NOW;
  };

  return {
    posts,
    runs,
    lastRunRef: () => `run:e2e${runSeq}`,
    finishSucceeded: (ref: string) => mutate(ref, "succeeded"),
    settleStopped: (ref: string) => mutate(ref, "stopped"),
    postsWithContent: (content: string) => posts.filter((post) => post.content === content),
  };
}

async function sendComposerMessage(page: Page, text: string): Promise<void> {
  const composer = page.getByRole("textbox", { name: "Ask Coach" });
  await composer.fill(text);
  await composer.press("Enter");
}

/** Rail session item (avoids ambiguity with same-named “archive/delete” action buttons). */
function railSession(page: Page, title: string) {
  return page.locator("button.task7-session-rail__session").filter({ hasText: title });
}

test.describe("Coach queue session isolation (REPORT #4)", () => {
  test("A's queued message is not consumed by B; back in A it can still be found and continued", async ({ page }) => {
    // Registration order = match priority (Playwright: later registered matches first): fixtures lay the base first,
    // the agent-runs mock is registered last and matches first; uncovered requests fall back to the base.
    await installDesktopBridge(page);
    await installApiFixtures(page, apiScenario());
    const agentRuns = await installAgentRunFixture(page, { stopTerminatesImmediately: true });
    await page.goto("/");

    const composer = page.getByRole("textbox", { name: "Ask Coach" });
    await expect(composer).toBeVisible();

    // ── A (primary, id 1) queues a second message while generating ────────────────────────────────
    await sendComposerMessage(page, "A's first message");
    await expect.poll(() => agentRuns.posts.length, { timeout: 10_000 }).toBe(1);
    expect(agentRuns.posts[0]).toMatchObject({ content: "A's first message", sessionId: 1 });
    // A's turn enters the generating state: the stop button appears.
    await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();

    await sendComposerMessage(page, "A's second message");
    // Sending while running = goes into the visible queue chips, no second POST.
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(1);
    await expect(page.getByLabel("Queue waiting to send")).toContainText("A's second message");
    await expect.poll(() => agentRuns.posts.length).toBe(1);

    // ── Switch to B (id 2) ── component stays mounted (rail client-side routing, not a full page reload) ────────
    await railSession(page, "1wall 6targets review").click();
    await expect(page).toHaveURL(/sessionId=2/);
    await expect(railSession(page, "1wall 6targets review")).toHaveAttribute("aria-current", "page");
    await expect(composer).toBeVisible();

    // ── B sends and completes a turn ─────────────────────────────────────────────
    await sendComposerMessage(page, "B's first message");
    await expect.poll(() => agentRuns.posts.length).toBe(2);
    expect(agentRuns.posts[1]).toMatchObject({ content: "B's first message", sessionId: 2 });
    agentRuns.finishSucceeded("run:e2e2");

    // Polling converges after the terminal state; give auto-release enough window (1s polling + release chain).
    await page.waitForTimeout(3_000);

    // Core defect assertion: A's queued content must never be sent into B because B's turn succeeded.
    expect(agentRuns.postsWithContent("A's second message")).toEqual([]);
    expect(agentRuns.posts).toHaveLength(2);

    // B must never show A's queued message either (visible side of isolation).
    await expect(page.getByLabel("Queue waiting to send")).toHaveCount(0);
    await expect(page.locator(".task6-queue-chip")).toHaveCount(0);

    // ── Back to A: the queued message is still there and can continue (send now into A) ────────────────────────
    await railSession(page, "Long-term training").click();
    await expect(page).toHaveURL(/sessionId=1/);
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(1);
    await expect(page.getByLabel("Queue waiting to send")).toContainText("A's second message");

    // Interrupt and send now: after A's in-flight turn stops (immediate terminal), this content is sent exactly once, targeting A.
    await page.getByRole("button", { name: "Interrupt and send now" }).click();
    await expect
      .poll(() => agentRuns.postsWithContent("A's second message"), { timeout: 10_000 })
      .toHaveLength(1);
    expect(agentRuns.postsWithContent("A's second message")[0]).toMatchObject({ sessionId: 1 });
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(0);
  });

  test("A new turn taking over via auto-release is not killed by the previous turn's settle", async ({ page }) => {
    await installDesktopBridge(page);
    await installApiFixtures(page, apiScenario());
    const agentRuns = await installAgentRunFixture(page);
    // Add a 400ms delay to message fetches: within the previous turn's settle refresh await window, the auto-
    // released new turn has already taken over — settle must not orphan it (no SSE, no stop button).
    // The real request path is /v1/sessions/N (only normalized to /api/coach/… inside fixtures).
    await page.route(/\/v1\/sessions\/\d+$/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return route.fallback();
    });
    await page.goto("/");

    const composer = page.getByRole("textbox", { name: "Ask Coach" });
    await expect(composer).toBeVisible();

    await sendComposerMessage(page, "First question");
    await expect.poll(() => agentRuns.posts.length).toBe(1);
    await sendComposerMessage(page, "Queued follow-up");
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(1);

    // Previous turn succeeds → auto-release consumes the queue head → new turn takes over.
    agentRuns.finishSucceeded("run:e2e1");
    await expect
      .poll(() => agentRuns.postsWithContent("Queued follow-up"), { timeout: 10_000 })
      .toHaveLength(1);

    // After the settle window (≥400ms refresh in flight) passes, the new turn is still in place: stop button visible.
    await page.waitForTimeout(3_000);
    await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(0);

    // Wrap-up: the released turn ends normally and does not hang.
    agentRuns.finishSucceeded(agentRuns.lastRunRef());
    await expect(page.getByRole("button", { name: "Stop generating" })).toBeHidden({ timeout: 10_000 });
  });

  test("A's optimistic bubble is not spliced across sessions into B's message area", async ({ page }) => {
    await installDesktopBridge(page);
    await installApiFixtures(page, apiScenario());
    const agentRuns = await installAgentRunFixture(page);
    await page.goto("/");

    const composer = page.getByRole("textbox", { name: "Ask Coach" });
    await expect(composer).toBeVisible();

    // Switch to B while A is still generating (fixture returns an empty message list for B; POST doesn't persist):
    // A's optimistic bubble exists only in memory.
    await sendComposerMessage(page, "A's first message");
    await expect.poll(() => agentRuns.posts.length).toBe(1);
    await railSession(page, "1wall 6targets review").click();
    await expect(page).toHaveURL(/sessionId=2/);
    await expect(composer).toBeVisible();

    await sendComposerMessage(page, "B's first message");
    await expect.poll(() => agentRuns.posts.length).toBe(2);
    agentRuns.finishSucceeded("run:e2e2");

    // After B's terminal settle + refresh lands: B's message area has only B's own bubble; A's optimistic
    // bubble must never be spliced across sessions (leftover display).
    await page.waitForTimeout(3_000);
    await expect(page.getByText("B's first message")).toBeVisible();
    await expect(page.getByText("A's first message")).toHaveCount(0);
  });

  test("Switching sessions while the stop response is in flight: the delayed response does not overwrite B's message area", async ({ page }) => {
    await installDesktopBridge(page);
    await installApiFixtures(page, apiScenario());
    const agentRuns = await installAgentRunFixture(page, { stopTerminatesImmediately: true, stopDelayMs: 800 });
    await page.goto("/");

    const composer = page.getByRole("textbox", { name: "Ask Coach" });
    await expect(composer).toBeVisible();

    await sendComposerMessage(page, "A's first message");
    await expect.poll(() => agentRuns.posts.length).toBe(1);
    await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();

    // While the stop response is in flight (800ms), switch to B and complete a turn.
    await page.getByRole("button", { name: "Stop generating" }).click();
    await railSession(page, "1wall 6targets review").click();
    await expect(page).toHaveURL(/sessionId=2/);
    await expect(composer).toBeVisible();
    await sendComposerMessage(page, "B's first message");
    await expect.poll(() => agentRuns.posts.length).toBe(2);
    agentRuns.finishSucceeded("run:e2e2");

    // Cover stop response landing + B terminal settle + all refresh windows: B's message area still shows B's
    // content; session A's existing messages must not be written into the current view by stale-closure setRun/refresh.
    // Assertion scoped to the conversation panel: the rail's session preview (fixture summary = same sentence) does not count as cross-writing.
    const conversation = page.locator(".task6-coach-panel");
    await page.waitForTimeout(4_000);
    await expect(conversation.getByText("B's first message")).toBeVisible();
    await expect(conversation.getByText("First stabilize the decel rhythm when approaching the target, then retest the same scenario.")).toHaveCount(0);
  });
});

test.describe("Coach stopping state (REPORT #2 frontend surface)", () => {
  test("Between stop accepted and true terminal state: shows Stopping, blocks sending, Now button rejects new intents", async ({ page }) => {
    // Per the new runtime contract: stop only attaches an event without finalizing; status stays running until the true terminal state.
    // Same as above: fixtures are laid down first; the agent-runs mock is registered last and matches first.
    await installDesktopBridge(page);
    await installApiFixtures(page, apiScenario());
    const agentRuns = await installAgentRunFixture(page, { stopTerminatesImmediately: false });
    await page.goto("/");

    const composer = page.getByRole("textbox", { name: "Ask Coach" });
    await expect(composer).toBeVisible();

    await sendComposerMessage(page, "Stop test first message");
    await expect.poll(() => agentRuns.posts.length).toBe(1);
    await expect(page.getByRole("button", { name: "Stop generating" })).toBeVisible();

    // Queue one message (after stopping, verify “Now” is not accepted).
    await sendComposerMessage(page, "Queued message");
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(1);
    await expect.poll(() => agentRuns.posts.length).toBe(1);

    // Click stop (the stop button is shown when the composer is empty): the server accepts it (attaches run_stop_requested
    // event) but the task is still generating.
    await page.getByRole("button", { name: "Stop generating" }).click();
    await expect
      .poll(() => agentRuns.runs.get("run:e2e1")?.events.some((event) => event.code === STOP_REQUESTED_CODE) ?? false)
      .toBe(true);

    // 1) Within the stop window, “Now” rejects new intents: button disabled, no duplicate outbound, no change to pending
    //    registration, chip kept (can cancel/backfill).
    const sendNow = page.getByRole("button", { name: "Interrupt and send now" });
    await expect(sendNow).toBeDisabled();

    // 2) Within the stop window, the draft is neither sent nor queued: no new POST, no new chip, draft kept.
    await composer.fill("Draft during stopping");
    await composer.press("Enter");
    await page.waitForTimeout(1_500);
    expect(agentRuns.posts).toHaveLength(1);
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(1);
    await expect(composer).toHaveValue("Draft during stopping");

    // 3) User-visible stopping wording: the stop button gives way to “Stopping” and can no longer be clicked.
    const stopping = page.getByRole("button", { name: "Stopping" });
    await expect(stopping).toBeVisible();
    await expect(stopping).toBeDisabled();

    // 4) Unlocks after the true terminal state (stopped): partial kept; “Now” within the stop window was not accepted,
    //    chip kept; the user manually clicks “Now” to send exactly once (UI semantics decided this round).
    agentRuns.settleStopped("run:e2e1");
    await expect(stopping).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText("Generating...")).toBeVisible();
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(1);
    await page.waitForTimeout(1_500);
    expect(agentRuns.postsWithContent("Queued message")).toEqual([]);

    await sendNow.click();
    await expect
      .poll(() => agentRuns.postsWithContent("Queued message"), { timeout: 10_000 })
      .toHaveLength(1);
    expect(agentRuns.postsWithContent("Queued message")[0]).toMatchObject({ sessionId: 1 });
    await expect(page.getByLabel("Queue waiting to send").locator(".task6-queue-chip")).toHaveCount(0);

    // The new turn produced by the release finishes, the composer returns to idle, and the draft can be sent normally.
    agentRuns.finishSucceeded(agentRuns.lastRunRef());
    await page.waitForTimeout(2_500);
    await composer.fill("Draft during stopping");
    await composer.press("Enter");
    await expect
      .poll(() => agentRuns.postsWithContent("Draft during stopping"), { timeout: 10_000 })
      .toHaveLength(1);
  });
});
