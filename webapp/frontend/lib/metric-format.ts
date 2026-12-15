/**
 * Shared metric formatting helpers (extracted from task5 DataView).
 *
 * Pure functions only — no rendering, no data fetching. Used by the analysis
 * data/diagnosis views and the Coach message metrics card so numbers, units
 * and limitation copy render identically everywhere.
 */

import { t, type MessageKey } from "./i18n/core";
import type { AnalysisMetricPresentation } from "./contracts";
import type { FrontendEvidenceSegmentsV1, TimelineEvent } from "./types";

/* Natural-language names for event and row types (original draft "event naming" panel + distribution chart).
   i18n batch 1: table values are dictionary keys, resolved at call time via eventKindLabel(). */
const EVENT_KIND_KEYS: Record<string, MessageKey> = {
  kill: "metric.eventKind.kill",
  miss: "metric.eventKind.miss",
  peak: "metric.eventKind.peak",
  corrective: "metric.eventKind.corrective",
  transition: "metric.eventKind.transition",
  next_target_acquired: "metric.eventKind.nextTargetAcquired",
  settle: "metric.eventKind.settle",
  switch_chain: "metric.eventKind.switchChain",
  static_flick: "metric.eventKind.staticFlick",
  tracking_fixed_window: "metric.eventKind.trackingFixedWindow",
  tracking_episode: "metric.eventKind.trackingEpisode",
  tracking_change_response: "metric.eventKind.trackingChangeResponse",
  tracking_loss: "metric.eventKind.trackingLoss",
  tracking_reacquisition: "metric.eventKind.trackingReacquisition",
  low_confidence: "metric.eventKind.lowConfidence",
};

/** Event type → display word; unknown types pass through unchanged (nothing invented). */
export function eventKindLabel(kind: string): string {
  const key = EVENT_KIND_KEYS[kind];
  return key === undefined ? kind : t(key);
}

const LIMITATION_KEYS: Record<string, MessageKey> = {
  "Exact scenario hash, 1920x1080 resolution and one target bot only.": "metric.limitation.exactScenarioGate",
  "Exact reviewed scenario hash, 1920x1080 resolution and one target bot only.": "metric.limitation.exactScenarioGate",
  "Unknown or multi-target scenarios remain fail-closed.": "metric.limitation.unknownMultiTargetFailClosed",
  "Unknown hashes and concurrent target layouts are not classified by this entry.": "metric.limitation.unknownMultiTargetFailClosed",
  alignment_latency_reported_separately: "metric.limitation.alignmentLatencySeparate",
  capture_alignment_descriptor_not_human_response: "metric.limitation.captureAlignmentNotResponse",
  descriptive_correction_burden: "metric.limitation.descriptiveCorrectionBurden",
  descriptive_smoothness_not_a_mechanism: "metric.limitation.descriptiveSmoothness",
  not_inferred_from_capture_alignment_or_tracking_samples: "metric.limitation.notInferredFromAlignment",
  player_aim_motion_unavailable_fixed_viewport_center: "metric.limitation.fixedViewportCenter",
  tracking_sparc_requires_uniform_window_and_accuracy_guardrail: "metric.limitation.sparcGuardrail",
  visual_quality_limited: "metric.limitation.visualQualityLimited",
  visual_quality_profile_unavailable: "metric.limitation.visualQualityProfileUnavailable",
  visual_quality_below_threshold: "metric.limitation.visualQualityBelowThreshold",
  target_relative_channels_unavailable: "metric.limitation.targetRelativeChannelsUnavailable",
  target_relative_target_ambiguous: "metric.limitation.targetRelativeAmbiguous",
  target_relative_samples_unavailable: "metric.limitation.targetRelativeSamplesUnavailable",
  no_target_visible: "metric.limitation.noTargetVisible",
};

export function metricReference(metric: AnalysisMetricPresentation): string {
  return metric.referenceKey ?? metric.key;
}

export function metricLabel(metric: AnalysisMetricPresentation): string {
  return metric.definition?.name ?? metricReference(metric);
}

export function metricDescription(metric: AnalysisMetricPresentation): string | null {
  return metric.definition?.description ?? null;
}

export function metricSourceText(metric: AnalysisMetricPresentation): string {
  if (metric.sources.some((source) => source.includes("tracking-analysis"))) return "tracking-analysis";
  return metric.sources.join(t("metric.source.joinSeparator")) || t("metric.source.unlabeled");
}

export function valueText(metric: AnalysisMetricPresentation): string {
  if (metric.value === null) return t("metric.value.unavailable");
  const value = typeof metric.value === "number" ? Number(metric.value.toFixed(3)) : metric.value;
  const referenceKey = metricReference(metric);
  if (
    (referenceKey.endsWith("time_in_radius_ratio") || referenceKey === "target_switching.path_efficiency" || referenceKey === "path_efficiency")
    && typeof value === "number"
  ) {
    return `${Number((value * 100).toFixed(1))}%`;
  }
  const unitKeys: Record<string, MessageKey> = {
    count: "metric.unit.count",
    ms: "metric.unit.ms",
    px: "metric.unit.px",
    px_per_ms2: "metric.unit.pxPerMs2",
  };
  const unitKey = metric.unit ? unitKeys[metric.unit] : undefined;
  const unit = unitKey === undefined ? "" : t(unitKey);
  return `${value}${unit}`;
}

export function availabilityLabel(availability: string): string {
  if (availability === "available") return t("metric.availability.available");
  if (availability === "limited") return t("metric.availability.limited");
  return t("metric.availability.unavailable");
}

export function limitationLabel(limitation: string): string {
  const key = LIMITATION_KEYS[limitation];
  return key === undefined ? limitation : t(key);
}

/* ── Video panel review upgrade P1: events on the timeline axis (brief §2 P1) ────────────────────────
   The marker data contract follows the videojs-markers four-tuple convention, narrowed to { timeMs, type, label }.
   Data source is AnalysisWorkspacePresentation.timeline (projected by presentTimelineEvent):
   type/label are fully provided by the backend; there is no ready-made ms time field, so it is derived
   purely on the frontend from relative_ms ?? time_s×1000, without changing the underlying contract. */

/** Event type → timeline marker semantic bucket (determines the --event-* token and shape).
    miss/death go into the same "mistake" bucket (brief: miss/death → --event-miss). */
const MARKER_TYPE_BUCKETS: Record<string, TimelineMarker["type"]> = {
  kill: "kill",
  miss: "miss",
  death: "miss",
  peak: "peak",
};

export interface TimelineMarker {
  timeMs: number;
  type: "kill" | "miss" | "peak";
  label: string;
}

/**
 * Project the analysis timeline into axis markers: keep only the three high-frequency
 * event types kill / miss(death) / peak. corrective is left out this batch: backend corrective_frames is a rough
 * centroid estimate at the peak→end midpoint (worker extras explicitly flag corrective_frame_estimated), and the anchor frame precision
 * is not enough to support “seek and pause at the anchor frame” semantics. Events without a valid time are dropped, not invented.
 */
export function projectTimelineMarkers(
  events: ReadonlyArray<TimelineEvent>, replayWindow?: [number, number] | null,
): TimelineMarker[] {
  const markers: Array<TimelineMarker & { sortMs: number }> = [];
  for (const event of events) {
    const type = MARKER_TYPE_BUCKETS[event.type];
    if (!type) continue;
    // relative_ms is the preferred authoritative value (used as-is); otherwise convert seconds to milliseconds.
    const sortMs = typeof event.relative_ms === "number" && Number.isFinite(event.relative_ms)
      ? event.relative_ms
      : typeof event.time_s === "number" && Number.isFinite(event.time_s)
        ? Math.round(event.time_s * 1000)
        : null;
    if (sortMs === null || sortMs < 0) continue;
    if (replayWindow && (sortMs < replayWindow[0] || sortMs >= replayWindow[1])) continue;
    markers.push({
      timeMs: sortMs - (replayWindow?.[0] ?? 0),
      type,
      label: event.label || eventKindLabel(event.type),
      sortMs,
    });
  }
  markers.sort((left, right) => left.sortMs - right.sortMs);
  return markers.map(({ timeMs, type, label }) => ({ timeMs, type, label }));
}

/* ── Video panel review upgrade P2: signal segment looping (brief §2 P2 + D2/D4/D5/D6) ────────
   Data verification conclusion (brief §4 check item 2): the authoritative source for precise signal windows is
   GET /api/sessions/{id}/evidence-segments (frontend_evidence_segments.v1,
   already wired on the frontend as getAnalysisEvidenceSegments). playback.relative_start_ms /
   relative_end_ms are corrected by canonical_time_window and the recording's visible window into “video-relative
   milliseconds”, gated by availability, and segment_id can link to analysis:. The segment_kind vocabulary
   is worst / typical / improved (worker rank_reason), mapped to short type words.
   On API failure / empty response / all playback unavailable, degrade: use the peak (velocity-peak) anchors
   from P1's projectTimelineMarkers result ± a fixed window to derive buttons on the frontend;
   kill/miss keep P1's point-marker semantics and get no loop window. Neither changes the underlying contract. */

/** Data shape of the time-segment buttons under the video: video-relative ms range + short type word. */
export interface SegmentButton {
  id: string;
  startMs: number;
  endMs: number;
  kindLabel: string;
}

/** segment_kind → dictionary key; unknown kinds pass through unchanged (no invented semantics).
    Decision: worst → “most corrections” to disambiguate from the diagnosis page's “worst”; typical → “reference”. */
export const SEGMENT_KIND_KEYS: Record<string, MessageKey> = {
  worst: "metric.segment.worst",
  typical: "metric.segment.typical",
  improved: "metric.segment.improved",
};

/**
 * Authoritative path: evidence-segments projection → time-segment buttons.
 * Only accept segments with playback.available, both start/end ms present, and a finite range; others are silently dropped
 * and left to the caller's fallback path. Backend focus windows are “instant”-level (measured 400-700ms wide);
 * used as-is as loop ranges they would be sub-second blink loops, so on output expand to a minimum effective loop window: take
 * the union of the focus range and “focus center ± SIGNAL_SEGMENT_FALLBACK_WINDOW_MS” (same
 * philosophy as the fallback path; when the focus range itself is ≥ 2× the window, the union is the original range and is not expanded).
 * When maxMs is provided, clamp the end to the video duration (start is always ≥ 0); segments that collapse to an empty range after clamping
 * are removed. Results are sorted by start ascending (matching the timeline reading direction).
 */
export function projectEvidenceSegmentButtons(
  payload: FrontendEvidenceSegmentsV1,
  options: { maxMs?: number } = {},
): SegmentButton[] {
  const { maxMs } = options;
  const clampEnd = (value: number) =>
    typeof maxMs === "number" && Number.isFinite(maxMs) && maxMs > 0
      ? Math.min(value, maxMs)
      : value;
  const buttons: SegmentButton[] = [];
  for (const segment of payload.segments) {
    const playback = segment.playback;
    if (playback?.availability !== "available") continue;
    const startMs = playback.relative_start_ms;
    const endMs = playback.relative_end_ms;
    if (
      typeof startMs !== "number" || !Number.isFinite(startMs)
      || typeof endMs !== "number" || !Number.isFinite(endMs)
      || startMs < 0 || endMs <= startMs
    ) continue;
    // Round the center to whole ms to avoid half-millisecond windows from odd range sums.
    const centerMs = Math.round((startMs + endMs) / 2);
    const button: SegmentButton = {
      id: segment.segment_id,
      startMs: Math.max(0, Math.min(startMs, centerMs - SIGNAL_SEGMENT_FALLBACK_WINDOW_MS)),
      endMs: clampEnd(Math.max(endMs, centerMs + SIGNAL_SEGMENT_FALLBACK_WINDOW_MS)),
      kindLabel: (() => {
        const kind = segment.segment_kind;
        if (!kind) return t("metric.segment.fallback");
        const key = SEGMENT_KIND_KEYS[kind];
        return key === undefined ? kind : t(key);
      })(),
    };
    if (button.endMs <= button.startMs) continue;
    buttons.push(button);
  }
  return buttons.sort((left, right) => left.startMs - right.startMs);
}

/** Fallback window radius: 0.75s before and after the anchor = a ~1.5s close-reading loop (narrowed from 2.5s). */
export const SIGNAL_SEGMENT_FALLBACK_WINDOW_MS = 750;
/** The fallback source can be prolific (every swing counts as a peak), so truncate past the limit to keep the button row usable. */
export const SIGNAL_SEGMENT_FALLBACK_LIMIT = 12;

/**
 * Fallback path: derive buttons from peak markers ± a fixed window. When maxMs is provided, clamp the end to the video duration;
 * windows that collapse to an empty range after clamping are removed.
 */
export function projectPeakFallbackButtons(
  markers: ReadonlyArray<TimelineMarker>,
  options: { maxMs?: number; limit?: number } = {},
): SegmentButton[] {
  const { maxMs, limit = SIGNAL_SEGMENT_FALLBACK_LIMIT } = options;
  const clampEnd = (value: number) =>
    typeof maxMs === "number" && Number.isFinite(maxMs) && maxMs > 0
      ? Math.min(value, maxMs)
      : value;
  return markers
    .filter((marker) => marker.type === "peak")
    .sort((left, right) => left.timeMs - right.timeMs)
    .slice(0, limit)
    .map((marker) => ({
      id: `peak-${marker.timeMs}`,
      startMs: Math.max(0, marker.timeMs - SIGNAL_SEGMENT_FALLBACK_WINDOW_MS),
      endMs: clampEnd(marker.timeMs + SIGNAL_SEGMENT_FALLBACK_WINDOW_MS),
      kindLabel: marker.label,
    }))
    .filter((button) => button.endMs > button.startMs);
}
