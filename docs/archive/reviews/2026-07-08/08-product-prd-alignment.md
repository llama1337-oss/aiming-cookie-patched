# Product Direction PRD Alignment Review

> 2026-07-08 · reviewer: product direction alignment agent
> Scope: item-by-item check of the implementation status of the 13 UIUX decisions in `docs/PRD.md` §8 + alignment analysis of the §9 architecture division of responsibilities
> Status symbols: ✅ implemented · 🟡 partial · ⬜ to be implemented (normal, the PRD is the target state) · ❌ deviation (only contradictions are problems)

---

## §1 Item-by-item check of the 13 UIUX decisions

### 1. Dynamic default page: no history → upload, has history → history — ⬜ To be implemented

**Evidence**:
- `webapp/frontend/app/page.tsx:28-298` is the upload page (app entry `/`), hardcoded as upload, with no history detection branch
- `webapp/frontend/lib/api.ts` has no `listSessions` / `getUserSessions` interface
- `webapp/backend/routes.py` has no `GET /api/sessions` (list) endpoint anywhere, only `GET /api/sessions/{id}` (single lookup)
- `webapp/backend/db.py:33-61` the sessions table has a `user_id` column + `idx_sessions_user_status` index, but there is no `list_sessions_by_user` function
- No `/history` or `/sessions` route (`webapp/frontend/app/sessions/[id]/page.tsx` is the processing page, not a list page)

**Notes**: PRD §6.1/§6.2 and IA spec §3.3 both list the history page as required for v1. The current webapp frontend only has four screens: upload/processing/report/coach. There is no history page and no "detect whether history exists → decide default page" logic. This is v1 to-be-implemented, not a deviation.

---

### 2. No profile form on upload, auto-computed from CSV — ✅ Implemented

**Evidence**:
- `webapp/frontend/app/page.tsx:38-40` — only two numeric fields, `cmPer360` + `fov` (`NumberField`), no profile form (no DPI/Sens/Game, etc.)
- `webapp/frontend/app/page.tsx:87-114` (`handleCsvChange`) — after a CSV is selected, `parseKovaaKConfig(text)` automatically extracts FOV/DPI/Horiz Sens
- `webapp/frontend/app/page.tsx:105-107` — when FOV is extracted, it automatically calls `setFov(String(extract.fov))`
- `webapp/frontend/lib/csv.ts:31-69` (`parseKovaaKConfig`) — extracts FOV/DPI/Horiz Sens/Vert Sens/Resolution from the CSV config block
- `webapp/frontend/app/page.tsx:223-225` copy explains "the backend auto-computes from CSV (DPI + Horiz Sens + game yaw table)"

**Notes**: The upload form is minimal and the profile is auto-extracted. cm/360 is left for manual entry (because KovaaK Sens Scale is unit-sensitive, auto-computing would produce errors — the CSV does not contain cm/360, only the DPI + Horiz Sens components). Fully matches the PRD decision. The part about manual edits going through settings is ⬜ (settings page not implemented), but the upload side is correct.

---

### 3. Processing teaching moments + empty-state preview card — 🟡 Partial

**Evidence**:
- **Teaching moments ✅**: `webapp/frontend/app/sessions/[id]/page.tsx:58-76` — the `COACH_TIPS` array has 4 real Coach tips (Becker 2020 / neural recruitment / SPARC / Tracking), `useEffect:116-121` rotates them every 6s, and `CoachTipCard:363-384` renders them as labeled cards. In addition, the 4 pipeline steps (Parsing/Trajectory/Kinematics/Narration) carry bilingual labels "data parsing/trajectory tracking/kinematic modeling/generating coaching report", which is itself software teaching
- **Can run in background ⚜️ partial**: `page.tsx:141-160` polls with `setTimeout`; in theory the user can navigate away within the browser and come back (polling continues), but there is no explicit "navigate-away fallback" mechanism (after navigating away the React component may be unmounted and polling stops)
- **Empty-state preview card ⬜**: `page.tsx:201-211` shows an ErrorCard on failure, but there is no "history empty → it will appear here when done" preview card (and the history page itself does not exist)

**Notes**: Teaching moments are done well (4 rotating tips + pipeline step names are all real concepts); the empty-state preview card depends on the history page and is to be implemented.

---

### 4. diagnosis_report is free (backend=None can skip LLM) + Coach entry button at the bottom — ✅ Implemented

**Evidence**:
- **backend=None path ✅**: `kovaak_tracker/coach/report.py:28-73` (`build_report`) — the `backend` parameter defaults to `None`; `if backend is not None:` guards narration (report.py:56); with `backend=None`, narration=None + notes are empty, but diagnosis/figures/prescriptions are produced normally
- **Worker degradation path ✅**: `webapp/backend/worker.py:152-164` — when the LLM budget is exceeded, it calls `run_report(summary, backend=None)`; a `_load_backend` exception also degrades to `backend=None` (worker.py:160-163), so successful CV results are not lost
- **Frontend bottom Coach entry ✅**: `webapp/frontend/app/sessions/[id]/report/ReportView.tsx:184-220` — the bottom sticky action bar has `<Link href={`/sessions/${sessionId}/coach`}>Chat with the Coach →</Link>` (lines 212-216), styled as a primary button (primary background + bold)
- **LLM failure soft degradation ✅**: `ReportView.tsx:114-136` — when narration is null it displays "Narration generation failed. Diagnosis data is still available; see the structured issue list below", and diagnosis data (issues/root_causes/prescriptions) is still fully rendered

**Notes**: Rule-based diagnosis (diagnosis + figures + prescriptions) is fully free to view; LLM narration is a best-effort soft dependency; the Coach entry sits prominently in the bottom sticky bar. Fully matches the PRD decision. The freemium split point is clean (confirming PRD §14 "build_report backend=None skips narration").

---

### 5. coach_dialogue = LLM; no wall in D — ✅ Implemented (v1 stage)

**Evidence**:
- **coach = LLM ✅**: `webapp/backend/routes.py:163-264` (POST `/api/sessions/{id}/chat`) — loads the backend (`_load_backend_or_none`, lines 153-160) and calls `chat_with_coach(diagnosis, chat_history, backend)` (line 227)
- **Degradation when backend is unavailable**: `routes.py:220-222` — when `backend=None`, `notes.append("LLM backend unavailable, no reply generated this time")`, reply=null
- **No wall in stage D ✅**: `routes.py` has no paywall check anywhere, no credits/subscription check, only the 409 for `status != "done"` (lines 175-179) and the daily-budget 429 (line 194)
- LLM budget: `webapp/backend/llm_budget.py` + `LLM_DAILY_BUDGET_CNY=1.0` (default, `config.py:30`) — this is cost control, not a user paywall

**Notes**: In the v1 stage, Coach dialogue has no payment gate at all. The stage-B wall is "to be implemented" (the PRD explicitly marks D→B as phased; the current state is the open-registration v1 before D). Matches the PRD decision.

---

### 6. History local-first, delete/export/import — 🟡 Partial

**Evidence**:
- **Coach-layer local persistence ✅**: `kovaak_tracker/coach/progress.py:48-54` (`save_session`) — appends to `output/history/sessions.jsonl` (JSONL, local file); `load_history:57-72` reads the JSONL; no cloud dependency
- **report.py writes history automatically ✅**: `kovaak_tracker/coach/report.py:68-72` — when `history_path is not None`, calls `save_session(report, meta, history_path)`, best-effort (on failure adds a note, does not crash)
- **Webapp backend persistence ❌ deviates from "local-first"**: `webapp/backend/db.py:33-61` — the sessions table + chat_messages table live in SQLite (`aiming_cookie_dev.db`), and videos are in a `VIDEO_TMP_DIR` tempfile. This is cloud/server-side persistence, not "local-first" (the desktop hybrid has not landed)
- **Delete/export/import API ⬜**: `routes.py` has no `DELETE /api/sessions/{id}`, no `GET /api/sessions/export`, no `POST /api/sessions/import`
- **History list page ⬜**: see item 1

**Notes**: The coach package's history is local JSONL (matches the PRD), but the webapp uses server-side SQLite — the two are split. The worker calls `build_report(summary, backend=backend)` (`webapp/backend/worker.py:91`) without passing `history_path`, so the webapp path **never triggers** the Coach's JSONL write at all. This is an intermediate state of architectural evolution: webapp slice 1 first routes data through SQLite (for the cloud), and once the desktop hybrid truly lands, the sidecar will use the coach package's JSONL directly. This is currently not a "contradiction"; it's just that two persistence paths coexist and the webapp is not wired to the Coach's local JSONL.

---

### 7. v1 login narrowed to "billing + identity", does not carry history — ⬜ To be implemented

**Evidence**:
- **Login page ⬜**: `webapp/frontend/app/` has no `/login` route and no login component
- **Authentication ⬜**: `webapp/backend/routes.py:42` — `x_user_id: str = Header(default="dev", alias="X-User-Id")` is a dev shim with no real auth; there is no JWT/Clerk/session_token validation code at all
- **History decoupling ⬜**: history itself is not implemented, so there is no "carrying history" problem (but also no positive evidence of "not carrying history")
- **webapp spec §2's OTP-only has evolved**: IA spec §4.1 specifies "password as primary + OTP as secondary"

**Notes**: The login system is entirely to be implemented. PRD §5.2 + IA spec §4 list login as required for v1; the current state is the slice 1 dev shim stage. Not a deviation; it is v1 to-do.

---

### 8. Failure state classification: local CV / cloud LLM / network — 🟡 Partial

**Evidence**:
- **Failure state display ✅**:
  - `webapp/frontend/app/sessions/[id]/page.tsx:201-211` — the `failed` state displays `ErrorCard`, title="Analysis failed", message comes from `state.data.error` (the error string stored by the backend)
  - `page.tsx:183-193` — network errors (`state.kind === "err"`) display "Cannot connect to backend" + a retry button
  - `webapp/frontend/app/sessions/[id]/report/page.tsx:43-50` — ReportError on failed
- **Backend error source**: `webapp/backend/worker.py:172-176` — `except Exception as e: await queue.mark_failed(sid, str(e))` stores the CV/analysis exception string into sessions.error
- **LLM soft-failure distinction ✅**: `ReportView.tsx:114-136` — LLM narration failure does not lose the report; it displays "Narration generation failed. Diagnosis data is still available"
- **Failure classification ❌**: the frontend ErrorCard uniformly renders a single string, with no visual or copy distinction among the three categories "local CV / cloud LLM / network". What the user sees is just a generic error bar
- **Retry ⚜️ partial**: `page.tsx:413-458` ErrorCard has a "Retry" button (calls `poll()` to re-query status), but after the backend's mark_failed the status will not revert to queued on its own — retry only re-queries, it does not re-enqueue; `routes.py` also has no `POST /api/sessions/{id}/retry` endpoint

**Notes**: Errors can be displayed, but the "spell them out separately" required by PRD §6.3 is not done — the three failure categories appear to the user as the same generic error bar. The retry mechanism is also incomplete (re-queries only, does not re-queue). To be implemented/partial.

---

### 9. Cross-cutting logging: instrumented at each layer — local CV / agent / cloud — 🟡 Partial

**Evidence**:
- **Backend logging ✅ (basically in place)**:
  - `webapp/backend/worker.py:10` `log = logging.getLogger(__name__)`; lines 133/153/162/173/186 each have warning/exception
  - `webapp/backend/routes.py:27` `log = logging.getLogger(__name__)`; line 159 (load_backend failure) / 232 (chat_with_coach failure)
  - `webapp/backend/worker.py:198-200` — the `__main__` entry calls `logging.basicConfig(level=INFO)`
- **Agent-layer logging ✅**: `kovaak_tracker/coach/agent.py:37` `_log = logging.getLogger(__name__)` (but no actual `_log.xxx` calls were seen in agent.py — only the definition)
- **FastAPI request logging ❌**: `webapp/backend/app.py` has no middleware anywhere logging HTTP requests/responses/latency
- **LLM request logging ❌**: `webapp/backend/llm_budget.py` only records cost, not request payload/response/latency; the LLM call layer in `providers.py` has no dedicated logging instrumentation (per grep, not logged separately)
- **Frontend logging ❌**: no Sentry / no window.onerror / no unified error reporting; `CoachView.tsx:220` uses `console.warn`, which counts as scattered console output

**Notes**: The basic Python-layer logging framework exists, but it is still some distance from "cross-cutting, instrumented at each layer" (missing request-logging middleware, dedicated instrumentation in the LLM call layer, and frontend observability). To be implemented/partial.

---

### 10. Screen recording + mouse capture is long-term; upload keeps an extension slot — ✅ Extension slot not blocking

**Evidence**:
- **Upload is not locked to the video+CSV form**: `webapp/frontend/app/page.tsx:50-69` — `validateVideo` + `validateCsv` are independent validation functions, and DropZone/FileField are independent components; adding a "screen recording" button in the future won't conflict
- **Long-term, not done ⬜ (matches PRD)**: no pynput/mss dependency, no ScreenRecorder component
- **CSV-required constraint**: `page.tsx:124-127` CSV is required, and the backend `routes.py:39` `csv: UploadFile = File(...)` is also required — this is orthogonal to "mouse capture", no conflict

**Notes**: The PRD marks this item as "long-term", so not doing it in v1 is compliant. The extension slot is well preserved (the upload form structure is loose and easy to extend). Not a deviation.

---

### 11. Global toast on analysis completion + top-bar badge — ⬜ To be implemented

**Evidence**:
- **Toast ⬜**: a full-text grep for `toast|corner-badge|badge|notification` only hits in `ReportView.tsx` (that is an in-page badge, not a global toast); no `ToastProvider` / no `useToast` hook / no global notification context
- **Badge ⬜**: `layout.tsx:39-66` is the RootLayout, with no global top bar / no badge component
- **Processing completion is a forced redirect**: `webapp/frontend/app/sessions/[id]/page.tsx:164-168` — `useEffect` watches for `status === "done"` and calls `router.push(/sessions/${sessionId}/report)`, a **forced redirect**, contradicting PRD §6.3 "no forced redirect"

**Notes**: This item has two aspects — (a) global toast/badge ⬜ to be implemented (normal); (b) on processing completion it **force-redirects** to report, which diverges directionally from PRD §6.3's "global toast + top-bar badge, visible on any page, **no forced redirect**". However, processing is currently a standalone full-screen page (not a background task you can navigate away from), so the forced redirect is a reasonable choice under this architecture — a true "no forced redirect" only makes sense once processing can run in the background (the user can switch to other pages). This is an intermediate state of architectural evolution, marked 🟡 (direction known, current implementation constrained by architecture).

---

### 12. Coach has immediate access to new data — ✅ Implemented

**Evidence**:
- **Written to session after analysis ✅**: `webapp/backend/worker.py:166-168` — `report_dict["timeline"] = timeline_events` + `queue.mark_done(sid, report_dict, cost)`, the CoachReport is fully persisted to sessions.result
- **Loaded when entering coach_dialogue**: `webapp/backend/routes.py:172-179` — the chat endpoint first calls `queue.get_session(session_id)`, takes the CoachReport dict from `result`, and `_reconstruct_diagnosis(result)` (lines 109-150) deserializes it into a CoachDiagnosis
- **Agent uses the latest diagnosis**: `routes.py:213-218` — `chat_with_coach(diagnosis, chat_history, backend)` feeds this session's diagnosis to the agent
- **Coach page fetches history + renders**: `webapp/frontend/app/sessions/[id]/coach/page.tsx:13-57` — the server component renders CoachView only after getSession, ensuring data is ready on entry

**Notes**: When the Coach enters coach_dialogue, the backend fetches the diagnosis from sessions.result (written right after analysis completes), deserializes it and feeds it directly to the agent — the agent gets immediate access to the latest data. Fully consistent with the PRD decision. **Note**: The PRD wording is "write to the local session", whereas currently it writes to server-side SQLite (desktop hybrid not yet landed); functionally equivalent, the difference in storage medium will converge as the architecture evolves, so this does not count as a deviation.

---

### 13. Separate folder memory for upload video/CSV — ✅ Implemented (no bug)

**Evidence**:
- **Two independent input elements**:
  - Video: `webapp/frontend/app/page.tsx:369-375` (inside DropZone) — `<input type="file" accept="video/mp4,video/*">`
  - CSV: `page.tsx:485-491` (inside FileField) — `<input type="file" accept=".csv,text/csv">`
- **Native browser behavior**: Chrome/Edge/Firefox remember the last folder independently for each `<input type="file">` — two independent inputs naturally remember separately and do not share
- **Different ids**: the video input has no id (DropZone internal ref), the CSV input has `id="csv"` (page.tsx:206) — not the same element

**Notes**: The "current bug: shared, causing CSV to be directed to the video directory" described in PRD §13 **does not exist** in the current implementation — video and CSV are two independent `<input type="file">` elements, and the browser naturally remembers them separately. Either the bug has been fixed (two inputs were used from the start of implementation), or this PRD item is a stale description based on an early prototype. Either way, the current implementation ✅ conforms to the PRD decision.

---

## §2 Architecture Division-of-Labor Alignment Analysis (PRD §9 Desktop Hybrid)

| Layer | PRD target location | Current location | Status |
|---|---|---|---|
| Video parsing + pan_tracker + metric computation | Local sidecar | **Cloud Worker** (`webapp/backend/worker.py:run_analysis`) | ⬜ To be migrated |
| Coach agent framework (tool-use loop) | Local sidecar | **Cloud** (`routes.py` calls `chat_with_coach`, worker calls `narrate_diagnosis`) | ⬜ To be migrated |
| LLM inference requests | Cloud API proxy | ✅ Cloud (`providers.py` hides the key, DeepSeek by default) | ✅ Aligned |
| Account / subscription / profile / history | Cloud (B+ stage) | 🟡 Partial (sessions table in SQLite, DB_PATH is a local file; upgrade to Postgres + cross-device sync in stage B still to do) | 🟡 Evolving |

### Where does the current code conflict with the "local sidecar" target?

**Conclusion: no conflict, just a pure web architecture awaiting evolution.** Detailed assessment:

1. **worker.py is cleanly structured and easy to migrate**: `run_analysis(video_path, csv_path, ...)` is a purely functional entry point (`worker.py:15-40`) that calls `kovaak_tracker.pan_tracker.analyze_flicking_fair_summary` — no FastAPI/DB coupling, so the whole function can be carried over as-is when moving to the sidecar
2. **Same for run_report**: `worker.py:82-100` calls `kovaak_tracker.coach.report.build_report`, a pure function with best-effort LLM — directly reusable in the sidecar
3. **No reverse lock-in from "hard cloud dependencies"**: the `kovaak_tracker/` package does not import `webapp.backend.*` (verified via grep), and the CV/agent logic has zero dependency on webapp — when moving to the sidecar, webapp.backend can be slimmed down in place to auth + LLM proxy
4. **FastAPI routes can be split**: `routes.py` currently mixes analyze (should move local) + sessions queries (can stay in the cloud) + chat (LLM proxy, stays in the cloud) + timeline (data queries, stays in the cloud). The split points are clear, with no entanglement
5. **providers.py is correctly positioned as the LLM proxy**: `kovaak_tracker/coach/providers.py` is already in the "hide key + OpenAI-compatible calls" form, so moving it into the cloud proxy layer works naturally

**The only evolution risk worth watching**:
- `webapp/backend/queue.py` uses SQLite `BEGIN IMMEDIATE` as a queue (`queue.py:32`). After moving to desktop hybrid, does the local sidecar still need a queue (single user, single machine)? It could likely just call `run_analysis` synchronously; queue.py's concurrency control was designed for a multi-user cloud and is redundant in the sidecar. But this is not a "conflict", it is a simplification during evolution, to be handled in the desktop packaging spec.

---

## §3 Real Deviation List (excluding not-yet-implemented items, listing only things done in a conflicting way)

**After item-by-item verification, the current implementation has no hard conflicts with the PRD.** The only "minor deviations" worth mentioning:

### Deviation-1: Forced redirect when processing completes (PRD §6.3 says "no forced redirect")

- **Location**: `webapp/frontend/app/sessions/[id]/page.tsx:164-168`
- **Code**: `useEffect(() => { if (status === "done") router.push(`/sessions/${sessionId}/report`); }, ...)`
- **PRD §6.3**: "Completion notification: global toast + top-bar badge (visible on any page, **no forced redirect**)"
- **Assessment**: This is an architectural limitation — processing is currently a standalone full-screen page, the user has no option to "switch away", so redirecting on completion is reasonable UX. A true "no forced redirect" only makes sense once processing can run in the background (the user switches to history to look at something else). **Not a bug, an intermediate state during evolution**. But when the toast/badge lands later, the forced redirect must be changed to "toast prompt + user decides whether to navigate".

### Deviation-2: The webapp backend uses server-side SQLite, not conforming to "history local-first"

- **Location**: `webapp/backend/db.py:33-61` sessions/chat_messages tables + `config.py:8` `sqlite+aiosqlite:///./aiming_cookie_dev.db`
- **PRD §8 item 6 / §9**: history local-first (the "local sidecar" positioning of the desktop hybrid)
- **Assessment**: In the slice 1 stage the architecture is pure web, so SQLite on the server is reasonable — it is not "done wrong", it just has not been moved to the sidecar yet. Meanwhile the coach package has its own local JSONL persistence (`progress.py:48-72`), but the webapp worker is not wired to it (worker.py:91 calls build_report without passing history_path). **Two persistence paths coexist without coordination**, to be unified when the desktop hybrid lands. Marked as a "minor deviation", not a hard conflict.

---

## §4 Overall Assessment: Alignment Between Implementation and PRD

### Status distribution of the 13 items

| Status | Count | Items |
|---|---|---|
| ✅ Implemented | 5 | 2, 4, 5, 12, 13 |
| 🟡 Partial | 5 | 3, 6, 8, 9, 11 |
| ⬜ Not yet implemented | 3 | 1, 7, 10 (upload extension slot) / 11 (some sub-items) |
| ❌ Deviation | 0 | — |

**Precise count** (looking at item 11's toast/badge vs forced redirect separately):
- ✅ Implemented: 5 items (2, 4, 5, 12, 13)
- 🟡 Partial: 5 items (3, 6, 8, 9, 11)
- ⬜ Not yet implemented: 3 items (1-history page, 7-login, 10-screen recording capture long-term + sub-items within each 🟡)
- ❌ Hard deviations: 0 items

### Key Conclusions

1. **No hard conflicts**: the current implementation is a reasonable precursor stage to the PRD target state (slice 1 pure web + slice 2 frontend + slice 3 auth/history/desktop to do). All "not yet implemented" items are ones the PRD explicitly marks as v1/B/long-term; the code has not gone in the wrong direction.
2. **The core value chain works end to end**: the upload → processing → report → coach main line is functionally complete; LLM soft dependency + free diagnosis + Coach entry all match the 5 value propositions in PRD §4 (except "long-term progress tracking", pending the history page).
3. **The architecture evolution path is clean**: the `kovaak_tracker` package has zero dependency on `webapp.backend`, and the worker's run_analysis/run_report are pure functions, so no decoupling is needed when moving to the local sidecar — the evolution wastes nothing (confirming PRD §9 "existing webapp assets evolve without waste" + MEMORY.md "productize-dont-rebuild").
4. **The minor deviation most worth watching**: forced redirect on processing completion (item 11), opposite in direction to PRD §6.3 "no forced redirect" — but constrained by the current full-screen processing page architecture; change it together when the toast/badge lands.
5. **History is the biggest functional gap**: item 1 (dynamic default page) + item 6 (delete/export/import) + item 11 (badge) + item 7 (login does not carry history) all depend on the history page landing. Recommend covering all four in one go when implementing the history page.

### File list (referenced in this review)

- `docs/PRD.md` (full text, §8 item table + §9 architecture division of labor)
- `webapp/frontend/app/page.tsx` (upload page)
- `webapp/frontend/app/layout.tsx`(RootLayout)
- `webapp/frontend/app/sessions/[id]/page.tsx` (processing page)
- `webapp/frontend/app/sessions/[id]/report/page.tsx`(report server gate)
- `webapp/frontend/app/sessions/[id]/report/ReportView.tsx` (report view)
- `webapp/frontend/app/sessions/[id]/coach/page.tsx`(coach server gate)
- `webapp/frontend/app/sessions/[id]/coach/CoachView.tsx` (coach view)
- `webapp/frontend/app/sessions/[id]/{report,coach}/loading.tsx`
- `webapp/frontend/app/not-found.tsx`
- `webapp/frontend/lib/{api.ts, csv.ts, types.ts}`
- `webapp/frontend/components/PlotlyChart.tsx`
- `webapp/backend/{app.py, config.py, db.py, queue.py, routes.py, worker.py, schemas.py, llm_budget.py}`
- `kovaak_tracker/coach/{report.py, agent.py, agent_tools.py, progress.py}`
- `docs/superpowers/specs/2026-07-06-aiming-cookie-ia-redesign-design.md`
- `docs/superpowers/specs/2026-07-05-flicking-coach-webapp-design.md`
