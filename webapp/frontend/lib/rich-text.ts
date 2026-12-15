/**
 * Restricted rich-text parser (frontend-parity batch 7, digests §10).
 *
 * Parses only the controlled subset allowed through the sidecar whitelist normalization: GFM tables, ordered/unordered lists,
 * inline bold (**...**), and blockquotes (`>`, carrying structured Coach blocks such as “Next step”). Pure logic,
 * no React dependency; streaming tolerance principle = unclosed tables/
 * lists render whatever has arrived, never swallowing any characters; the only exception is code fences — following sidecar
 * normalization semantics, everything after a fence opens is hidden, converging naturally once the final text closes it.
 * Output is a pure data node tree rendered into React structure by CoachMessageText; never goes through
 * dangerouslySetInnerHTML, and any HTML is escaped by React into inert text (XSS red line).
 */

export const MAX_TABLE_COLUMNS = 5;

// ── Chat @time timestamps (video panel review upgrade P0.3, brief §2.3 D7) ─────────────
//
// Formatting at render layer = JSONL source untouched, zero migration for history messages: the parser only emits chip data,
// display text (00:51.5 / 00:38–00:43) comes from formatter functions; clicks still jump to the original milliseconds.

/** Single point @51.5s; range @38.2-43.7s — a hyphen joins the two values, and the seconds suffix appears only at the end of the range. */
export const TIME_TOKEN_PATTERN = /@(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?s/g;

export type TimeChip =
  | { kind: "point"; raw: string; label: string; timeMs: number }
  | { kind: "range"; raw: string; label: string; startMs: number; endMs: number };

export type TimeSegment = { text: string; chip?: TimeChip };

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Timecode display format (D7): minutes padded to two digits, starting at 00:xx; seconds with a decimal keep one place
 * (51.5 → 00:51.5, integers do not get .0); over 1 hour rolls over to h:mm:ss and no longer shows
 * sub-second precision.
 */
export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds)) return "00:00";
  const totalTenths = Math.max(0, Math.round(seconds * 10));
  if (totalTenths >= 36000) {
    const hours = Math.floor(totalTenths / 36000);
    return `${hours}:${pad2(Math.floor((totalTenths % 36000) / 600))}:${pad2(Math.floor((totalTenths % 600) / 10))}`;
  }
  const minutes = Math.floor(totalTenths / 600);
  const remainder = totalTenths % 600;
  const wholeSeconds = Math.floor(remainder / 10);
  const tenths = remainder % 10;
  return tenths
    ? `${pad2(minutes)}:${pad2(wholeSeconds)}.${tenths}`
    : `${pad2(minutes)}:${pad2(wholeSeconds)}`;
}

/** Ranges render as “start–end” whole seconds (en dash): 38.2–43.7 → 00:38–00:43. */
export function formatTimecodeRange(startSeconds: number, endSeconds: number): string {
  return `${formatTimecode(Math.max(0, Math.floor(startSeconds)))}–${formatTimecode(Math.max(0, Math.floor(endSeconds)))}`;
}

function chipFromMatch(match: RegExpExecArray): TimeChip {
  const startSeconds = parseFloat(match[1]);
  if (match[2] !== undefined) {
    const endSeconds = parseFloat(match[2]);
    return {
      kind: "range",
      raw: match[0],
      label: formatTimecodeRange(startSeconds, endSeconds),
      startMs: Math.round(startSeconds * 1000),
      endMs: Math.round(endSeconds * 1000),
    };
  }
  return {
    kind: "point",
    raw: match[0],
    label: formatTimecode(startSeconds),
    timeMs: Math.round(startSeconds * 1000),
  };
}

/**
 * Split a piece of text into @time chips and plain-text segments (chip source kept in chip.raw,
 * display text taken from chip.label). With no match, returns a single unchanged segment.
 */
export function parseTimeSegments(text: string): TimeSegment[] {
  const segments: TimeSegment[] = [];
  let lastIndex = 0;
  TIME_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TIME_TOKEN_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index) });
    }
    segments.push({ text: match[0], chip: chipFromMatch(match) });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex) });
  }
  return segments.length ? segments : [{ text }];
}

export type RichInline = { text: string; bold: boolean; /** href of a controlled named link (whitelisted domain, https only). */ link?: string };

export type RichItem = {
  segments: RichInline[];
  /** Nested child blocks one level deeper (in practice, nested lists). */
  children: RichNode[];
};

export type RichCell = RichInline[];

export type RichNode =
  | { kind: "paragraph"; segments: RichInline[] }
  | { kind: "list"; ordered: boolean; items: RichItem[] }
  | { kind: "table"; header: RichCell[] | null; rows: RichCell[][]; numericCols: boolean[] }
  | { kind: "blockquote"; children: RichNode[] };

// ── Controlled named links ─────────────────────────────────────────────────────────
//
// Only whitelisted links render as clickable <a> (single source of truth here): https for affiliate domains/homepage,
// plus steam:// deep links (one-click install of the “community benchmark training list” into KovaaK). All other link
// shapes (non-whitelisted domains, http, javascript:, etc.) stay literal text. The React escaping +
// no-innerHTML red line is not loosened by allowing links.

export const COACH_LINK_HOSTS: ReadonlySet<string> = new Set([
  "s.click.taobao.com",
  "item.jd.com",
  "space.bilibili.com",
]);

/** Deep-link protocol whitelist: steam:// is handed by the desktop commander/system handler to launch the external Steam client. */
export const COACH_LINK_PROTOCOLS: ReadonlySet<string> = new Set(["steam:"]);

function isAllowedHref(href: string): boolean {
  try {
    const url = new URL(href);
    // steam://run/<appid>/?... has no https domain semantics: allow if the protocol is whitelisted and there is actual content.
    // Note: cannot check for empty hostname — for external protocols like steam:, Chromium parses
    // hostname as an empty string (Node gives "run"); unit tests cannot catch this divergence (hit on a real machine).
    if (COACH_LINK_PROTOCOLS.has(url.protocol)) return url.href.length > url.protocol.length + 2;
    return url.protocol === "https:" && COACH_LINK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

// ── Inline bold and named links ───────────────────────────────────────────────────

/** Terminators for bare URLs: whitespace and common Chinese/English punctuation (the URL itself contains none of these). */
const BARE_URL_TERMINATOR = /[\s）」】》>"'，。；、！？：,;:!?)}\]]/;

/**
 * Valid character set for bare steam deep links (RFC3986 reserved+unreserved): `?`/`;`/`&`/`=`
 * are all parts of `steam://run/<appid>/?action=...;sharecode=...` and must not be cut by the generic
 * terminators; hitting a character outside the set (whitespace, CJK punctuation, quotes, etc.) ends it.
 */
const BARE_STEAM_URL_CHAR = /[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]/;

/** Candidate prefixes for bare URL scanning (https affiliate domains + steam deep links). */
const BARE_URL_PREFIXES = ["https://", "steam://"] as const;

function isBareUrlEndAt(text: string, index: number, steam: boolean): boolean {
  const char = text[index];
  return steam ? !BARE_STEAM_URL_CHAR.test(char) : BARE_URL_TERMINATOR.test(char);
}

/**
 * Scan a piece of text for the earliest whitelisted bare URL (fallback for when the model
 * does not output named-link shape): https affiliate domains/homepage, or steam:// deep links. Returns [start, end), or null if none.
 * End = first terminator or end of text; non-whitelisted hosts/protocols are treated as literal text.
 */
function findBareAllowedUrl(text: string, from: number): { start: number; end: number } | null {
  let best: { start: number; end: number } | null = null;
  for (const prefix of BARE_URL_PREFIXES) {
    const steam = prefix.startsWith("steam");
    let at = text.indexOf(prefix, from);
    while (at !== -1) {
      let end = at + prefix.length;
      while (end < text.length && !isBareUrlEndAt(text, end, steam)) end += 1;
      const candidate = text.slice(at, end);
      if (isAllowedHref(candidate)) {
        if (!best || at < best.start) best = { start: at, end };
        break;
      }
      at = text.indexOf(prefix, end);
    }
  }
  return best;
}

/**
 * Split text into inline segments: ** pairs become bold, `[text](href)` with a whitelisted href
 * (https affiliate domains/homepage, or steam:// deep links) becomes a link; whitelisted bare URLs (including
 * steam://) are also linkified (fallback, nothing swallowed);
 * an unpaired ** or malformed [ stays literal along with its content (when unclosed mid-
 * stream nothing is swallowed; once the closing fragment arrives, the next full reparse converges naturally).
 * Link href is truncated at the first `)` — affiliate links (Taobao/JD) are all percent-encoded
 * and contain no bare parentheses.
 */
export function parseBoldSegments(text: string): RichInline[] {
  const out: RichInline[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const boldAt = text.indexOf("**", i);
    const linkAt = text.indexOf("[", i);
    const bareUrl = findBareAllowedUrl(text, i);
    if (boldAt === -1 && linkAt === -1 && bareUrl === null) break;
    if (
      bareUrl !== null
      && (boldAt === -1 || bareUrl.start < boldAt)
      && (linkAt === -1 || bareUrl.start < linkAt)
    ) {
      const href = text.slice(bareUrl.start, bareUrl.end);
      if (bareUrl.start > start) out.push({ text: text.slice(start, bareUrl.start), bold: false });
      out.push({ text: href, bold: false, link: href });
      start = bareUrl.end;
      i = start;
      continue;
    }
    if (linkAt !== -1 && (boldAt === -1 || linkAt < boldAt)) {
      const closeBracket = text.indexOf("](", linkAt + 1);
      const lineEnd = text.indexOf("\n", linkAt);
      if (closeBracket !== -1) {
        const closeParen = text.indexOf(")", closeBracket);
        if (closeParen !== -1 && (lineEnd === -1 || closeParen < lineEnd)) {
          const label = text.slice(linkAt + 1, closeBracket);
          const href = text.slice(closeBracket + 2, closeParen);
          if (label.length > 0 && !label.includes("[") && !label.includes("]") && isAllowedHref(href)) {
            if (linkAt > start) out.push({ text: text.slice(start, linkAt), bold: false });
            out.push({ text: label, bold: false, link: href });
            start = closeParen + 1;
            i = start;
            continue;
          }
        }
      }
      i = linkAt + 1;
      continue;
    }
    const close = text.indexOf("**", boldAt + 2);
    if (close === -1) break;
    if (boldAt > start) out.push({ text: text.slice(start, boldAt), bold: false });
    out.push({ text: text.slice(boldAt + 2, close), bold: true });
    start = close + 2;
    i = start;
  }
  if (start < text.length) out.push({ text: text.slice(start), bold: false });
  return out;
}

// ── Tables ─────────────────────────────────────────────────────────────────

/** Numeric shapes: 41.2% / 1.8s / 120ms / 1:30 / 12/20 / 87, etc. Bilingual trailing units:
 *  Chinese “minutes/seconds/meters”, English min(s)/sec(s) — 1-3 lowercase-letter English units
 *  (s/m/ms/cm/min/sec) are already covered by [a-z]{1,3}; listing them explicitly adds plurals and anchors
 *  unit semantics (Coach table language follows user message language, decided in the 2026-09 language directive block). */
const NUMERIC_CELL_RE = /^[-+(]?\d[\d.,]*(?:[:/]\d[\d.,]*)?\s?(?:%|min(?:s)?|sec(?:s)?|[a-z]{1,3}|分钟|秒|米)?[)\]]?$/;

/** Split a line on unescaped pipes; `\|` is restored to a literal `|`. */
function splitRowCells(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "\\" && line[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

const DELIMITER_CELL_RE = /^:?-{1,}:?$/;

/** Strip leading/trailing pipes, then split cells on pipes (`\|` restored to literal). */
function rowToCells(line: string): string[] {
  return splitRowCells(line.trim().replace(/^\|/, "").replace(/\|$/, ""));
}

/** GFM separator row (| --- | :---: | ...). */
function isTableDelimiter(line: string): boolean {
  const cells = rowToCells(line);
  return cells.length >= 2 && cells.every((cell) => DELIMITER_CELL_RE.test(cell));
}

/** Numeric column check: >60% of non-empty cells match numeric shape → tabular-nums alignment semantics. */
function detectNumericColumns(rows: string[][], columnCount: number): boolean[] {
  return Array.from({ length: columnCount }, (_, column) => {
    let filled = 0;
    let hits = 0;
    for (const row of rows) {
      const cell = (row[column] ?? "").trim();
      if (!cell) continue;
      filled += 1;
      if (NUMERIC_CELL_RE.test(cell)) hits += 1;
    }
    return filled > 0 && hits / filled > 0.6;
  });
}

// ── Lists ─────────────────────────────────────────────────────────────────

/** ASCII markers must be followed by a space; the Chinese enumeration comma “,” is accepted without a space by convention. */
const LIST_ITEM_RE = /^(\s*)([-*+] |\d{1,9}[.)] |\d{1,9}、 ?)(.*)$/;

type OpenList = { node: Extract<RichNode, { kind: "list" }>; level: number };

// ── Main parser ───────────────────────────────────────────────────────────────

const FENCE_RE = /^(?:`{3,}|~{3,})/;
const FENCE_CLOSE_RE = /^ {0,3}(?:`{3,}|~{3,})\s*$/;
/** Blockquote line: `>` indented by ≤3 spaces (followed by an optional space); content is the remainder after stripping the marker. */
const QUOTE_LINE_RE = /^ {0,3}>\s?(.*)$/;

/**
 * Parse restricted Markdown text into a node tree. Each streaming revision is fully reparsed,
 * with no cross-call state; see the file header for tolerance conventions.
 */
export function parseRichText(text: string): RichNode[] {
  const lines = text.split("\n");
  const nodes: RichNode[] = [];

  let paragraph: string[] = [];
  const flushParagraph = (): void => {
    if (!paragraph.length) return;
    nodes.push({ kind: "paragraph", segments: parseBoldSegments(paragraph.join("\n")) });
    paragraph = [];
  };

  let openLists: OpenList[] = [];
  const closeLists = (): void => {
    flushParagraph();
    openLists = [];
  };

  /**
   * Pop the stack to the correct depth and return the receiving container: same level and same type → reuse the existing list;
   * otherwise create a new one (attached under the last item's children of the parent level if needed).
   */
  const listFor = (level: number, ordered: boolean): RichItem[] => {
    let top = openLists[openLists.length - 1];
    while (top && (top.level > level || (top.level === level && top.node.ordered !== ordered))) {
      openLists.pop();
      top = openLists[openLists.length - 1];
    }
    if (top && top.level === level && top.node.ordered === ordered) return top.node.items;
    flushParagraph();
    const node: Extract<RichNode, { kind: "list" }> = { kind: "list", ordered, items: [] };
    const parent = openLists[openLists.length - 1];
    if (parent && parent.level < level) {
      const target = parent.node.items[parent.node.items.length - 1];
      if (target) target.children.push(node);
      else nodes.push(node);
    } else {
      nodes.push(node);
    }
    openLists.push({ node, level });
    return node.items;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    // Fence: once opened, swallow up to the closing line or end of text (sidecar already strips; frontend falls back to the same semantics).
    // Flush the pending paragraph first so the fence line does not swallow the body text above it.
    if (FENCE_RE.test(trimmed)) {
      closeLists();
      index += 1;
      while (index < lines.length && !FENCE_CLOSE_RE.test(lines[index])) index += 1;
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    // Blockquote: consecutive `>` lines form one block; after stripping markers, recursively parse into inner nodes.
    // Fault tolerance matches full-table semantics — if unclosed mid-stream, render what has been received so far, dropping nothing;
    // Acts only as a presentation container; introduces no HTML channel (inner content still uses the restricted subset).
    if (QUOTE_LINE_RE.test(line)) {
      closeLists();
      const inner: string[] = [];
      let end = index;
      while (end < lines.length && QUOTE_LINE_RE.test(lines[end])) {
        inner.push(QUOTE_LINE_RE.exec(lines[end])?.[1] ?? "");
        end += 1;
      }
      index = end - 1;
      const children = parseRichText(inner.join("\n"));
      if (children.length) nodes.push({ kind: "blockquote", children });
      continue;
    }

    // Table opens: this line contains a pipe and the next line is a separator row.
    if (
      index + 1 < lines.length
      && line.includes("|")
      && !LIST_ITEM_RE.test(line)
      && isTableDelimiter(lines[index + 1])
    ) {
      closeLists();
      const rawRows = [line];
      let end = index + 2;
      while (end < lines.length && lines[end].includes("|") && lines[end].trim()) {
        rawRows.push(lines[end]);
        end += 1;
      }
      index = end - 1;
      nodes.push(buildTable(rawRows));
      continue;
    }

    const listItem = LIST_ITEM_RE.exec(line);
    if (listItem) {
      const level = Math.min(Math.floor(listItem[1].length / 2), 4);
      const marker = listItem[2];
      const ordered = marker.startsWith("-") || marker.startsWith("*") || marker.startsWith("+")
        ? false
        : true;
      listFor(level, ordered).push({ segments: parseBoldSegments(listItem[3]), children: [] });
      continue;
    }

    // Hanging continuation line of a list item (indented plain line): merge into the last paragraph of the innermost item.
    if (openLists.length > 0 && /^\s{2,}\S/.test(line)) {
      const items = deepestItems(openLists);
      const last = items[items.length - 1];
      if (last) {
        last.segments.push({ text: `\n${trimmed}`, bold: false });
        continue;
      }
    }

    // Other plain lines: close lists only if any are actually open; merge multi-line text into the same paragraph.
    if (openLists.length > 0) closeLists();
    paragraph.push(line);
  }
  flushParagraph();
  return nodes;
}

function deepestItems(stack: OpenList[]): RichItem[] {
  const top = stack[stack.length - 1];
  if (!top) throw new Error("no open list");
  return top.node.items;
}

/** Table assembly: column-count clamp (>5 columns downgrades the whole table to paragraphs for fidelity) + numeric column detection.
 *  rawRows = [header row, ...data rows] (the separator row was already consumed in the main loop). */
function buildTable(rawRows: string[]): RichNode {
  const header = rowToCells(rawRows[0]);
  const bodyRaw = rawRows.slice(1);
  const bodyCells = bodyRaw.map(rowToCells);
  const columnCount = Math.max(header.length, ...bodyCells.map((row) => row.length));
  if (columnCount > MAX_TABLE_COLUMNS) {
    return { kind: "paragraph", segments: parseBoldSegments(rawRows.join("\n")) };
  }
  const rows = bodyCells.map((row) => {
    const padded = [...row];
    while (padded.length < columnCount) padded.push("");
    return padded.map((cell) => parseBoldSegments(cell));
  });
  return {
    kind: "table",
    header: header.map((cell) => parseBoldSegments(cell)),
    rows,
    numericCols: detectNumericColumns(bodyCells, columnCount),
  };
}
