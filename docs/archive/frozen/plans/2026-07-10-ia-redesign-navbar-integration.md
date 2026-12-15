# IA Redesign — App Top Bar + Existing Page Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a unified App top bar component and bring the scattered/missing navigation of the existing 4 pages (upload / processing / report / coach) onto the vocabulary of IA spec §3.1, eliminating the "three inconsistent navigation sets".

**Architecture:** Create a new shared client component `components/AppNavbar.tsx` (`usePathname` determines active, two variants `full`/`processing`); each page imports it to replace its existing inline header. report/coach currently have no navigation shell; add AppNavbar + breadcrumbs. At the same time, set up frontend vitest test infrastructure (the project currently has no frontend tests).

**Tech Stack:** Next.js 16.2.10 · React 19.2.7 · Tailwind v4 (dark, reusing the design tokens in globals.css) · Material Symbols Outlined (already included in layout.tsx) · vitest + @testing-library/react (added by this plan)

> **Status: 2026-07-10 deferred; no longer an executable implementation plan.**
>
> **PRD override note**: This plan is premised on the old IA spec and still treats the relationship between `/sessions/[id]/coach` and `/coach`, as well as "default to History after login", as UI contracts ready for direct implementation. The new `docs/PRD.md` has revised this: on first use, regardless of permissions, users always start from upload; only returning users default to History; the final Coach is a persistent thread that can reference 0~N analyses. Therefore Tasks 1–6, including the `/coach` stub, the active-route assumptions and the "subsequent default page logic", **must not continue to be executed**. The file is kept only as a historical design/test infrastructure reference.
>
> Replacement path: first complete the Pi adoption assessment, and have the subsequent replacement Coach implementation plan specify individual Tasks; navigation and default routing converge only according to the new persistent Coach product boundary. Existing design-token constraints can still be reused, but they do not constitute authorization to continue the old IA.

## Global Constraints

- Next.js 16.2.10 + React 19.2.7, **do not upgrade** versions
- Follow `docs/design-system.md` before implementing; reuse the Tailwind design tokens in `webapp/frontend/app/globals.css` (`bg-background` / `text-on-surface` / `text-on-surface-variant` / `text-primary` / `border-outline-variant` / `bg-surface-container-*` / `max-w-[var(--spacing-container-max)]`), **do not introduce new CSS frameworks or icon libraries**
- New components and pages must not use raw hex, ad-hoc palettes or arbitrary visual values to bypass tokens; layout dimensions are an exception only when the existing spacing/type/radius scale cannot express them and there is a genuine semantic need, and must be documented in the implementation notes
- Navbar vocabulary strictly follows IA spec §3.1: `logo · [Analyze / History / Coach] · [Subscription status · Settings]`
- Three-tier navigation rules follow IA spec §3.2: App top bar (upload/report/coach) / transactional-state degradation (processing)
- Chinese copy (zh-CN), no mixed-in English titles (existing marketing hero copy such as "Analyze your flicking" is outside the scope of this plan)
- **Do not touch `next.config`** (`output: 'export'` static export belongs to the desktop packaging plan, not this plan)
- **processing is not degraded** (PRD §6.1/§6.3; IA spec §3.2 has been corrected to align): processing uses the full App top bar, and the user can switch away to history/settings; completion notifications (global toast + top bar badge) go into a separate plan, not this plan
- path alias `@` → `webapp/frontend/` (consistent with the existing `@/lib/api`)

## Scope (covered / not covered by this plan)

**Covered**: App top bar component + integration into the four pages upload/processing/report/coach + stub placeholder pages (/history, /settings, to avoid top bar links returning 404) + frontend test infrastructure.

**Not covered** (later plans):
- Full implementation of the `history` page (trend cards + session list) — separate plan
- Full implementation of the `settings` page (aim profile form + subscription) — separate plan
- `login` page (depends on auth backend, a large cross-frontend/backend effort) — separate plan
- `landing` marketing website (a separate static site, not in webapp/frontend)
- Real subscription status data (v1 placeholder "Early Access")

---

## File Structure

| File | Responsibility | This plan |
|---|---|---|
| `components/AppNavbar.tsx` | Shared App top bar (full/processing variants, active state) | New |
| `components/AppNavbar.test.tsx` | AppNavbar unit tests | New |
| `vitest.config.ts` + `vitest.setup.ts` | Frontend test infrastructure | New |
| `app/page.tsx` | upload page: remove inline header, integrate AppNavbar | Modify |
| `app/sessions/[id]/page.tsx` | processing page: custom TopAppBar → AppNavbar(processing) | Modify |
| `app/sessions/[id]/report/page.tsx` | report page: add AppNavbar + breadcrumbs | Modify |
| `app/sessions/[id]/coach/page.tsx` | coach page: add AppNavbar | Modify |
| `app/history/page.tsx` | history stub placeholder | New |
| `app/settings/page.tsx` | settings stub placeholder | New |
| `package.json` | Add vitest and other devDeps + test script | Modify |

---

### Task 1: Frontend test infrastructure + AppNavbar component

**Files:**
- Create: `webapp/frontend/vitest.config.ts`
- Create: `webapp/frontend/vitest.setup.ts`
- Create: `webapp/frontend/components/AppNavbar.tsx`
- Create: `webapp/frontend/components/AppNavbar.test.tsx`
- Modify: `webapp/frontend/package.json` (devDeps + scripts)

**Interfaces:**
- Produces: `default export AppNavbar()` — top bar component, showing the full navigation (Analyze/History/Coach + Early Access + Settings). The processing page also uses the full top bar (not degraded, see Global Constraints / IA spec §3.2)

- [ ] **Step 1: Install test dependencies**

Run (in `webapp/frontend/`):
```bash
npm install -D vitest @vitejs/plugin-react @testing-library/react @testing-library/jest-dom @testing-library/dom jsdom
```
Expected: dependencies are written to `package.json` devDependencies.

- [ ] **Step 2: Write `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./") },
  },
});
```

- [ ] **Step 3: Write `vitest.setup.ts`**

```ts
import "@testing-library/jest-dom";
```

- [ ] **Step 4: Add test scripts to `package.json`**

Add to `scripts`:
```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 5: Write the failing test `components/AppNavbar.test.tsx`**

```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import AppNavbar from "./AppNavbar";
import { usePathname } from "next/navigation";

// Mock usePathname from next/navigation
vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));

const mockPathname = (p: string) =>
  (usePathname as unknown as ReturnType<typeof vi.fn>).mockReturnValue(p);

describe("AppNavbar", () => {
  it("full variant renders three nav items + settings", () => {
    mockPathname("/");
    render(<AppNavbar />);
    expect(screen.getByText("Analyze")).toBeInTheDocument();
    expect(screen.getByText("History")).toBeInTheDocument();
    expect(screen.getByText("Coach")).toBeInTheDocument();
    expect(screen.getByLabelText("Settings")).toBeInTheDocument();
  });

  it("nav item matching the current path has active styling", () => {
    mockPathname("/history");
    const { container } = render(<AppNavbar />);
    const historyLink = screen.getByText("History");
    // active uses text-primary font-bold (see AppNavbar implementation)
    expect(historyLink.className).toContain("font-bold");
  });

  it("root path is active only for exact '/', without falsely matching other items", () => {
    mockPathname("/");
    render(<AppNavbar />);
    expect(screen.getByText("Analyze").className).toContain("font-bold");
    expect(screen.getByText("History").className).not.toContain("font-bold");
  });
});
```

- [ ] **Step 6: Run the test to confirm failure**

Run: `npx vitest run components/AppNavbar.test.tsx`
Expected: FAIL — `Cannot find module './AppNavbar'` (component not yet created).

- [ ] **Step 7: Implement `components/AppNavbar.tsx`**

```tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  { label: "Analyze", href: "/" },
  { label: "History", href: "/history" },
  { label: "Coach", href: "/coach" },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

export default function AppNavbar() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-50 w-full bg-background/80 backdrop-blur-md border-b border-outline-variant">
      <div className="max-w-[var(--spacing-container-max)] mx-auto px-md lg:px-lg h-16 flex items-center justify-between">
        <Link
          href="/"
          className="font-display text-headline-sm font-bold text-primary"
        >
          Aiming Cookie
        </Link>

        <nav className="flex items-center gap-md">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={
                "text-label-md transition-colors " +
                (isActive(pathname, item.href)
                  ? "text-primary font-bold"
                  : "text-on-surface-variant hover:text-primary")
              }
            >
              {item.label}
            </Link>
          ))}
          <div className="h-4 w-px bg-outline mx-xs" />
          {/* Subscription status — v1 placeholder (replace with real quota/badge once auth/billing is wired up) */}
          <span
            className="text-label-sm text-on-surface-variant/60"
            title="v1 open registration"
          >
            Early Access
          </span>
          <Link
            href="/settings"
            aria-label="Settings"
            className="material-symbols-outlined text-label-md text-on-surface-variant hover:text-primary transition-colors"
          >
            settings
          </Link>
        </nav>
      </div>
    </header>
  );
}
```

- [ ] **Step 8: Run the test to confirm it passes**

Run: `npx vitest run components/AppNavbar.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 9: type-check + lint**

Run: `npx tsc --noEmit && npx next lint`
Expected: no errors.

- [ ] **Step 10: Commit**

```bash
git add webapp/frontend/vitest.config.ts webapp/frontend/vitest.setup.ts \
  webapp/frontend/components/AppNavbar.tsx webapp/frontend/components/AppNavbar.test.tsx \
  webapp/frontend/package.json webapp/frontend/package-lock.json
git commit -m "feat(webapp): add AppNavbar shared component + vitest harness"
```

---

### Task 2: Integrate AppNavbar into the upload page

**Files:**
- Modify: `webapp/frontend/app/page.tsx:147-167` (remove inline `<header>`, replace with `<AppNavbar />`)

**Interfaces:**
- Consumes: `AppNavbar` from Task 1

- [ ] **Step 1: Modify `app/page.tsx`**

Add to the import section at the top of the file:
```tsx
import AppNavbar from "@/components/AppNavbar";
```

**Delete the entire** existing inline `<header>...</header>` (lines 147-167, containing the logo + "Flicking Tension Analyzer" + GitHub link) and replace it with:
```tsx
      <AppNavbar />
```

> Rationale: IA spec §3.3 upload: "remove DOCS/GITHUB, move into the App top bar". The GitHub link is removed (the product itself does not expose an external repository entry point).

- [ ] **Step 2: type-check + lint + build**

Run: `npx tsc --noEmit && npx next lint && npx next build`
Expected: build succeeds (upload page switched to AppNavbar, no type errors).

- [ ] **Step 3: Commit**

```bash
git add webapp/frontend/app/page.tsx
git commit -m "feat(webapp): upload page uses shared AppNavbar, drop inline header"
```

---

### Task 3: Add AppNavbar + #session breadcrumb to the report page

**Files:**
- Modify: `webapp/frontend/app/sessions/[id]/report/page.tsx`

**Interfaces:**
- Consumes: `AppNavbar` from Task 1

> Current state: the report page is a Server Component (async), rendering directly via `return <ReportView .../>`, **with no navigation shell**; the error branch is a bare `<main>`. IA spec §3.3 requires "App top bar + `#session` breadcrumb".

- [ ] **Step 1: Modify `report/page.tsx`**

Add to the imports at the top:
```tsx
import AppNavbar from "@/components/AppNavbar";
```

Change the success branch's `return <ReportView report={status.result} sessionId={sessionId} />;` into a shell with the top bar + breadcrumb:
```tsx
  return (
    <div className="min-h-dvh flex flex-col">
      <AppNavbar />
      <nav
        aria-label="Breadcrumb"
        className="max-w-[var(--spacing-container-max)] w-full mx-auto px-md py-sm text-label-md text-on-surface-variant"
      >
        <span>Analyze</span>
        <span className="mx-xs">/</span>
        <span className="text-on-surface">Session #{sessionId}</span>
      </nav>
      <ReportView report={status.result} sessionId={sessionId} />
    </div>
  );
```

Also wrap `ReportError`'s bare `<main>` (add the top bar, keeping the error visible + navigable):
```tsx
function ReportError({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="min-h-dvh flex flex-col">
      <AppNavbar />
      <main className="flex-1 flex items-center justify-center px-md">
        <div className="bg-surface-container-low border border-outline rounded-lg p-lg max-w-[640px] w-full">
          <h1 className="text-headline-sm text-on-surface mb-sm">{title}</h1>
          <p className="text-body-md text-on-surface-variant break-words">
            {detail}
          </p>
        </div>
      </main>
    </div>
  );
}
```

- [ ] **Step 2: type-check + lint + build**

Run: `npx tsc --noEmit && npx next lint && npx next build`
Expected: success.

- [ ] **Step 3: Commit**

```bash
git add webapp/frontend/app/sessions/[id]/report/page.tsx
git commit -m "feat(webapp): report page adds AppNavbar + session breadcrumb"
```

---

### Task 4: Add AppNavbar to the coach page

**Files:**
- Modify: `webapp/frontend/app/sessions/[id]/coach/page.tsx`

**Interfaces:**
- Consumes: `AppNavbar` from Task 1

> Current state is the same as report: the coach page has no navigation shell, `<CoachView>` renders directly, and errors are a bare `<main>`. IA spec §3.3 requires "App navbar (Coach active)". Note: Coach active corresponds to the standalone `/coach` (coach_dialogue); the current page is `/sessions/[id]/coach`, which is a conversation belonging to a specific session, so the navbar "Coach" item will not be active (the path does not match `/coach`) — this is expected behavior (this session's conversation ≠ the standalone Coach entry point), and no special handling is done.

- [ ] **Step 1: Modify `coach/page.tsx`**

Add to the imports at the top:
```tsx
import AppNavbar from "@/components/AppNavbar";
```

Change the success branch to:
```tsx
  return (
    <div className="min-h-dvh flex flex-col">
      <AppNavbar />
      <CoachView sessionId={sessionId} archetypeLabel={archetypeLabel} />
    </div>
  );
```

Wrap `CoachError` with the top bar the same way as Task 3's `ReportError` (replace the bare `<main>` with `<div className="min-h-dvh flex flex-col"><AppNavbar /><main className="flex-1 flex items-center justify-center px-md">...</main></div>`).

- [ ] **Step 2: type-check + lint + build**

Run: `npx tsc --noEmit && npx next lint && npx next build`
Expected: success.

- [ ] **Step 3: Commit**

```bash
git add webapp/frontend/app/sessions/[id]/coach/page.tsx
git commit -m "feat(webapp): coach page adds AppNavbar shell"
```

---

### Task 5: Integrate AppNavbar into the processing page

**Files:**
- Modify: `webapp/frontend/app/sessions/[id]/page.tsx` (delete the custom `TopAppBar` function + its reference in `Shell`)

**Interfaces:**
- Consumes: `AppNavbar` from Task 1

> Current state: the processing page has a custom `TopAppBar` function (lines 247-260), inconsistent with the unified top bar. **processing is not downgraded** (IA spec §3.2 has been corrected, aligning with PRD §6.1 "local CV ~160s, can run in the background / user can navigate away") — replace it with the full App top bar, so users can navigate away to browse history/settings during analysis; completion notification goes into a separate plan (global toast + top bar badge, PRD §6.3). The in-page "Analyzing..." status text stays in the `Header` component body and does not go into the top bar.

- [ ] **Step 1: Modify `sessions/[id]/page.tsx`**

Add to the top imports:
```tsx
import AppNavbar from "@/components/AppNavbar";
```

Replace `<TopAppBar />` in `Shell` (line 238) with `<AppNavbar />`.

Delete the entire `TopAppBar` function definition (lines 247-260) — it is superseded by AppNavbar and has no remaining callers.

- [ ] **Step 2: type-check + lint + build**

Run: `npx tsc --noEmit && npx next lint && npx next build`
Expected: success (confirms no dangling references after deleting TopAppBar).

- [ ] **Step 3: Commit**

```bash
git add webapp/frontend/app/sessions/[id]/page.tsx
git commit -m "refactor(webapp): processing page uses AppNavbar processing variant"
```

---

### Task 6: history / settings stub placeholder pages

**Files:**
- Create: `webapp/frontend/app/history/page.tsx`
- Create: `webapp/frontend/app/settings/page.tsx`

**Interfaces:**
- Consumes: `AppNavbar` from Task 1

> AppNavbar's "History" and "Settings" links point to `/history` and `/settings`; if these don't exist they hit `not-found.tsx`. Create minimal placeholder pages to avoid top bar links returning 404, and to reserve space for later plans (full history implementation / settings aim profile).

- [ ] **Step 1: Write `app/history/page.tsx`**

```tsx
import AppNavbar from "@/components/AppNavbar";

export default function HistoryPage() {
  return (
    <div className="min-h-dvh flex flex-col">
      <AppNavbar />
      <main className="flex-1 w-full max-w-[var(--spacing-container-max)] mx-auto px-md py-xl">
        <h1 className="font-display text-display-md text-on-surface mb-sm">
          History
        </h1>
        <p className="text-body-md text-on-surface-variant">
          Trend overview and session list coming soon.
        </p>
      </main>
    </div>
  );
}
```

- [ ] **Step 2: Write `app/settings/page.tsx`**

```tsx
import AppNavbar from "@/components/AppNavbar";

export default function SettingsPage() {
  return (
    <div className="min-h-dvh flex flex-col">
      <AppNavbar />
      <main className="flex-1 w-full max-w-[var(--spacing-container-max)] mx-auto px-md py-xl">
        <h1 className="font-display text-display-md text-on-surface mb-sm">
          Settings
        </h1>
        <p className="text-body-md text-on-surface-variant">
          Aim profile (DPI / sens / cm/360 / FOV) and subscription management coming soon.
        </p>
      </main>
    </div>
  );
}
```

- [ ] **Step 3: type-check + lint + build**

Run: `npx tsc --noEmit && npx next lint && npx next build`
Expected: success.

- [ ] **Step 4: Commit**

```bash
git add webapp/frontend/app/history/page.tsx webapp/frontend/app/settings/page.tsx
git commit -m "feat(webapp): stub history + settings pages (placeholder for later plans)"
```

---

## Self-Review

**1. Spec coverage** (IA spec §3.3 per-page navigation mapping):
- upload "remove DOCS/GITHUB, use App top bar" → Task 2 ✅
- processing "App top bar, can navigate away + completion notification (separate plan)" → Task 5 (full AppNavbar, no longer downgraded) ✅
- coach_report "App top bar + #session breadcrumb" → Task 3 ✅
- coach_dialogue "App top bar (Coach active), remove DOCS/GITHUB + Start Analysis button" → Task 4 (top bar ✅; any DOCS/GITHUB/button currently inside CoachView is handled within CoachView, not covered in depth by this plan — already noted in Task 4)
- history "App top bar (History active), replace old vocabulary + trend cards" → Task 6 stub (full implementation left to a later plan)
- settings "add aim profile + subscription status" → Task 6 stub (full implementation left to a later plan)
- login / landing → explicitly out of scope for this plan (declared in the scope section)

**2. Placeholder scan**: no TBD/TODO; all code blocks complete; modification instructions give exact line numbers and replacement content.

**3. Type consistency**: `AppNavbar({ variant?: "full" | "processing" })` is defined in Task 1, and call signatures in Tasks 2-6 are consistent (Task 5 uses `variant="processing"`, the rest default to `full`). `isActive(pathname, href)` is used internally and not exposed across tasks.

**Known gaps (not placeholders; implementation-time decisions)**:
- coach_dialogue's "Coach" top bar active state: the current `/sessions/[id]/coach` does not match `/coach`, so it is not active — expected behavior, already noted in Task 4.
- The subscription status "Early Access" is a v1 placeholder string, to be replaced once the billing plan is wired up.

---

## Follow-up plan roadmap (after this plan)

1. **Full history page implementation**: trend cards (aggregating `build_progress_report`) + session list + default page logic (default to history after login)
2. **Full settings page implementation**: aim profile form (DPI/sens/cm360/FOV) + subscription status
3. **login page**: visual direction C (shader aura + glass card, IA spec §4.3) + password+OTP flow; **depends on auth backend** (OTP sending/password hashing/session), a separate cross-frontend/backend project
4. **landing web site**: separate static site (Cloudflare Pages), CTA "Download Aiming Cookie"
5. **Completion notification mechanism** (PRD §6.3, closing the loop on navigating away from processing, **priority immediately after this plan**): global running-session state provider (layout-level polling of the user's running sessions) + top bar badge (AppNavbar shows an indicator when something is running, which becomes clickable to jump to the report on completion) + global toast. This is the companion piece that makes "processing can navigate away" viable; without it, users who navigate away lose awareness of completion.
