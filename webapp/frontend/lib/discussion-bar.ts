/**
 * Inline/overflow grouping for the “This discussion” attachment bar (decided 0905).
 *
 * The more training runs discussed, the longer the bar and the more it crowds the chat area: only the first
 * DISCUSSION_BAR_MAX_PINNED completed chips are shown inline; the rest go into the dropdown menu of the trailing ▾ button. In-progress
 * pending chips are not collapsed (usually 0-2), and the caller always renders them inline. Pure logic,
 * no React dependency; ordering follows the input array (first 3 inline, the rest go into the menu in original order).
 */

import { t } from "./i18n/core";

/** Inline limit for completed chips; the excess is collapsed into the dropdown menu. */
export const DISCUSSION_BAR_MAX_PINNED = 3;

/** Display data for one completed analysis on the discussion bar: id is used to open the video, label is the chip text. */
export interface DiscussionChip {
  id: number;
  label: string;
}

/**
 * Chip text matches existing chips exactly: a missing scenario name falls back to “Analysis #id”; when a run number exists,
 * “ · run N” is appended after the scenario name (CoachPanel discussion bar's original assembly rule, consolidated as-is).
 * i18n batch 1: fallback label and run suffix go through the dictionary (coach.analysis/discussion namespace).
 */
export function discussionChipLabel(
  id: number,
  info: { scenario: string | null; runId: number | null } | undefined,
): string {
  const base = info?.scenario ?? t("coach.analysis.fallbackLabel", { id });
  const suffix = info?.runId != null ? t("coach.discussion.runSuffix", { runId: info.runId }) : "";
  return `${base}${suffix}`;
}

/**
 * Split completed chips, in array order, into an inline group (first maxPinned) and an overflow group (the rest).
 * When completed ≤ limit the overflow group is empty, the caller renders no collapse button, and behavior matches pre-collapse.
 */
export function groupDiscussionChips(
  chips: readonly DiscussionChip[],
  maxPinned: number = DISCUSSION_BAR_MAX_PINNED,
): { pinned: DiscussionChip[]; overflow: DiscussionChip[] } {
  return {
    pinned: chips.slice(0, maxPinned),
    overflow: chips.slice(maxPinned),
  };
}
