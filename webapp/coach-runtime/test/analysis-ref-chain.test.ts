import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Set DATA_ROOT before importing modules that call getDataRoot() (which caches).
const dataRoot = mkdtempSync(join(tmpdir(), "coach-analysis-ref-"));
process.env.DATA_ROOT = dataRoot;

const { ensureAppDataDirs, getConversationsDir } = await import("../src/app-data.ts");
const {
  createReadTool,
  createLsTool,
  explicitAnalysisRefsFromText,
  subscribeAnalysisReads,
} = await import("../src/fs-tools.ts");
const { ensureSession, readConversationMeta, updateConversationAnalysisIds } = await import("../src/session-repo.ts");
const { getCoachSessionDetail } = await import("../src/sidecar-coach-data.ts");

test.after(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

test("deep reads of analyses/N/ join the discussion list", async () => {
  // The model lectures by reading analyses/N/ with read/ls; those reads must
  // report engagement so “this discussion” and @time links keep their analysis ref.
  // Non-analysis paths stay invisible.
  ensureAppDataDirs();
  const dir = join(dataRoot, "analyses", "1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "overview.json"), "{}", "utf8");
  mkdirSync(join(dataRoot, "conversations"), { recursive: true });
  writeFileSync(join(dataRoot, "conversations", "x.txt"), "hi", "utf8");

  const seen: number[] = [];
  const unsubscribe = subscribeAnalysisReads((id) => seen.push(id));
  try {
    const read = await createReadTool(dataRoot);
    await read.execute("call", { path: "analyses/1/overview.json" });
    await read.execute("call", { path: join(dataRoot, "analyses", "1", "overview.json") });
    await read.execute("call", { path: "conversations/x.txt" });
    const ls = await createLsTool(dataRoot);
    await ls.execute("call", { path: "analyses/1" });
    assert.deepEqual(seen, [1, 1, 1]);
  } finally {
    unsubscribe();
  }
});

test("explicit analysis refs in user text pin the discussion subject", () => {
  assert.deepEqual(
    explicitAnalysisRefsFromText("Please review this analysis: analysis:6, and discuss the main issues and how to improve."),
    [6],
  );
  assert.deepEqual(
    explicitAnalysisRefsFromText("Compare analysis:2 and analysis:2 and analysis:0"),
    [2],
  );
  assert.deepEqual(explicitAnalysisRefsFromText("Today What to practice"), []);
});

test("session meta unions engaged analysis ids", () => {
  ensureAppDataDirs();
  updateConversationAnalysisIds(1, [2]);
  updateConversationAnalysisIds(1, [1, 2]);
  const meta = readConversationMeta(1);
  assert.deepEqual(meta.analysis_session_ids, [1, 2]);
});

test("reference reads stay out of the discussion subject list", async () => {
  // Reference reads (fs deep reads, etc.) only count as engagement and do not go into analysis_refs;
  // subject-level reports (creating an analysis / opening an evidence video) carry subject=true.
  const subjects: number[] = [];
  const engaged: number[] = [];
  const unsubscribe = subscribeAnalysisReads((id, subject) => {
    engaged.push(id);
    if (subject) subjects.push(id);
  });
  try {
    const { reportAnalysisRead } = await import("../src/fs-tools.ts");
    reportAnalysisRead(7);
    reportAnalysisRead(8, true);
    assert.deepEqual(engaged, [7, 8]);
    assert.deepEqual(subjects, [8]);
  } finally {
    unsubscribe();
  }
});

test("user-facing text extraction drops blank narration separators", async () => {
  // Model narration blocks carry their own \n\n head and tail: user-facing concatenation must trim each block, join with single newlines
  // and drop whitespace-only blocks, otherwise the chat bubble shows consecutive blank lines.
  const { extractUserFacingText } = await import("../src/session-repo.ts");
  const content = [
    { type: "text", text: "\n\nLet me check the records for this training run first, then create an analysis.\n\n" },
    { type: "text", text: "\n\n" },
    { type: "text", text: "\n\nThis run has detailed data, so I will create an analysis.\n\n" },
    { type: "thinking", thinking: "invisible" },
  ];
  assert.equal(
    extractUserFacingText(content),
    "Let me check the records for this training run first, then create an analysis.\nThis run has detailed data, so I will create an analysis.",
  );
});

test("analysis mounts keep an attached_at ledger in mount order (1002 mixed-up video fix)", () => {
  ensureAppDataDirs();
  // First mount 103; union semantics unchanged, the ledger records by mount time.
  updateConversationAnalysisIds(77, [103], "2026-10-01T10:00:00.000Z");
  let meta = readConversationMeta(77);
  assert.deepEqual(meta.analysis_session_ids, [103]);
  assert.deepEqual(meta.analysis_refs, [{ id: 103, attached_at: "2026-10-01T10:00:00.000Z" }]);
  // Mount two more in the same turn: ascending by attached_at, ties keep mount order.
  updateConversationAnalysisIds(77, [101, 102], "2026-10-01T11:00:00.000Z");
  meta = readConversationMeta(77);
  assert.deepEqual(meta.analysis_session_ids, [101, 102, 103]);
  assert.deepEqual(meta.analysis_refs, [
    { id: 103, attached_at: "2026-10-01T10:00:00.000Z" },
    { id: 101, attached_at: "2026-10-01T11:00:00.000Z" },
    { id: 102, attached_at: "2026-10-01T11:00:00.000Z" },
  ]);
  // Remounting an old analysis: attached_at refreshes and it moves to the end of the ledger; later follow-ups belong to it.
  updateConversationAnalysisIds(77, [101], "2026-10-01T12:00:00.000Z");
  meta = readConversationMeta(77);
  assert.deepEqual(meta.analysis_session_ids, [101, 102, 103]);
  assert.deepEqual(meta.analysis_refs, [
    { id: 103, attached_at: "2026-10-01T10:00:00.000Z" },
    { id: 102, attached_at: "2026-10-01T11:00:00.000Z" },
    { id: 101, attached_at: "2026-10-01T12:00:00.000Z" },
  ]);
});

test("session detail returns the mount ledger; legacy id-only metas synthesize empty stamps", async () => {
  ensureAppDataDirs();
  // detail carries the mount ledger (ascending by attached_at).
  await ensureSession(78);
  updateConversationAnalysisIds(78, [301], "2026-10-01T10:00:00.000Z");
  updateConversationAnalysisIds(78, [300], "2026-10-01T11:00:00.000Z");
  const detail = await getCoachSessionDetail("test-owner", 78);
  assert.deepEqual(detail.analysis_refs, [
    { id: 301, attached_at: "2026-10-01T10:00:00.000Z" },
    { id: 300, attached_at: "2026-10-01T11:00:00.000Z" },
  ]);
  // Pre-upgrade old meta only has the union list: detail synthesizes refs with empty timestamps, and the frontend falls back to ordinal approximation.
  await ensureSession(79);
  writeFileSync(
    join(getConversationsDir(), "79.meta.json"),
    JSON.stringify({
      id: 79,
      title: null,
      title_source: null,
      status: "active",
      created_at: "2026-09-01T09:00:00.000Z",
      updated_at: "2026-09-01T09:00:00.000Z",
      analysis_session_ids: [201, 202],
    }),
    "utf8",
  );
  const legacyDetail = await getCoachSessionDetail("test-owner", 79);
  assert.deepEqual(legacyDetail.analysis_refs, [
    { id: 201, attached_at: "" },
    { id: 202, attached_at: "" },
  ]);
  assert.deepEqual(legacyDetail.analysis_session_ids, [201, 202]);
  // Remounting in an old session: the ledger first seeds existing ids with empty timestamps; new mounts are appended with real times.
  updateConversationAnalysisIds(79, [203], "2026-10-02T10:00:00.000Z");
  assert.deepEqual(readConversationMeta(79).analysis_refs, [
    { id: 201, attached_at: "" },
    { id: 202, attached_at: "" },
    { id: 203, attached_at: "2026-10-02T10:00:00.000Z" },
  ]);
});
