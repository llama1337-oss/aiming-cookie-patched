/**
 * One-time Intro Session kickoff turn text.
 *
 * The intro-session skill opens without user input. The turn still needs a
 * concrete prompt for the agent loop, so the sidecar synthesizes this internal
 * instruction. It is persisted to the Pi session (the model must have its own
 * opening instruction in context) but is filtered out of every UI read — the
 * user must never see a fake user message (wireframe state 1).
 *
 * Bilingual (2026-09 i18n wrap-up): the kickoff turn is synthesized by the system on the user's behalf; the user has not typed yet,
 * so the only language signal is the app language (X-Locale of POST /coach/intro-session ->
 * RunRecord.locale). The kickoff picks its language from that locale, and the Coach then follows the kickoff's
 * language — consistent with "the Coach follows the user's message language": the kickoff is that turn's user message.
 * The sentinel prefix is always the same Chinese string in both languages: it is a machine marker that the UI filter (isIntroKickoffMessage)
 * matches byte-for-byte, and it never appears in user-visible text.
 *
 * Leaf module: no imports, so both session-repo.ts (UI filter) and the sidecar
 * routes can share the sentinel without an import cycle.
 */

export const INTRO_KICKOFF_SENTINEL = "[Intro Session auto-start]";

export const INTRO_KICKOFF_PROMPTS = {
  "zh-CN":
    `${INTRO_KICKOFF_SENTINEL} Start this Intro Session now. Follow the intro-session skill's "main quest from the first message" rule to send the first message: ` +
    "a one-sentence self-introduction, then straight to the main quest (AC needs one real run of data before it can help you; go play one round now — install KovaaK's first if you haven't; come back and call me to analyze it — that round also confirms everything works on your PC), with the main-quest card as the last line. " +
    "While sending it, call intro_context.get and user_profile.get in parallel; if local runs already exist, follow the skill rule and analyze the most recent run right away. " +
    "Do not ask any getting-to-know-you questions (the four questions come only after the first analysis). Do not use any guiding fake user message.",
  "en-US":
    `${INTRO_KICKOFF_SENTINEL} Start this Intro Session now. Follow the intro-session skill's "main quest from the first message" rule to send the first message: ` +
    "a one-sentence self-introduction, then straight to the main quest (AC needs one real run of data before it can help you; go play one round now — install KovaaK's first if you haven't; come back and call me to analyze it — that round also confirms everything works on your PC), with the main-quest card as the last line. " +
    "While sending it, call intro_context.get and user_profile.get in parallel; if local runs already exist, follow the skill rule and analyze the most recent run right away. " +
    "Do not ask any getting-to-know-you questions (the four questions come only after the first analysis). Do not use any guiding fake user message.",
} as const;

export type IntroKickoffLocale = keyof typeof INTRO_KICKOFF_PROMPTS;

/** Kickoff prompt for the app locale; zh-CN is the default and stays byte-identical. */
export function introKickoffPrompt(locale: IntroKickoffLocale = "zh-CN"): string {
  return INTRO_KICKOFF_PROMPTS[locale];
}

export function isIntroKickoffMessage(content: string): boolean {
  return content.trimStart().startsWith(INTRO_KICKOFF_SENTINEL);
}
