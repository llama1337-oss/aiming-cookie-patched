# Video Pane Review Experience Upgrade Brief

> **Status: design signed off (confirmed item by item by Diandian on 2026-08-27), awaiting dispatch authorization.** Section 3 D1–D7 are all signed off; P2 has been rewritten per the "time-segment button" approach (the original AB three-state design is deprecated and kept collapsed as a historical reference). This document does not change any existing contract in PRD/ARCHITECTURE/frontend-uiux-design. Industry references come from read-only research (Frame.io, Vimeo Review, Loom, YouTube, the media-chrome/Vidstack/videojs-markers plugin ecosystem, Kinovea/mpv/VLC, the OBS replay mental model); the original research text is authoritative for evidence.

## 1. Current-State Diagnosis (baseline: `webapp/frontend/components/task5/VideoView.tsx`)

Existing capabilities: play/pause, volume + mute, fullscreen, **fixed ±5 second** fast-forward/rewind (`step()`), **two-step 1×/0.5×** speed, and a timeline with progress fill + drag bar.

Four core gaps (against the shooting-recording review scenario):

| # | Gap | Consequence |
|---|------|------|
| 1 | No frame-level stepping (±5s jumps are too coarse) | Cannot closely read the crosshair trajectory before and after firing |
| 2 | Speed has only two steps and no 0.25× | Slow-motion detailed explanation is unusable |
| 3 | Zero markers on the timeline | Kill/death/flick/commentary events are invisible; the timeline is just a ruler |
| 4 | No AB loop (the product already has the "signal clip" concept but the player does not support it) | Commentary cannot repeatedly show a given segment |
| 5 | Chat @51.5s jump keeps playing, no arrival feedback | The user has no time to clearly see the evidence frame |

Other structural facts: `CoachVideoPane.tsx` is only a title/loading shell; `presentationCache` already shares analysis presentation data between the pane and message cards, making it a candidate data source for event markers.

## 2. Layered Plan

### P0 Close-Reading Trio (small but solid)

1. **Frame-by-frame stepping**: the `,/.` keys and buttons step by the current video frame rate (33ms@30fps, derived from the video element's actual fps or using a 33ms constant), Shift doubles for coarse adjustment; replaces the current ±5s of ⏮⏭ (kept as long-press or a separate jump).
2. **Three-step speed cycle**: 0.25× → 0.5× → 1× → back to 0.25×; the button explicitly shows the current step label; switching applies to `playbackRate` immediately.
3. **Pause on @time arrival + arrival feedback + display format upgrade (signed off by Diandian on 2026-08-27)**: when seeking from a chat time link, call `video.pause()`, and the playhead does a one-time highlight pulse (compliant form: `box-shadow: 0 0 0 4px var(--ring)` — ring is a whitelisted token in the shadow contract; under reduced-motion, a single static highlight). Manually dragging the progress bar does not change playback state. **Display format**: in-message time markers no longer show the raw `@51.5s`; the render layer formats them as timecodes — single point `@51.5s`→`00:51.5`, range `@38.2-43.7s`→`00:38–00:43`; the existing `task6-time-link` semantic color is kept; click behavior is unchanged (jump + pause). Done in the render layer = JSONL raw text untouched, zero migration for historical messages. The regex is extended to support the range pattern; whether Coach outputs ranges is loosely allowed by the prompt, not enforced (the authoritative source for range data is on the analysis side; see P2 time-segment buttons).

### P1 Events on the Timeline

- The marker data contract aligns with the `videojs-markers` tuple convention: `{ timeMs, type, label }`; type maps to semantic color tokens: kill→`--event-kill`, miss/death→`--event-miss`, correction→`--event-corrective`, peak/flick→`--event-peak`.
- Rendering: an absolutely positioned 2px vertical-bar layer (position per the P2 stack diagram), **color + shape dual channel** (one of vertical bar/triangle/diamond, to be refined) so color-blind users can still distinguish them;
- Hover shows a label tooltip; click = seek and pause on the anchor frame;
- Cluster aggregation (spacing <4px merged into a cluster pin with a count badge) is listed as an optional follow-up.

### P2 Signal Clip Looping — Time-Segment Button Approach (signed off by Diandian on 2026-08-27, replacing the original AB three-state design below)

> The original approach (mpv-style [ ] three-state point setting, a separate loop button, three entry paths) was **deprecated in full** after Diandian's review, because: the state machine is complex and fault-prone, and manual point setting is not self-explanatory to ordinary users. The original text is kept at the end of this section for historical reference only.

**Entry and form**: time segments mentioned in Coach analysis (signal windows, with start/end milliseconds from analysis data — the authoritative data source is presentationCache, not dependent on model text output) are rendered as a row of **time-segment buttons**, placed in the existing blank space at the bottom of the video playback area. Button label "00:38–00:43 Flick" (mm:ss range + short type word), laid out horizontally with horizontal scrolling if they don't fit; no aggregation/grouping for now.

**Interaction (signed off by Diandian)**:
- Pressing a button = start loop playback from that segment's start;
- Pressing the same button again = exit the loop and continue normal playback from the current position;
- Dragging the progress bar / toggling pause/play / clicking another time-segment button (= switching the loop target) also exits or switches the current loop; **changing speed does not exit** — slow motion is the companion of loop observation, so switching speed during a loop keeps the loop;
- No separate "Loop A–B" button, no keyboard point setting (`[` `]` deferred until real users request it); Esc to exit can be an optional shortcut, not the main path.

**Loop-active visuals**: ① the active button is highlighted and serves as its own status light; ② a semi-transparent band is laid over that segment on the progress bar (reusing a transparent version of `--event-peak`, no new token) + handles at both ends + an always-visible timecode in the band's center; ③ the "A" label and manual point-setting UI from the original design are removed.

**Speed linkage**: when a loop is active, 0.25×/0.5×/1× quick toggles float out beside the button group, sharing the same source as global speed (the same `playbackRate`); no second speed logic.

**In-chat @time links (separation of responsibilities, signed off by Diandian)**: only time jump + pause on arrival, **no loop triggering**; the existing function of opening the video pane is kept. The only entry for loop observation is the time-segment buttons at the bottom of the video — two intents, "jump to take a look" and "watch closely repeatedly", get two entries.

<details>
<summary>Original AB three-state design (deprecated, historical reference)</summary>

**One-key three-state syntax** (mpv/Kinovea convention): first trigger sets point A (vertical line + A label) → second sets point B and immediately starts looping → third clears. Zero confirmation dialogs throughout; Esc exits at any time.

**DOM layering** (bottom to top, band inserted between progress and playhead):

```
timelineTrack → timelineProgress → ★band(new) → ★markers(P1,new) → timelineCursor(z6) → timelineInput(z7)
```

Positioning copies the progress convention (`left:10px` + percentage); `start%=A÷duration×100`, width likewise.

**Content shown in the three states**:

| State | What appears on screen |
|------|----------|
| Point A only | 2px vertical line @A + 12px small label "A" |
| Loop active | ① semi-transparent band body (`--event-peak` at ~22% opacity, slightly taller than the track); ② 2px solid handles at both ends always lit; ③ always-visible timecode in the band's center `00:48.2 – 00:53.9` (0.1 second precision, always visible); ④ small source label such as "Flick window · analysis:12" |
| Cleared | Entire DOM group removed |

**Supporting elements**: a pill button on the right of the play bar `↻ Loop A–B · Esc to exit` — status light / undo entry / shortcut teaching in one; click to clear.

**Behavior details**: inside `onTimeUpdate`, `t>=B → seek(A)` while keeping the current playbackRate; entering a loop does not press play on the user's behalf; Esc is listened to globally but not hijacked when an input box is focused; entering while paused means a paused loop; when reached directly from an evidence chip, extend the `initialTimeMs` parameter convention with an optional range parameter (passed in once, then managed internally).

</details>

## 3. Decision Points (all signed off by Diandian on 2026-08-27)

| # | Decision | Sign-off result |
|---|------|----------|
| D1 | Whether @time jumps auto-pause | **Yes** ("take you to see the evidence" semantics); manual dragging unaffected; chat links only jump, never loop |
| D2 | Loop entry form | **Time-segment buttons at the bottom of the video (the only loop entry)**; chat @time links jump only; no keyboard point setting; the original "three paths coexisting" is deprecated |
| D3 | Aggregation and thumbnail preview | **Not for now**; schedule once real-machine use reveals pain |
| D4 | Band color | **Reuse a transparent version of `--event-peak`**, no new token |
| D5 (new) | Set of actions that exit a loop | Press the same button again; drag the progress bar; pause/play; click another segment = switch target; **changing speed does not exit** |
| D6 (new) | Relationship between speed and loop | When a loop is active, 0.25×/0.5×/1× quick toggles float out beside the buttons, sharing the same source as global speed |
| D7 (new) | @time display format | Render layer formats as timecode (single point→`00:51.5`, range→`00:38–00:43`), keeps the existing semantic color, zero historical migration |

## 4. Pre-Implementation Checks

1. Whether `AnalysisWorkspacePresentation` carries an event list and its field names (completeness of type/label/timeMs); anything missing is filled via a read-model projection, without changing the underlying contract.
2. Verify the existing data shape of "signal window" evidence (start/end milliseconds, associated analysis id) against the band initialization mapping.
3. Before implementation, first run the design-system-contract / task6-source baselines and confirm the style-scan scope (the list of files where the hex ban and grid-template-rows ban apply) before making changes, to avoid tripping contract tests.
4. When fixing sizing details along the way (alignment drift at extreme percentages under the ±10px track padding), the hit area of the drag input layer must not be broken.

## 5. Draft Acceptance Criteria (seeds for refinement)

- [ ] `,/.` frame-by-frame stepping and Shift coarse adjustment work; buttons are presented in sync
- [ ] The three speed tiers cycle, and switching tiers during a loop takes effect immediately and persists until exiting
- [ ] Chat @time renders as a timecode (`00:51.5` / `00:38–00:43`) with semantic color preserved; click → the video pane opens and pauses on the target frame, with one-time feedback on the playhead; consecutive clicks on different timecodes update correctly; **does not trigger looping**
- [ ] The timeline shows markers of all types; hover shows a label; clicking pauses at the marker
- [ ] Time-range buttons at the bottom of the video: press to loop, press again to exit, dragging the progress bar/pausing or playing exits, clicking another range switches the target, changing speed during a loop does not exit; while looping, the progress-bar color band + timecode are visible
- [ ] When a loop is active, the 0.25×/0.5×/1× quick switches work and share the same source as the global speed control
- [ ] Under prefers-reduced-motion, all newly added animations are disabled and states remain distinguishable (at least via shape/text)
- [ ] Source-assertion tests for each of the items above go into the corresponding files under tests/

## 6. Reference Sources (excerpt)

Frame.io comment pins/range comments (seek-and-pause, range handles); Loom's bidirectional linking and lessons on source highlighting; YouTube's chapter-gap method (an approach for preventing overlap of dense markers); videojs-markers `{time,duration,class,label}` + prev/next data contract; Vidstack TimeSlider's keyStep/shiftKeyMultiplier multiplier formula; mpv `[` `]`/`,` `.` and the three-state ab-loop; Kinovea's workspace boundary + slow-motion tier layout conventions; the "single-hotkey instant replay" mental model of NVIDIA/OBS replay.
