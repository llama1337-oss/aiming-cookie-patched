# RefleK Capability Adoption — Assessment

> Status: assessment (2026-07-13)
> Reference repository: `/Users/clickist/Projects/refleks`, `dev` branch, commit `1f31c96`
> This document records adoption decisions and does not directly authorize business code implementation. "Recommended for inclusion" in this document does not mean implemented, scheduled or authorized; the active implementation plan is the authoritative entry point for implementation.

## 1. Decision Summary

Aiming Cookie no longer treats RefleK as a reference project that only provides Raw Input snippets, but as a product capability reference worth absorbing systematically:

```text
KovaaK Run facts
  → time-aligned evidence
  → deterministic analysis
  → History / inspector / replay
  → longitudinal comparison
  → Coach-readable structured context
  → optional training execution / benchmark enrichment
```

The adoption goal is **alignment of capabilities and data semantics**, not copying RefleK's Wails/Go implementation, nor moving all of RefleK's code directly into this repository.

RefleK's GPL-3.0 license means:

- Drawing only on product behavior, information architecture and public algorithmic ideas does not mean code may be copied;
- If specific source code, algorithm implementations or resource files are reused, a review of licensing, attribution, isolation and distribution obligations must be completed first;
- This assessment does not authorize copying GPL source code without review.

## 2. Adoption Matrix

| RefleK capability | Aiming Cookie decision | Adoption boundary |
|---|---|---|
| KovaaK Stats/Performance auto-discovery | Recommended for inclusion in the next-phase frozen scope, with hardening | Stable pairing, retryable, source unavailable, reconciliation |
| Windows Raw Input | Recommended for inclusion in the next-phase frozen scope, with hardening | Off by default, KovaaK gate, relative dx/dy, no cloud sync |
| Run window / trace persistence | Recommended for inclusion in the next-phase frozen scope, with the contract redone | Grace period after exit, trace quality, versioned artifact |
| Stats/Performance/trace lazy loading | Recommended for inclusion in the next-phase frozen scope | Lightweight list; details and trace loaded on demand |
| Run ↔ Analysis association | Recommended for inclusion in the next-phase frozen scope | Run exists independently; Analysis references Run and does not own it in reverse |
| Stats/Performance event layer | Recommended for inclusion in the next-phase frozen scope | Must not store only summary/count; must be reconstructible/traceable |
| Raw dx/dy → derived trajectory | Recommended for inclusion in the next-phase frozen scope | Raw dx/dy retained; cumulative coordinates are versioned derived data |
| Trace replay / click markers / evidence highlight | P0/P1 candidate, adopted after prerequisite contracts are complete | Serves as evidence replay; inferred targets are not treated as real telemetry |
| Stats timeline, accuracy, TTK, interval statistics | P0/P1 candidate, fix semantics first | The first gap is not faked as 0; display sample size and coverage |
| overshoot/undershoot/optimal heuristic | Retained as experimental | Not included in the current deterministic report or default Coach context |
| targetInference | Not adopted for now | No real target telemetry; must not masquerade as measurement |
| History inspector / Run compare | Adopt the interaction skeleton | Freeze comparability and input mode first; do not copy temporary session IDs |
| Overview / streak / recent summary | Adopted with adaptation | Placed in the summary at the top of History; do not restore a standalone Dashboard unless the PRD is separately amended |
| Benchmark catalog / rank / playlist | Separate product domain, deferred | External provider, version, identity, caching, failure and licensing contracts frozen independently |
| Scenario / playlist deep-link | Adopted as a narrow bridge | Tauri command, structured failures; does not assume a Run has been produced |
| Settings / welcome | Adopted with adaptation | Separate consent, runtime status and UI preference; no monolithic JSON double-writing |
| Autostart / background resident | Deferred | Must separate user intent, platform capability and actual OS state |
| RefleK updater | Not adopted directly | Redesign only once the signed release pipeline is mature |
| RefleK cloud sync of run files | Not adopted within current boundary | Raw trace never enters the cloud, Coach or ordinary logs |

## 3. Target Pipeline for Data Entering Aiming Cookie

### 3.1 Source facts

```text
KovaaKRun
  ├─ Stats source reference + parsed events
  ├─ Performance source reference + parsed events
  ├─ Raw Input trace artifact (optional)
  ├─ capture / pairing / coverage / quality metadata
  ├─ FOV / cm360 / sensitivity provenance
  └─ source availability state
```

### 3.2 Derived analysis

```text
Run + optional MP4
  → input_mode selection
  → source alignment
  → derived trajectory
  → deterministic kinematics
  → evidence-aware diagnosis
  → versioned AnalysisResult
```

Three modes are supported:

- `input_native`: Stats/Performance + Raw Input, no dependency on MP4;
- `multimodal`: input-native + MP4, used for visual verification and enhancement;
- `video_fallback`: MP4 + Stats, still usable without Raw Input.

Every result must be able to answer:

- Which inputs exist;
- Which inputs were actually used;
- How the time windows are aligned;
- Which metrics are measured/source facts;
- Which metrics are versioned derivations;
- Which evidence is missing or unreliable;
- Which conclusions cannot be generated.

### 3.3 Coach context

By default, Coach receives only:

- User-visible deterministic diagnosis;
- The structured summary of AnalysisResult;
- Comparable trends from Run/History;
- Evidence provenance, coverage and warnings;
- Local evidence references explicitly selected by the user.

By default, Coach does not receive:

- Raw Input raw traces;
- Arbitrary local paths;
- Unlabeled targetInference;
- Unvalidated overshoot/undershoot/sensitivity heuristics;
- Fields in external benchmark data without a labeled provider/version.

## 4. Current High-Priority Implementation Gaps

### P0 — Data Correctness

1. After the KovaaK process exits, the current Rust thread clears the Raw Input buffer; the Performance file is usually discovered by the watcher only later, which can cause the trace to be permanently lost.
2. The watcher marks emitted before asynchronous ingestion succeeds; if any of parsing, DB or snapshot fails, the same runtime will not retry.
3. Cross-directory discovery of Stats/Performance merges via stem COALESCE, lacking an explicit pair identity and pairing state.
4. The Run is committed first and the trace written afterward; a crash can leave a Run without a trace or an orphan trace.
5. The Raw Input capture thread copies and synchronously writes out the entire rolling buffer every second, sharing a mutex with WM_INPUT; at high polling rates this produces heavy I/O, long critical sections and silent point loss.
6. The time window lacks clock source, offset, guard window, coverage and confidence.
7. The Rust/Python codecs have no cross-language golden fixtures, nor resource limits or semantic validation.

### P0 — Cross-Layer Contracts

1. `AnalysisResult v1` does not yet express `analysis_id`, `analysis_type`, `input_mode`, `kovaak_run_id`, evidence provenance, availability, or warnings/errors.
2. The artifact manifest still only understands video + CSV, with no Performance, Raw Input, Run or alignment artifacts.
3. `sessions` has no `kovaak_run_id`, input mode or evidence relation.
4. The current worker still always executes `video + csv → run_analysis`.
5. The current API returns absolute source paths as Run DTO fields; the UI/Coach cannot rely on a stable artifact ID.

### P1 — Product Capabilities

1. There is no user-reachable Run → Analysis creation path.
2. There is no lightweight Run/Analysis History list, detail lazy loading or source availability.
3. There is no Stats/Performance/Raw Input/MP4 evidence view.
4. There is no trace replay, kill/event highlight, or diagnosis-to-evidence navigation.
5. There is no comparable baseline, trend or compare within the same input mode.
6. Coach only has a restricted analysis summary tool and cannot read Run, History, trends or evidence state.

### Conditional Extensions

- Benchmark catalog/rank/score/playlist is a new product domain and should not become a hard dependency of input-native P0;
- A standalone Dashboard conflicts with the current PRD/UI, so a summary within History is adopted for now; if a standalone Dashboard is insisted upon, the PRD and UI contract must be updated first;
- External Steam/KovaaK identity, remote progress, caching and sync require a separate contract.

## 5. RefleK Algorithms Not Migrated Directly

The following RefleK capabilities may serve as research and UX references, but must not go directly into the current formal report:

- targetInference: there is no real target telemetry; it is a speculative reconstruction;
- overshoot/undershoot/optimal: the kill endpoint is treated as a target proxy, and thresholds are uncalibrated;
- `px` naming: actually raw counts / virtual coordinates, not screen pixels;
- confidence: a rule-based score, not a calibrated probability;
- sensitivity suggestion: an empirical proportional adjustment, not a validated prescription;
- scenarioAnalysis fixes the first inter-kill gap at 0, which contaminates average TTK, KPM and correlations.

The first batch of metrics allowed into the deterministic report should be limited to:

- source facts, coverage, alignment status;
- total kills/shots/hits/accuracy;
- A reliable event timeline;
- trace point count, duration, button transitions;
- Versioned and validated trajectory path length, straightness, velocity/acceleration, movement timing;
- Aggregations carrying sample count, unit, evidence and quality.

## 6. License and Third-Party Boundaries

- The RefleK repository is marked GPL-3.0;
- This project may study its behavior, data flow and interactions;
- Specific source code, copy-pasting, or rewriting may still incur license obligations;
- Until the license review is complete, the implementation plan permits only newly written code and independent implementation; directly copying RefleK source files or large portions of implementation is not allowed.
