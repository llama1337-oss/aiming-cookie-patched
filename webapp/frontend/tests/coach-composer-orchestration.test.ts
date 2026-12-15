import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

// Wiring contract for frontend catch-up batch 5 (composer orchestration, digests §11). The pure logic of lib/composer
// is already numerically locked by lib/composer.test.ts with node:test; here we use source assertions
// (same style as coach-send-poll-resilience.test.ts) to lock “components really consume them per spec”.

const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

test("running-send lands in visible queue chips with a 96-char preview and three per-chip actions", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // Preview must go through the shared truncation helper (pure-logic unit test locks 96 + ellipsis; here we lock render consumption).
  assert.match(panel, /truncateQueuePreview\(chip\.text\)/);
  // Three actions (0911 Diandian decision): Now = interrupt and send immediately / backfill to edit (queue chip disappears) /
  // per-item cancel (lesson from Cline #12226 lost messages). i18n batch 4: label/title use dictionary keys.
  assert.match(panel, /promoteChipToSendNow = async \(chip: QueuedChip\)/);
  assert.match(panel, /sendText\(chip\.text, \{ force: true, refs: chip\.refs \}\)/);
  assert.match(panel, /label=\{t\("coach\.queue\.sendNowLabel"\)\}/);
  assert.match(panel, /task6-queue-chip-now">\{t\("coach\.queue\.sendNow"\)\}</);
  assert.match(panel, /backfillChipToDraft = \(chip: QueuedChip\)/);
  // Per-item cancel removes by session ownership (queue bucketed by session, fixes cross-session misconsumption).
  assert.match(panel, /label=\{t\("coach\.queue\.cancelLabel"\)\}[\s\S]*?removeQueuedChipIn\(queueSessionId, chip\.id\)/);
  // After backfill-to-edit, focus returns to the input: the edit target can be continued directly.
  assert.match(panel, /backfillChipToDraft[\s\S]*?textareaRef\.current\?\.focus\(\)/s);
});

test("send key morphs by run/draft state; running actions live beside it in a caret menu", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  const styles = await source("components/task6/task6.css");
  // 0911 Diandian decision (replaces 09-01 “always submit”): running and input empty = stop button
  // (IconStop, click = stop); running and input non-empty = Send (submitComposer = enqueue).
  assert.match(
    panel,
    /composerBusy && !draft\.trim\(\) && quotes\.length === 0 \? \(\s*<button\s+aria-label=\{t\("coach\.composer\.stopLabel"\)\}\s+className="task6-composer-send task6-composer-send--stop"\s+onClick=\{\(\) => void stop\(\)\}/s,
  );
  assert.match(panel, /<IconStop \/><\/button>/);
  const sendAt = panel.indexOf('aria-label={t("coach.composer.sendLabel")}');
  assert.ok(sendAt !== -1, "send button must exist");
  const clickAt = panel.indexOf("onClick={submitComposer}", sendAt);
  assert.ok(clickAt > sendAt, "send button must submit directly");
  // Esc does the same as the stop button (0912 Diandian decision: side send-options menu dropped, no menu preempts Esc);
  // once a stop is accepted but not truly terminal (!runStopping), it is not accepted again.
  assert.match(panel, /event\.key === "Escape" && composerBusy && !runStopping && !draft\.trim\(\) && quotes\.length === 0\)/);
  // Running placeholder hint switches with state.
  assert.match(panel, /composerBusy\s*\?\s*t\("coach\.composer\.placeholderBusy"\)/);
  // Stop-state style: same round shape with error background.
  assert.match(styles, /\.task6-composer-send--stop\s*\{[^}]*background:\s*var\(--error\)/);
  // 0912 Diandian decision: no side caret options menu while running — queueing is handled by auto-enqueue on send while running
  // (sendText enqueue branch) and the queue chips above the composer.
  assert.doesNotMatch(panel, /task6-send-caret/);
  assert.doesNotMatch(panel, /className="task6-send-menu"/);
  assert.doesNotMatch(styles, /\.task6-send-caret\s*\{/);
  assert.doesNotMatch(styles, /\.task6-send-menu[\s,{]/);
});

test("@ mention dropdown navigates above the submit path and tokenizes the pick", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  const keydownAt = panel.indexOf("onKeyDown={(event) => {");
  const guardAt = panel.indexOf("keyCode === 229) return;");
  const mentionAt = panel.indexOf("if (mentionOpen) {");
  // IME guard must come before all new keyboard paths (including mention dropdown navigation).
  assert.ok(keydownAt !== -1 && guardAt !== -1 && mentionAt > guardAt);
  // ↑↓ cycle / Enter selects / Esc closes.
  const mentionChunk = panel.slice(mentionAt, panel.indexOf("// ↑ Browse send history"));
  assert.match(mentionChunk, /ArrowDown/);
  assert.match(mentionChunk, /ArrowUp/);
  assert.match(mentionChunk, /selectMentionCandidate\(/);
  assert.match(mentionChunk, /Escape/);
  // Selection insertion goes through applyMentionSelection (trailing-space tokenization prevents retrigger; logic locked in unit test).
  assert.match(panel, /applyMentionSelection\(draft, caret, candidate\.token\)/);
});

test("coach drafts persist under three-level scoped keys with debounced writes", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // Three-level scope mapping: draft session → NEW_CONVO; no session → PENDING_CONVO; otherwise by session id.
  assert.match(
    panel,
    /const draftScope: CoachDraftScope = draftSession\s*\?\s*\{ kind: "new-convo" \}\s*:\s*sessionId == null\s*\?\s*\{ kind: "pending-convo" \}\s*:\s*\{ kind: "session", sessionId \};/,
  );
  // Multi-pane pane suffix removed (the only call site is fixed to full tier, which never had a suffix): key generation
  // has no pane dimension; localStorage results are identical to before the removal.
  assert.doesNotMatch(panel, /paneSuffix|layoutMode/);
  assert.match(panel, /coachDraftStorageKey\(draftScope\)/);
  // Switching scope first restores the saved draft; writes go to localStorage via a 300–500ms debounce.
  // (2026-08-27 selection-quote decision ③ upgrade: stored value is now envelope v2 { v:2, text, quotes },
  // the restore path also restores the quotes array; v1 plain-text read compatibility is locked in lib/composer unit tests.)
  assert.match(
    panel,
    /const restored = readCoachDraftEnvelope\(window\.localStorage, draftStorageKey\);\s*setDraft\(restored\.text\);\s*setQuotes\(restored\.quotes\);/,
  );
  assert.match(panel, /setTimeout\(\s*\(\) => writeCoachDraftEnvelope\(window\.localStorage, draftStorageKey, \{ text: draft, quotes \}\),\s*COACH_DRAFT_DEBOUNCE_MS,/s);
});

test("send consumes draft storage synchronously — NEW_CONVO residue prefill guard (0911 audit §12.2)", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // Synchronously clear three keys: current scope + NEW_CONVO + PENDING_CONVO. A debounced clear would, as scope
  // switches, land on the new session key, leaving the sent full text in NEW_CONVO to be restored as prefill in the next new chat.
  assert.match(panel, /const clearComposerDraftStorage = \(\) => \{/);
  const helperAt = panel.indexOf("const clearComposerDraftStorage");
  const helper = panel.slice(helperAt, helperAt + 600);
  assert.match(helper, /writeCoachDraftEnvelope\(window\.localStorage, draftStorageKey, empty\)/);
  assert.match(helper, /coachDraftStorageKey\(\{ kind: "new-convo" \}\), empty\)/);
  assert.match(helper, /coachDraftStorageKey\(\{ kind: "pending-convo" \}\), empty\)/);
  // Both consuming branches of sendText (enqueue while running / optimistic display) must clear storage synchronously.
  const sendTextBody = panel.slice(
    panel.indexOf("const sendText = async ("),
    panel.indexOf("const composeOutgoing"),
  );
  const clears = sendTextBody.match(/clearComposerDraftStorage\(\)/g) ?? [];
  assert.ok(clears.length >= 2, "both sendText branches must clear draft storage synchronously");
});

test("ArrowUp walks the in-memory sent history and restores the pre-walk draft", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // A successful send enters history and resets the paging index.
  assert.match(panel, /pushSentHistory = useCallback\(\(text: string\)/);
  assert.match(panel, /historyIndexRef\.current = null;\s*historyBackupRef\.current = null;/);
  // Take over ↑ when the draft is empty or while paging; ↓ only works while paging; at the end, revert to the original draft.
  assert.match(panel, /event\.key === "ArrowUp" && \(draft\.trim\(\) === "" \|\| historyIndexRef\.current !== null\)/);
  assert.match(panel, /event\.key === "ArrowDown" && historyIndexRef\.current !== null/);
  assert.match(panel, /historyBackupRef\.current = draft;/);
  assert.match(panel, /setDraft\(next === null \? \(historyBackupRef\.current \?\? ""\) : history\[next\] \?\? ""\)/);
});

test("composition guard applies to every new keyboard surface introduced by batch 5", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // 0912 decision: the side send menu is dropped and its global key handling removed with it — the panel must no longer have
  // a sendMenuOpen-driven global keydown (IME guards for textarea/mention are asserted separately).
  assert.doesNotMatch(panel, /sendMenuOpen/);
  const modelMenu = await source("components/task6/CoachModelMenu.tsx");
  assert.ok(
    modelMenu.includes("if (event.isComposing || event.keyCode === 229) return;"),
    "model menu Escape handling must skip IME composition events",
  );
});

test("model selector stays usable during runs and takes effect next turn", async () => {
  const [panel, menu] = await Promise.all([
    source("components/task6/CoachPanel.tsx"),
    source("components/task6/CoachModelMenu.tsx"),
  ]);
  // No longer accepts a “disabled while running” prop, and the panel does not pass one.
  assert.doesNotMatch(menu, /disabled: boolean/);
  assert.doesNotMatch(panel, /<CoachModelMenu[^>]*disabled/s);
  assert.match(menu, /disabled=\{switching\}/);
  // i18n batch 4: toggle/intensity button titles use dictionary keys (including the “applies to the next reply” meaning).
  assert.match(menu, /coach\.model\.switchTitle/);
  assert.match(menu, /coach\.model\.effortTitle/);
});

// Edit-and-resend (truncation approach) was removed entirely per Diandian 0827 decision: the clock entry, banner, sendText truncation branch and this lock test were all deleted.

test("plus button is a pure menu toggle; outside mousedown dismisses (0911 Diandian)", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  // Plus = pure toggle: opening the menu does not touch the draft (no longer inserts @ into the input).
  assert.match(panel, /setMentionQuery\(mentionOpen \? null : ""\);/);
  assert.doesNotMatch(panel, /discardUnconsumedPlusAt/);
  // Click outside to dismiss: document-level mousedown, excluding the menu and the plus button itself.
  assert.match(panel, /document\.addEventListener\("mousedown", onDocMouseDown\)/);
  assert.match(panel, /target\?\.closest\("\.task6-mention-menu"\)\) return;/);
  assert.match(panel, /target\?\.closest\("\.task6-composer-mention"\)\) return;/);
  // Cursor uses the live DOM value (programmatic changes do not fire onChange, so the ref would be stale).
  assert.match(panel, /const caret = el\?\.selectionStart \?\? mentionCaretRef\.current \?\? draft\.length;/);
});

test("analysis mention picks mount as structured refs — no analysis:N anywhere user-visible (0911 Diandian)", async () => {
  const panel = await source("components/task6/CoachPanel.tsx");
  const composer = await source("lib/composer.ts");
  // Menu renders human-readable labels (type description only for scenario candidates), never the analysis:N machine code.
  assert.match(panel, /<strong>\{candidate\.label\}<\/strong>/);
  assert.match(panel, /\{candidate\.hint \? <small>/);
  // Analysis candidate = mount a structured reference chip, without changing the draft text.
  assert.match(panel, /token: candidate\.token, label: candidate\.label/);
  assert.match(panel, /setMentionRefs\(\(refs\) =>/);
  // After selecting an analysis from a typed @ flow, the @ fragment must be removed.
  assert.match(panel, /setDraft\(draft\.slice\(0, typedFragmentAt\) \+ draft\.slice\(caret\)\)/);
  // Send passes structured refs to the backend (context_refs); topic pinning no longer depends on message text.
  assert.match(panel, /contextRefs: refs/);
  const api = await source("lib/api.ts");
  assert.match(api, /context_refs: opts\.contextRefs/);
  // Analysis metadata includes run time; candidates include recently completed analyses (so a new chat's first screen has something to reference).
  assert.match(panel, /when: item\.training_at \?\? item\.created_at \?\? null/);
  assert.match(panel, /item\.status === "done"/);
  // The composer layer no longer has the old scenarioByAnalysisId signature; labels are composed by the caller.
  assert.doesNotMatch(composer, /scenarioByAnalysisId/);
});
