# Task 12 Field Blocker Remediation - Implementation Plan

> **Status: implementation complete / Task 12 release Gate remains active (2026-07-27).** Diandian has authorized Task 1–5 to be assigned to terra-xhigh subagents for parallel execution; this plan does not commit, does not push, and does not modify the PRD / Architecture.

**Goal:** Converge the Analysis Data, video-fallback, Tasks read model, capture long-run logging and Tracking CV scheduling issues exposed by the real Task 12 `Run 479`, without changing the verified analysis results.

**Architecture:** The Data page consumes immutable evidence through the owner-scoped `frontend_analysis_data.v1` read-only projection, exposing only relative times, aggregated events and an irreversible target-relative error series. video-fallback video availability is decoupled from whether an EvidenceSegment exists; Tasks and capture only fix misclassification/lifecycle in the existing state machines. OpenCV is limited, only inside the secret-free one-shot visual child, to no more than the logical core count and at most 16 threads, without modifying the detector, CSRT, frame rate, sampling or artifact contracts. The earlier failed 8 / 16-thread preflights actually used Python 3.9 / OpenCV 4.13, inconsistent with the production runtime, so the failure cannot be attributed to thread count; after restoring the production `.venv` with Python 3.11 / OpenCV 5.0, 16 threads restored reference byte parity across all three runs.

**Tech Stack:** FastAPI / Pydantic / SQLite / pytest, Next.js / React / TypeScript / Playwright, Tauri / Rust, OpenCV.

---

## Task 1 - Versioned Analysis Data projection and truthful Data UI

### Allowed files

- `webapp/backend/read_models.py`
- `webapp/backend/routes.py`
- `webapp/backend/schemas.py`
- `webapp/backend/evidence_store.py` only if the existing owner/revision loader needs a small reusable read helper
- `webapp/tests/test_capability_contracts.py`
- `webapp/tests/test_routes.py`
- `webapp/tests/test_evidence_store.py`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/lib/contracts.ts`
- `webapp/frontend/components/task5/AnalysisWorkspace.tsx`
- `webapp/frontend/components/task5/DataView.tsx`
- `webapp/frontend/components/task5/VideoView.tsx` only for shared event-marker consumption
- `webapp/frontend/components/task5/task5.module.css`
- Task 5 focused frontend tests / fixtures / E2E only

### Tests first

1. Write failing contract tests: `frontend_analysis_data.v1` must be owner-scoped and path-free, and must not contain the Raw trace, complete processed rows, raw samples, screen/capture coordinates, artifact path/ref or secrets.
2. Use a Tracking artifact to verify non-empty `event_markers` / `event_distribution`; at most 128 markers, containing only stable kind/ref and challenge-relative `relative_ms`.
3. Project a `target_relative_error_radius` series of at most 120 points; values are derived from crosshair/target/radius on the backend, normalized and quantized, and the original coordinates are not returned. When a channel is missing, return an explicit unavailable reason; do not guess values.
4. Analysis-scope limitations are shown only once on the page; metric rows keep only their own unique limitations. Known English technical limitations are converted into Chinese primary copy, with the original text placed in at most a single expandable technical section.
5. Data uses the real distribution and error series; clicking an event switches to Video and seeks to the same relative time.
6. Remove the fixed empty Trend module from Analysis Data; the existing History comparability path stays unchanged. When there is no safe trace, show only a compact local reason; do not render a large fake chart.

### Stop rule

- It requires exposing screen/capture coordinates, Raw Input points, raw CSV/protobuf, complete processed rows or artifact paths;
- It requires creating a generic charting framework, a new data repository, or copying the History trend back into Analysis;
- The projection cannot be verified under binding to the committed artifact revision and owner.

## Task 2 - Decouple managed video playback from EvidenceSegment presence

### Allowed files

- `webapp/backend/routes.py`
- `webapp/backend/schemas.py` only if the existing response needs a backward-compatible availability field
- `webapp/tests/test_routes.py`
- `webapp/frontend/components/task5/VideoView.tsx`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/types.ts`
- Task 5 focused frontend / Desktop tests

### Tests first

1. done video-fallback Analysis with seekable Run-owned MP4 and no derived artifact returns `frontend_evidence_segments.v1` with `video_availability=available` and `segments=[]`, not 404.
2. An Analysis that declares a derived artifact but fails owner/revision/integrity validation still fails closed; it must not be flattened into an honest-empty segment list.
3. `VideoView` derives playback from Analysis MP4 availability and managed URL; EvidenceSegment failure only removes segment overlays. Media 410/onError remains a local unavailable state and does not fail the whole Analysis.
4. Browser range route and real Tauri `aiming-cookie-media` URL both load video-fallback MP4; native-only still renders no empty player.

### Stop rule

- It requires exposing the Run absolute path, relaxing owner validation, or disguising artifact corruption as empty segments.

## Task 3 - Repair Tasks failure domain and terminal timestamp consistency

### Allowed files

- `webapp/backend/queue.py`
- `webapp/backend/db.py`
- `webapp/backend/read_models.py`
- `webapp/tests/test_queue.py`
- `webapp/tests/test_db.py`
- `webapp/tests/test_capability_contracts.py`
- `webapp/tests/test_worker.py` only if current phase/domain assignment needs a focused assertion

### Tests first

1. stale lease exhaustion no longer hard-codes `network`; the current local analysis/runtime failure maps to the existing frozen `kinematics` domain and clears the nonterminal `task_phase` without inventing a new domain.
2. `recover_stale_jobs(now=...)` separates comparison time from write time. Marking a nonterminal stale Analysis failed always writes the real clock and cannot persist the injected comparison timestamp.
3. Session `error.category` and Tasks `failure.domain` remain semantically compatible for source/alignment/kinematics/video/provider/coach/network paths.
4. retry attempt history preserves original failure and uses the child attempt's actual timestamps.
5. v19 migration repairs only failed `stale_lease_exhausted` rows whose equal `finished_at` / `updated_at` are more than 24 hours in the future: `finished_at` becomes honest null and `updated_at` becomes migration time. Other future/different-code/history rows stay unchanged.

### Stop rule

- It requires expanding the frozen failure-domain enum, rewriting successful historical Analyses, or adding a generic migration targeting manual test values in an isolated DB.

## Task 4 - Long-run capture log correctness and isolated OpenCV scheduling

### Allowed files

- `webapp/backend/kovaak_capture_finalizer.py`
- `webapp/backend/native_capture_client.py` only if typed status classification is incomplete
- `webapp/backend/visual_worker_process.py`
- `webapp/tests/test_kovaak_capture_finalizer.py`
- `webapp/tests/test_visual_worker_process.py`
- `webapp/tests/test_worker.py` only for child-boundary regression
- `webapp/frontend/src-tauri/src/capture_coordinator.rs` and its focused tests only if Python diagnosis proves the native response code is wrong
- `docs/superpowers/plans/2026-07-26-tracking-cv-performance-repair.md` for measured evidence only

### Tests first

1. Diagnose the three long-run `capture_export_failed` calls by operation/state before changing logging. Expected disabled/absent/shutdown states do not emit warning/traceback loops; a real native export/finalization failure remains visible with its typed code.
2. Repeated finalizer polling while capture is disabled and KovaaK absent is side-effect free and log-clean; shutdown ordering remains consumer-first.
3. Add a child-only OpenCV configuration helper with limit `min(16, logical CPU count)`; inject fake cv2/CPU-count inputs to prove the current 16-core host calls `setNumThreads(16)` and lower-core hosts are not over-provisioned. Parent runtime and other analyzers are untouched.
4. Child output, quality, 3,600 observations, coverage and normalized artifact stay byte-identical to the Run 479 reference.
5. Run 479 real benchmark three times after warm-up; target median end-to-end `<=130s`, no heartbeat/API stall, no orphan child. A miss is reported, not hidden by changing detector/sample semantics.

### Stop rule

- It requires lowering the frame rate, interpolating skipped frames, changing the detector/CSRT/ROI, changing any metric result, or suppressing a real native failure.

## Task 5 - Integrated gates and documentation closeout

### Allowed files

- focused tests already authorized above
- `docs/PROGRESS.md`
- `docs/superpowers/plans/2026-07-20-complete-coach-analysis-context-v1.md`
- this plan

### Verify

1. Run Task 1–4 focused tests first, then full Python with nonexistent `KOVAAK_INSTALL_DIR`, full frontend unit/E2E, Coach Node tests, Rust fmt/check/tests and `git diff --check`.
2. Reuse isolated `Run 479`; do not ask the user to capture again. Validate Analysis Data at 1280x820 / 960x640, multimodal EvidenceSegment seek, video-fallback playback, owner/410 failure, retry history and long-run/clean shutdown logs.
3. Record exact CV wall time, artifact digest/quality/coverage, test counts, screenshots, process/port cleanup and remaining Static/Dynamic/Switching/high-polling/AMD/Intel/Provider/release Gates.
4. Task 12 remains No-Go unless every pre-existing cross-family and hardware Gate passes; this repair plan may complete while Task 12 remains in progress.

### Stop rule

- Any privacy/owner/artifact-parity Gate fails;
- Real-machine verification requires a new capture, changing frozen product semantics, or committing private Raw/MP4/Stats/Performance.

## 2026-07-27 execution closeout

- Task 1: `frontend_analysis_data.v1`, the real event distribution and the 120-point target-relative error are wired in; limitations are deduplicated/localized to Chinese, internal metric/source codes are no longer displayed directly, and unavailable metrics are collapsed while keeping an inspection entry point. Run 479 pages at 1280x820 / 960x640 have no horizontal scrolling.
- Task 2: video-fallback can play the managed MP4 without an EvidenceSegment; artifact owner/revision/integrity failures still fail closed, and missing media stays a local HTTP 410.
- Task 3: Tasks failure domain, real write time, attempt history and the precise v19 migration have passed regression.
- Task 4: production Python 3.11 / OpenCV 5.0 three runs were `147.242s / 151.134s / 148.039s`, median `148.039s`; all three artifacts are byte-identical to the reference SHA-256 `11e0d312...43ea439`, quality `accepted`, 3,600 observations, coverage `99.944% / 100%`. The `<=130s` target was not met. At real Tauri product cadence, capture status was available 40/40, and all four error counts were 0 on normal shutdown; the `1/120` transient unavailable under 50ms artificial stress is retained as a non-blocking residual.
- Task 5: Python `1301 passed, 5 skipped`; Coach `75 passed`; Frontend adapter/source/Browser `7 / 44 / 47 passed` (3 Desktop-conditional skipped), 14 screenshot baselines passed; MSVC Rust `73 passed, 7 ignored`, fmt/check/clippy passed. Real Tauri READY, path-free managed media 410, Settings and process/port cleanup passed.
- This remediation plan can be considered complete, but Task 12 remains No-Go due to Static / Dynamic / Switching, high polling-rate, AMD/Intel, real Provider/OAuth, real worker restart and release engineering.
