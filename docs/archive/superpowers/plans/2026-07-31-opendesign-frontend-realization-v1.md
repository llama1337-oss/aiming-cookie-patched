# OpenDesign Frontend Realization v1 Implementation Plan

> **Status: active; Task 8 blocked.** On 2026-07-31, Diandian confirmed that no score-category Tab will be added, and asked to continue based on the completed OpenDesign handoff, use Terra agents to handle independent slices that can run in parallel, and have the root session perform unified acceptance. Tasks 1-7 and frontend/real WebView acceptance are complete, but real Tauri startup exposed a concurrent unique-constraint error in `get_or_create_primary_thread`; that fix is outside Task 8's Allowed files, so per the Stop rule the old handoff is not archived yet and the plan is not marked completed. Every Task must still follow this plan's Allowed files, Tests first, frozen decisions and Stop rule; do not commit, do not push.
>
> **For executors:** use the repository Code workflow and execute one bounded Task at a time. OpenDesign HTML is visual reference, not a data or product contract.

**Goal:** Bring the already-approved dark theme, KovaaK connection and scores, Switching/Tracking/Flicking Data presentation, and the Coach "current training" into the production Windows Desktop frontend, while keeping the existing privacy, evidence and Training Plan boundaries.

**Architecture:** Reuse the existing Next.js/React app, FastAPI owner-scoped routes, SQLite stores, Analysis evidence artifact, managed video seek and Coach confirmation. New capabilities reach the frontend only through versioned, allowlisted read-only projections; pages are not allowed to read artifacts, internal refs, coordinates, Raw traces or Provider secrets. Visual values are first written back to `DESIGN-cursor.md`, then consumed through the single executable token entry point.

**Tech stack:** Next.js 16, React 19, TypeScript, FastAPI/Pydantic, SQLite, Node test runner, pytest, Playwright, Tauri 2.

---

## Frozen decisions

- KovaaK scores use a single scannable list. Course categories are only used for lightweight grouping; Easier/Medium appear only in progress and in-list grouping copy, with no added Tab, route, navigation or standalone Benchmark page.
- A connected Steam ID is stored only in the local owner scope and is used for user-initiated refreshes; no response or UI echoes the ID/URL, and it is never sent to the Coach Provider. The sentence "Steam ID will not be saved" from the old OpenDesign draft must not enter the production implementation.
- A failed refresh keeps the last successful snapshot; the frontend must not fake this semantic through caching or fake data.
- Per-Flick presentation for `static_clicking` applies only to input-native `native_flicking.v1`. Legacy video-fallback has no per-Flick rows and must be explicitly unavailable.
- Switching presents only Stats-kill-bounded transition/acquire/settle/path facts; it does not present or imply target selection, first shot, first damage, persistent target identity or re-entry.
- Tracking change-response, loss and reacquisition are all observed timings and are not named "human reaction time".
- UI actions such as "Let Coach take a look", "I'm done practicing", "Only finished part of it", "This one isn't going well" and "I want to adjust the plan" only carry the intent into the existing Coach conversation/confirmation; they never directly write execution, retest or plan changes.
- Do not modify the analyzer, Registry, Advice, thresholds, Benchmark store, Training Plan store schema, Provider contract, navigation or product scope.
- Do not delete HTML/previews within the OpenDesign namespace; stale in-repo handoffs are archived only in Task 8, with history preserved.

## Success criteria

1. The new dark tokens match `DESIGN-cursor.md`, `ui/tokens.ts` and the theme contract tests value for value, and body/status/event colors pass the existing AA Gate.
2. Onboarding and Settings share the real KovaaK connection capability; the single score list has no stage Tab, and status and failure-retention semantics are proven by the API.
3. The three specialized Data presentations consume only the `frontend_analysis_family_data.v1` allowlisted projection, each row can be seeked when managed video is available, and they degrade honestly when it is missing.
4. The Coach sidebar can display the owner's current training read-only; no plan, paused, pending confirmation, retest completed, Provider unavailable and narrow window all have defined states.
5. Focused tests, type-check, build, Playwright screenshots/a11y and the real Tauri WebView smoke test pass; automation and release/field Gates are reported separately.
6. The stale OpenDesign handoff and the completed old presentation plan are archived, and the index and active contracts no longer claim the executable token is missing.

## Task 1 - Adopt the approved dark token palette

### Allowed files

- `DESIGN-cursor.md`
- `docs/design-system.md`
- `webapp/frontend/ui/tokens.ts`
- `webapp/frontend/tests/task2-theme.test.ts`

### Tests first

1. In the theme contract tests, freeze value for value the dark core roles delivered by OpenDesign: background/surface ladder/text/primary/tertiary/error/outline/event colors.
2. Keep the existing full token key set, and continue running light/dark key parity, visual contract parity and body-text contrast checks.
3. Map `surface-dim/bright/variant` onto the same dark surface ladder; secondary/fixed/inverse roles not changed by the new draft keep their original values.

### Implementation

- Change dark `background` to `#141413` and `surface` to `#1c1c1a`; the surface ladder uses `#181816/#222220/#2a2a27/#33332f` in order.
- Change the main foregrounds to `#eae8e3/#9e9a92`; primary, tertiary, error, outline and the four event roles use the final values from OpenDesign `theme-demo.html`.
- Update the current executable token path in both active visual contracts, and stop claiming that `ui/tokens.ts` does not yet exist.

### Verification

```powershell
cd webapp/frontend
npm.cmd run test:contracts -- --test-name-pattern="theme"
npm.cmd run type-check
npm.cmd run build
```

### Stop rule

If any existing body/primary/error contrast check falls below WCAG AA, or matching the design requires adding a new token key, stop and report the specific role; do not work around it with component-private raw colors.

## Task 2 - Add connected KovaaK frontend adapters

### Allowed files

- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/api.test.ts`

### Tests first

1. Method/body/response contracts for GET/PUT/DELETE `/api/kovaak-connection`, POST `/api/kovaak-connection/refresh` and GET `/api/kovaak-scores`.
2. The save request uses `steam_profile + identity_consent`; public types have no Steam ID/Profile field.
3. API errors keep the existing natural error projection and never write the input into logs or error text.

### Implementation

- Add connection status/save/delete/refresh types and adapters; keep the old direct sync helper only for existing compatibility calls, and do not let the new UI use it.
- Do not store/pass identity in `localStorage`, URLs, Coach messages or public DTOs.

### Verification

```powershell
cd webapp/frontend
npm.cmd run test:unit
npm.cmd run type-check
```

### Stop rule

If the backend response echoes identity, or refresh cannot prove that a failure keeps the old snapshot, stop; never cache identity in the frontend or patch it by duplicating the score store.

## Task 3 - Realize KovaaK connection and score surfaces

### Allowed files

- `webapp/frontend/components/kovaak/KovaaKConnectionPanel.tsx` (create)
- `webapp/frontend/components/kovaak/kovaak.css` (create)
- `webapp/frontend/components/task3/OnboardingFlow.tsx`
- `webapp/frontend/components/task3/task3.css`
- `webapp/frontend/components/task6/SettingsWorkspace.tsx`
- `webapp/frontend/components/task6/task6.css`
- `webapp/frontend/fixtures/task7-fixtures.ts`
- `webapp/frontend/tests/task3-source.test.ts`
- `webapp/frontend/tests/task6-contracts.test.ts`
- `webapp/frontend/tests/task6-source.test.ts`
- focused existing Browser E2E/screenshot files only when required

### Tests first

1. Not connected, invalid input, no consent, saving/refreshing, first success, partially completed, no scores, refresh failed but old scores available, and connection removed.
2. Onboarding can skip the score connection without blocking Provider/capture completion; Settings can connect, refresh and remove later.
3. The score view has no Easier/Medium Tab; it is lightly grouped by course category, and each row shows stage, name, high score, tier, training focus or incomplete status.
4. DOM, fixtures and copy contain no Steam ID/Profile; "Let Coach take a look" does not directly call Training Plan/Execution/Retest write endpoints.

### Implementation

- Create a reusable connection/score module with no product-account mental model; Onboarding uses it as an optional step, Settings as the full management area.
- Keep successfully loaded scores during refresh; failure copy explicitly says "This update didn't go through; your previous scores are still available".
- "Let Coach take a look" only fires a local UI intent event/opens Coach with a prefilled safe item name, carrying no identity, score attribution or automatic conclusion.

### Verification

```powershell
cd webapp/frontend
npm.cmd run test
npm.cmd run type-check
npm.cmd run build
npm.cmd exec playwright test e2e/browser-smoke.spec.ts e2e/accessibility.spec.ts
```

### Stop rule

If this requires adding a Benchmark page, OAuth, background refresh, identity echo, score history curves, score-only diagnosis or a new Coach write command, stop.

## Task 4 - Add bounded Analysis family-detail read model

### Allowed files

- `webapp/backend/read_models.py`
- `webapp/backend/schemas.py`
- `webapp/backend/routes.py`
- `webapp/tests/test_capability_contracts.py`
- `webapp/tests/test_routes.py`

### Tests first

1. Add `GET /api/sessions/{session_id}/analysis-data/family`, returning `frontend_analysis_family_data.v1` and reusing the existing owner/revision-bound artifact reads.
2. Dispatch using persisted `result.analysis_type` and the analysis version; never guess the family from fields/keys.
3. Switching allowlists only `switch_chain` relative times, transition/acquire/settle and the four metrics.
4. Tracking allowlists only fixed-window/loss/reacquisition/change-response relative times, validated values and limitations.
5. Input-native static Flicking allowlists only static_flick start/peak/movement-end/settle-end and bounded metrics; legacy video-fallback returns unavailable.
6. Pagination uses `limit`/`offset` and `total_count`/`next_offset`; never silently sample the full action table.
7. Responses contain no coordinates, trajectory, target/actor/source/artifact refs, absolute paths, Raw, raw attributes or unknown fields.

### Implementation

- The new model is independent of the existing `frontend_analysis_data.v1` and does not extend or break the generic Data route.
- All times are converted to relative milliseconds within the canonical window; out-of-range values, missing fields and absent matching rows are returned as unavailable/limitation.

### Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak"
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_capability_contracts.py webapp/tests/test_routes.py -q
.\.venv\Scripts\python.exe -m compileall -q webapp/backend/read_models.py webapp/backend/schemas.py webapp/backend/routes.py
```

### Stop rule

If any displayed field requires modifying the analyzer, reading raw coordinates/trajectory, inferring target identity/first shot/first damage/re-entry, or cannot keep the owner/revision binding, stop.

## Task 5 - Realize Switching, Tracking and Flicking Data views

### Allowed files

- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/components/task5/DataView.tsx`
- `webapp/frontend/components/task5/task5.module.css`
- `webapp/frontend/fixtures/task7-fixtures.ts`
- `webapp/frontend/lib/api.test.ts`
- `webapp/frontend/tests/task5-analysis.test.ts`
- `webapp/frontend/tests/task5-source.test.ts`
- `webapp/frontend/e2e/analysis-data.spec.ts`
- `webapp/frontend/e2e/screenshots.spec.ts` and focused snapshots only when required

### Tests first

1. The new adapter and DTO accept only `frontend_analysis_family_data.v1`, and pagination and unavailable semantics stay typed.
2. Switching shows one full chain per row, with four plain-language metrics and kill -> transition -> acquire -> settle relative timing.
3. Tracking keeps the generic summary/error-radius, then shows real fixed windows and loss/reacquisition/change-response; no timing is called human reaction time.
4. Flicking fills in the `static_clicking.*` summary metric labels and uses real static_flick rows to show accel/decel/settle and peak/path/correction; legacy fallback is honestly unavailable.
5. Per-row/clip seek is enabled only when managed video is playable; otherwise keep the data and explain that playback is unavailable.

### Implementation

- DataView requests the detail based on the Analysis's explicit family/version; no category Tab is added inside Analysis.
- Continue using the existing `onSelectTime(relative_ms)` to link to Video, without changing the video protocol or workspace tab contract.

### Verification

```powershell
cd webapp/frontend
npm.cmd run test
npm.cmd run type-check
npm.cmd run build
npm.cmd exec playwright test e2e/analysis-data.spec.ts e2e/accessibility.spec.ts
```

### Stop rule

When the detail is unavailable, pagination fails, video is unavailable or the family is unsupported, show a limitation; do not fill in example numbers, and do not add diagnoses, cross-run trends or target-visual conclusions.

## Task 6 - Add current-training read projection

### Allowed files

- `webapp/backend/read_models.py`
- `webapp/backend/schemas.py`
- `webapp/backend/routes.py`
- `webapp/backend/training_plan_store.py`
- `webapp/tests/test_training_plan_store.py`
- `webapp/tests/test_routes.py`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/api.test.ts`

### Tests first

1. Owner currently has no active plan, has an active/paused plan, 0-3 visible items, planned/active/completed/cancelled items, and cross-owner isolation.
2. The read-only response allowlists display name/status/practice condition/cue/dose guardrail/observation/retest copy; it does not leak internal diagnosis/knowledge/metric refs.
3. The scenario display name is resolved only from the existing reviewed Scenario Registry; on resolution failure show a neutral unavailable without exposing the raw ref.
4. GET does not change plan/item/TeachingSession/confirmation state.

### Implementation

- Add an owner-scoped `current_training.v1` GET; reuse `list_plans/list_plan_items` and the reviewed scenario profile, with no new store/schema.
- Return at most 3 items for the current cycle; when exceeded, return a count and limitation, never silently claiming completeness.

### Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak"
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_training_plan_store.py webapp/tests/test_routes.py -q
cd webapp/frontend
npm.cmd run test:unit
npm.cmd run type-check
```

### Stop rule

If this requires a new Training Plan store/migration, default dose, auto-complete/progression/plan changes, guessing user copy from refs or bypassing confirmation, stop.

## Task 7 - Realize Coach current-training surface

### Allowed files

- `webapp/frontend/components/task6/CoachPanel.tsx`
- `webapp/frontend/components/task6/CoachSidebar.tsx`
- `webapp/frontend/components/task6/task6.css`
- `webapp/frontend/fixtures/task7-fixtures.ts`
- `webapp/frontend/tests/task6-contracts.test.ts`
- `webapp/frontend/tests/task6-source.test.ts`
- focused Coach Browser E2E/screenshot files only when required

### Tests first

1. No plan, in progress, paused, awaiting confirmation, retest completed, Provider unavailable and narrow-window states.
2. The summary by default answers what to practice, how much, what to watch for, what to observe and the retest; expanded it shows at most 3 items, with a clear completed/active/planned hierarchy.
3. Quick intents only write into the Coach draft/send a normal turn, and do not call execution/retest/plan mutation routes.
4. When the Provider is unavailable, the local current training remains readable; only Coach-dependent actions are disabled.

### Implementation

- Add a compact, expandable current-training area at the top of the Coach content; reuse the existing context, run streaming, stop/retry and confirmation.
- Complex analysis only provides a navigation entry point; do not copy charts into the sidebar.

### Verification

```powershell
cd webapp/frontend
npm.cmd run test
npm.cmd run type-check
npm.cmd run build
npm.cmd exec playwright test e2e/interaction-polish.spec.ts e2e/accessibility.spec.ts e2e/screenshots.spec.ts
```

### Stop rule

If any intent would directly record execution/retest, change the plan or generate unconfirmed training facts, stop.

## Task 8 - Integrated acceptance and documentation closeout

### Allowed files

- `docs/PROGRESS.md`
- `docs/README.md`
- `docs/opendesign-desktop-handoff.md` (historical path, retired)
- `docs/archive/retired/opendesign-desktop-handoff.md` (current archive location)
- `docs/archive/completed/plans/2026-07-13-frontend-product-reconstruction.md` (repair moved-handoff link only)
- `docs/superpowers/plans/README.md`
- `docs/superpowers/plans/2026-07-29-kovaak-score-and-analysis-presentation-closeout-v1.md` (move only)
- `docs/archive/completed/plans/2026-07-29-kovaak-score-and-analysis-presentation-closeout-v1.md` (moved file)
- `docs/superpowers/specs/2026-07-29-viscose-s2-sync-coach-progression-design.md`
- `docs/superpowers/specs/2026-07-30-kovaak-connected-account-and-coach-lookup-design.md`
- this plan (status only)

### Tests first

1. Confirm that Tasks 1-4 of the old presentation plan are complete and there is no subsequent executable Task.
2. Confirm that the durable decisions of the OpenDesign handoff already exist in PRD/Architecture/frontend UIUX/DESIGN/design-system/this plan, so no sole source of truth is lost.
3. Confirm that the existing uncommitted assessment index changes in `docs/README.md` are preserved.

### Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak"
.\.venv\Scripts\python.exe -m pytest -q
cd webapp/frontend
npm.cmd run test
npm.cmd run type-check
npm.cmd run build
npm.cmd run test:e2e
cd ..\..
git diff --check
```

Then, following `docs/DEVELOPMENT.md`, run the real Tauri smoke test and check onboarding, Settings, the three types of Analysis Data, Coach current training, light/dark, 1280x820 and 960x640 in the actual WebView. A Browser pass cannot substitute for this smoke test; real KovaaK, high polling-rate, Tracking `<=130s`, and installer/signing/updater/download are still reported separately.

### Stop rule

If any code Task is incomplete, verification fails, Markdown links cannot be closed, or an old handoff still carries the only active decision, do not archive and do not mark completed. Do not commit and do not push unless Diandian explicitly requests it.
