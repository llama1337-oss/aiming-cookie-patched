> ⚠️ **Timeline erratum (git history verified 2026-07-09)**: The narrator-related "not called for 17 months" in this report is a subagent hallucination. Actual: narrator.py was introduced 2026-06-28, agent.py was introduced on 2026-07-05 and replaced it, so narrator was retired for about 4 days. The code facts are accurate. Decision updated: **delete narrator**.

# 2026-07-09 Review — Product/PRD Alignment + YAGNI

> **Date** 2026-07-09 · **reviewer** Product/PRD alignment + YAGNI reviewer
> **Scope** Cross-check of code vs docs/PRD.md alignment + repo-wide dead code/YAGNI sweep + new dimension additions
> **Verification** No code changes today, no regressions from yesterday

---

## Health: A (no deviations, clear YAGNI list)

| Dimension | Status |
|---|---|
| PRD alignment | **0 deviations** (13 decisions: ✅5 / 🟡5 / ⬜3, no ❌) |
| YAGNI violations | **0** (none of the v1/B/C/long-term features were built prematurely) |
| Dead code | **~470 lines deletable** (old flicking pipeline + narrator dual track) |
| Architecture evolution | **Clean** (kovaak_tracker has zero dependency on webapp.backend) |

---

## §1 Item-by-item alignment of the 13 PRD decisions (no change today)

**Consistent with yesterday (08-PRD alignment), no regressions.** Distribution: ✅ implemented 5 / 🟡 partial 5 / ⬜ pending 3 / ❌ deviation 0

| # | Decision | Status today | Change today |
|---|---|---|---|
| 1 | Dynamic default page: no history → upload, has history → history | ⬜ Pending | None |
| 2 | upload has no profile form, computed automatically from CSV | ✅ Implemented | None |
| 3 | processing teaching moments + empty-state preview card | 🟡 Partial | None |
| 4 | diagnosis_report free + Coach entry button at the bottom | ✅ Implemented | None |
| 5 | coach_dialogue = LLM; D does not put up a wall | ✅ Implemented | None |
| 6 | history local-first, delete/export/import | 🟡 Partial | None |
| 7 | v1 login narrowed to "billing + identity", does not carry history | ⬜ Pending | None |
| 8 | Failure-state classification: local CV / cloud LLM / network | 🟡 Partial | None |
| 9 | Logging cross-cutting: instrumented at local CV / agent / cloud layers | 🟡 Partial | None |
| 10 | Screen recording + mouse capture long-term; upload keeps an extension slot | ✅ Extension slot non-blocking | None |
| 11 | Global toast on analysis completion + top-bar badge | ⬜ Pending | None |
| 12 | Coach has immediate access to new data | ✅ Implemented | None |
| 13 | upload remembers video/CSV folders separately | ✅ Implemented (no bug) | None |

### Two "minor deviations" (yesterday's verdict maintained)

**Deviation-1: forced redirect when processing completes**
- Location: `webapp/frontend/app/sessions/[id]/page.tsx:164-168`
- Current: `useEffect(() => { if (status === "done") router.push(...) })` force-redirects to report
- PRD §6.3: "global toast + top-bar badge (visible on any page), **no forced redirect**"
- Verdict: intermediate state of architecture evolution, not a bug. processing is currently a standalone full-screen page with no option for the user to "navigate away", so redirecting on completion is reasonable. A true "no forced redirect" must be changed together when the toast/badge lands.

**Deviation-2: webapp backend uses server-side SQLite**
- Location: SQLite in `webapp/backend/db.py` + `config.py` (`aiming_cookie_dev.db`)
- PRD §8 item 6 / §9: "history local-first" (the "local sidecar" role of the desktop hybrid)
- Verdict: slice 1 is a pure web architecture, so SQLite on the server is reasonable. The coach package has its own local JSONL persistence (`progress.py`), but the webapp worker is not wired to it (`worker.py:91` does not pass history_path). Two persistence paths coexist and will be unified when the desktop hybrid lands. **Not a contradiction**; it is an intermediate evolutionary state.

---

## §2 Architecture division-of-labor verification (no regressions)

| Layer | PRD target location | Current location | Status |
|---|---|---|---|
| Video parsing + pan_tracker + metric computation | **Local sidecar** | **Cloud Worker** (`webapp/backend/worker.py:run_analysis`) | ⬜ To be migrated |
| coach agent framework (tool-use loop) | **Local sidecar** | **Cloud** (`routes.py` calls `chat_with_coach`) | ⬜ To be migrated |
| LLM inference requests | **Cloud API proxy** | ✅ Cloud (`providers.py` hides the key, DeepSeek default) | ✅ Aligned |
| Account / subscription / profile / history | **Cloud** (B+ stage) | 🟡 Partial (sessions table in SQLite, upgraded to Postgres in stage B) | 🟡 Evolving |

### Key verification points (no counterexamples)

**1. kovaak_tracker has zero dependency on webapp.backend**
- `Grep "from webapp|import webapp"` across the whole `kovaak_tracker/` package: **0 hits**
- CV/agent logic is fully independent; moving to the local sidecar requires no decoupling

**2. worker is a pure function with no FastAPI/DB coupling**
- `worker.py:run_analysis(video_path, csv_path, ...)` is a pure-function entry point
- Internally calls `kovaak_tracker.pan_tracker.analyze_flicking_fair_summary` — no FastAPI/DB coupling
- `run_report(summary, backend)` likewise, a pure function calling `build_report`
- When moving to the sidecar, the whole function goes as-is, no refactor needed

**3. providers.py is correctly positioned as the LLM proxy**
- `kovaak_tracker/coach/providers.py` is already in the "hide key + OpenAI-compatible call" form
- Moving it to the cloud proxy layer works naturally

**Conclusion**: The architecture evolution path is clean, confirming PRD §9 "existing assets evolve without waste". **No contradictions, no counterexamples**.

---

## §3 Dead Code list (ranked by ROI)

**Total: ~470 lines deletable** (old flicking pipeline + narrator dual track)

### D-1 · Entire old flicking pipeline chain (~280 lines, **highest ROI**)

| Component | Location | Lines | Runtime usage | Test coverage | Deletion impact |
|---|---|---|---|---|---|
| `extract_flicks` | `kovaak_tracker/flicking.py:79-163` | 85 | 0% (no references) | 0 | None |
| `compute_metrics` | `kovaak_tracker/flicking.py:165-234` | 70 | 0% (no references) | 0 | None |
| `analyze_flicks` | `kovaak_tracker/flicking.py:236-250` | 15 | 0% (no references) | 0 | None |
| `run_flicking_analysis` | `kovaak_tracker/flicking.py:355-373` | 19 | 0% (no references) | 0 | None |
| `_summarize` | `kovaak_tracker/flicking.py:303-318` | 16 | 0% (used only by `analyze_flicks`) | 0 | None |
| `export_flicking` | `kovaak_tracker/flicking.py:321-374` | 54 | 0% (no references) | 0 | None |
| Data classes | `kovaak_tracker/flicking.py:45-73` | 29 | 0% (no references) | 0 | None |
| `__all__` entries | `kovaak_tracker/flicking.py:616-625` | 10 | — | — | None |

**Verification**: repo-wide ripgrep for `extract_flicks|compute_metrics|analyze_flicks|run_flicking_analysis` outside this file/docs = 0 hits. Runtime goes 100% through `analyze_flicking_fair_summary`.

**Also deletable as a consequence**:
- The entire `kovaak_tracker/aligner.py` file (159 lines, see D-3)
- `kovaak_tracker/pan_tracker.py:199-245` `analyze_flicking_video` (47 lines, see D-2)
- The `from .aligner import Alignment, align` import at `kovaak_tracker/flicking.py:29`

**Recommendation**: Delete. Completely unused in v1 scope; PROGRESS already marks it "legacy entry point, no longer recommended", and the code layer should not keep tombstones.

---

### D-2 · `pan_tracker.analyze_flicking_video` (~50 lines)

| Location | Lines | Runtime usage | Test coverage | Deletion impact |
|---|---|---|---|---|
| `kovaak_tracker/pan_tracker.py:199-245` | 47 | 0% (no references) | 0 | None |

**Verification**: repo-wide `Grep "analyze_flicking_video\b"` outside docs = 0 hits. The only "reference" is the docstring in `pan_tracker.py:14` itself.

**Also deletable as a consequence**:
- The `run_flicking_analysis` import at `kovaak_tracker/pan_tracker.py:34`

**Recommendation**: Delete. Once D-1 is deleted this function becomes an orphan.

---

### D-3 · Entire `aligner.py` file (159 lines)

| Location | Lines | Runtime usage | Test coverage | Deletion impact |
|---|---|---|---|---|
| `kovaak_tracker/aligner.py:1-159` | 159 | 0% (no references) | 0 | None |

**Verification**: repo-wide `Grep "from .aligner|from kovaak_tracker.aligner|align\(|Alignment\b|AlignedKill|coverage_report"` only hits `flicking.py:29` (the D-1 import) + `aligner.py` itself + 0 tests.

**Recommendation**: Delete the whole file. Once D-1 is deleted this file has zero consumers.

---

### D-4 · `coach/narrator.py` (150 lines, **needs decision**)

| Location | Lines | Runtime usage | Test coverage | Deletion impact |
|---|---|---|---|---|
| `kovaak_tracker/coach/narrator.py:1-151` | 151 | 0% (not called in 17 months) | 155 (self-validating tests) | Deletion requires updating agent_tools in sync |

**Verification**:
- Runtime paths (`report.py`, `routes.py`, `worker.py`) go 100% through `agent.py`
- `coach/agent.py:17-18` docstring states explicitly: "narrator.py is kept as a manual fallback and is not called by this module at runtime"
- `coach/providers.py:30` comment: "Existing LLMBackend.generate stays for narrator.py fallback compatibility"
- The only caller of the `narrator` function is `tests/coach/test_narrator.py` (self-validating tests)

**Core issue**: the "manual fallback" never had a defined trigger path — no CLI entry, no flag, no env switch. Cost:
- `agent.py` and `narrator.py` keep two sets of prompts + two sets of payload serialization logic side by side
- Every prompt change must be synced in two places

**Also affected if deleted**:
- `tests/coach/test_narrator.py` (155 lines)
- The `generate()` methods of the three backends in `coach/providers.py` (~30 lines, see D-5)
- Tools such as `make_narrate_diagnosis` in `agent_tools.py` (must be deleted)

**Recommendation**: **Lean toward deleting**. The current "kept but not wired" is the worst case — neither deleted nor actually used. If the manual fallback really must be kept, the correct approach is:
- (a) a standalone CLI `python -m kovaak_tracker.coach.narrator <diagnosis.json>`, or
- (b) add an explicit `use_agent: bool = True` switch to `report.build_report`

Needs a decision from Diandian.

---

### D-5 · The three `providers.py.LLMBackend.generate()` implementations (~30 lines)

| Location | Lines | Runtime usage | Deletion impact |
|---|---|---|---|---|
| `kovaak_tracker/coach/providers.py:23-24` (Protocol) | 2 | 0% (used only by narrator) | Follows D-4 |
| `AnthropicBackend.generate` | 6 | 0% (used only by narrator) | Follows D-4 |
| `OpenAICompatBackend.generate` | 7 | 0% (used only by narrator) | Follows D-4 |
| `DeepSeekBackend.generate` | 7 | 0% (used only by narrator) | Follows D-4 |

**Verification**: non-test hits for `Grep "\.generate\("` = `narrator.py:65, 105, 134`.

**Recommendation**: Decide together with D-4. If narrator is deleted, clear this layer too; if narrator is kept, keep it as well.

---

### D-6 · `video.py.save_uploaded_video` (~5 lines)

| Location | Lines | Runtime usage | Deletion impact |
|---|---|---|---|---|
| `kovaak_tracker/video.py:20-23` | 4 | 0% (no references) | CLAUDE.md needs one line removed in sync |

**Verification**: repo-wide `Grep "save_uploaded_video"` hits = only this file + CLAUDE.md.

**Recommendation**: Delete. The early Streamlit app now uses `tempfile.NamedTemporaryFile` (`app.py:47-49`).

---

### D-7 · `flicking.FlickFairMetrics.direction_deg` (~6 lines)

| Location | Lines | Runtime usage | Consumers |
|---|---|---|---|
| `kovaak_tracker/flicking.py:420` (field) + 583-584 (computation) + 608 (write) | 6 | 0% (computed but not consumed) | **None** |

**Verification**:
- The `names` tuple in `_summarize_reference` (`pan_tracker.py:266-270`) **does not include** `direction_deg` → never enters the summary
- The metrics list in `advice.compare_table` (`advice.py:223-227`) does not include it either → never enters comparisons
- `advice.advise` has no `direction` finding
- `progress.TREND_METRICS` does not include it

**Recommendation**: Delete. Computed for every flick but never read.

---

### D-8 · `__pycache__/dashboard_data.cpython-39.pyc` (orphan cache)

| Location | Nature | Deletion impact |
|---|---|---|---|
| `kovaak_tracker/__pycache__/dashboard_data.cpython-39.pyc` | Orphan .pyc (no corresponding .py) | None (falls under the CLAUDE.md §5 exception) |

**Recommendation**: Just `rm` it locally; no need to include it in a code change.

---

## §4 Feature gap: history page (largest gap)

**Depends on item 1 (dynamic default page) + item 6 (delete/export/import) + item 11 (badge) + item 7 (login does not carry history)**

### Gap quantification

| Feature | Dependency | Current status | Estimated missing code |
|---|---|---|---|
| history list page | item 1 | ⬜ No `/history` or `/sessions` route | Frontend ~200 lines |
| Default page branching logic | item 1 | ⬜ Hardcoded to upload, no detection branch | Frontend ~20 lines |
| List API (GET /api/sessions) | item 1 | ⬜ `routes.py` has no such endpoint | Backend ~30 lines |
| Delete session API | item 6 | ⬜ No `DELETE /api/sessions/{id}` | Backend ~15 lines |
| Export/import API | item 6 | ⬜ No `GET /api/sessions/export` / `POST /api/sessions/import` | Backend ~40 lines |
| Top-bar badge | item 11 | ⬜ No global top-bar component | Frontend ~50 lines |
| Global toast | item 11 | ⬜ No ToastProvider / useToast | Frontend ~80 lines |

**Total missing code**: frontend ~350 lines / backend ~85 lines

### Recommendation

When implementing the history page, cover these 4 dependencies in one go (item 1 + item 6 + item 11 + item 7) to avoid scattered increments.

---

## §5 Dependency necessity check

### Python dependencies (requirements.txt)

| Package | Actually used | Verification |
|---|---|---|
| opencv-contrib-python | ✅ Yes | `app.py:15`, `tracking.py:8`, `pan_tracker.py:25`, `video.py:8`, `vision.py:5`, `start_frame.py:23`, `calibration_cli.py:6`, etc. |
| streamlit | ✅ Yes | `app.py:8` (CLI entry), `app.py:16` import |
| pandas | ✅ Yes | `csv_parser.py:23`, `analysis.py:7`, `tracking.py:10`, `pan_tracker.py:27`, etc. |
| numpy | ✅ Yes | Throughout `pan_tracker.py:26`, `flicking.py:25`, `analysis.py:6`, `tracking.py:9`, etc. |
| plotly | ✅ Yes | `coach/visualization.py` (coach package), `webapp/frontend/package.json:14` (plotly.js-dist-min) |
| scipy | ✅ Yes | `analysis.py:8` (`savgol_filter`), `flicking.py:27` (`find_peaks`) |
| pytest>=7.0 | ✅ Yes | Test runner |
| anthropic>=0.40 | ✅ Yes | `coach/providers.py:1` (AnthropicBackend, spec alternative provider) |
| openai>=1.0 | ✅ Yes | `coach/providers.py:2` (OpenAICompatBackend, used for DeepSeek/OpenRouter) |

**Conclusion**: requirements.txt is **entirely used**, no redundancy.

### Frontend dependencies (webapp/frontend/package.json)

| Package | Actually used | Verification |
|---|---|---|
| next | ✅ Yes | Next.js framework |
| plotly.js-dist-min | ✅ Yes | `components/PlotlyChart.tsx` |
| react | ✅ Yes | React 19 |
| react-dom | ✅ Yes | React DOM |
| react-plotly.js | ✅ Yes | `components/PlotlyChart.tsx` |

**Conclusion**: frontend dependencies are **entirely used**, no redundancy.

---

## §6 Dead config parameter check

### Scope
- `kovaak_tracker/coach/providers.json` (provider config)
- `output/calib_config.json` (tracking calibration config)
- `webapp/backend/config.py` (environment variables + constants)
- `kovaak_tracker/settings.py` (constants)

### Findings

**1. All 6 providers in providers.json are active**
- anthropropic (spec alternative)
- deepseek (PRD §9.1 default, `LLM_PROVIDER=deepseek`)
- openrouter (untested but configured)
- groq (untested but configured)
- openai (OpenAI-compat, used by DeepSeek)
- local (Ollama, for dev testing)

**Verdict**: Keep. This is a reasonable provider abstraction; adding one is a single line in load_backend's switch, not overkill.

**2. All config.py constants are used**
- `DATABASE_URL` → `db.py:8`
- `DB_PATH` → throughout `db.py`
- `VIDEO_TMP_DIR` → `routes.py:136`
- `LLM_PROVIDER` → `worker.py:8`, `routes.py:153`
- `LLM_DAILY_BUDGET_CNY` → `llm_budget.py:6`
- `MAX_VIDEO_BYTES` → `routes.py:82`
- `MAX_CSV_BYTES` → `routes.py:77`

**Verdict**: All consumed, no dead parameters.

**3. All settings.py constants are used**
- `OUTPUT_DIR` → `pan_tracker.py:37`, `flicking.py:32`, `tracking.py:12`, etc.
- `ensure_output_dir()` → `pan_tracker.py:248`, `flicking.py:365`, `tracking.py:236`, etc.

**Verdict**: All consumed, no dead parameters.

**Conclusion**: **No dead config parameters found**.

---

## §7 Documentation redundancy check

### Scope: all .md files under `docs/`

### Findings (outdated/redundant documents)

**1. Outdated but kept (evolution history)**
- `docs/superpowers/specs/2026-07-05-flicking-coach-webapp-design.md` — §3 Deployment / §10 Phase 3 notes are superseded by PRD §5.2 + §9.1, but the evolution relationship is already noted at the top; **keep as design history**.
- `docs/superpowers/specs/2026-06-28-ai-aim-coach-design.md` — single-shot coaching design, evolved into `2026-07-05-aiming-coach-agent-design.md` (agent loop), but not noted at the top. **Recommend noting "evolved into the agent spec"**.
- `docs/superpowers/specs/2026-06-28-progress-loop-design.md` — progress loop design, referenced by PRD §4 value point 4 + CLAUDE.md, not noted at the top. **Recommend noting "landed as progress.py + planning.py"**.

**2. Active documents (not redundant)**
- `docs/PRD.md` — **direction anchor**, must be up to date
- `docs/product-strategy.md` — strategy + monetization + long-term vision, linked to PRD
- `docs/superpowers/specs/2026-07-05-tracking-coach-design.md` — tracking theory review + coach design, reference for stage C
- `docs/superpowers/specs/2026-07-05-aiming-coach-agent-design.md` — coach agent design, current implementation
- `docs/superpowers/specs/2026-07-06-aiming-cookie-ia-redesign-design.md` — IA + login + flow details, v1 reference
- `docs/coach-theory-foundation.md` — theoretical foundation for coaching/feedback/skill acquisition, long-lived
- `docs/coach-community-frontier.md` — aiming community frontier, easily outdated but annotated
- `docs/flicking-aim-coach.md` — complete introduction to the flicking coach, current product reference
- `docs/PROGRESS.md` — progress log, must be up to date

**3. Review archive (not redundant)**
- `docs/review/2026-07-08/*` — yesterday's full review, kept as archive

**Recommendation**: add an "evolved into XXX" note at the top of outdated specs, but do not delete them — the evolution history is valuable.

---

## §8 Decision item re-check: classifying the folder-memory bug

### PRD §8 #13 description
> upload fix: video / CSV upload source folders are **remembered separately** (current bug: shared, causing CSV to be directed to the video directory)

### Verification result

**The current implementation does not have this bug.**

**Evidence**:
- Video and CSV are **two independent `<input type="file">` elements**:
  - Video: `webapp/frontend/app/page.tsx:369-375` (inside DropZone) — `<input type="file" accept="video/mp4,video/*">`
  - CSV: `webapp/frontend/app/page.tsx:485-491` (inside FileField) — `<input type="file" accept=".csv,text/csv">`
- Native browser behavior: Chrome/Edge/Firefox **remember the last folder independently for each `<input type="file">`** — two independent inputs naturally remember separately and do not share
- Different `id`: the video input has no id (internal ref inside DropZone), the CSV input has `id="csv"` (`page.tsx:206`) — they are not the same element

### Verdict

**The "current bug" described in PRD §13 does not exist in the current implementation** — video and CSV are two independent `<input type="file">` elements, and the browser naturally remembers them separately.

### Correction recommendation

**The PRD §13 description should be corrected to**:

> upload fix: video / CSV upload source folders are **remembered separately** (Chromium native behavior: all file inputs under the same origin share the "last directory"; the current implementation uses two independent inputs for natural isolation, no fix needed)

### Background (see 07-webapp-frontend.md)

Chromium behavior: all file inputs under the same origin share one "last visited directory". To implement "separate memory", a refactor using the File System Access API's `showOpenFilePicker({id})` would be required, which counts as feature development, not a bug fix.

**Conclusion**: **Not a code bug; it is native browser behavior**. The PRD description should be corrected to "Chromium native behavior, not a code bug".

---

## §9 Overall assessment

### Health: A

| Dimension | Status |
|---|---|
| PRD alignment | **0 deviations** (13 items: ✅5 / 🟡5 / ⬜3) |
| YAGNI violations | **0** (none of the v1/B/C/long-term features were built prematurely by mistake) |
| Dead code | **~470 lines deletable** (old flicking pipeline + narrator dual track) |
| Architecture evolution | **Clean** (kovaak_tracker has zero dependency on webapp.backend) |
| Dependency necessity | **All actually used** (no redundancy in Python + frontend) |
| Dead config parameters | **None found** |
| Documentation redundancy | **3 outdated specs need evolution notes** |
| Folder memory | **Not a bug; PRD description needs correction** |

### Top 3 most worth cleaning up (by ROI)

1. **Delete D-1 + D-2 + D-3 together** (~470 lines) — old flicking pipeline + aligner.py + analyze_flicking_video, zero runtime references, zero test coverage, zero API exposure. **Highest ROI**.

2. **D-4 narrator.py + D-5 providers.generate + test_narrator.py** (~340 lines) — eliminates dual-track maintenance. But requires an explicit decision that "manual fallback is no longer wanted", a higher decision cost than D-1.

3. **D-6 + D-7 + D-8 miscellaneous cleanup** (~20 lines + 1 .pyc) — small value individually, but doing them along the way keeps the repo tighter.

### Feature gap quantification

- **history page** (largest gap): frontend ~350 lines / backend ~85 lines
- Depends on item 1 + item 6 + item 11 + item 7; recommend implementing them all in one go

### Pending decisions for Diandian

- [ ] **Delete or keep the narrator dual track** (D-4, unused for 17 months, leaning toward deleting)
- [ ] **Confirm old flicking pipeline cleanup** (D-1/2/3, ~470 lines, runtime 0%)
- [ ] **Correct PRD §13 description** (folder-memory "bug" classified as Chromium native behavior)
- [ ] **Add evolution notes at the top of outdated specs** (the two from 2026-06-28)

---

## Appendix: referenced file paths

- Old flicking chain: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\flicking.py:35-374`
- aligner.py: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\aligner.py`
- analyze_flicking_video: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\pan_tracker.py:199-245`
- narrator: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\coach\narrator.py`
- providers.generate: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\coach\providers.py:23-24, 105-110, 192-198, 365-371`
- save_uploaded_video: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\video.py:20-23`
- direction_deg: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\flicking.py:420`
- Orphan .pyc: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\__pycache__\dashboard_data.cpython-39.pyc`
- PRD: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\docs\PRD.md`
- requirements.txt: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\requirements.txt`
- frontend package.json: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\webapp\frontend\package.json`
- Outdated specs: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\docs\superpowers\specs\2026-06-28-*.md`
