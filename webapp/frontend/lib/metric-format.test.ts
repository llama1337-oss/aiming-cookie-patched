import assert from "node:assert/strict";
import { test } from "node:test";

import {
  projectEvidenceSegmentButtons,
  projectPeakFallbackButtons,
  projectTimelineMarkers,
  SIGNAL_SEGMENT_FALLBACK_LIMIT,
} from "./metric-format";
import { translate } from "./i18n/core";
import type { TimelineEvent } from "./types";

// P1 events on the axis: locks the projection behavior of the marker data contract { timeMs, type, label }.
// Spec source: docs/video-pane-revamp-brief.md §2 P1 (type → semantic color token mapping).
// P2 signal clip loop: locks the time-segment button data mapping (authoritative evidence-segments) and the peak
// fallback path behavior. Spec source: docs/video-pane-revamp-brief.md §2 P2 + D2/D5.

function event(overrides: Partial<TimelineEvent>): TimelineEvent {
  return { frame: null, time_s: null, relative_ms: null, type: "kill", label: "", source: null, ...overrides };
}

test("partial replay markers use the visible media origin and exclude the end", () => {
  const events = [25, 100, 150, 200].map(relative_ms => event({ type: "kill", relative_ms }));
  assert.deepEqual(projectTimelineMarkers(events, [100, 200]).map(marker => marker.timeMs), [0, 50]);
});

test("timeline markers keep kill / miss / peak buckets and drop corrective", () => {
  const markers = projectTimelineMarkers([
    event({ type: "peak", time_s: 2, label: "Peak speed" }),
    event({ type: "corrective", time_s: 3, label: "Correction" }),
    event({ type: "kill", time_s: 4, label: "Kill" }),
    event({ type: "miss", time_s: 5, label: "Miss" }),
    event({ type: "tracking_loss", time_s: 6, label: "Tracking loss" }),
    // brief: miss/death go into the same --event-miss bucket.
    event({ type: "death", time_s: 7, label: "Death" }),
  ]);
  assert.deepEqual(
    markers.map((marker) => marker.type),
    ["peak", "kill", "miss", "miss"],
  );
});

test("timeMs derives from relative_ms first, else from time_s×1000, else the event is dropped", () => {
  const markers = projectTimelineMarkers([
    // relative_ms is authoritative; pass it through as-is without re-conversion.
    event({ type: "kill", relative_ms: 12500 }),
    event({ type: "peak", time_s: 3.3333 }),
    event({ type: "miss", label: "No time" }),
    event({ type: "kill", time_s: Number.NaN }),
    // Negative time is treated as invalid evidence; do not fabricate.
    event({ type: "kill", relative_ms: -1 }),
  ]);
  assert.deepEqual(
    markers.map((marker) => [marker.timeMs, marker.type]),
    [[3333, "peak"], [12500, "kill"]],
  );
});

test("markers sort ascending by time and keep backend labels with kind-label fallback", () => {
  const markers = projectTimelineMarkers([
    event({ type: "kill", time_s: 9, label: "Kill" }),
    event({ type: "peak", time_s: 1, label: "Peak speed" }),
    event({ type: "miss", time_s: 5, label: "" }),
  ]);
  assert.deepEqual(
    markers.map((marker) => [marker.timeMs, marker.label]),
    [[1000, "Peak speed"], [5000, "Miss"], [9000, "Kill"]],
  );
});

/* ── P2 signal clip loop: button data mapping (brief §2 P2, §4 check item 2) ────────── */

function segment(overrides: Record<string, unknown>): Parameters<typeof projectEvidenceSegmentButtons>[0]["segments"][number] {
  return {
    segment_id: "analysis:42:segment:worst:20",
    analysis_ref: "analysis:42",
    analyzer_ref: "native_flicking.v1",
    segment_kind: "worst",
    start_ms: 1785151593273,
    end_ms: 1785151593750,
    focus_start_ms: 1785151593273,
    focus_end_ms: 1785151593750,
    title_key: "static_clicking.worst",
    rank_reason: "worst",
    issue_refs: [],
    metric_refs: [],
    event_refs: [],
    available_channels: [],
    source_coverage: null,
    confidence: null,
    limitations: [],
    playback: {
      schema_version: "evidence_segment_playback.v1",
      availability: "available",
      video_route: "/api/sessions/42/video",
      relative_start_ms: 9393,
      relative_end_ms: 9870,
      limitations: [],
    },
    ...overrides,
  } as Parameters<typeof projectEvidenceSegmentButtons>[0]["segments"][number];
}

function payload(segments: Array<Parameters<typeof projectEvidenceSegmentButtons>[0]["segments"][number]>) {
  return {
    schema_version: "frontend_evidence_segments.v1" as const,
    analysis_ref: "analysis:42",
    video_availability: "available" as const,
    video_route: "/api/sessions/42/video",
    canonical_window_start_ms: 1785151583880,
    segments,
  };
}

test("P2 authoritative windows map evidence-segments into ordered segment buttons", () => {
  const buttons = projectEvidenceSegmentButtons(payload([
    segment({}),
    segment({
      segment_id: "analysis:42:segment:improved:65",
      segment_kind: "improved",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 1000,
        relative_end_ms: 2000,
        limitations: [],
      },
    }),
  ]));
  // Instant-level focus windows expand to a minimum valid loop window of focus center ±0.75s; without a duration, do not clamp
  // the right bound (left to VideoView clamp). id keeps the association anchor; results sorted by start ascending.
  assert.equal(buttons.length, 2);
  assert.deepEqual(
    buttons.map((button) => button.id),
    ["analysis:42:segment:improved:65", "analysis:42:segment:worst:20"],
  );
  assert.deepEqual(
    buttons.map((button) => [button.startMs, button.endMs, button.kindLabel]),
    [[750, 2250, translate("zh-CN", "metric.segment.improved")], [8882, 10382, translate("zh-CN", "metric.segment.worst")]],
  );
});

test("P2 expansion widens moment-scale focus spans around their center and keeps intervals of 1.5s or more untouched", () => {
  const buttons = projectEvidenceSegmentButtons(payload([
    // 600ms instant window (typical measured width): center 4300 → ±750 → [3550, 5050].
    segment({
      segment_id: "analysis:42:segment:typical:1",
      segment_kind: "typical",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 4000,
        relative_end_ms: 4600,
        limitations: [],
      },
    }),
    // For ranges already ≥ 1.5s, the union of the focus range and the ±0.75s window = the original range; no further expansion.
    segment({
      segment_id: "analysis:42:segment:worst:2",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 10000,
        relative_end_ms: 16000,
        limitations: [],
      },
    }),
    // Exactly 1.5s: the ±0.75s window coincides with the original range, so it is also kept as-is.
    segment({
      segment_id: "analysis:42:segment:improved:3",
      segment_kind: "improved",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 10000,
        relative_end_ms: 15000,
        limitations: [],
      },
    }),
  ]));
  // Ties on the same start keep a stable order (insertion order: worst before improved).
  assert.deepEqual(
    buttons.map((button) => [button.startMs, button.endMs]),
    [[3550, 5050], [10000, 16000], [10000, 15000]],
  );
});

test("P2 expansion clamps to media duration and drops windows that clamp empty", () => {
  const buttons = projectEvidenceSegmentButtons(payload([
    // Near video start: center 1100 → [350, 1850], right bound within duration.
    segment({
      segment_id: "analysis:42:segment:a:1",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 1000,
        relative_end_ms: 1200,
        limitations: [],
      },
    }),
    // Video end: center 2750 → [2000, 3500], right bound clamped to duration → [2000, 3000].
    segment({
      segment_id: "analysis:42:segment:b:2",
      segment_kind: "typical",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 2600,
        relative_end_ms: 2900,
        limitations: [],
      },
    }),
    // After expansion and clamping the whole segment exceeds duration (start ≥ maxMs) → dropped; no unusable buttons produced.
    segment({
      segment_id: "analysis:42:segment:c:3",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 5600,
        relative_end_ms: 5900,
        limitations: [],
      },
    }),
  ]), { maxMs: 3000 });
  assert.deepEqual(
    buttons.map((button) => [button.id, button.startMs, button.endMs]),
    [
      ["analysis:42:segment:a:1", 350, 1850],
      ["analysis:42:segment:b:2", 2000, 3000],
    ],
  );
  for (const button of buttons) {
    assert.ok(button.startMs >= 0 && button.endMs <= 3000 && button.endMs > button.startMs);
  }
});

test("P2 segment mapping fails closed on unusable playback windows and unknown kinds", () => {
  const buttons = projectEvidenceSegmentButtons(payload([
    // unavailable playback tier (relative is null) → dropped, left to the fallback path.
    segment({
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "unavailable",
        video_route: null,
        relative_start_ms: null,
        relative_end_ms: null,
        limitations: ["local_video_seek_unavailable"],
      },
    }),
    // NaN start / zero-length range → dropped.
    segment({
      segment_id: "analysis:42:segment:x:9",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: Number.NaN,
        relative_end_ms: 500,
        limitations: [],
      },
    }),
    segment({
      segment_id: "analysis:42:segment:y:8",
      playback: {
        schema_version: "evidence_segment_playback.v1",
        availability: "available",
        video_route: "/api/sessions/42/video",
        relative_start_ms: 700,
        relative_end_ms: 700,
        limitations: [],
      },
    }),
    // Unknown kind is passed through as-is without fabricating semantics.
    segment({ segment_id: "analysis:42:segment:z:7", segment_kind: "exotic" }),
    // Missing kind → fallback “Clip”.
    segment({ segment_id: "analysis:42:segment:w:6", segment_kind: null }),
  ]));
  assert.deepEqual(
    buttons.map((button) => [button.id, button.kindLabel]),
    [["analysis:42:segment:z:7", "exotic"], ["analysis:42:segment:w:6", translate("zh-CN", "metric.segment.fallback")]],
  );
});

test("P2 fallback derives peak-centered windows from P1 markers; kill/miss stay point markers", () => {
  const markers = projectTimelineMarkers([
    event({ type: "peak", time_s: 10 }),
    event({ type: "kill", time_s: 20 }),
    event({ type: "miss", time_s: 30 }),
    event({ type: "corrective", time_s: 40 }),
    event({ type: "peak", time_s: 3.4, label: "Flick" }),
  ]);
  const buttons = projectPeakFallbackButtons(markers);
  assert.equal(buttons.length, 2);
  const [early, late] = buttons;
  assert.ok(early && late);
  // Anchor ± fixed window (±0.75s); label reuses the marker word.
  assert.equal(early.id, "peak-3400");
  assert.deepEqual([early.startMs, early.endMs], [2650, 4150]);
  assert.equal(early.kindLabel, "Flick");
  assert.deepEqual([late.startMs, late.endMs], [9250, 10750]);
});

test("P2 fallback window bounds clamp to media duration and the row keeps a hard cap", () => {
  const markers = projectTimelineMarkers(
    Array.from({ length: 20 }, (_, index) =>
      event({ type: "peak", time_s: 1 + index })),
  );
  const capped = projectPeakFallbackButtons(markers);
  assert.equal(capped.length, SIGNAL_SEGMENT_FALLBACK_LIMIT);
  // With a duration cap: end clamped within duration; windows that degrade to empty ranges out of bounds are dropped.
  const clamped = projectPeakFallbackButtons(markers, { maxMs: 4000 });
  assert.ok(clamped.length > 0 && clamped.length <= SIGNAL_SEGMENT_FALLBACK_LIMIT);
  for (const button of clamped) {
    assert.ok(button.startMs >= 0 && button.endMs <= 4000 && button.endMs > button.startMs);
  }
  const first = clamped[0];
  assert.ok(first);
  assert.deepEqual([first.startMs, first.endMs], [250, 1750]);
});
