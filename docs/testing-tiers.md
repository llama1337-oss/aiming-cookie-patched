# Test Tiers and Release Acceptance Checklist

This file is the primary owner document for test tier definitions and the L4 release acceptance checklist. It answers "which changes must pass which tests at which moment"; command entry points are in [`DEVELOPMENT.md`](DEVELOPMENT.md), the release Gate Go/No-Go still lives in [`ROADMAP.md`](ROADMAP.md), and the most recent verification results go into [`PROGRESS.md`](PROGRESS.md).

## 1. Overview of the Four Tiers

| Tier | When | Realism | Current status |
|---|---|---|---|
| **L1 Code gate** | Every change, before commit | Fake shell + fake data | Available: pytest, frontend unit/contracts, coach-runtime node tests, cargo four-piece set |
| **L2 Real-machine functional integration** | Feature complete, before merge | Real Tauri dev shell + fixture data | Available: 7 `real Tauri` cases (`run-tauri-e2e.ps1`) |
| **L3 Packaged-build acceptance** | After every candidate package is built | Real installer + fixture data | Partial: `test-windows-installer.ps1` (install smoke test + CDP render smoke test), `test-packaged-runtime.ps1` (runtime resources + health check); functional cases still to be added |
| **L4 Full release journey** | Before every public release | Real installer + real usage | Checklist in Section 3 of this file |

Dividing line: **moving right, realism increases, frequency decreases, and the share of manual work increases**. L1 catches logic errors, L2 catches integration errors, L3 catches "all green in dev mode but the packaged build is unusable" (the three classes of packaging-environment divergence pitfalls), and L4 catches "every single feature works but the user journey is broken".

In the six-section L4 checklist, 🔁 = automatable (script/CDP assertions), ✋ = must be manual.

## 2. L1–L3 Maintenance Rules

- **L1**: Run the minimal relevant set for the scope of the change; run the full set before a release. Entry points: see `DEVELOPMENT.md` §4. Rules: changes to `coach-runtime` source only count as verified after the sidecar is rebuilt; changes to `webapp/backend/**` require rebuilding the runtime image. Acceptance is always real-machine **CUA operation + CDP observation** (L2/L3/L4; finalized by Diandian on 2026-10-27).
- **L2**: For every new user-visible capability, add a matching fixture-driven `real Tauri` case, keeping "no new feature goes into L3 untested". Existing cases: desktop-matrix (capability matrix), desktop-managed-media (media playback degradation), interaction-polish×2 (layout/surfaces), desktop-coach-provider (real Provider turn, field test), diagnostics-export-live (diagnostics bundle), packaged-release (packaged-build render smoke test).
- **L3**: Build out the packaged-build functional suite — silently install the built package → start CDP → rerun the L2 fixture-driven cases (desktop-matrix, managed-media, interaction-polish, diagnostics bundle export). The packaged-build WebView shares its origin with the dev build, so cases should in theory be reusable; wherever they fail is exactly where "packaging-environment divergence" is exposed. Existing entry point: `test-windows-installer.ps1 -InstallSmoke -WebViewSmoke` can already silently install + start CDP + run packaged-release.spec.ts; just extend its spec set.
  ⚠️ **Known defect (confirmed 2026-09-15)**: this script's APPDATA environment variable isolation has no effect on Tauri data — on Windows, `app_data_dir` goes through Known Folder (same root issue as the packaging iron rule in `DEVELOPMENT.md`), so the packaging smoke test actually runs against the real profile; it went unnoticed only because the assertions check just "product surface rendering". True isolation requires an identifier-override build (the same `com.aimingcookie.l4smoke` approach as L4-D3); until that is reworked, do not treat this smoke test as evidence of a "fresh environment".
  Three iron rules for L3 troubleshooting (check in order when packaged-build behavior differs from dev): ① after bun packaging, `import.meta` relative paths break → data files must go through `AIMING_COOKIE_RESOURCE_ROOT`, and new data files must be added to the `build-windows-runtime.ps1` copy list; ② incremental tauri packaging may not re-embed frontend assets → before repackaging, delete `src-tauri/target/release/build/aiming-cookie-desktop-*`; ③ verify the package before suspecting the code → on the live page, fetch the chunk it actually loaded and check byte count/marker strings to distinguish old package / old cache / real bug.

## 3. L4 Full Release Journey Acceptance Checklist

Split into six sections along the user journey. For execution modes, see Section 4 (full/sampling criteria).

**Main journey principle (signed off 2026-10-02)**: L4 must cover the **continuous chain** "onboarding → normal use → persistence", and every step across must assert that state has been persisted (account state/sessions/compaction entries/profile). All-green individual features ≠ a working journey — the infinite-loop incident before 1.3.5 was exactly this: every feature was correct on its own, but chained together it was dead.

### 3.0 Test Environment and Credentials (real-test criteria, signed off 2026-09-15)

- **Real install**: L4 always tests after a real install from the packaged installer, never `tauri dev`. Onboarding is walked through manually for real (step 1 Provider connection → step 2 Windows capture authorization), without any skip path.
- **Test keys**: Use the two real profiles already configured in this machine's `%APPDATA%\com.aimingcookie.desktop\config\provider.json` — the **id=4 "Aiming Cookie Official" built-in profile** (used for the onboarding main path) and the **id=3 "Our Own Relay" custom OpenAI-compatible profile** (to verify the custom profile form in Settings); DeepSeek (id=1) as backup. **The keys themselves must never be written into any document, test file, screenshot or log.**
- **The real machine is this machine**: a Windows environment with a Chinese username, so install, data directory and sidecar all run on Chinese paths throughout, which in itself is real coverage of the Chinese-path condition.
- **Environment preparation checklist** (verify before running L2/L3): repo `.venv` ready; pinned Pi `dist` + `hydrate-model-data` done; `artifacts/eloshapes/` copied from the main repo (gitignored; if missing, coach tests fail with a burst of import errors); `webapp/frontend/fixtures/task7-video.mp4` in place; when a fresh first launch is needed, clear the one-time flags `onboarding.json` / `intro-session.json` in the target profile.
- **Membership trial / State 1 reproduction method (added 2026-10-02)**: mint a non-member JWT (JWT_SECRET from the server gateway env, sub=any unsubscribed account, short exp) → swap it into the relay profile credential in `config/provider.json` + set `onboarding_completed:false` in `config/onboarding.json` + point provider.json `active_id` at the official profile (pointing it wrong renders the BYOK form) → restart to reach State 1. Restore the whole files after testing.
- **Smoke-test script side-effect check**: after running `test-windows-installer.ps1`, verify that the `HKCU\Softwareimingcookie` install directory has been restored (the script now has save/restore; if not restored, silent installs/updates on the real machine get redirected to the smoke test's temp directory and falsely succeed — pitfall hit on 1002).

### D1 Distribution Chain 🔁 (target: fully automated, implemented as `check-release-assets.ps1`)

| # | Case | Criterion |
|---|---|---|
| D1-1 | Download buttons on both Chinese and English landing pages point to this version | Version number in page URLs = this release version |
| D1-2 | R2 three-piece set downloadable | exe / .sig / latest.json all return 200 and are non-empty |
| D1-3 | latest.json content correct | Version number correct; bilingual release notes present; signature field present (minisign signature; actual verification happens on the updater side at D5-1; the latest.json contract itself contains no sha256) |
| D1-4 | Older versions can receive the update | latest.json version > all supported versions in the wild |
| D1-5 | Landing page integrity | hreflang/sitemap/version copy not broken by release changes |

### D2 Install Chain

| # | Case | Method | Criterion |
|---|---|---|---|
| D2-1 | Clean environment silent install → main window appears → single instance enforced | 🔁 available | `test-windows-installer.ps1 -InstallSmoke -WebViewSmoke` green |
| D2-2 | Walk through the installer UI wizard manually (including cancel/reinstall paths) | ✋ once per release | Wizard can complete; failure paths don't hang |
| D2-3 | **Upgrade-over install**: install previous version → create sessions/Provider config/training plan/history → install new version directly → all old data kept and readable | ✋ (scriptable later: seed profile + CDP data verification) | Session list, Provider config, training plan, and analysis history all still present and openable |
| D2-4 | Clean uninstall + data directory behavior matches contract | ✋ spot check | Program directory removed; user data directory semantics match the ARCHITECTURE contract |
| D2-5 | Walkthrough of SmartScreen/antivirus prompts for unsigned installer | ✋ | Prompts allow continuing the install (no Authenticode signature during beta is a known state); no fatal false-positive blocking |
| D2-6 | Windows release default elevation: accept/cancel UAC, same-user old data, repeated launches, and web login/payment redirect-back | ✋ CUA | Release EXE includes requireAdministrator; after accepting, shell and capture processes are elevated and existing data is readable; canceling does not launch; second launch keeps only one instance; login polling recovers, payment redirect-back refreshes |
| D2-7 | Normal-privilege installer upgrade-over/uninstall while AC is running as administrator | ✋ CUA | Process tree exits after on-demand UAC; if authorization is canceled or shutdown fails, abort without overwriting/removing app files; after restart, in-flight Coach/analysis state is truthfully shown as interrupted |

### D3 First-Launch Chain

| # | Case | Method | Criterion |
|---|---|---|---|
| D3-1 | Real install → fresh profile first launch → onboarding step 1 (Provider) is a hard gate | ✋ | Cannot enter step 2 or the main workspace without configuring a Provider |
| D3-2 | Three-part explanation complete (product is free/third-party costs/data boundaries) | ✋ | All three pieces of info visible on the step 1 page |
| D3-3 | Complete onboarding connection test with the official profile (id=4) real key | ✋ | Test connection succeeds → can proceed to step 2; after entering the main workspace, both official-profile views work (membership plan view + real API billing balance) |
| D3-4 | Onboarding step 2: Windows capture authorization opt-in | ✋ | Capture scope and how to turn it off are explained; after enabling authorization, backend.log lands in the correct location |
| D3-5 | Add custom profile in Settings (id=3 Our Own Relay): BaseURL+Key+⟳ discover models+set as current | ✋ | Model list fetched, test connection succeeds, switching active official↔custom both take effect |
| D3-6 | Wrong key negative test: shows red failure text, no crash or hang | ✋ | Self-heals after restoring the correct key |
| D3-7 | Intro Session auto-created (one-time on first launch) | ✋ | Four-question flow works end to end; **red line: only score-level conclusions, no movement-level assertions, no prescription cards**; switching away and back does not auto-create again |
| D3-8 | Default routing matrix (spot-check the five branches of PRD §5.6) | 🔁 CDP | No history → Coach home; pending analysis → History; Intro Session not created → auto-create, etc. |
| D3-9 | **Membership State 1 (logged in, unsubscribed + trial balance > 0)**: renders small trial hint text + "Try for free first" as the **only primary button**, no subscribe button (1002 infinite-loop regression lock) | 🔁 CDP (token-minting method in 3.0) | Subscribe button count=0; clicking the trial button lets you through to step 2 |
| D3-10 | **Verification gate journey**: Try for free first → step 2 capture authorization → run one analysis (covered by trial quota) → verified_at written to DB (queryable in accounts D1) → purchase entry appears on subscription page | ✋ (verifiable in D1) | Before the gate, no purchase entry on subscription page; after the gate, present |
| D3-11 | **Trial-exhausted state** (analyses/questions both 0, no subscription, no BYOK): paywall appears in the Coach input area with clear guidance, neither an infinite loop nor a misleading subscription prompt | ✋ | Paywall copy and destination correct |

### D4 Feature Matrix (core loop depth, by module)

Legend: **[Auto]** = already locked by L1–L3 test cases; L4 does not need to rerun each item, only spot-check in the packaged/real-machine environment to confirm there are no environment differences; **[Real machine]** = L4 must verify manually or via CDP assertions.

#### Module C: Coach Conversation Workspace

| # | Feature | L4 verification | Method |
|---|---|---|---|
| C-1 | Session rail: session list, auto-naming (generates a short title after the first message), new, switch, session retention | Title is generated after 2-3 messages; list and drafts persist after restart | [Real machine] CDP |
| C-2 | Composer: @mentions, select-to-quote (context_refs structured, Coach can see the quoted content), draft retention | Quote an analysis → Coach's answer reflects the quoted content | [Real machine] |
| C-3 | Send button tri-state: send → stop → queue/interrupt immediately | Clicking stop during an active run stops immediately; queued tasks can interrupt immediately | [Real machine] |
| C-4 | Optimistic bubble: bubble appears on send, rolls back on failure | Send while offline → bubble rolls back + error card | [Real machine] |
| C-5 | Thinking stream + tool workflow entries: interleaved per turn, collapse/expand, reloading midway does not produce false interruption markers | Refresh the page mid-conversation; reply is neither lost nor duplicated, no false "Answer stopped" | [Real machine] |
| C-6 | Model menu + separate effort menu: full model name, switching takes effect | After switching models, the next turn uses the new model (check usage/behavior) | [Real machine] |
| C-7 | Message cards: evidence card, metric card, plan card (morph animation), error card each render correctly | Naturally covered by the D4 scenarios | [Real machine] |
| C-8 | Discussion strip attachment: topic/reference split, does not pollute subsequent conversation | After attaching a topic discussion, new messages still carry context; after detaching, they do not | [Real machine] |
| C-9 | Opening video evidence → three-column layout (rail + video + Coach) | See Module E | [Real machine] |
| C-10 | Long-conversation context governance (microcompact): very long conversations don't die, early tool results are cleaned up but the conversation is not lost | Send 20+ messages in a long session; Coach still remembers early conclusions | [Real machine] spot check |
| C-11 | Provider failure recovery: error card + Settings guidance, no forced return to onboarding | Enter a wrong key → conversation errors → guided fix → recovers once fixed | [Real machine] |
| C-12 | Session management actions: hover menu (rename/delete, etc.) and scrim overlay | Walk through each action takes effect; accidental clicks can be escaped | [Real machine] |
| C-13 | **Auto-compaction of over-window sessions**: for a session with no compaction entry and effective content exceeding the window, the first message automatically triggers compaction (chunked summary calls visible, compaction entry persisted to DB, UI collapsed) | Gateway logs show chunked calls + compaction entries in session file 0→N + reply is normal | [Real machine] |
| C-14 | **Compaction state persistence**: after restart compaction entries remain, collapsed view does not re-compact, pre-compaction history is not re-injected | Session file identical before and after restart; first message request size is at post-compaction magnitude | [Real machine] |

#### Module D: Coach Tool Capabilities (product commands by family)

| # | Command family | L4 verification | Method |
|---|---|---|---|
| D-1 | History read side: `history.list` / `history.trend` / `run.list` / `run.get` | Ask "what have I practiced recently / how am I progressing" → answer cites real numbers | [Real machine] |
| D-2 | Analysis read side: `analysis.get` / `analysis.compare` | Ask to compare two runs → uses only shared verified metrics, no fabrication | [Real machine] |
| D-3 | `analysis.create_from_run`: start an analysis from within the conversation | Coach initiates → analysis queued → automatically starts explaining when complete | [Real machine] |
| D-4 | `analysis.retry`: retry a failed analysis | Induce a failure → Coach retries successfully | [Real machine] |
| D-5 | `analysis.delete`: delete semantics (rejected while in progress; deleted when complete with Coach memory retained) | See Module G delete semantics | [Real machine] |
| D-6 | `navigation.open`: Coach navigates to a page | "Take me to settings" → jumps to Settings | [Real machine] |
| D-7 | Six training plan commands: generate_draft / save / activate / adjust / pause / review | Full chain: generate → save → activate → post-practice record (execution.record) → retest (retest.record); plan card morph display (what to practice / how much / notes / what to observe / retest) | [Real machine] |
| D-8 | `teaching_session.update`: guided practice session state | Proactive guided practice flow advances | [Real machine] spot check |
| D-9 | `scenario_memory.set`: user corrects scenario type → persistent memory → re-analysis defers to it | Correct the type once → re-analysis of the same Run uses the new category | [Real machine] |
| D-10 | `user_profile` / `peripheral_profile` get+update | "Remember I use 1600 DPI" → still remembered in the next session | [Real machine] |
| D-11 | `kovaak_scores.lookup` / `refresh_connected` / `kovaak_leaderboard.lookup`: Steam scores and rankings | Ask about scores → returns real scores; ranking query returns real API data | [Real machine] |
| D-12 | `eloshapes.query`: rank shape data | Ask about rank → cites real data | [Real machine] spot check |
| D-13 | `scenario.search`: search and recommendations over the official 175k scenario library | Scenario not covered by the prescription library → can still give search recommendations | [Real machine] |
| D-14 | `scenario.open`: consent gate (ask before opening) + local .sce preferred | Decline → KovaaK not launched; consent → actually launches the corresponding scenario in KovaaK | [Real machine] |
| D-15 | `scenario.list`: local scenario list | Lists local scenarios | [Real machine] spot check |
| D-16 | `purchase_links.lookup`: peripheral recommendation link conversion (affiliate) | When evidence supports it, gives recommendation + affiliate link opens + discloses commercial relationship; when evidence does not support it, no recommendation | [Real machine] spot check |
| D-17 | `web_search` / `fetch_page` (DDG fallback chain) | Ask a time-sensitive question → actually searches and cites | [Real machine] |
| D-18 | Knowledge base/prescription library retrieval: citations include sources, merged with Coach's explanation | Prescription citations + sources appear in analysis explanations | [Real machine] |
| D-19 | Environment facts: bash/python availability answered per runtime injection | Ask "can you run python" → answers per injected facts | [Real machine] spot check |
| D-20 | Identity Q&A: creator identity mentioned only when asked | Ask "who are you" → answers per whitelisted wording | [Real machine] spot check |

#### Module E: Video Explanation Surface

| # | Feature | L4 verification | Method |
|---|---|---|---|
| E-1 | Video pane three-column layout toggle (open/collapse) | Evidence card "View in video" → three columns; collapse → centered | [Real machine] CDP |
| E-2 | @time replay chips: follow explanation phrases, 4-6 chips, seek jumps correctly | Click chip → video jumps to the corresponding explanation point (frame-accurate on real machine) | [Real machine] |
| E-3 | Frame-by-frame/speed/pause controls | All controls work | [Real machine] spot check |
| E-4 | Managed media playback: `aiming-cookie-media.localhost` 206 Range | Existing L2/L3 test cases | [Auto] spot check |
| E-5 | No-video degradation: no video button shown, limitation explained | video_fallback analysis → no "View in video" | [Auto]+[Real machine] |
| E-6 | Source file deleted → WebView local media error, no crash | Existing L2 test case | [Auto] |
| E-7 | Training plan overlay (within video pane): fixed-height scrolling, right-aligned, entry deletion, no confusion with same-named entries | Open the overlay and walk through interactions | [Real machine] spot check |

#### Module F: Automatic Capture Chain

| # | Feature | L4 verification | Method |
|---|---|---|---|
| F-1 | Process gate: KovaaK launch triggers capture, exit stops it | Open/close KovaaK and watch capture status label change | [Real machine] |
| F-2 | Raw Input: input captured after opt-in; 1000Hz canonical; button edges preserved | Play a run → Raw metrics in analysis are real (SPARC etc. non-zero and reasonable) | [Real machine] |
| F-3 | 300s bounded replay buffer rolling discard | Play continuously over 5 minutes → only the most recent 300s retained, explicit degradation without fabrication | [Real machine] spot check |
| F-4 | Hardware encoding preferred, software encoding fallback records encoder path | Encoder path correct in diagnostics bundle | [Real machine] spot check |
| F-5 | Stats/Performance post-hoc splitting: consecutive runs split into independent Runs | Play 2-3 runs in a row → History shows the corresponding number of entries, none merged or lost | [Real machine] |
| F-6 | Paused run fail closed: `Pause Count > 0` produces no permanent MP4 | Press ESC during a run → partial/unavailable evidence, does not claim canonical | [Real machine] |
| F-7 | offset_resolver four-level chain: offsets re-fetched after KovaaK update | Spot check upgrade scenario or simulate empty table → cloud table fallback → fail-fast | [Real machine] spot check |
| F-8 | Capture status labels: Standby/Capturing/Processing/Done/Failed | Each status expressed correctly in UI | [Real machine] |
| F-9 | Exit cleanup: after closing the window, sidecar/Python/handles all exit | No leftover processes in Task Manager | [Real machine] |
| F-10 | Capture discovery foundation: Steam multi-library discovery (libraryfolders.vdf), 50-file bound, watcher polling | Discovered on machines with multiple Steam libraries; file floods don't get out of control | [Real machine] spot check |
| F-11 | KovaaK stats export fallback injection: writes `SaveStatistics=true`+`StatsExportLevel=1`; refuses to write while the game is running | Injection takes effect when game is closed; when game is open, refuses to write and prompts that a restart is needed | [Real machine] |
| F-12 | External telemetry import (ExternalTelemetryRun): `external_run.v1` contract, parallel to and independent of KovaaKRun, fail-closed on format mismatch | Import a cleaned round → independent entry visible in History; feed a bad format → rejected without pollution | [Real machine] spot check |
| F-13 | Raw Input foreground constraint | Known open Gate (ROADMAP): verify and record current actual behavior | [Real machine] spot check |
| F-14 | High polling rate mouse (8K) spot check: no blowup under 1000Hz canonical normalization, SPARC reasonable | Play a run with a high polling rate mouse; metrics non-zero and of normal magnitude | [Real machine] spot check |

#### Module G: Analysis Pipeline

| # | Feature | L4 verification | Method |
|---|---|---|---|
| G-1 | Automatic selection among three path tiers: multimodal / input_native / video_fallback | Produce one run per tier and verify each (all sources; replay with capture authorization off; import historical files) | [Real machine] |
| G-2 | Stats-only import (historical files from before installation) | Import old Stats → video_fallback (stats-only) + limitations shown | [Real machine] |
| G-3 | Four-family specialized analysis + movement outcome-only | Static/dynamic clicking, tracking, target switching each analyzed correctly on one run; movement runs produce outcome-only | [Real machine] |
| G-4 | Five-level scenario identification chain: exact hash → .sce → challenge_shape → name → fallback (family unresolved marker) | At least one example per level: reviewed scenario, same-name .sce, obscure scenario name, made-up scenario name | [Real machine] |
| G-5 | Quality Gate and limitations: missing sources must show what is missing and the limitations | video_fallback result shows "Missing Raw Input" etc. | [Real machine] |
| G-6 | ETA bucketing + freshness: displayed in tiers by analysis_type | ETA for a flicking run ≈ minute-scale, not misleading | [Real machine] spot check |
| G-7 | Progressive disclosure: processing can run in background, completion toast + badge without forced navigation | Navigate away during analysis → progress still there on return; notification on completion | [Real machine] |
| G-8 | evidence_segments and @time anchor generation | Completed-analysis runs have evidence segments for the video pane to consume | [Real machine] |
| G-9 | Analysis version upgrade STALE re-analysis prompt | Cross-version spot check | [Real machine] spot check |
| G-10 | Delete semantics: cannot delete while in progress; deleting an analysis does not cascade to Coach memory, citations display as degraded | Delete an analysis previously cited by Coach → citation in conversation shows deleted, Coach still remembers the conclusion | [Real machine] |
| G-11 | Worker/stale-job recovery: kill the process mid-analysis → no permanent "Analyzing" ghost after restart | PRD success criterion: abnormal exit leaves no unrecoverable in-progress state; failures are identifiable and retryable | [Real machine] |
| G-12 | Analysis workspace three views (Data/Diagnosis/Video, mounted in AppShell): data in all three views is same-sourced and consistent | Switch between the three views for the same analysis; metric numbers are consistent | [Real machine] |

#### Module H: History

| # | Feature | L4 verification | Method |
|---|---|---|---|
| H-1 | Pending-analysis area: select a Run to start analysis, pick one of several, retrieve the rest | Multiple runs → pick one → the rest remain pending analysis | [real machine] |
| H-2 | List interactions: grouping by day, filter box, title search, collapse, whole-row click selection, dot checkbox selection, "updated N ago ⟳" debounce | Manual walkthrough | [real machine] |
| H-3 | Analysis record summary and hand-off to Coach | Launch "Let Coach analyze" from History | [real machine] |
| H-4 | Import/export | Export a dataset → delete → import to restore | [real machine] spot check |

#### Module I: Settings five screens

| # | Screen | L4 verification | Method |
|---|---|---|---|
| I-1 | General: theme switching (light/dark follow + persistence), app update check, Profile tri-state button (gray save → orange save → delete to revert) | Click through each item | [real machine] |
| I-2 | LLM Provider: two views for the official tier, built-in tier Key + ⟳ fetch models, custom tier BaseURL saved on blur, set as current, edit/delete, automatic liveness test green/red dot | Item-by-item walkthrough (run together with D3-3/4) | [real machine] |
| I-3 | Auto-capture three cards: status wording, authorization toggle, scope description | Toggling authorization takes effect immediately | [real machine] |
| I-4 | KovaaK: automatic local directory discovery, S2 consent checkbox | Directory shows the local KovaaK path | [real machine] |
| I-5 | Data & storage: usage by category, open location, manual removal | Remove a Run recording → usage drops, analysis degradation notice appears | [real machine] |

#### Module J: Cross-cutting

| # | Feature | L4 verification | Method |
|---|---|---|---|
| J-1 | All pages follow both themes | Capture one round of key pages in light and dark each | [real machine] |
| J-2 | Window: min width 1180, maximize/fullscreen, drag strip, three-button floating bar | Resize/fullscreen walkthrough | [real machine] |
| J-3 | toast: keyboard dismiss, auto-dismiss, reduced motion | Real-machine case to be added (original browser case retired) | [real machine] spot check |
| J-4 | Diagnostics bundle export v5: complete fields, session id stripped | Live case exists; export once more on real machine and inspect content manually | [real machine] |
| J-5 | One-click log upload: successful upload returns a link | Upload once on real machine | [real machine] |
| J-6 | Startup performance: Settings/History open instantly | Perceptual check | [real machine] |
| J-7 | Long-running stability: N consecutive runs with no memory growth or crash | Spot check on major versions | [real machine] |
| J-8 | Security boundary: API protected by launch token, responses leak no token/absolute path | Existing desktop-matrix assertions | [automated] |
| J-9 | Accessibility: keyboard reachability, focus, reduced motion | Real-machine case to be added (original browser case retired) | [real machine] spot check |
| J-10 | Zero credential leakage (PRD red line): provider key never enters logs, diagnostics bundle, Coach messages, exports | Full-chain spot check: no key fragment found in diagnostics bundle/log files/conversation records | [real machine] |
| J-11 | ErrorBoundary: local render crashes have a fallback, no dead white screen | Walk exception paths; no unannounced white screen appears | [real machine] spot check |
| J-12 | Proxy environment spot check: Provider requests reachable with system proxy enabled | Real environment of mainland China users | [real machine] spot check |
| J-13 | DPI scaling/multi-monitor spot check: window and overlays not misaligned at 150%/multi-screen | Walkthrough | [real machine] spot check |
| J-14 | Chinese path conditions: install/data directory/sidecar full chain works under a Chinese username | The local machine is this environment; naturally covered by the full run | [real machine] |

#### Module K: Online surface (release-chain dependencies)

| # | Feature | L4 verification | Method |
|---|---|---|---|
| K-1 | Landing page bilingual + download (same as D1) | 🔁 | Covered by D1 |
| K-2 | ac-offsets cloud table reachable | 🔁 curl smoke test | Release spot check |
| K-3 | ac-logs worker reachable | 🔁 verified along with J-5 | |
| K-4 | affiliate-worker link conversion reachable | 🔁 curl smoke test (mark as skipped while not deployed) | |
| K-5 | Official hosted balance endpoint | Verified along with D3-3 | [real machine] |

#### Module S: Skills system

Coach's 9 skills (`coach-runtime/prompts/skills/`) fall into three categories: onboarding (intro-session), execution (sensitivity-fitting, plan-builder, peripheral-reference, ergonomics-check), and teaching (teaching, self-review, recovery-descale, kovaak-data-reference). Loading is soft guidance: the system prompt lets Coach decide activation on its own, with no code-level enforcement gate. See [`skills-design.md`](skills-design.md) for the design contract.

Existing automated coverage: L1 `skills-loading.test.ts` (all 9 skills loadable, including Windows path normalization), `skill-read-events.test.ts`, and the respective unit and live tests for intro/teaching/peripheral; L3 `test-packaged-runtime.ps1` (packaged skill count matches source). **The real-machine gap is trigger and execution behavior** — unit tests only guarantee "the file can load," not "Coach actually uses it when it should and follows the steps correctly." Each case below uses one trigger question to verify activation and output in a real-machine conversation:

| # | Skill | Trigger scenario | L4 verification | Method |
|---|---|---|---|---|
| S-1 | Loading foundation | Any conversation in the packaged build | Coach can read skill content (pick 2-3 trigger questions; answers reflect skill steps) | [automated]+[real machine] |
| S-2 | intro-session (onboarding) | First-launch Intro Session | Covered by D3-6, cross-reference | [real machine] |
| S-3 | teaching (teaching) | Lesson auto-starts after analysis completes, stage progression | Start one lesson + advance one stage; `teaching_session.update` state correct (run together with D-8) | [real machine] |
| S-4 | plan-builder (execution) | User asks for a training plan | Run together with D-7 six plan commands: draft conforms to the plan-builder contract | [real machine] |
| S-5 | sensitivity-fitting (execution) | User wants to calibrate sensitivity | Enters the fitting flow; steps and outputs conform to the contract | [real machine] |
| S-6 | ergonomics-check (execution) | User mentions fatigue/postural discomfort | Triggers the check flow rather than small talk | [real machine] spot check |
| S-7 | peripheral-reference (execution) | Peripheral issue diagnosis | Cites peripheral reference data (live test exists; re-verify conversation trigger on real machine) | [real machine] spot check |
| S-8 | kovaak-data-reference (teaching) | Discussing KovaaK data/metric meanings | Cites the data reference rather than fabricating | [real machine] spot check |
| S-9 | recovery-descale (teaching) | User in poor condition/scores declining | Triggers descale/recovery advice | [real machine] spot check |
| S-10 | self-review (teaching) | Wrapping up/reviewing a long session | Triggers the self-review flow | [real machine] spot check |
| S-11 | Negative trigger | Ordinary small talk unrelated to any skill | No false activation (negative side of soft guidance) | [real machine] spot check |

### D5 Update chain (real machine)

| # | Case | Criteria |
|---|---|---|
| D5-1 | Old version on real machine receives update → download → signature verification → restart to upgrade | Version number is newer; sessions/config/plans/history all preserved |
| D5-2 | Same version does not prompt for update | No update dialog |
| D5-3 | After upgrade, spot-check 2-3 D4 critical paths | One run analysis + one conversation round work normally |

### D6 Wrap-up

R2 trio and landing page switch confirmation (release runbook steps turned into a checklist), git tag, beta announcement (including in-app update announcement TODO).

## 4. Execution mode (2026-09-15 Diandian delegated execution per recommended defaults; can be overturned at any time)

- **Full trigger**: major versions (new capabilities/contract changes) run the full D1–D6.
- **Spot-check trigger**: minor patch versions run only D1 + D2-1 + D5 + 2-3 D4 cases chosen by the scope of this change; D2-3 upgrade-over-install and the D3 first-launch chain get a regression round every 2-3 versions.
- **Family coverage**: D4 G-3 selects families by the scope of this change, with at least one full round across all four families per month.
- Execution results and deviations for test tiers are written to `PROGRESS.md`; dated status is not maintained in this file.

## 5. Rollout roadmap

1. Committing this file completes "L4 checklisting" (zero code);
2. `check-release-assets.ps1`: script the five D1 checks and merge into the release runbook;
3. L3 packaged functional suite: extend the spec set of `test-windows-installer.ps1` and rerun L2 fixture cases;
4. Script D2-3 upgrade-over-install and the D5 update chain (seed profile approach).
