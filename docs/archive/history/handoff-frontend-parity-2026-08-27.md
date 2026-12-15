# Frontend "Catch Up with Mainstream Agent Desktop Apps" Project · Handoff Master Brief

> **Status: handoff snapshot (2026-08-27).** Read together with [`frontend-parity-research-digests.md`](frontend-parity-research-digests.md), this document provides the complete context of this project. All "batches/schedules" herein are proposed drafts and require Diandian's batch-by-batch approval before work begins; this document does not constitute implementation authorization. Companion proposal: [`video-pane-revamp-brief.md`](video-pane-revamp-brief.md) (filed separately).

## ① Inventory of Uncommitted Workspace Changes (as of this snapshot)

The workspace holds **six completed and verified batches**; it is recommended to commit them separately in the following order:

| # | Batch | Main touched | Verification conclusion |
|---|------|-------------|----------|
| A | **Pi base upgrade** 0.80.6→0.83.0 | `third_party/pi/**` (384M/30D/108 newly tracked); `third_party/pi/PROVENANCE.md` rewritten (records the reason 0.84.x harness scaffolding is blocked); `docs/DEVELOPMENT.md` pinned-Pi recovery steps (adds the mandatory `hydrate-model-data` step); assertion-level adaptations in 5 coach-runtime test files (version number ×2, Vertex auth_modes+interactive, DeepSeek "(New)" suffix, OAuth fixture expiry moved out of the 5-minute proactive refresh window) | Full coach suite **262 total / 259 passed / 1 environment failure (eloshapes missing artifact) / 2 skipped** = on par with pre-upgrade baseline; vendor tree vs pristine v0.83.0 differs only in dist/providers-data/PROVENANCE |
| B | **Coach conversation stream tier A** (process presentation) | `components/task6/CoachPanel.tsx`, `task6.css`, `tests/task6-source.test.ts`; new `CoachRunActivity.tsx`, `tests/task6-coach-activity.test.ts`. Features: SSE thinking_text collapsible thinking block (auto-expands while streaming/collapses on completion/"Thought for N seconds", automation yields after user toggles); successful turn activity archive no longer disappears; tool step duration/args/result_preview expandable + count converges on completion; analysis-type long tasks show m:ss timer alongside ETA; pending chip breathing dot + timer; streaming text isomorphically routed through CoachMessageText; reduced-motion dead rule cleanup | type-check green; affected tests all green; downstream note: task6.css has two contract tests, a shadow whitelist and a ban on grid-template-rows (implemented in compliance this round) |
| C | **plotly dead dependency removal** | `package.json` removes plotly.js-dist-min/react-plotly.js/@types/react-plotly.js; lockfile −2847/+120 | type-check green; unit 40/40; contracts only the build:tauri environment failure remains; zero references re-verified |
| D | **Three small session sidebar fixes** | `SessionRail.tsx`, `session-rail.css` (time grouping wired: Today/Yesterday/Last 7 days/Earlier), delete changed to two-step inline confirmation, occlusion issue verified as a false positive → current contract locked with tests; `tests/task7-session-rail.test.tsx` 4→7 | Standalone run 7/7; contracts pass count rises to 190, no new failures |
| E | **Provider verify-before-save** (cross-layer) | sidecar `provider-profiles.ts` adds `POST /v1/provider-profiles/test` dry-run route (zero persistence, +14 lines); `lib/api.ts` +23 lines `testProviderProfileDraft`; `SettingsWorkspace.tsx` save gating + fingerprint invalidation + cancellable + aria-live inline result area; new `provider-profiles-dryrun.test.ts`(4), `task6-provider-dryrun.test.ts`(3). **Known exception: OAuth types still use save-then-authorize (drafts cannot be pre-verified); the copy explains this** | Full frontend suite green; no regressions within sidecar 262-total scope |
| F | **Misc hardening/docs** | `scripts/sync-api-types.mjs` fix for temp directory falling back to repo root (os.tmpdir()); `docs/README.md` registers the video brief and this document; `docs/video-pane-revamp-brief.md` added (see above) | sync --check passes |

Also: `webapp/frontend/package-lock.json` belongs to C; physical plotly remnants in node_modules will only disappear on the next clean install; this machine was previously missing `openapi-typescript`, resolved by installing it (the api-types manifest was confirmed to have no drift).

## ② Final Verification Numbers Summary

| Suite | Result | Notes |
|---|---|---|
| Frontend unit(lib/mocks) | **40/40** | |
| Frontend contracts(tests/) | **193/194** | The only failure `build:tauri` = Windows-only gate (npm.cmd/powershell), environmental on mac |
| coach-runtime full | **262 total / 259 passed / 1 env failure / 2 skipped** | eloshapes.query failure is due to this machine lacking `artifacts/eloshapes/` (a known environment gap not tracked in git) |
| Python pytest | Not run | None of the six batches touched backend / worker behavior (E's investigation confirmed the Provider path connects directly to the sidecar, bypassing FastAPI) |

## ③ Decision Backlog (all awaiting Diandian's sign-off)

| # | Item | Our recommendation |
|---|------|----------|
| P1 | **"Commit" instruction** + six commits per the table above | Just awaiting the go-ahead |
| P2 | Video pane D1–D4 (@time auto-pause / three entry paths coexisting / defer cluster aggregation / loop-specific color token) | See video brief section 3 |
| P3 | Authorization to start Composer queuing: requires a small sidecar passthrough contract for `steer/followUp` (natively supported by the engine, pure passthrough) | Recommended, highest value |
| P4 | 6 new token color values (--ring-color/--overlay-scrim/--divider-strong/--state-hover/--state-pressed/--shadow-menu, light and dark values ready) | Ready to use once reviewed |
| P5 | Whether to accept the OAuth verify-first exception (otherwise draft-scoped auth must be refactored) | Accept the status quo |
| P6 | Rounded window route A (a dozen or so lines of Rust adding DWMWA_WINDOW_CORNER_PREFERENCE=ROUND under decorations:false) | If approved, write it first and leave it in the workspace |
| P7 | Finalize publisher/copyright text for installer branding (draft © 2026 Aiming Cookie) | Pending joint debugging on a Windows machine |

## ④ Real-Machine (Windows) Bundled Acceptance Checklist

Conversation stream feel (thinking block density/timer noise) · Settings page verify-before-save gating · Rounded window effect (if P6 is implemented) · New installer wizard look and feel (if batch ⑩ is implemented) · `npm run test:e2e` and other Windows gates run green · Confirm the gold-standard 114 kills/73±10% regression along the way.

## ⑤ Index of Twelve Research Tracks (full details in [frontend-parity-research-digests.md](frontend-parity-research-digests.md))

1 Presentation of tool call process in the conversation stream (partially landed in this session as the basis for batch B's direction) 2 Provider onboarding wizard 3 Session sidebar 4 Video review pane 5 Training data presentation 6 Background tasks and completion notifications 7 Keyboard-first and command palette 8 Conversation pane layout diagnosis 9 Visual craft system 10 Rich text rendering and Chinese typography 11 Input box orchestration 12 Windows installer branding.

## ⑥ Scheduling Roadmap (proposed, batch-by-batch approval)

```
Batch 0 Commit to repo (P1)
Batch 1 Craft hygiene, half a day: Drawer left-slide misalignment/Toast tone has zero styling/IconButton has no hover/backdrop defined twice/Dialog close button reinvented + minimal stopgap for Enter being swallowed while running
Batch 2 Tokens, half a day: P4's six → converge site-wide hover/state-layer
Batch 3 One batch of layout revamp: messages anchored to bottom + empty-state hero centered / slim header (training card merged into header line, discussion bar shown only when pending) / content width converged to ~720px (CJK line length) / user bubble large radius + unified chip radius system / split composer tool row (remove padding-right:196px and 72vw)
Batch 4 Video P0+P1, one batch (brief ready, can start once P2 is decided)
Batch 5 Input box orchestration, one batch (after P3 contract): queued chips with three actions/send button four-action menu/@mention dropdown (LibreChat Mention skeleton)/three-tier draft persistence keys/↑ to browse send history; edit-and-resend chooses the truncation approach
Batch 6 Video P2 AB loop color band (spec finalized in brief)
Batch 7 Controlled rich rendering, one batch: turn.ts normalization changed from character stripping to whitelist passthrough (list/table/bold) + 200-line restricted frontend parser + ten Chinese typography rules added to acceptance (native text-autospace/curly quotes/tabular-nums/1.75 line height)
Batch 8 Task notifications, half to one batch: failed-analysis red chip with retry (analysis.retry contract already exists)/cross-page badge confidence threshold/aggregate into one summary on return; system notifications involve Rust, separate contract
Batch 9 Keyboard palette, one batch: cmdk@15KB + 12-keybinding table (IMO three iron rules: let isComposing through/short-circuit on input focus/forbid global letter keys) + focus-visible token consolidation
Batch 10 Installer branding: conf keys (publisher/copyright/languages:["SimpChinese","English"]/headerImage 150x57/sidebarImage 164x314/installerIcon) + regenerate icon pipeline (npx @tauri-apps/cli icon, ico needs 16-256 multi-layer) + customLanguageFiles polish; hooks first-launch integration = medium complexity, optional; full template takeover = high complexity, not recommended
```

## ⑦ Scope and Red-Line Memo

- The twelve research reports are evidence references; each item must still pass upstream checks against PRD/uiux/design-system before landing and must never be treated directly as a contract.
- Style contract red zone (guarded by tests): task6.css forbids hex/rgb/hsl literals and grid-template-rows; shadows only allow var(--shadow-overlay)/var(--ring)/inset or hairline ring; looping animations must be disabled under reduced-motion and the end state must remain readable.
- Existing environment gaps (not faults): eloshapes data artifact, build:tauri gate, physical plotly remnants pending clean install.
- Apart from the above, this session's outputs have no other workspace impact; no git write operations were performed at any point.
