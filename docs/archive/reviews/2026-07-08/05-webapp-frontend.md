# Webapp Frontend Review — 2026-07-08

> Reviewer: Claude Code agent (read-only)
> Scope: all of `webapp/frontend/` (Next.js 16 + React 19 + Tailwind v4, 4 routes: upload / processing / report / coach)
> Basis: PRD §6 core experience flow + §8 13 UIUX decisions; PROGRESS.md 2026-07-07 frontend fix section

---

## Health: B+ (good, releasable)

Overall code quality is solid — clean component decomposition, thorough comments, strict typing (tsconfig strict: true), proper side-effect cleanup, and clear a11y awareness (aria-* / role / keyboard / skip link / focus-visible). No Critical bugs. The one High is that the skip link's landing target only exists in loading.tsx; all actual pages lack `id="main-content"`. The upload folder memory bug is native browser behavior, not a code-level shared key (see dedicated section). All five 07-07 fixes verified as passing.

| Severity | Count |
|------|------|
| Critical | 0 |
| High | 1 |
| Medium | 6 |
| Low | 6 |

---

## Critical

None.

---

## High

### H1. Skip link target `#main-content` is missing on all actual pages

**Files**: `app/layout.tsx:57` (skip link definition); `app/page.tsx:169`, `app/sessions/[id]/page.tsx:239`, `app/sessions/[id]/report/ReportView.tsx:67`, `app/sessions/[id]/coach/CoachView.tsx:183` (none have `id="main-content"`); `app/sessions/[id]/coach/loading.tsx:17` + `app/sessions/[id]/report/loading.tsx:18` (only these two have it)

**Problem**: `layout.tsx` defines a standard skip-to-main-content link `<a href="#main-content">`, but only the `<main>` in `loading.tsx` carries `id="main-content"`. Once the page finishes loading, RSC renders the actual page component, whose `<main>` has no `id="main-content"`; clicking the skip link changes the URL to `/#main-content` but focus does not move, and nothing happens.

**Impact**: Keyboard users / screen reader users cannot use the skip link to bypass the header navigation on any page. The a11y feature is effectively useless.

**Recommendation**: Add `id="main-content"` to the `<main>` element on the four actual pages:
- `app/page.tsx:169` → `<main id="main-content" className="flex-1 w-full ...">`
- `app/sessions/[id]/page.tsx` Shell component line 239 → `<main id="main-content" className="relative z-10 ...">`
- `app/sessions/[id]/report/ReportView.tsx:67` → `<main id="main-content" className="flex-grow ...">`
- `app/sessions/[id]/coach/CoachView.tsx:183` → `<main id="main-content" className="flex-1 ...">`

---

## Medium

### M1. A-B loop button looks interactive but has no functionality at all

**File**: `app/sessions/[id]/coach/CoachView.tsx:452-460`

**Problem**: The button has `hover:text-primary transition-colors` styling (a visual cue of interactivity), but no `onClick` handler and no `disabled` attribute. `title` and `aria-label` are marked "(placeholder)", but visually users cannot distinguish it from the adjacent play/speed buttons.

**Impact**: Clicking does nothing, causing confusion. A-B loop functionality is actually already implemented via range clicks on the timestamp pills (`seekTo` + `activeSeg`'s `onTimeUpdate` jump-back logic), but the presence of this placeholder button implies a separate feature.

**Recommendation**: Add the `disabled` attribute, or simply remove it (the functionality is already covered by the range timestamp pills).

### M2. ChatPane unconditionally scrolls to the bottom on new messages, interrupting reading

**File**: `app/sessions/[id]/coach/CoachView.tsx:497-500`

**Problem**:
```typescript
useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
}, [history]);
```
Every `history` change forces a scroll to the bottom. If the user is scrolling up to read older messages, they get yanked back to the bottom when a Coach reply arrives.

**Impact**: The experience of reading older messages in chat is interrupted.

**Recommendation**: Detect whether the user is near the bottom (e.g. `scrollHeight - scrollTop - clientHeight < threshold`) and only auto-scroll when at the bottom. Or use a ref to store a "has the user manually scrolled" state.

### M3. Polling fetch not wired to AbortSignal — in-flight requests continue after component unmount

**File**: `app/sessions/[id]/page.tsx:123-136` (`poll` function)

**Problem**: `poll` calls `getSession(sessionId)` without passing a `signal`. Although the `cancelled` flag prevents rescheduling and post-setState side effects (setState on unmounted is a no-op in React 19), the underlying fetch still runs to completion, wasting network requests.

By contrast: `getTimeline` / `getChatHistory` in `CoachView.tsx` both correctly use `AbortController` (lines 215-223, 488-494).

**Impact**: Minor network waste. When the user quickly navigates away from the processing page (e.g. by changing the URL), the leftover fetch completes and its setState is discarded.

**Recommendation**: Create an `AbortController` inside the polling effect, pass it to `poll` → `getSession`, and call `ctrl.abort()` in cleanup.

### M4. `pulse-ring` animation has no `prefers-reduced-motion` guard

**File**: `app/globals.css:239-250`

**Problem**: The `pulse-ring` infinitely looping animation (`animation: pulse-ring 1.8s ease-out infinite`) is not disabled under `@media (prefers-reduced-motion: reduce)`. Likewise, `animate-pulse` (Tailwind built-in, used on the processing page's `w-1.5 h-1.5 bg-primary rounded-full animate-pulse` line 266, and on CoachView's `auto_awesome` sending icon line 591) has no reduced-motion guard either.

**Impact**: Users with vestibular disorders may experience discomfort from continuous animation. Recommended by WCAG 2.3.3 (AAA).

**Recommendation**: Add to globals.css:
```css
@media (prefers-reduced-motion: reduce) {
    .pulse-ring { animation: none; }
}
```
Tailwind v4's `animate-pulse` can be disabled via configuration or with a similar media query.

### M5. `handleVideoSelected` / `handleCsvChange` missing `clearError` dependency

**Files**: `app/page.tsx:73-85` (handleVideoSelected), `app/page.tsx:87-114` (handleCsvChange)

**Problem**: Both `useCallback`s call `clearError` (lines 75, 89), but their dependency arrays are `[validateVideo]` and `[validateCsv]` respectively, without listing `clearError`. `clearError` is a plain function (`const clearError = () => setError(null)`, line 46), recreated on every render.

Since `clearError` internally only calls `setError(null)` and `setError` is stable, the behavior is correct — but eslint exhaustive-deps will warn, and the closure captures the first render's `clearError`.

**Impact**: No behavioral bug (`setError(null)` always does the same thing), but it violates hooks conventions.

**Recommendation**: Wrap `clearError` as `useCallback(() => setError(null), [])`, or add `clearError` to the dependency arrays.

### M6. `NumberField` has no min/max constraints

**File**: `app/page.tsx:417-453`

**Problem**: The `<input type="number" step="0.01">` for cm/360 and FOV has no `min` attribute. Users can enter negative or extreme values (e.g. cm/360 = -100, FOV = 9999). The backend validates, but the frontend has no guard.

**Impact**: Users entering invalid values only find out after a backend 422.

**Recommendation**: Add `min` attributes — FOV `min={1}` `max={180}`; cm/360 `min={1}`. Or perform client-side validation before submission.

---

## Low

### L1. DropZone's `onError` prop is actually `clearError` — misleading naming

**Files**: `app/page.tsx:186` (passes `onError={clearError}`), `app/page.tsx:309` (DropZone props definition `onError: () => void`), `app/page.tsx:319` (`onError()` called inside `handleDragOver`)

**Problem**: The prop name `onError` implies "callback when an error occurs", but its actual purpose is "clear the error state". Maintainers may mistakenly think they should set an error here.

**Recommendation**: Rename to `onClearError` or `onInteract` (it actually means "the user has started interacting, clear the previous error").

### L2. CSV `FileField` does not reset `e.target.value`

**File**: `app/page.tsx:485-491` (FileField's `<input type="file">`)

**Problem**: DropZone's `handleChange` ends with `e.target.value = ""` (line 341, comment "allow re-selecting same file"), but FileField's CSV input does not. In some browsers, selecting the same CSV file a second time does not trigger `onChange`.

**Impact**: Extreme edge case (user switches to another CSV and then back to the original); modern Chrome/Firefox usually still fire `onChange`.

**Recommendation**: Add `e.target.value = ""` at the end of `handleCsvChange`, consistent with DropZone.

### L3. Processing page pipeline `grid-cols-4` may be cramped on narrow screens

**File**: `app/sessions/[id]/page.tsx:286`

**Problem**: Fixed 4-column grid, each column containing a 48px badge + English label + Chinese sub-label. At 360px width each column is about 90px, and the Chinese sub-labels ("Data Parsing" / "Trajectory Tracking" / "Kinematic Modeling" / "Generating Coaching Report"), 4+ characters each, may wrap.

**Impact**: Visually cramped but functionality unaffected. Displaying the 4-step pipeline horizontally on mobile is a reasonable design choice.

**Recommendation**: If improving, switch to a 2×2 grid or horizontal scrolling at the `< sm` breakpoint. Low priority.

### L4. Timeline markers use the `title` attribute but elements are not focusable

**File**: `app/sessions/[id]/coach/CoachView.tsx:389-411`

**Problem**: The marker `<div>` has `title={ev.label}` but is `pointer-events-none` with no `tabIndex`, so keyboard users cannot hover to see the label. The `title` attribute is also unreliable on touch devices.

**Impact**: Marker information is inaccessible to keyboard/touch users. However, markers are visual aids; the actual event data is in the chat messages.

**Recommendation**: Keeping markers purely decorative is fine, or add `aria-label` + `role="img"`. Low priority.

### L5. No frontend tests

**Files**: all of `webapp/frontend/`

**Problem**: There are no `.test.tsx` / `.test.ts` files at all. The backend has webapp/tests/ (47 passed), but the frontend has zero coverage.

**Impact**: Pure functions such as `parseTimestamps` (timestamp parsing), `parseKovaaKConfig` (CSV config extraction) and `fmtSec` (time formatting) are well suited to unit tests. Polling / side-effect logic is suited to integration tests.

**Recommendation**: At minimum, add unit tests for `parseKovaaKConfig` in `lib/csv.ts` (edge cases: empty file, no config block, multiple config blocks, Unicode). Optional for v1.

### L6. No Error Boundary component

**Files**: all of `webapp/frontend/`

**Problem**: React client component render errors (e.g. the backend returns an unexpected JSON structure causing `profile.label` to be undefined) result in a blank white screen. There is no `error.tsx` or Error Boundary.

**Impact**: On runtime errors users see a white screen instead of a friendly error message.

**Recommendation**: Add `app/error.tsx` (Next.js App Router-level error boundary), or wrap key components in an Error Boundary.

---

## Top 3 recommended fixes by priority

1. **H1 — skip link target missing**: one-line fix (add `id="main-content"`), affects a11y on all pages. Simplest and most worthwhile.
2. **M1 — add disabled to or remove the A-B loop button**: one-minute fix that eliminates user confusion.
3. **M2 — ChatPane smart scrolling**: greatly improves the core experience of the coach chat page (timestamp linking is the core innovation, but being interrupted while reviewing old messages is very annoying).

---

## 07-07 fix verification (all passing)

| # | Fix item | Verification | Status |
|---|--------|------|------|
| 1 | **no-scrollbar / pulse-ring CSS completed** | `globals.css:228-234` (`.no-scrollbar` with three rules for webkit + Firefox + IE), `globals.css:239-250` (`@keyframes pulse-ring` + `.pulse-ring` class). Usage sites: `CoachView.tsx:575` (chat thread), `CoachView.tsx:606` (chip row), `sessions/[id]/page.tsx:346` (StepBadge active). CSS definitions appear before use; Tailwind v4 `@theme inline` does not interfere with custom classes. | PASS |
| 2 | **videoRef lifted + seekTo props** | `CoachView.tsx:150`: `const videoRef = useRef<HTMLVideoElement>(null)` created at the CoachView top level. The `seekTo` callback (lines 153-159) operates on `videoRef.current.currentTime` + `setActiveSeg`. `videoRef` is passed as a prop into VideoPane and ChatPane. No `window.dispatchEvent` / `CustomEvent` / `document.querySelector` anywhere in the file. | PASS |
| 3 | **Polling closure cancelled flag** | `sessions/[id]/page.tsx:142-160`: `let cancelled = false` inside the effect, two checks inside `loop()` (before and after await), cleanup sets `cancelled = true` + `clearTimeout(timer)`. On StrictMode double mount, the first effect's cleanup sets cancelled=true, and the old loop exits after await returns; the new effect starts a new loop. No double loop. | PASS |
| 4 | **timeline / playback speed a11y** | track div (lines 349-362): `role="slider"` + `tabIndex={0}` + `aria-label="Video timeline"` + `aria-valuemin/max/now` + `aria-valuetext={fmtSec(current)}` + `onKeyDown` (ArrowLeft/Right ±5s). Speed buttons (lines 437-450): `aria-pressed={rate === r}`. Play button (lines 338-347): `aria-label={playing ? "Pause" : "Play"}`. | PASS |
| 5 | **Responsive breakpoints** | CoachView: `md:h-dvh` / `md:overflow-hidden` / `md:flex-row` / `md:w-[65%]` + `md:w-[35%]` / `h-[60vh] md:h-auto` (vertical stacking on mobile + chat fixed at 60vh). Report: `md:col-span-{8,4,7,5}` + `md:flex-row` + `hidden md:flex` (bento grid collapses to a single column on narrow screens). Upload: `lg:grid-cols-12` + `lg:col-span-{8,4}` (single column on narrow screens). Processing: `md:flex-row` + `md:items-center` (footer), `md:inline` (top bar subtitle). Breakpoint strategy is consistent and usable on mobile. | PASS |

---

## Upload folder memory bug localization (PRD §8 #13)

### Conclusion: not a code-level bug — native browser behavior, no "shared key" to fix

**Search results**: none of the following exist anywhere in `webapp/frontend/`:
- `localStorage` / `sessionStorage` calls (zero grep hits)
- `showOpenFilePicker` / File System Access API
- `webkitdirectory` attribute
- Custom path memory / directory handle persistence

**Actual mechanism**: both `<input type="file">` elements are bare HTML elements:
- Video: `app/page.tsx:369-375`, `accept="video/mp4,video/*"`, has `ref={inputRef}`
- CSV: `app/page.tsx:485-491`, `accept=".csv,text/csv"`, no ref

The file picker in Chromium-based browsers (Chrome / Edge / Brave) remembers the "last used directory" at the OS level, and this memory is **shared across the file inputs of all same-origin pages** (regardless of `accept`, and regardless of the input's `id` / `ref`). When the user first selects a video (e.g. `D:\Recordings\`) and then clicks CSV upload, the picker opens in `D:\Recordings\` rather than the directory where the CSV lives — this is the "shared" phenomenon described in the PRD.

**This is not a code bug; it is default browser behavior**. There is no code-level issue of a "shared localStorage key" or "shared input default path".

### Fix options (requires new functionality, not a simple patch)

**Option A (recommended, progressive enhancement)**: File System Access API + IndexedDB
1. Detect whether `window.showOpenFilePicker` is available (supported by Chrome/Edge; not supported by Firefox/Safari)
2. Replace `<input type="file">` with `showOpenFilePicker({ id: 'video-dir', startIn: ... })`, where the `id` parameter makes the browser **remember directories separately per input purpose**
3. Firefox/Safari fall back to a regular `<input type="file">`

This is actually a feature already built into Chromium 124+ — the `id` parameter of `showOpenFilePicker` lets the browser remember directories separately per picker identity, with no need for IndexedDB.

**Option B (lightweight but unreliable)**: rely on the `accept` attribute
Some older Chromium versions remember directories separately per `accept` filter. The two inputs currently already have different `accept` values (`video/*` vs `.csv`), so on some browsers they may already be remembered separately. But this is unreliable and cannot serve as the fix.

**Option C (zero code)**: documentation note
Add a one-line hint on the upload page: "We recommend selecting the CSV first, then the video" — because the CSV directory is more likely to be fixed (the KovaaK's export directory), while the video directory varies more.

**Recommendation**: Option A is the right solution, but it falls within PRD v1 feature development scope (requires a new upload component + capability detection + fallback), so it is not suitable to patch directly as a "bug fix". It should be handled together with the upload component refactor in IA redesign → writing-plans.

### Key file paths
- Upload page: `webapp/frontend/app/page.tsx` (DropZone component line 302-415, FileField component line 455-494)
- CSV parsing: `webapp/frontend/lib/csv.ts`
- API calls: `webapp/frontend/lib/api.ts` (`uploadVideo` line 50-82)
- Styles: `webapp/frontend/app/globals.css` (no-scrollbar / pulse-ring definitions)

---

## Appendix: Component architecture overview

```
app/
├── layout.tsx              # Root layout (font loading + skip link + Material Symbols CDN)
├── page.tsx                # Upload page (DropZone + NumberField + FileField + form)
├── not-found.tsx           # 404 page
└── sessions/[id]/
    ├── page.tsx            # Processing page (polling + pipeline + coach tips + progress bar)
    ├── report/
    │   ├── page.tsx        # RSC server component (status gate + fetch)
    │   ├── ReportView.tsx  # Client view (hero + bento grid + IssueCard + MetaLine)
    │   └── loading.tsx     # Suspense skeleton
    └── coach/
        ├── page.tsx        # RSC server component (status gate + fetch + archetype label)
        ├── CoachView.tsx   # Client view (videoRef + VideoPane + ChatPane + MessageBubble)
        └── loading.tsx     # Suspense skeleton

components/
└── PlotlyChart.tsx         # react-plotly.js wrapper (dynamic import, ssr: false)

lib/
├── api.ts                  # fetch-based API client (uploadVideo / getSession / chat / timeline / video URL)
├── csv.ts                  # Client-side KovaaK CSV config block parsing (parseKovaaKConfig)
└── types.ts                # TypeScript mirror of backend dataclasses (snake_case passed through directly)
```

**4 routes** (upload / processing / report / coach), no history / login (IA redesign spec → writing-plans pending). Total about 2947 lines of TS/TSX.
