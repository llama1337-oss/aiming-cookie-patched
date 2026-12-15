import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { loadDefaultCoachSystemPrompt } from "../src/load-system-prompt.ts";
import { piSourceRoot } from "../src/pi-source.ts";
import {
  activeScenarioProfileRefs,
  loadKnowledgeRegistry,
} from "../src/knowledge-registry.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");

test("release resource root overrides source prompt, Pi metadata, and knowledge paths", () => {
  const promptRoot = mkdtempSync(join(tmpdir(), "aiming-cookie-release-resources-"));
  const previous = process.env.AIMING_COOKIE_RESOURCE_ROOT;
  try {
    writeFileSync(join(promptRoot, "coach-system.md"), "packaged prompt\n");
    process.env.AIMING_COOKIE_RESOURCE_ROOT = promptRoot;

    assert.equal(loadDefaultCoachSystemPrompt(), "packaged prompt");

    process.env.AIMING_COOKIE_RESOURCE_ROOT = repoRoot;
    assert.equal(piSourceRoot(), join(repoRoot, "pi"));
    assert.equal(loadKnowledgeRegistry().registry_version, "2026-10-07.v15");
    assert.ok(activeScenarioProfileRefs().has("scenario:static.1wall_6targets_small@1"));

    // Packaged mapping resources: the Python coach engine resolves
    // knowledge/mapping/*.v1.json from the resource root, so the release
    // layout must ship both files (build-windows-runtime.ps1 copies them
    // explicitly alongside the wholesale knowledge tree).
    const mappingRoot = join(repoRoot, "knowledge", "mapping");
    const officialMapping = JSON.parse(
      readFileSync(join(mappingRoot, "official.v1.json"), "utf8"),
    ) as { schema_version?: unknown };
    const vocabulary = JSON.parse(
      readFileSync(join(mappingRoot, "vocabulary.v1.json"), "utf8"),
    ) as { schema_version?: unknown };
    assert.equal(officialMapping.schema_version, "coach_mapping.v1");
    assert.equal(vocabulary.schema_version, "coach_mapping_vocabulary.v1");
  } finally {
    if (previous === undefined) delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    else process.env.AIMING_COOKIE_RESOURCE_ROOT = previous;
    rmSync(promptRoot, { recursive: true, force: true });
  }
});

test("development path remains available when release root is absent", () => {
  const previousResourceRoot = process.env.AIMING_COOKIE_RESOURCE_ROOT;
  const previousPiRoot = process.env.PI_SOURCE_DIR;
  try {
    delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    process.env.PI_SOURCE_DIR = join(repoRoot, "third_party", "pi");
    assert.match(loadDefaultCoachSystemPrompt(), /Aiming Cookie/);
    assert.match(readFileSync(join(piSourceRoot(), "packages", "agent", "package.json"), "utf8"), /0\.83\.0/);
  } finally {
    if (previousResourceRoot === undefined) delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    else process.env.AIMING_COOKIE_RESOURCE_ROOT = previousResourceRoot;
    if (previousPiRoot === undefined) delete process.env.PI_SOURCE_DIR;
    else process.env.PI_SOURCE_DIR = previousPiRoot;
  }
});

test("default coach prompt carries the sensitivity scenario-attribution rule", () => {
  // Prompt hard-rule contract: sensitivity-type advice may only cite the currently discussed scenario's own data;
  // citing another scenario must name that scenario and must not be treated as the current scenario's recommended value. Prevents
  // cross-scenario mixing such as misapplying smoothsphere's sensitivity to 1wall 6targets small.
  const previous = process.env.AIMING_COOKIE_RESOURCE_ROOT;
  try {
    delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    const prompt = loadDefaultCoachSystemPrompt();
    assert.match(prompt, /Sensitivity-related advice[\s\S]*may only cite in-run data from the scenario currently being discussed/);
    assert.match(prompt, /must state explicitly which scenario and which run the value comes from/);
    assert.match(prompt, /must not treat it directly as the recommended value for the current scenario/);
  } finally {
    if (previous === undefined) delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    else process.env.AIMING_COOKIE_RESOURCE_ROOT = previous;
  }
});

test("default coach prompt carries the honest empty-diagnosis rule", () => {
  // Prompt hard-rule contract: when the issue list is empty, must state plainly that no issues were flagged; strictly forbidden to turn an empty
  // field into content or invent rating words. Production case: empty issues were described as “analysis flagged
  // typical issues, baseline tier”. Also “not flagged” ≠ “no problems” — Coach must diagnose
  // from the data itself (2026-10-07 second production case: Coach described “auto-diagnosis empty” as
  // “this run has no typical issues”, abandoning its own diagnostic duty).
  const previous = process.env.AIMING_COOKIE_RESOURCE_ROOT;
  try {
    delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    const prompt = loadDefaultCoachSystemPrompt();
    // Internal engineering annotations are not surfaced (2026-10-07): pipeline states such as limitations/projection estimates/missing calibration
    // are not relayed to the user; unavailable metrics are skipped. Production case: Coach
    // read “telemetry projection estimate, no image calibration” out to the user.
    assert.match(prompt, /Do not expose internal engineering annotations/);
    assert.match(prompt, /never relay or explain them to the user/);
    assert.match(prompt, /When a metric is unavailable, just skip it without mention/);
  } finally {
    if (previous === undefined) delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    else process.env.AIMING_COOKIE_RESOURCE_ROOT = previous;
  }
});

test("default coach prompt carries the real-names-only scenario recommendation rule", () => {
  // Prompt hard-rule contract: named scenario recommendations must come from the original text of search results; named scenarios
  // not in the search results (especially with a person-name prefix or Easy/Very Easy tier suffix) must never be
  // said aloud. Production case: from memory, named “WHJ SmoothStrafeSphere
  // Very Easy and Easy tiers”, which do not exist in the knowledge base.
  const previous = process.env.AIMING_COOKIE_RESOURCE_ROOT;
  try {
    delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    const prompt = loadDefaultCoachSystemPrompt();
    assert.match(prompt, /scenario names and difficulty tiers must come verbatim from actual search results/);
    assert.match(prompt, /must never be mentioned; use a generic description instead/);
    assert.match(prompt, /never invent scenario names or tiers from memory/);
  } finally {
    if (previous === undefined) delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    else process.env.AIMING_COOKIE_RESOURCE_ROOT = previous;
  }
});

test("default coach prompt carries the internal-stats expression rule", () => {
  // Prompt hard-rule contract: limitations/coverage/Confidence/data source notes are all internal
  // engineering annotations, not relayed or explained to the user; unavailable metrics are skipped. Production case: coverage
  // 0.539 was described as “evidence coverage only a bit over half”; limitations were read as “telemetry projection
  // estimate, no image calibration”.
  const previous = process.env.AIMING_COOKIE_RESOURCE_ROOT;
  try {
    delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    const prompt = loadDefaultCoachSystemPrompt();
    assert.match(prompt, /Do not expose internal engineering annotations/);
    assert.match(prompt, /never relay or explain them to the user/);
    assert.match(prompt, /When a metric is unavailable, just skip it without mention/);
    assert.match(prompt, /without going into engineering details/);
    assert.match(prompt, /do not tell the user "we only have XX"/);
  } finally {
    if (previous === undefined) delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    else process.env.AIMING_COOKIE_RESOURCE_ROOT = previous;
  }
});

test("default coach prompt carries the reading-semantics teaching gate", () => {
  // Prompt hard-rule contract: determine scenario semantics before explaining/advising; speed-throughput type (Tile Frenzy/
  // Gridshot-style high-accuracy high-throughput) teaching focuses only on rhythm and sweep efficiency; settle-confirm
  // requirements belong to precision small-target lesson plans; precision-type settle-confirm phrasing still applies — blocking is
  // conditioned on scenario semantics, not a global ban on settle phrasing (regression criterion: the same run shape under precision
  // semantics can still get "settle once on target, then click").
  // Production case (2026-10-07 Coach chain audit): a Tile Frenzy run (95.5% accuracy,
  // ~0.29s/kill) was taught "settle first once on target, then click" and recommended Wide Wall 10 Extra
  // Small precision scenario. Basis: .zcode/route-mining/coach-chain-audit-tilefrenzy.md
  // section 5 acceptance cases + capability-vocabulary.md v1.3 nine-domain teaching meanings.
  // 2026-10-07 user rework: word-by-word bans make the coach rigid and can never cover all variants; the banned-word list
  // was downgraded to a principle sentence — stating intent (why not to say it) instead of a word list (which words are banned),
  // so the model infers by semantics that the whole family of finishing-confirm phrasing does not apply; list words remain only in this test as
  // probe words, to prevent the word-by-word list from creeping back into the prompt.
  // The registry data side is carried by the v15 reading_scope sub-axis (knowledge/coach/
  // migrations/2026-10-07-v14-to-v15-audit.json); the index side is knowledge-
  // materialize exposing family_scope/reading_scope.
  const previous = process.env.AIMING_COOKIE_RESOURCE_ROOT;
  try {
    delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    const prompt = loadDefaultCoachSystemPrompt();
    assert.match(prompt, /## Scenario semantics and pedagogy/);
    assert.match(prompt, /the training field of scenario_reading_descriptor/);
    // Mapping rule: speed throughput → rhythm pacing (metronome convention); principle sentence replaces word-by-word bans.
    assert.match(prompt, /metronome pacing method entry \(metronome-pacing-method\)/);
    assert.match(prompt, /BPM = kills per second × 60/);
    assert.match(prompt, /Pedagogy for speed-throughput scenarios revolves only around rhythm and sweep efficiency/);
    assert.match(prompt, /settle-and-confirm requirements belong to the lesson plans for precision small-target scenarios and do not apply to this type/);
    assert.match(prompt, /as a "finishing correction" practice prescription/);
    // Behavior-level assertion: the section containing the principle sentence must not again contain a word-by-word ban list — the speed-throughput semantics'
    // outlet is the semantic judgment "the whole family of settle-confirm phrasing does not apply", not a bypassable closed word list.
    const section = prompt.slice(
      prompt.indexOf("## Scenario semantics and pedagogy"),
      prompt.indexOf("## Terminology and phrasing"),
    );
    assert.ok(section.length > 0);
    for (const banned of [
      "settle then click/settle first",
      "settle first once on target",
      "stop the mouse dead (hard stop) then click",
      "confirm after landing",
      "(double/second) confirm then click",
    ]) {
      assert.ok(!section.includes(banned), `Banned-word list was downgraded to a principle sentence; the word-by-word list must not creep back: ${banned}`);
    }
    // Two-school arbitration and regression criterion: settle-confirm still applies in the precision domain; both schools coexist, chosen by the user's symptoms.
    assert.match(prompt, /settle-and-confirm phrasing like "settle once on target, then click" applies/);
    assert.match(prompt, /two coexisting approaches/);
    assert.match(prompt, /on speed-throughput scenarios both finishing styles step back and only rhythm is discussed/);
    // Index scope side: family_scope / reading_scope enter the search index (work order #2).
    assert.match(prompt, /reading_scope/);
    // Existing term mappings are not broken (audit A.1/A.2 retained, conditioned by this section's semantic gate).
    assert.match(prompt, /settle → come to a stop/);
  } finally {
    if (previous === undefined) delete process.env.AIMING_COOKIE_RESOURCE_ROOT;
    else process.env.AIMING_COOKIE_RESOURCE_ROOT = previous;
  }
});
