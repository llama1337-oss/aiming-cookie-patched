import assert from "node:assert/strict";
import { test } from "node:test";
import { StrictMode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import { CoachPresentationText } from "../components/task7/CoachPresentationText";
import { presentationFromText, type CoachGenerationStatus } from "../lib/openui/presentation";
import { readFrontendLog, resetFrontendLog } from "../lib/frontend-log";
import { openUIDiagnosticLine } from "../lib/openui/diagnostics";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function reply(source: string, generationStatus: CoachGenerationStatus = "completed", revision = 1) {
  return presentationFromText(`Walkthrough\n\`\`\`openui-lang\n${source}\n\`\`\``, {
    messageId: 42,
    generationStatus,
    revision,
  });
}

const validSource = 'root = Stack([c, buttons])\nc = Card([TextContent("Actual chart card")])\nbuttons = Buttons([Button("Keep watching", @ToAssistant("Keep watching"))])';

test("Parse results after mount and streaming updates are not cleared by the parent effect; buttons are enabled once complete", async () => {
  let renderer!: ReactTestRenderer;
  const actions: unknown[] = [];
  const onToAssistant = (action: unknown) => { actions.push(action); };
  await act(async () => {
    renderer = create(<CoachPresentationText presentation={reply(validSource, "streaming")} onToAssistant={onToAssistant} />);
  });
  assert.equal(renderer.root.findAllByType("button").length, 1);
  assert.ok(renderer.root.findAllByType("button").every((button) => button.props.disabled));

  await act(async () => {
    renderer.update(<CoachPresentationText presentation={reply(`${validSource}\n`, "streaming", 2)} onToAssistant={onToAssistant} />);
  });
  await act(async () => {
    renderer.update(<CoachPresentationText presentation={reply(`${validSource}\n`, "completed", 3)} onToAssistant={onToAssistant} />);
  });
  const root = renderer.root.findByProps({ className: "coach-openui-root" });
  assert.equal(root.props["data-openui-state"], "ready");
  const button = renderer.root.findByType("button");
  assert.equal(button.props.disabled, false);
  assert.equal(actions.length, 0);
  await act(async () => button.props.onClick());
  assert.equal(actions.length, 1);
  assert.equal((actions[0] as { message: string }).message, "Keep watching");
  await act(async () => renderer.unmount());
});

test("a reply with two timestamps opens each mounted analysis video", () => {
  const opened: Array<{ analysisRef: string; timeMs: number }> = [];
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <StrictMode>
        <CoachPresentationText
          analysisRef="analysis:999"
          analysisRefsByAnchor={["analysis:101", "analysis:202"]}
          onOpenVideo={(analysisRef, timeMs = 0) => opened.push({ analysisRef, timeMs })}
          text={"- Review @10s\n  - Compare @24s"}
        />
      </StrictMode>,
    );
  });
  const links = renderer.root.findAll((node) => node.type === "button" && node.props.className === "task6-time-link");
  assert.equal(links.length, 2);
  act(() => links.forEach((link) => link.props.onClick()));
  assert.deepEqual(opened, [
    { analysisRef: "analysis:101", timeMs: 10_000 },
    { analysisRef: "analysis:202", timeMs: 24_000 },
  ]);
  act(() => renderer.unmount());
});

test("A real failure with no root never stays stuck in rendering; a later new revision can recover", async () => {
  resetFrontendLog();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<CoachPresentationText presentation={reply('Stack([TextContent("No entry point")])')} />);
  });
  assert.equal(renderer.root.findByProps({ className: "coach-openui-notice" }).props["data-cause"], "parse_error");
  const failures = readFrontendLog().filter((entry) => entry.source === "openui.presentation");
  assert.ok(failures.length >= 1);
  const diagnostic = JSON.parse(failures.at(-1)!.message);
  assert.equal(diagnostic.message_id, 42);
  assert.equal(diagnostic.cause, "parse_error");
  assert.ok(diagnostic.codes.includes("no-root"));
  assert.doesNotMatch(failures.at(-1)!.message, /No entry point|TextContent|Stack\(/);
  const count = failures.length;
  await act(async () => renderer.update(<CoachPresentationText presentation={reply('Stack([TextContent("No entry point")])')} />));
  assert.equal(readFrontendLog().filter((entry) => entry.source === "openui.presentation").length, count);
  await act(async () => {
    renderer.update(<CoachPresentationText presentation={reply(validSource, "completed", 2)} />);
  });
  assert.equal(renderer.root.findByProps({ className: "coach-openui-root" }).props["data-openui-state"], "ready");
  await act(async () => renderer.unmount());
});

test("Caller terminal state overrides the old streaming snapshot; an interruption does not masquerade as a parse error", async () => {
  let renderer!: ReactTestRenderer;
  const snapshot = reply(validSource, "streaming");
  await act(async () => {
    renderer = create(<CoachPresentationText presentation={snapshot} generationStatus="failed" onToAssistant={() => undefined} />);
  });
  assert.equal(renderer.root.findByProps({ className: "coach-openui-root" }).props["data-openui-state"], "degraded");
  assert.equal(renderer.root.findByType("button").props.disabled, true);
  const log = JSON.parse(readFrontendLog().at(-1)!.message);
  assert.equal(log.generation_status, "failed");
  assert.equal(log.stage, "generation");
  await act(async () => renderer.unmount());
});

test("History follow-ups are disabled while another turn is running, and over-long actions send no request", async () => {
  let renderer!: ReactTestRenderer;
  const actions: unknown[] = [];
  const onToAssistant = (action: unknown) => { actions.push(action); };
  await act(async () => {
    renderer = create(<CoachPresentationText presentation={reply(validSource)} actionsDisabled onToAssistant={onToAssistant} />);
  });
  assert.equal(renderer.root.findByType("button").props.disabled, true);
  await act(async () => renderer.root.findByType("button").props.onClick());
  assert.equal(actions.length, 0);
  const longSource = `root = Stack([Button("Continue", @ToAssistant("${"x".repeat(2001)}"))])`;
  await act(async () => renderer.update(<CoachPresentationText presentation={reply(longSource, "completed", 2)} onToAssistant={onToAssistant} />));
  assert.equal(renderer.root.findByType("button").props.disabled, true);
  await act(async () => renderer.root.findByType("button").props.onClick());
  assert.equal(actions.length, 0);
  await act(async () => renderer.unmount());
});

test("Diagnostics record only location fields and error codes, never copying source code or exception content", () => {
  const line = openUIDiagnosticLine({
    conversation_id: 182, message_id: 10, run_id: "run:test", segment_id: "seg:1",
    revision: 2, generation_status: "completed", state: "failed", cause: "render_error",
    errors: [{ code: "render-error", message: "sk-secret-jwt-and-private-content" }, { code: "private-value" }],
  });
  const data = JSON.parse(line);
  assert.deepEqual(data.codes, ["render-error", "unknown-error"]);
  assert.equal(data.stage, "render");
  assert.doesNotMatch(line, /sk-secret|jwt-and-private|private-value/);
});
