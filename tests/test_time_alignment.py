from datetime import datetime, timezone, timedelta

import pytest

from kovaak_tracker.performance_parser import (
    ChallengeProfile,
    PerformanceData,
    PerformanceEvent,
    PerformanceHeader,
)
from kovaak_tracker.time_alignment import TimeAlignmentError, resolve_time_window


LOCAL_TZ = timezone(timedelta(hours=8))


def performance(*, start_ms=1_699_897_600_000, time_limit=60.0, timescale=1.0,
                 bot_max_lives=(), end_kills=0.0, end_damage=0.0, events=()):
    return PerformanceData(
        header=PerformanceHeader(
            scenario_name="scenario",
            challenge_start_utc=start_ms,
            challenge_profile=ChallengeProfile(
                time_limit=time_limit,
                timescale=timescale,
                bot_max_lives=tuple(bot_max_lives),
                end_challenge_after_kills=end_kills,
                end_challenge_after_damage=end_damage,
            ),
        ),
        events=tuple(events),
    )


def test_reconstructs_millisecond_start_from_stats_and_perf_second():
    result = resolve_time_window(
        performance(),
        stats_challenge_start="01:46:40.321",
        local_timezone=LOCAL_TZ,
    )

    assert result.start_ms == 1_699_897_600_321
    assert result.start_source == "stats_challenge_start"
    assert result.end_ms == result.start_ms + 60_000
    assert result.timebase_version == "time_alignment.v2"


def test_timescale_timer_window_without_pause():
    result = resolve_time_window(
        performance(time_limit=60.0, timescale=0.7),
        stats_challenge_start="01:46:40.321",
        local_timezone=LOCAL_TZ,
    )

    assert result.duration_ms == 85_714
    assert result.end_source == "timer_profile"


def test_pause_count_event_fails_closed_before_using_active_event_time():
    with pytest.raises(TimeAlignmentError, match="pause_unsupported"):
        resolve_time_window(
            performance(
                events=(
                    PerformanceEvent(
                        timestamp=11.484201,
                        payload_type="pauseCount",
                        count=1,
                    ),
                ),
            ),
            stats_challenge_start="01:46:40.321",
            performance_event_times_seconds=[59.944450],
            local_timezone=LOCAL_TZ,
        )


def test_coarse_pause_duration_fails_closed():
    with pytest.raises(TimeAlignmentError, match="pause_unsupported"):
        resolve_time_window(
            performance(time_limit=60.0, timescale=0.7),
            stats_challenge_start="01:46:40.321",
            pause_duration_seconds=7.0,
            local_timezone=LOCAL_TZ,
        )


def test_stats_pause_count_fails_closed_without_performance_pause_event():
    with pytest.raises(TimeAlignmentError, match="pause_unsupported"):
        resolve_time_window(
            performance(),
            stats_challenge_start="01:46:40.321",
            pause_count=1,
            local_timezone=LOCAL_TZ,
        )


def test_zero_pause_count_event_preserves_normal_window():
    result = resolve_time_window(
        performance(
            events=(
                PerformanceEvent(
                    timestamp=0.0,
                    payload_type="pauseCount",
                    count=0,
                ),
            ),
        ),
        stats_challenge_start="01:46:40.321",
        local_timezone=LOCAL_TZ,
    )

    assert result.duration_ms == 60_000
    assert result.end_source == "timer_profile"


def test_event_terminated_run_uses_latest_stats_event_over_filename_hint():
    result = resolve_time_window(
        performance(time_limit=1_000.0, bot_max_lives=(5,)),
        stats_challenge_start="01:46:40.321",
        stats_event_times_seconds=[113.944],
        performance_event_times_seconds=[113.934],
        filename_time=datetime(2023, 11, 14, 1, 48, 33, tzinfo=LOCAL_TZ),
        local_timezone=LOCAL_TZ,
    )

    assert result.duration_ms == 113_944
    assert result.end_source == "stats_event"
    assert result.filename_end_hint_ms == 112_679
    assert "filename_time_is_coarse_hint" in result.warnings


def test_cross_midnight_filename_hint_is_resolved_on_next_local_day():
    result = resolve_time_window(
        performance(start_ms=1_702_569_540_000),
        stats_challenge_start="23:59:00.500",
        filename_time="2023.12.15-00.00.03",
        local_timezone=LOCAL_TZ,
    )

    assert result.filename_end_hint_ms == 62_500
    assert "filename_time_is_coarse_hint" in result.warnings


def test_window_is_half_open():
    result = resolve_time_window(
        performance(),
        stats_challenge_start="01:46:40.000",
        local_timezone=LOCAL_TZ,
    )

    assert result.contains(result.start_ms)
    assert not result.contains(result.end_ms)


def test_missing_stats_start_falls_back_explicitly_to_perf_anchor():
    result = resolve_time_window(performance(), local_timezone=LOCAL_TZ)

    assert result.start_ms == 1_699_897_600_000
    assert result.start_source == "performance_challenge_start_utc"
    assert result.stats_anchor_status == "missing"
    assert "stats_anchor_missing" in result.warnings


def test_exact_stats_epoch_has_stable_status_without_warning():
    result = resolve_time_window(
        performance(),
        stats_challenge_start_epoch_ms=1_699_897_600_000,
    )

    assert result.start_ms == 1_699_897_600_000
    assert result.stats_anchor_status == "explicit_epoch"
    assert result.warnings == ()


def test_conflicting_stats_start_fails_closed():
    with pytest.raises(TimeAlignmentError, match="anchor_conflict"):
        resolve_time_window(
            performance(),
            stats_challenge_start="01:47:41.321",
            local_timezone=LOCAL_TZ,
        )


def test_anchor_mismatch_within_two_seconds_uses_stats_ms_anchor():
    # Second-bucket difference of 1 (1321ms): primary-source rule lets it pass, the Stats millisecond anchor takes precedence, and the deviation goes into warnings.
    result = resolve_time_window(
        performance(),
        stats_challenge_start="01:46:41.321",
        local_timezone=LOCAL_TZ,
    )

    assert result.start_ms == 1_699_897_601_321
    assert result.start_source == "stats_challenge_start"
    assert "anchor_mismatch_ms=1321" in result.warnings


def test_anchor_mismatch_negative_offset_still_uses_stats_ms_anchor():
    result = resolve_time_window(
        performance(),
        stats_challenge_start="01:46:38.500",
        local_timezone=LOCAL_TZ,
    )

    assert result.start_ms == 1_699_897_598_500
    assert "anchor_mismatch_ms=-1500" in result.warnings


def test_anchor_mismatch_at_exactly_two_seconds_passes():
    result = resolve_time_window(
        performance(),
        stats_challenge_start="01:46:42.000",
        local_timezone=LOCAL_TZ,
    )

    assert result.start_ms == 1_699_897_602_000
    assert "anchor_mismatch_ms=2000" in result.warnings


def test_anchor_mismatch_just_over_two_seconds_fails_closed():
    with pytest.raises(TimeAlignmentError, match="anchor_conflict"):
        resolve_time_window(
            performance(),
            stats_challenge_start="01:46:42.001",
            local_timezone=LOCAL_TZ,
        )


def test_exact_second_match_keeps_no_mismatch_warning():
    # When the second buckets match (normal sub-second refinement), no anchor_mismatch warning may be appended.
    result = resolve_time_window(
        performance(),
        stats_challenge_start="01:46:40.321",
        local_timezone=LOCAL_TZ,
    )

    assert not any(
        warning.startswith("anchor_mismatch_ms=")
        for warning in result.warnings
    )


def test_missing_duration_fails_closed():
    with pytest.raises(TimeAlignmentError, match="duration_missing"):
        resolve_time_window(
            performance(time_limit=0.0),
            stats_challenge_start="01:46:40.321",
            local_timezone=LOCAL_TZ,
        )


def test_stats_time_of_day_without_mapping_keeps_only_performance_second_identity():
    start_ms = int(
        datetime(2023, 11, 14, 1, 46, 40, tzinfo=timezone.utc).timestamp()
        * 1_000
    )

    result = resolve_time_window(
        performance(start_ms=start_ms),
        stats_challenge_start="01:46:40.797",
    )

    assert result.start_ms == start_ms + 797
    assert result.stats_anchor_status == "unmapped_second_identity"
    assert result.stats_time_of_day_ms == 6_400_797
    assert result.stats_local_to_utc_mapping is None
    assert "stats_time_of_day_unmapped" in result.warnings


def test_stats_time_of_day_requires_mapping_when_seconds_do_not_match_utc():
    with pytest.raises(TimeAlignmentError, match="anchor_timezone_unmapped"):
        resolve_time_window(
            performance(),
            stats_challenge_start="01:46:40.797",
        )


def test_versioned_stats_timezone_mapping_is_preserved_in_window():
    mapping = {
        "version": "stats_local_to_utc.v1",
        "source": "fixture",
        "utc_offset_minutes": 480,
    }
    result = resolve_time_window(
        performance(),
        stats_challenge_start="01:46:40.797",
        stats_local_to_utc_mapping=mapping,
    )

    assert result.start_ms == 1_699_897_600_797
    assert result.stats_anchor_status == "mapped_local_time"
    assert result.stats_local_to_utc_mapping == mapping


# ---------------------------------------------------------------------------
# CSV-only resolver (2026-10-08): window reconstruction for machines where KovaaK doesn't produce .perf.
# Verification baseline: reconciliation of 183 local rounds with paired CSV+perf (start 166/166 within ≤1s, incl. 81 crossing midnight;
# full-window anchor 119/119 for non-paused timed rounds; formula unrecoverable for paused rounds → v1 pause fail-closed).

from kovaak_tracker.time_alignment import resolve_time_window_stats_only


CSV_ONLY_LOCAL_TZ = timezone(timedelta(hours=8))


def test_stats_only_event_end_and_filename_day_anchor():
    result = resolve_time_window_stats_only(
        stats_challenge_start="23:58:40.321",
        filename_time="2026.10.08-00.02.11",
        stats_event_times_seconds=[1.0, 59.944],
        time_limit_seconds=60.0,
        time_remaining_seconds=0.0,
        local_timezone=CSV_ONLY_LOCAL_TZ,
    )
    # Crossing midnight: Challenge Start (23:58) is later than the stem (00:02) ⇒ challenge began the previous day
    start = datetime.fromtimestamp(result.start_ms / 1000, CSV_ONLY_LOCAL_TZ)
    assert (start.year, start.month, start.day) == (2026, 10, 7)
    assert result.start_source == "stats_challenge_start_csv_only"
    # Event end point takes priority (same semantics as production)
    assert result.end_source == "stats_event"
    assert result.end_ms == result.start_ms + 59_944


def test_stats_only_overnight_boundary_not_triggered_when_start_before_stem():
    result = resolve_time_window_stats_only(
        stats_challenge_start="02:03:50.460",
        filename_time="2026.07.29-02.04.50",
        stats_event_times_seconds=[30.0],
        local_timezone=CSV_ONLY_LOCAL_TZ,
    )
    start = datetime.fromtimestamp(result.start_ms / 1000, CSV_ONLY_LOCAL_TZ)
    assert (start.year, start.month, start.day) == (2026, 7, 29)


def test_stats_only_zero_kill_run_uses_full_timer_anchor():
    result = resolve_time_window_stats_only(
        stats_challenge_start="10:00:00.000",
        filename_time="2026.10.08-10:01:00".replace(":", "."),
        stats_event_times_seconds=[],
        time_limit_seconds=60.0,
        time_remaining_seconds=12.5,
        local_timezone=CSV_ONLY_LOCAL_TZ,
    )
    assert result.end_source == "csv_timer_profile"
    assert result.duration_ms == 47_500


def test_stats_only_pause_fails_closed():
    with pytest.raises(TimeAlignmentError, match="pause_unsupported"):
        resolve_time_window_stats_only(
            stats_challenge_start="10:00:00.000",
            filename_time="2026.10.08-10.01.00",
            stats_event_times_seconds=[10.0],
            pause_count=1,
            local_timezone=CSV_ONLY_LOCAL_TZ,
        )


def test_stats_only_zero_kill_without_time_limit_fails_closed():
    with pytest.raises(TimeAlignmentError, match="duration_missing"):
        resolve_time_window_stats_only(
            stats_challenge_start="10:00:00.000",
            filename_time="2026.10.08-10.01.00",
            stats_event_times_seconds=[],
            time_limit_seconds=None,
            local_timezone=CSV_ONLY_LOCAL_TZ,
        )


def test_stats_only_missing_filename_date_fails_closed():
    with pytest.raises(TimeAlignmentError, match="anchor_timezone_unmapped"):
        resolve_time_window_stats_only(
            stats_challenge_start="10:00:00.000",
            filename_time=None,
            stats_event_times_seconds=[10.0],
            local_timezone=CSV_ONLY_LOCAL_TZ,
        )


# ---------------------------------------------------------------------------
# CSV-only start-anchor timezone determinism (2026-10-10 bug fix): the start anchor must not depend on the
# local timezone "at the moment of analysis" (re-analyzing the same CSV on another machine / across DST would drift the window). Timezone resolution priority:
# injected stats_local_to_utc.v1 mapping > local_timezone parameter > machine fallback (with audit trail).


def _csv_only_mapping(offset_minutes: int) -> dict:
    return {
        "version": "stats_local_to_utc.v1",
        "source": "analysis_machine_local",
        "utc_offset_minutes": offset_minutes,
    }


class _FakeAnalysisMachineTz(datetime):
    """Disguise datetime.now().astimezone() as another machine's local timezone (UTC+13)."""

    def astimezone(self, tz=None):
        return self.replace(tzinfo=timezone(timedelta(hours=13)))

    @classmethod
    def now(cls, tz=None):
        return cls(2026, 10, 10, 12, 0, 0, tzinfo=timezone.utc)


def test_stats_only_machine_fallback_records_mapping_and_warning():
    result = resolve_time_window_stats_only(
        stats_challenge_start="10:00:00.000",
        filename_time="2026.10.08-10.01.00",
        stats_event_times_seconds=[10.0],
    )
    mapping = result.stats_local_to_utc_mapping
    assert mapping is not None
    assert mapping["version"] == "stats_local_to_utc.v1"
    assert mapping["source"] == "analysis_machine_local"
    offset = timedelta(minutes=mapping["utc_offset_minutes"])
    start = datetime.fromtimestamp(result.start_ms / 1000, tz=timezone(offset))
    assert start.strftime("%Y-%m-%d %H:%M:%S.%f") == "2026-10-08 10:00:00.000000"
    assert result.stats_anchor_status == "machine_local_timezone"
    assert "csv_only_anchor_timezone_from_analysis_machine" in result.warnings


def test_stats_only_injected_mapping_matches_explicit_timezone_result():
    explicit = resolve_time_window_stats_only(
        stats_challenge_start="23:58:40.321",
        filename_time="2026.10.08-00.02.11",
        stats_event_times_seconds=[1.0, 59.944],
        local_timezone=CSV_ONLY_LOCAL_TZ,
    )
    injected = resolve_time_window_stats_only(
        stats_challenge_start="23:58:40.321",
        filename_time="2026.10.08-00.02.11",
        stats_event_times_seconds=[1.0, 59.944],
        stats_local_to_utc_mapping=_csv_only_mapping(480),
    )
    assert injected.start_ms == explicit.start_ms
    assert injected.end_ms == explicit.end_ms
    assert injected.duration_ms == explicit.duration_ms
    assert injected.stats_time_of_day_ms == explicit.stats_time_of_day_ms
    assert injected.warnings == explicit.warnings
    assert injected.stats_local_to_utc_mapping["utc_offset_minutes"] == 480
    assert explicit.stats_local_to_utc_mapping["utc_offset_minutes"] == 480
    # Source label reflects what was actually used: injected=persisted_mapping, explicit argument=explicit_timezone_argument.
    assert injected.stats_anchor_status == "persisted_mapping"
    assert explicit.stats_anchor_status == "explicit_timezone_argument"


def test_stats_only_injected_mapping_ignores_analysis_machine_timezone(monkeypatch):
    monkeypatch.setattr(
        "kovaak_tracker.time_alignment.datetime", _FakeAnalysisMachineTz
    )
    result = resolve_time_window_stats_only(
        stats_challenge_start="23:58:40.321",
        filename_time="2026.10.08-00.02.11",
        stats_event_times_seconds=[1.0, 59.944],
        stats_local_to_utc_mapping=_csv_only_mapping(0),
    )
    # Crosses midnight: 23:58 > stem 00:02 ⇒ previous day. Window = absolute instant of the naive wall clock at the mapping offset (UTC+0),
    # independent of the faked analysis machine timezone (UTC+13).
    expected = int(
        datetime(2026, 10, 7, 23, 58, 40, 321000, tzinfo=timezone.utc).timestamp() * 1000
    )
    assert result.start_ms == expected
    assert result.stats_anchor_status == "persisted_mapping"
    assert "csv_only_anchor_timezone_from_analysis_machine" not in result.warnings


def test_stats_only_reimport_reuses_persisted_mapping_across_machine_tz(monkeypatch):
    # First analysis: machine fallback (local UTC+8) → window + mapping (source=analysis_machine_local).
    first = resolve_time_window_stats_only(
        stats_challenge_start="23:58:40.321",
        filename_time="2026.10.08-00.02.11",
        stats_event_times_seconds=[1.0, 59.944],
    )
    assert first.stats_local_to_utc_mapping["source"] == "analysis_machine_local"
    # Second: fake a different machine (UTC+13), inject the mapping saved the first time → windows must match.
    monkeypatch.setattr(
        "kovaak_tracker.time_alignment.datetime", _FakeAnalysisMachineTz
    )
    second = resolve_time_window_stats_only(
        stats_challenge_start="23:58:40.321",
        filename_time="2026.10.08-00.02.11",
        stats_event_times_seconds=[1.0, 59.944],
        stats_local_to_utc_mapping=first.stats_local_to_utc_mapping,
    )
    assert second.start_ms == first.start_ms
    assert second.end_ms == first.end_ms
    assert second.stats_anchor_status == "persisted_mapping"
    assert "csv_only_anchor_timezone_from_analysis_machine" not in second.warnings


def test_stats_only_rejects_unsupported_mapping_version():
    with pytest.raises(TimeAlignmentError, match="anchor_timezone_unmapped"):
        resolve_time_window_stats_only(
            stats_challenge_start="10:00:00.000",
            filename_time="2026.10.08-10.01.00",
            stats_event_times_seconds=[10.0],
            stats_local_to_utc_mapping={
                "version": "stats_local_to_utc.v999",
                "utc_offset_minutes": 0,
            },
        )
