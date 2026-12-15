/**
 * Sidecar implementation entry point for coach_presentation.v1 (ARCHITECTURE §5.3).
 * All four paths of the presentation chain (partial stream, SSE/polling events, completion response, history replay)
 * take the same projection semantics from here.
 */

export {
  COACH_OPENUI_LIBRARY_ID,
  COACH_OPENUI_LIBRARY_VERSION,
  COACH_PRESENTATION_SCHEMA,
  MAX_OPENUI_SEGMENT_BYTES,
  MAX_OPENUI_SEGMENTS,
  OPENUI_FENCE_LANG,
  TEXT_SEGMENT_TRANSPORT_LIMIT,
  parseCoachUiActionV1,
  type CoachGenerationStatus,
  type CoachPresentation,
  type CoachPresentationCause,
  type CoachPresentationOpenUiSegment,
  type CoachPresentationSegment,
  type CoachPresentationTextSegment,
  type CoachUiActionV1,
} from "./types.ts";

export { normalizeUserFacingText } from "./normalize-text.ts";

export {
  PresentationSplitter,
  applyPresentationTransportBudget,
  projectGenerationStatus,
  splitPresentation,
  type SplitPresentationOptions,
} from "./split.ts";
