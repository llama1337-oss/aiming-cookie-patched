from __future__ import annotations

import os
import shutil
import sys
import tempfile
from pathlib import Path

# Make `import webapp` discoverable by tests (add project root to sys.path)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

import pytest_asyncio

# Test data root (isolated) -- must override the external environment before importing webapp modules.
TEST_DATA_ROOT = Path(tempfile.mkdtemp(prefix="aiming_cookie_test_")).resolve()
os.environ["VIDEO_TMP_DIR"] = str(TEST_DATA_ROOT)
os.environ["DATA_ROOT"] = str(TEST_DATA_ROOT)
# Unit tests must never auto-discover or read a developer's live KovaaK install.
os.environ["KOVAAK_INSTALL_DIR"] = str(TEST_DATA_ROOT / "missing-kovaak")


def _clean_test_data_root() -> None:
    temp_root = Path(tempfile.gettempdir()).resolve()
    if (
        TEST_DATA_ROOT.parent != temp_root
        or not TEST_DATA_ROOT.name.startswith("aiming_cookie_test_")
    ):
        raise RuntimeError("refusing to clean a non-test data root")
    if TEST_DATA_ROOT.is_symlink():
        TEST_DATA_ROOT.unlink()
    elif TEST_DATA_ROOT.exists():
        shutil.rmtree(TEST_DATA_ROOT)


@pytest_asyncio.fixture(autouse=True)
async def isolated_db():
    """Reset the dedicated test data directory before and after each test (file storage, no DB)."""
    from webapp.backend import config

    if Path(config.DATA_ROOT).resolve() != TEST_DATA_ROOT:
        raise RuntimeError("test data root was not isolated before backend import")
    _clean_test_data_root()
    TEST_DATA_ROOT.mkdir(parents=True)
    # The queue's session cache self-heals via stat fingerprints, but each test uses a fresh DATA_ROOT,
    # so clear it first to keep leftover entries from the previous test out of assertions (also makes cache-count assertions deterministic).
    from webapp.backend import queue as _queue
    _queue._SESSION_CACHE.clear()
    # kovaak_run_store's meta/light caches and storage ledger validation table, plus workspace accounting,
    # likewise: process-level derived caches that must be cleared between tests for deterministic assertions.
    from webapp.backend import kovaak_run_store as _runs
    from webapp.backend import workspace as _workspace
    _runs._RUN_META_CACHE.clear()
    _runs._SESSION_LIGHT_CACHE.clear()
    _runs._LEDGER_VALIDATED_DIR_MTIME.clear()
    _runs._ORPHAN_SPAN_CACHE.clear()
    _workspace._WORKSPACE_SIZE_LEDGER.clear()
    try:
        yield
    finally:
        _clean_test_data_root()
