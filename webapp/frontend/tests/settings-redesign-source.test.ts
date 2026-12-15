import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

// Settings page redesign (design contract signed off by Diandian) source contract:
// Workspace-style left rail + section-switching skeleton (5+1 screens, 0911 signed-off wireframe),
// Provider master-detail and two-step wizard (finish only after test passes), recent capture events block.
const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

test("Settings shell reuses the workspace rail skeleton with tab switching", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const styles = await source("components/task6/task6-settings.css");
  // Left rail has 5+1 switch items (0911 sign-off): General pinned at top, Advanced holding diagnostic tools at the end.
  // i18n batch 4: nav item labels are dictionary keys (MessageKey), resolved via t() at render time.
  for (const navKey of [
    "settings.nav.general",
    "settings.nav.llmProvider",
    "settings.nav.capture",
    "settings.nav.kovaak",
    "settings.nav.storage",
  ]) {
    assert.match(settings, new RegExp(navKey));
  }
  // Advanced screen removed (0912): no Advanced nav item may appear.
  assert.doesNotMatch(settings, /settings\.nav\.advanced/);
  assert.doesNotMatch(settings, /id="advanced"/);
  // Merged screens keep the original section heading hierarchy: General has three subsections, KovaaK two (self-contained in-card headings since 0912).
  for (const titleKey of [
    "settings.theme.title",
    "settings.profile.defaultsTitle",
    "settings.update.title",
    "settings.kovaakSection.note",
  ]) {
    assert.match(settings, new RegExp(titleKey));
  }
  // Switching semantics: left rail button → state; unselected screens hidden via hidden (keep DOM state, no remount).
  assert.match(settings, /className="task6-settings-nav-link"\s*\n\s*data-current=/);
  assert.match(settings, /type="button"/);
  assert.match(settings, /hidden=\{activeNav !== "general"\}/);
  assert.doesNotMatch(settings, /hidden=\{activeNav !== "advanced"\}/);
  assert.doesNotMatch(settings, /href=\{`#\$\{item\.id\}`\}/);
  // Scroll spy retired: no scroll listener; right screen scroll position resets on switch.
  assert.doesNotMatch(settings, /scroller\.addEventListener/);
  assert.match(settings, /contentRef\.current\.scrollTop = 0/);
  // Anchor smooth scrolling retired along with anchors.
  assert.doesNotMatch(styles, /scroll-behavior:\s*smooth/);
  // Existing back entry kept; hash deep links kept (old anchor ids aliased to new screens).
  assert.match(settings, /SettingsExit onExit=\{\(\) => router\.push\("\/"\)\}/);
  assert.match(settings, /window\.addEventListener\("hashchange", syncActiveNav\)/);
  // Left rail matches the workspace session list (0910 round-4 update): backdrop color blends into the workspace,
  // divider removed (full-bleed right main panel layers itself) + two breakpoint widths.
  assert.doesNotMatch(styles, /\.task6-settings-nav\s*\{[^}]*border-inline-end/);
  assert.match(styles, /\.task6-settings-nav\s*\{[\s\S]*background:\s*var\(--surface-container-low\);/);
  // 0912 sign-off: rounded light panel promoted from content column to the main column itself (full-bleed + 4px gap on backdrop).
  assert.match(styles, /\.task6-settings-main\s*\{[^}]*border-radius:\s*var\(--radius-lg\)/);
  assert.match(styles, /\.task6-settings-main\s*\{[^}]*background:\s*var\(--surface-container\);/);
  assert.match(styles, /@media \(max-width: 1359px\) and \(min-width: 1120px\)\s*\{\s*\.task6-settings-nav\s*\{[^}]*264px/);
});

test("Provider section is a master-detail surface with a single add entry", async () => {
  const section = await source("components/task6/ProviderSettingsSection.tsx");
  const helpers = await source("lib/provider-helpers.ts");
  const styles = await source("components/task6/task6-settings.css");
  // 0912 wireframe sign-off: list and detail are two self-contained cards; list row = name + small type text + status dot,
  // "In use" badge retired; a single primary button at the bottom of the list.
  assert.match(section, /className="task6-provider-list-item"/);
  assert.match(section, /className="task6-provider-list-type"/);
  assert.doesNotMatch(section, /In use<\/Badge>/);
  assert.match(section, /task6-provider-list-card/);
  assert.match(section, /task6-provider-detail-card/);
  assert.match(section, /settings\.provider\.addService/);
  assert.doesNotMatch(section, /task6-provider-picker/);
  // Row-end status dot (wireframe): green = connection OK, red = probe failed (data from existing health check state).
  assert.match(section, /className="task6-provider-dot" data-ready=\{profile\.status === "ready"\}/);
  assert.match(styles, /\.task6-provider-dot\s*\{[^}]*background:\s*var\(--error\)/);
  // Detail title row (wireframe A): inline rename + pencil icon + type chip + corner ghost "Set as current"
  // + row-end trash can; "Delete this profile" card section retired, deletion uses the existing confirm dialog and retention gate.
  assert.match(section, /className="task6-provider-name-edit"/);
  assert.match(section, /aria-label=\{t\("settings\.provider\.deleteAria"\)\}/);
  assert.match(section, /disabled=\{lastKeeper \|\| detail\.is_default\}/);
  assert.match(section, /deleteProviderProfile/);
  assert.match(section, /variant="ghost">\{t\("settings\.provider\.makeActive"\)\}<\/Button>/);
  assert.doesNotMatch(section, /task6-provider-danger/);
  // Detail: inline display-name edit, set as current, merged health check row (last health check · row-end retest button).
  assert.match(section, /setDefaultProviderProfile/);
  assert.match(section, /last health check passed/);
  assert.match(section, /testProviderProfile\(/);
  // API Key (0912 wireframe): at rest = compact dot pill + eye; edit mode saves on Enter/blur,
  // no ✓/× buttons, no confirm dialog; remove-Key entry retired too (Diandian 0912 follow-up sign-off).
  assert.match(section, /••••••••/);
  assert.match(section, /setProviderApiKey/);
  assert.doesNotMatch(section, /deleteProviderCredential/);
  assert.doesNotMatch(section, /API key is stored only on this machine/);
  // Base URL (0912 sign-off): saves on blur/Enter, inline save button retired.
  assert.match(section, /onBlur=\{\(\) => void saveBaseUrl\(detail\)\}/);
  // Detail model list (0912 wireframe completion): built-in = read-only catalog rows + ⟳ refresh; custom discovers in place
  // by profile_id, failure shows wireframe red text; discovery results are archived,
  // so the detail page shows models directly without clicking fetch (Diandian 0912 sign-off).
  assert.match(section, /listStoredCustomProviderModels/);
  assert.match(section, /settings\.provider\.discoveryFailed/);
  assert.match(section, /detail\.discovered_models\?\.length/);
  // Membership profile (WP-C upgrade, formerly "official profile"): identified by provider_id=aiming-cookie-relay,
  // detail uses a membership-only template — no regular Base URL/API Key rows, no balance amount;
  // "Membership plan / API billing" choice and balance lookup retired (quota shown only as percentage, from /api/me).
  assert.match(helpers, /"aiming-cookie-relay"/);
  assert.match(section, /isOfficialRelayProfile/);
  assert.match(section, /fetchMemberStatus/);
  assert.match(section, /startMemberLogin/);
  assert.match(section, /logoutMemberAccount/);
  // Official profile display name shares the key with batch 1 member.provider.relayLabel (same copy).
  assert.match(section, /member\.provider\.relayLabel/);
  assert.doesNotMatch(section, /getOfficialRelayBalance/);
  assert.doesNotMatch(section, /Refresh balance/);
  // Skin tokenization: master-detail styles use container/border tokens, no hardcoded colors.
  assert.match(styles, /\.task6-provider-master\s*\{[^}]*display:\s*flex/);
  assert.match(styles, /\.task6-provider-list-card\s*\{[^}]*flex:\s*0 0 190px/);
});

test("Provider add wizard is a two-step modal with test-then-finish on the second step", async () => {
  const section = await source("components/task6/ProviderSettingsSection.tsx");
  const wizard = await source("lib/provider-wizard.ts");
  const styles = await source("components/task6/task6-settings.css");
  // Two steps (Diandian 0911 sign-off): (1) choose type (2) name and credentials (incl. test/finish).
  assert.match(wizard, /export const WIZARD_STEP_COUNT = 2;/);
  assert.match(wizard, /export const WIZARD_TYPES: readonly WizardTypeOption\[\]/);
  // Type catalog (Diandian 0911 wireframe sign-off): catalog-derived full vendor list, scrollable;
  // official relay not in the list, "Custom OpenAI-compatible" as fallback; WIZARD_TYPES demoted to
  // fallback when the catalog is missing.
  assert.match(wizard, /export function wizardTypeOptions\(/);
  assert.match(wizard, /OFFICIAL_RELAY_PROVIDER_ID/);
  assert.doesNotMatch(wizard, /hint: "/);
  assert.match(section, /wizardTypeOptions\(wizardCatalogSource\)/);
  assert.match(styles, /\.task6-wizard-type-grid\s*\{[^}]*overflow-y:\s*auto/);
  // i18n batch 4: step counter goes into dictionary template interpolation ({step}/{total}).
  assert.match(section, /settings\.provider\.wizardTitle/);
  // Test button semantics: on failure red "Connection failed" stays on this step; on success green text and button becomes "Finish".
  assert.match(section, /wizardVerified \? t\("settings\.provider\.wizardFinish"\) : t\("settings\.provider\.wizardTest"\)/);
  assert.match(section, /<Notice tone="error">\{t\("settings\.provider\.wizardCheckFailed"\)\}<\/Notice>/);
  assert.match(section, /settings\.provider\.wizardCheckPassed/);
  // Model-free connectivity probe: built-in can test before choosing a model; model list shown/fetched only after test succeeds.
  assert.match(wizard, /export function buildWizardProbePayload/);
  assert.match(section, /wizardProbePayload/);
  assert.match(section, /settings\.provider\.wizardModelsAfterTest/);
  assert.match(section, /settings\.provider\.getModels/);
  // Duplicate display name soft hint: hint only, not blocking.
  assert.match(section, /wizardNameConflicts\(/);
  assert.match(section, /settings\.provider\.wizardNameConflict/);
  // Fingerprint invalidation kept: form (endpoint/Key) changes re-lock the finish button.
  assert.match(wizard, /export function wizardCheckFingerprint/);
  assert.match(section, /wizardCheck\.fingerprint === wizardFingerprint/);
  // API Key step has a show/hide toggle, and nothing is written to the profile yet at this step.
  assert.match(section, /wizardShowKey \? "text" : "password"/);
  assert.match(section, /settings\.provider\.wizardNotWritten/);
  // First profile automatically set as current (payload-level semantics kept).
  assert.match(wizard, /isFirstProfile: boolean/);
  // Built-in type endpoints are read-only from the catalog; only custom types have Base URL Preview.
  assert.match(wizard, /previewCustomRequestUrl/);
  assert.match(wizard, /previewBuiltinRequestUrl/);
});

test("Capture section hosts the aggregate status dot and the diagnostics export row", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  // 0912 Diandian sign-off: one status dot next to the title — any capture source (capture service/external telemetry) failing turns the whole dot orange,
  // orange dot hover shows "Capture service not working"; specific capture details are not shown.
  assert.match(settings, /className="task6-capture-status-dot"/);
  assert.match(settings, /captureIssue \? t\("settings\.capture\.dotIssue"\)/);
  // [rb P1-16 2026-10-11] Telemetry channel launch budget exhausted (restart_exhausted) also turns orange.
  assert.match(settings, /const captureIssue = \(capture \? capture\.runtime_health !== "healthy" : false\) \|\| externalBroken \|\| telemetryRestartExhausted;/);
  assert.match(settings, /externalTelemetry\?\.activation === "runtime_unavailable"/);
  // Toggle row merges KovaaK online status; detail rows (Raw Input permission/platform/paused runs) and replay buffer card retired.
  assert.match(settings, /className="task6-toggle-row"/);
  assert.match(settings, /" · "\}\{captureLabel\(capture\.kovaak_process_present/);
  assert.doesNotMatch(settings, /Raw Input permission|Paused run handling|Replay buffer/);
  assert.match(settings, /settings\.capture\.enable/);
  // Recent capture events block: reuses lib plain-language mapping, takes the most recent few runs.
  assert.match(settings, /describeCaptureRunEvent\(/);
  assert.match(settings, /RECENT_CAPTURE_EVENTS_LIMIT = 8/);
  // 0912: Advanced screen removed — diagnostic bundle moved back to the auto capture screen, external telemetry import UI taken down.
  assert.doesNotMatch(settings, /id="advanced"/);
  assert.doesNotMatch(settings, /ExternalTelemetryPanel/);
  const captureAt = settings.indexOf('id="capture"');
  const kovaakAt = settings.indexOf('id="kovaak"');
  const diagnosticsAt = settings.indexOf('className="task6-capture-diagnostics"');
  assert.ok(captureAt !== -1 && captureAt < diagnosticsAt && diagnosticsAt < kovaakAt);
  assert.match(settings, /settings\.capture\.diagnosticsHint/);
});

test("Recent capture events translate backend error codes with a pure lib mapping", async () => {
  const lib = await source("lib/capture-events.ts");
  // Typical signed-off mapping: not recording / coverage gap; unknown codes pass through raw.
  // i18n batch 1: mapped values are dictionary keys, resolved via t() when the lookup is called (zh default unchanged).
  assert.match(lib, /video_capture_unavailable: "capture\.error\.notRecording"/);
  assert.match(lib, /video_window_invalid: "capture\.error\.notRecording"/);
  assert.match(lib, /trace_raw_window_coverage_gap: "capture\.traceError\.coverageGap"/);
  assert.match(lib, /const key = VIDEO_ERROR_KEYS\[code\];\s*return key === undefined \? code : t\(key\);/);
  assert.match(lib, /const key = TRACE_ERROR_KEYS\[code\];\s*return key === undefined \? code : t\(key\);/);
});

test("Theme, Profile, and Storage sections follow the agreed one-line or grouped layouts", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const styles = await source("components/task6/task6-settings.css");
  // Theme: three horizontal preview cards (color preview block on top, name below), selected card bordered with accent (--primary).
  assert.match(settings, /className="task6-theme-cards"/);
  assert.match(settings, /className="task6-theme-card-swatch"/);
  assert.match(styles, /\.task6-theme-card\[data-selected="true"\]\s*\{[^}]*border-color:\s*var\(--primary\)/);
  // Profile: self-contained card (title + small text inside, two lines); input gray placeholder = Stats read value.
  assert.match(settings, /settings\.profile\.defaultsTitle/);
  assert.match(settings, /className="task6-card-desc"/);
  assert.match(settings, /placeholder=\{statsCm360Placeholder\}/);
  assert.match(settings, /placeholder=\{statsFovPlaceholder\}/);
  assert.match(styles, /\.task6-profile-fields\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  // App updates: line 1 = "App updates" + status chip; line 2 = current version (left) + row-end "Check for updates".
  assert.match(settings, /className="task6-app-update-head"/);
  assert.match(settings, /className="task6-app-update-row"/);
  assert.match(settings, /className="task6-update-chip"/);
  assert.match(settings, /settings\.update\.chipLatest/);
  assert.match(settings, /settings\.update\.chipAvailable/);
  // Storage: large total-usage number + share bar; cleanup actions placed separately at the bottom.
  assert.match(settings, /className="task6-storage-total"/);
  assert.match(settings, /className="task6-storage-cleanup"/);
  assert.match(styles, /\.task6-storage-total-number\s*\{[^}]*font:\s*600 var\(--text-display\)/);
});

test("Storage cleanup rows downgrade destructive actions and surface real file facts", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const styles = await source("components/task6/task6-settings.css");
  const api = await source("lib/api.ts");
  // Ghost downgrade: remove actions uniformly ghost + hover turns var(--error), no more solid red.
  assert.match(settings, /className="task6-btn-danger-ghost"/);
  assert.doesNotMatch(settings, /variant="danger">Remove/);
  assert.match(
    styles,
    /\.ac-button\.task6-btn-danger-ghost\[data-variant="ghost"\]:hover[^{]*\{[^}]*var\(--error\)/,
  );
  // Two delete actions merged into a single "Remove…" + confirm dialog; delete API unchanged (called per kind).
  assert.match(settings, /t\("settings\.storage\.remove"\)\}\s*<\/Button>/);
  assert.match(settings, /for \(const kind of kinds\) await removeRunEvidence\(run\.id, kind\)/);
  // Real inline data: size (rendered only when available) + run date; sorted by size descending.
  // 0912 Diandian sign-off: filename subline retired, open file location kept.
  assert.match(settings, /formatBytes\(sizeBytes\)/);
  assert.match(settings, /formatDay\(run\.training_at \?\? run\.created_at\)/);
  assert.doesNotMatch(settings, /task6-storage-row-files/);
  assert.match(settings, /\.sort\(\(a, b\) => \(b\.sizeBytes \?\? -1\) - \(a\.sizeBytes \?\? -1\)\)/);
  // Open file location: frontend sends only entry id/kind; local paths resolved only in the backend (path-free).
  assert.match(settings, /settings\.storage\.openLocation/);
  assert.match(api, /kind: "run_video" \| "run_raw" \| "incomplete_capture"/);
  assert.doesNotMatch(api, /storage\/reveal[^\n]*path/);
});

test("Settings forms converge on the left-label right-value row language", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const styles = await source("components/task6/task6-settings.css");
  const directories = await source("components/kovaak/KovaaKDirectoriesPanel.tsx");
  // Profile label moved to left column (label bound to input); Stats read-only value uses the same row language.
  assert.match(settings, /className="task6-form-row"/);
  assert.match(settings, /htmlFor="task6-profile-cm360"/);
  assert.doesNotMatch(settings, /<Field label="cm\/360">/);
  assert.match(styles, /\.task6-form-row-label\s*\{[^}]*width:\s*96px/);
  assert.match(styles, /\.task6-form-row-label\s*\{[^}]*color:\s*var\(--on-surface-variant\)/);
  // KovaaK local directory: read-only status is a plain text row, no more badge/input shell.
  assert.match(directories, /kovaak-directory-entry-info/);
  assert.doesNotMatch(directories, /tone=\{directory\?\.path/);
});

test("Recent capture events render plain rows with a semantic dot and hover details", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const styles = await source("components/task6/task6-settings.css");
  const lib = await source("lib/capture-events.ts");
  // Status word shown on screen, plain-language cause in parentheses moved into hover title (pure function split, unknown not fabricated).
  // i18n batch 1 decoupling: row status merging consumes a structured status enum (CaptureEvidenceStatus),
  // no longer compares by splitting display words at full-width parentheses.
  assert.match(lib, /export type CaptureEvidenceStatus/);
  assert.match(lib, /export function summarizeCaptureRunStatus/);
  assert.match(settings, /summarizeCaptureRunStatus\(described\.videoStatus, described\.traceStatus\)/);
  // Plain row style: semantic color dot + scenario name + concise row-end status word; no border shell.
  assert.match(settings, /className="task6-capture-event-dot"/);
  assert.match(settings, /className="task6-capture-event-status"\>\{status\.word\}/);
  // i18n batch 4: hover title uses dictionary interpolation (settings.capture.runHoverTitle).
  assert.match(settings, /t\("settings\.capture\.runHoverTitle", \{ video: described\.videoLabel, trace: described\.traceLabel \}\)/);
  assert.doesNotMatch(settings, /task6-capture-event-detail/);
  assert.doesNotMatch(styles, /\.task6-capture-event\s*\{[^}]*border:\s*1px/);
  // Semantic colors: green = ready (event-kill), orange = processing/not recorded (event-peak), gray = missing.
  assert.match(styles, /\.task6-capture-event-dot\s*\{[^}]*background:\s*var\(--event-kill\)/);
  assert.match(styles, /\.task6-capture-event\[data-tone="working"\] \.task6-capture-event-dot\s*\{[^}]*background:\s*var\(--event-peak\)/);
  assert.match(styles, /\.task6-capture-event\[data-tone="missing"\] \.task6-capture-event-dot\s*\{[^}]*background:\s*var\(--on-surface-variant\)/);
});

test("Knowledge section pins the official pack on top and gates switching on validation", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  const section = await source("components/task6/KnowledgeSettingsSection.tsx");
  const api = await source("lib/api.ts");
  // Nav position (wireframe): "Knowledge base" directly follows "LLM Provider" — both are sources of Coach answers.
  // i18n batch 4: nav item labels are dictionary keys.
  const providerAt = settings.indexOf('{ id: "llm-provider", label: "settings.nav.llmProvider" }');
  const knowledgeAt = settings.indexOf('{ id: "knowledge", label: "settings.nav.knowledge" }');
  assert.ok(providerAt !== -1, "llm-provider nav item missing");
  assert.ok(knowledgeAt !== -1, "knowledge nav item missing");
  assert.ok(providerAt < knowledgeAt, "knowledge nav item must follow llm-provider");
  assert.match(settings, /hidden=\{activeNav !== "knowledge"\}/);
  assert.match(settings, /<KnowledgeSettingsSection notify=\{setFeedback\} \/>/);
  // Official profile always pinned at top (same semantics as Provider official profile); clicking a row = activate, with a confirm dialog
  // stating the switch takes effect immediately, degrading to "takes effect after restarting the app" when the sidecar is unreachable (full sentence in dictionary).
  assert.match(section, /settings\.knowledge\.officialName/);
  assert.match(section, /settings\.knowledge\.officialSub/);
  assert.match(section, /settings\.knowledge\.switchImpact/);
  assert.match(section, /settings\.knowledge\.deactivateImpact/);
  // Pack row metadata and badges: rule badge follows has_mapping; clicking an invalid pack row
  // cannot activate it (red dot + validation failed).
  assert.match(section, /pack\.has_mapping/);
  assert.match(section, /settings\.knowledge\.mappingBadge"\)\}<\/Badge>/);
  assert.match(section, /settings\.knowledge\.invalidPack/);
  assert.match(section, /settings\.knowledge\.invalidBadge"\)\}<\/span>/);
  // Uninstall semantics: active pack confirm copy states automatic fallback to official; historical references are display-only.
  assert.match(section, /settings\.knowledge\.uninstallActiveImpact/);
  assert.match(section, /settings\.knowledge\.uninstallImpact/);
  // Bad pack fallback banner: shown when active=official with a bad pack present, or the active pointer still points to a bad pack
  // (backend fallback behavior is correct; banner copy honestly disambiguates the "in use + validation failed" contradiction).
  assert.match(section, /settings\.knowledge\.fallbackTitle/);
  assert.match(section, /settings\.knowledge\.fallbackActiveInvalid/);
  // Three-step import wizard: failure state shows readable 422 details and locks "Next"; activation confirm includes
  // immediate effect + unreachable degradation warning.
  assert.match(section, /settings\.knowledge\.wizardTitle/);
  assert.match(section, /settings\.knowledge\.wizardStepPick/, "wizard step labels");
  assert.match(section, /settings\.knowledge\.verifyFailedTitle/);
  assert.match(section, /disabled=\{!importResult\} onClick=\{\(\) => setWizardStep\(3\)\}/);
  assert.match(section, /settings\.knowledge\.finishAndActivate/);
  assert.match(section, /settings\.knowledge\.effectiveNoteTitle/);
  assert.match(section, /settings\.knowledge\.effectiveNoteBody/);
  // Sign-off item: no persistent "current knowledge base" marker inside Coach answers.
  assert.doesNotMatch(section, /Current knowledge base/);
  // C6 four endpoints (WP-10 backend contract) + dedicated error class for 422 structured details.
  assert.match(api, /export async function getKnowledgePacks\(/);
  assert.match(api, /export async function importKnowledgePack\(/);
  assert.match(api, /export async function activateKnowledgePack\(/);
  assert.match(api, /export async function uninstallKnowledgePack\(/);
  assert.match(api, /export class KnowledgePackImportError/);
  assert.match(api, /"\/api\/knowledge-packs\/import"/);
});

test("settings status polling drops to 3s and pauses while the tab is hidden (1010 performance audit FE-1)", async () => {
  const settings = await source("components/task6/SettingsWorkspace.tsx");
  // Capture status (2 HTTP paths) and window capture status (1 IPC path), both persistent polls, share the 3s tier;
  // Conditional polling during migration (storage card) is not included here; it keeps its own cadence.
  assert.match(settings, /const SETTINGS_POLL_INTERVAL_MS = 3_000;/);
  assert.equal(settings.match(/SETTINGS_POLL_INTERVAL_MS/g)?.length, 3);
  // When the tab is hidden/minimized the whole loop pauses; it restarts once visible again.
  assert.equal(settings.match(/document\.hidden \? stopPolling\(\) : startPolling\(\)/g)?.length, 2);
  assert.equal(settings.match(/document\.addEventListener\("visibilitychange", handleVisibility\)/g)?.length, 2);
});
