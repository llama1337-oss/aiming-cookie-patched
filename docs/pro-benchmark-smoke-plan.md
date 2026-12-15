# Pro Benchmark CV Smoke Test Verification Plan

> **Historical plan.** The CV pipeline and `scripts/pro_smoke.py` described here have been retired. This is the verification plan committed to the repository after alignment with Diandian on 2026-08-27. Purpose: before kicking off the "pro benchmark offline extraction tool" project, use real pro recordings to quantify the accuracy limits of the existing calibration-free CV pipeline. This document is not a product contract.

## 1. Background and the Two Tracks (signed off by Diandian on 2026-08-27)

1. **Internalization track (this plan serves it)**: we perform high-precision offline analysis on pro recordings (slow multi-pass + manual verification) and internalize "top pros' benchmark values by scenario × metric" into the `knowledge/` system, to be cited by Coach in reviews (filling the gap of "we have directional knowledge but no numeric anchors");
2. **Runtime comparison (kept as exploration)**: the client-side "compare yourself with pros" feature continues to be pursued as an **experimental-labeled** feature; when accuracy is insufficient it can degrade to trajectory/structural metrics only. The data from this smoke test also calibrates a realistic baseline for it.

## 2. Sample Collection Checklist (5 videos, dimensions as varied as possible)

| # | Dimension | Requirement |
|---|------|------|
| 1 | Scenario type | clicking type (e.g. 1w6ts) ×2, tracking type ×1, target switching type ×1, any ×1 |
| 2 | Source | YouTube ≥2, Bilibili ≥2 (different uploaders) |
| 3 | Video quality | ≥1080p60 ×2, 720p30 ×1 (to test compression robustness) |
| 4 | On-screen interference | with overlay/watermark/webcam picture-in-picture ≥1, clean footage ≥3 |

Download the original quality where possible (highest-bitrate video-only is sufficient). For each video, record: scenario name, pro's name, source URL, duration.

## 3. How to Run

Environment: any environment that can run this repository's Python side (requires opencv-python and numpy, already present in the client development environment). Run from the repository root:

```
python scripts/pro_smoke.py <video path> [--sample-every 10] [--max-frames 3000]
```

Two rounds are recommended: first round with `--sample-every 10` for a quick survey (roughly tens of seconds per video); for promising ones, run again on all frames (a few minutes is acceptable). The script only reads videos and only prints statistics; it does not write repository files. Copy the output JSON directly back into the table below.

## 4. Numbers to Record (script output fields)

| Field | Meaning | What to watch for |
|------|------|----------|
| `fail_closed` | Whether color hypothesis selection failed | If true = the calibration-free pipeline gives up on this video outright; record the footage characteristics |
| `frame_coverage_pct` | Share of frames with ≥1 target detected | **Primary metric**: clicking scenarios should be ≥90% |
| `targets_per_frame` | Targets per frame min/p50/p90/max | Compare against the expected target count for the scenario (1w6ts should fluctuate 1–6); abnormally large max = HUD/background misidentified as targets |
| `shape_distribution` | Distribution of sphere/capsule/humanoid | Compare against common knowledge of the scenario's target shapes |
| `zero_detection_runs` | Count and longest length of consecutive zero-detection segments | Long segments (> 1 second's worth of frames) = suspected missed-detection zones; review the video to confirm |
| `wall_seconds` | Total elapsed time | Baseline for the time budget of the slow multi-pass mode |

Manual cross-check (outside the script): compare the kill count visible on the scoreboard in the video against "target count drop events" by eye, and note the rough error.

## 5. Evaluation Criteria (decide after running)

- **Kick off the offline extraction tool project**: clicking samples coverage ≥90% with reasonable counts, and fail-closed ≤1/5;
- **Record failure modes and re-evaluate**: coverage 70–90% or all interference samples fail — where the failure modes concentrate (color hypothesis/shape classification/overlay occlusion) determines which part the tool needs to shore up;
- **Only tracking usable**: clicking doesn't work but tracking trajectories are usable — internalize tracking-type benchmarks first, and find another approach for clicking types.

## 6. Results Table

| Video | Scenario | Source | Resolution@fps | fail_closed | coverage% | p50/p90 target count | Longest zero-detection segment | Elapsed time | Manual cross-check error | Notes |
|------|------|------|-----------|-------------|-----------|----------------|----------------|------|--------------|------|
| 1 | | | | | | | | | | |
| 2 | | | | | | | | | | |
| 3 | | | | | | | | | | |
| 4 | | | | | | | | | | |
| 5 | | | | | | | | | | |

## 7. Known Limitations

- `scripts/pro_smoke.py` was written on 2026-08-27 and **has not been verified by an actual run** (no sample videos on the repository machine); it calls the then-public functions of `generic_visual_detection` (`select_color_hypothesis` / `detect_generic_targets`); if the interfaces have changed, bring the errors back verbatim to fix in the repository;
- The script only tests the "target detection" layer; trajectory (pan_tracker) and kill-event accuracy will be verified after this smoke test, at project kickoff;
- Timeline integrity is considered trustworthy per Diandian's judgment (pro recordings are essentially free of edits and speed changes), so no dedicated verification is done.
