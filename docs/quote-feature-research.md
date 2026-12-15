# Coach Quote-Reply Implementation Research

> **Research draft (2026-08-27), for Diandian to sign off; not an implementation contract.**
>
> Scope: external product comparison and local landing-point reconnaissance for the "select Coach text and quote it into the user input box" feature.
> Discipline statement: this document is read-only research output; no code or existing documents were modified. The uncommitted files in the workspace from batch 7 (frontend-parity rich text), currently under construction, were only observed read-only; directional inferences do not constitute judgments.

---

## 1. External Comparison

### 1.1 Comparison Table

| Product | Trigger | Popover form | Form inside composer | Multiple quotes coexisting | Form entering context | Echo in sent messages |
|---|---|---|---|---|---|---|
| **ChatGPT web** | Select reply text → a quote button appears, click to put it into the input box; no keyboard shortcut (community requests for a shortcut went unanswered) | Small button next to the selection | Quote inserted into the area above the input box | No official documentation of support found | Quote enters context along with the message text | Not specified in public sources |
| **OpenAI Codex desktop** | Selecting previous messages/rendered content attaches it as context directly, no button needed | No separate popover (selection attaches immediately) | Composer shows two sections: `# Selected text:` and the request body | There is an open request for per-selection follow-up (#22677); currently essentially single selection | Selected text stays model-visible; changelog says "selected-text references remain available after sending" | **No echo** — after sending, history only contains the user input; reported as bug #22670 "auditability gap", still open |
| **Claude web / desktop** | No native feature. The claude-code repo has two open/closed feature requests (#26716, #58691) explicitly asking for this feature, confirming it has not been officially released | — | — | #26716 explicitly asks for "multiple quotes coexisting in one prompt" + traceable source | — | — |
| **Cursor** | Select code in the editor → selection popup "Add to Chat / Add to Composer" (with shortcuts); no quote-reply for selections inside chat | selection popup | As a context chip (@code snippet form); pasting long code directly is also converted into a chip (community complaints about losing the plain-text form) | Supported (multiple chips coexist) | Sent to the model as a structured context reference (not a markdown blockquote) | Echoed as a chip in sent messages |
| **TypingMind (third-party web client)** | Select AI reply → menu item "Quote" | Menu item | Quote enters the input box for follow-up questions | — | — | — |
| **assistant-ui (open-source React chat component library, the most valuable implementation reference)** | Select assistant message content → floating toolbar with a Quote button | The toolbar only appears when the selection **falls entirely within a single message part**; hidden on scroll; the snapshot is frozen at creation and not linked to the source message | `composer.setQuote()` stores it in composer state; **by design only one at a time, a new quote replaces the old one**; the quote does not affect the composer's isEmpty | Multiple not supported (intentional; opposite to our requirement) | Three backend adapters available: ① default `injectQuoteContext` **prepends** the quote to the message **as a markdown blockquote**; ② the OpenAI adapter injects a structured prefix `[Referring to: "<quote text>"]`; ③ the Claude SDK uses a separate text block with citation annotations | Quote stored in metadata (`message.metadata.custom.quote`); echo is up to the consumer |

### 1.2 Conclusions on Each Product's "Way of Entering Context"

1. **None of them changes the data structure of user content**. Every approach splices the quote into the user turn string in some plain-text form (blockquote / bracket prefix), or at most puts it in metadata for the backend to assemble at send time. The difference lies only in the "wrapping format" of the assembly, not in "whether it is structured".
2. Wrapping formats fall into three camps:
   - **Prepended markdown blockquote** (assistant-ui default): `> quote line`, prefixing each line with `>`;
   - **Bracketed structured prefix** (Codex desktop `# Selected text:`, assistant-ui OpenAI adapter `[Referring to: "..."]`): a header marks the semantic section + the body is partitioned;
   - **Citation structured block** (assistant-ui Claude SDK adapter): depends on specific Provider API capabilities, not portable to our local multi-Provider scenario.
3. **Echo is a real pain point, not a nice-to-have**: Codex desktop opened a long-standing bug (#22670) precisely because "you can't see what was selected after sending". Our requirement #5 implies self-containment, so echo should be implemented.
4. Neither ChatGPT nor Codex has a keyboard-only trigger path (or none is public yet); select → popover button is the recognized main path.

Implications for this repo: **taking the "plain-text self-contained assembly" route aligns with the industry mainstream and satisfies the zero-migration constraint**; the format adopts the recommendation in §3.4 below.

---

## 2. Draft Refinement of Interaction Specs

The following behaviors make precise the six requirements Diandian has confirmed, serving as defaults for subsequent implementation; each marks open questions pending sign-off.

### 2.1 Selection Detection and Popover Appearance

- Listening point: CoachPanel already holds the message scroll container ref (`messagesRef`, `<section aria-label="Coach messages">`). Attaching `mouseup` (main detection) + `document.selectionchange` (dismiss cleanup) to it is sufficient; no global listener needed.
- Necessary and sufficient conditions for a qualifying selection (recommended as a pure lib function, with DOM-probing parameters injected for node:test coverage):
  1. The selection is not collapsed (`range.collapsed === false`), and `selection.toString().trim()` is non-empty;
  2. anchorNode and focusNode both belong to the **same** `article.task6-message[data-role="assistant"]` element (use `closest()` upward from each end separately; both found and the same node);
  3. That article is not a streaming message (see 2.5).
- Selections on the user's own message bubbles, training cards, tool steps, or discussion bars never trigger the popover.
- Popover form: a small action bar with a single action "Quote". The visual recipe reuses the `.task6-send-menu/.task6-mention-menu` family (`--outline-variant` border, `--surface-container-high` background, `--radius-lg`, compact padding); appear/disappear uses `useAnimatedPresence` (batch 1 consolidated component) 150–180ms opacity+translateY(±4px).
- Positioning: take viewport coordinates from `range.getBoundingClientRect()`, display with **fixed positioning** 8px directly above the selection rectangle; clamp horizontally within the message panel width to avoid overflowing the window. Rationale: fewer conversions than absolute, and the desktop App has no page-level scroll interference.
- Dismissal: click elsewhere / selection collapses / message list scrolls / Esc / click "Quote". Hide on scroll (same choice as assistant-ui), no follow-along recalculation — the cost for the user to reselect after hiding is very low.
- Existing primitives check: the post-batch-1 `ui/primitives.tsx` provides Button/IconButton/Badge/Status/Notice/Tabs/useAnimatedPresence/Drawer/Toast/Dialog etc., **but no Popover primitive**. Both send-menu and mention-menu are hand-rolled absolutely positioned popovers local to CoachPanel; this feature's selection toolbar can follow the same local-component approach, with no need for a new global primitive (avoiding over-abstraction).

### 2.2 Clicking "Quote"

- Action order: snapshot `selection.toString()` (the browser has already done the rich-text → plain-text reduction; what it naturally yields is **the text rendered by the normalized display pipeline**, i.e. what the user sees is what they get) → whitelist validation/length clamping (§3.4) → collapse the original selection → close the popover → append `{ id, text }` to the quotes array → move focus into the textarea (following the existing convention `requestAnimationFrame(() => textareaRef.current?.focus())`).
- The snapshot takes the DOM-rendered text rather than the raw model output stored by the sidecar. The two differ due to batch 7 whitelist normalization (the raw output contains content that gets stripped, such as fences/HTML comments). This is the desired property: what you see is what you quote; this understanding must be locked in the test contract.

### 2.3 Quote Blocks in the Composer

- Position: the area above the textarea (the same slot level as queuedChips and editing-banner), forming its own list of quote blocks.
- Single-block structure: left vertical bar with source label "Quoting Coach" + text body + whole-block delete IconButton on the right (IconClose, compact). The text body is a plain read-only presentational element (not input/contentEditable), naturally satisfying "not editable"; recommend `max-height` of about 5 lines + `overflow-y:auto`, with overlong blocks scrolling internally and a `title` attribute to show the full text on hover.
- Multiple coexisting quotes: the array is ordered by insertion, deleted one by one, with no merge/drag reordering (minimal implementation).
- Quote blocks do not affect the existing Enter-to-send logic (they are not in the textarea string); the composer's "empty" check is unchanged (there is no requirement for quote-only not sending — Diandian did not ask for it, keep the status quo: should sending be allowed when the draft is empty but quote blocks exist? **Open question A; recommend forbidding it and showing a Toast, to prevent sending an orphan quote with no body**).

### 2.4 Coexistence Trade-offs with Existing Composer Orchestration

Three existing paths carry the "final assembled string" around as a plain string, where quote-block semantics degrade into plain text:

1. **Running-queue chips**: when busy, sendText moves the content wholesale into a chip; refilling a chip for editing unlocks the quote into editable text.
2. **Edit and resend**: puts historical user content back into the textarea as-is, likewise mixed into plain text.
3. **↑ send history**: pushSentHistory stores the final string, and refill also includes the quote (consistent behavior, no handling needed).

Recommended handling (MVP): accept the trade-offs of 1 and 2 and document them — the thorough solution requires making QueuedChip/Draft structured end to end, a large change surface with poor cost-effectiveness. **Whether to accept this trade-off = open question B.**

### 2.5 No Selection While Streaming

- The streaming message is a separate render branch in CoachPanel (the `run.partial_text` article, not in the `messages` array). Add a `data-streaming="true"` attribute to it; §2.1 condition 3 then becomes "article has no data-streaming".
- Do not hard-forbid with CSS `user-select: none`: keep copying free (Cmd+C still works during streaming), and intercept only at the popover detection layer. This is friendlier than a hard block and requires less implementation.
- Messages in failed/stopped terminal states are likewise in a separate branch and do not render a partial article, so they naturally do not trigger; no extra handling needed.

### 2.6 Relationship with Batch 5 @ references

@ reference tokens are inline text inside the textarea (`analysis:3`, etc.), inserted via the mention dropdown, and travel through the send pipeline as part of the draft string; selection quotes are structured blocks attached outside the composer, assembled only at send time. The two live at different layers, never rewrite each other's characters, and naturally coexist without merging. The only intersection: during send-time assembly, @tokens in the body are kept verbatim in the text part and are unaffected.

---

## 3. Data Flow Design

### 3.1 End-to-end chain

```
mouseup(message container)
  └─ evaluateSelection(range, containerEl)          [lib/quote.ts pure logic + DOM probe]
       ├─ null → close overlay
       └─ { article, range } → show SelectionToolbar(fixed, rect)
            │
        click "Quote"
            └─ snapshotQuote(selection.toString())     [lib/quote.ts: trim + length clamp]
                 └─ setQuotes([...quotes, {id, text}])  [CoachPanel state]
                      └─ QuoteBlocks render (above textarea)
                           │
                       submitComposer / sendText
                            └─ composeQuotedContent({quotes, text})  [lib/quote.ts]
                                 = serialized quote paragraphs + "\n\n" + text
                                 ├─ budget check (§3.4), over limit → notify and refuse to send
                                 └─ createCoachAgentRun(finalString)    [existing API, zero changes]
                                      └─ sidecar agent-runs: content stored in JSONL (raw string,
                                         appendUserMessageOnce) + into model messages[]
                                          └─ success: setDraft("") && setQuotes([])
                                             failure: catch branch already restores draft; quotes untouched, still in composer
```

### 3.2 Draft and persistence

- Quote blocks are **not put into** the textarea string (otherwise whole-block deletion and text locking would be impossible). CoachPanel adds a separate state `quotes: { id: number; text: string }[]`.
- Draft persistence (three-level-key localStorage) currently stores only a single string. Compatibility approach: upgrade the stored value to a JSON envelope `{ v: 2, text, quotes }`; on read, historical values not starting with `{` are treated as legacy plain text. The logic goes into an extension of `lib/composer.ts` (one small function each for read and write) and can be fully locked down with node:test.
- Minimal alternative: quotes are not persisted (session memory); if losing them on refresh is acceptable in the UI, the envelope change can be dropped. **Persist or not = open question C; recommend persist (low cost, good consistency with draft-loss prevention).**

### 3.3 Send pipeline integration point

There is only one integration point: the start of `sendText`. `submitComposer` and the steer/queue/interrupt-steer actions of the four-action menu all ultimately funnel into `sendText(content)` or `enqueueQueuedItem(content)`. Recommend uniformly calling `composeQuotedContent` at the `sendText` entry before branching, so messages sent via steer (mid-run steering injection) also carry the quotes; the chip-ified branch also carries the already-assembled full string (§2.4 compromise).

### 3.4 Text form entering the context (recommendation and rationale)

Recommended format:

```
[Quoting Coach]
> First line of first quote
> Second line...

[Quoting Coach]
> Another quote...

(user body text)
```

Rationale:

1. **`>` blockquote is the model's native markup**: vast amounts of markdown conversation corpora make "per-line > prefix" naturally signal "these are someone else's words"; the boundary is clear and hard to confuse with the body;
2. **The `[Quoting Coach]` header supplies source semantics**: a blockquote alone does not say who said it; a single header line states it comes from Coach's earlier reply, removing attribution ambiguity (aligned with the shared idea behind Codex's `# Selected text:` and assistant-ui's `[Referring to: …]`); a `#` heading is deliberately not used as the header — Batch 7's normalization whitelist strips heading markers, so `#` only adds downstream confusion risk;
3. **Plain text ⇒ zero migration holds**: the sidecar's user content is just a plain string (`CoachThreadMessageOut.content: string`; `createAgentRun` takes a string, then `slice(0, 12_000)` and stores it in JSONL), so any format persists to disk and replays history losslessly, with no need to touch the contract, type generation or read chain. A metadata/citation structured route would require changing the sidecar contract + frontend type generation + session-repo reads, violating the zero-migration premise; ruled out;
4. **Frontend builder and parser share the same constants** (`QUOTE_HEADER`, etc.); `composeQuotedContent` and `parseQuotedContent` are locked down with round-trip unit tests, eliminating build/parse drift.

Length budget (mandatory): the sidecar **silently** applies `slice(0, 12_000)` to content, cutting from the tail — with quotes prepended, overly long content loses the **tail of the body**, a hidden content loss. Recommend each quote ≤ 2000 characters (reject over-length with a prompt), and validate before sending that total quotes + body ≤ ~11000; over the limit, notify the user explicitly rather than relying on the sidecar's silent tail truncation.

### 3.5 Echoing sent messages

- Data side zero cost: JSONL stores the assembled string, and history GET returns it verbatim.
- Rendering side: user bubbles currently render `{message.content}` directly as plain text (`white-space: pre-wrap`); the assembled string will look plain but be complete (exactly the auditability Codex lacks and that was filed as a bug).
- Recommendation: run `parseQuotedContent(content)` before rendering a user bubble — if the prefix matches, render the quote part with quote-block visuals (indented vertical bar, small text) and the body normally; if not (legacy messages/edited chip text), render as-is for backward compatibility. Visuals share style classes with the in-composer quote blocks.

---

## 4. File-Level Change List

| File | Action | Content |
|---|---|---|
| `webapp/frontend/lib/quote.ts` | New | Pure logic module (no React dependency, tested directly with node:test): `QUOTE_HEADER` and other constants, `snapshotQuote(raw)` validation and clamping, `composeQuotedContent({quotes,text})`, `parseQuotedContent(content)` round-trip, an injectable-DOM-probe version of `evaluateSelection` |
| `webapp/frontend/lib/composer.test.ts` | Extend | Draft persistence envelope v2 compatible read/write cases (if the persist option of open question C is adopted) |
| `webapp/frontend/components/task6/CoachPanel.tsx` | Modify | ① quotes state + SelectionToolbar local component (fixed positioning); ② mouseup/selectionchange effect on the messagesRef container; ③ add `data-streaming` to the streaming partial article; ④ composeQuotedContent integration and budget notify at the `sendText` entry; ⑤ clear quotes in the success branch; ⑥ echo-parsing branch for user bubbles; ⑦ composer quote-block list rendering (reusing IconButton/IconClose) |
| `webapp/frontend/components/task6/task6.css` | Extend | `.task6-quote-block` (vertical bar `border-inline-start` + source label + small pre-wrap text body), `.task6-selection-toolbar` (reusing the send-menu visual recipe). For red-line compliance see the last note before §5 risks |
| `webapp/frontend/tests/quote-composer-contract.test.ts` | New | Source-assertion contract (style modeled on `coach-composer-orchestration.test.ts`, see §5) |
| `webapp/frontend/e2e/*.spec.ts` | Optional extension | Playwright selection smoke test (Chromium Selection API is reliable; desktop-matrix already has multi-engine infrastructure to reuse) |

Files that need no changes: `lib/api.ts` (content is still a single string parameter), all sidecar code (agent-runs/turn/session-repo zero changes), `types.ts` (no contract change), Batch 7's `CoachMessageText.tsx`/`rich-text.ts` (selection detection anchors only on the `article[data-role]` container and does not depend on its internal output; holds both before and after Batch 7 lands).

---

## 5. Testing Strategy

Directly apply the repository's current two-layer testing paradigm:

1. **Pure logic → `lib/*.test.ts` (node:test, no React)**
   - `composeQuotedContent` ⇄ `parseQuotedContent` round-trip (including multiple quotes, rejecting empty body, escaping safety for `\n`/`>` characters inside quotes — if the original quote text itself contains line-leading `>`, it will break the block structure, so compose must defend against it: either strip line-leading `>` per line or switch to a whole-block wrapper; let tests expose this first;
   - `snapshotQuote`: trim, reject empty, 2000-character clamp;
   - Total budget validation function;
   - Draft envelope v2 read/write compatible with legacy strings.
2. **Wiring contract → `tests/quote-composer-contract.test.ts` (source assertions, modeled on the coach-composer-orchestration / task6-source style)**
   - CoachPanel indeed consumes `composeQuotedContent` before `sendText` and before the `sendingRef` set logic;
   - The streaming partial article has `data-streaming`, and the selection effect only accepts non-streaming assistant articles;
   - Quote blocks render in the slot above the textarea, and the delete button calls the corresponding remove;
   - The success branch clears both draft and quotes; the failure branch keeps quotes;
   - SelectionToolbar close paths are complete (scroll/Esc/outside click).
3. **CSS red lines covered automatically**: new classes naturally fall within the existing scan scope, so no new red-line tests are needed, but confirm they are not triggered — task6.css forbids hex/rgb/hsl literals and `grid-template-rows`; the six parity tokens (including `--shadow-menu`) may only be defined in theme.css, and the component layer may only consume them via var(). Use `var(--outline-variant)` or `var(--divider-strong)` for the quote block's vertical bar color, the `var(--surface-container)` family for background, and `var(--shadow-menu)` for shadow if needed (task6.css currently prefers shadow:none/outlines; whether to introduce a real shadow is for Diandian to decide).
4. **e2e (optional)**: one Chromium smoke test — mock streaming reply → select text → click Quote → assert quote block in composer → send → assert the optimistic user bubble and the createCoachAgentRun payload contain the serialized quote.

---

## 6. Risks and Unknowns

1. **Tauri/WKWebView Selection quirks (macOS main runtime)**: WebKit's `selectionchange` fires at different times than Chromium (there is a reported history of behavioral differences in long-press, double-click word selection and cross-node selection); `Range.getClientRects` may return an empty collection at collapsed boundaries. Mitigation: use `mouseup` for primary detection (the selection is stable by then), with selectionchange only handling dismissal cleanup; the vertical-bar quote block does not depend on Range rects (only one boundingRect call). The desktop app has a fixed viewport with no pinch-zoom, so visualViewport drift risk is low.
2. **Selections spanning `@time` link buttons**: the `<button class="task6-time-link">` inside assistant paragraphs is an inline interactive element; `toString()` concatenation for selections spanning it may differ in whitespace between WebKit and Blink; the result only affects punctuation spacing in the quote text and does not break functionality, but there should be an e2e/manual checkpoint.
3. **Batch 7 work wait point**: the wiring of `turn.ts` (normalize whitelist rewrite), `rich-text.ts` (new restricted parser) and `CoachMessageText.tsx` is still uncommitted in the working tree. This plan is orthogonal to it (selection anchors only on the container, not internal structure), but **implementation should be scheduled after Batch 7 is merged**, to avoid conflicting concurrent edits to the same set of files.
4. **Sidecar silent truncation**: `createAgentRun`'s `content.trim().slice(0, 12_000)` cuts from the tail; combined with prepended quotes, it silently swallows the body's tail — pre-send budget validation is upgraded from "nice to have" to mandatory (§3.4).
5. **Original quote text containing markdown-semantic characters**: if a quote itself contains line-leading `>`, table pipes, `**`, etc., the assembled result is still harmless on the model side (the model understands well enough), but it affects the echo-parsing accuracy of §3.5 — parseQuotedContent should only accept the fixed leading shape `[Quoting Coach]\n> …` and treat everything else as body, preferring conservative false negatives.
6. **Semantic degradation for chips / edit-and-resend** (§2.4, open question B): quote blocks are unlocked into plain text on those two paths. A full fix is a large change; recommend accepting it for the MVP and documenting it.
7. **Quote-only send** (open question A): whether sending is allowed when the draft is empty and only quote blocks exist needs sign-off; recommend forbidding it.
8. **Whether quotes are persisted** (open question C): recommend envelope v2 persistence; the minimal non-persisting option is also viable, at the cost of losing quotes on refresh.
9. **Shadow usage preference**: none of task6.css's existing overlay family (send-menu/mention-menu/unread-prompt) uses real shadows (unread-prompt explicitly sets `box-shadow: none`). Whether SelectionToolbar makes an exception with `var(--shadow-menu)` is a minor visual-consistency decision, left to Diandian.

### External References Index

- Codex desktop selected-context not echoed back bug: <https://github.com/openai/codex/issues/22670>
- Codex desktop per-selection follow-up request: <https://github.com/openai/codex/issues/22677>
- claude-code quote UI feature request (multi-segment quoting request): <https://github.com/anthropics/claude-code/issues/26716>; right-click reply request: <https://github.com/anthropics/claude-code/issues/58691>
- assistant-ui quoting guide (floating Quote button / setQuote / three backend injection forms): <https://www.assistant-ui.com/docs/guides/quoting>
- ChatGPT web quote feature discussions (no keyboard shortcut, missing in the MacOS app): <https://community.openai.com/t/quote-feature-from-highlighted-text-keyboard-shortcut/1129453>, <https://community.openai.com/t/quoting-feature-in-macos-app/763816>
- Cursor Add-to-Chat discussion and complaints about chip-ification: <https://forum.cursor.com/t/automatically-add-the-selected-text-lines-as-context-in-the-ai-chat/16705>, <https://www.reddit.com/r/cursor/comments/1hj6qxm/>
