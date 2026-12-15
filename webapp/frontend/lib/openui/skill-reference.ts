/**
 * Component reference generator for the data-visuals skill.
 *
 * The single source of truth is `coachOpenUILibrary.toSpec()` (the same
 * library schema the frontend Renderer uses). This only does a deterministic Markdown projection; hand-written component signatures are forbidden;
 * `scripts/sync-openui-skill-reference.mjs` writes the generated block back to data-visuals/SKILL.md,
 * and drift is checked verbatim by `tests/openui-skill-reference.test.ts`.
 *
 * We do not use OpenUI's `library.prompt()` directly: it always includes Query/Mutation,
 * @OpenUrl, @Run and other generic action docs this product does not expose, which conflicts with this contract's allowlist.
 */

import type { Library } from "@openuidev/react-lang";

import { COACH_OPENUI_LIBRARY_ID, COACH_OPENUI_LIBRARY_VERSION } from "./presentation";

export const OPENUI_SKILL_REFERENCE_BEGIN =
  "<!-- BEGIN GENERATED: coach-openui component reference (scripts/sync-openui-skill-reference.mjs) -->";
export const OPENUI_SKILL_REFERENCE_END =
  "<!-- END GENERATED: coach-openui component reference -->";

/**
 * Action/tool-layer markers that contract §5.3 forbids in the model guide (after the 1102 switch to a denylist:
 * all components are allowed; what is still forbidden is the action and tool layer — Form/Input/Select/Image and similar components
 * are themselves legal, and their signatures no longer count as violating markers).
 */
export const OPENUI_UNSUPPORTED_PROMPT_TOKENS = [
  "@OpenUrl",
  "@Run",
  "@Set",
  "@Reset",
  "Action([",
  "Query(",
  "Mutation(",
  "$binding",
] as const;

/**
 * Strip the `$binding` slot (not exposed by this product) from schema-generated signatures.
 * Only affects the model guide, not the runtime schema; all other parameters are kept as-is.
 */
export function restrictOpenUIPromptSignature(signature: string): string {
  return signature
    .replace(/\s*,\s*[A-Za-z_$][\w$]*\??:\s*\$binding<[^>]*>/g, "")
    .replace(/\s*[A-Za-z_$][\w$]*\??:\s*\$binding<[^>]*>\s*,?/g, "")
    .replace(/\s*,\s*\)/g, ")")
    .replace(/\s{2,}/g, " ");
}

function assertPromptSafe(text: string): void {
  for (const token of OPENUI_UNSUPPORTED_PROMPT_TOKENS) {
    if (text.includes(token)) {
      throw new Error(`OpenUI skill reference contains unsupported prompt token: ${token}`);
    }
  }
}

type LibrarySpec = ReturnType<Library["toSpec"]>;

function groupedComponents(spec: LibrarySpec): Array<{ name: string; components: string[] }> {
  const seen = new Set<string>();
  const groups = (spec.componentGroups ?? [])
    .map((group) => {
      const components = group.components.filter((name) => {
        if (!spec.components[name] || seen.has(name)) return false;
        seen.add(name);
        return true;
      });
      return { name: group.name, components };
    })
    .filter((group) => group.components.length > 0);
  const remaining = Object.keys(spec.components)
    .filter((name) => !seen.has(name))
    .sort();
  if (remaining.length > 0) groups.push({ name: "Other", components: remaining });
  return groups;
}

/** A complete, directly renderable example; tests parse it with the same library schema. */
function openUISkillExample(root: string): string {
  return `root = ${root}([card, actions])
card = Card([title, metric, chart])
title = CardHeader("Shot results (unit: shots)")
metric = MetricIndicatorInline("760 / 939", "Hits / total shots")
chart = BarChart(["Hit", "Miss"], [Series("Shots", [760, 179])])
actions = Buttons([ask])
ask = Button("Review these 179 misses shot by shot", @ToAssistant("Analyze the cause of each of these 179 misses shot by shot"))`;
}

export function renderOpenUISkillReference(library: Library): string {
  const spec = library.toSpec();
  const root = spec.root ?? "Root";
  const libraryId = spec.id ?? COACH_OPENUI_LIBRARY_ID;

  const sections = groupedComponents(spec).map((group) => {
    const lines = [`### ${group.name}`];
    for (const name of group.components) {
      const component = spec.components[name]!;
      const signature = restrictOpenUIPromptSignature(component.signature);
      lines.push(
        component.description
          ? `- \`${signature}\` — ${component.description}`
          : `- \`${signature}\``,
      );
    }
    return lines.join("\n");
  });

  const block = `${OPENUI_SKILL_REFERENCE_BEGIN}
<!-- Generated from webapp/frontend/lib/openui/library.tsx. Do not hand-edit. -->
Library: \`${libraryId}@${COACH_OPENUI_LIBRARY_VERSION}\`; root component: \`${root}\`.

Hard format rules (same library schema as the runtime Renderer):
- The first line must be \`root = ${root}([...])\`; without root, nothing renders.
- All arguments are positional; \`name = value\` is forbidden. Optional arguments may only be omitted from the end; if an optional argument is followed by a required one in the signature, the optional value must also be written.
- One statement per line: \`name = Component(...)\`; referencing before defining is allowed, but every definition must be reachable from root.
- Numbers may only come from data the Coach actually read this turn; do not recompute, total, or invent metrics in the DSL.

Available components (signatures generated from the library schema; argument order is positional order):

${sections.join("\n\n")}

Action restriction: a \`Button\`'s \`action\` may only be \`@ToAssistant("follow-up question")\`; all other actions, forms, inputs, queries, and mutation tools are unavailable.

Complete example (directly renderable; note root and positional arguments):
\`\`\`openui-lang
${openUISkillExample(root)}
\`\`\`
${OPENUI_SKILL_REFERENCE_END}`;

  assertPromptSafe(block);
  return block;
}

/** Replace the generated block in SKILL.md; fail outright if markers are missing, to avoid silently skipping. */
export function replaceOpenUISkillReference(skillMarkdown: string, block: string): string {
  const start = skillMarkdown.indexOf(OPENUI_SKILL_REFERENCE_BEGIN);
  const end = skillMarkdown.indexOf(OPENUI_SKILL_REFERENCE_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      `data-visuals/SKILL.md is missing generated block markers: ${OPENUI_SKILL_REFERENCE_BEGIN} ... ${OPENUI_SKILL_REFERENCE_END}`,
    );
  }
  return `${skillMarkdown.slice(0, start)}${block}${skillMarkdown.slice(end + OPENUI_SKILL_REFERENCE_END.length)}`;
}
