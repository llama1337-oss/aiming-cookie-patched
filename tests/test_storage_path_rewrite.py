"""storage_path_rewrite: unit tests for the one-time rewrite of absolute paths in the database after a storage migration."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pytest

from webapp.backend import storage_path_rewrite as spr

OLD_ROOT = r"D:\OldRoot"
NEW_ROOT = r"E:\NewRoot"


@pytest.fixture(autouse=True)
def _hermetic_default_root(monkeypatch: pytest.MonkeyPatch):
    """Cut off default-root detection: unit tests must not read the dev machine's real migration record."""
    monkeypatch.setattr(spr, "_platform_default_data_root", lambda: None)


def _write_record(
    data_root: Path,
    *,
    source_root: str = OLD_ROOT,
    target_root: str = NEW_ROOT,
    phase: str = "done",
    extra: dict | None = None,
) -> Path:
    record: dict = {
        "sourceRoot": source_root,
        "targetRoot": target_root,
        "phase": phase,
        "movedEntries": ["aiming_cookie.db"],
        "pendingEntries": [],
        "totalBytes": 10,
        "copiedBytes": 10,
        "error": None,
        "updatedAt": "2026-09-29T00:00:00Z",
    }
    if extra:
        record.update(extra)
    path = data_root / "storage-migration.json"
    path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    return path


def _make_db(db_path: Path) -> None:
    con = sqlite3.connect(db_path)
    con.executescript(
        """
        CREATE TABLE sessions (
            id INTEGER PRIMARY KEY, video_path TEXT, note TEXT, size INTEGER
        );
        CREATE TABLE kovaak_runs (
            id INTEGER PRIMARY KEY, video_path TEXT, mouse_trace_path TEXT
        );
        CREATE TABLE evidence (id INTEGER PRIMARY KEY, ref TEXT);
        """
    )
    con.executemany(
        "INSERT INTO sessions (id, video_path, note, size) VALUES (?, ?, ?, ?)",
        [
            (1, r"D:\OldRoot\sessions\9\video.mp4", "keep", 1),
            (2, "D:/OldRoot/sessions/9/derived/frame.png", "keep", 2),
            (3, r"D:\OldRoot", "keep", 3),
            (4, r"D:\OldRootBackup\sessions\1\v.mp4", "keep", 4),
            (5, None, "keep", 5),
            (6, r"E:\Other\sessions\1\v.mp4", "keep", 6),
        ],
    )
    con.execute(
        "INSERT INTO kovaak_runs (id, video_path, mouse_trace_path) VALUES (?, ?, ?)",
        (1, r"D:\OldRoot\runs\a.mp4", r"D:\OldRoot\traces\a.bin"),
    )
    con.execute(
        "INSERT INTO evidence (id, ref) VALUES (?, ?)", (1, r"D:\OldRoot\evidence\e.json")
    )
    con.commit()
    con.close()


def _read_rows(db_path: Path, table: str) -> list[tuple]:
    con = sqlite3.connect(db_path)
    try:
        return con.execute(f"SELECT * FROM {table} ORDER BY id").fetchall()
    finally:
        con.close()


def _record_of(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_missing_migration_record_is_a_no_op(tmp_path: Path):
    _make_db(tmp_path / "aiming_cookie.db")
    before = _read_rows(tmp_path / "aiming_cookie.db", "sessions")

    status = spr.rewrite_paths_for_migration(tmp_path)

    assert status == spr.STATUS_SKIPPED_NO_RECORD
    assert _read_rows(tmp_path / "aiming_cookie.db", "sessions") == before
    assert not (tmp_path / "storage-migration.json").exists()


def test_rewrites_both_separator_forms_and_sets_flag(tmp_path: Path):
    db_path = tmp_path / "aiming_cookie.db"
    _make_db(db_path)
    record_path = _write_record(tmp_path)

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_REWRITTEN
    sessions = _read_rows(db_path, "sessions")
    assert sessions[0] == (1, r"E:\NewRoot\sessions\9\video.mp4", "keep", 1)
    assert sessions[1] == (2, "E:/NewRoot/sessions/9/derived/frame.png", "keep", 2)
    assert sessions[2] == (3, r"E:\NewRoot", "keep", 3)
    # Sibling directories sharing a string prefix must not be hit by mistake; NULL and unrelated roots are kept as-is.
    assert sessions[3] == (4, r"D:\OldRootBackup\sessions\1\v.mp4", "keep", 4)
    assert sessions[4] == (5, None, "keep", 5)
    assert sessions[5] == (6, r"E:\Other\sessions\1\v.mp4", "keep", 6)
    runs = _read_rows(db_path, "kovaak_runs")
    assert runs == [(1, r"E:\NewRoot\runs\a.mp4", r"E:\NewRoot\traces\a.bin")]
    assert _read_rows(db_path, "evidence") == [(1, r"E:\NewRoot\evidence\e.json")]
    # Flag is written back; other fields are preserved.
    record = _record_of(record_path)
    assert record["path_rewrite_done"] is True
    assert record["phase"] == "done"
    assert record["sourceRoot"] == OLD_ROOT
    assert record["targetRoot"] == NEW_ROOT


def test_flag_set_short_circuits(tmp_path: Path):
    db_path = tmp_path / "aiming_cookie.db"
    _make_db(db_path)
    before = _read_rows(db_path, "sessions")
    record_path = _write_record(tmp_path, extra={"path_rewrite_done": True})

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_SKIPPED_FLAG_SET
    assert _read_rows(db_path, "sessions") == before


def test_non_done_phase_is_skipped(tmp_path: Path):
    db_path = tmp_path / "aiming_cookie.db"
    _make_db(db_path)
    before = _read_rows(db_path, "sessions")
    record_path = _write_record(tmp_path, phase="running")

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_SKIPPED_PHASE
    assert _read_rows(db_path, "sessions") == before
    assert "path_rewrite_done" not in _record_of(record_path)


def test_identical_roots_is_a_noop_but_sets_flag(tmp_path: Path):
    db_path = tmp_path / "aiming_cookie.db"
    _make_db(db_path)
    before = _read_rows(db_path, "sessions")
    record_path = _write_record(tmp_path, source_root=OLD_ROOT, target_root="D:/OldRoot")

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_NOOP_IDENTICAL_ROOTS
    assert _read_rows(db_path, "sessions") == before
    assert _record_of(record_path)["path_rewrite_done"] is True


def test_verbatim_prefix_in_record_roots_is_stripped(tmp_path: Path):
    db_path = tmp_path / "aiming_cookie.db"
    _make_db(db_path)
    record_path = _write_record(
        tmp_path,
        source_root=r"\\?\D:\OldRoot",
        target_root=r"\\?\E:\NewRoot",
    )

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_REWRITTEN
    assert _read_rows(db_path, "sessions")[0] == (
        1, r"E:\NewRoot\sessions\9\video.mp4", "keep", 1,
    )


def test_underscore_in_root_matches_literally(tmp_path: Path):
    db_path = tmp_path / "aiming_cookie.db"
    con = sqlite3.connect(db_path)
    con.execute("CREATE TABLE t (id INTEGER PRIMARY KEY, p TEXT)")
    con.executemany(
        "INSERT INTO t (id, p) VALUES (?, ?)",
        [
            (1, r"D:\old_root\a.mp4"),
            (2, r"D:\oldXroot\a.mp4"),  # would be falsely matched if LIKE is not escaped
        ],
    )
    con.commit()
    con.close()
    record_path = _write_record(
        tmp_path, source_root=r"D:\old_root", target_root=r"E:\new_root"
    )

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_REWRITTEN
    assert _read_rows(db_path, "t") == [(1, r"E:\new_root\a.mp4"), (2, r"D:\oldXroot\a.mp4")]


def test_unreadable_record_is_skipped(tmp_path: Path):
    _make_db(tmp_path / "aiming_cookie.db")
    before = _read_rows(tmp_path / "aiming_cookie.db", "sessions")
    record_path = tmp_path / "storage-migration.json"
    record_path.write_text("{not json", encoding="utf-8")

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_SKIPPED_NO_RECORD
    assert _read_rows(tmp_path / "aiming_cookie.db", "sessions") == before


def test_missing_db_skips_without_flag(tmp_path: Path):
    record_path = _write_record(tmp_path)

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_SKIPPED_DB_MISSING
    assert "path_rewrite_done" not in _record_of(record_path)


def test_default_root_fallback_finds_record_when_data_root_differs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """Production custom-location scenario: the record is in the default root, the db is in the effective root (DATA_ROOT)."""
    data_root = tmp_path / "effective"
    default_root = tmp_path / "default"
    data_root.mkdir()
    default_root.mkdir()
    db_path = data_root / "aiming_cookie.db"
    _make_db(db_path)
    record_path = _write_record(default_root)
    monkeypatch.setattr(spr, "_platform_default_data_root", lambda: default_root)

    status = spr.rewrite_paths_for_migration(data_root)

    assert status == spr.STATUS_REWRITTEN
    assert _read_rows(db_path, "sessions")[0] == (
        1, r"E:\NewRoot\sessions\9\video.mp4", "keep", 1,
    )
    assert _record_of(record_path)["path_rewrite_done"] is True


def test_corrupt_db_fails_soft_without_flag(tmp_path: Path):
    db_path = tmp_path / "aiming_cookie.db"
    db_path.write_bytes(b"this is not a sqlite database" * 10)
    record_path = _write_record(tmp_path)

    status = spr.rewrite_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_FAILED
    assert "path_rewrite_done" not in _record_of(record_path)


def test_strip_extended_prefix_mirrors_rust_semantics():
    assert spr.strip_extended_prefix(r"\\?\E:\ACData") == r"E:\ACData"
    assert spr.strip_extended_prefix(r"\\?\UNC\server\share") == r"\\server\share"
    assert spr.strip_extended_prefix(r"E:\ACData") == r"E:\ACData"
    assert spr.strip_extended_prefix(r"\\server\share") == r"\\server\share"
    assert spr.strip_extended_prefix("E:/ACData") == "E:/ACData"
    long_path = r"\\?\E:" + "\\" + "a" * 300
    assert spr.strip_extended_prefix(long_path) == long_path


# ── Session JSON rewrite (sessions/*.json): after the 0928 storage-location migration, the
# absolute paths in session files (video_path / trace.path, etc.) were not fixed along with the db rewrite, so all links to the old root broke.
# Separate flag session_json_rewrite_done, not reusing the db's path_rewrite_done --
# existing machines that already ran the db rewrite (flag already set) must also get this fix.


def _make_session_files(data_root: Path) -> None:
    sessions = data_root / "sessions"
    sessions.mkdir()
    (sessions / "53.json").write_text(
        json.dumps(
            {
                "id": 53,
                "video_path": r"D:\OldRoot\sessions\53\video.mp4",
                "csv_path": "D:/OldRoot/sessions/53/stats.csv",
                "input_snapshot": {
                    "trace": {"path": r"D:\OldRoot\sessions\53\trace.bin"},
                },
                "kovaak_run": {"video": {"path": r"D:\OldRoot\sessions\53\video.mp4"}},
                "external_telemetry": {"frames_path": None},
                "note": r"D:\OldRootBackup\sessions\53\keep.mp4",
                "unrelated": r"E:\Other\sessions\53\v.mp4",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    (sessions / "_counter.json").write_text(json.dumps({"next": 54}), encoding="utf-8")
    (sessions / "_deletion_tombstones.json").write_text("[]", encoding="utf-8")
    (sessions / "corrupt.json").write_text("{not json", encoding="utf-8")


def _load_session(data_root: Path, name: str) -> dict:
    return json.loads(
        (data_root / "sessions" / name).read_text(encoding="utf-8"),
    )


def test_session_json_rewrite_updates_every_matching_field(tmp_path: Path):
    _make_session_files(tmp_path)
    record_path = _write_record(tmp_path)

    status = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_REWRITTEN
    session = _load_session(tmp_path, "53.json")
    assert session["video_path"] == r"E:\NewRoot\sessions\53\video.mp4"
    assert session["csv_path"] == "E:/NewRoot/sessions/53/stats.csv"
    assert session["input_snapshot"]["trace"]["path"] == r"E:\NewRoot\sessions\53\trace.bin"
    assert session["kovaak_run"]["video"]["path"] == r"E:\NewRoot\sessions\53\video.mp4"
    # Sibling directories sharing the prefix, NULL, and unrelated roots are kept as-is.
    assert session["note"] == r"D:\OldRootBackup\sessions\53\keep.mp4"
    assert session["external_telemetry"]["frames_path"] is None
    assert session["unrelated"] == r"E:\Other\sessions\53\v.mp4"
    # The separate flag is written back, the db flag is unaffected, and other record fields are kept.
    record = _record_of(record_path)
    assert record["session_json_rewrite_done"] is True
    assert "path_rewrite_done" not in record
    assert record["sourceRoot"] == OLD_ROOT


def test_session_json_rewrite_runs_after_db_flag_is_set(tmp_path: Path):
    """Existing migrated machines: session files must be rewritten even if the db flag is already set (the premise of this fix)."""
    _make_session_files(tmp_path)
    record_path = _write_record(tmp_path, extra={"path_rewrite_done": True})

    status = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_REWRITTEN
    assert _load_session(tmp_path, "53.json")["video_path"] == r"E:\NewRoot\sessions\53\video.mp4"


def test_session_json_rewrite_flag_short_circuits(tmp_path: Path):
    _make_session_files(tmp_path)
    before = (tmp_path / "sessions" / "53.json").read_text(encoding="utf-8")
    record_path = _write_record(tmp_path, extra={"session_json_rewrite_done": True})

    status = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_SKIPPED_FLAG_SET
    assert (tmp_path / "sessions" / "53.json").read_text(encoding="utf-8") == before


def test_session_json_rewrite_is_idempotent(tmp_path: Path):
    _make_session_files(tmp_path)
    record_path = _write_record(tmp_path)

    first = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)
    after = (tmp_path / "sessions" / "53.json").read_text(encoding="utf-8")
    second = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)

    assert first == spr.STATUS_REWRITTEN
    assert second == spr.STATUS_SKIPPED_FLAG_SET
    assert (tmp_path / "sessions" / "53.json").read_text(encoding="utf-8") == after


def test_session_json_rewrite_skips_meta_files_and_corrupt_json(tmp_path: Path):
    _make_session_files(tmp_path)
    record_path = _write_record(tmp_path)

    status = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_REWRITTEN
    assert _load_session(tmp_path, "_counter.json") == {"next": 54}
    assert (tmp_path / "sessions" / "_deletion_tombstones.json").read_text(
        encoding="utf-8",
    ) == "[]"
    assert (tmp_path / "sessions" / "corrupt.json").read_text(encoding="utf-8") == "{not json"


def test_session_json_rewrite_verbatim_prefix_in_record_roots(tmp_path: Path):
    r"""Real record shape: targetRoot carries the \\?\ prefix (verbatim from the 0928 migration record)."""
    _make_session_files(tmp_path)
    record_path = _write_record(
        tmp_path,
        source_root=r"\\?\D:\OldRoot",
        target_root=r"\\?\E:\NewRoot",
    )

    status = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_REWRITTEN
    assert _load_session(tmp_path, "53.json")["video_path"] == r"E:\NewRoot\sessions\53\video.mp4"


def test_session_json_rewrite_missing_sessions_dir_skips_without_flag(tmp_path: Path):
    record_path = _write_record(tmp_path)

    status = spr.rewrite_session_json_paths_for_migration(tmp_path, record_path)

    assert status == spr.STATUS_SKIPPED_SESSIONS_MISSING
    assert "session_json_rewrite_done" not in _record_of(record_path)


def test_session_json_rewrite_missing_record_is_a_no_op(tmp_path: Path):
    _make_session_files(tmp_path)
    before = (tmp_path / "sessions" / "53.json").read_text(encoding="utf-8")

    status = spr.rewrite_session_json_paths_for_migration(tmp_path)

    assert status == spr.STATUS_SKIPPED_NO_RECORD
    assert (tmp_path / "sessions" / "53.json").read_text(encoding="utf-8") == before
    assert not (tmp_path / "storage-migration.json").exists()


def test_session_json_rewrite_default_root_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """Production custom-location scenario: the record is in the default root, session files are in the effective root (DATA_ROOT)."""
    data_root = tmp_path / "effective"
    default_root = tmp_path / "default"
    data_root.mkdir()
    default_root.mkdir()
    _make_session_files(data_root)
    record_path = _write_record(default_root)
    monkeypatch.setattr(spr, "_platform_default_data_root", lambda: default_root)

    status = spr.rewrite_session_json_paths_for_migration(data_root)

    assert status == spr.STATUS_REWRITTEN
    assert _load_session(data_root, "53.json")["video_path"] == r"E:\NewRoot\sessions\53\video.mp4"
    assert _record_of(record_path)["session_json_rewrite_done"] is True


def test_startup_hook_runs_both_rewrites(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    from webapp.backend import config as backend_config

    _make_db(tmp_path / "aiming_cookie.db")
    _make_session_files(tmp_path)
    _write_record(tmp_path)
    monkeypatch.setattr(backend_config, "DATA_ROOT", tmp_path)

    summary = spr.run_startup_path_rewrite()

    assert summary is not None
    assert "db=rewritten" in summary
    assert "session_json=rewritten" in summary
    assert _read_rows(tmp_path / "aiming_cookie.db", "sessions")[0][1] == r"E:\NewRoot\sessions\9\video.mp4"
    assert _load_session(tmp_path, "53.json")["video_path"] == r"E:\NewRoot\sessions\53\video.mp4"
