// Coach message block-character guard (display-layer fallback): when the model stream is corrupted, the body shows long stretches of █ (U+2588)
// or U+FFFD replacement characters. In-stream circuit breaking/auto-recovery lives on the coach-runtime side (per-segment threshold 200);
// this is the second, display-layer fallback, targeting already-persisted legacy replies and replies that slipped past auto-recovery. It is
// derived at render time, not persisted, and never written to the session projection layer. The two thresholds are layered and not shared:
// 64 is the display layer covering legacy data, 200 is in-stream.

/** Hit threshold for a consecutive block-character run: █/U+FFFD counted together (same corruption fingerprint). */
export const COACH_DISPLAY_GUARD_MIN_BLOCK_RUN = 64;

/** Minimum text length for the density path: shorter text is never flagged as corrupted even at a high ratio (avoids false positives on short replies). */
export const COACH_DISPLAY_GUARD_DENSITY_MIN_CHARS = 120;

/** Density path threshold: block characters at ≥30% of non-whitespace characters means corrupted. */
export const COACH_DISPLAY_GUARD_DENSITY_THRESHOLD = 0.3;

/**
 * Outbound FFFD blocking threshold: input method glitches often produce stray U+FFFD; block only at ≥2 (a single one may be
 * a character the user pasted on purpose, so do not decide for the user).
 */
export const COACH_SEND_MIN_REPLACEMENT_CHARS = 2;

export interface CoachDisplayGuardResult {
  hit: boolean;
  maxRun: number;
  /** Ratio of block characters to non-whitespace characters (0..1; 0 when the denominator is 0). */
  density: number;
  /** Original text length (for telemetry events, so callers need not read length again). */
  len: number;
}

function isBlockChar(char: string): boolean {
  return char === "\u2588" || char === "\uFFFD";
}

/** U+FFFD count in outbound text (used at the sendText convergence point to block input method glitch input). */
export function countReplacementChars(text: string): number {
  let count = 0;
  for (const char of text) {
    if (char === "\uFFFD") count += 1;
  }
  return count;
}

/**
 * Detect whether a reply looks like stream corruption. Criteria (any match is a hit):
 * a) a consecutive [\u2588\uFFFD] run (both characters counted together) ≥ 64;
 * b) text ≥120 characters and [\u2588\uFFFD] at ≥30% of non-whitespace characters.
 */
export function detectCorruptedReply(text: string): CoachDisplayGuardResult {
  let maxRun = 0;
  let currentRun = 0;
  let blockChars = 0;
  let nonWhitespaceChars = 0;
  for (const char of text) {
    if (isBlockChar(char)) {
      currentRun += 1;
      blockChars += 1;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 0;
      if (!/\s/.test(char)) nonWhitespaceChars += 1;
    }
  }
  // Block characters are themselves non-whitespace, so they count toward the denominator.
  const nonWsTotal = nonWhitespaceChars + blockChars;
  const density = nonWsTotal === 0 ? 0 : blockChars / nonWsTotal;
  const hit =
    maxRun >= COACH_DISPLAY_GUARD_MIN_BLOCK_RUN
    || (text.length >= COACH_DISPLAY_GUARD_DENSITY_MIN_CHARS
      && density >= COACH_DISPLAY_GUARD_DENSITY_THRESHOLD);
  return { hit, maxRun, density, len: text.length };
}
