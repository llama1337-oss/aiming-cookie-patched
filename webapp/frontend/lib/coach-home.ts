// Coach empty-conversation home page (approved by Diandian on 0910): time-based greeting without a name, three suggestion chips
// Clicking fills the draft (does not send directly). Pure logic with no React dependency, easy to unit test.
// 0910 second-round decision: greeting upgraded to a full guiding sentence (modeled on the feel of desktop Agent client start pages);
// the info from the former “capability hint” line is merged into the greeting and that line is removed entirely.
//
// i18n batch 1: greeting pool and chip copy moved into the dictionary (coach.home.*), resolved via t() at call time.

import { t, type MessageKey } from "./i18n/core";

/** Time of day → greeting key pool (two lines per time slot, rotated by “day % pool size”). */
const GREETING_KEYS: ReadonlyArray<ReadonlyArray<MessageKey>> = [
  ["coach.home.greeting.morning1", "coach.home.greeting.morning2"],
  ["coach.home.greeting.noon1", "coach.home.greeting.noon2"],
  ["coach.home.greeting.afternoon1", "coach.home.greeting.afternoon2"],
  ["coach.home.greeting.evening1", "coach.home.greeting.evening2"],
  ["coach.home.greeting.lateNight1", "coach.home.greeting.lateNight2"],
];

/**
 * Get the greeting for the time of day. Stable within the same date (rotated by “day % pool size”, no randomness,
 * so tests can assert); no copy includes a name — the app has no access to the username (0910 decision).
 */
export function coachGreeting(now: Date): string {
  const hour = now.getHours();
  const pool =
    hour >= 5 && hour < 11
      ? GREETING_KEYS[0]!
      : hour >= 11 && hour < 14
        ? GREETING_KEYS[1]!
        : hour >= 14 && hour < 18
          ? GREETING_KEYS[2]!
          : hour >= 18
            ? GREETING_KEYS[3]!
            : GREETING_KEYS[4]!;
  return t(pool[now.getDate() % pool.length]!);
}

export interface CoachHomeChip {
  id: string;
  /** Short label shown on the chip (three per row, 0910 decision). */
  label: string;
  /** Full question filled into the input box on click; the user confirms and sends it themselves (not sent directly). */
  prompt: string;
}

/** Home page suggestion chips: each maps to a real, existing Coach capability, not decorative copy. */
export function coachHomeChips(): CoachHomeChip[] {
  return [
    {
      id: "review-latest",
      label: t("coach.home.chip.reviewLatestLabel"),
      prompt: t("coach.home.chip.reviewLatestPrompt"),
    },
    {
      id: "progress",
      label: t("coach.home.chip.progressLabel"),
      prompt: t("coach.home.chip.progressPrompt"),
    },
    {
      id: "weakness",
      label: t("coach.home.chip.weaknessLabel"),
      prompt: t("coach.home.chip.weaknessPrompt"),
    },
  ];
}
