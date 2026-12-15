# Progress Loop Design

> Date 2026-06-28 · Move the coach from single-run output → cross-session tracking. Scope B (persistence + trends + comparison); plan adjustment (④ dynamic prescriptions) deferred. Autonomous brainstorming (authorized by user).
> Upstream spec: `2026-06-28-ai-aim-coach-design.md` (single coaching output).

## 1. Goals and Scope

User runs multiple analyses (different dates/sessions) → system records history → view trends + comparisons → progress becomes visible.

**Do**: ① persistence (store history) ② trends (metrics over time) ③ comparison (vs baseline/last/ref).
**Don't do** (deferred): ④ plan adjustment (dynamic prescriptions); multi-user/cloud; video storage; automatic periodic retest scheduling.

## 2. Design Decisions (autonomous)

| Dimension | Decision |
|---|---|
| User model | Single-user local (personal training tool) |
| Persistence format | JSONL append-only, `output/history/sessions.jsonl` |
| What to store | timestamp / video_ref / cm_per_360 / fair summary(med,p75,p90) / profile / issues summary / narration |
| Not stored | Video (large) / plotly figures (not serializable) |
| Trend metrics | linearity / sparc / decel_frac / reverse_ratio / peak_speed_deg |
| Comparison baselines | baseline (first session) / last (previous) / ref (expert summary, optional) |

## 3. Architecture

New `kovaak_tracker/coach/progress.py` + extend visualization/narrator/report.

```
build_report(summary, ..., history_path?) 
  → CoachReport 
  → (if history_path) save_session → append sessions.jsonl

build_progress_report(history_path, current_summary, ref_summary?, backend?)
  → load_history
  → trend (5 metrics × session time series) + comparison (current vs baseline/last/ref)
  → trend chart + comparison chart + comparison table + progress narration
  → ProgressReport
```

## 4. Data Model

```python
@dataclass(frozen=True)
class Session:  # one JSONL line (persistence schema)
    timestamp: str          # ISO 8601
    video_ref: str          # recording filename
    cm_per_360: float | None
    summary: dict           # fair summary {metric: {med,p75,p90}}
    profile: dict           # {archetype_id, label, confidence, secondary_tags}
    issues: list[dict]      # [{signal, severity, priority}]
    narration: str | None

@dataclass(frozen=True)
class ProgressReport:
    trend_figure: object           # plotly Figure (5-metric trend)
    comparison_figure: object      # plotly Figure (current vs baseline/last/ref)
    comparison_table: list[dict]   # {metric, current, baseline, last, ref, verdict}
    progress_narration: str | None # LLM progress narration
    notes: list[str]
```

## 5. Persistence (progress.py)

- `save_session(report: CoachReport, meta: dict, history_path=DEFAULT_HISTORY_PATH) -> None`
  - Construct Session from CoachReport + meta (extract summary/profile/issues/narration)
  - Append one JSON line to `sessions.jsonl` (create the file if it doesn't exist)
- `load_history(history_path=DEFAULT_HISTORY_PATH) -> list[Session]`
  - Read JSONL, deserialize each line into a Session; skip bad lines (fault tolerance)
- Path constant `DEFAULT_HISTORY_PATH = OUTPUT_DIR / "history" / "sessions.jsonl"`

## 6. Trends (progress.py + visualization.py)

- `build_trend(history: list[Session], metrics=TREND_METRICS) -> dict`
  - Returns `{metric: [(timestamp, med_value), ...]}` (skip NaN)
  - `TREND_METRICS = ("linearity", "sparc", "decel_frac", "reverse_ratio", "peak_speed_deg")`
- `build_trend_figure(trend: dict) -> plotly Figure`
  - Multi-metric trend lines (one line per metric, x=timestamp, y=med); frontend-agnostic

## 7. Comparison (progress.py + visualization.py)

- `build_comparison(history: list[Session], current: dict, ref_summary: dict | None) -> list[dict]`
  - For each metric: current / baseline (history[0]) / last (history[-1]) / ref (ref_summary or None) / verdict
  - Verdict logic (reuses advice's lower-better/higher-better direction determination): better/worse/same/info for current vs baseline
- `build_comparison_figure(comparison: list[dict]) -> plotly Figure`
  - Grouped bar chart of current vs baseline vs last vs ref

## 8. Progress Narration (narrator.py extension)

- `PROGRESS_SYSTEM_PROMPT`: narrate progress in a Coach's voice (based on trend + comparison), no fabrication
- `generate_progress_narration(trend, comparison, backend) -> str`
- Anti-hallucination: inject trend/comparison JSON as factual constraints

## 9. Integration (report.py extension)

- `build_report(..., history_path=None)`: if history_path is passed, call `save_session` after the run completes (backward compatible: nothing is stored if not passed)
- New `build_progress_report(history_path, current_summary, ref_summary=None, meta=None, backend=None) -> ProgressReport`
  - load_history → build_trend + build_comparison → trend chart + comparison chart + comparison table → (if backend) progress narration
  - Degradation: backend fails → narration=None + note; empty history → empty trend/comparison + note

## 10. Edge Cases and Degradation

| Situation | Behavior |
|---|---|
| Empty history (first time) | trend/comparison empty, notes mark "First session, no history to compare" |
| Only 1 history entry | baseline=last=that entry, comparison still rendered |
| No ref_summary | ref column in comparison table is None |
| Metric NaN (e.g., throughput without W) | trend/comparison skip that metric |
| LLM failure | progress_narration=None + note |

## 11. Testing

| Layer | Test |
|---|---|
| progress.py save/load | Synthetic Session → save → load round-trip consistent; bad-line tolerance |
| progress.py trend | Synthetic multi-session history → trend time series correct, NaN skipped |
| progress.py comparison | Synthetic history + current + ref → comparison table verdicts correct |
| visualization extension | trend_figure/comparison_figure generate without errors |
| narrator extension | mock backend → progress prompt contains trend/comparison JSON + anti-hallucination |
| report integration | build_report(history_path=) stores history; build_progress_report end-to-end |

## 12. Follow-ups (not in this spec)

④ Plan adjustment (dynamic prescriptions: automatically adjust the training plan based on trends); multi-user/cloud sync; web frontend trends page; automatic periodic retest reminders.

## Appendix: Clarified Decisions Recap (autonomous)

- Single-user local JSONL (simple, no dependencies, sufficient for personal training)
- Don't store video/figures (large/not serializable; summary + profile are enough for tracking)
- Trends cover only the 5 core metrics (same dimensions as the radar chart, avoids information overload)
- Three comparison baselines (baseline = absolute progress, last = recent change, ref = position relative to experts)
