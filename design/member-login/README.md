# Member Frontend Design Mockups · Login Page (2026-09-18)

Status: **awaiting sign-off from Diandian**. Colors are strictly taken from the semantic tokens in `webapp/frontend/ui/tokens.ts` / `DESIGN-cursor.md`; both versions are pure static single files (only Google Fonts is referenced; during implementation, fonts will be handled under the zero-dependency constraint).

## Which One to Look at First

| File | Version | In One Sentence |
|---|---|---|
| `login-v1-split.html` | Split editorial style | Paper-surface form on the left + dark brand visual panel on the right (inspired by the left-right split of the Open Design login page) |
| `login-v2-card.html` | Centered single-card style | A single card on a warm paper canvas; the most restrained and closest to the existing page skeleton |

Both versions have a "Theme" button in the top-right corner: Light / Dark / Follow System; click through all three to see the effect. You can walk through the three steps Email → Verification Code → Success within the page (demo only, no requests are sent).

## Functional Skeleton (identical in both versions, taken from the existing login-page.ts; not a single item may be dropped during implementation)

- Two steps, email + verification code, with one button in two states (Get Code → Log In); "Resend" appears in the verification code step
- Success-state copy: with `?dc=`, show "Returning to Aiming Cookie..." and invoke `aimingcookie://`; on direct browser access (no dc), **redirect to the Account Center** after login (design checklist item B)
- Verification code echo in dev mode, ok/err message line, zero frontend dependencies throughout

## Pitfalls Already Hit (don't repeat them)

The direct reason the previous version was rejected: a self-invented color scheme (blue-black + `#f5a623`). This time all colors, corner radii and font sizes come from the AC token table; there is only one primary action color, burnt orange, which is `#ff8a5c` in the dark theme.

---

## Appendix: Observation Notes on the Open Design Account System (for reuse in Account Center / Purchase Page / Pricing Section mockups)

2026-09-18 hands-on walkthrough of all account-related pages on open-design.ai, recording the composition of content blocks.

### Supplementary Round: Desktop Onboarding and Settings Pages (studied additionally after Diandian pointed out "you haven't finished learning yet")

11. **Onboarding welcome page** (od://app/onboarding): left-right split (full-bleed oil painting on the right), with lots of whitespace on the left — an oversized title "Log in to OpenDesign" + a one-line value proposition + **a large black primary button "Log in to OpenDesign"** + two secondary entry points side by side below, "**Local Agent**" or "**Use Your Own Key**" + language switcher and copyright at the bottom left. **The login page itself makes clear that "there's a way forward without logging in"**.
12. **BYOK configuration page** ("Use Your Own Key"): "← Back" + large title + reassuring subtitle "Use your own API Key to securely connect to your preferred model provider"; large light-gray card "API Provider" ("Fetch Models" and "Test" at top right); provider pill single-select (selected state with black outline); quick-fill dropdown; API Key password field (with "Show"); Base URL; model dropdown; **green success bar (50 models fetched) + red error bar (fully passes through the upstream 503 details including request id)**; fixed "Continue" at bottom right.
13. **Local Agent page**: same skeleton; "Local CLI" card + "Rescan" and "Test" at top right; **two-column CLI selection cards** (icon + name + version number, selected state with gray background and outline); model dropdown; "Continue" at bottom right.
14. **Continue = live connectivity test**: the selected CLI is tested live first (prompt "Claude Code responded within 5102 ms — 'ok'") and only allowed through on success; the main interface fades in with a **skeleton screen**.
15. **Local-mode main interface**: in Local Agent mode, the bottom-left corner **brings back the "Log in to enjoy cloud collaboration" button** — cloud login is an optional enhancement layered on top of the engine. Engine source (cloud/local/BYOK) and account are **two separate layers**.
16. **In-app settings page**: secondary navigation on the left (Models & Providers / General / Labs / Instructions & Rules / Memory / Media Generation / MCP / Privacy / About); a "**Local CLI | API Provider**" segmented control switches execution mode; **green account banner** "Use OpenDesign Cloud — log in to enable team spaces, shared projects, member permissions and the audit dashboard" + "Log In / Sign Up" button placed above the engine settings; CLI card list (officially recommended badge + multiple model chips + test button + model dropdown); collapsible sections (Advanced Proxy / Memory / Installable).

### Mapping Conclusions for AC (both rounds combined)

- **Login page / Onboarding (the most important takeaway)**: while making "Log in as member" the primary CTA, **explicitly show the free path** — AC's counterpart: primary button "Log In / Sign Up" + secondary entry "Not now, use BYOK for free". Login is an enhancement, not a barrier.
- **AC settings page account section** ≈ the green account banner on the Open Design settings page: "Log in to Aiming Cookie — unlock the cloud AI Coach and cross-device sync" + login button, placed above the engine/account settings.
- **AC BYOK settings section** ≈ BYOK configuration page: Key input (with show/hide) + Base URL + Fetch Models/Test + dual green-success/red-error feedback bars.
- **Account Center three-state card** ≈ the "subscription banner + black balance bar" structure of the cloud console overview page: gold card (member) / gray card (free BYOK) / logged out, with an upgrade button on the right of the banner.
- **Purchase page /pay** ≈ the login page split skeleton narrowed + a single plan card (¥10/month); four columns are not needed.
- **Pricing section** ≈ the two-part "price cards + FAQ" of the pricing modal fitted into a landing page block; "The free version is available forever" written in the large-text position of the Free card.
- **Client bottom-left corner** ≈ workspace switcher + balance chip combined: account row (avatar + masked email + member badge) opens a small card on click; **always present in logged-out state** (becomes "Log in to unlock the cloud Coach").
- Engine (cloud member/local/BYOK) and account login are designed as two layers; in no state is the user's path into the product locked.
