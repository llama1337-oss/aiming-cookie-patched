# Webapp Frontend Review — 2026-07-09

> Reviewer: Claude Code agent (read-only, deep dive)
> Scope: all of `webapp/frontend/` (Next.js 16 + React 19 + Tailwind v4, 4 routes: upload / processing / report / coach)
> Basis: PRD §6 core experience flow + §8 13 UIUX decisions; supplements yesterday's 05-webapp-frontend.md review

---

## Health: B+ (good; deep dive found new issues)

Code quality is solid overall — clear component decomposition, strict typing, strong a11y awareness. Yesterday's review already verified that all five 07-07 fixes pass. This deep dive adds a **Critical decision conflict** (forced redirect on processing vs PRD) + a **High functional gap** (missing history page) + several React correctness issues. No Security Critical.

| Severity | Count |
|------|------|
| Critical | 1 |
| High | 1 |
| Medium | 6 |
| Low | 4 |

---

## Critical

### C1. Forced redirect on Processing completion violates PRD §6.3 "no forced redirect"

**File**: `app/sessions/[id]/page.tsx:164-168`

**Code**:
```typescript
useEffect(() => {
  if (state.kind === "ok" && state.data.status === "done") {
    router.push(`/sessions/${sessionId}/report`);
  }
}, [state, sessionId, router]);
```

**Problem**: The current implementation automatically does `router.push` to the report page once analysis completes. **This directly conflicts with PRD §6.3**:
> "Completion notification: global toast + header badge (visible on any page, **no forced redirect**)"

PRD §6.1 core experience flow also states:
> "On completion: global toast + header badge (visible on any page, no forced redirect)"

**Impact**:
1. If the user navigates away from the processing page (e.g., switches tabs), they get forcibly pulled back to the report page, interrupting other work
2. Contradicts the "processing can run in the background" product positioning (PRD §8 #3)
3. Violates the explicit "no forced redirect" product decision

**Recommendation**:
1. Remove the forced `router.push` redirect logic
2. Replace with a toast/badge notification (design: toast content "Analysis complete, view report" with a button; badge: red dot/badge in the header)
3. Keep a "View report" button on the processing page (currently missing, needs to be added) as the user's active exit

**Status**: **Fix immediately** (violates product decision)

---

## High

### H1. Missing History page (largest functional gap)

**File**: all of `webapp/frontend/app/`

**Problem**: The core of the PRD §6.2 return journey:
```
Launch (logged in) → history detected → **history (default page)**
  ├ Trend card + diagnosis list + conversation history
  └ Large "New analysis" button
```

PRD §8 #1 decision:
> "Dynamic default page: no history → upload, has history → history"

**Current state**: `app/page.tsx` is the upload home page (fixed); there is no history route/component. The following features all depend on it:
- Dynamic default-page switching (PRD §8 #1)
- Export/import (PRD §8 #6)
- Badge display (PRD §11 completion notification)
- Trend card (progress.py trend data)

**Impact**:
1. Returning users always land on the upload page and cannot see their history
2. The dynamic default-page branch cannot be implemented
3. The completion-notification badge has nowhere to display
4. The PRD core experience flow is missing

**Recommendation**:
1. Create `app/history/page.tsx` (or change `app/page.tsx` to a dynamic branch that decides what to render based on whether history exists)
2. History page layout:
   - Trend card (trend chart + ④ training plan button)
   - Diagnosis list (archetype label + time for each entry + View report/Continue Coach)
   - Large "New analysis" button → `router.push('/upload')` (create an upload route or keep the current `/`)
3. Backend API: `GET /api/sessions?user_id=X` returns the history list (the backend currently has no such endpoint; needs to be added)

**Status**: **High-priority gap** (blocks the core experience)

---

## Medium

### M1. Incomplete useEffect dependency arrays (exhaustive-deps violation)

**File**: `app/page.tsx:73-85` (handleVideoSelected), `app/page.tsx:87-114` (handleCsvChange)

**Code**:
```typescript
const handleVideoSelected = useCallback(
  (file: File | null | undefined) => {
    clearError();  // calls clearError
    // ...
  },
  [validateVideo],  // ← dependency array lacks clearError
);

const handleCsvChange = useCallback(
  async (e: ChangeEvent<HTMLInputElement>) => {
    clearError();  // calls clearError
    // ...
  },
  [validateCsv],  // ← dependency array lacks clearError
);

const clearError = () => setError(null);  // ← recreated on every render
```

**Problem**: `clearError` is a plain function recreated on every render, but the `useCallback` dependency arrays don't include it. Although `setError` is stable (behavior is correct), this violates the ESLint `react-hooks/exhaustive-deps` rule.

**Impact**:
- No runtime bug (`setError(null)` always does the same thing)
- ESLint warnings
- Theoretical closure risk (will break if `clearError` becomes more complex in the future)

**Recommendation**: Wrap `clearError` in `useCallback`:
```typescript
const clearError = useCallback(() => setError(null), []);
```
Or add it to the dependency array (not recommended; causes the callback to be recreated on every render).

---

### M2. Polling fetch not wired to an AbortSignal

**File**: `app/sessions/[id]/page.tsx:123-136` (`poll` function)

**Code**:
```typescript
const poll = useCallback(async (): Promise<SessionStatus | null> => {
  if (!Number.isFinite(sessionId)) return null;
  try {
    const data = await getSession(sessionId);  // ← no signal passed
    setState({ kind: "ok", data });
    return data;
  } catch (e) {
    // ...
  }
}, [sessionId]);
```

**Problem**: Although the effect has a `cancelled` flag that prevents rescheduling, the underlying fetch still runs to completion. When the user quickly leaves the processing page (e.g., by changing the URL), the leftover fetch completes and its setState is ignored by React 19 (no-op), but the network request is wasted.

**Comparison**: `getTimeline` / `getChatHistory` in `CoachView.tsx` both correctly use `AbortController` (line 215-223, 488-494).

**Impact**: Minor network waste. Does not affect behavior.

**Recommendation**:
```typescript
useEffect(() => {
  const ctrl = new AbortController();
  const loop = async () => {
    if (cancelled) return;
    const data = await poll();  // poll passes ctrl.signal internally
    // ...
  };
  loop();
  return () => {
    cancelled = true;
    ctrl.abort();  // ← cancel the in-flight fetch
    clearTimeout(timer);
  };
}, [poll]);
```
The `poll` function needs to accept a `signal` parameter and pass it to `getSession`.

---

### M3. ChatPane unconditionally scrolls to the bottom on new messages

**File**: `app/sessions/[id]/coach/CoachView.tsx:497-500`

**Code**:
```typescript
useEffect(() => {
  const el = scrollRef.current;
  if (el) el.scrollTop = el.scrollHeight;
}, [history]);
```

**Problem**: Every `history` change forces a scroll to the bottom. If the user is scrolling up to read earlier messages, they get pulled back to the bottom when a Coach reply arrives.

**Impact**: The experience of reading old messages in chat is interrupted (timestamp linking is a core innovation, but having review interrupted is very annoying).

**Recommendation**: Detect whether the user is near the bottom:
```typescript
useEffect(() => {
  const el = scrollRef.current;
  if (!el) return;
  const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
  if (isNearBottom) {
    el.scrollTop = el.scrollHeight;
  }
}, [history]);
```
Or use a ref to store a "has the user manually scrolled" state.

---

### M4. `pulse-ring` animation has no `prefers-reduced-motion` guard

**File**: `app/globals.css:239-250`

**Code**:
```css
@keyframes pulse-ring {
  0%, 100% { box-shadow: 0 0 0 0 rgba(245, 78, 0, 0.35); }
  50% { box-shadow: 0 0 0 6px rgba(245, 78, 0, 0); }
}
.pulse-ring {
  animation: pulse-ring 1.8s ease-out infinite;
}
```

**Problem**: The infinitely looping animation is not disabled under `@media (prefers-reduced-motion: reduce)`. Likewise, Tailwind's `animate-pulse` (processing page line 266, CoachView line 591) has no reduced-motion guard either.

**Impact**: Continuous animation may cause discomfort for users with vestibular disorders. Recommended by WCAG 2.3.3 (AAA).

**Recommendation**:
```css
@media (prefers-reduced-motion: reduce) {
  .pulse-ring, .animate-pulse {
    animation: none !important;
  }
}
```

---

### M5. NumberField has no min/max constraints

**File**: `app/page.tsx:440-449`

**Code**:
```typescript
<input
  id={id}
  type="number"
  inputMode="decimal"
  step="0.01"
  value={value}
  // ← no min/max
/>
```

**Problem**: Users can enter negative or extreme values (e.g., cm/360 = -100, FOV = 9999). The backend validates, but the frontend has no guard.

**Impact**: Users entering bad values only find out after a backend 422.

**Recommendation**: Add `min` attributes — FOV `min={1}` `max={180}`; cm/360 `min={0.1}` `max={200}`. Or do client-side validation before submission.

---

### M6. Timeline markers are inaccessible

**File**: `app/sessions/[id]/coach/CoachView.tsx:389-411`

**Code**:
```typescript
<div
  key={`${ev.type}-${i}`}
  title={ev.label}  // ← has title but cannot be hovered
  className="absolute pointer-events-none"  // ← pointer-events-none
  style={{ ... }}
/>
```

**Problem**: The marker `<div>` has `title={ev.label}` but is `pointer-events-none` with no `tabIndex`, so keyboard users cannot hover to see the label. The `title` attribute is also unreliable on touch devices.

**Impact**: Marker information is unreachable for keyboard/touch users. However, markers are visual aids; the actual event data is in the chat messages.

**Recommendation**: Keep markers purely decorative (`aria-hidden="true"`), or add `role="img"` + `aria-label`. Low priority.

---

## Low

### L1. DropZone's `onError` prop is actually `clearError` (misleading naming)

**File**: `app/page.tsx:186` (passes `onError={clearError}`)

**Problem**: The prop name `onError` implies "callback when an error occurs", but its actual purpose is "clear the error state" (clearing previous errors when the user starts interacting).

**Recommendation**: Rename to `onClearError` or `onInteract`.

---

### L2. CSV `FileField` does not reset `e.target.value`

**File**: `app/page.tsx:485-491`

**Problem**: DropZone's `handleChange` ends with `e.target.value = ""` (line 341), but FileField's CSV input does not. In some browsers, selecting the same CSV file a second time does not trigger `onChange`.

**Recommendation**: Add `e.target.value = ""` at the end of `handleCsvChange`.

---

### L3. Processing page pipeline `grid-cols-4` may be cramped on narrow screens

**File**: `app/sessions/[id]/page.tsx:286`

**Problem**: Fixed 4-column grid; each column contains a 48px badge + English label + Chinese sub-label. At 360px width each column is about 90px, so the Chinese sub-label may wrap.

**Recommendation**: Switch to a 2×2 grid or horizontal scrolling at the `< sm` breakpoint. Low priority.

---

### L4. No Error Boundary component

**File**: all of `webapp/frontend/`

**Problem**: React client component render errors (e.g., the backend returning an unexpected JSON structure) result in a blank screen. There is no `app/error.tsx` or Error Boundary.

**Recommendation**: Add `app/error.tsx` (Next.js App Router-level error boundary).

---

## Positive findings (worth keeping)

### 1. Elegant timestamp-linking implementation
**File**: `app/sessions/[id]/coach/CoachView.tsx`

**Strengths**:
- `parseTimestamps` regex is implemented correctly (greedy ranges + non-overlapping single points)
- `videoRef` lifted to the parent component avoids `window.dispatchEvent` (fix verified yesterday)
- A-B looping is implemented via `activeSeg` + `onTimeUpdate` (line 243-246), with no extra state machine needed

### 2. Correct AbortController usage
**File**: `CoachView.tsx:215-223`, `CoachView.tsx:488-494`

**Strengths**: `getTimeline` and `getChatHistory` both correctly use `AbortSignal`, with `ctrl.abort()` in cleanup.

### 3. Strict type definitions
**File**: `lib/types.ts`

**Strengths**: Fields match backend `schemas.py` (snake_case passed straight through), no mapping-layer errors. `SessionStatusEnum` is type-safe.

### 4. Strong a11y awareness
**Strengths**:
- `role="slider"` + complete `aria-*` attributes (timeline track line 352-357)
- `aria-label` present on buttons/interactive elements
- `focus-visible:ring-2` styles (globals.css line 169-172)
- `sr-only` skip link (layout.tsx line 56-61)

### 5. StrictMode compatible
**File**: `app/sessions/[id]/page.tsx:142-160` (polling effect)

**Strengths**: An effect-local `cancelled` flag prevents double loops on StrictMode double-mount (fix verified yesterday).

---

## Type consistency check (lib/types.ts vs backend/schemas.py)

| Field | types.ts | schemas.py | Status |
|------|----------|------------|------|
| `SessionStatus.id` | `number` | `int` | ✓ |
| `SessionStatus.status` | `SessionStatusEnum` | `str` | ✓ (frontend stricter) |
| `SessionStatus.result` | `CoachReport \| null` | `Optional[dict]` | ✓ |
| `Timeline.fps` | `number` | `int` | ✓ (JS number covers int) |
| `TimelineEvent.type` | `"kill" \| "miss" \| "peak" \| "corrective" \| string` | `str` | ✓ (frontend stricter) |
| `ChatMessage.role` | `"user" \| "assistant"` | `str` | ✓ (frontend stricter) |

**Conclusion**: Type definitions are consistent, and the frontend is stricter (literal types), which is good practice.

---

## Decision items status summary

### 1. Forced redirect on Processing completion
**Current state**: `app/sessions/[id]/page.tsx:164-168` implements a forced `router.push` redirect
**PRD requirement**: No forced redirect (PRD §6.3, §6.1)
**Status**: **Conflict, needs fixing**

### 2. Separate folder memory for Upload
**Current state**: The two `<input type="file">` elements share Chromium's same-origin directory memory (native browser behavior, not a code bug)
**PRD requirement**: Separate memory (PRD §8 #13)
**Status**: **PRD description needs correction** (not a bug, it's default browser behavior; fixing it requires the File System Access API, which is feature development)

---

## Top 3 recommended priority fixes

1. **C1 — Processing forced redirect**: Violates the PRD and affects the core experience flow. Remove `router.push`, replace with toast/badge.
2. **H1 — Missing History page**: Blocks dynamic default page/export-import/badge display. Requires a new route + backend API.
3. **M1 — useEffect dependency arrays**: One-line fix (wrap `clearError` in `useCallback`), eliminates ESLint warnings.

---

## Verification of 07-08 fixed items (inherited from yesterday's conclusions)

| # | Fix item | Status |
|---|--------|------|
| 1 | no-scrollbar / pulse-ring CSS completed | PASS |
| 2 | videoRef lifting + seekTo props | PASS |
| 3 | Polling closure cancelled flag | PASS |
| 4 | timeline / playback speed a11y | PASS |
| 5 | Responsive breakpoints | PASS |

---

## New findings not covered yesterday

| # | Finding | Covered yesterday? |
|---|------|----------|
| 1 | Processing forced redirect vs PRD (Critical) | ✗ |
| 2 | Missing History page (High) | ✗ |
| 3 | Incomplete useEffect dependency arrays | ✗ |
| 4 | ChatPane unconditional scrolling | ✓ (yesterday's M2) |
| 5 | Timeline markers inaccessible | ✗ |
| 6 | Type consistency check | ✗ |

---

## Conclusion

Frontend code quality is B+, and React/Next.js correctness is good overall. The main issues from this deep dive are **PRD alignment gaps** (missing history page, processing forced-redirect conflict) and **React details** (dependency arrays/scroll behavior/animation guards). No Security Critical, no type errors.

**Critical path**:
1. Fix C1 (processing redirect) — yesterday it was noted as "fix when toast/badge lands"; today it is explicitly marked Critical
2. Complete H1 (history page) — the largest functional gap, blocking the core PRD experience
3. Address M1-M4 (React correctness) — low cost, high value
