import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { SCALE_TOKENS } from "../ui/tokens";

const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

// frontend-parity batch 3 (conversation pane layout redesign) behavior lock.
// Spec source: docs/frontend-parity-research-digests.md §8 “Top5 redirection”.

test("Coach messages flow top-down beside the pinned composer", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  // 0827 decision reverted bottom anchoring: no more auto-margin spacer; messages flow naturally top-down
  assert.doesNotMatch(coach, /task6-msg-spacer/);
  assert.doesNotMatch(styles, /\.task6-msg-spacer/);
  // Red line (narrowed 0828): message area layout must not use a grid-template-rows bottom-pinning approach;
  // .task6-collapse 0fr/1fr is a collapse show/hide animation, not layout anchoring, so it is not banned.
  const messagesLayout = styles.match(/\.task6-messages\s*\{[^}]*\}/)?.[0] ?? "";
  assert.doesNotMatch(messagesLayout, /grid-template-rows/);
});

test("the empty conversation home centers greeting, composer and chips in the leftover space", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  // Empty session (no messages, no run, not a transition frame) renders the “new chat home” hero (Diandian 0910 decision)
  assert.match(coach, /const homeMode = messages\.length === 0 && !run && !homeExit;/);
  assert.match(coach, /homeMode \? \(\s*<div className="task6-empty-hero">/);
  const hero = styles.match(/\.task6-empty-hero\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.ok(hero.length > 0, ".task6-empty-hero block must exist");
  assert.match(hero, /flex:\s*1/);
  assert.match(hero, /flex-direction:\s*column/);
  assert.match(hero, /justify-content:\s*center/);
  // Greeting comes from coach-home (time-rotated, no salutation); the whole composer is centered into the hero
  assert.match(coach, /coachGreeting\(new Date\(\)\)/);
  assert.match(coach, /className="task6-home-composer" ref=\{homeComposerRef\}>\{composerCore\}<\/div>/);
  // Footer not rendered in home state: the composer component has only one composerCore instance
  assert.match(coach, /\{homeMode \? null : \(\s*<footer className="task6-composer" ref=\{footerComposerRef\}[^>]*>/);
});

test("home chips fill the draft instead of sending; the first send animates out of the home", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  // chips (three in a row) only setDraft into the draft, never send directly (0910 decision)
  const tailAt = coach.indexOf("const homeTail = (");
  const coreAt = coach.indexOf("const composerCore = (");
  assert.ok(tailAt !== -1 && coreAt !== -1 && tailAt < coreAt, "homeTail must be defined before composerCore");
  const tail = coach.slice(tailAt, coreAt);
  assert.match(tail, /setDraft\(chip\.prompt\)/);
  assert.doesNotMatch(tail, /sendText|submitComposer/);
  // Transition animation: bubble flies up (WAAPI) + composer slides down; hard cut when reduced motion is enabled
  assert.match(coach, /prefers-reduced-motion: reduce/);
  assert.match(coach, /homeFlyRef/);
  assert.match(coach, /fly\.animate\(/);
  assert.match(coach, /footer\.animate\(/);
  assert.match(styles, /\.task6-home-fly\s*\{/);
  assert.match(styles, /task6-home-leave/);
});

test("the composer exposes a quote-analysis button that reuses the @ mention pipeline", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  // Diandian 0910 decision: quote button becomes a round “+” (IconPlus) at bottom-left, moved out of the bottom-right cluster,
  // horizontally symmetric with the bottom-right send button; cluster order becomes corner → model/effort menu → send button.
  const inputAt = coach.indexOf('className="task6-composer-input"');
  // Locate the button itself by className (the outside-click-close effect also references this class name).
  const mentionAt = coach.indexOf('className="task6-composer-mention"');
  const cornerAt = coach.indexOf('className="task6-composer-corner"');
  const modelAt = coach.indexOf("<CoachModelMenu");
  const sendAt = coach.indexOf("task6-composer-send");
  assert.ok(inputAt !== -1 && mentionAt !== -1);
  assert.ok(mentionAt > inputAt && mentionAt < cornerAt, "+ quote button must be inside the input card, before the bottom-right cluster");
  assert.ok(modelAt > cornerAt && sendAt > modelAt, "model/effort menu must be inside the cluster and before the send button");
  const chunk = coach.slice(mentionAt, cornerAt);
  assert.match(chunk, /<IconPlus \/>/);
  // 0911 Diandian decision: click = pure toggle to open the candidate menu, does not touch the draft — analysis candidates attach as structured
  // references (shown as chips), no longer inserting a real @ into the input.
  assert.match(chunk, /setMentionQuery\(mentionOpen \? null : ""\)/);
  assert.doesNotMatch(chunk, /setDraft\(/);
  // CSS: absolute-anchored to the input card bottom-left (symmetric with send cluster right/bottom value 8px), perfect circle
  const mentionCss = styles.match(/\.task6-composer-mention\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(mentionCss, /position:\s*absolute/);
  assert.match(mentionCss, /left:\s*8px/);
  assert.match(mentionCss, /bottom:\s*8px/);
  assert.match(mentionCss, /border-radius:\s*50%/);
});

test("the conversation column converges to ~720px relative to its parent", async () => {
  const styles = await source("components/task6/task6.css");
  // Content column width converges to min(100%, 720px): relative to parent container,
  // when the video panel compresses the panel width, composer falls back to full width
  assert.match(styles, /--task6-coach-content-width:\s*min\(100%,\s*720px\)/);
  assert.doesNotMatch(styles, /72vw/);
  // 0828 decision: scroll container moved up to the panel itself — scrollbar spans full column height, hugging the window's right edge;
  // header and composer float sticky; message content naturally grows height to drive panel scrolling.
  assert.match(styles, /\.task6-coach-panel\s*\{[^}]*overflow-y:\s*auto/);
  assert.doesNotMatch(styles, /\.task6-coach-top\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0/);
  assert.match(styles, /\.task6-composer\s*\{[^}]*position:\s*sticky;[^}]*bottom:\s*0/);
  assert.doesNotMatch(styles, /\.task6-messages\s*\{[^}]*overflow-y/);
  // User bubble keeps in-column short-bubble semantics (resolving asymmetry with the assistant's shared conversation column upper bound)
  const userEntry = styles.match(/\.task6-message-entry\[data-role="user"\]\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(userEntry, /max-width:\s*min\(36em,\s*92%\)/);
});

test("header training card folds into a single header chip; discussion bar stays mounted", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  // Collapsed state merged into a single chip in the header row (replacing the persistent training card section)
  assert.match(coach, /className="task6-training-chip"/);
  // i18n batch 4: aria-label uses dictionary key coach.training.planAria.
  assert.match(coach, /aria-label=\{t\("coach\.training\.planAria"\)\}/);
  assert.doesNotMatch(coach, /<section aria-label=\{t\("coach\.training\.planAria"\)\} className="task6-current-training"/);
  assert.doesNotMatch(coach, /const trainingSection = \(/);
  assert.doesNotMatch(coach, /\{trainingSection\}/);
  // Expanded details keep the training-reveal animation contract
  assert.match(coach, /className="task6-training-reveal"/);
  // chip styles exist; old collapsed card styles fully removed
  assert.match(styles, /\.task6-training-chip\s*\{/);
  assert.doesNotMatch(styles, /\.task6-training-toggle|\.task6-training-summary|\.task6-training-empty-title|\.task6-current-training-head/);
  // Discussion bar is persistent (0827 decision reverted): shown if there is pending or completed discussion;
  // not rendered on the empty chat home (0910 homeShell decision); header status row likewise yields to the pure hero.
  // v6 round 4: discussion bar mounts into the shared top bar via portal (CoachPanel createPortal →
  // AppShell's task3-coach-topbar-slot, after the title); not rendered when the slot is missing.
  assert.match(
    coach,
    /\{\s*\(!homeShell && \(pendingAnalyses\.length > 0 \|\| discussionAnalysisIds\.length > 0\) && discussionBarHost != null\) \? \(\s*createPortal\(\s*<div aria-label=\{t\("coach\.discussion\.barLabel"\)\} className="task6-discussion-bar/,
  );
  assert.match(coach, /document\.getElementById\("task3-coach-topbar-slot"\)/);
  const shell = await source("components/task3/AppShell.tsx");
  assert.match(shell, /<div className="task3-coach-topbar-slot" id="task3-coach-topbar-slot" \/>/);
  assert.match(styles, /\.task3-coach-topbar-slot \.task6-discussion-bar\s*\{/);
  // 0910 decision: the top bar no longer renders the “this discussion” text label (only chips/menu structure),
  // the corresponding label de-emphasis style block is deleted too, no dead code left.
  assert.doesNotMatch(coach, /<span>Analyses in this discussion<\/span>/);
  assert.doesNotMatch(styles, /\.task3-coach-topbar-slot \.task6-discussion-bar > span:first-child/);
  assert.match(coach, /\{homeShell \? null : header\}/);
  assert.match(coach, /const homeShell = messages\.length === 0 && !run;/);
});

test("user bubbles adopt the pill-tier radius and menu items follow the nested formula", async () => {
  const themeCss = await source("ui/theme.css");
  const cursorDoc = await source("../../DESIGN-cursor.md");
  const styles = await source("components/task6/task6.css");
  // New geometry tokens registered with the same value in all three homes
  assert.match(themeCss, /--radius-xl:\s*16px/);
  assert.equal(SCALE_TOKENS["radius-xl"], "16px");
  assert.match(cursorDoc, /four-step radius scale[\s\S]{0,120}--radius-sm\.\.xl/);
  // User bubble ≥16px pill direction
  const userBubble = styles.match(/\.task6-message\[data-role="user"\]\s*\{[^}]*\}/)?.[0] ?? "";
  assert.match(userBubble, /border-radius:\s*var\(--radius-xl\)/);
  // Nested formula (0910 new tier): menu outer R(lg=14) − menu padding(space-1=4) = item md=10
  // provider-picker menu was removed with the settings page master-detail redesign; nested formula only constrains the remaining
  // menu items (composer model menu).
  for (const name of ["task6-composer-model-item"]) {
    const item = styles.match(new RegExp(`\\.${name}\\s*\\{[^}]*\\}`))?.[0] ?? "";
    assert.match(item, /border-radius:\s*var\(--radius-md\)/, name);
    assert.doesNotMatch(item, /--radius-sm/, name);
  }
  // Chips fully pill-shaped (Diandian 0910 round 4 decision: discussion chips also become pills, overriding the earlier
  // "discussion bar uses sm" decision); low-contrast scheme: container-high background + highest hover, no border.
  const suggestion = styles.match(/\.task6-suggestion\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(suggestion, /border-radius:\s*999px/);
  const contextChip = styles.match(/\.task6-context-chip\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(contextChip, /border-radius:\s*var\(--radius-sm\)/);
  const discussionChip = styles.match(/\.task6-discussion-chip\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(discussionChip, /border-radius:\s*999px/);
  assert.match(discussionChip, /background:\s*var\(--surface-container-high\)/);
  // No border: border may only be explicitly zeroed (border: 0); the UA default outset white frame must not regress.
  assert.doesNotMatch(discussionChip, /border:\s*(?!0)[1-9]/);
  assert.doesNotMatch(discussionChip, /border:\s*(?!0)(?:none|transparent)?\s*solid/);
  const discussionHover = styles.match(/button\.task6-discussion-chip:hover\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(discussionHover, /background:\s*var\(--surface-container-highest\)/);
});

test("model picker sits left of the send key inside the composer corner cluster", async () => {
  const coach = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  // 0827 decision B1: model picker moved into the input card's bottom-right cluster, left of send button; the old “split-out tools row”
  // structure (task6-composer-tools) was removed per the decision.
  const cornerAt = coach.indexOf('className="task6-composer-corner"');
  const modelAt = coach.indexOf("<CoachModelMenu");
  const sendAt = coach.indexOf("task6-composer-send");
  assert.ok(cornerAt !== -1, "composer corner cluster must exist");
  assert.ok(modelAt > cornerAt && sendAt > modelAt, "model menu must be inside the cluster and before the send button");
  assert.doesNotMatch(coach, /task6-composer-tools/);
  // 0828 decision: reserving the entire right strip is unreasonable — instead only add padding-bottom to make room for the bottom button
  // cluster (text keeps full width), no regression to an unconditional gutter (196px).
  assert.match(
    styles,
    /\.task6-composer-input:has\(\.task6-composer-model\) textarea\s*\{[^}]*padding-bottom:\s*44px/,
  );
  assert.doesNotMatch(styles, /padding-right:\s*180px/);
  assert.doesNotMatch(styles, /196px/);
  // wrap is still the menu's inline static anchor; the menu keeps popping upward
  const wrap = styles.match(/\.task6-composer-model-wrap\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(wrap, /position:\s*relative/);
  // Absolute positioning moved to the cluster container; send button reverts to a static item within the cluster
  const corner = styles.match(/\.task6-composer-corner\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(corner, /position:\s*absolute/);
  const send = styles.match(/\.task6-composer-send\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.doesNotMatch(send, /position:\s*absolute/);
});
