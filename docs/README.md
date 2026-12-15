# Aiming Cookie Documentation Entry Point

This page is the navigation for active documents; it is not a source of truth for the product or implementation. First determine which category a question belongs to, then read the corresponding primary-responsibility document; do not scan all of `docs/` or `archive/` by default.

## Primary-Responsibility Sources of Truth

| Question to answer | Primary-responsibility source of truth | Not responsible for |
|---|---|---|
| Why the product exists, who it is for, product form, phase scope and non-goals | [`PRD.md`](PRD.md) | Current implementation status, code details, work log |
| System boundaries, data ownership, dependency direction, stable contracts and security boundaries | [`ARCHITECTURE.md`](ARCHITECTURE.md) | Product trade-offs, current completion level, date scheduling |
| What the code actually has right now | Current code, tests and real run results | What the product "should be" |
| What to do next, in what order, and when it can be released | [`ROADMAP.md`](ROADMAP.md) | Detailed log of completed work |
| Recent completions, current blockers, verification results and handoffs | [`PROGRESS.md`](PROGRESS.md) | Long-term product or architecture contracts |
| Desktop product skeleton, information architecture and interaction relationships | [`frontend-uiux-design.md`](frontend-uiux-design.md) | Visual tokens, code implementation, pricing rules |
| Visual direction and semantic design language | [`../DESIGN-cursor.md`](../DESIGN-cursor.md) | Page IA, component code, current implementation status |
| How tokens, themes and components are implemented and reviewed | [`design-system.md`](design-system.md) + current frontend implementation | Product scope and visual direction |
| Installation, startup, testing and code entry points | [`DEVELOPMENT.md`](DEVELOPMENT.md) | Product decisions, progress and release commitments |
| Which changes must pass which tests at which point; full-journey acceptance checklist before release | [`testing-tiers.md`](testing-tiers.md) | Test command details, Go/No-Go conclusions, verification log |
| Standard process for packaging, local installation, release and update channels | [`RELEASE.md`](RELEASE.md) | Test thresholds and acceptance checklist (see testing-tiers), release commitments (see PROGRESS) |
| External telemetry (KovaaK's memory-reading pipeline) import contract and how to enable it | [`EXTERNAL_TELEMETRY_IMPORT.md`](EXTERNAL_TELEMETRY_IMPORT.md) | KovaaKRun main-path behavior, analysis-side metric definitions |

Core principle: **Upstream documents define "what it should be"; code, tests and run results define "what it actually is now."** When the two disagree, record the implementation gap; do not let either side silently override the other.

> The 2026-08-13 architecture rewrite (SQLite → JSON files, Coach connecting directly to the sidecar) is complete. [`ARCHITECTURE.md`](ARCHITECTURE.md) is authoritative for stable system contracts; the authorization and plan from that time have been archived as [`archive/completed/plans/2026-08-13-architecture-rewrite.md`](archive/completed/plans/2026-08-13-architecture-rewrite.md).

## Reading by Task

- Product questions: `PRD.md`; when delivery order is involved, also read `ROADMAP.md` and `PROGRESS.md`.
- Architecture or data contracts: relevant sections of `PRD.md` + `ARCHITECTURE.md`, then check against code and tests.
- Frontend product design: `PRD.md` + `frontend-uiux-design.md`; when visuals are involved, also read `DESIGN-cursor.md` and `design-system.md`.
- The retired OpenDesign desktop handoff record is at [`archive/retired/opendesign-desktop-handoff.md`](archive/retired/opendesign-desktop-handoff.md); it only preserves historical design decisions and does not constitute a basis for the current product or implementation.
- Development and verification: `DEVELOPMENT.md`, then go into the relevant code directory.
- The full-worktree contract remediation is complete; for scope, per-Task acceptance and the final matrix, see [`archive/completed/plans/2026-07-30-full-worktree-contract-remediation-v1.md`](archive/completed/plans/2026-07-30-full-worktree-contract-remediation-v1.md). Real-world field and release Gates are not closed just because automation passes.
- The 2026-08-12 Coach architecture handoff draft has been archived to [`archive/history/2026-08-12-coach-architecture-handoff.md`](archive/history/2026-08-12-coach-architecture-handoff.md); `DEVELOPMENT.md` is authoritative for the current E2E startup flow, and `PROGRESS.md` is authoritative for the current verification status.
- Coach Skills architecture: the three skill types (guidance/execution/teaching), the Route A state-management decision, the system prompt update direction and the `teaching_session.update` command design are in [`skills-design.md`](skills-design.md).
- The internal implementation of automatic Run finalization is complete; for scope and verification evidence, see completed [`archive/completed/plans/2026-07-19-automatic-run-finalization-v1.md`](archive/completed/plans/2026-07-19-automatic-run-finalization-v1.md). AMD/Intel physical hardware remains maintained by the Roadmap as an external release Gate.
- Implementation evidence for Coach proactive guided training (TeachingSession) is in [`archive/completed/plans/2026-07-27-coach-teaching-session-v1.md`](archive/completed/plans/2026-07-27-coach-teaching-session-v1.md); further work proceeds per the current tasks.
- Completed implementation evidence for Viscose S2 is in [`archive/completed/plans/2026-07-29-viscose-s2-sync-coach-progression-v1.md`](archive/completed/plans/2026-07-29-viscose-s2-sync-coach-progression-v1.md).
- Implementation evidence for the locally connected KovaaK account and Coach lookup is in [`archive/completed/plans/2026-07-30-kovaak-connected-account-and-coach-lookup-v1.md`](archive/completed/plans/2026-07-30-kovaak-connected-account-and-coach-lookup-v1.md).
- Implementation evidence for Analysis deletion/restoration is in completed [`archive/completed/plans/2026-07-16-analysis-deletion-reconciliation.md`](archive/completed/plans/2026-07-16-analysis-deletion-reconciliation.md).
- Historical design contracts and implementation plans have been archived to [`archive/superpowers/`](archive/superpowers/) for traceability reference only; they do not constitute current development constraints.
- Four research/review artifacts from 2026-08-16 have been archived to [`archive/history/`](archive/history/): knowledge base consistency audit [`knowledge-consistency-audit-2026-08-16.md`](archive/history/knowledge-consistency-audit-2026-08-16.md), static CV GitHub survey [`static-cv-github-survey-2026-08-16.md`](archive/history/static-cv-github-survey-2026-08-16.md), static CV pipeline proposal [`static-cv-pipeline-proposal-2026-08-16.md`](archive/history/static-cv-pipeline-proposal-2026-08-16.md), x76 wiki knowledge review [`x76-wiki-knowledge-review-2026-08-16.md`](archive/history/x76-wiki-knowledge-review-2026-08-16.md). Two of them use registry v7 as the baseline (which at the time existed only on an unmerged feat branch); they are for traceability and citation only and do not constitute current product or implementation contracts. The x76 wiki scrape snapshot was not committed to the repository.
- Windows Desktop pre-frontend Gates: implementation evidence for Steam multi-library KovaaK bounded discovery and launch-token descendant isolation is in completed [`archive/completed/plans/2026-07-16-windows-desktop-prefrontend-gates.md`](archive/completed/plans/2026-07-16-windows-desktop-prefrontend-gates.md).

## Topical Materials

The following documents provide theory, prescriptions, deployment or evaluation evidence, but cannot in turn determine product scope, architecture contracts or work status:

- [`aim-kinematics-research.md`](aim-kinematics-research.md): kinematics research;
- [`coach-theory-foundation.md`](coach-theory-foundation.md): Coach theoretical foundation;
- [`coach-community-frontier.md`](coach-community-frontier.md): community practice observations;
- [`coach-prescription-manual.md`](coach-prescription-manual.md): prescription rules explanation;
- [`deployment-guide.md`](deployment-guide.md): 2026-07-10 deployment candidate research snapshot; before use, it must be re-verified and pass the relevant tests and release Gate;
- [`landing-brief.md`](landing-brief.md): content-only brief for the landing page (2026-08-19 draft); visuals are left to Open Design's free interpretation;
- [`landing-truth-update.md`](landing-truth-update.md): landing page truthfulness wording update checklist (2026-08-31, pending execution: about 10 grade-A inaccuracies, decision on keeping or removing the hero video, messaging upgrade direction; part of the release runbook);
- [`marketing/`](marketing/): Bilibili promotional video script trio — final voiceover v3 (in active use: baseline = Diandian's 08-31 read-through, including the Plan D 15-second hook and the five-flash list; **reword the Section 2 pipeline sentence once the telemetry upgrade is settled**), the Gemini original draft, and the trimmed comparison draft (the latter two for traceability only); signed-off decisions for HyperFrames motion production, real-machine calibration facts, official template references and the start-up order for the next session are in [`marketing/hyperframes-bilibili-hook-handoff-2026-09-03.md`](marketing/hyperframes-bilibili-hook-handoff-2026-09-03.md); the handoff prompt for OpenDesign to take over production directly (including this round's video-mechanism pitfalls, asset paths, and a choice between two implementation paths) is in [`marketing/opendesign-hyperframes-handoff.md`](marketing/opendesign-hyperframes-handoff.md); the official Google SEO best-practice checklist for each site and health-check snapshots of the three sites (measured as of 2026-09-07) are in [`marketing/seo-checklist.md`](marketing/seo-checklist.md). The two-dimensional shooting asset list (the main body locates context by voiceover section, the end groups by camera-position shooting batch, including items already covered by Mock and the v0.1.14 recording conventions) is in [`marketing/bilibili-video-shotlist.md`](marketing/bilibili-video-shotlist.md).
- [`video-pane-revamp-brief.md`](video-pane-revamp-brief.md): proposal to upgrade the video pane review experience (2026-08-27 draft: P0 frame-by-frame / three-speed playback / @time pause, P1 events on the timeline, P2 signal-segment AB loop and color-band spec); contains four decision points pending sign-off, not approved for implementation;
- [`handoff-frontend-parity-2026-08-27.md`](archive/history/handoff-frontend-parity-2026-08-27.md): master handoff for the frontend parity effort (**archived to archive/history**: its "six batches of uncommitted changes" have all been committed and shipped with v0.1.13/v0.1.14; for traceability only, no longer reflects the current working tree);
- [`frontend-parity-research-digests.md`](frontend-parity-research-digests.md): consolidated digest of twelve research tracks (conversation flow / Provider integration / sidebar / video pane / training data / task notifications / keyboard panel / layout diagnostics / visual craft / rich-text typography / input box composition / installer branding); for citation only, does not constitute a contract;
- [`quote-feature-research.md`](quote-feature-research.md): implementation research for Coach quote-reply (select text to quote into the input box) (2026-08-27 draft, for sign-off, not an implementation contract; the feature itself had already shipped earlier, and v0.1.12 fixed its popover offset);
- [`pro-benchmark-smoke-plan.md`](pro-benchmark-smoke-plan.md): pro benchmark CV smoke test verification plan (committed 2026-08-27, status pending execution: before launching the "pro benchmark offline extraction tool" project, use real pro recordings to quantify the accuracy limits of the calibration-free CV pipeline);
- [`../sdk/knowledge-pack/SPEC.md`](../sdk/knowledge-pack/SPEC.md): delivery entry point for the third-party knowledge pack SDK (SPEC: pack format, import validation, profile-switching semantics; includes templates and validator CLI instructions); stable contracts for knowledge pack profile switching, full-library replacement and vocabulary freezing are in [`ARCHITECTURE.md`](ARCHITECTURE.md) §4.5, and product semantics are in the 2026-09-20 entry of the [`PRD.md`](PRD.md) decision log;
- [`../affiliate-worker/README.md`](../affiliate-worker/README.md): API, deployment and smoke test entry point for the transparent affiliate link-conversion Worker (Cloudflare Workers, deployed at `affiliate.example.invalid`, Taobao Affiliate/Pinduoduo link conversion, keys stored only in Worker Secrets); consumed by Coach `purchase_links.lookup` via `affiliate-native.ts`;
- `superpowers/assessments/`: historical evaluation evidence and decision inputs, for traceability only.

## Archive Boundaries

[`archive/`](archive/) stores completed, blocked, frozen, retired, review and history materials. Archives are for traceability only; archived specs/plans must not be treated as current contracts without verification. `archive/superpowers/` stores archived design contracts (specs), implementation plans (plans) and evaluation materials (assessments).

Root-directory drafts, mockups, Stitch, HTML and `.firecrawl/` capture results are all reference materials by default. To promote them to a source of truth, the conclusions must first be written into the corresponding active primary-responsibility document.
