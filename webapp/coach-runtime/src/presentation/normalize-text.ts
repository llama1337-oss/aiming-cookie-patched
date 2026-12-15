/**
 * Text normalization for frontend display (frontend-parity batch 7, digests §10).
 *
 * Moved verbatim from turn.ts into the presentation module: the splitter only calls it on text segments,
 * and turn.ts re-exports it so existing imports stay unchanged. JSONL persists the raw model output;
 * this function only applies to the display path, so historical messages need zero migration.
 */

/** Code block fence line (``` or ~~~; GFM allows up to 3 spaces of indentation). */
const FENCE_OPEN_RE = /^ {0,3}(?:`{3,}|~{3,})/;
/** Fence closing line: only fence markers of the same character (longer allowed), no info string. */
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;

/**
 * Strip fenced code / mermaid: delete the fences together with their content. In streaming chunks, an unclosed
 * fence likewise swallows everything after it, and converges naturally once the final text closes it. This is the
 * cost of “eliminating the fence streaming trap”, and it only happens on the display path.
 */
function stripFencedBlocks(text: string): string {
  const out: string[] = [];
  let fenceToken: string | null = null;
  for (const line of text.split("\n")) {
    if (fenceToken === null) {
      if (FENCE_OPEN_RE.test(line)) fenceToken = line.trim().slice(0, 1);
      else out.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith(fenceToken) && FENCE_CLOSE_RE.test(line)) fenceToken = null;
  }
  return out.join("\n");
}

/**
 * Restricted allowlist normalization (frontend-parity batch 7, digests §10).
 *
 * The display side switched from “deleting characters” to “allowlist pass-through”: it lets through the restricted
 * subset natural to training plans: GFM tables, ordered/unordered list markers, inline bold **...** and @time markers.
 * Everything else is still stripped: H1-H6 heading markers, code block fences (including content), blockquote markers,
 * Mermaid (part of the fence family), image syntax, and all HTML. Red line: rendering arbitrary HTML = XSS surface; the
 * restricted parser never introduces a rehype-raw style channel, so we strip it clean at the source here. Inline code is
 * not on the allowlist: its content is kept and the backticks removed.
 * JSONL persists the raw model output; this function only applies to the display path, so historical messages need zero migration.
 */
export function normalizeUserFacingText(value: string): string {
  return stripFencedBlocks(value)
    .replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>\n]*>/g, "")
    // Unclosed tag shapes in streaming chunks (<tag... with no > before end of line): only swallow shapes that truly start a tag,
    // so comparison operators in plain text (e.g. 5<6) are unaffected.
    .replace(/(^|[ \t])<(?:[a-zA-Z/!?][^>\n]*)$/gm, "$1")
    .replace(/^ {0,3}#{1,6}\s+/gm, "")
    .replace(/^ {0,3}>\s?/gm, "")
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .trim();
}
