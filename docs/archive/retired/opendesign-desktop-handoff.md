# OpenDesign Desktop Frontend Handoff

> **Status: retired / historical reference.** This document preserves the background of the concluded OpenDesign desktop design handoff; it is not a current entry point, active Task, or implementation authorization; it must not be used to override upstream documents or current code facts.
>
> **Current scope:** Design only the desktop product frontend. The marketing Landing remains a separate later deliverable, to be designed and implemented once the official product UI, real screenshots and demo MP4 are available.

## 1. This Task

Aiming Cookie is a local-first Windows desktop app for KovaaK trainees. It organizes a training session as:

```text
Run -> Evidence -> Analysis -> Training -> Retest
             Aiming Coach runs throughout explanation, action and retest
```

OpenDesign's responsibility is to fill in the final piece of design space that the existing contracts intentionally left open:

- Concrete page Layout, grid, proportions, whitespace, visual hierarchy and component composition;
- Responsive behavior and Coach presentation in wide, medium and narrow states;
- Consistent loading, empty, partial, error, unavailable and recovery experiences across pages;
- Landing the visual direction in real product pages, rather than redefining product scope;
- Development handoff materials after confirmation by Diandian.

This task is not responsible for:

- Modifying the PRD, Architecture, input mode, data ownership, deletion or Provider security contracts;
- Adding a Dashboard, product accounts, subscriptions, a standalone Benchmark page, leaderboards, community, or a standalone Coach page;
- Implementing the Landing, installer, updater, signing or release pipeline;
- Modifying the official frontend, backend, Tauri, dependencies or lockfile during the design phase.

## 2. Source-of-Truth Reading Order

When conflicts arise, resolve them in the following order; prototypes, design drafts or OpenDesign outputs must never override upstream contracts in reverse:

1. [`../../PRD.md`](../../PRD.md): product goals, scope, user semantics and non-goals;
2. [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md): system, data, dependency and security boundaries;
3. [`../../frontend-uiux-design.md`](../../frontend-uiux-design.md): desktop product skeleton, page responsibilities and interaction relationships;
4. [`../../superpowers/specs/2026-07-13-frontend-product-reconstruction-design.md`](../../superpowers/specs/2026-07-13-frontend-product-reconstruction-design.md): official frontend local design contract;
5. [`../../../DESIGN-cursor.md`](../../../DESIGN-cursor.md): visual direction, semantic palette and shared foundations;
6. [`../../design-system.md`](../../design-system.md): tokens, themes, primitives and visual review governance;
7. [`../completed/plans/2026-07-13-frontend-product-reconstruction.md`](../completed/plans/2026-07-13-frontend-product-reconstruction.md): work order sequence, Allowed files, Tests first and Stop rule for completed Tasks 2-7;
8. [`../../PROGRESS.md`](../../PROGRESS.md) and current code: actual current completion and runnable capabilities.

OpenDesign should read the originals via links and not copy whole passages of long-term facts into new outputs. When a conflict is found, stop and report the specific file and entry; do not pick one version on your own and continue designing.

## 3. Current Implementation Boundaries

- The historical product UI prototype has been deleted; it must not be restored, and old screenshots must not be treated as the official visual baseline.
- The `webapp/frontend/app/**` official routes, shared UI/primitives, capability adapters, tests and `src-tauri/**` runtime all already exist.
- Frontend reconstruction Tasks 1–7 are complete; production build, Browser E2E, screenshots, accessibility and the focused Desktop matrix form the current verification foundation; this does not mean release-ready.
- The completed reconstruction plan has been archived; subsequent UI, Landing or release engineering work must use a new active Task.
- OpenDesign's first-round output is still design evidence and does not override the PRD, Architecture, UI/UX contracts or current code facts in reverse.

## 4. Frozen vs. Designable Content

### 4.1 Frozen; OpenDesign must not change

- The App shell is a main workspace plus a persistent Coach relationship layer on the right; there is no standalone `/coach` page.
- Official routes, page responsibilities and inter-page entry/exit relationships follow the active frontend reconstruction spec.
- Tasks is a standalone global task center; History cannot replace Tasks.
- The Analysis workspace contains three content views: Diagnosis, Video and Data.
- New Analysis supports Run selection after automatic capture, as well as three real capability modes: `input_native`, `multimodal` and `video_fallback`.
- Provider onboarding is not product login; the product has no Account menu, registration, subscription or quota wall.
- When the Provider is unavailable, Coach, History, Analysis and local capabilities degrade locally per contract and must not fail at the whole-page level.
- Browser and Desktop use the same product IA and visual language, expressing capability differences only through capability state.
- The ownership and deletion semantics of Run, Analysis, Raw trace, automatic MP4, user Stats/Performance and managed copy are kept separate from one another.
- KovaaK scores are only allowed via the PRD-approved limited manual sync entry and minimal score view; they must not be expanded into a standalone page, leaderboard or general platform, nor highlight external authors, course codenames or stage systems.

### 4.2 Design Space Left to OpenDesign

- Final page grid, content tracks, region proportions and visual rhythm;
- How components are composed within pages and the levels of information disclosure;
- Concrete Layout for the three Coach forms: side-by-side, drawer, and temporarily filling the content area;
- Concrete arrangement of navigation, page title area, status area and primary actions;
- Final pixel layout of onboarding;
- Concrete layout in onboarding and Settings for the Steam Profile URL, explicit consent, the locally connected account, manual sync, last successful time, retaining old data on failure, and the minimal score view;

### 4.3 KovaaK Score Design Prompt for This Round

Within the existing Aiming Cookie desktop app's information architecture and design system, design a single reusable KovaaK score connection module and place it in both first-run onboarding and Settings. The module includes: a Steam Profile URL input (compatible with 17-digit IDs); an explanation that it is saved only on this machine as a connected account and used for user-initiated refreshes of high scores on a curated set of KovaaK training items; an explicit consent control; connect/refresh/remove buttons; the last successful sync time; overall completion; and, on failure, a recoverable state saying "Not updated this time; your previous scores are still available." Do not echo the full URL/ID, and do not design it as product login, Steam OAuth, an account card, a leaderboard or a standalone Benchmark page; external authors, course codenames or internal API names must not appear on the user side.

Also design a compact minimal score view: by default, show overall progress and the item list directly; course categories are used only for light grouping, and subcategories appear only in expanded item rows as a de-emphasized "training focus"; do not add a row of category Tabs that users must understand. Each row shows the item name, high score, item tier and incomplete status; support Coach launching "Let's look at this item first" from an item row, but do not display the Steam Profile URL/ID, and do not turn low scores or course tags into technique, physical or peripheral diagnoses. Cover the not connected, syncing, first success, some items not yet played, refresh failed but old data available, and narrow window states; keep it work-oriented, restrained and scannable, without cards inside cards.
- Exact breakpoints, animation durations, transition styles and visual fine-tuning;
- Visual linkage between charts, timelines, video, EvidenceSegment and Coach citations;
- Concrete presentation of empty states, partial failures, refresh and recovery;
- Proposing token mappings and minimal primitives compositions within the existing semantic palette.

These design choices are first submitted as proposals for Diandian's confirmation and must not be silently promoted into product or code contracts without confirmation.

## 5. Design Direction

### 5.1 Product Character

- Quiet, precise, restrained and trustworthy, suited to viewing training evidence for long periods;
- A work-oriented desktop tool, not a marketing-style SaaS Dashboard;
- Information density concentrated in charts, timelines and data tables, while control areas keep clear breathing room;
- Warm neutral canvas, paper-like surfaces, mechanical small corner radii and hairline hierarchy;
- Orange is reserved for primary actions and active analysis signals, and kept scarce;
- Blue, green and red carry only the frozen analysis event or status semantics.

### 5.2 Directions to Avoid

- Oversized headings, marketing heroes, feature card walls, or turning page sections into cards;
- Cards inside cards, every block floating, heavy shadows or large-area pills;
- Generic purple gradients, decorative light orbs, meaningless 3D or imitation game HUDs;
- Using avatars, account menus, online status or paid entry points to imply a nonexistent product account;
- Expressing task and evidence status through color, animation or percentage alone;
- Expanding all details, all metrics and all Coach content at once to show off being "feature-rich".

### 5.3 First-Round Working Copy

First-round design drafts use Simplified Chinese working copy so Diandian can directly review information hierarchy and real copy length. This is only a design-phase input and does not freeze future internationalization scope or code approach. Layouts are stress-tested with both long Chinese error messages and roughly `1.3x` English expansion length; overflow must never be solved by shrinking text to a hard-to-read font size.

## 6. Official Page Scope

| Route or surface | Primary task | Design problem OpenDesign must solve |
|---|---|---|
| Conditional `/` | Enter onboarding, New Analysis or History based on real state | How to avoid incorrect empty states and flicker during startup evaluation |
| `/onboarding` | Connect a Provider or explicitly choose local mode | How to present value, cost, data boundaries and connection steps without overwhelming first-time users |
| App shell | Host global actions, Tasks, Coach, Settings and the main workspace | Width allocation, navigation hierarchy, Coach toggle and cross-page continuity |
| `/analyze` | Select a Run, check evidence, choose an available mode and start Analysis | Automatic capture, multi-run selection, mode explanation, partial errors and primary action priority |
| `/tasks` | View queued/running/done/failed/retry states | Background stages, failure attribution, recovery actions and continued visibility after leaving the page |
| `/history` | Organize pending Runs, other Runs, Analyses and trends | Lightweight list, lazy detail, state differences and not fabricating trends |
| Run inspector | View training identity, evidence and source status | Source impact, repair entry points, Storage entry point and path hiding |
| `/analysis/:analysisId` | Understand a single Analysis across Diagnosis, Video and Data | Conclusions, evidence, playback, metrics, limitations and cross-view positioning |
| Coach sidebar | Explanation, training, retesting and product actions | Context visibility, citations, tool confirmation, stop/retry and three-tier responsiveness |
| `/settings` | Provider, theme, Profile, automatic capture, Raw Input, Storage | Information architecture for multiple setting groups, security state and deletion impact explanations |

## 7. First-Round Representative Screens

Do not polish all routes at once in the first round. First use the following combination to prove the design direction can withstand real product complexity:

1. **App shell + History**: prove the global hierarchy, information density and the pending Run entry point;
2. **New Analysis**: prove the complex Run/evidence/mode states can be understood by ordinary users;
3. **Analysis Diagnosis + Video/Data switching**: prove conclusions and evidence are not a generic Dashboard;
4. **Analysis + Coach side by side**: prove the main workspace and the long-lived Coach relationship can coexist;
5. **One state board**: cover loading, empty, partial, offline, source unavailable, permission denied, alignment failed and retryable error.

The first round should provide:

- One primary direction;
- One alternative direction with a clearly different structural or visual orientation;
- A trade-off explanation for each of the two directions;
- Key screenshots at the default `1280 x 820` and the minimum desktop window `960 x 640`;
- Wide, medium and narrow Coach forms. Exact breakpoints are proposed by OpenDesign and are not a contract until confirmed.

## 8. Data and State Inputs

The design must not hold up only under ideal mock data. The first round must cover at least the following data pressures:

- No Run; one analyzable Run; multiple Runs pending analysis;
- Full multimodal, native-only, video fallback;
- Raw available but MP4 unavailable; visual validation failed but native result holds;
- Long scenario name, longer Chinese error explanation, multiple limitations;
- queued, running, failed and done coexisting in Tasks;
- History refresh failed but old content retained;
- Analysis is `supported`, `descriptive`, `unavailable` or `outcome-only`;
- EvidenceSegment playable, source unavailable, reference deleted;
- Provider not configured, testing, ready, connection failed, re-authentication required;
- Coach generating, user stopped, single-turn failure, retry, context removed;
- Storage usage across four categories: Run MP4, Raw trace, Analysis artifacts and incomplete recovery.

Fixtures in the production implementation must be generated from public DTOs, contract tests or sanitized real responses. Design mockups must not contain absolute paths, Raw samples/trace, secrets, tokens, internal stack traces or private payloads.

## 9. Browser and Tauri Boundaries

Browser is the environment for fast design and acceptance of most UI states; it is not a substitute proof of Desktop capabilities.

| Capability | Browser design/acceptance | Tauri acceptance |
|---|---|---|
| Layout, theme, responsiveness, keyboard, state matrix | Primary environment | Re-check window and WebView differences |
| Regular API, History, Analysis, Coach | Via proxy or fixture | Via per-launch loopback runtime |
| File input | Browser-accessible files | Native scoped picker and path import |
| Run discovery, Raw Input, automatic capture | Can only express unsupported or fixture | Must verify real capability state |
| managed MP4 | Browser API URL | Tauri asset protocol |
| Startup, exit, background recovery, CSP | Does not constitute proof | Must be verified for real |

The implementation order is Browser-first, Desktop-aware: iterate quickly in Browser first, and run a `tauri dev` smoke test each time a vertical flow is completed; do not wait until all Browser pages are done before connecting to Tauri for the first time. Installers and release packaging are handled last.

The current Next/Tauri production build output still needs to be frozen by a separate implementation Task. During the OpenDesign design phase, never modify `next.config.ts`, `tauri.conf.json`, `package.json` or the lockfile to work around it.

## 10. Minimum Component and Accessibility Requirements

The design must map onto the minimum primitives constrained by Task 2, rather than relying on an unapproved new general-purpose component library:

- Button, IconButton;
- Badge/Status, Notice;
- Field;
- Panel/Surface;
- Tabs;
- Drawer/Sheet;
- Toast;
- Loading/Empty/Error;
- Dialog.

All main flows must be designed together with:

- Visible focus, sensible focus order, skip link and landmarks;
- Drawer/dialog focus trap, Escape, and non-pointer adjustment of Coach width;
- State, event and trend expression that does not rely on color alone;
- Reduced motion;
- 200% zoom and long copy;
- Primary touch/click targets, video keyboard controls and text alternatives for charts;
- Light, Dark and System using the same component structure and the same set of token keys.

## 11. OpenDesign Delivery Stages

### Stage A: Direction Exploration

- Read this document and the sources of truth in Section 2;
- Output the primary and alternative directions for the representative screens in Section 7;
- Perform UX, responsiveness, state, accessibility and anti-pattern self-review on both;
- Do not modify the production frontend.

### Stage B: Deepening the Selected Direction

After Diandian confirms the direction:

- Complete high-fidelity designs and interaction notes for all formal pages;
- Freeze the adopted Layout, breakpoints, motion and component composition;
- Provide the state board, responsive board and cross-page interaction notes;
- Mark any areas still lacking backend DTOs, real fixtures, product decisions or assets.

### Stage C: Production Implementation Handoff

The executor may write code only after Diandian explicitly designates a specific Task in the active frontend reconstruction plan:

1. Task 2: executable tokens, theme, minimum primitives;
2. Task 3: Provider onboarding, App shell, New Analysis, Tasks;
3. Task 4: History;
4. Task 5: Analysis workspace;
5. Task 6: Coach sidebar, Settings;
6. Task 7: Browser/Desktop E2E, screenshots and accessibility.

Design mockups must not be used to skip the Task order, Allowed files, Tests first or the Stop rule.

## 12. Acceptance Criteria

An OpenDesign design direction may enter production implementation only when all of the following conditions are met:

1. Without needing to understand internal objects or file structure, users can tell which training session they are on, what evidence they have, what they can do and what the next step is;
2. The responsibilities of Run, Evidence, Analysis, Tasks, History and Coach are not confused;
3. Main flows remain understandable and operable in complete, partial, unavailable and failed states;
4. Provider failures do not block local Analysis, History or video playback;
5. Analysis Diagnosis, Video and Data each have a clear responsibility and are not duplicated into three full reports;
6. Coach is usable in wide, medium and narrow windows without covering or breaking key content;
7. Visuals are consistent with the semantic palette and restrained direction of `DESIGN-cursor.md`;
8. No new accounts, Dashboard, standalone Benchmark page, leaderboard, paywall or unapproved capabilities; the limited KovaaK score module stays strictly within onboarding / Settings and the minimal score view;
9. The design can be implemented with the existing tech stack and the minimum primitives of the active plan;
10. Screenshots contain no paths, Raw trace, secrets, tokens, fake metrics or overpromises.

## 13. Landing Deferred

The marketing Landing is not part of this OpenDesign desktop frontend work. Only the following upstream boundaries are retained for now: it will explain Coach value, Provider cost, local fallback and data boundaries, and provide a real demo and a Windows download entry point; it collects no credentials and creates no product accounts.

The final Layout, demo length and specific tutorials for the Landing will be handed to OpenDesign only after the following conditions are met:

- The formal desktop visual direction has been confirmed;
- Main pages and states have been accepted in both Browser and Tauri;
- Real product screenshots and demo MP4s can be generated.

Installer completion is not a prerequisite for starting Landing design; however, before the Landing is published it must be wired to a real installer, version, checksum and download URL that have passed the release Gate, and must not use placeholder downloads or unverified release promises.

## 14. Suggested First OpenDesign Instruction

```text
Historical prompt only; do not execute it as a current task. The retired handoff is
archived at docs/archive/retired/opendesign-desktop-handoff.md; follow current
source-order links from docs/README.md instead.
This is a design-only first round: do not edit production frontend, backend, Tauri,
package files, plans, specs, PRD, or Architecture.

Design Aiming Cookie Desktop as a quiet, precise, information-dense Windows analysis
tool. Produce one primary direction and one meaningfully different alternative for
the representative screens in section 7. Show default 1280x820, minimum 960x640,
and all three Coach responsive forms. Exercise the state pressure in section 8.
Explain trade-offs and self-review each direction against section 12.

Do not design the marketing Landing in this round.
```
