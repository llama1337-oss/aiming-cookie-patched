import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { installProcessGuards } from "../src/process-guards.ts";

test("process guards log unhandled rejections and keep the process alive (P1-12)", () => {
  const lines: string[] = [];
  const handlers: Record<string, (error: unknown) => void> = {};
  let exitCode: number | null = null;
  installProcessGuards({
    writeLog: (line) => lines.push(line),
    register: (signal, handler) => { handlers[signal] = handler; },
    exit: (code) => { exitCode = code; },
  });

  handlers.unhandledRejection!(new Error("floating rejection"));
  // Record rather than swallow: log the cause code + error text; the process stays alive (does not exit).
  assert.match(lines[0]!, /\[process\] unhandledRejection cause=unhandled_rejection/);
  assert.match(lines[0]!, /floating rejection/);
  assert.equal(exitCode, null);
});

test("process guards log uncaught exceptions and then exit(1) (P1-12)", () => {
  const lines: string[] = [];
  const handlers: Record<string, (error: unknown) => void> = {};
  let exitCode: number | null = null;
  installProcessGuards({
    writeLog: (line) => lines.push(line),
    register: (signal, handler) => { handlers[signal] = handler; },
    exit: (code) => { exitCode = code; },
  });

  handlers.uncaughtException!(new Error("unrecoverable state"));
  assert.match(lines[0]!, /\[process\] uncaughtException cause=uncaught_exception/);
  assert.match(lines[0]!, /unrecoverable state/);
  // After uncaughtException the process state cannot be trusted: it must exit after logging.
  assert.equal(exitCode, 1);
});

test("start-sidecar wires the guards before the server starts (P1-12)", async () => {
  const entry = await readFile(path.resolve(import.meta.dirname, "../start-sidecar.ts"), "utf8");
  assert.match(entry, /import \{ installProcessGuards \} from "\.\/src\/process-guards\.ts";/);
  // Guards must be installed before the server starts (covering the early startup window).
  assert.ok(
    entry.indexOf("installProcessGuards()") < entry.indexOf("startSidecarServer({"),
    "installProcessGuards() must run before startSidecarServer",
  );
});
