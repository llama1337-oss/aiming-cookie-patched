# Frontend Parity Project · Consolidated Digest of Twelve Research Tracks

> **Status: evidence reference material (2026-08-27).** This document condenses the core conclusions of twelve read-only research tracks for later refinement and citation; it does not constitute a product or implementation contract. Companion master plan: [`handoff-frontend-parity-2026-08-27.md`](archive/history/handoff-frontend-parity-2026-08-27.md) (archived). The full original reports are stored in the 2026-08-27 main session transcript; this document is a processed version.

---

## 1. Presenting the tool-call process in the conversation stream

**In one sentence**: The backend already sends thinking_text, tool durations, and argument/result previews, but the frontend only consumed the text — tier A has landed accordingly.
**Core findings**: Open WebUI's "Thinking... → Thought for N seconds" copy state machine + a shimmer single-line status is the most universal paradigm; assistant-ui's "once the user toggles manually, automation permanently yields" solves auto-expand/collapse fighting for control; Zed #33401 is the cautionary example of default fully-expanded spiraling out of control; Cline aggregates consecutive tools into a count row.
**Red line**: Looping animations must be disabled under reduced-motion while keeping the final state readable (backfill the text color when shimmer is off).

## 2. Provider integration and setup wizard

**In one sentence**: The industry benchmark is Raycast's "verify before save" — Save is unlocked only after Verify passes; a dry-run endpoint has been implemented accordingly (see Batch E).
**Key points**: LobeChat's inline three-state copy "Connectivity check · Check passed" beats Toast (a single-instance Toast gets overwritten); Cursor's "upfront notice of feature degradation" is used to flag capability differences when a custom provider is selected; failure recovery goes through an inline result area rather than a green dot; in-progress verification must be cancelable and leavable (Cursor's verify hang is a famous incident).
**Needs a separate contract item**: Nothing outstanding (dry-run has landed); revisit if catalog bypass-cache is wanted in the future.

## 3. Session sidebar and history list

**In one sentence**: Time-group headers are a feature ChatGPT users won back through protest (after removal, users collectively demanded it be restored); our grouping CSS classes already existed but were never wired up — this has landed in the sidebar batch.
**Key points**: Consolidate hover actions into a single ⋯ menu + delete confirmation + undoable archive (two-step delete confirmation is done; menu-ification/archive entry can come later); inline rename = in-place input + Enter/Esc; the quiet visual language for current highlight and "analysis running within the session" (a pulsing data-active dot in addition to data-current) is not yet done and can be included later; the always-visible metadata trio = title + one-line preview + relative time.
**Anti-patterns**: Destructive actions without confirmation and no way back; archived items buried deep in settings; Cmd/Ctrl+click used as multi-select.

## 4. Video review pane (see video-pane-revamp-brief.md for details)

**In one sentence**: The industry-standard usage of the review trio has been codified in the brief: frame stepping with `,/.` + Shift for coarse steps, playback speed cycling 0.25/0.5/1, AB loop as a zero-confirmation three-state cycle on the same key, seek-and-pause semantics, and marker `{timeMs,type,label}` quadruple + dual color/shape channels.
**Key points**: While a loop is active there must be a persistently visible color band and corner badge, otherwise users think the player is broken; clicking an evidence anchor should pause on the frame rather than keep playing; to prevent overlap of dense markers, use YouTube's chapter-gap method or aggregated cluster pins; @time bidirectional jumping needs arrival feedback and a lingering highlight at the source.

## 5. Training data presentation

**In one sentence**: At the scale of a fixed desktop width + a few dozen points, the hand-written native SVG approach was confirmed as optimal, and introducing a charting library is a net negative; the entire plotly bundle was also found to be a dead dependency (removed).
**Key points**: Metric card three tiers = big number + period-over-period delta + one-sentence rule explanation (WHOOP recovery card paradigm, whose color-scale thresholds are fixed and public); inline mini bar trend strip (Strava weekly bar chart style, pure SVG rect×N, a ~30-line component); Leetify's five-tier percentile vocabulary is isomorphic to our deterministic_rule architecture and can map directly to tier badges; Hevy-style multi-definition PRs (highest score/fastest RT/highest hit rate in separate columns) suit the scenario history page.
**Red lines**: Never mix units into a composite "overall score" curve; empty charts must always give a reason + next step, never filled with sample data; adding a chart for every metric = a failure of restraint.

## 6. Background tasks and completion notifications

**In one sentence**: Three-channel confidence thresholds — in-app is always available; escalate to toast/badge only when "the user can't see Coach"; system notifications are reserved for ≥90s tasks and, involving Tauri/Rust, need a separate contract (tauri-plugin-notification has no click callback).
**Key points**: Completion events that occur while the user is away are aggregated into one expandable summary "N analyses completed while you were away" (Devin checkpoint compression approach), never replayed one by one; queue visualization uses positional wording "Position i/N · about X seconds left" instead of a bare breathing dot; task-level failure entry = the failed analysis chip turns red with retry (the `analysis.retry` contract already exists, pure frontend); deep-link consumption mimics `handledVideoEventsRef` with idempotent dedupe by eventKey.
**Red lines**: Requesting system notification permission at launch (must be at the moment of value of the first long task); pure toast carrying important final states; adding a new top-level "task center" page violates the frozen IA; faking a live stream on return.

## 7. Keyboard-first and command palette

**In one sentence**: Under Chinese IME environments, abandon Linear-style global letter keys/chords in favor of a two-layer structure = modifier-key combos globally safe + single keys within an explicit scope (Zed predicate approach).
**12-keybinding draft**: ⌘K palette / ⌘N new session / ⌘E video toggle / ⌘1/2/3 layout tiers / ⌘, settings / ⌘F focus search / ⌘[ ] previous/next session / ↑↓ list (only with rail focus) / ? cheat-sheet overlay.
**Three iron rules**: ① The first statement of the global handler lets `event.isComposing || keyCode===229` pass through; ② when the target is an input-type element, short-circuit everything except pure combo keys; ③ no unmodified letter global hotkeys.
**15 entries in the palette**, admission = high daily frequency × no shorter path × not one-click reachable in the UI × not irreversible; MRU pinned to top, but once filtering starts hand back to fuzzy scores (Obsidian behavior); commands with side effects get a confirmation step (Raycast → expand into form mode).
**Selection**: cmdk@1.1.1 (gzip≈15KB, Radix a11y foundation) beats a hand-written 200-300 lines; no virtualization needed (list <100). The rail's roving tabindex can copy the already-validated primitives Tabs pattern; focus-visible should be consolidated into a `--focus-ring`-style token (the hand-written one in rail is a budding debt).

## 8. Conversation pane layout diagnosis (fixing "looks weird")

**Three high-severity lesions**: ① `.task6-messages` grows top-anchored + the input box is independently pinned to the bottom = a big hole in the middle (ChatGPT/Claude are both bottom-anchored; solved with a margin-top:auto spacer); ② header + training card + discussion-bar, three layers ≈130px permanently pressing on the top; ③ assistant line length of 57–75 CJK characters/line far exceeds the CJK comfort zone of 30–40 (content width should converge to ~720px/em-based measure), while the user bubble is capped at min(36em,92%) — one short, one strong, asymmetric.
**Medium severity**: `.task6-coach-panel` width uses 72vw, which gets compressed when the video panel opens, leaving the composer textarea only ~180px (switch to %/clamp on the parent container); four same-color chrome bands with no hairline/fade separation; the user bubble's 6px radius "half bubble" is uncanny (raise to ≥16px, pill direction).
**Falsification record**: The four sections are not nested cards but borderless same-color bands — the root cause is overly flat hierarchy, not excessive nesting; after comparing four ways of housing the training card, the recommendation is to merge its collapsed state into the header row as a single chip.
**Top 5 redirections** all have the involved selectors and file scope annotated (bottom anchor + hero / header slimming / line-length convergence / unify bubble and chip radii, merging sm4 into md6, menu item = outer R − pad / split the model menu out of the composer tool row and remove padding-right:196px).

## 9. Visual craft system

**Measured bug list (material for the craft hygiene batch)**: Drawer `data-side="left"` anchored to inline-end, a copy-paste misalignment (left drawer opens on the right); Toast tone prop has zero CSS backing = the API lies; IconButton has no :hover and a hit area of 32<40; Dialog __close is a re-invented bare button + backdrop styles defined twice in theme.css, bound to drift; session-rail__new re-invents primary and even hand-copies the hover formula (the formula has already drifted in two places).
**How to fill the gaps**: Button data-busy occupies the original icon slot to prevent shifting + aria-busy; disabled state follows the opacity:1 solid-gray school (Field input opacity:.55 contradicts it and is pending removal); Tabs nested radius violation r4 should be r2.
**Six token gaps** (light/dark values ready): --ring-color(#c83d00/#ff8a5c), --overlay-scrim, --divider-strong, --state-hover(M3 8%), --state-pressed(12%), --shadow-menu.
**Ten craft rules** in brief: busy placeholder prevents shifting; nested radius inner R = outer R − spacing; three-tier divider decision tree (structural line hairline / emphasis boundary divider-strong / content grouping uses whitespace or recessed background, never draw a line); hover/pressed use a semi-transparent state-layer overlay, forbidden to define private background color names; the overlay family shares --duration-surface±50ms with the same easing family, and only positional ones use --ease-drawer; icons on a 16px grid with ≥36px hit area; before adding a new looping animation, first ask whether a one-time enter can replace it.
**Red lines**: rehype-raw rendering model HTML = XSS; manual Pangu spacing has been superseded by the text-autospace baseline.

## 10. Rich text rendering and Chinese typography

**Major finding**: `turn.ts normalizeUserFacingText` strips ordered list numbers along with everything else — the natural list/table shape of training plans is permanently destroyed on the display side. The JSONL stores the model's raw output, so the correct evolution = change normalization from "deleting characters" to "whitelist passthrough" (list/table/bold/@time), with zero migration for historical messages.
**Controlled subset**: Enable GFM tables (≤5 columns + horizontal scroll container + tabular-nums for numeric columns) / ordered and unordered lists / inline bold (font-weight 600); keep stripping H1–H6, code blocks (eliminating the fence streaming trap), blockquotes/Mermaid/images/HTML.
**Streaming fault-tolerance choice D**: A self-built restricted parser, a ~200-line tail state machine; streamdown rejected because it forces a Tailwind v4/shadcn OKLCH token contract; option B's react-markdown pitfall of swallowing text on unclosed fences is thereby avoided.
**Citation fusion**: @time chip three states (linked and clickable + hover shows scenario and neighboring events / deep-read fallback clickable / otherwise static gray); the evidence bar is derived from presentationCache only when the answer actually contains analysis:N (preventing ads inserted into small talk); bidirectional hover highlighting chip↔timeline tick; >20 lines/>1500 characters gets promoted out of the body to protect two-column width (Claude Artifacts threshold philosophy applied in reverse).
**Ten Chinese typography acceptance criteria**: line height 1.75±0.10; native text-autospace for mixed scripts (no JS-inserted spaces); curly quotes; two font weights 400/600 (YaHei intermediate weights blur on Win) with Source Han Sans SC fallback; tabular-nums; no break-all for CJK, use overflow-wrap:anywhere; chat column max ~42em; no faux italics; leave pinyin spacing to CSS; keep the system font stack.

## 11. Input box orchestration

**Top confirmed anti-pattern in the current state**: during a run, send() silently returns = the keystroke vanishes into thin air. The fix is backed by a native engine contract (pi AgentLane steer/followUp/nextRun + QueueMode, which the frontend does not consume at all).
**Recommended form** (consistent across three sources: Cline QueuedPrompts/LibreChat DuringRunSendButton/Cherry Dock): sending during a run → visible queue chips (96-character truncated preview, per-item cancel, float up to steer immediately, backfill for editing); during a run the send button becomes a dropdown with four actions steer/queue/interrupt-steer/interrupt. **Every queued item must be visible, editable and deletable** (lesson from Cline #12226 lost messages).
**Other items**: edit-and-resend adopts the truncation approach, compatible with the single-line JsonlSession (a fork tree would need a branch_id field + awareness across all components, a disproportionate cost); the @ mention skeleton follows LibreChat's Mention component (trigger character listener/↑↓Enter/Esc/tokenize on selection to prevent re-triggering; natural reference targets are analysis:N/scenario names); drafts use a three-level persistence key sessionId|PENDING_CONVO|NEW_CONVO + 300–500ms debounce persisted to localStorage, with a suffix for multiple panes; ↑ scrolls back through send history (an in-memory sent array suffices); the model selector stays usable during a run (takes effect on the next turn) rather than being disabled by association.
**The existing IME guard is correct**; do not break it in the new dropdown (isComposing+229).

## 12. Windows installer branding (Tauri v2 NSIS)

**Draft of key settings** (tauri.conf.json bundle.windows.nsis): `languages:["SimpChinese","English"]` (English as a fallback to prevent garbled fallback of Chinese on EN systems; **must be the NSIS name, not zh-Hans**) + displayLanguageSelector:false; headerImage **150×57**/sidebarImage **164×314** (it governs both the welcome and finish pages; blurriness when scaled at >100% DPI is a limitation of the MUI2 mechanism, so do not draw important text into the bitmap); installerIcon/uninstallerIcon point to the full icon.ico; bundle-level publisher/copyright/homepage (goes into the ARP Publisher column and the LegalCopyright version resource; shortDescription does not surface in Windows).
**Icon pipeline**: the current icon.ico at 24KB is suspected of missing the higher layers — run `npx @tauri-apps/cli icon` with a ≥1024px source image to produce the full set (the ico contains 16/24/32/48/64/128/256 layers, which are not automatically generated from a single PNG; Microsoft's minimum set is 16/24/32/48/256).
**Polishing channel**: customLanguageFiles overrides the awkward phrases among SimpChinese's 27 strings (downgrade warnings, etc.); after upgrading Tauri, diff for newly added LangString keys to prevent falling back to English; the uninstaller language reads a remembered value from the registry, which must be cleared when testing.
**Tiered wish list**: low = the above configuration + startMenuFolder; medium = installerHooks POSTINSTALL writes a first-launch marker to pair with OnboardingFlow pass-through (there is no official installer → app parameter contract); high = fully take over the template with a dark nsDialogs wizard — upstream installer.nsi changes almost every version, so a fork is fragile to upgrade and not recommended.
**Distribution context conclusions**: keep currentUser to avoid UAC; unsigned direct links will always trigger SmartScreen warnings and reputation resets per version — prepare an illustrated "Run anyway" guide before launch, and file the certificate project under ROADMAP; Webview2 downloadBootstrapper default is sufficient (offlineInstaller +127MB).
**Common traits of brand references** (QQ NT/NetEase Cloud Music): brand color fills the sidebar of the welcome and finish pages, colloquial Chinese, no UAC, "run" checkbox checked by default, pixel-consistent full icon set.

---

*Note on research obstacles: the missing official documentation for ChatGPT's in-run queue and the unexpanded entry points of Cursor's new docs have both been marked with confidence levels in the original text; all other key claims are backed by official documentation/source-level evidence.*
