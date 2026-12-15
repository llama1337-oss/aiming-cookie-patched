import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

const frontendRoot = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(frontendRoot, relativePath), "utf8");
}

test("app shell exposes skip navigation, a SessionRail, and the Coach workspace without a spanning top bar", async () => {
  const value = await source("components/task3/AppShell.tsx");
  // The full-width top toolbar has been removed globally (decided 0910): no task3-toolbar is rendered; the three window buttons float globally at all times.
  assert.doesNotMatch(value, /task3-toolbar/);
  assert.match(value, /task3-wincontrols-global/);
  assert.match(value, /<main/);
  assert.match(value, /skip-link/);
  assert.match(value, /<SessionRail/);
  assert.match(value, /<CoachPanel/);
  // The old Clerk-style Account widget was not adopted; membership is now handled by WP-C's account card (SessionRail's
  // account prop) + the user center; both live inside the shell, and the shell does not fetch membership data itself.
  assert.doesNotMatch(value, /from "@clerk\//);
  assert.doesNotMatch(value, /<Account/);
  assert.match(value, /useMemberState/);
  assert.match(value, /account=\{\{/);
});

test("window controls float globally and title areas take over window dragging", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  const controls = await source("components/task3/TauriWindowControls.tsx");
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  const styles = await source("components/task3/task3.css");
  const rail = await source("components/task7/SessionRail.tsx");
  const history = await source("components/task4/HistoryClient.tsx");
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  // The full-width top toolbar has been removed globally (decided 0910): no task3-toolbar is rendered; the three window buttons float globally at all times.
  assert.doesNotMatch(shell, /task3-toolbar/);
  assert.ok(shell.includes('className="task3-wincontrols-global"'));
  assert.ok(shell.includes('if (event.button === 0) void startWindowDragging();'));
  assert.match(shell, /<TauriWindowControls \/>/);
  assert.match(controls, /@tauri-apps\/api\/window/);
  assert.match(controls, /getCurrentWindow\(\)/);
  assert.match(controls, /appWindow\.minimize\(\)/);
  assert.match(controls, /appWindow\.toggleMaximize\(\)/);
  assert.match(controls, /appWindow\.close\(\)/);
  assert.match(controls, /appWindow\.startDragging\(\)/);
  assert.match(controls, /onMouseDown={stopTitleBarDrag}/);
  assert.match(controls, /event\.stopPropagation\(\)/);
  assert.ok(controls.includes('runWindowControl("minimize")'));
  assert.ok(controls.includes('runWindowControl("toggleMaximize")'));
  assert.ok(controls.includes('runWindowControl("close")'));
  // Drag compensation: left-button drag on empty space in the left rail brand row / history page header / settings title row.
  assert.match(controls, /startWindowDraggingOnBackground/);
  assert.match(controls, /closest\("button, a, input, select, textarea"\)/);
  assert.ok(rail.includes('onMouseDown={startWindowDraggingOnBackground}'));
  assert.ok(history.includes('onMouseDown={startWindowDraggingOnBackground}'));
  assert.ok(settings.includes('onMouseDown={startWindowDraggingOnBackground}'));
  // 0911 audit §10.1/10.2: the full-width top band above the settings content panel also uses the same drag helper;
  // History page, 0911 Diandian batch 3 toolbar-ization — the solid top bar doubles as the drag band (raised to 56px in round 4).
  assert.ok(settings.includes('className="task6-settings-topband" onMouseDown={startWindowDraggingOnBackground}'));
  assert.ok(history.includes('className="task4-page-head" onMouseDown={startWindowDraggingOnBackground}'));
  assert.doesNotMatch(history, /task4-topbar-band/);
  const settingsStyles = await source("components/task6/task6-settings.css");
  // Settings top band aligns with the three-button overlay (0911 Diandian batch 2: buttons start at 4px + 44px tall = bottom edge at 48px).
  assert.match(settingsStyles, /\.task6-settings-topband\s*\{[^}]*height:\s*48px/);
  assert.match(settingsStyles, /\.task6-settings-main\s*\{[^}]*flex-direction:\s*column/);
  const historyStyles = await source("components/task4/task4.css");
  // History top bar is 56px solid (0911 Diandian batch 3 A toolbar-ization + round 4 56px: content sits a bit farther from the window top).
  assert.match(historyStyles, /\.task4-page-head\s*\{[^}]*height:\s*56px/);
  assert.match(historyStyles, /\.task4-page-shell\s*\{[^}]*flex-direction:\s*column/);
  // 0911 Diandian: the empty-chat home page has no top bar but its top must still be draggable — a transparent drag band occupies the top bar slot.
  assert.match(shell, /coachHomeActive \? \(\s*\/\*[\s\S]*?\*\/\s*<div\s+aria-hidden="true"\s+className="task3-home-drag-band"\s+onMouseDown=\{startWindowDraggingOnBackground\}/);
  const shellStylesSource = await source("components/task3/task3.css");
  assert.match(shellStylesSource, /\.task3-home-drag-band\s*\{[^}]*height:\s*44px/);
  assert.match(onboarding, /className="task3-onboarding-brand"/);
  assert.ok(onboarding.includes('if (event.button === 0) void startWindowDragging();'));
  assert.match(onboarding, /<TauriWindowControls \/>/);
  assert.match(styles, /\.task3-wincontrols-global[^{]*\{[\s\S]*position:\s*fixed/);
  assert.match(styles, /\.task3-window-controls[^{]*\{[\s\S]*align-self:\s*stretch/);
  assert.match(styles, /\.task3-window-control[^{]*\{[\s\S]*width:\s*46px/);
  // The close button has no dedicated red hover background; it uses the same generic hover color as the other two buttons (0911 final decision).
  assert.doesNotMatch(styles, /task3-window-control--close:hover[^{]*\{[^}]*background/);
});

test("frameless startup keeps window controls mounted while product state resolves", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  assert.match(shell, /const startupPending = coachWorkspaceRoute && !startupRouteResolved/);
  assert.doesNotMatch(shell, /if \(coachWorkspaceRoute && !startupRouteResolved\) return null/);
  assert.match(shell, /<TauriWindowControls \/>[\s\S]*\{startupPending \? \([\s\S]*?task3-home-drag-band" onMouseDown=\{startWindowDraggingOnBackground\}[\s\S]*?role="status"/);
  assert.match(shell, /!startupPending && releaseNotice && !desktopUpdate \? \(\s*<ReleaseNoticeCard/);
  assert.match(shell, /const keepSessionRailMounted = !shellHidden && !startupPending/);
});

test("desktop capture restore retries with backoff instead of giving up after the first failed read", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  // The old best-effort single-shot recovery (attached to the first cold-start getProductState) has been removed:
  // silently giving up when the backend was not ready left capture stuck in the off state after a restart.
  assert.doesNotMatch(shell, /best-effort capture restore on restart/);
  assert.match(shell, /const CAPTURE_RESTORE_MAX_ATTEMPTS = 10;/);
  assert.match(shell, /const CAPTURE_RESTORE_FIRST_DELAY_MS = 1_000;/);
  assert.match(shell, /const CAPTURE_RESTORE_MAX_DELAY_MS = 30_000;/);
  assert.match(
    shell,
    /Math\.min\(CAPTURE_RESTORE_FIRST_DELAY_MS \* 2 \*\* attempt, CAPTURE_RESTORE_MAX_DELAY_MS\)/,
  );
  assert.match(shell, /attempt \+ 1 >= CAPTURE_RESTORE_MAX_ATTEMPTS\) return;/);
  // Gating semantics match startup routing: if onboarding is not completed, no recovery is needed; stop immediately.
  assert.match(
    shell,
    /onboarding not completed means no restore is needed[\s\S]{0,200}?state\.availability === "available" && state\.onboarding_completed !== true\) return;[\s\S]{0,200}?await setDesktopCaptureEnabled\(true\);/,
  );
  // When the component unmounts or the route leaves the Coach workspace, clear the backoff timer and stop retrying.
  assert.match(shell, /\(\) => \{\s*cancelled = true;\s*if \(timer\) clearTimeout\(timer\);\s*\};/);
});

test("AppShell is the only mounted Coach owner on Coach routes", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  const routePage = await source("components/task7/CoachWorkspacePage.tsx");
  // After the keep-mounted rework there is no more conditional unmount: non-coach routes are hidden via display:none.
  assert.match(shell, /display: coachWorkspaceRoute \? undefined : "none",/);
  assert.doesNotMatch(shell, /hidden=\{!coachWorkspaceRoute\}/);
  assert.match(shell, /<CoachPanel/);
  assert.doesNotMatch(routePage, /import[\s\S]*CoachPanel|<CoachPanel|getDefaultProviderStatus|attachCoachContext/);
  assert.match(routePage, /return null/);
});

test("coach view stays mounted off-coach routes and hides only via display", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  // Keep mounted (Diandian decision): switching to /history or /settings does not unmount CoachPanel/top bar/stage
  // — on return messages are not refetched, and SSE and streaming thinking segments are not lost; hiding relies entirely on the outer
  // .task3-coach-view's existing display:none; there is no longer a conditional rendering branch.
  assert.doesNotMatch(shell, /coachWorkspaceRoute \? \(/);
  assert.match(shell, /display: coachWorkspaceRoute \? undefined : "none",/);
});

test("AppShell opens a fresh draft for intent navigation but keeps the primary session otherwise", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  // Entering with an analysis intent and no session in progress → a new draft takes the new intent (a separate effect responds to route changes).
  assert.match(shell, /get\("intent"\) !== "coach-analysis"\) return;[\s\S]*?setDraftSession\(true\);/);
  assert.match(shell, /window\.history\.replaceState\(null, "", window\.location\.pathname\);/);
  // Otherwise restore the primary session (continuation of the last conversation).
  assert.match(shell, /const primary = coachSessions\.find\(\(session\) => session\.kind === "primary"\);/);
});

test("retired AppBar nav and Tasks center styles are gone", async () => {
  const styles = await source("components/task3/task3.css");
  assert.doesNotMatch(styles, /\.task3-primary-nav|\.task3-tool-nav|\.t-btn\b|\.t-icon\b|\.task3-tasks-panel|\.task3-task-item|\.task3-stage-stepper/);
  // The full-width top toolbar has been removed globally (decided 0910): .task3-toolbar styles deleted (spacer is still
  // used by the onboarding brand row); the globally floating three-button styles exist.
  assert.doesNotMatch(styles, /\.task3-toolbar(?!-spacer)[^{]*\{/);
  assert.match(styles, /\.task3-wincontrols-global[^{]*\{[\s\S]*position:\s*fixed/);
  assert.match(styles, /\.task3-mode-badge|\.task3-preview-badge/);
});

test("app shell removes transient status controls from the AppBar", async () => {
  const value = await source("components/task3/AppShell.tsx");
  assert.doesNotMatch(value, /task3-capture-status/);
  assert.doesNotMatch(value, /task3-analysis-status/);
  assert.doesNotMatch(value, /task3-provider-status/);
  assert.doesNotMatch(value, /CoachSidebar/);
  assert.doesNotMatch(value, /task3-primary-nav/);
  assert.doesNotMatch(value, /href="\/analyze"/);
  assert.doesNotMatch(value, /href="\/tasks"/);
});

test("app shell removes the spanning top bar and makes Settings a full-bleed overlay", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  const value = await source("components/task3/task3.css");
  // The full-width top toolbar has been removed globally (decided 0910): .task3-toolbar styles do not exist; the settings
  // overlay no longer reserves 48px for the top bar and fills the full area.
  assert.doesNotMatch(value, /\.task3-toolbar(?!-spacer)[^{]*\{/);
  assert.match(value, /\.task3-route-content\[data-settings-page="true"\][\s\S]*position:\s*fixed/);
  assert.match(value, /inset:\s*0;/);
  assert.doesNotMatch(value, /task3-route-fade/);
  assert.match(shell, /useAnimatedPresence\(settingsRoute, 160\)/);
  assert.match(shell, /settingsOverlayChildren/);
  assert.match(shell, /settingsPresence\.state === "open" \? "open" : "opening"/);
  assert.match(value, /data-settings-page="true"[\s\S]*opacity var\(--duration-fast\) var\(--ease-out/);
  assert.match(value, /data-settings-motion="opening"[\s\S]*data-settings-motion="closing"[\s\S]*translateX\(8px\)/);
  assert.match(value, /prefers-reduced-motion: reduce[\s\S]*duration-reduced-motion\) var\(--ease-out/);
});

test("onboarding step and listbox entrances use short transform-and-opacity motion", async () => {
  const value = await source("components/task3/task3.css");
  assert.match(value, /task3-onboarding-enter var\(--duration-fast\) var\(--ease-out\)/);
  assert.match(value, /@keyframes task3-onboarding-enter[\s\S]*opacity:\s*0;[\s\S]*translateY\(4px\)/);
  assert.match(value, /task3-onboarding-dropdown-menu[\s\S]*transform-origin:\s*top center/);
  assert.match(value, /task3-onboarding-dropdown-enter var\(--duration-fast\) var\(--ease-out\)/);
  assert.match(value, /@keyframes task3-onboarding-dropdown-enter[\s\S]*scale\(0\.97\)/);
});

test("skip link keeps its hiding transform under prefers-reduced-motion", async () => {
  const value = await source("components/task3/task3.css");
  const reduced = value.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/);
  assert.ok(reduced, "reduced-motion override block exists");
  const rules = reduced[0].replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(rules, /task3-skip-link/);
});

test("session selection updates the Coach deep link", async () => {
  const value = await source("components/task3/AppShell.tsx");
  assert.match(value, /const coachWorkspaceRoute = pathname === "\/" \|\| pathname === "\/s" \|\| pathname === "\/s\/"/);
  assert.match(value, /useSearchParams/);
  assert.match(value, /parseSessionId\(searchParams\.get\("sessionId"\)\)/);
  assert.match(value, /router\.push\(`\/s\?sessionId=\$\{session\.id\}`\)/);
  assert.match(value, /routeSessionId !== null/);
});

test("session archive and delete failures surface through the existing Toast", async () => {
  const value = await source("components/task3/AppShell.tsx");
  assert.match(value, /import \{[^}]*Toast[^}]*\} from "@\/ui\/primitives"/);
  assert.match(value, /notifySessionFeedback\(t\("appshell\.toast\.archiveFailed"\)\)/);
  assert.match(value, /notifySessionFeedback\(t\("appshell\.toast\.deleteFailed"\)\)/);
  assert.match(value, /notifySessionFeedback\(t\("appshell\.toast\.reloadFailed"\)\)/);
  // seq doubles as the remount key and the onClose freshness check: a late stale close does not clear a newer prompt.
  assert.match(value, /<Toast key=\{sessionFeedback\.seq\}/);
  assert.match(value, /current && current\.seq === sessionFeedback\.seq \? null : current/);
});

test("SessionRail is the persistent left navigation without a right Coach sidebar", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  const styles = await source("components/task3/task3.css");
  assert.match(shell, /showSessionRail = !shellHidden/);
  assert.doesNotMatch(shell, /CoachSidebar/);
  assert.doesNotMatch(shell, /data-coach-open/);
  assert.match(styles, /data-session-rail="true"[^{]*\{[\s\S]*grid-template-columns:\s*var\(--task7-rail-width, 292px\) minmax\(0, 1fr\)/);
  assert.match(styles, /\.task3-workspace > \.task7-session-rail[^{]*\{[^}]*height:\s*calc\(100vh - var\(--task3-window-inset\) \* 2\)/);
  assert.match(styles, /\.task3-app[^{]*\{[\s\S]*overflow-x:\s*clip/);
});

test("Coach workspace fills the viewport so the composer stays at the bottom", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  const styles = await source("components/task3/task3.css");
  assert.match(shell, /data-coach-workspace=\{coachWorkspaceRoute \|\| undefined\}/);
  assert.match(styles, /\.task3-workspace\[data-coach-workspace="true"\][^{]*\{[^}]*height:\s*calc\(100vh - var\(--task3-window-inset\) \* 2\)/);
  assert.match(styles, /\.task3-workspace\[data-coach-workspace="true"\] > \.task3-route-content[^{]*\{[\s\S]*display:\s*flex/);
  assert.match(styles, /\.task3-workspace\[data-coach-workspace="true"\] > \.task3-route-content[^{]*\{[\s\S]*flex-direction:\s*column/);
  assert.match(styles, /\.task3-coach-view[^{]*\{[\s\S]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(styles, /\.task3-coach-conversation[^{]*\{[\s\S]*justify-content:\s*center/);
});

test("AppShell keeps the existing Provider read for the SessionRail footer", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  assert.match(shell, /getDefaultProviderStatus\(/);
  assert.doesNotMatch(shell, /listTasks\(/);
  assert.match(shell, /\}, \[shellHidden\]\)/);
});

test("Settings route hides the SessionRail and exposes a Coach return action", async () => {
  const shell = await source("components/task3/AppShell.tsx");
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  assert.match(shell, /const settingsRoute = pathname\.startsWith\("\/settings"\)/);
  assert.match(shell, /const showSessionRail = !shellHidden && !settingsRoute/);
  // i18n batch 4: the exit button label/title use dictionary keys (Back to Coach shares a key with history.page.backToCoach).
  assert.match(settings, /label=\{t\("settings\.exit\.label"\)\}/);
  assert.match(settings, /title=\{t\("history\.page\.backToCoach"\)\}/);
  assert.match(settings, /router\.push\("\/"\)/);
});

test("AppBar has no responsive status-control sizing", async () => {
  const value = await source("components/task3/task3.css");
  assert.doesNotMatch(value, /task3-capture-status|task3-analysis-status|task3-provider-status/);
});

test("onboarding never persists credentials in browser storage", async () => {
  const value = await source("components/task3/OnboardingFlow.tsx");
  assert.doesNotMatch(value, /localStorage|sessionStorage|indexedDB/);
});

test("onboarding finish gate admits the trial path so the trial exit cannot dead-end at step 2", async () => {
  const value = await source("components/task3/OnboardingFlow.tsx");
  // State 1 trial exit (1003 fix): after “Try for free first” lets the user into step 2, memberReady
  // must accept the trial state (not_subscribed + trial remaining > 0), otherwise “Enter workspace” is permanently
  // disabled (1.3.5/1.3.6 new trial users got stuck in the wizard).
  assert.match(value, /memberStage === "member" \|\| \(memberStage === "not_subscribed" && memberTrialAvailable\)/);
  // The enable condition for the Enter workspace button is still connectionReady || memberReady.
  assert.match(value, /!\(connectionReady \|\| memberReady\)/);
});

test("onboarding provider catalog failure has error status semantics", async () => {
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  const styles = await source("components/task3/task3.css");
  assert.match(onboarding, /setCatalogUnavailable\(true\)/);
  assert.match(onboarding, /connectionState === "failed" \|\| \(catalogUnavailable && !custom\)/);
  assert.match(onboarding, /catalogUnavailable && !custom/);
  assert.match(onboarding, /data-tone=\{statusTone\}/);
  assert.match(styles, /\[data-tone="error"\][^{]*\{[\s\S]*color: var\(--error\)/);
});

test("onboarding success messages leave the error banner channel (1010 audit P0-2)", async () => {
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  const primitives = await source("ui/primitives.tsx");
  const theme = await source("ui/theme.css");
  // The message channel carries a parallel tone state, split into success/info/error per Notice's existing vocabulary.
  assert.match(onboarding, /const \[messageTone, setMessageTone\] = useState<"success" \| "info" \| "error">\("error"\)/);
  // Success paths write the success tone; failure paths explicitly set error (no leftover tone from last time).
  assert.match(onboarding, /setMessage\(t\("onboarding\.connect\.successSaved"\)\);\s*setMessageTone\("success"\)/);
  assert.match(onboarding, /setMessageTone\(status\.status === "ready" \? "success" : "error"\)/);
  assert.match(onboarding, /setMessageTone\("info"\)/);
  // Notice no longer hardcodes the error tone.
  assert.match(onboarding, /<Notice tone=\{messageTone\}>\{message\}<\/Notice>/);
  assert.doesNotMatch(onboarding, /<Notice tone="error">\{message\}<\/Notice>/);
  // Notice's success tone enters the type and style layers: success = event-kill text (transparent background + hairline border).
  assert.match(primitives, /tone\?: Exclude<Tone, "neutral">;/);
  assert.match(theme, /\.ac-notice\[data-tone="success"\]\s*\{[^}]*background:\s*transparent;/);
  assert.match(theme, /\.ac-notice\[data-tone="success"\]\s*\{[^}]*color:\s*var\(--event-kill\);/);
});

test("custom Provider auto-detects protocol and exposes protocol choice only as fallback", async () => {
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  assert.doesNotMatch(onboarding, /useState\("http:\/\/127\.0\.0\.1:11434\/v1"\)/);
  assert.match(onboarding, /discoverCustomProviderModels/);
  assert.match(onboarding, /custom_anthropic_compatible/);
  assert.match(onboarding, /anthropic-messages/);
  assert.match(onboarding, /customKind === "custom_anthropic_compatible" \? "https:\/\/provider\.example" : "https:\/\/provider\.example\/v1"/);
  assert.match(onboarding, /window\.setTimeout\(\(\) => \{/);
  assert.doesNotMatch(onboarding, /onClick=\{\(\) => void discoverCustomModels\(\)\}/);
  assert.match(onboarding, /customProtocolNeedsChoice/);
  assert.match(onboarding, /customProtocolConfirmed/);
  assert.match(onboarding, /onboarding\.model\.notListed/);
  assert.match(onboarding, /customModelState === "manual"/);
});

test("onboarding uses accessible Provider and Model listboxes without category tabs", async () => {
  const value = await source("components/task3/OnboardingFlow.tsx");
  assert.match(value, /aria-haspopup="listbox"/);
  assert.match(value, /aria-expanded=\{openMenu === "provider"\}/);
  assert.match(value, /aria-expanded=\{openMenu === "model"\}/);
  assert.match(value, /role="listbox"/);
  assert.match(value, /role="option"/);
  assert.match(value, /aria-live="polite"/);
  assert.match(value, /aria-atomic="true"/);
  assert.doesNotMatch(value, /role="tablist"/);
});

test("onboarding preserves the API key draft while selecting and testing a model", async () => {
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  const selectModel = onboarding.slice(
    onboarding.indexOf("const selectModel"),
    onboarding.indexOf("const updateCustomConnection"),
  );
  const connect = onboarding.slice(
    onboarding.indexOf("const connect"),
    onboarding.indexOf("const submitPrompt"),
  );

  assert.doesNotMatch(selectModel, /setApiKey/);
  assert.doesNotMatch(connect, /setApiKey/);
  assert.match(connect, /profileId === null/);
  assert.match(connect, /updateProviderProfile\(profileId,/);
});

test("onboarding requires a Provider and enabled desktop capture before completion", async () => {
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  const styles = await source("components/task3/task3.css");
  assert.match(onboarding, /task3-onboarding-wizard-actions/);
  assert.doesNotMatch(onboarding, /task3-onboarding-skip-tooltip|completeOnboarding\("skipped"\)/);
  assert.match(onboarding, /!desktop \|\| !captureOptIn/);
  assert.match(onboarding, /status\.raw_input_permission === "denied"/);
  assert.match(onboarding, /status\.runtime_health === "unavailable"/);
  assert.match(onboarding, /completeOnboarding\("connected"\)/);
  assert.match(styles, /task3-onboarding-status span::before/);
});

test("KovaaK onboarding step is retired while the shared connection panel stays in Settings", async () => {
  const onboarding = await source("components/task3/OnboardingFlow.tsx");
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const panel = await source("components/kovaak/KovaaKConnectionPanel.tsx");
  // 0912 Diandian decision: onboarding is reduced to two steps; KovaaK connection is no longer guided but can still be done in settings.
  assert.doesNotMatch(onboarding, /KovaaKConnectionPanel/);
  assert.match(onboarding, /useState<1 \| 2>\(1\)/);
  assert.match(onboarding, /onboarding\.progress\.ariaLabel/);
  assert.doesNotMatch(onboarding, /3 steps total|setStep\(3\)|step !== 3/);
  assert.match(settings, /<KovaaKConnectionPanel context="settings" \/>/);
  assert.match(panel, /getKovaaKConnection/);
  assert.match(panel, /saveKovaaKConnection/);
  assert.match(panel, /refreshKovaaKConnection/);
  assert.match(panel, /deleteKovaaKConnection/);
  assert.match(panel, /getKovaaKScores/);
  // 0912 Diandian decision: the score report is not shown on screen, and the Coach intent trigger is retired with it (Coach-side background reading is kept).
  assert.doesNotMatch(panel, /COACH_PENDING_INTENT_KEY|aiming-cookie:coach-kovaak-intent/);
  assert.doesNotMatch(panel, /syncKovaaKScores|steam_id|indexedDB/);
  assert.doesNotMatch(panel, /Storage\.setItem\([^\n]*(?:steamProfile|steam_profile|STEAM_ID|STEAM_PROFILE)/);
});

test("Task 3 styles consume semantic tokens and contain no raw color literals", async () => {
  const value = await source("components/task3/task3.css");
  const kovaak = await source("components/kovaak/kovaak.css");
  assert.doesNotMatch(value, /#[0-9a-fA-F]{3,8}\b|\brgb\s*\(|\bhsl\s*\(/);
  assert.doesNotMatch(kovaak, /#[0-9a-fA-F]{3,8}\b|\brgb\s*\(|\bhsl\s*\(/);
  assert.match(value, /var\(--surface/);
  assert.match(kovaak, /var\(--(?:on-)?surface/);
});

test("UpdatePrompt respects the Coach-busy block: install disabled and note swapped", async () => {
  const prompt = await source("components/task3/UpdatePrompt.tsx");
  const shell = await source("components/task3/AppShell.tsx");
  // blocked (Coach turn active) is an optional prop: the button is disabled and the ready text switches to a non-interrupting wording,
  // while the card itself still appears (users should still know there is a new version). The installing state follows the mockup:
  // update-download-progress now keeps the button but disables it (the plugin cannot cancel); assertions follow the new form.
  assert.match(prompt, /blocked = false/);
  assert.match(prompt, /<Button disabled=\{phase === "installing" \|\| blocked\} onClick=\{\(\) => void install\(\)\} size="compact">/);
  assert.match(prompt, /: blocked\s*\n\s*\? t\("update\.prompt\.noteCoachBusy"\)/);
  // AppShell reporting chain: handleCoachActiveRunChange broadcasts the active state, and UpdatePrompt consumes the subscribed value.
  assert.match(shell, /setCoachRunActive\(active\);/);
  assert.match(shell, /const coachRunActive = useCoachRunActive\(\);/);
  assert.match(shell, /<UpdatePrompt blocked=\{coachRunActive\}/);
});
