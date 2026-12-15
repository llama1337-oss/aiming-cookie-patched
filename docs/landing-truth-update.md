# Landing Page Ground-Truth Messaging Update Checklist

> **Created 2026-08-31 · Status: pending execution (awaiting sign-off on whether to keep the hero video + new version number)**
> Basis: data pipeline migration — CV video image recognition → engine-level ground-truth telemetry (target position/view angle/size/spawn and death are in-game internal ground truth; measured median kill-click angular error 0.2-0.5°; full scenario coverage).
> All line numbers refer to `design/opendesign-landing/index.html`; `aiming-cookie-landing.html` is a byte-level mirror, **all changes must be synced across both files** (PROGRESS convention).

## 1. Must change on release day (otherwise inaccurate/broken links)

| # | Location | Current state | Change |
|---|---|---|---|
| 1 | L638 (one occurrence in each file) | Download link points to `Aiming.Cookie_0.1.11_x64-setup.exe` | Switch to the new version number + R2 upload; this is the only version number maintenance point on the whole site |
| 2 | **L757 entire hero Coach dialogue** | Old CV-era self-admission: "All 6 fixed balls can be reliably detected in the video... but it can't answer 'how far the crosshair is off the target center' — the evidence layer of relative error to target center is unavailable" | The most glaringly outdated sentence on the page. Rewrite with ground-truth messaging: flip the former "unavailable" into a selling point (true angular error from crosshair to target, median 0.2-0.5°, per-shot attribution) |
| 3 | L779 caption | "Commentary from a real analysis:10 dialogue" anchors to an old CV analysis artifact | Replace together with the L747-765 dialogue material; use a new real analysis or remove the number anchoring |
| 4 | L7 / L21 / L606 (meta description / og:description / JSON-LD) | Closed enumeration of the three data sources "Raw Input + screen recording + KovaaK Stats/Performance" | Update to messaging that includes engine ground truth; changing on release day can trigger an SEO recrawl and prevent search engines from caching the old wording |
| 5 | L636 hero lead, L827 capture list | Same three-source enumeration | Unify messaging as above |

Also: the "Data source" row in the L800-802 comparison table, and the `✓/−Video/Raw` badges and "multi-source mode" (L886) in the L856-952 capture mock — the old "multi-source availability" semantics (three-tier degradation on missing sources) change with the data source migration; for the release version at least verify nothing is inaccurate, the redesign can be deferred.

## 2. Keep or drop hero-demo.mp4 (awaiting sign-off from Diandian)

- The video is 60s/1080p60 and records **the real process of the old CV-version analysis of run 54020 (1wall 6targets small)**; the dialogue cards at page L751/758/765 carry `data-ms` timeline seeklinks pointing to moments in the video — **video + dialogue + seeklinks form one atomic unit; you can't change just one side**.
- Option A (recommended): **re-record** with the ground-truth stable version (brief L160 already stipulates "re-record with the stable version before official release"); redo L757/779 copy + all seeklinks in sync.
- Option B (if out of time): keep the video, but rewrite the entire L747-765 dialogue with messaging that doesn't rely on on-screen detection, remove the analysis number anchoring from the caption; and confirm the video contains no close-up process footage like "Video analysis in progress: identifying targets frame by frame".
- The video duration data (`data-duration="60"`, seek max) matches the current video; keeping the re-recording at 60s minimizes changes to player parameters.

## 3. Messaging upgrades that can be done gradually (not inaccurate, just weaker)

1. Brand storyline: "first-hand raw data" → "**engine-level ground-truth telemetry**" ("first-hand" is still true, demoted to a secondary attribute). Landing points: L636, L787-788 comparison block title/lead, L1063 Coach pillar.
2. Comparison table (L800-814): add engine ground truth to the "Data source" row; upgrade "Conclusion granularity" from "precise down to every deceleration, every trajectory segment" to "**precise down to every shot + true reaction time + off-screen targets**"; optionally add an "estimate vs ground truth" dimension row.
3. L831 coverage row: upgrade from listing four families to "**full scenario coverage, no detection failures**" — turning a CV weakness into a strength.
4. L1026-1044 metrics table: add rows for target-side ground-truth metrics (angular error/true reaction time/per-shot attribution), and expand the L1047 theory-source row accordingly.
5. L663-696 session sidebar mock summaries: replace with real post-ground-truth samples (may include per-shot/angular-error information).
6. **Write back to `docs/landing-brief.md`** (L18/L36-37 definition of the "data precision" advantage line) — it is the content contract for external copy; if not changed it will keep producing the old messaging.
7. Archive `aiming-cookie-landing-alt.html` (old 08-19 alternative) or mark it deprecated to avoid misuse.

## 4. Explicitly unchanged

H1 (L635), the entire "Scores lie" block (L966-1008), the existing four kinematic metric rows, the Coach personal-trainer/peripherals pillars, "Coach requires your own LLM provider", "**Your data stays on your computer**" (telemetry is likewise read locally and stored locally, so the promise holds; reconfirm the wording once before release), footer, CSS/JS, robots/sitemap/favicon/brand-spec.

## 5. Maintenance notes

- Byte-identical double files are a hard convention (verify with `cmp` after changes).
- The version number exists only at L638 in these two files, with no script auto-syncing; there is no changelog block — if this major version wants to publicly show the "data source upgrade", temporarily add an update note line near the hero CTA (the current page structure has no slot for it).
- Suggested execution order: merge with the release runbook (real-machine testing → commit → this checklist + video decision → packaging → R2 → landing page double files → CF Pages).
