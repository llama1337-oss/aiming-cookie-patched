# Aiming Cookie Landing Page Content Brief (Draft)

**Created 2026-08-19 · Status: draft, pending review by Diandian**
**This brief defines only content and information architecture. Visuals (style, layout, color palette, typography, prohibitions) are left entirely to Open Design's free creative judgment; this document provides no visual requirements.**

## Goals and Audience

- **Audience**: Primarily mainland China; serious KovaaK's players who want objective diagnosis based on their real training input.
- **Goal**: Explain "what this is" within 5 seconds, then drive downloads.
- **One-line positioning**: Physics + kinematics-based KovaaK's aim diagnosis + AI Coach (desktop app, free).

## Page-Wide Throughline

**"Scores lie" → we let you perceive your own progress and improvement more truthfully and keenly.**

The page-wide argument unfolds along three advantage lines (relative to human coaches / community coaches):

1. **Data precision**: first-hand raw data vs guessing from recordings
2. **Knowledge density**: fragmented community knowledge integrated into a system and mapped to your data vs fragments of personal experience
3. **Relationship form**: an infinitely patient personal trainer vs limited paid lesson hours + social pressure

## Content Blocks

### 1. Hero

- Throughline: scores lie. Copy candidates:
  - A: "Scores lie. Data doesn't."
  - B: "Your progress is invisible to your score."
  - C: "Don't let your score define your aim."
- Subcopy direction: first-hand data + AI Coach, free.
- CTA: Download for Windows.

### 2. Comparison: Watching Recordings vs First-Hand Data

- The usual approach of community coaches: the player sends a training recording, and the coach analyzes the behavior in it based on experience.
- Our approach: read first-hand raw data — mouse input data (Raw Input) + screen recording + KovaaK Stats/Performance.
- Core message: analysis from first-hand raw data is an order of magnitude more precise than analysis from video alone.

### 3. Effortless Capture

- Automatic background capture: mouse input data + screen recording + KovaaK's built-in Stats/Perf; zero user action — after training, switch back to the app and view the results directly.
- KovaaK's itself lacks screen recording / replay features, so we fill that gap along the way.
- Coverage (can be mentioned in one sentence): static/dynamic clicking, continuous tracking, target switching.

### 4. Core Block: Scores Lie + Long-Term Training Loop (Merged)

The single most memorable block on the page, conveying two layers:

1. **Score and ability are two different things**: scores correlate strongly with your form on the day; ability metrics are relatively independent.
   - Scenario A: score hasn't gone up, but ability metrics are improving — you really are improving; the score just doesn't show it.
   - Scenario B: a peak-form day sends your score soaring, but your ability hasn't changed — form is not ability.
2. **Long-term training loop**: analysis → training plan → retest → visible progress. Community coaching is a one-off service (pay for one lesson, review one VOD); we are always there.

Core message of the block: **we let you perceive your own progress and improvement more truthfully and keenly** (retests look at ability metrics, not scores).

### 5. Metrics and Science

- Fair kinematic metrics: decel_frac / SPARC / linearity / throughput, etc.; academic anchors (Balasubramanian 2012 / Fitts / Novak 2002).
- Hand health tagline strip (standalone section): "Others only care whether your clicks are accurate. We also care whether your hand hurts."

### 6. Three Pillars of Coach

1. **Systematized knowledge**: fragmented community aim documents / tutorial videos scattered across China and abroad → integrated into a systematic framework and mapped to your first-hand data.
2. **Peripheral experience**: peripheral and mouse selection advice, drawn from the selection experience of peripheral bloggers (attribution wording: peripheral bloggers).
3. **Personal trainer**: zero pressure — it won't mock your low scores, let alone tell you to give up; patiently explains aim concepts in plain language; no time-cost accounting, its time belongs to you alone; holds nothing back, and encourages you.
   - Punchline candidate: "Here, being bad isn't the problem. Not practicing is."

### 7. Demo

- A video demo of Coach explaining a real run; must include subtitles / text steps.
- **Asset dependency**: requires a screen recording of real training + Coach explanation (source to be confirmed, unresolved).

### 8. Download and Closing

- Free product; Windows desktop app.
- One-line notice: Coach requires you to bring your own LLM provider (the product is free; model costs are a matter between the user and their chosen provider) — omitting this causes a post-install expectation gap.

## Copy Wording Constraints

- **Free and open source**: the product is free, and the repository is open-sourced under GPL-3.0 (the GitHub link may appear on the landing page; decided 2026-09-15).
- **Peripheral advice is only described as "experience-based advice"**: no store, purchase recommendations or affiliates (commercial relationships are for a later phase).
- **No standalone trust block**; if a fallback is needed, at most one line in the download area: "Your data stays on your computer" (pending Diandian's decision).
- Do not write "Powered by XXX"-style specific model brands — users choose their own Provider.

## Open Items

| # | Item | Status |
|---|---|---|
| 1 | Demo screen recording assets | Unresolved, biggest dependency; see recording checklist below |
| 2 | Peripheral blogger attribution (blogger name / no attribution) | Pending Diandian's decision |
| 3 | Launch timing and download entry (beta period / official release) | Pending Diandian's decision |
| 4 | ~~PRD wording update: free, not open source for now~~ Decided: released as open source under GPL-3.0 (2026-09-15) | Resolved |
| 5 | Language: Chinese as the default (internationalization is long-term) | Pending Diandian's decision |
| 6 | Whether to keep the one-line "Your data stays on your computer" fallback in the download area | Pending Diandian's decision |

## Initial Prompt for OpenDesign

OpenDesign runs locally and can read repository paths directly. Send it the following as the initial instruction:

```text
Task: Design a marketing landing page for Aiming Cookie (KovaaK's aim diagnosis + AI Coach, Windows desktop app, free).
Content requirements follow docs/landing-brief.md in the local repository — cover each of its 8 content blocks and the page-wide throughline
"Scores lie → perceive progress and improvement more truthfully and keenly"; do not add or remove product claims on your own.

Local read paths (read as needed; do not scan the whole repository):
- docs/landing-brief.md: this brief, the content contract;
- DESIGN-cursor.md: brand character reference;
- webapp/frontend/app/: current real frontend page implementation;
- webapp/frontend/ui/tokens.ts: current token implementation;
- docs/design-system.md: token / component governance;
- docs/frontend-uiux-design.md: desktop product skeleton (to understand the app's character; do not copy the desktop layout);
- Real UI screenshots (paths provided separately): the actual rendered result of the current UI.

Audience and goal: serious KovaaK's players, primarily in mainland China. Explain "what this is" within 5 seconds, then drive downloads of the Windows version.

Viewing the real UI: if you can start the local dev environment (see docs/DEVELOPMENT.md) and browse the running app,
you may view the current real pages directly; otherwise rely on screenshots (screenshots will be provided separately).

Style reference: read DESIGN-cursor.md in the local repository as the brand character reference — warm neutral paper surfaces, editorial feel, precise restraint,
orange as the only high-voltage action color and kept scarce, Outfit / Inter / JetBrains Mono font families. The landing page is a marketing surface;
its layout scale can be larger and more expressive than the desktop product, but the brand character must carry over — do not make it a generic SaaS template.

Working copy: use Simplified Chinese for the first round, to make it easier to review information hierarchy and real copy length.

First-round deliverables:
- One primary direction + one alternative direction with a clearly different approach, each with a trade-off rationale;
- Desktop first, while also providing key states for narrow-window / mobile single-column;
- Video and screenshot assets are not yet available: represent them with annotated placeholder boxes (annotating what asset will go in each position), to be replaced once real assets arrive;
- Demo data will use mocks frozen from real training data (provided separately); for now, annotate data requirements per content block.

Boundaries:
- Content facts follow the brief; do not reference the old upload concept (upload recording + CSV flow, single model brand);
- Do not show the words GitHub / open source (the product is free and not open source for now);
- Do not show specific LLM model brands (users choose their own Provider); keep a notice slot in the download area saying "bring your own LLM provider";
- For peripherals, only say "experience-based advice from peripheral bloggers"; no store / purchase / affiliates;
- No standalone trust / privacy section;
- Do not modify product code, the PRD or the desktop design contract.
```

## Demo Asset Recording Checklist

### Landing Page Assets (priority, short)

| # | Asset | Duration | Notes |
|---|---|---|---|
| 1 | **Signature demo**: Coach walks through a real run | 30–90s | Landing page block 7; must include subtitles / text steps |
| 2 | **Score vs. ability comparison**: metrics comparison of the same person on two different days | 15–30s | Core block; can be an animated GIF of an in-product comparison chart or a short screen recording |
| 3 | **Seamless capture**: finish practicing in KovaaK → switch back to the app to see the automatically split Run and replay | 15–30s | Corresponds to the "Seamless capture" block |

### In-App Onboarding Tutorials (secondary priority, long)

- Step-by-step tutorials for Provider connection, enabling automatic capture, etc.;
- Can share master recordings with the landing page assets, but the editing approach differs (tutorials need complete steps, the landing page needs to be short).

### General Recording Requirements

- Fix on one stable scenario (chosen according to the content being covered), and use real training data;
- Landscape 16:9, stable frame rate; voiceover / subtitles added in post, do not rely on ambient sound;
- Keep API keys, file paths, and personal Steam information in Settings out of frame;
- The UI is still iterating rapidly (v0.1.x): the first version of assets is only a placeholder for design and editing; re-record with a stable version before official release.

## Reference Boundaries

The old landing concept is outdated (upload era: upload recordings + CSV, three-step flow, single-model branding), **do not give it to Open Design as reference**: archived `docs/archive/design-references/stitch-prompts-dark-pro.md`, root-directory `design/aiming_cookie_redesign/landing.html`.
