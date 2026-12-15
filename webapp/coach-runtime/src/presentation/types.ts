/**
 * coach_presentation.v1 — presentation projection for Coach rich explanations (ARCHITECTURE §5.3).
 *
 * The presentation boundary is consumed only in the render layer; raw model output is still persisted whole to JSONL, and the projection is computed from the original text,
 * so historical messages need zero migration. The shape in this file is a frozen contract shared by the sidecar and frontend; do not add or remove fields
 * for a single call site.
 */

export const COACH_PRESENTATION_SCHEMA = "coach_presentation.v1" as const;
export type CoachPresentationSchema = typeof COACH_PRESENTATION_SCHEMA;

/**
 * Generation status, not the same as successful frontend rendering (render status is maintained by the frontend).
 * Incomplete content interrupted by a process restart must use interrupted and must not pose as completed.
 */
export type CoachGenerationStatus = "streaming" | "completed" | "stopped" | "interrupted" | "failed";

/** Frozen cause enum from §5.3; render-side causes such as parse_error/render_error are produced separately by the frontend. */
export type CoachPresentationCause =
  | "parse_error"
  | "unknown_component"
  | "render_error"
  | "unsupported_library"
  | "budget_exceeded"
  | "process_interrupted"
  | "stopped";

export type CoachPresentationTextSegment = {
  id: string;
  kind: "text";
  text: string;
};

export type CoachPresentationOpenUiSegment = {
  id: string;
  kind: "openui";
  /** Together with library_version, drives the frontend Renderer and prompt generation (single source of truth). */
  library_id: string;
  library_version: string;
  source: string;
};

export type CoachPresentationSegment = CoachPresentationTextSegment | CoachPresentationOpenUiSegment;

export type CoachPresentation = {
  schema_version: CoachPresentationSchema;
  /**
   * On the live path, the assistant message has no primary key before it is persisted: run is a stable stand-in; history
   * replay passes the session message id (currently numeric). null when unknown; the field is always present.
   */
  message_id: string | number | null;
  run_id: string | null;
  /** Monotonically increasing; an older revision must not overwrite newer state. */
  revision: number;
  generation_status: CoachGenerationStatus;
  cause?: CoachPresentationCause;
  segments: CoachPresentationSegment[];
};

/**
 * UI component library identity. Frontend Renderer registration and prompt generation must use the same pair of values
 * (ARCHITECTURE §5.3 library contract). Changing the value means switching libraries; both sides must be upgraded together.
 */
export const COACH_OPENUI_LIBRARY_ID = "coach-openui";
export const COACH_OPENUI_LIBRARY_VERSION = "1.1.0";

/** Language tag for official OpenUI inlineMode, exact match (case-sensitive). */
export const OPENUI_FENCE_LANG = "openui-lang";

/** Per-UI-segment budget ≤64 KiB (§5.3); over the limit it degrades to text with a cause. */
export const MAX_OPENUI_SEGMENT_BYTES = 64 * 1024;

/** One openui segment per reply by default (§5.3); the 2nd onward degrades to text with a cause. */
export const MAX_OPENUI_SEGMENTS = 1;

/**
 * Existing text truncation budget of the streaming presentation pipeline. After segmented projection it applies only to text segments;
 * openui segments use a separate budget — valid segments are no longer cut off midway.
 */
export const TEXT_SEGMENT_TRANSPORT_LIMIT = 12_000;

// ── coach_ui_action.v1 (§5.3 action permissions) ─────────────────────────────────
//
// @ToAssistant means “a user gesture starts a new turn”: the frontend sends the button message as ordinary user
// input, and ui_action is only passed through with the request as a source marker. After validating the shape, the sidecar only persists an audit
// event and does not change turn input semantics — it is not an action bus and does not directly execute product commands.

export type CoachUiActionV1 = {
  schema_version: "coach_ui_action.v1";
  kind: "to_assistant";
  /** Render-layer instance key (messageKey:offset), bound by the frontend; model self-reports are not trusted. */
  interaction_id: string;
  message_id: string | number | null;
  segment_id: string;
  /** Follow-up text carried by the button, entering the existing turn flow as user input. */
  message: string;
};

const UI_ACTION_MAX_MESSAGE_CHARS = 2_000;
const UI_ACTION_MAX_ID_CHARS = 256;

/** HTTP boundary validation: any shape or limit mismatch returns null (caller responds 400). */
export function parseCoachUiActionV1(value: unknown): CoachUiActionV1 | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (raw.schema_version !== "coach_ui_action.v1") return null;
  if (raw.kind !== "to_assistant") return null;
  const interactionId = raw.interaction_id;
  const messageId = raw.message_id;
  const segmentId = raw.segment_id;
  const message = raw.message;
  if (typeof interactionId !== "string" || !interactionId || interactionId.length > UI_ACTION_MAX_ID_CHARS) return null;
  if (
    messageId !== null &&
    !(typeof messageId === "string" && messageId.length > 0 && messageId.length <= UI_ACTION_MAX_ID_CHARS) &&
    !(typeof messageId === "number" && Number.isSafeInteger(messageId) && messageId > 0)
  ) return null;
  if (typeof segmentId !== "string" || !segmentId || segmentId.length > UI_ACTION_MAX_ID_CHARS) return null;
  if (typeof message !== "string" || !message.trim() || message.length > UI_ACTION_MAX_MESSAGE_CHARS) return null;
  return {
    schema_version: "coach_ui_action.v1",
    kind: "to_assistant",
    interaction_id: interactionId,
    message_id: messageId,
    segment_id: segmentId,
    message,
  };
}
