import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

import { createStreamingParser } from "@openuidev/react-lang";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CoachPresentationText } from "../components/task7/CoachPresentationText";
import { parseRichText } from "../lib/rich-text";
import { coachOpenUILibrary, OPENUI_BLOCKLIST } from "../lib/openui/library";
import {
  COACH_OPENUI_LIBRARY_ID,
  COACH_OPENUI_LIBRARY_VERSION,
  MAX_OPENUI_CHARTS,
  MAX_OPENUI_SEGMENT_BYTES,
  asCoachPresentation,
  canUseOpenUIActions,
  countOpenUICharts,
  createCoachUiAction,
  deriveOpenUIRenderState,
  generationStatusFromMessage,
  generationStatusFromRunStatus,
  isStalePresentation,
  looksLikeOpenUIDSL,
  mergeCoachPartialSnapshot,
  openUISegmentBudgetIssue,
  presentationFromText,
  splitOpenUISegments,
  toAssistantMessageFromEvent,
  type CoachPresentationCause,
} from "../lib/openui/presentation";

const frontendRoot = new URL("../", import.meta.url);
const fixturePath = new URL(
  "../../coach-runtime/test/fixtures/presentation/split-fixtures.json",
  import.meta.url,
);

type Fixture = {
  name: string;
  input: string;
  generation_status: "streaming" | "completed" | "stopped" | "interrupted" | "failed";
  expected_segments:
    | { kind: "text"; text: string }[]
    | Array<
        { kind: "text"; text: string } | { kind: "openui"; source: string }
      >;
};

async function readFixtures(): Promise<Fixture[]> {
  return JSON.parse(await readFile(fixturePath, "utf8")).fixtures as Fixture[];
}

async function source(file: string): Promise<string> {
  return readFile(new URL(file, frontendRoot), "utf8");
}

function draftShape(drafts: ReturnType<typeof splitOpenUISegments>) {
  return drafts.map((draft) =>
    draft.kind === "text"
      ? { kind: "text" as const, text: draft.text }
      : { kind: "openui" as const, source: draft.source },
  );
}

test("Splitter produces expected_segments verbatim for all 10 frozen fixtures", async () => {
  const fixtures = await readFixtures();
  assert.equal(fixtures.length, 10);
  for (const fixture of fixtures) {
    assert.deepEqual(
      draftShape(splitOpenUISegments(fixture.input)),
      fixture.expected_segments,
      `${fixture.name} split does not match the frozen fixture`,
    );
  }
});

test("text segments go to restricted rich-text parsing; openui segments go to the same Renderer library", async () => {
  const fixtures = await readFixtures();
  const schema = coachOpenUILibrary.toJSONSchema();
  for (const fixture of fixtures) {
    const presentation = presentationFromText(fixture.input, {
      messageId: fixture.name,
      generationStatus: fixture.generation_status,
    });
    assert.equal(presentation.segments.length, fixture.expected_segments.length);
    for (const [index, expected] of fixture.expected_segments.entries()) {
      const segment = presentation.segments[index]!;
      assert.equal(segment.kind, expected.kind);
      if (segment.kind === "text" && expected.kind === "text") {
        assert.equal(segment.text, expected.text);
        const nodes = parseRichText(segment.text);
        if (segment.text.trim()) {
          assert.ok(nodes.length > 0, `${fixture.name} text segments should produce rich-text nodes`);
        }
        continue;
      }
      if (segment.kind === "openui" && expected.kind === "openui") {
        assert.equal(segment.source, expected.source);
        assert.equal(segment.library_id, COACH_OPENUI_LIBRARY_ID);
        assert.equal(segment.library_version, COACH_OPENUI_LIBRARY_VERSION);
        // Uses the same library schema as Renderer: a valid section must parse a root.
        const parsed = createStreamingParser(schema, coachOpenUILibrary.root).set(
          segment.source,
          fixture.generation_status !== "streaming",
        );
        assert.ok(parsed?.root, `${fixture.name} openui segment did not parse a root`);
        if (fixture.generation_status === "completed") {
          assert.deepEqual(parsed?.meta.errors ?? [], [], `${fixture.name} should have no parse errors`);
        }
      }
    }
  }
});

test("SSR smoke: valid openui segments render to real DOM; text segments are kept and raw DSL is not shown", async () => {
  const fixtures = await readFixtures();
  const render = (fixture: Fixture): string =>
    renderToStaticMarkup(
      createElement(CoachPresentationText, {
        presentation: presentationFromText(fixture.input, {
          messageId: fixture.name,
          generationStatus: fixture.generation_status,
        }),
      }),
    );

  const prose = render(fixtures.find((fixture) => fixture.name === "prose-plus-one-chart")!);
  assert.match(prose, /coach-openui-root/);
  assert.match(prose, /openui-card/);
  assert.match(prose, /openui-bar-chart/);
  assert.match(prose, /firing too early accounted for nearly half of the mistakes/);
  assert.match(prose, /So the next step is to practice just one thing/);
  assert.doesNotMatch(prose, /root = Card/);
  assert.doesNotMatch(prose, /```openui-lang/);

  const plain = render(fixtures.find((fixture) => fixture.name === "plain-text-only")!);
  assert.doesNotMatch(plain, /coach-openui-root/);
  assert.match(plain, /[Rr]eplay/);

  const streaming = render(
    fixtures.find((fixture) => fixture.name === "streaming-unclosed-fence")!,
  );
  assert.match(streaming, /coach-openui-root/);
  assert.doesNotMatch(streaming, /root = Card/);
  assert.doesNotMatch(streaming, /```openui-lang/);
});

test("SSR smoke: malicious HTML in DSL strings is escaped as text; no script/img/iframe generated", async () => {
  const fixtures = await readFixtures();
  const hostile = fixtures.find((fixture) => fixture.name === "dsl-with-hostile-chars")!;
  const html = renderToStaticMarkup(
    createElement(CoachPresentationText, {
      presentation: presentationFromText(hostile.input, { messageId: hostile.name }),
    }),
  );
  assert.match(html, /Convention reminder/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script[\s>]/i);
  assert.doesNotMatch(html, /<iframe[\s>]/i);
  assert.doesNotMatch(html, /<img[\s>]/i);
  assert.doesNotMatch(html, /root = Card/);
});

test("SSR failure display: budget/unsupported library shows cause copy and no DSL", () => {
  const longSource = `root = Stack([])\n${"x".repeat(MAX_OPENUI_SEGMENT_BYTES + 1)}`;
  const budget = renderToStaticMarkup(
    createElement(CoachPresentationText, {
      presentation: {
        schema_version: "coach_presentation.v1",
        message_id: "budget",
        run_id: null,
        revision: 1,
        generation_status: "completed",
        segments: [
          {
            id: "seg:0",
            kind: "openui",
            library_id: COACH_OPENUI_LIBRARY_ID,
            library_version: COACH_OPENUI_LIBRARY_VERSION,
            source: longSource,
          },
        ],
      },
    }),
  );
  assert.match(budget, /The chart exceeded the display budget/);
  assert.doesNotMatch(budget, /root = Stack/);
  assert.doesNotMatch(budget, /x{100}/);

  const unsupported = renderToStaticMarkup(
    createElement(CoachPresentationText, {
      presentation: {
        schema_version: "coach_presentation.v1",
        message_id: "unsupported",
        run_id: null,
        revision: 1,
        generation_status: "completed",
        segments: [
          {
            id: "seg:0",
            kind: "openui",
            library_id: "other-library",
            library_version: "9.9.9",
            source: 'root = Card([t])\nt = TextContent("hi")',
          },
        ],
      },
    }),
  );
  assert.match(unsupported, /chart version is not supported/);
  assert.doesNotMatch(unsupported, /root = Card/);
});

test("No raw DSL shown when sidecar budget falls back to text", () => {
  assert.equal(looksLikeOpenUIDSL('root = Stack([])\nt = TextContent("hi")'), true);
  assert.equal(looksLikeOpenUIDSL('Stack([TextContent("hi")])'), true);
  assert.equal(looksLikeOpenUIDSL("Good hit rate this run, root = Stack([]) is just an example"), false);
  const presentation = {
    schema_version: "coach_presentation.v1" as const,
    message_id: "budget-text",
    run_id: null,
    revision: 1,
    generation_status: "completed" as const,
    cause: "budget_exceeded" as const,
    segments: [
      {
        id: "seg:0",
        kind: "text" as const,
        text: 'root = Stack([])\nt = TextContent("hi")',
      },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(CoachPresentationText, { presentation }),
  );
  assert.match(html, /The chart exceeded the display budget/);
  assert.doesNotMatch(html, /root = Stack/);
  assert.doesNotMatch(html, /TextContent/);

  const leaked = renderToStaticMarkup(
    createElement(CoachPresentationText, {
      presentation: { ...presentation, cause: undefined },
    }),
  );
  assert.match(leaked, /The chart cannot be displayed/);
  assert.doesNotMatch(leaked, /root = Stack/);
});

test("2nd openui section in a single reply is rejected by budget (not silently shown)", () => {
  const segment = (id: string) => ({
    id,
    kind: "openui" as const,
    library_id: COACH_OPENUI_LIBRARY_ID,
    library_version: COACH_OPENUI_LIBRARY_VERSION,
    source: 'root = Card([t])\nt = TextContent("hi")',
  });
  const html = renderToStaticMarkup(
    createElement(CoachPresentationText, {
      presentation: {
        schema_version: "coach_presentation.v1",
        message_id: "two-openui",
        run_id: null,
        revision: 1,
        generation_status: "completed",
        segments: [segment("seg:0"), segment("seg:1")],
      },
    }),
  );
  assert.equal(html.match(/openui-card-card/g)?.length, 1);
  assert.match(html, /The chart exceeded the display budget/);
});

test("SSR smoke: @ToAssistant button renders disabled while streaming", async () => {
  const source = [
    "root = Card([btn])",
    'btn = Button("Keep looking", @ToAssistant("Keep looking"))',
  ].join("\n");
  const html = renderToStaticMarkup(
    createElement(CoachPresentationText, {
      presentation: {
        schema_version: "coach_presentation.v1",
        message_id: "streaming-button",
        run_id: "run:test",
        revision: 1,
        generation_status: "streaming",
        segments: [
          {
            id: "seg:0",
            kind: "openui",
            library_id: COACH_OPENUI_LIBRARY_ID,
            library_version: COACH_OPENUI_LIBRARY_VERSION,
            source,
          },
        ],
      },
    }),
  );
  assert.match(html, /Keep looking/);
  assert.match(html, /<button[^>]*disabled/);
});

test("Half-finished openui fence mid-stream is held back; fence markers do not leak into text", () => {
  assert.deepEqual(draftShape(splitOpenUISegments("Look at this set\n```openui-la")), [
    { kind: "text", text: "Look at this set\n" },
  ]);
  assert.deepEqual(draftShape(splitOpenUISegments("Look at this set\n```openui-lang")), [
    { kind: "text", text: "Look at this set\n" },
  ]);
  assert.deepEqual(draftShape(splitOpenUISegments("Look at this set\n```")), [
    { kind: "text", text: "Look at this set\n" },
  ]);
});

test("plain text passes through verbatim and produces only paragraph nodes (spaces/punctuation untouched)", async () => {
  const fixtures = await readFixtures();
  const plain = fixtures.find((fixture) => fixture.name === "plain-text-only")!;
  const drafts = splitOpenUISegments(plain.input);
  assert.equal(drafts.length, 1);
  const nodes = parseRichText(plain.input);
  assert.ok(nodes.length > 0);
  assert.ok(nodes.every((node) => node.kind === "paragraph"));
  const joined = nodes
    .map((node) =>
      node.kind === "paragraph" ? node.segments.map((segment) => segment.text).join("") : "",
    )
    .join("\n\n");
  assert.equal(joined, plain.input);
});

test("Component blocklist: only MarkDownRenderer is banned; the base library is fully allowed", () => {
  for (const banned of OPENUI_BLOCKLIST) {
    assert.equal(
      coachOpenUILibrary.components[banned],
      undefined,
      `${banned} must not enter the coach library (arbitrary HTML/script red line)`,
    );
  }
  // Spot-check that key families are all present: all charts, tables, form inputs, images, actions, layout
  for (const required of [
    "BarChart",
    "LineChart",
    "PieChart",
    "ScatterChart",
    "ScatterSeries",
    "Point",
    "AreaChart",
    "RadarChart",
    "Table",
    "Image",
    "ImageGallery",
    "Form",
    "Input",
    "DatePicker",
    "Tabs",
    "Accordion",
    "Steps",
    "Modal",
    "Card",
    "Stack",
    "Series",
    "Button",
    "IconButton",
  ]) {
    assert.ok(coachOpenUILibrary.components[required], `${required} should be in the full library`);
  }
  // Action red line kept: Query/Mutation are not components (rejected at statement level by hasForbiddenCalls)
  assert.equal(coachOpenUILibrary.root, "Stack");
});

test("Unknown component/no root/component throw/oversized DSL/unsupported library each map to a distinct cause", () => {
  const base = {
    generationStatus: "completed" as const,
    libraryId: COACH_OPENUI_LIBRARY_ID,
    libraryVersion: COACH_OPENUI_LIBRARY_VERSION,
    source: "root = Card([chart])",
    hasParsed: true,
  };
  const cases: Array<{
    name: string;
    input: Parameters<typeof deriveOpenUIRenderState>[0];
    state: string;
    cause?: CoachPresentationCause;
  }> = [
    {
      name: "unknown component (root still present, valid content kept)",
      input: { ...base, rootPresent: true, parseErrors: [{ code: "unknown-component" }] },
      state: "degraded",
      cause: "unknown_component",
    },
    {
      name: "unknown component (root dropped)",
      input: { ...base, rootPresent: false, parseErrors: [{ code: "unknown-component" }] },
      state: "failed",
      cause: "unknown_component",
    },
    {
      name: "No root",
      input: { ...base, rootPresent: false, parseErrors: [{ code: "no-root" }] },
      state: "failed",
      cause: "parse_error",
    },
    {
      name: "Parse failure",
      input: { ...base, rootPresent: false, parseErrors: [{ code: "parse-failed" }] },
      state: "failed",
      cause: "parse_error",
    },
    {
      name: "Component render throws (partial content kept)",
      input: { ...base, rootPresent: true, renderErrors: [{ code: "render-error" }] },
      state: "degraded",
      cause: "render_error",
    },
    {
      name: "Oversized DSL",
      input: { ...base, source: "x".repeat(MAX_OPENUI_SEGMENT_BYTES + 1), rootPresent: true },
      state: "failed",
      cause: "budget_exceeded",
    },
    {
      name: "Chart count over budget",
      input: {
        ...base,
        source: "BarChart(a,[s])\nBarChart(b,[s])\nLineChart(c,[s])",
        rootPresent: true,
      },
      state: "failed",
      cause: "budget_exceeded",
    },
    {
      name: "Unsupported library",
      input: { ...base, libraryId: "other", rootPresent: true },
      state: "failed",
      cause: "unsupported_library",
    },
    {
      name: "Query/Mutation are outside first-cut capabilities; rejected on sight",
      input: { ...base, rootPresent: true, hasForbiddenCalls: true },
      state: "failed",
      cause: "parse_error",
    },
    {
      name: "Transient errors mid-stream do not show failure",
      input: { ...base, generationStatus: "streaming", rootPresent: false, parseErrors: [{ code: "missing-required" }] },
      state: "rendering",
    },
    {
      name: "No false failure before the first frame parses",
      input: { ...base, hasParsed: false, rootPresent: false },
      state: "rendering",
    },
    {
      name: "User stopped with partial content kept",
      input: { ...base, generationStatus: "stopped", rootPresent: true },
      state: "degraded",
      cause: "stopped",
    },
    {
      name: "User stopped with no usable content",
      input: { ...base, generationStatus: "stopped", rootPresent: false },
      state: "failed",
      cause: "stopped",
    },
    {
      name: "Interrupted by app restart",
      input: { ...base, generationStatus: "interrupted", rootPresent: true },
      state: "degraded",
      cause: "process_interrupted",
    },
    {
      name: "Generation failed with no usable content",
      input: { ...base, generationStatus: "failed", rootPresent: false },
      state: "failed",
    },
    {
      name: "Fully valid",
      input: { ...base, rootPresent: true },
      state: "ready",
    },
  ];

  for (const item of cases) {
    const derived = deriveOpenUIRenderState(item.input);
    assert.equal(derived.state, item.state, item.name);
    assert.equal(derived.cause, item.cause, item.name);
  }
});

test("Failure display component has a per-block error boundary; failure branch does not render DSL", async () => {
  const component = await source("components/task7/CoachPresentationText.tsx");
  assert.match(component, /class OpenUISegmentBoundary extends Component/);
  assert.match(component, /static getDerivedStateFromError/);
  assert.match(component, /componentDidCatch/);
  assert.match(component, /<OpenUISegmentBoundary/);
  assert.match(component, /resetKey=\{segment\.source\}/);
  // The failure branch must return before <Renderer> and only show the notice copy.
  assert.match(
    component,
    /if \(state === "failed"\) \{\s*return <div className="coach-openui-root">\{failureNotice\}<\/div>;\s*\}/,
  );
  assert.match(component, /data-cause=/);
  assert.doesNotMatch(component, /dangerouslySetInnerHTML/);
});

test("Query/Mutation are parser built-in calls; the presentation layer must reject them explicitly rather than silently execute", () => {
  const schema = coachOpenUILibrary.toJSONSchema();
  const query = createStreamingParser(schema, coachOpenUILibrary.root).set(
    'root = Stack([q])\nq = Query("evil", {}, {rows: []})',
    true,
  );
  const mutation = createStreamingParser(schema, coachOpenUILibrary.root).set(
    'root = Stack([m])\nm = Mutation("evil", {})',
    true,
  );
  assert.ok((query?.queryStatements.length ?? 0) > 0);
  assert.ok((mutation?.mutationStatements.length ?? 0) > 0);
  const derived = deriveOpenUIRenderState({
    generationStatus: "completed",
    libraryId: COACH_OPENUI_LIBRARY_ID,
    libraryVersion: COACH_OPENUI_LIBRARY_VERSION,
    source: 'root = Stack([q])\nq = Query("evil", {}, {rows: []})',
    hasParsed: true,
    rootPresent: true,
    hasForbiddenCalls: (query?.queryStatements.length ?? 0) > 0,
  });
  assert.equal(derived.state, "failed");
  assert.equal(derived.cause, "parse_error");
});

test("Budget and chart counts enforced at contract thresholds", () => {
  assert.equal(openUISegmentBudgetIssue("x".repeat(MAX_OPENUI_SEGMENT_BYTES)), null);
  assert.equal(
    openUISegmentBudgetIssue("x".repeat(MAX_OPENUI_SEGMENT_BYTES + 1)),
    "budget_exceeded",
  );
  assert.equal(
    countOpenUICharts("BarChart(a, [s])\nLineChart(b, [s])"),
    2,
  );
  assert.equal(MAX_OPENUI_CHARTS, 2);
  assert.equal(
    openUISegmentBudgetIssue("BarChart(a,[s])\nBarChart(b,[s])\nLineChart(c,[s])"),
    "budget_exceeded",
  );
});

test("@ToAssistant builds coach_ui_action.v1; all other actions are rejected", () => {
  const action = createCoachUiAction({
    messageId: 42,
    segmentId: "seg:1",
    message: "Keep looking at this set",
  });
  assert.equal(action.schema_version, "coach_ui_action.v1");
  assert.equal(action.kind, "to_assistant");
  assert.equal(action.message_id, 42);
  assert.equal(action.segment_id, "seg:1");
  assert.equal(action.message, "Keep looking at this set");
  assert.ok(action.interaction_id.length > 0);
  assert.notEqual(
    createCoachUiAction({ messageId: 42, segmentId: "seg:1", message: "x" }).interaction_id,
    action.interaction_id,
  );

  assert.equal(
    toAssistantMessageFromEvent({
      type: "continue_conversation",
      humanFriendlyMessage: "  Continue  ",
    }),
    "Continue",
  );
  assert.equal(
    toAssistantMessageFromEvent({ type: "open_url", humanFriendlyMessage: "Open" }),
    null,
  );
  assert.equal(
    toAssistantMessageFromEvent({ type: "custom_action", humanFriendlyMessage: "Run" }),
    null,
  );
  assert.equal(
    toAssistantMessageFromEvent({ type: "continue_conversation", humanFriendlyMessage: "   " }),
    null,
  );
});

test("Action permissions: only completed + ready is enabled; streaming/fallback/interrupted/failed are all disabled", () => {
  assert.equal(canUseOpenUIActions("completed", "ready"), true);
  assert.equal(canUseOpenUIActions("completed", "degraded"), false);
  assert.equal(canUseOpenUIActions("completed", "failed"), false);
  assert.equal(canUseOpenUIActions("streaming", "rendering"), false);
  assert.equal(canUseOpenUIActions("stopped", "degraded"), false);
  assert.equal(canUseOpenUIActions("interrupted", "degraded"), false);
  assert.equal(canUseOpenUIActions("failed", "failed"), false);
});

test("Button fires only on user click; disabled when streaming/fallback; history replay does not auto-execute", async () => {
  const library = await source("lib/openui/library.tsx");
  assert.match(library, /const disabled = isStreaming \|\| !actionsEnabled \|\| !actionAllowed \|\| !isCoachUiActionMessage\(actionMessage\);/);
  assert.match(library, /plan\.steps\[0\]\?\.type === ACTION_STEPS\.ToAssistant/);
  assert.match(library, /disabled=\{disabled\}/);
  assert.match(library, /onClick=\{\(\) => \{/);
  assert.match(library, /if \(disabled\) return;/);
  assert.match(library, /triggerAction\(label, undefined, props\.action as ActionPlan \| undefined\)/);
  assert.match(library, /CoachOpenUIActionsEnabledContext/);
  assert.match(library, /createContext\(false\)/);
  assert.match(library, /steps\.ToAssistant\.ref\.optional\(\)/);

  const component = await source("components/task7/CoachPresentationText.tsx");
  assert.match(component, /onAction=\{handleAction\}/);
  assert.match(component, /isStreaming=\{generationStatus === "streaming"\}/);
  // Actions may only reach onAction via click events; never auto-invoked in effects/on mount.
  const effectBodies = [...component.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\}, \[/g)].map(
    (match) => match[1]!,
  );
  assert.ok(effectBodies.length > 0);
  assert.ok(effectBodies.every((body) => !body.includes("onToAssistant")));
});

test("sidecar projection runtime validation: valid snapshots accepted, legacy/malformed snapshots fall back", () => {
  const valid = presentationFromText("hi", { messageId: 1, generationStatus: "streaming" });
  assert.deepEqual(asCoachPresentation(valid), valid);
  assert.equal(asCoachPresentation(null), null);
  assert.equal(asCoachPresentation({}), null);
  assert.equal(asCoachPresentation({ ...valid, schema_version: "coach_presentation.v0" }), null);
  assert.equal(asCoachPresentation({ ...valid, revision: "1" }), null);
  assert.equal(asCoachPresentation({ ...valid, segments: [{ id: "s", kind: "image" }] }), null);
  assert.equal(
    asCoachPresentation({
      ...valid,
      segments: [{ id: "s", kind: "openui", source: "root = Stack([])" }],
    }),
    null,
  );
  assert.deepEqual(
    asCoachPresentation({
      ...valid,
      segments: [
        {
          id: "s",
          kind: "openui",
          library_id: COACH_OPENUI_LIBRARY_ID,
          library_version: COACH_OPENUI_LIBRARY_VERSION,
          source: "root = Stack([])",
        },
      ],
    })?.segments,
    [
      {
        id: "s",
        kind: "openui",
        library_id: COACH_OPENUI_LIBRARY_ID,
        library_version: COACH_OPENUI_LIBRARY_VERSION,
        source: "root = Stack([])",
      },
    ],
  );
});

test("SSE partial accepts chart snapshots, rejects stale revisions and frames from other runs", () => {
  const current = { run_ref: "coach-run:1", partial_text: null };
  const projection = presentationFromText("```openui-lang\nroot = Stack([])\n```", {
    runId: current.run_ref, revision: 3, generationStatus: "streaming",
  });
  const next = mergeCoachPartialSnapshot(current, { text: "", presentation: projection });
  assert.equal(next.partial_text, "");
  assert.equal(next.partial_presentation, projection);
  assert.equal(projection.segments[0]?.kind, "openui");
  assert.equal(mergeCoachPartialSnapshot(next, {
    text: "stale", presentation: { ...projection, revision: 2 },
  }), next);
  assert.equal(mergeCoachPartialSnapshot(next, {
    text: "wrong", presentation: { ...projection, run_id: "coach-run:2" },
  }), next);
  assert.deepEqual(mergeCoachPartialSnapshot(next, { text: "legacy", presentation: {} }), {
    ...next, partial_text: "legacy",
  });
});

test("Monotonic revision: old snapshots do not overwrite newer state", () => {
  const newer = presentationFromText("text", { messageId: 1, revision: 3 });
  const older = presentationFromText("old", { messageId: 1, revision: 2 });
  assert.equal(isStalePresentation(newer, older), true);
  assert.equal(isStalePresentation(older, newer), false);
  const otherMessage = presentationFromText("old", { messageId: 2, revision: 1 });
  assert.equal(isStalePresentation(newer, otherMessage), false);
});

test("Generation state mapping: run state and history message flags are interpreted separately", () => {
  assert.equal(generationStatusFromRunStatus("queued"), "streaming");
  assert.equal(generationStatusFromRunStatus("running"), "streaming");
  assert.equal(generationStatusFromRunStatus("succeeded"), "completed");
  assert.equal(generationStatusFromRunStatus("stopped"), "stopped");
  assert.equal(generationStatusFromRunStatus("failed"), "failed");
  assert.equal(generationStatusFromMessage({}), "completed");
  assert.equal(generationStatusFromMessage({ stopped: true }), "stopped");
  assert.equal(generationStatusFromMessage({ interrupted: true, stopped: true }), "interrupted");
});

test("Single instance in dependency tree: only one copy each of react and @openuidev/react-lang", async () => {
  const nodeRequire = createRequire(import.meta.url);
  const uiEntry = nodeRequire.resolve("@openuidev/react-ui");
  const uiDir = path.dirname(uiEntry);
  const appReact = nodeRequire.resolve("react");
  const appReactLang = nodeRequire.resolve("@openuidev/react-lang");
  assert.equal(
    nodeRequire.resolve("react", { paths: [uiDir] }),
    appReact,
    "react-ui must resolve to the same react instance as the host",
  );
  assert.equal(
    nodeRequire.resolve("@openuidev/react-lang", { paths: [uiDir] }),
    appReactLang,
    "react-ui must resolve to the same react-lang instance as the host",
  );
  assert.equal(
    (nodeRequire("react/package.json") as { version: string }).version,
    "19.2.7",
  );
  const reactLangPackage = JSON.parse(
    await readFile(path.resolve(path.dirname(appReactLang), "..", "package.json"), "utf8"),
  ) as { version: string };
  assert.equal(reactLangPackage.version, "1.0.2");
});

test("library identity and budget constants match sidecar frozen values (single-source guard)", async () => {
  const sidecarTypes = await readFile(
    new URL("../../coach-runtime/src/presentation/types.ts", import.meta.url),
    "utf8",
  );
  assert.match(sidecarTypes, /COACH_OPENUI_LIBRARY_ID = "coach-openui"/);
  assert.match(sidecarTypes, /COACH_OPENUI_LIBRARY_VERSION = "1\.1\.0"/);
  assert.match(sidecarTypes, /MAX_OPENUI_SEGMENT_BYTES = 64 \* 1024/);
  assert.match(sidecarTypes, /OPENUI_FENCE_LANG = "openui-lang"/);
  assert.equal(COACH_OPENUI_LIBRARY_ID, "coach-openui");
  assert.equal(COACH_OPENUI_LIBRARY_VERSION, "1.1.0");
});

test("Theme mapping covers key --openui-* tokens and hooks into layered CSS", async () => {
  const theme = await source("lib/openui/openui-theme.css");
  for (const token of [
    "--openui-background",
    "--openui-foreground",
    "--openui-text-neutral-primary",
    "--openui-text-neutral-secondary",
    "--openui-text-neutral-tertiary",
    "--openui-border-default",
    "--openui-interactive-accent-default",
  ]) {
    assert.match(theme, new RegExp(`${token}:`));
  }
  assert.match(theme, /var\(--on-surface/);
  assert.match(theme, /var\(--background/);
  const layout = await source("app/layout.tsx");
  assert.match(layout, /@openuidev\/react-ui\/layered\/styles\/index\.css/);
  assert.match(layout, /lib\/openui\/openui-theme\.css/);
});

test("Safe adaptation: TextContent/Callout do not go through react-ui MarkDownRenderer; no HTML injection", async () => {
  const library = await source("lib/openui/library.tsx");
  assert.doesNotMatch(library, /react-ui\/genui-lib\/MarkDownRenderer/);
  assert.doesNotMatch(library, /components\/MarkDownRenderer/);
  assert.match(library, /<CoachMessageText text=\{/);
  assert.match(library, /props: baseTextContent\.props/);
  assert.match(library, /props: baseCallout\.props/);
  assert.doesNotMatch(library, /dangerouslySetInnerHTML/);
});
