"""Snapshot hook tests for the diagnosis scenario-reading context layer.

Covers two hooks:
- kovaak_run_store._local_scenario_reading: local .sce parsing (local-first/workshop/
  fail-open when KovaaK is not installed), an independent new key that does not take part in type classification;
- kovaak_run_projection.public_analysis_input_snapshot: the new key is exposed along with the snapshot.
"""
from __future__ import annotations

from pathlib import Path

import pytest

from webapp.backend import kovaak_run_store  # noqa: F401 - import first to break the circular import
from webapp.backend import kovaak_run_projection
from kovaak_tracker.sce_reading import SCENARIO_READING_DESCRIPTOR_SCHEMA_VERSION

_SCE = (
    "Name=Store Synth\n"
    "PlayerCharacters=Player\n"
    "BotCharacters=synth.bot\n"
    "Timelimit=60.0\n"
    "AddedBots=synth.bot\n"
    "InvincibleBots=false\n"
    "Timescale=1.0\n"
    "TimeRefilledByKill=0.0\n"
    "ScoreToWin=1000.0\n"
    "ScorePerDamage=0.0\n"
    "ScorePerKill=1.0\n"
    "ScorePerTime=0.0\n"
    "ScoreLossPerDamageTaken=0.0\n"
    "ScoreLossPerMiss=0.0\n"
    "ScoreMultAccuracy=false\n"
    "\n"
    "[Bot Profile]\n"
    "Name=synth\n"
    "DodgeProfileNames=still\n"
    "CharacterProfile=synthchar\n"
    "\n"
    "[Dodge Profile]\n"
    "Name=still\n"
    "ToggleLeftRight=true\n"
    "MinLRTimeChange=0.2\n"
    "MaxLRTimeChange=0.5\n"
    "\n"
    "[Character Profile]\n"
    "Name=synthchar\n"
    "MaxHealth=1.0\n"
    "MaxSpeed=0.0\n"
    "MovementType=Base\n"
    "\n"
    "[Character Profile]\n"
    "Name=Player\n"
    "MaxHealth=100.0\n"
    "WeaponProfileNames=;;;;;;;\n"
    "\n"
    "[Map Data]\n"
    "reflex map version 8\n"
).encode("utf-8")


def _make_install(tmp_path: Path) -> Path:
    install = tmp_path / "steamapps" / "common" / "FPSAimTrainer"
    scenarios = install / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios"
    scenarios.mkdir(parents=True)
    (scenarios / "Store Synth.sce").write_bytes(_SCE)
    return install


def test_local_scenario_reading_reads_local_sce(tmp_path, monkeypatch):
    install = _make_install(tmp_path)
    monkeypatch.setenv("KOVAAK_INSTALL_DIR", str(install))
    reading = kovaak_run_store._local_scenario_reading("Store Synth")
    assert reading["availability"] == "available"
    assert reading["schema_version"] == SCENARIO_READING_DESCRIPTOR_SCHEMA_VERSION
    # Semantic mapping: MaxSpeed=0 + kill-based scoring → static clicking (reposition style)
    assert reading["training"]["semantics"] == "static_clicking"
    assert reading["training"]["semantics_basis"] == "reposition_style"
    assert reading["source"]["origin"] == "local_scenarios"


def test_local_scenario_reading_fail_open_when_install_missing(monkeypatch):
    monkeypatch.setenv(
        "KOVAAK_INSTALL_DIR", str(Path(__file__).parent / "no-such-kovaak"),
    )
    reading = kovaak_run_store._local_scenario_reading("Store Synth")
    assert reading["availability"] == "unavailable"
    assert reading["reason"] == "sce_not_found"


def test_local_scenario_reading_fail_open_without_install(monkeypatch):
    # Short-circuit install dir discovery directly: returning None simulates "KovaaK not installed / not detected"
    monkeypatch.setattr(
        "webapp.backend.config.resolve_kovaak_install_dir", lambda: None,
    )
    reading = kovaak_run_store._local_scenario_reading("Anything")
    assert reading["availability"] == "unavailable"
    assert reading["reason"] == "install_unavailable"


def test_local_scenario_reading_rejects_unsafe_scenario_name(monkeypatch, tmp_path):
    monkeypatch.setenv("KOVAAK_INSTALL_DIR", str(_make_install(tmp_path)))
    reading = kovaak_run_store._local_scenario_reading(r"..\\evil")
    assert reading["availability"] == "unavailable"
    assert reading["reason"] == "invalid_scenario_name"


def test_public_snapshot_exposes_scenario_reading_descriptor():
    descriptor = {
        "schema_version": SCENARIO_READING_DESCRIPTOR_SCHEMA_VERSION,
        "display_name": "Store Synth",
        "availability": "available",
        "training": {"semantics": "static_clicking"},
    }
    snapshot = {
        "schema_version": "analysis_input_snapshot.v3",
        "run_id": 1,
        "scenario": "Store Synth",
        "scenario_reading_descriptor": descriptor,
    }
    public = kovaak_run_projection.public_analysis_input_snapshot(snapshot)
    assert public["scenario_reading_descriptor"] == descriptor


def test_public_snapshot_omits_absent_reading_descriptor():
    public = kovaak_run_projection.public_analysis_input_snapshot(
        {"schema_version": "analysis_input_snapshot.v3", "run_id": 1},
    )
    assert "scenario_reading_descriptor" not in public


# ---------------------------------------------------------------------------
# End-to-end: build_analysis_input_snapshot writes the new key to disk (v1 type-classification input stays unchanged)
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_analysis_input_snapshot_carries_reading_descriptor(
    tmp_path, monkeypatch,
):
    import hashlib

    install = _make_install(tmp_path)
    monkeypatch.setenv("KOVAAK_INSTALL_DIR", str(install))

    def source_summary(path: Path, parser_version: str) -> dict:
        stat = path.stat()
        return {
            "source": {
                "path": str(path.resolve()),
                "basename": path.name,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                "size": stat.st_size,
                "mtime_ns": stat.st_mtime_ns,
                "parser_version": parser_version,
                "availability": "available",
            },
        }

    stats = tmp_path / "Stats.csv"
    performance_file = tmp_path / "Performance.perf"
    stats.write_bytes(b"stats")
    performance_file.write_bytes(b"performance")
    run = await kovaak_run_store.upsert_kovaak_run(
        user_id="u1",
        source_key="reading-snapshot-run",
        scenario="Store Synth",
        stats_path=str(stats),
        performance_path=str(performance_file),
        stats_summary=source_summary(stats, "kovaak_stats.v1"),
        performance_summary=source_summary(performance_file, "kovaak_performance.v1"),
    )
    snapshot = await kovaak_run_store.build_analysis_input_snapshot(run["id"], "u1")
    reading = snapshot["scenario_reading_descriptor"]
    assert reading["availability"] == "available"
    assert reading["training"]["semantics"] == "static_clicking"
    # v1 type-classification input and the context layer sit side by side without affecting each other
    assert "scenario_behavior_descriptor" in snapshot
    assert "scenario_resolution" in snapshot
    # Public projection exposes the new key
    public = kovaak_run_projection.public_analysis_input_snapshot(snapshot)
    assert public["scenario_reading_descriptor"]["availability"] == "available"


@pytest.mark.asyncio
async def test_analysis_input_snapshot_reading_descriptor_unavailable_without_sce(
    tmp_path, monkeypatch,
):
    import hashlib

    install = tmp_path / "steamapps" / "common" / "FPSAimTrainer"
    (install / "FPSAimTrainer" / "Saved" / "SaveGames" / "Scenarios").mkdir(
        parents=True,
    )
    monkeypatch.setenv("KOVAAK_INSTALL_DIR", str(install))

    def source_summary(path: Path, parser_version: str) -> dict:
        stat = path.stat()
        return {
            "source": {
                "path": str(path.resolve()),
                "basename": path.name,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                "size": stat.st_size,
                "mtime_ns": stat.st_mtime_ns,
                "parser_version": parser_version,
                "availability": "available",
            },
        }

    stats = tmp_path / "Stats.csv"
    performance_file = tmp_path / "Performance.perf"
    stats.write_bytes(b"stats")
    performance_file.write_bytes(b"performance")
    run = await kovaak_run_store.upsert_kovaak_run(
        user_id="u1",
        source_key="reading-missing-sce-run",
        scenario="No Such Map",
        stats_path=str(stats),
        performance_path=str(performance_file),
        stats_summary=source_summary(stats, "kovaak_stats.v1"),
        performance_summary=source_summary(performance_file, "kovaak_performance.v1"),
    )
    snapshot = await kovaak_run_store.build_analysis_input_snapshot(run["id"], "u1")
    reading = snapshot["scenario_reading_descriptor"]
    # fail-open: a missing .sce for this scenario doesn't block the snapshot; the unavailable fact is written to disk
    assert reading["availability"] == "unavailable"
    assert reading["reason"] == "sce_not_found"
