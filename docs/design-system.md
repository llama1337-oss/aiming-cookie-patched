# Aiming Cookie Desktop Design System

> **Positioning: frontend visual implementation contract.** For page skeleton and interaction relationships, see [`frontend-uiux-design.md`](frontend-uiux-design.md); for visual intent and the semantic palette, see [`../DESIGN-cursor.md`](../DESIGN-cursor.md). This document specifies how the frontend implements these decisions as tokens, themes and components.

## 1. Authority and current state

Order of design responsibility:

1. `frontend-uiux-design.md`: product skeleton, IA and interaction;
2. `DESIGN-cursor.md`: visual direction, semantic roles and palette;
3. This document: implementation rules for token/theme/component;
4. Current frontend code: the actual executable state.

The original `webapp/frontend/app/globals.css` and the History / Run / Evidence prototype were deleted in frontend reconstruction Task 1. `webapp/frontend/ui/tokens.ts` is the only approved executable token entry point; it must match the palette in `DESIGN-cursor.md` and be verified by theme contract tests and screenshots. Old styles must not be restored as the new visual foundation.

Mockups, Stitch, the root `DESIGN.md`, design HTML and style packs are references only, not sources of truth for tokens or components.

## 2. Semantic-token contract

Components may only consume semantic roles; they must not directly consume palette literals or invent colors per page. The complete roles and values are maintained by `DESIGN-cursor.md`; the implementation must cover at least:

- surfaces/text: background, surface ladder, on-surface, outline;
- action: primary, secondary and their container/on-color;
- information/status: tertiary, error;
- analysis events: kill, miss, corrective, peak;
- inverse/fixed roles (implement only when a component genuinely needs them).

Rules:

- light/dark must provide the same token set;
- Components must not contain raw hex/RGB/HSL, and must not use theme branches to select component structure;
- For a new visual need, first determine whether a semantic role already exists; if a new one is truly needed, first update its meaning and both sets of values in `DESIGN-cursor.md`, then update the executable token;
- Do not create tokens for a single component that have no reusable semantics;
- Charts and video annotations also use event semantic roles; no page-private palette may be created.

## 3. Theme contract

User settings allow only: `system`, `light`, `dark`.

- Default is `system`, following `prefers-color-scheme` and updating in real time when the system changes;
- Explicit light/dark does not follow the system;
- The preference is stored only in local UI storage and never enters Analysis, Provider auth or the Coach payload;
- The first screen resolves the theme before hydration to avoid flicker;
- A root-level controller handles system sync; the settings page only modifies the preference;
- The module paths, storage key and hydration behavior of `webapp/frontend/ui/tokens.ts`, `webapp/frontend/ui/theme-core.ts` and `webapp/frontend/ui/theme.tsx` are all frozen by the theme contract tests; deleted code must not be assumed to be a long-term contract.

## 4. Shared foundations

- **Typography:** UI uses Inter + Chinese system fallback; data/time uses JetBrains Mono; display font uses Outfit + Chinese fallback. Executable font sizes range from `--text-micro` to `--text-display`, plus the large home-page greeting size `--text-display-xl` (28px, signed off 0910), defined in `SCALE_TOKENS` in `tokens.ts`.
- **Spacing:** Workspace control areas leave clear breathing room; dense data is compressed only inside charts/tables. Executable spacing ranges from `--space-1` (4px) to `--space-6` (32px); page-layout-level large spacing (≥40px) is not bound by this scale.
- **Geometry:** A soft, unified corner-radius hierarchy (signed off 0910, softened overall from the "mechanical" feel: sm=6 / md=10 / lg=14 / xl=16; suggestion chips (home page/in-conversation) use pill 999px, the send button is a full circle 50%, menu items follow the nesting formula lg−space-1=md; discussion chips and suggestion chips are both pill 999px (signed off in round four, 0910)). Executable radii are `--radius-sm` / `--radius-md` / `--radius-lg`; control heights are `--control-height` (36px) and `--control-height-compact` (32px). Pages must no longer invent 5px radii or 13.5px font sizes; 1-3px micro-shapes (dots, progress bar caps) do not count as violations.
- **Primary scarcity:** `--primary` is used only for genuine CTAs (send, new, continue) and `:focus-visible`. Selected states, hover, badges and tool-in-progress must not use orange fill or stroke; data visualization and form `accent-color` are exempt.
- **Enforcement:** Font-size/radius tokens, the abolition of the old board alias layer (`--fg`, `--s-high`, etc.), transition motion tokens, the four font-weight levels and shadow tokens are enforced by `webapp/frontend/tests/design-system-contract.test.ts`, which scans all CSS.
- **Depth:** Relies on the surface ladder and hairlines; no decorative heavy shadows. Overlays (menus/drawers/dialogs/popovers) use shadow tokens: general `--shadow-overlay`, menu-specific `--shadow-menu`, and for bottom-right floating cards (update announcements, etc.) the dedicated black-based drop shadow `--shadow-lifted` (0929: the on-surface color mix becomes a light glow in the dark theme, making floating cards that use it emit white light around them); focus ring `--ring`; the 1px hairline ring is used only for focus-within border emphasis.
- **Motion:** Restrained, interruptible, respects reduced motion. Transition durations use `--duration-fast` (150ms, state/hover), `--duration-surface` (200ms, open/close/enter/exit), `--duration-slow` (300ms, panel-level open/close) and `--duration-reduced-motion` (120ms, reduced override); easing is always `--ease-out` (large-displacement drawers may use `--ease-drawer`); bare ms/ease/cubic-bezier values are forbidden. `animation:` loops (loading/breathing/cursor blink) and keyframe durations are not bound by this constraint. Processing-state animations must not make the animation the sole expression of state.
- **Status color semantics:** Info/mode/in-progress = `tertiary-container` family; preview/degraded = neutral `surface-container` + `on-surface-variant`; success = `event-kill` text (transparent background + hairline border); danger = `error` family; `event-*` is used only for data visualization, never as chrome color; identity/selected/hover always use the surface ladder. Link color is neutral `on-surface`.
- **Button patterns:** Interactive buttons uniformly follow the ac-button form — height/radius/font weight use tokens; hover: filled variants (primary/danger) `color-mix 90% darkening`, ghost/default rise one surface level; active `translateY(1px)`; disabled `opacity: 0.55`; `:focus-visible` 2px primary outline (ring `--ring`).
- **Border semantics:** Dividers and panel edges = 1px `outline-variant`; emphasis/selected borders = `outline`; borders do not carry hover emphasis (hover uses the surface ladder).
- **Accessibility:** Body text, status, chart annotations, focus and disabled states must be readable in both themes; color must not be the sole carrier of information.
- **Localization (i18n, landed 2026-09-21):** All UI copy must go through the `lib/i18n/` dictionary (`t()` / `useT()`); components must not contain hardcoded Chinese or literals in any language. zh-CN is the source language and default locale; en-US is forced to align key-by-key at compile time via `satisfies Record<MessageKey, string>`. New keys are written in batches to `lib/i18n/dict/<batch>.zh.ts` and `<batch>.en.ts` (both sides in sync; filling only one side turns tsc red immediately); aggregate files (`zh-CN.ts` / `en-US.ts`) only do mechanical spreads. **Server Components (layout/metadata layer) must import `@/lib/i18n/core` directly** and must not go through the `@/lib/i18n` barrel — the barrel carries hooks, which get pulled into the RSC compilation graph and break the build. Language-dependent content **must not be cached by `useMemo` with empty dependencies** (it freezes the language at mount time; call directly or put locale in the dependencies). Exempt surfaces: source code comments, LLM output, backend pass-through messages, knowledge base corpus. Language decisions: UI language follows settings (preselected by system language on first launch, no longer follows after manual selection); **Coach reply language follows the user's message language** (the prompt-side language instruction block is always injected; no multilingual prompts are maintained); backend result language = language at generation time (no back-translation on read). See `.zcode/i18n-conventions.md` for the work manual.

## 5. Component governance

- Base primitives are established before page-level visual assembly;
- Pages may only compose semantic components and tokens, and must not copy private button/card styles;
- The Coach main workspace and system-level navigation share the same visual language, but responsibilities and hierarchy are determined by the UI/UX document;
- Training Run, evidence source, Raw Input authorization/capture status and source unavailable use unified semantic status components; status must also have text or an icon and must not rely on color alone;
- input-native, multimodal and video-fallback are capability/evidence levels automatically selected by Coach, not user-switchable modes or decorative labels; components should use consistent badge, notice, warning and disabled semantics;
- Marketing pages do not automatically inherit the Desktop app's information density and component contract;
- Old components, the current prototype or screenshots may only help identify capabilities and states; they must not override the new contract just because an "implementation already exists";
- Pages may only consume the single executable token entry point defined in `webapp/frontend/ui/tokens.ts`.

## 6. Review gate

Every change to the executable token layer must verify at least:

1. The token set is complete in light/dark with no raw color leakage;
2. The three paths: System first launch, real-time system change, and explicit Light/Dark pinned;
3. Training source selection, Run/analysis History, Coach main workspace (including the video explanation area), Settings, Raw Input settings and the main error/empty states;
4. Contrast for text, outline, event colors, primary action, focus/disabled;
5. Narrow-window drawer, video/charts and reduced-motion;
6. Screenshot review and related frontend tests/build.

Specific results of a given verification are written to `PROGRESS.md` or the task report, not to this contract.
