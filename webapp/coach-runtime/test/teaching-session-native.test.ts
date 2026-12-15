import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Set DATA_ROOT before importing modules that call getDataRoot() (which caches).
const dataRoot = mkdtempSync(join(tmpdir(), "coach-teaching-"));
process.env.DATA_ROOT = dataRoot;

import { executeNativeWrite } from "../src/product-commands-write.ts";

function resetSession(): void {
  mkdirSync(join(dataRoot, "teaching"), { recursive: true });
  rmSync(join(dataRoot, "teaching", "session.json"), { force: true });
}

function readSession(): Record<string, any> {
  return JSON.parse(readFileSync(join(dataRoot, "teaching", "session.json"), "utf-8"));
}

function update(updates: Record<string, unknown>, owner = "owner-a") {
  return executeNativeWrite("teaching_session.update", { updates }, owner);
}

const FULL_LOOP = [
  "intake", "hypothesize", "teach", "await_teach_back", "practice_ready",
  "await_execution_confirmation", "retest_ready", "await_retest_confirmation", "revise",
];

test("first teaching_session.update creates teaching/session.json at intake", () => {
  resetSession();
  const result = update({ phase: "intake", lesson: { observation: "When the target slows down, the movement often keeps pushing forward." } });
  assert.equal(result.status, "succeeded");
  const path = join(dataRoot, "teaching", "session.json");
  assert.ok(existsSync(path));
  const session = readSession();
  assert.equal(session.schema_version, "coach_teaching_session.v1");
  assert.equal(session.phase, "intake");
  assert.equal(session.lesson.observation, "When the target slows down, the movement often keeps pushing forward.");
  assert.deepEqual(session.completed_lessons, []);
  assert.equal(session.paused_reason, null);
  assert.ok(typeof session.created_at === "string");
  assert.ok(typeof session.updated_at === "string");
});

test("first teaching_session.update refuses to create in a non-intake phase", () => {
  resetSession();
  const result = update({ phase: "practice_ready" });
  assert.equal(result.status, "failed");
  assert.equal(result.warning_or_error?.code, "invalid_teaching_transition");
  assert.ok(!existsSync(join(dataRoot, "teaching", "session.json")));
});

test("legal loop advances succeed and lesson updates merge", () => {
  resetSession();
  const created = update({ phase: "intake", lesson: { observation: "When the target slows down, the movement often keeps pushing forward." } });
  assert.equal(created.status, "succeeded");

  const hypothesized = update({
    phase: "hypothesize",
    lesson: { hypothesis: "Speed matching may be the thing most worth verifying first right now." },
  });
  assert.equal(hypothesized.status, "succeeded");
  const session = readSession();
  assert.equal(session.phase, "hypothesize");
  assert.equal(session.lesson.observation, "When the target slows down, the movement often keeps pushing forward.");
  assert.equal(session.lesson.hypothesis, "Speed matching may be the thing most worth verifying first right now.");
});

test("illegal phase jumps are rejected with a warning code", () => {
  resetSession();
  update({ phase: "intake" });

  const jump = update({ phase: "practice_ready" });
  assert.equal(jump.status, "failed");
  assert.equal(jump.warning_or_error?.code, "invalid_teaching_transition");

  // The rejected write did not change the session.
  assert.equal(readSession().phase, "intake");

  const restart = update({ phase: "revise" });
  assert.equal(restart.status, "failed");
  assert.equal(restart.warning_or_error?.code, "invalid_teaching_transition");
});

test("unsupported update and lesson fields are rejected", () => {
  resetSession();
  update({ phase: "intake" });

  const extraUpdateField = update({ phase: "teach", unknown: true });
  assert.equal(extraUpdateField.status, "failed");
  assert.equal(extraUpdateField.warning_or_error?.code, "invalid_teaching_session");

  const extraLessonField = update({ lesson: { dose: "3 sets" } });
  assert.equal(extraLessonField.status, "failed");
  assert.equal(extraLessonField.warning_or_error?.code, "invalid_teaching_session");

  const unsafeLessonText = update({ lesson: { cue: "Send me the api_key" } });
  assert.equal(unsafeLessonText.status, "failed");
  assert.equal(unsafeLessonText.warning_or_error?.code, "invalid_teaching_session");

  assert.equal(readSession().phase, "intake");
});

test("pause and resume round-trip paused_reason", () => {
  resetSession();
  update({ phase: "intake" });
  update({ phase: "hypothesize" });

  const paused = update({ phase: "paused", paused_reason: "The user is stopping here for today." });
  assert.equal(paused.status, "succeeded");
  let session = readSession();
  assert.equal(session.phase, "paused");
  assert.equal(session.paused_reason, "The user is stopping here for today.");

  const resumed = update({ phase: "hypothesize", paused_reason: null });
  assert.equal(resumed.status, "succeeded");
  session = readSession();
  assert.equal(session.phase, "hypothesize");
  assert.equal(session.paused_reason, null);
});

test("resuming without an explicit paused_reason clears it", () => {
  resetSession();
  update({ phase: "intake" });
  update({ phase: "paused", paused_reason: "The user is stopping here for today." });

  const resumed = update({ phase: "intake" });
  assert.equal(resumed.status, "succeeded");
  const session = readSession();
  assert.equal(session.phase, "intake");
  assert.equal(session.paused_reason, null);
});

test("returning to intake after revise archives the lesson", () => {
  resetSession();
  update({ phase: "intake", lesson: { observation: "When the target slows down, the movement often keeps pushing forward.", cue: "When you see the target slow down, start slowing your own movement too." } });
  for (let i = 1; i < FULL_LOOP.length; i++) {
    const step = update({ phase: FULL_LOOP[i] });
    assert.equal(step.status, "succeeded", FULL_LOOP[i]);
  }
  assert.equal(readSession().phase, "revise");

  const restarted = update({ phase: "intake" });
  assert.equal(restarted.status, "succeeded");
  const session = readSession();
  assert.equal(session.phase, "intake");
  assert.equal(session.lesson, null);
  assert.equal(session.completed_lessons.length, 1);
  assert.equal(session.completed_lessons[0].phase, "revise");
  assert.equal(session.completed_lessons[0].lesson.cue, "When you see the target slow down, start slowing your own movement too.");
  assert.ok(typeof session.completed_lessons[0].completed_at === "string");
});
