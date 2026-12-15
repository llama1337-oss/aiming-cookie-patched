import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

async function source(path: string): Promise<string> {
  return readFile(new URL(path, root), "utf8");
}

test("SessionRail stays a prop-driven, client-only surface", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  assert.match(component, /export interface SessionRailProps/);
  assert.match(component, /onNewSession\?:/);
  assert.match(component, /onSelectSession\?:/);
  assert.match(component, /onArchiveSession\?:/);
  assert.match(component, /onSoftDeleteSession\?:/);
  assert.doesNotMatch(component, /from ["']@\/lib\/api["']/);
  assert.doesNotMatch(component, /fetch\(/);
});

test("draft sessions are recognized via the shared NEW_SESSION_TITLE sentinel, not bare literals (i18n batch 1 decoupling)", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  const shell = await source("components/task3/AppShell.tsx");
  // The sentinel has a single source of truth: SessionRail exports the constant, and AppShell references it for draft titles;
  // when batch 5 extracted strings, display was wired to the dictionary, and it must not regress to literal matching.
  assert.match(component, /export const NEW_SESSION_TITLE = "New chat";/);
  assert.match(component, /title !== NEW_SESSION_TITLE/);
  assert.match(component, /title === NEW_SESSION_TITLE && !preview/);
  assert.match(shell, /title: NEW_SESSION_TITLE/);
  assert.doesNotMatch(shell, /title: "New chat"/);
});

test("SessionRail groups sessions into Today/Yesterday/Last 7 days/Earlier with static headers", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  const styles = await source("components/task7/session-rail.css");
  // Bucketing still uses existing timestamp fields (updated_at first); items within a group stay in descending order
  assert.match(component, /sessionTimestamp/);
  assert.match(component, /\.sort\(/);
  // Four time-group labels and count badges (i18n batch 5: group header labels are dictionary keys, resolved via t() at render)
  assert.match(component, /labelKey: "coach\.rail\.group\.today"/);
  assert.match(component, /labelKey: "coach\.rail\.group\.yesterday"/);
  assert.match(component, /labelKey: "coach\.rail\.group\.week"/);
  assert.match(component, /labelKey: "coach\.rail\.group\.older"/);
  assert.match(component, /\{t\(group\.labelKey\)\}/);
  assert.match(component, /task7-session-rail__count/);
  // Group headers reuse existing group style classes; first version uses static headers, no <details> collapse
  assert.match(component, /task7-session-rail__group-summary/);
  assert.match(component, /task7-session-rail__group-label/);
  assert.match(component, /task7-session-rail__group-items/);
  assert.doesNotMatch(component, /<details/);
  assert.doesNotMatch(component, /collapsed/);
  assert.match(styles, /\.task7-session-rail__group\s*\{/);
});

test("SessionRail includes search and keyboard semantics", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  const styles = await source("components/task7/session-rail.css");
  assert.match(component, /type="search"/);
  assert.match(component, /aria-current=\{current \? "page"/);
  // i18n batch 5: footer and entry action aria labels go through the dictionary (assertions share the same keys)
  assert.match(component, /aria-label=\{t\("coach\.rail\.history"\)\}/);
  assert.match(component, /aria-label=\{t\("coach\.rail\.settings"\)\}/);
  assert.match(component, /aria-label=\{t\("coach\.rail\.archiveAria"/);
  assert.match(component, /aria-label=\{t\("coach\.rail\.deleteAria"/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion/);
});

test("SessionRail deletes only after an inline two-step confirmation", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  // The first click only enters a pending-confirm state (0910 decision: action keys become icons, delete turns into a red ✓,
  // aria-label and title carry the "confirm delete" meaning); only the second click fires the soft-delete callback
  assert.match(component, /pendingDeleteId/);
  assert.match(component, /setPendingDeleteId\(session\.id\)/);
  assert.match(component, /aria-label=\{t\("coach\.rail\.deleteConfirmAria"/);
  assert.match(component, /item-action--confirm/);
  assert.match(component, /title=\{t\("coach\.rail\.deleteConfirmTitle"\)\}/);
  // Wording must be delete, not archive; no native browser confirm and no full-screen dialog
  assert.doesNotMatch(component, /window\.confirm/);
  assert.doesNotMatch(component, /<dialog/i);
});

test("SessionRail keeps hover actions off the session date", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  const styles = await source("components/task7/session-rail.css");
  // The action bar is a sibling node after the session button, never nested inside the button over its content
  assert.match(
    component,
    /task7-session-rail__session-date[\s\S]*?<\/button>\s*\{session\.id !== "draft"[\s\S]*?<span className="task7-session-rail__item-actions">/,
  );
  // 0910 second decision (overlay replaces the old "no absolute positioning" rule): action bar is absolutely positioned + right-edge
  // scrim gradient; date/summary are "faded out underneath" rather than squeezed or hard-overlapped; visibility still relies only on opacity
  assert.match(styles, /\.task7-session-rail__item-actions\s*\{[^}]*position:\s*absolute/);
  assert.match(styles, /--rail-action-scrim:\s*var\(--surface-container\)/);
  assert.match(styles, /linear-gradient\(to right, transparent, var\(--rail-action-scrim\)/);
  assert.match(styles, /\.task7-session-rail__item-actions\s*\{[^}]*opacity:\s*0;/);
  assert.match(styles, /prefers-reduced-motion/);
});

test("SessionRail stays expanded with a persistent footer", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  const styles = await source("components/task7/session-rail.css");
  assert.match(component, /task7-session-rail__footer/);
  assert.match(component, /providerStatus/);
  assert.match(component, /task7-session-rail__footer-label/);
  // i18n batch 5: the two footer lines use dictionary keys (same source as the dictionary, so wording changes do not break)
  assert.match(component, /t\("coach\.rail\.history"\)/);
  assert.match(component, /t\("coach\.rail\.settings"\)/);
  // Expanded-state guarantee: header always renders new chat; list and footer are always present
  assert.match(component, /task7-session-rail__new/);
  // No leftover collapse/fold remnants
  assert.doesNotMatch(component, /onCollapsedChange/);
  assert.doesNotMatch(component, /collapsed/);
  assert.doesNotMatch(component, /IconChevronLeft|IconChevronRight/);
  assert.doesNotMatch(component, /Collapse|Expand session rail/);
  assert.doesNotMatch(styles, /data-collapsed/);
  assert.doesNotMatch(styles, /task7-session-rail__iconbar|__icon-button/);
  assert.doesNotMatch(styles, /data-overlay|-overlay/);
  assert.doesNotMatch(styles, /max-width: 1119px/);
  assert.doesNotMatch(styles, /@keyframes task7-session-rail-slide-in/);
  assert.match(styles, /@media \(hover: hover\) and \(pointer: fine\)/);
  assert.match(styles, /prefers-reduced-motion/);
  assert.match(styles, /--task7-rail-width:\s*288px/);
});

test("SessionRail keeps session rows at equal height with no stray border", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  const styles = await source("components/task7/session-rail.css");
  // Always three lines (title/summary/date); keep a placeholder when there is no summary so all items have equal height
  assert.match(component, /task7-session-rail__session-title/);
  assert.match(component, /task7-session-rail__session-summary/);
  assert.match(component, /task7-session-rail__session-date/);
  assert.match(component, /\{summaryLine\}/);
  assert.match(component, /aria-hidden=\{!summaryLine \? true : undefined\}/);
  // No default browser border (border:0), to avoid unexplained boxes
  assert.match(styles, /\.task7-session-rail__session\s*\{[\s\S]*border:\s*0;[\s\S]*\}/);
  assert.match(styles, /\.task7-session-rail__session-summary\[aria-hidden="true"\][\s\S]*min-height/);
});

test("account chip sits last in the rail and speaks the footer-row visual language", async () => {
  const component = await source("components/task7/SessionRail.tsx");
  const styles = await source("components/task7/session-rail.css");
  // Site owner 0919 revision: the card is the last element of the sidebar (below the two footer lines).
  const footerIndex = component.indexOf('<footer className="task7-session-rail__footer">');
  const accountIndex = component.indexOf('className="task7-session-rail__account"');
  assert.ok(footerIndex > 0 && accountIndex > footerIndex, "account chip must render after the footer rows");
  // Same visual language as the two footer lines: no border, no fill, same font size and weight, secondary text color.
  const block = styles.match(/\.task7-session-rail__account\s*\{[^}]*\}/)?.[0] ?? "";
  assert.ok(block.length > 0);
  assert.match(block, /border:\s*0/);
  assert.match(block, /background:\s*transparent/);
  assert.match(block, /color:\s*var\(--on-surface-variant\)/);
  assert.match(block, /font:\s*500 var\(--text-caption\)/);
  // Orange card style is dropped: no primary border / primary-container background / primary text.
  assert.doesNotMatch(styles, /\.task7-session-rail__account\[aria-current="true"\]\s*\{[^}]*--primary/);
  const currentBlock = styles.match(/\.task7-session-rail__account\[aria-current="true"\]\s*\{[^}]*\}/)?.[0] ?? "";
  assert.ok(currentBlock.length > 0);
  assert.doesNotMatch(currentBlock, /primary/);
  assert.match(currentBlock, /background:\s*var\(--surface-container\)/);
});

test("the account chip is the last flex child and hugs the rail bottom", async () => {
  const styles = await source("components/task7/session-rail.css");
  // The list takes the remaining height (footer/account card are both flex:none), so the account card is naturally pushed to the bottom.
  assert.match(styles, /\.task7-session-rail__account\s*\{[^}]*flex:\s*none/);
  assert.match(styles, /\.task7-session-rail__account\s*\{[^}]*margin:\s*0 var\(--space-3\) var\(--space-3\)/);
});
