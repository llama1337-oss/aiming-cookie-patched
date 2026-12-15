import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const frontendRoot = resolve(import.meta.dirname, "..");

function read(relativePath: string): string {
  return readFileSync(join(frontendRoot, relativePath), "utf8");
}

function componentCssFiles(): string[] {
  const dir = join(frontendRoot, "components");
  return readdirSync(dir, { recursive: true })
    .map((name) => String(name))
    .filter((name) => name.endsWith(".css"))
    .map((name) => join(dir, name));
}

// frontend-parity batch 7 (controlled rich rendering, digests §10): ten Chinese typography rules added to acceptance.
// The chat column max ~42em rule was rejected after review (batch 3 finalized 720px; unchanged unless decided otherwise),
// so this suite does not include that assertion; the 720px contract stays locked by coach-panel-layout.test.

test("typography rule 1: chat body line-height stays within 1.75 ±0.10", () => {
  const css = read("components/task6/task6.css");
  const block = css.match(/\.task7-rich\s*\{[^}]*\}/)?.[0] ?? "";
  assert.ok(block.length > 0, ".task7-rich block must exist");
  const match = block.match(/line-height:\s*([\d.]+)/);
  assert.ok(match, "line-height declared");
  const value = Number(match?.[1]);
  assert.ok(value >= 1.65 && value <= 1.85, `line-height ${value} outside 1.75±0.10`);
});

test("typography rules 2/9: native text-autospace carries CJK-Latin gaps, no JS spacing", () => {
  // Native feature declarations must exist (silently ignored in unsupported environments = progressive enhancement)
  const css = read("components/task6/task6.css");
  assert.match(css, /\.task7-rich\s*\{[^}]*text-autospace:\s*normal/s);
  // Red line: the render pipeline must not do any JS text transform to insert spaces (the manual Pangu spacing approach has been superseded)
  const richSource = read("lib/rich-text.ts");
  const renderer = read("components/task7/CoachMessageText.tsx");
  for (const [name, source] of [["rich-text", richSource], ["CoachMessageText", renderer]] as const) {
    assert.doesNotMatch(source, /\bnbsp\b|\u00a0|\u2009|Pangu/, name);
    assert.doesNotMatch(
      source,
      /[\u4e00-\u9fff]["']\s*\+\s*["']\s+["']/,
      `${name}: no JS space insertion at CJK boundaries`,
    );
  }
});

test("typography rule 3: curly quotes pass through untouched by the renderer", () => {
  // Neither the render layer nor the parse layer rewrites any quote glyphs; curly quotes come from the model output and the system
  // font stack glyphs — the display side's only job is to pass characters through verbatim without normalization eating them.
  const richSource = read("lib/rich-text.ts");
  const renderer = read("components/task7/CoachMessageText.tsx");
  for (const [name, source] of [["rich-text", richSource], ["CoachMessageText", renderer]] as const) {
    assert.doesNotMatch(
      source,
      /replace\([^)]*[“”‘’「」『』]/,
      `${name}: must not rewrite curly quotes`,
    );
  }
});

test("typography rules 4/10: Source Han Sans SC fallback sits before YaHei, stack stays system-first", () => {
  const themeCss = read("ui/theme.css");
  for (const token of ["--font-ui", "--font-display"]) {
    const decl = themeCss.match(new RegExp(`${token}:[^;]+;`))?.[0] ?? "";
    assert.ok(decl.length > 0, `${token} declared`);
    const han = decl.indexOf("Source Han Sans SC");
    const yahei = decl.indexOf("Microsoft YaHei");
    assert.ok(han > -1 && yahei > han, `${token} needs Source Han Sans SC before YaHei`);
    assert.match(decl, /sans-serif;\s*$/, `${token} keeps generic system fallback`);
  }
  // Keep the system font stack: no webfont resources allowed
  assert.doesNotMatch(themeCss, /@font-face|url\(/);
});

test("typography rule 5: numeric table columns carry tabular-nums", () => {
  const css = read("components/task6/task6.css");
  const rule = css.match(/\.task7-rich td\[data-num="true"\][^{]*\{[^}]*\}/)?.[0] ?? "";
  assert.match(rule, /font-variant-numeric:\s*tabular-nums/);
});

test("typography rule 6: CJK wrapping bans break-all everywhere, rich body uses overflow-wrap:anywhere", () => {
  for (const file of [...componentCssFiles(), join(frontendRoot, "ui", "theme.css")]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /word-break:\s*break-all/, file);
  }
  const css = read("components/task6/task6.css");
  assert.match(css, /\.task7-rich\s*\{[^}]*overflow-wrap:\s*anywhere/s);
});

test("typography rule 8: no fake italics in the rich rendering path", () => {
  // The controlled subset has no emphasis-italic tier; no synthetic italic declarations may appear in source files.
  for (const relativePath of ["components/task7/CoachMessageText.tsx", "lib/rich-text.ts"]) {
    assert.doesNotMatch(read(relativePath), /font-style|<i>|italic|oblique/, relativePath);
  }
  const css = read("components/task6/task6.css");
  const richSection = css.slice(css.indexOf("Controlled rich rendering"), css.indexOf("Time links in Coach messages"));
  assert.doesNotMatch(richSection, /font-style\s*:\s*(?:italic|oblique)/);
});

test("rich subset renders tables inside a horizontal scroll container under five columns", () => {
  const css = read("components/task6/task6.css");
  const scroll = css.match(/\.task7-rich-table-scroll\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(scroll, /overflow-x:\s*auto/);
  // The ≤5-column clamp lives in the parser constants; the style layer only handles the scroll container
  const parser = read("lib/rich-text.ts");
  assert.match(parser, /MAX_TABLE_COLUMNS = 5/);
});
