import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const frontendRoot = resolve(import.meta.dirname, "..");

function cssFiles(): string[] {
  const dir = join(frontendRoot, "components");
  const files = readdirSync(dir, { recursive: true })
    .map((name) => String(name))
    .filter((name) => name.endsWith(".css"))
    .map((name) => join(dir, name));
  return [...files, join(frontendRoot, "ui", "theme.css")];
}

// design-system.md: executable font sizes --text-micro..display-xl (0910 home-page large greeting tier),
// border radii --radius-sm..lg + xl
// (batch 3 added a fourth tier --radius-xl:16px, for user bubble pills, digests §8),
// spacing --space-1..6; the old board alias layer has been removed.
const LEGACY_ALIASE = [
  "--fg", "--fg2", "--s-low", "--s-cont", "--s-high", "--s-highest",
  "--p-cont", "--on-p-cont", "--t-cont", "--on-t-cont", "--e-cont",
  "--on-e-cont", "--outline-v", "--ok", "--scrim", "--bg",
];

test("all stylesheet font sizes use the text scale", () => {
  for (const file of cssFiles()) {
    const css = readFileSync(file, "utf8");
    for (const match of css.matchAll(/(?:font|font-size)\s*:\s*([^;{}]+)/g)) {
      const value = match[1];
      if (/inherit|var\(--text-(micro|caption|ui|body|title|display|display-xl)\)/.test(value) && !/\dpx/.test(value)) continue;
      assert.fail(
        `${file}: font sizes must use --text-* tokens, raw px is forbidden ("${value.trim()}")`,
      );
    }
  }
});

test("all stylesheet radii use the radius scale or micro shapes", () => {
  const allowed = new Set(["0", "1px", "2px", "3px", "50%", "999px", "inherit"]);
  for (const file of cssFiles()) {
    const css = readFileSync(file, "utf8");
    for (const match of css.matchAll(/border-radius\s*:\s*([^;{}]+)/g)) {
      for (const part of match[1].trim().split(/\s+/)) {
        const ok =
          allowed.has(part) || /^var\(--radius-(sm|md|lg|xl)\)$/.test(part);
        assert.ok(
          ok,
          `${file}: border radii must use --radius-* tokens (or 1-3px micro shapes/50%/999px), forbidden: "${part}"`,
        );
      }
    }
  }
});

test("the retired board alias layer stays dead", () => {
  for (const file of cssFiles()) {
    const css = readFileSync(file, "utf8");
    for (const alias of LEGACY_ALIASE) {
      assert.ok(
        !css.includes(`var(${alias})`) && !new RegExp(`^\\s*${alias.slice(2)}:`, "m").test(css),
        `${file}: old alias ${alias} has been removed, use the app token directly`,
      );
    }
  }
});

test("transitions use motion tokens, not raw durations or easings", () => {
  for (const file of cssFiles()) {
    const css = readFileSync(file, "utf8");
    for (const match of css.matchAll(/transition\s*:\s*([^;{}]+?)(?=;)/g)) {
      const value = match[1];
      if (/\bnone\b/.test(value) && !/var\(/.test(value)) continue;
      for (const part of value.split(",")) {
        const clause = part.trim();
        if (!clause) continue;
        // Fallback values inside var() do not count as raw values; 0ms/0.001ms are accessibility instant transitions.
        const bare = clause.replace(/var\([^)]*\)/g, "");
        assert.ok(
          !/(^|[\s(])\d+(\.\d+)?m?s\b/.test(bare) || /^(0|0\.001)ms/.test(bare.trim()),
          `${file}: transition durations must use var(--duration-*), raw ms is forbidden ("${clause}")`,
        );
        assert.ok(
          !/(^|\s)(ease|ease-in|ease-out|ease-in-out|linear|cubic-bezier)\(/.test(clause) && !/(^|\s)(ease|ease-in|ease-out|ease-in-out|linear)\b/.test(clause) || /var\(--ease/.test(clause),
          `${file}: transition easing must use var(--ease-*) ("${clause}")`,
        );
      }
    }
  }
});

test("font weights stay on the four-step scale", () => {
  for (const file of cssFiles()) {
    const css = readFileSync(file, "utf8");
    for (const match of css.matchAll(/font(-weight)?\s*:\s*([^;{}]+)/g)) {
      const weight = match[2].trim().split(/\s+/)[0];
      assert.ok(
        weight === "inherit" || ["400", "500", "600", "700"].includes(weight),
        `${file}: font weight may only be 400/500/600/700 ("${weight}")`,
      );
    }
  }
});

test("elevation and focus shadows use the shared tokens", () => {
  for (const file of cssFiles()) {
    const css = readFileSync(file, "utf8");
    for (const match of css.matchAll(/box-shadow\s*:\s*([^;{}]+)/g)) {
      const value = match[1].trim();
      const ok =
        value === "none" ||
        value.startsWith("var(--") ||
        value.startsWith("inset") ||
        /^0 0 0 1px var\(--outline(-variant)?\)$/.test(value);
      assert.ok(
        ok,
        `${file}: shadows must use var(--shadow-overlay)/var(--ring)/inset shapes or a 1px hairline ring ("${value}")`,
      );
    }
  }
});
