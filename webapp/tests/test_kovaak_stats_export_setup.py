"""Behavior tests for automatically enabling KovaaK stats export (kovaak_stats_export_setup).

All scenarios build a PUS copy under ``tmp_path`` and never touch the real KovaaK install directory
(E:/SteamLibrary/...) or AC's real DATA_ROOT; process detection follows the stubbing method of INJECTOR.md §5,
replacing ``kovaaks_settings_inject.find_game_processes``. The hard-restart path additionally
replaces this module's process kill/launch seams (``_kill_game_processes`` / ``_launch_kovaak``),
and never kills/launches real processes.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from webapp.backend import kovaak_stats_export_setup as setup_mod
from webapp.backend import kovaaks_settings_inject as injector

BOOLEAN_KEY = "EBooleanSettingId::SaveStatistics"
INTEGER_KEY = "EIntegerSettingId::StatsExportLevel"
BOM = b"\xef\xbb\xbf"


@pytest.fixture(autouse=True)
def _reset_hard_restart_state():
    """Hard-restart backoff state is a module-level global: reset it before and after each test to avoid cross-contamination."""
    setup_mod._last_hard_restart_monotonic = None
    yield
    setup_mod._last_hard_restart_monotonic = None


def _patch_running_game(
    monkeypatch: pytest.MonkeyPatch,
    events: list[str],
) -> dict:
    """Stub 'game running': process detection/kill/launch all go through a state variable and event log.

    Killing the process clears the state, so the subsequent ``_wait_for_game_exit`` and the injector guard both see
    'exited', allowing the write to proceed.
    """
    state = {"running": [(4321, "FPSAimTrainer.exe")]}

    def fake_find() -> list[tuple[int, str]]:
        return list(state["running"])

    def fake_kill(processes: list[tuple[int, str]]) -> None:
        events.append("kill")
        state["running"] = []

    monkeypatch.setattr(injector, "find_game_processes", fake_find)
    monkeypatch.setattr(setup_mod, "_kill_game_processes", fake_kill)
    return state


def _pus_text(*, save_statistics: bool = False, stats_export_level: int = 0) -> str:
    """Simulated PUS structure (CRLF + Tab indentation + the two target keys + distractor keys)."""
    return "\r\n".join([
        "{",
        '\t"booleanSettings":',
        "\t{",
        '\t\t"%s": %s,' % (BOOLEAN_KEY, "true" if save_statistics else "false"),
        '\t\t"EBooleanSettingId::ShowFps": true',
        "\t},",
        '\t"integerSettings":',
        "\t{",
        '\t\t"%s": %d,' % (INTEGER_KEY, stats_export_level),
        '\t\t"EIntegerSettingId::ChallengeHistogramStats": 3',
        "\t},",
        '\t"floatSettings":',
        "\t{",
        '\t\t"EFloatSettingId::Gamma": 2.2',
        "\t},",
        '\t"version": 3',
        "}",
    ])


def _make_install(tmp_path: Path, raw: bytes) -> tuple[Path, Path]:
    """Return (install_root, PUS path): install_root contains FPSAimTrainer/Saved/SaveGames."""
    savegames = tmp_path / "FPSAimTrainer" / "Saved" / "SaveGames"
    savegames.mkdir(parents=True)
    pus = savegames / injector.PUS_NAME
    pus.write_bytes(raw)
    return tmp_path, pus


def _install_from_text(
    tmp_path: Path,
    text: str,
    *,
    bom: bool = True,
) -> tuple[Path, Path, bytes]:
    raw = (BOM if bom else b"") + text.encode("utf-8")
    install_root, pus = _make_install(tmp_path, raw)
    return install_root, pus, raw


def test_no_install_root_returns_no_install() -> None:
    assert setup_mod.ensure_kovaak_stats_export(None) == setup_mod.RESULT_NO_INSTALL


def test_missing_pus_fails_soft_without_creating_files(tmp_path: Path) -> None:
    result = setup_mod.ensure_kovaak_stats_export(tmp_path)

    assert result == setup_mod.RESULT_FILE_MISSING
    assert not (tmp_path / "FPSAimTrainer").exists()


def test_already_at_target_is_noop_without_backup_or_stdout(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    text = _pus_text(save_statistics=True, stats_export_level=1)
    install_root, pus, raw = _install_from_text(tmp_path, text)

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_ALREADY_OK
    assert pus.read_bytes() == raw
    assert not list(pus.parent.glob("*.bak.*"))
    # In the desktop runtime, stdout is the Tauri ready-protocol channel: the wrapper layer must swallow the injector's print.
    assert capsys.readouterr().out == ""


def test_injection_fixes_exactly_two_keys_and_keeps_rest_byte_identical(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setattr(injector, "find_game_processes", lambda: [])
    text = _pus_text(save_statistics=False, stats_export_level=0)
    install_root, pus, raw = _install_from_text(tmp_path, text)

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_FIXED
    new_raw = pus.read_bytes()
    assert new_raw.startswith(BOM)  # BOM preserved
    new_text = new_raw.decode("utf-8-sig")
    parsed = json.loads(new_text)
    # Both keys take effect with correct types (bool must be a real bool).
    assert parsed["booleanSettings"][BOOLEAN_KEY] is True
    assert parsed["integerSettings"][INTEGER_KEY] == 1
    # All other keys deeply unchanged.
    assert parsed["booleanSettings"]["EBooleanSettingId::ShowFps"] is True
    assert parsed["integerSettings"]["EIntegerSettingId::ChallengeHistogramStats"] == 3
    assert parsed["floatSettings"]["EFloatSettingId::Gamma"] == 2.2
    assert parsed["version"] == 3
    # Untouched lines are byte-identical: exactly two lines differ.
    old_lines = text.split("\r\n")
    new_lines = new_text.split("\r\n")
    assert len(old_lines) == len(new_lines)
    changed = [
        index for index, (old, new) in enumerate(zip(old_lines, new_lines))
        if old != new
    ]
    assert changed == [3, 8]  # SaveStatistics line and StatsExportLevel line
    # Post-write structural integrity assertion (cross-checked with the injector's built-in verifier).
    injector.verify_edited_structure(
        text,
        new_text,
        {
            BOOLEAN_KEY: ("booleanSettings", True),
            INTEGER_KEY: ("integerSettings", 1),
        },
    )
    # Automatic pre-write backup: exactly one, content equals the pre-write bytes.
    backups = list(pus.parent.glob("*.bak.*"))
    assert len(backups) == 1
    assert backups[0].read_bytes() == raw
    assert capsys.readouterr().out == ""


def test_second_call_is_idempotent_noop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(injector, "find_game_processes", lambda: [])
    install_root, pus, raw = _install_from_text(tmp_path, _pus_text())

    assert setup_mod.ensure_kovaak_stats_export(install_root) == setup_mod.RESULT_FIXED
    after_first = pus.read_bytes()
    backups_after_first = list(pus.parent.glob("*.bak.*"))

    assert setup_mod.ensure_kovaak_stats_export(install_root) == setup_mod.RESULT_ALREADY_OK
    assert pus.read_bytes() == after_first
    assert list(pus.parent.glob("*.bak.*")) == backups_after_first


def test_game_running_and_not_at_target_hard_restarts_kill_write_launch(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Game running + settings wrong: kill process → write PUS → relaunch; all three steps happen."""
    events: list[str] = []
    _patch_running_game(monkeypatch, events)
    text = _pus_text()
    install_root, pus, raw = _install_from_text(tmp_path, text)

    def fake_launch(root: Path) -> None:
        # PUS must already be written before launch (proves order is kill→write→launch, not launch first).
        parsed = json.loads(pus.read_bytes().decode("utf-8-sig"))
        assert parsed["booleanSettings"][BOOLEAN_KEY] is True
        assert parsed["integerSettings"][INTEGER_KEY] == 1
        events.append("launch")

    monkeypatch.setattr(setup_mod, "_launch_kovaak", fake_launch)

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_HARD_RESTARTED
    assert events == ["kill", "launch"]
    new_text = pus.read_bytes().decode("utf-8-sig")
    parsed = json.loads(new_text)
    assert parsed["booleanSettings"][BOOLEAN_KEY] is True
    assert parsed["integerSettings"][INTEGER_KEY] == 1
    # Automatic pre-write backup: exactly one, content equals the pre-write bytes.
    backups = list(pus.parent.glob("*.bak.*"))
    assert len(backups) == 1
    assert backups[0].read_bytes() == raw


def test_game_running_but_already_at_target_does_not_touch_game(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """When settings already meet the target, touch nothing: no kill, no write, no launch."""
    events: list[str] = []
    _patch_running_game(monkeypatch, events)
    monkeypatch.setattr(
        setup_mod,
        "_launch_kovaak",
        lambda _root: events.append("launch"),
    )
    text = _pus_text(save_statistics=True, stats_export_level=1)
    install_root, pus, raw = _install_from_text(tmp_path, text)

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_ALREADY_OK
    assert events == []
    assert pus.read_bytes() == raw
    assert not list(pus.parent.glob("*.bak.*"))


def test_hard_restart_backoff_suppresses_second_restart(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Within the backoff window, 'game running + settings still wrong' only logs; no second restart."""
    events: list[str] = []
    _patch_running_game(monkeypatch, events)
    monkeypatch.setattr(
        setup_mod,
        "_launch_kovaak",
        lambda _root: events.append("launch"),
    )
    text = _pus_text()
    install_root, pus, raw = _install_from_text(tmp_path, text)

    first = setup_mod.ensure_kovaak_stats_export(install_root)
    assert first == setup_mod.RESULT_HARD_RESTARTED
    backups_after_first = list(pus.parent.glob("*.bak.*"))
    assert events == ["kill", "launch"]

    # Roll state back to 'still running + still not at target', simulating the next recheck after a restart that didn't fix it.
    pus.write_bytes(raw)
    monkeypatch.setattr(
        injector,
        "find_game_processes",
        lambda: [(4321, "FPSAimTrainer.exe")],
    )
    assert setup_mod._last_hard_restart_monotonic is not None
    assert setup_mod._last_hard_restart_monotonic > time.monotonic() - (
        setup_mod._HARD_RESTART_BACKOFF_SECONDS
    )

    second = setup_mod.ensure_kovaak_stats_export(install_root)

    assert second == setup_mod.RESULT_RESTART_BACKOFF
    assert events == ["kill", "launch"]  # no second kill/launch
    assert pus.read_bytes() == raw  # never write to disk during backoff
    assert list(pus.parent.glob("*.bak.*")) == backups_after_first


def test_hard_restart_allowed_again_after_backoff_elapses(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    _patch_running_game(monkeypatch, events)
    monkeypatch.setattr(
        setup_mod,
        "_launch_kovaak",
        lambda _root: events.append("launch"),
    )
    install_root, _pus, _raw = _install_from_text(tmp_path, _pus_text())
    # Push the last restart time back beyond the backoff window.
    monkeypatch.setattr(
        setup_mod,
        "_last_hard_restart_monotonic",
        time.monotonic() - setup_mod._HARD_RESTART_BACKOFF_SECONDS - 1.0,
    )

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_HARD_RESTARTED
    assert events == ["kill", "launch"]


def test_hard_restart_aborts_write_when_game_survives_kill(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Kill failed (process still alive): never write PUS; return restart_failed."""
    events: list[str] = []
    state = _patch_running_game(monkeypatch, events)

    def kill_but_ignore(_processes: list[tuple[int, str]]) -> None:
        events.append("kill")
        state["running"] = [(4321, "FPSAimTrainer.exe")]  # not killed

    monkeypatch.setattr(setup_mod, "_kill_game_processes", kill_but_ignore)
    monkeypatch.setattr(
        setup_mod,
        "_launch_kovaak",
        lambda _root: events.append("launch"),
    )
    monkeypatch.setattr(setup_mod, "_GAME_EXIT_TIMEOUT_SECONDS", 0.0)
    text = _pus_text()
    install_root, pus, raw = _install_from_text(tmp_path, text)

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_RESTART_FAILED
    assert events == ["kill"]  # not written, not launched
    assert pus.read_bytes() == raw
    assert not list(pus.parent.glob("*.bak.*"))


def test_game_started_between_precheck_and_write_maps_to_skip(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """After the wrapper's precheck passes, an injector guard hit (SystemExit 2) must still be mapped to a skip."""
    calls: list[int] = []

    def fake_processes() -> list[tuple[int, str]]:
        calls.append(1)
        if len(calls) == 1:
            return []  # wrapper precheck: no game process seen
        return [(7, "FPSAimTrainer-Win64-Shipping.exe")]  # injector guard: hit

    monkeypatch.setattr(injector, "find_game_processes", fake_processes)
    text = _pus_text()
    install_root, pus, raw = _install_from_text(tmp_path, text)

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_SKIPPED_GAME_RUNNING
    assert pus.read_bytes() == raw
    assert not list(pus.parent.glob("*.bak.*"))


def test_pus_without_target_keys_fails_soft_and_writes_nothing(tmp_path: Path) -> None:
    """Cross-version PUS missing keys: the injector refuses to add new keys by default (old builds would drop them), so it must skip."""
    text = "\r\n".join([
        "{",
        '\t"booleanSettings":',
        "\t{",
        '\t\t"EBooleanSettingId::ShowFps": true',
        "\t},",
        '\t"integerSettings":',
        "\t{",
        '\t\t"EIntegerSettingId::ChallengeHistogramStats": 3',
        "\t},",
        '\t"version": 3',
        "}",
    ])
    install_root, pus, raw = _install_from_text(tmp_path, text)

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_KEYS_MISSING
    assert pus.read_bytes() == raw
    assert not list(pus.parent.glob("*.bak.*"))


def test_corrupt_pus_returns_error_without_write(tmp_path: Path) -> None:
    install_root, pus, raw = _install_from_text(
        tmp_path, "{ truncated by power loss",
    )

    result = setup_mod.ensure_kovaak_stats_export(install_root)

    assert result == setup_mod.RESULT_ERROR
    assert pus.read_bytes() == raw
    assert not list(pus.parent.glob("*.bak.*"))
