# 2026-07-09 Review — Test Quality + Regression

## Health | C

**Overall assessment**: Tests cover the core paths but lack critical security tests (IDOR), and the must-fix-but-unfixed items have no tests exposing them. Assertion strength is moderate; mocking is reasonable but too broad (some tests only verify that the mock was called, not the real logic).

**C/H/M/L**
- C (Critical): 1 — IDOR tests completely missing (must-fix unfixed item #1)
- H (High): 3 — 3 of the 4 fixes in 5a5bb84 have no regression tests; must-fix unfixed items #2/#3 have no tests
- M (Medium): 6 — test blind spots (CV/vision/analysis/pan_tracker resource leak); weak assertions
- L (Low): 4 — conftest conflict; test organization; fixture reuse could be improved

---

## Baseline (tests/ 127 passed + webapp/tests/ 47 passed 1 skipped, no regression)

```
tests/: 127 passed in 2.69s
webapp/tests/: 47 passed, 1 skipped in 2.71s
```

**No-regression confirmation**: Consistent with yesterday's commit message report. However, the tests themselves have blind spots; whether untested functionality has been broken cannot be verified by the tests.

---

## 5a5bb84 Fix Regression Coverage (item by item ✅/❌)

| Fix | Location | Fix content | Regression test | Conclusion |
|--------|------|----------|----------|------|
| 1 | `analysis.py:191-197` | `sys.exit(1) → raise FileNotFoundError` | ❌ None | No `run_analysis` test in tests/ |
| 2 | `profiles.py:79` | Added `decel_frac low` to `ROOT_CAUSES` | ✅ Indirectly covered | `test_planning.py:128/136` uses this signal; `test_diagnosis.py:12-16` verifies all archetype conditions are in ROOT_CAUSES (prevents future regression) |
| 3 | `video.py:25-56` | Added try/finally to `get_video_metadata` | ❌ None | `test_progress_a.py:33/135` mocks this function; real behavior not tested |
| 4 | `flicking.py:417/514` | `submovement_overlap` docstring naming clarification | N/A | Docstring changes need no tests |

**Conclusion**: Of the 4 fixes, **only 1 has regression test coverage** (profiles.py, indirectly); the other 3 changes did not trigger any failing tests.

---

## Test Blind Spots for Must-Fix Unfixed Items (IDOR/NaN/pan_tracker)

### 1. IDOR (webapp) — 🔴 CRITICAL test blind spot

**Current state**: `webapp/tests/` has **no ownership/privilege-escalation tests at all**.

**Evidence**:
```bash
$ grep -r "403\|Forbidden\|cross.*user\|different.*user" webapp/tests/
# No matches found
```

All session-related endpoint tests use a single user (default "u1"), with no cross-user access tests:
- `test_routes_coach.py`: `/api/sessions/{sid}/video`, `/timeline`, `/chat` — only tests the happy path, no user_id validation
- `test_routes_chat.py`: `/api/sessions/{sid}/chat` POST/GET — all use `user_id: str = "u1"`
- `test_routes.py`: `/api/sessions/{sid}` GET — single-user tests
- `test_llm_budget.py`: only tests quota isolation between users, not ownership

**Impact**: Once registration opens, user A can enumerate session_ids to access user B's video/diagnosis/chat/budget. This is a **Critical security vulnerability**, and it is completely uncovered by tests.

**Recommendation**: Add a `test_cross_user_access_forbidden_403` test suite:
```python
async def test_get_session_cross_user_403():
    sid = await queue.enqueue("alice", "/v", "/c")
    async with AsyncClient(..., headers={"X-User-Id": "bob"}) as client:
        resp = await client.get(f"/api/sessions/{sid}")
    assert resp.status_code == 403  # currently 200, no ownership check
```

---

### 2. CSV all-miss NaN crash (flicking) — 🔴 HIGH test blind spot

**Current state**: tests/ has no "all miss" scenario test.

**Must-fix unfixed description** (yesterday's 02-flicking H-2): A valid KovaaK scenario can miss every target, causing `math.ceil(NaN)` to crash.

**Search results**:
```bash
$ grep -r "all.*miss\|all.*miss\|NaN.*miss" tests/
# Only found the throughput NaN test (test_progress_a.py:82-113), not an all-miss scenario
```

**Impact**: A real user scenario (extremely low accuracy) will trigger a ValueError, which the tests do not catch.

**Recommendation**: Add a `test_all_miss_targets_no_crash` test (synthetic all-NaN `hit=` scenario).

---

### 3. pan_tracker try/finally resource leak — 🟡 HIGH test blind spot

**Current state**: tests/ has no VideoCapture resource management tests.

**Must-fix unfixed description** (yesterday's 02-flicking H-1): `pan_tracker.py:141-184 compute_pan_trajectory` has cap = cv2.VideoCapture(...) but no try/finally.

**Search results**:
```bash
$ grep -r "release()\|VideoCapture\|cleanup\|try.*finally" tests/
# No matches found
```

**Impact**: Exception paths (corrupted video/permission issues) will leak Windows handles, uncovered by tests.

**Recommendation**: Add `test_compute_pan_trajectory_releases_cap_on_exception` (simulate a cv2.VideoCapture exception and verify the resource is released).

---

## Test Quality Issues

### Assertion strength

**✅ Good**:
- `test_advice_tracking.py`: concrete value assertions (`assert acc.severity == "fix"`)
- `test_diagnosis.py`: verifies the three-layer structure (`assert levels == ["symptom", "physical", "training"]`)
- `test_agent.py`: verifies message structure and tool_use_id correspondence

**⚠️ Weak**:
- Some tests only `assert result is not None` (e.g. `test_report.py:34`), without verifying content
- `test_smoke.py`: only `assert kovaak_tracker.coach is not None` (nearly worthless)

**Recommendation**: Replace `is not None` assertions with concrete field checks (e.g. `assert r.diagnosis.comparison is not None and len(...) > 0`).

---

### Mocking reasonableness

**✅ Good**:
- `test_agent.py` / `test_agent_chat.py`: mock the backend but keep the real agent loop logic
- `test_advice_tracking.py`: runs the full rule engine, no mocks
- `test_progress_a.py`: monkeypatches trajectory generation but keeps downstream analysis logic

**⚠️ Too broad**:
- `test_progress_a.py:33/135`: `monkeypatch.setattr(P, "get_video_metadata", ...)` → the try/finally fix in `video.py` is completely bypassed and untested
- `test_report.py`: partial backend mock (`_Boom` exception) but the real degradation behavior is not verified

**Recommendation**: For resource-management fixes (try/finally), add standalone integration tests rather than only bypassing via mocks.

---

### Flaky tests

**✅ No flaky tests found**:
```bash
$ grep -r "time\.sleep\|sleep(\|random\.rand\|\.shuffle" tests/
# No matches found
```

Tests have no timing dependencies, randomness, or implicit ordering dependencies.

---

### Coverage blind spots (untested kovaak_tracker/ modules)

Compared against the 27 `kovaak_tracker/**/*.py` files, the following **have no dedicated tests**:

| Module | Risk | Recommendation |
|------|------|------|
| `aligner.py` | 159 lines, deprecated (yesterday's 09 D-1) | Delete or mark deprecated |
| `start_frame.py` | Start frame detection, core algorithm | Add unit tests |
| `calibration_cli.py` | CLI interaction, complex logic | Hard to test (depends on OpenCV windows), acceptable |
| `analysis.py` | tracking main entry, sys.exit already fixed | Add `run_analysis` exception tests |
| `tracking.py` | CSRT tracking engine, complex | Hard to test (depends on CV), acceptable |
| `vision.py` | HSV blob detection, CV primitives | Add unit tests (synthetic images) |
| `pan_tracker.py` | flicking main path, resource leak risk | Add resource management + all-miss tests |

**Current coverage**: concentrated in coach/ (11 files) + csv_parser + progress_a + smoke. CV/tracking/pan_tracker are nearly blank.

---

### Dead tests

**✅ No obvious dead tests**:
- `test_narrator.py`: tests narrator generation logic; although the runtime has switched to the agent, it is still valid as a fallback (CLAUDE.md confirms "kept as manual fallback")
- `test_planning.py`: tests ④ dynamic prescriptions, already merged (recorded in memory)
- `test_progress.py`: tests historical trends, actively used

**Note**: Yesterday's 09 YAGNI mentioned `narrator dual-track ~340 lines` leaning toward deletion, but this needs Diandian's decision. If deleted, `test_narrator.py` must be deleted alongside it.

---

## conftest Conflict Status + Recommendations

**Current state**: A path conflict between `tests/conftest.py` and `webapp/tests/conftest.py` forces running in two batches.

**Evidence**:
```python
# tests/conftest.py
import sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# webapp/tests/conftest.py  
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))  # duplicate setup
@pytest_asyncio.fixture(autouse=True)  # no conflict with tests/ but duplicate definition
```

**Current impact**: Must run `python -m pytest tests/ -q` then `python -m pytest webapp/tests/ -q`; cannot run in one go.

**Recommendations** (ordered by cost):
1. **Low cost**: keep the status quo and add a CI script that runs in two batches (already done this way)
2. **Medium cost**: rename `webapp/tests/conftest.py → webapp/conftest_pytest.py` for explicit isolation
3. **High cost**: migrate `tests/` to `kovaak_tracker/tests/` to eliminate sys.path duplication (requires updating all imports)

---

## End-to-End vs Unit Ratio

**Statistics** (by file):
- **Unit tests**: `test_providers.py`, `test_diagnosis.py`, `test_csv_parser.py`, `test_advice_tracking.py` (4 files)
- **Integration/E2E**: `test_e2e.py`, `test_agent.py`, `test_agent_chat.py`, `test_report.py`, `test_planning.py`, `test_progress.py`, `test_visualization.py` (7 files)
- **Smoke**: `test_smoke.py` (1 file)
- **Webapp E2E**: `test_routes*.py`, `test_llm_budget.py`, `test_queue.py`, `test_db.py`, `test_worker.py`, `test_e2e.py` (8 files)

**Ratio**: about **40% unit / 60% integration**, healthy.

**Fixture reuse**:
- ✅ Good: `_diag()`, `_summary()`, `_fake_report_dict()` are highly reused
- ⚠️ Could improve: webapp tests' `_seed_done_session` is defined twice, in `test_routes_coach.py` and `test_routes_chat.py`

---

## Biggest Test Blind Spot in One Sentence

**IDOR (webapp ownership validation) has zero test coverage** — once registration opens, the very first user can enumerate and access other people's data, and the test suite cannot catch this vulnerability.
