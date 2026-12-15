/**
 * Settings page "Performance" section: auto-recording encoder path -> human-readable label (pure display mapping, no side effects).
 *
 * Value list comes from the Rust source of truth: HardwareEncoderPath in
 * src-tauri/src/window_capture.rs (#[serde(rename_all = "camelCase")], serialized values are the camelCase
 * variant names). Auto-recording only uses the two hardware tiers or the final software fallback; D3dFrameReadbackSinkWriter
 * is rejected by require_automatic_hardware and never appears in auto-recording status.
 *
 * Contract (same as lib/capture-events.ts): unknown new enum values pass through as-is; never invent explanations, never crash.
 */

import { t, type MessageKey } from "./i18n/core";

/** Badge semantic color: ok=hardware (normal), warning=software (caution), idle=neutral (not recording/unknown). */
export type EncoderPathTone = "ok" | "warning" | "idle";

const ENCODER_PATH_LABELS: Record<string, { key: MessageKey; tone: EncoderPathTone }> = {
  mediaFoundationHardwareH264: { key: "settings.performance.encoderHardware", tone: "ok" },
  mediaFoundationHardwareAdapterLuidH264: { key: "settings.performance.encoderHardware", tone: "ok" },
  mediaFoundationSoftwareH264: { key: "settings.performance.encoderSoftware", tone: "warning" },
};

export interface EncoderPathDisplay {
  tone: EncoderPathTone;
  /** null for unknown enum values; display raw text instead. */
  key: MessageKey | null;
  /** Raw serialized value for unknown enum values; null otherwise. */
  raw: string | null;
}

/** encoderPath null = not recording (including disabled/no session started); show placeholder copy. */
export function describeEncoderPath(encoderPath: string | null | undefined): EncoderPathDisplay {
  if (encoderPath == null) {
    return { tone: "idle", key: "settings.performance.notRecording", raw: null };
  }
  const label = ENCODER_PATH_LABELS[encoderPath];
  if (!label) return { tone: "idle", key: null, raw: encoderPath };
  return { tone: label.tone, key: label.key, raw: null };
}
