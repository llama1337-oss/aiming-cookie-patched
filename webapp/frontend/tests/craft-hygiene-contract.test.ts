import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

import { DARK_TOKENS, LIGHT_TOKENS } from "../ui/tokens";

// Behavior lock for frontend-parity batch 1 (craft hygiene) + batch 2 (token consolidation).
// Spec source: docs/frontend-parity-research-digests.md §8/§9/§11.

const frontendRoot = resolve(import.meta.dirname, "..");
const themeCss = readFileSync(join(frontendRoot, "ui", "theme.css"), "utf8");
const primitives = readFileSync(join(frontendRoot, "ui", "primitives.tsx"), "utf8");

function rootBlock(): string {
  return themeCss.slice(themeCss.indexOf(":root {"), themeCss.indexOf(":root[data-theme"));
}

function componentCssFiles(): string[] {
  const dir = join(frontendRoot, "components");
  return readdirSync(dir, { recursive: true })
    .map((name) => String(name))
    .filter((name) => name.endsWith(".css"))
    .map((name) => join(dir, name));
}

test("left drawer anchors to inline-start instead of the copied inline-end bug", () => {
  const left = themeCss.match(/\.ac-drawer\[data-side="left"\]\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(left, /inset-inline-start:\s*0/);
  assert.doesNotMatch(left, /inset-inline-end/);
  // The right drawer keeps its original anchoring, so a fix cannot swap the two sides.
  const right = themeCss.match(/\.ac-drawer\[data-side="right"\]\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(right, /inset-inline-end:\s*0/);
  assert.doesNotMatch(right, /inset-inline-start/);
});

test("drawer and dialog backdrops have exactly one shared definition", () => {
  // After consolidation only two group selectors are allowed (shared base + shared closed state), each listing drawer/dialog together;
  // no dialog-only definition block is allowed.
  const groups = themeCss.match(/[^{}]+\{/g) ?? [];
  const dialogOnly = groups.filter((selector) => {
    const names: string[] = selector.match(/\.ac-(?:drawer|dialog)-backdrop/g) ?? [];
    return names.includes(".ac-dialog-backdrop") && !names.includes(".ac-drawer-backdrop");
  });
  assert.equal(dialogOnly.length, 0, dialogOnly.join(" | "));
  const jointDeclarations = themeCss.match(/\.ac-dialog-backdrop(?:\[data-state="closed"\])?\s*\{/g) ?? [];
  assert.equal(jointDeclarations.length, 2);
  assert.match(themeCss, /\.ac-drawer-backdrop,\s*\.ac-dialog-backdrop\s*\{[^}]*background:\s*var\(--overlay-scrim\)/s);
});

test("toast tone prop is honored by the style layer", () => {
  for (const [tone, role] of [
    ["info", "--tertiary"],
    ["success", "--event-kill"],
    ["warning", "--event-peak"],
    ["error", "--error"],
  ] as const) {
    assert.match(
      themeCss,
      new RegExp(`\\.ac-toast\\[data-tone="${tone}"\\]\\s*\\{[^}]*border-inline-start:\\s*2px solid var\\(${role}\\)`),
      tone,
    );
  }
});

test("dialog close reuses the IconButton primitive instead of a bare button", () => {
  const dialogBody = primitives.slice(primitives.indexOf("export function Dialog"));
  assert.match(dialogBody, /<IconButton label="Close" onClick=\{onClose\}/);
  assert.doesNotMatch(primitives, /ac-dialog__close/);
});

test("icon buttons keep a >=36px hit area and hover via the state-layer tokens", () => {
  // Anchor only the standalone size block (not the layout block shared with .ac-button).
  const base = themeCss.match(/\.ac-icon-button\s*\{[^}]*width:\s*var\(--control-height\)[^}]*\}/)?.[0] ?? "";
  assert.match(base, /height:\s*var\(--control-height\)/);
  // Craft red line: a 16px icon needs a hit area >= 36px; compact must not shrink it back to 32px.
  const compact = themeCss.match(/\.ac-icon-button\[data-size="compact"\]\s*\{[^}]*\}/)?.[0] ?? "";
  assert.ok(compact.length > 0);
  assert.doesNotMatch(compact, /--control-height-compact/);
  assert.match(compact, /width:\s*var\(--control-height\)/);
  // hover/pressed use the shared translucent overlay; privately named solid colors are forbidden.
  assert.match(themeCss, /\.ac-icon-button:hover[^{]*\{[^}]*background:\s*var\(--state-hover\)/s);
  assert.match(themeCss, /\.ac-icon-button:active[^{]*\{[^}]*background:\s*var\(--state-pressed\)/s);
});

test("the six parity tokens live only in their token homes", () => {
  // Color roles: ui/tokens.ts dual-theme table + DESIGN-cursor.md palette rows (values match in both).
  assert.equal(LIGHT_TOKENS["ring-color"], "#c83d00");
  assert.equal(DARK_TOKENS["ring-color"], "#ff8a5c");
  const cursor = readFileSync(resolve(frontendRoot, "..", "..", "DESIGN-cursor.md"), "utf8");
  assert.match(cursor, /\| `ring-color` \| `#c83d00` \| `#ff8a5c` \|/);
  // The five derived/spec tokens: defined only once in theme.css :root.
  const root = rootBlock();
  assert.match(root, /--overlay-scrim:\s*color-mix\(in srgb, var\(--inverse-surface\) 32%, transparent\)/);
  assert.match(root, /--divider-strong:\s*color-mix\(in srgb, var\(--outline-variant\) 50%, var\(--outline\)\)/);
  assert.match(root, /--state-hover:\s*color-mix\(in srgb, currentColor 8%, transparent\)/);
  assert.match(root, /--state-pressed:\s*color-mix\(in srgb, currentColor 12%, transparent\)/);
  assert.match(root, /--shadow-menu:\s*0 4px 12px color-mix\(in srgb, var\(--on-surface\) 12%, transparent\)/);
  // The component style layer must not define its own values for these six (only consume via var()).
  for (const file of componentCssFiles()) {
    const css = readFileSync(file, "utf8");
    assert.doesNotMatch(
      css,
      /--(ring-color|overlay-scrim|divider-strong|state-hover|state-pressed|shadow-menu)\s*:/,
      file,
    );
  }
});

test("session rail's new button composes the shared primary Button primitive", () => {
  const railSource = readFileSync(join(frontendRoot, "components", "task7", "SessionRail.tsx"), "utf8");
  assert.match(railSource, /<Button className="task7-session-rail__new"[^>]*variant="primary"/);
  const railCss = readFileSync(join(frontendRoot, "components", "task7", "session-rail.css"), "utf8");
  const block = railCss.match(/\.task7-session-rail__new\s*\{[^}]*\}/)?.[0] ?? "";
  assert.ok(block.length > 0);
  // Hand-copied primary fill and hover formulas must be gone: only layout flex remains locally.
  assert.doesNotMatch(block, /background|border|font|--primary/);
  assert.doesNotMatch(railCss, /task7-session-rail__new:hover/);
});

test("sending while a run is active enqueues a visible chip instead of swallowing the keystroke", () => {
  const coachPanel = readFileSync(join(frontendRoot, "components", "task6", "CoachPanel.tsx"), "utf8");
  const sendStart = coachPanel.indexOf("const sendText = async");
  const guardEnd = coachPanel.indexOf("sendingRef.current = true");
  const guard = coachPanel.slice(sendStart, guardEnd);
  // Batch 5 orchestration replaces batch 1's notify stopgap: sends during a run go into visible queue chips
  // (lesson from Cline #12226 dropping messages — each one is visible, editable, deletable).
  // 0911: enqueue carries structured analysis refs (refs travel with the chip and are attached on send).
  assert.match(guard, /enqueueQueuedItem\(active\.session_id, content, refs\.length \? refs : undefined\)/);
  // Clearing input on acceptance = move, not copy; to rewrite, use the chip's backfill edit.
  assert.match(guard, /enqueueQueuedItem\(active\.session_id, content, refs\.length \? refs : undefined\);\s*setDraft\(""\);/);
});
