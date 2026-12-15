import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";


const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

test("Coach and Settings surfaces contain no raw color values or inline color", async () => {
  const styles = await source("components/task6/task6.css");
  assert.doesNotMatch(styles, /#[0-9a-fA-F]{3,8}\b|\brgb\s*\(|\bhsl\s*\(/);
  const combined = `${await source("components/task6/CoachPanel.tsx")}\n${await source("components/task6/SettingsWorkspace.tsx")}`;
  assert.doesNotMatch(combined, /style=\{\{[^}]*color|#[0-9a-fA-F]{3,8}\b/);
});

test("Coach composer accessible name comes from a dictionary key", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  assert.match(panel, /aria-label=\{t\("coach\.composer\.ariaLabel"\)\}/);
});

test("Status dots and semantic colors follow state, not fixed colors", async () => {
  const shellStyles = await source("components/task3/task3.css");
  const panel = await source("components/kovaak/KovaaKConnectionPanel.tsx");
  const coach = await source("components/task6/CoachPanel.tsx");
  assert.match(shellStyles, /\.task3-coach-status-dot\[data-state="ready"\]/);
  assert.match(panel, /task6-ok/);
  assert.match(coach, /"completed"[\s\S]{0,40}"success"/);
});

test("KovaaK connection surface stays read-only, shows no third-party scorecards, consent gate only in wizard context", async () => {
  const panel = await source("components/kovaak/KovaaKConnectionPanel.tsx");
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  assert.doesNotMatch(panel, /S2|Benchmark|Scorecard|score-row|Let Coach take a look/);
  assert.doesNotMatch(settings, /S2|Benchmark/);
  assert.doesNotMatch(panel, /createCoachAgentRun|training-plan|execution|retest/);
  assert.match(panel, /context === "onboarding"[\s\S]{0,40}!identityConsent/);
});

test("Coach run controls go through the shared API adapter, carry no raw fields and write no training records", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  assert.match(coach, /createCoachAgentRun/);
  assert.match(coach, /getCoachAgentRun/);
  assert.match(coach, /stopCoachAgentRun/);
  assert.match(coach, /retryCoachAgentRun/);
  assert.doesNotMatch(coach, /video_path|raw_trace|protobuf|api_key|access_token|refresh_token/);
  assert.doesNotMatch(coach, /createTrainingPlan|recordTrainingExecution|recordRetest|completeTraining/);
  assert.match(coach, /CoachPresentationText/);
  assert.match(coach, /defaultAnalysisRef/);
  const presentation = await source("components/task7/CoachPresentationText.tsx");
  assert.match(presentation, /CoachMessageText/);
  const text = await source("components/task7/CoachMessageText.tsx");
  assert.match(text, /parseTimeSegments/);
  assert.match(text, /from "@\/lib\/rich-text"/);
  assert.match(text, /task6-time-link/);
});

test("Empty-chat home appears only with no messages and no run; no suggestion bar inside a session", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  assert.match(panel, /const homeMode = messages\.length === 0 && !run/);
  assert.doesNotMatch(panel, /suggestionItems/);
});

test("Training overlay stays in document flow when collapsed (0912 frame-by-frame proof: absolute collapse reflows into a narrow vertical strip)", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  assert.match(styles, /\.task6-training-reveal\s*\{[^}]*grid-template-rows:\s*0fr/);
  assert.match(styles, /\.task6-training-reveal\[data-state="open"\]\s*\{[^}]*grid-template-rows:\s*1fr/);
  assert.doesNotMatch(styles, /\.task6-training-reveal\[data-state="closed"\]/);
  assert.match(coach, /aria-hidden=\{!trainingExpanded/);
  assert.match(coach, /inert=\{!trainingExpanded/);
  assert.match(styles, /prefers-reduced-motion[\s\S]*\.task6-training-reveal/);
});

test("Training capsule truncates overflow with fade when collapsed; expanded state has no shadow and the orange focus ring is retired", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  assert.match(coach, /setProperty\("--pop-folded-w"/);
  assert.match(coach, /pop\.dataset\.truncated/);
  assert.match(styles, /\[data-truncated="true"\][^{]*\{[^}]*text-overflow:\s*clip/);
  assert.match(styles, /\[data-truncated="true"\][^{]*\{[^}]*mask-image:\s*linear-gradient\(to right/);
  assert.match(styles, /--pop-open-w:\s*min\(300px,\s*100%\)/);
  assert.doesNotMatch(styles, /\.task6-training-pop\[data-open\]\s*\{[^}]*box-shadow/);
  assert.doesNotMatch(styles, /\.task6-training-pop:focus-within/);
  assert.match(styles, /\.task6-coach-floating\s*\{[^}]*opacity:\s*1;/);
  const shellStyles = await source("components/task3/task3.css");
  assert.match(shellStyles, /\.task3-coach-view\[data-video-open="true"\]\s+\.task6-coach-floating\s*\{[^}]*opacity:\s*0;[^}]*visibility:\s*hidden;[^}]*pointer-events:\s*none/);
});

test("Discussion bar stays before the scroll area; overflow menu has its own stacking and a11y state (0918 “clicked, nothing happened” guard)", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  const barAt = coach.indexOf('className="task6-discussion-bar');
  const messagesAt = coach.indexOf('aria-label={t("coach.messages.label")}');
  assert.ok(barAt !== -1 && messagesAt !== -1, "Discussion bar and message area must both exist");
  assert.ok(barAt < messagesAt, "Discussion bar must render before the scrolling message area");
  assert.match(coach, /groupDiscussionChips\(/);
  assert.match(coach, /aria-expanded=\{discussionOverflowOpen\}/);
  assert.match(styles, /\.task6-discussion-menu\s*\{[^}]*z-index:\s*3/);
  assert.match(coach, /document\.addEventListener\("mousedown", onPointerDown\)/);
  assert.match(coach, /isComposing \|\| event\.keyCode === 229[\s\S]{0,60}Escape[\s\S]{0,40}setDiscussionOverflowOpen\(false\)/);
});

test("Tool steps have no dotted timeline, stopped state renders a closing row, ETA shown only for analysis commands", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const activity = await source("components/task6/CoachRunActivity.tsx");
  const styles = await source("components/task6/task6.css");
  assert.match(coach, /stopped=\{run\.status === "stopped"\}/);
  assert.match(activity, /coach\.activity\.stoppedRow/);
  assert.match(coach, /ANALYSIS_ETA_COMMANDS/);
  assert.match(coach, /computeAnalysisEtaSeconds\(/);
  assert.match(activity, /task6-tool-glyph/);
  assert.doesNotMatch(styles, /\.task6-tool-dot/);
  assert.doesNotMatch(activity, /task6-tool-dot/);
  assert.doesNotMatch(styles, /task6-composer-status/);
});

test("Thinking block collapsed by default with expansion fully user-controlled; collapse container uses grid row-height transition", async () => {
  const activity = await source("components/task6/CoachRunActivity.tsx");
  const styles = await source("components/task6/task6.css");
  assert.match(activity, /const \[open, setOpen\] = useState\(false\)/);
  assert.doesNotMatch(activity, /setAutoOpen|everStreamedRef|manualOpen/);
  assert.doesNotMatch(activity, /· Collapse/);
  assert.match(styles, /\.task6-collapse\s*\{[^}]*grid-template-rows:\s*0fr/);
  assert.match(styles, /\.task6-collapse\[data-state="open"\]\s*\{[^}]*grid-template-rows:\s*1fr/);
  assert.match(styles, /\.task6-collapse-inner\s*\{[^}]*overflow:\s*hidden/);
  assert.match(styles, /prefers-reduced-motion[\s\S]*\.task6-collapse/);
});

test("Panel header/training block/discussion bar are not split by ::after hairlines (0827/0912 decision)", async () => {
  const styles = await source("components/task6/task6.css");
  assert.doesNotMatch(styles, /\.task6-coach-header::after/);
  assert.doesNotMatch(styles, /\.task6-current-training::after/);
  assert.doesNotMatch(styles, /\.task6-discussion-bar::after/);
});

test("capture state: first load gives up after a 3-second race, only marked unavailable after 3 consecutive failures (threshold contract)", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  assert.match(settings, /CAPTURE_STATUS_FIRST_LOAD_TIMEOUT_MS\s*=\s*3_000/);
  assert.match(settings, /CAPTURE_UNAVAILABLE_POLL_LIMIT\s*=\s*3/);
  for (const constant of ["CAPTURE_STATUS_FIRST_LOAD_TIMEOUT_MS", "CAPTURE_UNAVAILABLE_POLL_LIMIT"]) {
    assert.ok(settings.split(constant).length - 1 >= 2, `${constant} must be both defined and consumed`);
  }
  assert.match(settings, /Promise\.race\(/);
  assert.match(settings, /unavailableStreak < CAPTURE_UNAVAILABLE_POLL_LIMIT/);
});

test("Settings hash deep links still honor legacy anchors (old links reachable)", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  assert.match(settings, /window\.location\.hash/);
  assert.match(settings, /hashchange/);
  for (const legacyAnchor of ["kovaak-directories", "external-telemetry", "app-update"]) {
    assert.match(settings, new RegExp(`"${legacyAnchor}":`), legacyAnchor);
  }
});

test("Settings page hides left nav at narrow breakpoint", async () => {
  const styles = await source("components/task6/task6-settings.css");
  const narrow = styles.slice(styles.indexOf("@media (max-width: 839px)"));
  assert.match(narrow, /\.task6-settings-nav\s*\{\s*display:\s*none;/);
  assert.doesNotMatch(narrow, /\.task6-settings-nav-title/);
});

test("Retired Coach/Settings structures, class names and wording must not come back", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const shell = await source("components/task3/AppShell.tsx");
  const styles = `${await source("components/task6/task6.css")}\n${await source("components/task6/task6-settings.css")}`;
  const shellStyles = await source("components/task3/task3.css");
  assert.doesNotMatch(shell, /CoachSidebar|layoutMode/);
  assert.doesNotMatch(coach, /task6-coach-availability|<span className="task6-coach-state" data-state=|suggestionItems|task6-training-actions/);
  assert.doesNotMatch(coach, /Current training item|No launchable KovaaK scenario bound yet|Item unavailable for now|· Collapse|steam:\/\//);
  assert.doesNotMatch(settings, /profile_default|Preferences are stored only on this device|Stats auto-read preferred|Clear all/);
  assert.doesNotMatch(settings, /<Account|from "@clerk\//);
  for (const name of [
    "task6-coach-top",
    "task6-coach-body",
    "task6-coach-context",
    "task6-resizer",
    "task6-coach-sidebar",
    "task6-coach-scrim",
    "task6-info-tooltip",
    "task6-settings-open",
    "task6-tool-dot",
    "task6-composer-status",
    "task6-training-actions",
  ]) {
    assert.doesNotMatch(styles, new RegExp(`${name}\\b`), name);
  }
  for (const name of ["task3-coach-rail", "task3-coach-content"]) {
    assert.doesNotMatch(shellStyles, new RegExp(`${name}\\b`), name);
  }
});

test("Interrupted (app restart) replies offer an Ask again entry, attached only to the last message", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  assert.match(coach, /message\.interrupted \?[\s\S]{0,400}coach\.message\.interrupted/);
  assert.match(coach, /coach\.message\.interruptedRetry/);
  assert.match(coach, /index === messages\.length - 1 && interruptedRetryText\(index\) !== null/);
  assert.match(coach, /sendText\(interruptedRetryText\(index\) \?\? "", \{ force: true \}\)/);
  assert.match(coach, /disabled=\{composerBusy \|\| pendingRunStart\}/);
});

test("While a Coach turn is active, Storage location entry is discouraged and update panel blocks install with an explanation", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  assert.match(settings, /const changeLocation = async \(\) => \{\s*\n\s*if \(getCoachRunActive\(\)\) \{\s*\n\s*notify\(t\("settings\.storage\.location\.coachBusy"\)\);\s*\n\s*return;/);
  assert.match(settings, /const restoreLocation = async \(\) => \{\s*\n\s*if \(getCoachRunActive\(\)\) \{\s*\n\s*notify\(t\("settings\.storage\.location\.coachBusy"\)\);\s*\n\s*return;/);
  assert.match(settings, /useCoachRunActive\(\)/);
  assert.match(settings, /disabled=\{coachRunActive\} onClick=\{\(\) => void installNow\(\)\}/);
  assert.match(settings, /\{coachRunActive \? t\("update\.prompt\.noteCoachBusy"\) : null\}/);
});
