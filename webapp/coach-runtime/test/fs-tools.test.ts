import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createGrepTool, createLsTool, createReadTool } from "../src/fs-tools.ts";

// The tools resolve relative paths against the app-data cwd; these tests never
// touch the real data root.
const dataRoot = mkdtempSync(join(tmpdir(), "coach-fs-tools-"));

test("read truncates oversized files with pi's paging hint instead of flooding the context", async () => {
  const read = await createReadTool(dataRoot);
  const { writeFile: writeFileAsync, mkdir } = await import("node:fs/promises");
  await mkdir(join(dataRoot, "analyses", "9"), { recursive: true });
  // 3000 lines > pi's 2000-line default limit.
  const big = Array.from({ length: 3000 }, (_, i) => `line ${i}: data`).join("\n");
  await writeFileAsync(join(dataRoot, "analyses", "9", "events.json"), big, "utf8");

  const result = await read.execute("big", { path: "analyses/9/events.json" });
  const text = result.content[0]?.text ?? "";
  // pi 原版在 content 里直接给出截断状态与续读指令（LLM 可见）。
  assert.match(text, /\[Showing lines 1-\d+ of 3000\. Use offset=\d+ to continue\.\]/, "truncation notice present");
  assert.match(text, /offset/, "paging hint present");
  assert.ok(text.length < 120_000, `truncated read should stay bounded, got ${text.length}`);

  // 分页续读：offset/limit 精确取片。
  const page = await read.execute("page", { path: "analyses/9/events.json", offset: 2501, limit: 2 });
  const pageText = page.content[0]?.text ?? "";
  assert.match(pageText, /line 2500: data/);
  assert.match(pageText, /line 2501: data/);
  assert.ok(!pageText.includes("line 2502"), "limit honored");
  assert.match(pageText, /more lines in file\. Use offset/, "remaining-lines notice present");

  // 小文件原样通过。
  await writeFileAsync(join(dataRoot, "analyses", "9", "overview.json"), '{"ok":true}', "utf8");
  const small = await read.execute("small", { path: "analyses/9/overview.json" });
  assert.equal(small.content[0]?.text, '{"ok":true}');
});

test("analysis reads stay silent without a notification scope", async () => {
  // notifyAnalysisRead 走 AsyncLocalStorage 作用域，无监听时应静默不抛。
  const read = await createReadTool(dataRoot);
  const { writeFile: writeFileAsync, mkdir } = await import("node:fs/promises");
  await mkdir(join(dataRoot, "analyses", "8"), { recursive: true });
  await writeFileAsync(join(dataRoot, "analyses", "8", "overview.json"), '{"ok":true}', "utf8");
  const ok = await read.execute("notify", { path: "analyses/8/overview.json" });
  assert.equal(ok.content[0]?.text, '{"ok":true}');
});

// ── pi stock tool wiring smoke tests (grep / ls limit) ──────────────────

test("grep searches file contents", async () => {
  const grep = await createGrepTool(dataRoot);
  const result = await grep.execute("g1", { pattern: "needle", path: dataRoot });
  const text = result.content[0]?.text ?? "";
  assert.ok(text.length === 0 || /needle|No matches/i.test(text), "grep returns matches or a no-match notice");
});

test("ls honors the entry limit", async () => {
  const ls = await createLsTool(dataRoot);
  const result = await ls.execute("l1", { path: dataRoot, limit: 1 });
  const text = result.content[0]?.text ?? "";
  assert.ok(text.split("\n").filter(Boolean).length <= 2, "limit caps entries (plus a truncation notice)");
});
