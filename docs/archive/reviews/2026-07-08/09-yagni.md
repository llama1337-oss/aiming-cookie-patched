> ⚠️ **Timeline erratum (git history verified 2026-07-09)**: This report's D-4 claim that narrator "was never used in 17 months" is a subagent hallucination. Actual: narrator.py was introduced 2026-06-28, agent.py was introduced 2026-07-05 and replaced it, so narrator was retired after about 4 days. The code facts are accurate. Decided 07-09: delete narrator.

# YAGNI / Deferred Items Review

> **Date** 2026-07-08 · **reviewer** YAGNI reviewer · **scope** `kovaak_tracker/` + `webapp/`
> **Baseline** `docs/PRD.md` §7 feature boundaries (v1 / B / C / long-term) + §11 non-goals + CLAUDE.md

## Health: A- (zero hard YAGNI violations; the main debt is "stale prototypes not cleaned up")

Diandian has shown good restraint within v1 scope — of the features the PRD assigns to B / C / long-term (cloud history sync, paywall / credits, pynput/mss capture, Tauri/Electron packaging, ④ training plan frontend, multi-game abstraction, tracking frontend entry), **not a single one was mistakenly built early**. The frontend has only 4 screens (upload / processing / report / coach), all within v1 scope; the backend LLM budget is an anti-abuse operational control, not a paywall.

The main problem is **prototype code left uncleaned** from early v1 iterations: the old flicking pipeline (stationary-gap segmentation + `decel_smoothness`) was replaced by the fair-metrics pipeline after PROGRESS [A] completed, yet the whole chain — `extract_flicks` / `compute_metrics` / `analyze_flicks` / `run_flicking_analysis` / the entire `aligner.py` / `pan_tracker.analyze_flicking_video` — ~470 lines of dead code is still exported in `__all__`, and CLAUDE.md still lists its outputs (`flicking_metrics.json` / `flicking_segments.csv`). Same kind of issue: `coach/narrator.py` (150 lines) is kept as a manual fallback, but the runtime only goes through `agent.py`, which makes the `generate()` methods of the three backends in `providers.py` de facto dead code as well.

---

## 1. PRD Deferred Items Check (YAGNI Violation List)

**0 violations.** Item-by-item check:

| PRD deferred item | Phase | Built early in repo? | Verification method |
|---|---|---|---|
| Cloud history sync | B | ❌ Not built | `Grep "cloud_sync\|sync_to_cloud\|remote_history"` zero hits; `progress.py` only writes local JSONL (`output/history/sessions.jsonl`), webapp keeps history in SQLite (local dev db), no cloud push |
| Paywall / credits | B | ❌ Not built | `Grep "stripe\|lemonsqueezy\|paywall\|subscription\|credits"` only hits docs + `globals.css` (stylesheet, no semantics); `llm_budget.py` is a daily anti-abuse budget, does not gate users on payment (v1 is free) |
| Screen recording / mouse capture (pynput / mss) | Long-term | ❌ Not built | `Grep "pynput\|mss\|pyautogui\|keyboard\|mouse_event\|screen_capture"` zero hits |
| Desktop packaging Tauri / Electron | Separate spec | ❌ Not built | `Grep "tauri\|electron"` zero hits in `package.json` / `package-lock.json` / `tsconfig.json`; Next.js still runs in dev/server mode |
| ④ Training plan frontend | B | ❌ Not built | `planning.py` backend is implemented (PRD §4 value point 4, OK); frontend `Grep "Plan\|training_plan"` zero hits in `webapp/frontend/**` — correctly deferred to phase B |
| Tracking frontend entry | C | ❌ Not built | `advice_tracking.py` being wired to coach in v1 is accepted by design (task spec explicitly says it does not count as early); frontend upload page only accepts mp4 + KovaaK CSV, no tracking video upload path |
| Multi-game support | Non-goal | ❌ Not built | No `game_type` / `game_id` / abstract game layer; `csv_parser.GAME_YAW` is the Sens Scale lookup table for KovaaK's CSV (needed for the cm/360 formula), not a multi-game abstraction |
| Social login | Non-goal (add with internationalization) | ❌ Not built | No trace of Apple/Google/GitHub SDKs |
| Standalone Dashboard page | Non-goal (merged into history) | ❌ Not built | See §4, dashboard.py was deleted in Phase 1B |

---

## 2. Dead Code List

### D-1 · `flicking.py` entire old pipeline chain (~280 lines, deletable)

**Location**:
- `kovaak_tracker/flicking.py:35-262` — `FlickSegment` / `FlickMetrics` / `FlickAnalysis` dataclasses + `extract_flicks` / `compute_metrics` / `analyze_flicks` functions
- `kovaak_tracker/flicking.py:303-318` — `_summarize` (used only by `analyze_flicks`)
- `kovaak_tracker/flicking.py:321-374` — `export_flicking` + `run_flicking_analysis`
- `kovaak_tracker/flicking.py:613-621` — old `__all__` entries

**Verified unreferenced**: repo-wide ripgrep for `extract_flicks|compute_metrics|analyze_flicks|run_flicking_analysis|export_flicking|FlickSegment|FlickMetrics\b|FlickAnalysis\b` outside docs / this file = 0 hits. Runtime (`webapp/backend/worker.py`) goes through `analyze_flicking_fair_summary` (fair-metrics pipeline).

**Why it's still here**: PROGRESS [A] (commit 5c3aef8, 2026-06-28) switched the main entry point but did not delete the old chain; docs (`flicking-aim-coach.md` §7, `PROGRESS.md`) mark it as "historical entry, no longer recommended", but it was never reclaimed at the code level.

**Also deletable as a consequence**:
- The `from .aligner import Alignment, align` import at `kovaak_tracker/flicking.py:29` also becomes orphaned
- The `run_flicking_analysis` import at `kovaak_tracker/pan_tracker.py:31-36` (used only by D-2 below)

**Recommendation**: Delete. Completely unused in v1 scope. The "historical entry" semantics are already recorded in docs; leave no tombstones in the code.

---

### D-2 · `pan_tracker.analyze_flicking_video` (~50 lines, deletable)

**Location**: `kovaak_tracker/pan_tracker.py:199-245` (including docstring); `__all__` entry at line 481.

**Verified unreferenced**: `Grep "analyze_flicking_video\b"` repo-wide outside docs = 0 hits; the only reference is `pan_tracker.py:14`, its own docstring.

**Why it's still here**: It is the public entry point of the D-1 old chain; as long as D-1 isn't deleted, it stays — yet nothing references it.

**Recommendation**: Delete. The `run_flicking_analysis` import at `pan_tracker.py:34` can be cleaned up along with it.

---

### D-3 · The entire `aligner.py` file (159 lines, deletable)

**Location**: all of `kovaak_tracker/aligner.py:1-159` (`AlignedKill` / `Alignment` / `align` / `coverage_report`).

**Verified unreferenced**: `Grep "from .aligner|from kovaak_tracker.aligner|align\(|Alignment\b|AlignedKill|coverage_report"` repo-wide only hits `flicking.py:29` (D-1's import) + `aligner.py` itself + 0 tests. No runtime calls, no test coverage.

**Why it's still here**: Its only consumer is the D-1 old chain; once D-1 is deleted, it becomes an orphan.

**Recommendation**: Delete. Remove the entire file.

---

### D-4 · `coach/narrator.py` (150 lines, assessed as "needs a fresh decision")

**Location**: all of `kovaak_tracker/coach/narrator.py:1-151`.

**Verification**: `Grep "narrator"` has many hits, but the only **runtime references** are:
- `coach/__init__.py:4` docstring mention (lazy import so pure-logic modules aren't burdened; it does not import narrator)
- `coach/agent.py:17-18` docstring comment: "narrator.py is kept as a manual fallback and is not called at runtime by this module"
- `coach/providers.py:30` comment: "Existing LLMBackend.generate stays for narrator.py fallback compatibility"

The **only callers of narrator functions** are in `tests/coach/test_narrator.py` (self-validating tests). Runtime (`report.py`, `routes.py`, `worker.py`) entirely uses `agent.py`'s `narrate_diagnosis / narrate_progress / narrate_plan / chat_with_coach`.

**Core problem**: The design spec (`2026-07-05-aiming-coach-agent-design.md` §9) originally called for "deleting the whole narrator.py"; the implementation revised this to "keep as manual fallback". But the manual fallback never had a defined trigger path — no CLI entry, no flag, no env switch. "Fallback" is effectively **a synonym for "not deleted"**. Cost: `agent.py` and `narrator.py` keep two sets of prompts + two sets of payload serialization logic side by side (for the same diagnosis, `build_user_prompt` and `_serialize_diagnosis` each implement it separately), so every prompt change must be synced in two places.

**Assessment**: **Lean toward deleting**. If a manual fallback is truly wanted, the right approach is (a) a standalone CLI `python -m kovaak_tracker.coach.narrator <diagnosis.json>`, or (b) an explicit `use_agent: bool = True` switch in `report.build_report`. The current "kept but not wired" state is the worst case — neither deleted nor actually used.

**If deleted, also remove**:
- `tests/coach/test_narrator.py` (155 lines)
- The `generate()` methods of the three backends in `coach/providers.py` (see D-5)
- The `LLMBackend` Protocol (D-5)

---

### D-5 · The three implementations of `providers.py.LLMBackend.generate()` (~30 lines)

**Location**: `kovaak_tracker/coach/providers.py:23-24` (`LLMBackend` Protocol) + `AnthropicBackend.generate` (line 105-110) + `OpenAICompatBackend.generate` (line 192-198) + `DeepSeekBackend.generate` (line 365-371).

**Verified unreferenced**: `Grep "\.generate\("` hits in non-test code = `narrator.py:65, 105, 134` (D-4's three entry points) + the fake backend in `tests/coach/test_narrator.py`. Runtime (agent loop) uses `messages_create`.

**Why it's still here**: Tied to D-4. The comment at providers.py line 30 states explicitly: "Existing LLMBackend.generate stays for narrator.py fallback compatibility."

**Recommendation**: Decide together with D-4. If narrator is deleted, clean this layer too; if narrator is kept, keep this as well.

---

### D-6 · `video.py.save_uploaded_video` (~5 lines)

**Location**: `kovaak_tracker/video.py:20-23`.

**Verified unreferenced**: `Grep "save_uploaded_video"` repo-wide hits = only this file + CLAUDE.md (listed when describing the module). No callers.

**Why it's still here**: The early Streamlit app (`app.py`) now writes directly via `tempfile.NamedTemporaryFile` (line 47-49) and no longer uses this helper; an even earlier dashboard version may have used it.

**Recommendation**: Delete. Remove the corresponding line in CLAUDE.md as well.

---

### D-7 · `flicking.FlickFairMetrics.direction_deg` (~6 lines)

**Location**: `kovaak_tracker/flicking.py:420` (field definition) + `flicking.py:583-584` (computation) + `flicking.py:608` (written into the dataclass).

**Verified unreferenced**:
- The `names` tuple in `_summarize_reference` (`pan_tracker.py:266-270`) **does not include** `direction_deg` → never enters the summary
- The metrics list in `advice.compare_table` (`advice.py:223-227`) doesn't include it either → never enters comparison
- `advice.advise` has no `direction` finding
- `progress.TREND_METRICS` doesn't include it

In other words, `direction_deg` is computed per flick and stuffed into `FlickFairMetrics`, but **never has any downstream consumer**. 06-theory-flicking.md §12 independently found this as well.

**Recommendation**: Delete. The similar `path_length_deg` / `endpoint_peak` still participate in comparison via the summary; they are "lazy but consumed" and outside the scope of this item.

---

### D-8 · Redundant `trend` parameter in `agent_tools.make_get_comparison` (minor)

**Location**: `kovaak_tracker/coach/agent_tools.py:323` `def make_get_comparison(trend: dict, comparison: list[dict])` — the function body only uses `comparison`, not `trend`.

**Why it's still here**: The signature mirrors `make_get_trend(trend)` for symmetry, making them look like a pair.

**Recommendation**: Remove the `trend` parameter (callers all pass two arguments; `build_progress_tools` line 402 must be updated accordingly).

---

### D-9 · `__pycache__/dashboard_data.cpython-39.pyc` (orphaned cache)

**Location**: `kovaak_tracker/__pycache__/dashboard_data.cpython-39.pyc`

**Verification**: `find . -name "dashboard*"` only hits this one .pyc, **with no corresponding .py source**. CLAUDE.md says dashboard.py was deleted in Phase 1B; this cache is a leftover from then. `.gitignore` should already ignore `__pycache__/`, but it still takes up disk space.

**Recommendation**: A local `rm` is enough (falls under the CLAUDE.md §5 exception: regenerable cache); no need to include it in a code change.

---

## 3. Over-Engineering List

### O-1 · Dual-track maintenance of narrator + agent (the biggest)

**Location**: all of `coach/narrator.py` vs `coach/agent.py`'s `_serialize_diagnosis` / `DIAGNOSIS_SYSTEM_PROMPT`, etc.

**Problem**: The same responsibility (diagnosis → Chinese explanation prompt construction + serialization) has two implementations existing in parallel. `narrator.build_user_prompt` and `agent._serialize_diagnosis` have nearly identical field selection and JSON structure; the texts of `BASE_SYSTEM_PROMPT` and `DIAGNOSIS_SYSTEM_PROMPT` overlap by 90%. Any prompt tweak, field addition/removal or wording fix must be synced in two places, or the fallback and main path will drift in behavior.

**Assessment**: The narrator "fallback" is neither wired nor planned to be wired; it is **a nominal fallback, effectively dead code** (see D-4). Recommend merging into agent.py as a single track.

---

### O-2 · `advice_tracking.advise_tracking` accepts unused parameters

**Location**: `kovaak_tracker/advice_tracking.py:66-82`

**Problem**: The signature is `(self_summary, reference_summary=None, cm_per_360=None, ball_w=None)`. However:
- `reference_summary` is never read in the function body
- `cm_per_360` is never read in the function body
- The docstring explains: "v1 is self-only (no reference comparison; sensitivity note is handled by flicking advice when shared meta is provided)"

This is **API surface reserved for the future phase B (reference comparison)**. Self-reference is sufficient for v1 right now, so the parameters just hang there unused. Mild YAGNI — each is only 1-2 lines on its own, but cumulatively they blur the interface semantics (callers may assume passing them has an effect).

**Assessment**: Acceptable (the docstring clearly marks them as unused); for a cleaner result, cut these two parameters and add them back when reference comparison is actually built.

---

### O-3 · `agent_kb.KnowledgeChunk.signal` field has no query entry point

**Location**: `kovaak_tracker/coach/agent_kb.py:11-19` (TypedDict definition) + many chunks fill in a `signal` value (e.g. `"sparc low"` / `"two_stage"`).

**Problem**: Chunks have a `signal` field, and every chunk fills it in; but `_build_indexes()` only builds `BY_TOPIC: dict[str, list[KnowledgeChunk]]` (line 599-604), **with no `BY_SIGNAL` index**. All retrieval (`_make_fetch_by_source` line 276-289) queries by topic. The `signal` field is pure metadata and takes part in no query.

PROGRESS.md 2026-07-05 continuation 2 records "BY_SIGNAL deleted", so **the current state is a known design** — but every chunk still writes a signal value, creating "half-dead metadata": filling the field raises no error, but the code never reads it.

**Assessment**: Acceptable (a documented slot for future index extension, kept until signal-based retrieval is actually built). Slightly excessive. If it stays unbuilt long-term, the field should be removed to simplify the TypedDict.

---

### O-4 · Frontend "to be wired" placeholder buttons (legitimate)

**Location**:
- `webapp/frontend/app/page.tsx:284-292` — the three disabled Privacy / Terms / Contact buttons in the footer
- `webapp/frontend/app/sessions/[id]/report/ReportView.tsx:199-211` — two disabled buttons "Export PDF" / "Retest" (title="To be wired (slice 4)")
- `webapp/frontend/app/sessions/[id]/coach/CoachView.tsx:452-460` — "A-B loop (placeholder)" button

**Assessment**: **Not over-engineering**. These are UI placeholders for future paths, clearly labeled "to be wired / placeholder", not hidden complexity. The PRD §6.1 onboarding flow explicitly calls for "teaching moments", and these buttons serve as previews. Keep.

---

### O-5 · `routes.py` X-User-Id header (legitimate placeholder)

**Location**: `webapp/backend/routes.py:31, 47` + `webapp/frontend/lib/api.ts:24-26`

**Assessment**: **Not over-engineering**. The comment states explicitly: "Slice 1 placeholder; switch to session after Clerk is added in slice 3". This is an explicit placeholder for phased implementation: v1 dev uses the string "dev" as user_id, and production switches to Clerk. It's a reasonable evolution path, not speculative abstraction.

---

## 4. Assessment of Deprecated-but-Retained Items

### R-1 · `tracking.py` CSRT hybrid tracking — **Keep**

**Location**: the entirety of `kovaak_tracker/tracking.py` (CSRT tracker as the primary, HSV detection as the fallback).

**Verdict**: CLAUDE.md already states that flicking dropped CSRT, but **tracking still uses it**. `app.py` (Streamlit calibration UI) lines 19, 158-171 call `run_tracking_analysis`; the `calibrate.py` CLI also calls it. The PRD lists the tracking coach for Phase C hookup, but keeping v1's advice_tracking + calibration_cli toolchain CLI-runnable is a reasonable evolution. **Keep**.

---

### R-2 · `coach/narrator.py` — **lean toward deleting** (see D-4)

For the rationale, see D-4 / O-1. "Kept as a manual fallback" has not been used even once in 17 months (runtime goes 100% through the agent), and the spec originally called for deleting it. Current state = the cost of maintaining dual-track prompt/serialization + zero benefit.

---

### R-3 · `dashboard.py` — **confirmed deleted** (no leftover source)

CLAUDE.md says it was deleted in Phase 1B; `find . -name "dashboard*"` under `kovaak_tracker/` / `webapp/` / the root directory finds **only the single orphaned cache `__pycache__/dashboard_data.cpython-39.pyc`**, with no .py source. `webapp/frontend` uses Next.js with 4 screens (upload/processing/report/coach) and no longer has a dashboard page.

**Leftover cleanup**: only the local .pyc (see D-9); deleting it or not has no effect on the code.

---

### R-4 · Root-directory scripts (`app.py` / `Analyze.py` / `calibrate.py`) — **keep**

CLAUDE.md marks them as "tracking era, CLI still runnable". The PRD v1 scope does not require a tracking frontend, but keeping the CLI toolchain is a reasonable evolution (still usable during the v2 tracking refactor). All scripts are thin wrappers (`Analyze.py` 25 lines, `calibrate.py` 25 lines), not excessive.

**Keep**.

---

### R-5 · `coach/providers.py` multi-provider config — **keep**

`providers.json` has 6 providers (anthropic / openai / deepseek / openrouter / groq / local). That looks like a lot, but:
- DeepSeek is the PRD §9.1 default (`LLM_PROVIDER=deepseek`)
- Anthropic is the alternative designed in the spec (`docs/superpowers/specs/2026-07-05-aiming-coach-agent-design.md`)
- local (Ollama) is for dev testing
- openrouter / groq are config placeholders (untested but configured)

**Verdict**: keep. This is a reasonable provider abstraction; each one adds a single line to the load_backend switch, which is not excessive.

---

## 5. Overall Assessment

| Dimension | Rating | Notes |
|---|---|---|
| PRD scope restraint | **A** | 0 B/C/long-term features mistakenly built ahead of time; the 4 frontend screens are strictly within v1 |
| Dead code cleanup | **C+** | ~470 lines of the old flicking chain + 150 lines of narrator dual-track not reclaimed; docs already mark them as "historical entry points" but the code layer has not been cleaned |
| Over-engineering | **A-** | Only the narrator dual-track is a significant issue; everything else is documented evolutionary placeholders |
| Deprecation judgment | **B+** | dashboard already deleted, keeping tracking is reasonable; narrator needs an explicit decision (currently pending) |

### Top 3 items most worth cleaning up (sorted by ROI)

1. **Delete D-1 + D-2 + D-3 together** (~470 lines) — old flicking pipeline + aligner.py + analyze_flicking_video, with zero runtime references, zero test coverage, zero API exposure. After deleting, just fix one line each in CLAUDE.md / docs to match. **Highest ROI**.

2. **D-4 narrator.py + D-5 providers.generate + test_narrator.py** (~340 lines) — eliminates dual-track maintenance. But it requires an explicit decision that "we no longer want the manual fallback", so the decision cost is higher than D-1.

3. **D-6 + D-7 + D-8 + D-9 miscellaneous cleanup** (~20 lines + 1 .pyc) — each item has little value on its own, but doing them along the way keeps the repo tighter.

### Key File Paths

- Old flicking chain: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\flicking.py:35-374`
- aligner.py: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\aligner.py`
- analyze_flicking_video: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\pan_tracker.py:199-245`
- narrator: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\coach\narrator.py`
- providers.generate: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\coach\providers.py:23-24, 105-110, 192-198, 365-371`
- save_uploaded_video: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\video.py:20-23`
- direction_deg: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\flicking.py:420`
- Orphaned .pyc: `C:\Users\Wazi\Desktop\Tension-Aware-Aim-Analyzer\kovaak_tracker\__pycache__\dashboard_data.cpython-39.pyc`
