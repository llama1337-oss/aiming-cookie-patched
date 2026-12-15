import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

// Behavior lock for video pane review revamp P1: events on the timeline axis.
// Spec Source: docs/video-pane-revamp-brief.md §2 P1 + §4 check item 1.

const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath: string): Promise<string> {
  return readFile(path.join(root, relativePath), "utf8");
}

test("P1 marker data contract maps event types to semantic tokens and excludes estimated corrective", async () => {
  const markers = await source("lib/metric-format.ts");
  // Data contract narrowed to { timeMs, type, label }; timeMs = relative_ms ?? time_s×1000,
  // derived on the frontend without changing the underlying contract (brief §4 check item 1).
  assert.match(markers, /export interface TimelineMarker \{/);
  assert.match(markers, /timeMs: number;/);
  assert.match(markers, /type: "kill" \| "miss" \| "peak";/);
  assert.match(markers, /label: string;/);
  assert.match(markers, /event\.relative_ms/);
  assert.match(markers, /Math\.round\(event\.time_s \* 1000\)/);
  // type → semantic color bucket: kill / miss+death share a bucket / peak; corrective is excluded because the backend marks it
  // as a rough estimate (corrective_frame_estimated); all other unknown types fail closed.
  assert.match(markers, /kill: "kill",/);
  assert.match(markers, /miss: "miss",/);
  assert.match(markers, /death: "miss",/);
  assert.match(markers, /peak: "peak",/);
  assert.doesNotMatch(markers, /corrective: "corrective"/);
});

test("P1 marker layer sits between progress and cursor, and its hit layer rides above the range input", async () => {
  const video = await source("components/task5/VideoView.tsx");
  const position = (needle: string) => video.indexOf(needle);
  // DOM stacking order = timelineTrack → timelineProgress → timelineMarkers →
  // timelineCursor → timelineInput; the hit layer floats above the input (z8).
  const order = [
    position("styles.timelineTrack"),
    position("styles.timelineProgress"),
    position("styles.timelineMarkers"),
    position("styles.timelineCursor"),
    position("styles.timelineInput"),
    position("styles.timelineMarkerLayer"),
  ];
  for (const index of order) assert.ok(index >= 0);
  assert.ok(order[0] < order[1] && order[1] < order[2] && order[2] < order[3]);
  assert.ok(order[3] < order[4] && order[4] < order[5]);
  // The visual layer is display-only (does not capture pointer); semantic colors all use --event-* tokens.
  assert.match(video, /className=\{styles\.timelineMarkers\}/);
  const css = await source("components/task5/task5.module.css");
  assert.match(css, /\.timelineMarkers\s*\{[^}]*pointer-events:\s*none;/s);
  assert.doesNotMatch(css, /\.timelineMarker[^L\w][^}]*#[0-9a-fA-F]{3,8}|rgb\(|hsl\(/);
  assert.match(css, /\.timelineMarker\[data-event="kill"\]\s*\{[^}]*background:\s*var\(--event-kill\);/);
  assert.match(css, /\.timelineMarker\[data-event="miss"\]\s*\{[^}]*background:\s*var\(--event-miss\);/);
  assert.match(css, /\.timelineMarker\[data-event="peak"\]\s*\{[^}]*background:\s*var\(--event-peak\);/);
});

test("P1 color plus shape double channel keeps each marker type recognizable without color", async () => {
  const css = await source("components/task5/task5.module.css");
  // Shape semantics: kill = diamond ◆, miss = down triangle ∨, peak = up triangle ▲ (::before clip-path,
  // a second channel besides color; shape mapping matches data-event one-to-one and stays consistent).
  const kill = css.slice(css.indexOf('.timelineMarker[data-event="kill"]'));
  const missStart = css.indexOf('.timelineMarker[data-event="miss"]');
  const peakStart = css.indexOf('.timelineMarker[data-event="peak"]');
  assert.ok(kill.length > 0 && missStart > -1 && peakStart > -1);
  const killBlock = kill.slice(0, missStart);
  const missBlock = kill.slice(kill.indexOf('[data-event="miss"]'), peakStart);
  const peakBlock = kill.slice(kill.indexOf('[data-event="peak"]'));
  assert.match(killBlock, /clip-path:\s*polygon\(50% 0%, 100% 50%, 50% 100%, 0% 50%\)/);
  assert.match(missBlock, /clip-path:\s*polygon\(0% 0%, 100% 0%, 50% 100%\)/);
  assert.match(peakBlock, /clip-path:\s*polygon\(50% 0%, 100% 100%, 0% 100%\)/);
  // Stem width is 2px, matching the brief's “absolutely positioned 2px vertical bar layer”.
  assert.match(css, /\.timelineMarker\s*\{[\s\S]*?width:\s*2px;/);
});

test("P1 hover shows the label tooltip and click seeks then pauses on the anchor frame", async () => {
  const video = await source("components/task5/VideoView.tsx");
  const css = await source("components/task5/task5.module.css");
  // Hover tooltip: hit button carries timecode + label; styling follows the focus/hover show/hide convention.
  assert.match(video, /aria-label=\{tip\}/);
  assert.match(video, /formatRelativeTime\(marker\.timeMs\)\} \$\{marker\.label\}/);
  assert.match(video, /role="tooltip"/);
  assert.match(css, /\.timelineMarkerHit:focus-visible \.markerTip/);
  assert.match(
    css,
    /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.timelineMarkerHit:hover \.markerTip/,
  );
  // Click = seek and pause on the anchor frame (reuses the P0 arrival path: direct seek + pause + arrive pulse).
  assert.match(video, /const seekAndArrive = \(timeMs: number, play = false\) => \{/);
  assert.match(
    video,
    /seekAndArrive[\s\S]*?video\.currentTime = nextMs \/ 1000;[\s\S]*?if \(play\) \{[\s\S]*?if \(video\.paused\) void video\.play\(\);[\s\S]*?\} else if \(!video\.paused\) \{[\s\S]*?video\.pause\(\);[\s\S]*?setArriveSeq\(\(seq\) => seq \+ 1\);/,
  );
  assert.match(video, /onClick=\{\(\) => seekAndArrive\(marker\.timeMs\)\}/);
  assert.doesNotMatch(video, /seekAndArrive[\s\S]{0,200}void video\.play\(\)/);
});

test("P1 reduced motion degrades the marker tooltip to a static fade", async () => {
  const css = await source("components/task5/task5.module.css");
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  // Static fade-in with no displacement: transform stays fixed at the centered anchor, duration drops to the reduce token;
  // markers themselves have no looping animation (no infinite).
  assert.match(reduced, /\.markerTip\s*\{[^}]*transition:\s*opacity var\(--duration-reduced-motion\) var\(--ease-out\);[^}]*transform:\s*translate\(-50%, 0\);/s);
  assert.doesNotMatch(css, /infinite/);
});
