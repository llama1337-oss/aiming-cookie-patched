import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { createStreamingParser } from "@openuidev/react-lang";

import { coachOpenUILibrary, OPENUI_BLOCKLIST } from "../lib/openui/library";
import {
  OPENUI_SKILL_REFERENCE_BEGIN,
  OPENUI_SKILL_REFERENCE_END,
  OPENUI_UNSUPPORTED_PROMPT_TOKENS,
  renderOpenUISkillReference,
  restrictOpenUIPromptSignature,
} from "../lib/openui/skill-reference";

const skillPath = new URL(
  "../../coach-runtime/prompts/skills/data-visuals/SKILL.md",
  import.meta.url,
);

async function readSkill(): Promise<string> {
  return readFile(skillPath, "utf8");
}

function generatedBlock(skill: string): string {
  const start = skill.indexOf(OPENUI_SKILL_REFERENCE_BEGIN);
  const end = skill.indexOf(OPENUI_SKILL_REFERENCE_END);
  assert.ok(start >= 0, "data-visuals/SKILL.md is missing the generated-block start marker");
  assert.ok(end > start, "data-visuals/SKILL.md is missing the generated-block end marker");
  return skill.slice(start, end + OPENUI_SKILL_REFERENCE_END.length);
}

test("data-visuals SKILL.md component reference block matches the restricted library generated output verbatim", async () => {
  const skill = await readSkill();
  assert.equal(generatedBlock(skill), renderOpenUISkillReference(coachOpenUILibrary));
});

test("reference block covers every allowlisted component, with signatures taken directly from the library schema", async () => {
  const skill = await readSkill();
  const block = generatedBlock(skill);
  const spec = coachOpenUILibrary.toSpec();

  for (const banned of OPENUI_BLOCKLIST) {
    assert.equal(spec.components[banned], undefined, `Banned component ${banned} must not appear in the schema`);
    assert.ok(!block.includes(banned), `Banned component ${banned} must not appear in the SKILL.md guide`);
  }
  for (const [name, component] of Object.entries(spec.components)) {
    const signature = restrictOpenUIPromptSignature(component.signature);
    assert.ok(
      block.includes(`\`${signature}\``),
      `Generated signature for ${name} does not appear in SKILL.md: ${signature}`,
    );
  }
});

test("model guide contains no unexposed generic actions or tools", async () => {
  const skill = await readSkill();
  for (const token of OPENUI_UNSUPPORTED_PROMPT_TOKENS) {
    assert.ok(
      !skill.includes(token),
      `data-visuals/SKILL.md should not contain unexposed action/tool markers: ${token}`,
    );
  }
});

test("reference block example is a complete program with root and parses against the runtime schema", async () => {
  const skill = await readSkill();
  const match = generatedBlock(skill).match(/```openui-lang\n([\s\S]*?)\n```/);
  assert.ok(match, "Reference block must contain an openui-lang example");
  const source = match[1]!;
  assert.equal(source.split("\n")[0], `root = ${coachOpenUILibrary.root}([card, actions])`);

  const parsed = createStreamingParser(
    coachOpenUILibrary.toJSONSchema(),
    coachOpenUILibrary.root,
  ).set(source, true);
  assert.ok(parsed?.root, "Example must parse to a root");
  assert.deepEqual(parsed?.meta.errors ?? [], [], "Example should produce no parse errors");
});
