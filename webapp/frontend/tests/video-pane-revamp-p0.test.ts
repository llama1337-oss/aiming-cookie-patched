import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import { formatTimecode, formatTimecodeRange } from "../lib/rich-text";

// Behavior lock for the video pane review upgrade P0 close-reading trio.
// Spec source: docs/video-pane-revamp-brief.md §2 P0 (D1/D7 decided).

const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  // Normalize line endings to LF before asserting. Why: multi-line regexes below (e.g. frameStepRef and
  // fpsSampledRef on two consecutive lines) match on `\n`, but sources checked out on Windows are CRLF (\r\n);
  // the extra \r makes correct code consistently fail falsely on Windows (a known pitfall since 2026-08-29,
  // fixed 2026-09-06). After normalizing, this file's assertions pass with either line ending.
  const raw = await readFile(path.join(root, relativePath), "utf8");
  return raw.replace(/\r\n/g, "\n");
}

test("P0.1 frame stepping: ,/. keys plus buttons step by inferred fps with 33ms fallback", async () => {
  const video = await source("components/task5/VideoView.tsx");
  // Fallback frame length constant 33ms (≈30fps); Shift doubles for coarse steps; buttons and keyboard share the same stepFrame.
  assert.match(video, /const FRAME_STEP_FALLBACK_MS = 33/);
  assert.match(video, /const FRAME_COARSE_FACTOR = 2;/);
  assert.match(video, /const stepFrame = \(direction: number, coarse: boolean\)/);
  assert.match(video, /stepFrameRef\.current\(event\.key === "," \? -1 : 1, event\.shiftKey\)/);
  // Since batch 3 (i18n), aria copy uses dictionary keys (analysis.video.stepBackAria / stepForwardAria).
  assert.match(video, /aria-label=\{t\("analysis\.video\.stepBackAria"\)\}/);
  assert.match(video, /aria-label=\{t\("analysis\.video\.stepForwardAria"\)\}/);
  // Frame rate estimation: the HTML standard does not expose fps, so estimate via getVideoPlaybackQuality deltas;
  // do not fabricate while paused or when the window is too short; reset to fallback on source change.
  assert.match(video, /getVideoPlaybackQuality/);
  assert.match(video, /totalVideoFrames - base\.totalVideoFrames/);
  assert.match(video, /if \(!video\.paused && elapsed >= 300 && frames > 0\)/);
  assert.match(video, /frameStepRef\.current = FRAME_STEP_FALLBACK_MS;\n\s+fpsSampledRef\.current = false;/);
});

test("P0.1 keyboard stepping and J/L seeking avoid text entry and conflicting controls", async () => {
  const video = await source("components/task5/VideoView.tsx");
  // Listeners exist only while this component is mounted (it only renders inside the video pane) and are removed on unmount.
  assert.match(video, /document\.addEventListener\("keydown", onKeyDown\)/);
  assert.match(video, /document\.removeEventListener\("keydown", onKeyDown\)/);
  assert.doesNotMatch(video, /window\.addEventListener\("keydown"/);
  // Do not steal keys when the composer or any text input is focused; IME guard follows repo convention.
  assert.match(video, /target\.isContentEditable/);
  assert.match(video, /\(tag === "INPUT" && \(target as HTMLInputElement\)\.type !== "range"\)/);
  assert.match(video, /event\.isComposing \|\| event\.keyCode === 229/);
  assert.match(video, /playbackShortcutDirection\(event\.key\)/);
  assert.match(video, /if \(direction === null \|\| !isPlaying\) return;/);
  assert.match(video, /seek\(\(video\.currentTime \* 1000\) \+ direction \* PLAYBACK_SHORTCUT_STEP_MS\)/);
  assert.match(video, /styles\.seekShortcutHint/);
  assert.match(video, /\|\| tag === "TEXTAREA"[\s\S]*?\|\| tag === "SELECT"[\s\S]*?\|\| target\.isContentEditable/);
  assert.match(video, /getClientRects\(\)\.length === 0/);
});

test("P0.1 legacy +/-5s jumps survive only as button long-press, not as the primary step", async () => {
  const video = await source("components/task5/VideoView.tsx");
  // Long-press ±5s auto-repeat + delay threshold; the old fixed ±5s direct button onClick is gone.
  assert.match(video, /const LONG_STEP_MS = 5000;/);
  assert.match(video, /beginHoldJump\(-1\)/);
  assert.match(video, /beginHoldJump\(1\)/);
  assert.match(video, /HOLD_REPEAT_MS\)/);
});

test("P0.2 speed control cycles 0.25x -> 0.5x -> 1x and applies playbackRate immediately", async () => {
  const video = await source("components/task5/VideoView.tsx");
  assert.match(video, /const SPEED_STEPS = \[0\.25, 0\.5, 1\];/);
  assert.match(video, /SPEED_STEPS\[\(index \+ 1\) % SPEED_STEPS\.length\]/);
  // Since batch 3 (i18n), speed copy uses dictionary keys (speedAria full-sentence interpolation / speedTitle).
  assert.match(video, /aria-label=\{t\("analysis\.video\.speedAria", \{ speed \}\)\}/);
  assert.match(video, /t\("analysis\.video\.speedTitle"\)/);
  // Switching applies immediately and restores on source change: the existing playbackRate side effect is kept.
  assert.match(video, /video\.playbackRate = speed/);
});

test("P0.3 chat @time starts two seconds early, plays the video, and pulses the playhead once", async () => {
  const video = await source("components/task5/VideoView.tsx");
  const pane = await source("components/task7/CoachVideoPane.tsx");
  const css = await source("components/task5/task5.module.css");
  // Explicit seek-intent signal chain: AppShell increments a sequence number on each click, and the pane passes it to the player —
  // repeated clicks on the same timecode also count as a new intent, not relying on initialTimeMs changing.
  const shell = await source("components/task3/AppShell.tsx");
  assert.match(shell, /setVideoTarget\(\{ analysisRef, seq: \(videoSeqRef\.current \+= 1\), timeMs \}\)/);
  assert.match(pane, /jumpSeqRef\.current = Math\.max\(jumpSeqRef\.current \+ 1, jumpSeq\);/);
  assert.match(pane, /setJumpTarget\(initialTimeMs === undefined \? null : \{ seq: jumpSeqRef\.current, ms: initialTimeMs \}\)/);
  assert.match(pane, /jumpTarget=\{jumpTarget\}/);
  // Coach @time seeks two seconds earlier and plays; ms=0 is the normal open entry and does not seek.
  assert.match(video, /COACH_TIMEPOINT_PREROLL_MS/);
  assert.match(
    video,
    /if \(!jumpTarget\) return;[\s\S]*?coachTimepointPlaybackStartMs\(jumpTarget\.ms, mediaDurationMs\);[\s\S]*?video\.currentTime = startMs \/ 1000;[\s\S]*?if \(video\.paused\) void video\.play\(\);/,
  );
  // One-shot highlight pulse: contract-compliant form = full shadow token var(--ring);
  // key replay makes consecutive clicks retrigger; under reduced-motion, animation is off and only a static highlight shows once.
  assert.match(video, /data-arrive=\{arriveActive \? "true" : undefined\}/);
  assert.match(video, /key=\{`cursor-\$\{arriveSeq\}`\}/);
  assert.match(
    css,
    /\.timelineCursor\[data-arrive="true"\]\s*\{[^}]*box-shadow:\s*var\(--ring\);[^}]*animation:\s*timelineCursorArrive var\(--duration-surface\) var\(--ease-out\) 2;/,
  );
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\.timelineCursor\[data-arrive="true"\]\s*\{\s*animation:\s*none;/);
  // keyframes animate only opacity (finite two beats, non-looping); no raw colors, no looping animation.
  const keyframes = css.slice(css.indexOf("@keyframes timelineCursorArrive"));
  assert.match(
    keyframes,
    /timelineCursorArrive \{\s*0% \{[\s\S]*opacity: 1;[\s\S]*50% \{[\s\S]*opacity: 0\.4;[\s\S]*100% \{[\s\S]*opacity: 1;/,
  );
  assert.doesNotMatch(keyframes, /infinite/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}|rgb\(|hsl\(/);
});

test("P0.3/D7 message time markers render as timecodes while keeping task6-time-link colors", async () => {
  const renderer = await source("components/task7/CoachMessageText.tsx");
  // Parsing and formatting consolidated into lib/rich-text (one regex for point/range).
  assert.match(renderer, /parseTimeSegments/);
  assert.match(renderer, /from "@\/lib\/rich-text"/);
  assert.doesNotMatch(renderer, /TIME_POINT_PATTERN/);
  // Chip display text is the formatted timecode; the raw @51.5s is no longer exposed.
  assert.match(renderer, /\{chip\.label\}/);
  // Click behavior unchanged: seek + pause; ranges seek to the start. Both existing semantic color classes are kept.
  assert.match(renderer, /function chipTargetMs\(chip: TimeChip\): number/);
  assert.match(renderer, /chip\.kind === "range" \? chip\.startMs : chip\.timeMs/);
  assert.match(renderer, /className="task6-time-link"/);
  assert.match(renderer, /task6-time-link task6-time-link--static/);

  // Spot-check formatting behavior (deep assertions live in lib/rich-text unit tests).
  assert.equal(formatTimecode(51.5), "00:51.5");
  assert.equal(formatTimecode(3671.2), "1:01:11");
  assert.equal(formatTimecodeRange(38.2, 43.7), "00:38–00:43");
});
