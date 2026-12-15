import assert from "node:assert/strict";
import test from "node:test";

import type { TeachingTurnContract } from "../src/contracts.ts";
import {
  fallbackForTeachingTurn,
  isTeachingPhase,
  isTeachingPhaseTransitionAllowed,
  parseTeachingProviderDraft,
  parseTeachingTurnContract,
  planTeachingTurn,
  teachingTurnRequiresLocalFallback,
  teachingEnvelopeInstruction,
  teachingTurnHoldsState,
} from "../src/teaching-policy.ts";

function contract(overrides: Partial<TeachingTurnContract> = {}): TeachingTurnContract {
  return {
    schema_version: "coach_teaching_turn.v1",
    session_ref: "teaching_session:0123456789abcdef0123456789abcdef",
    session_version: 3,
    phase: "await_teach_back",
    problem_id: null,
    problem_label: null,
    evidence_strength: "limited",
    supporting_evidence: [],
    counterevidence_status: "not_observed",
    counterevidence: [],
    observation: "When the target slows down, the current movement often keeps surging ahead.",
    primary_candidate: "Speed matching may be the thing most worth verifying first right now.",
    alternatives: ["It may also be related to target-reading timing."],
    cue: "When you see the target slow down, start slowing your own movement too.",
    changed_variable: "Movement deceleration timing",
    active_item_ref: null,
    prepared_plan_ref: null,
    prepared_item: null,
    next_recommendation: null,
    question_kind: "teach_back",
    question: "Can you restate this one focus point in your own words?",
    allowed_command: null,
    confirmation_intent: "none",
    retest: {
      intent: "none",
      comparability_required: false,
      comparability: "not_requested",
      revision_decision: null,
    },
    ratio_sources: [{ label: "On-target time ratio", value: 0.34 }],
    approved_dose: null,
    discriminator: null,
    soft_start: false,
    ...overrides,
  };
}

test("teaching contract is strict and ordinary turns remain optional", () => {
  const parsed = parseTeachingTurnContract(contract());
  assert.equal(parsed.phase, "await_teach_back");
  assert.throws(
    () => parseTeachingTurnContract({ ...contract(), alternatives: ["a", "b", "c"] }),
    /alternatives/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({ ...contract(), session_ref: "C:\\private" }),
    /session_ref/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({ ...contract(), unexpected: true }),
    /unsupported/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({
      ...contract(),
      retest: {
        intent: "none",
        comparability_required: false,
        comparability: "not_requested",
        revision_decision: null,
        raw_trace: [],
      },
    }),
    /retest/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({ ...contract(), cue: "internal field of analysis:7" }),
    /cue/i,
  );
});

test("a compiled problem keeps evidence, candidates, and one discriminator bounded", () => {
  const compiled = contract({
    phase: "intake",
    question_kind: "discriminator",
    question: "Does the late correction happen after the target slows?",
    problem_id: "tracking.speed_matching",
    problem_label: "Late speed matching",
    evidence_strength: "supported",
    supporting_evidence: [
      "Corrections begin after the target decelerates.",
      "The same pattern appears in a second comparable segment.",
    ],
    counterevidence_status: "not_observed",
    counterevidence: [],
    primary_candidate: "A possible explanation is late speed matching.",
    alternatives: ["It may instead reflect delayed target reading."],
    discriminator: {
      kind: "question",
      prompt: "Does the late correction happen after the target slows?",
    },
  });

  const parsed = parseTeachingTurnContract(compiled);
  assert.equal(parsed.problem_id, "tracking.speed_matching");
  assert.equal(parsed.evidence_strength, "supported");
  assert.equal(parsed.supporting_evidence.length, 2);
  assert.equal(parsed.discriminator?.kind, "question");
  assert.throws(
    () => parseTeachingTurnContract({ ...compiled, supporting_evidence: ["a", "b", "c", "d", "e"] }),
    /supporting_evidence/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({ ...compiled, counterevidence_status: "observed", counterevidence: [] }),
    /evidence/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({ ...compiled, evidence_strength: "limited", supporting_evidence: [] }),
    /evidence/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({ ...compiled, primary_candidate: "This definitely is late speed matching." }),
    /primary_candidate/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({
      ...compiled,
      discriminator: { kind: "question", prompt: "Is it late? Is it always late?" },
    }),
    /discriminator/i,
  );
});

test("typed supporting evidence preserves kind and refs while strings remain compatible", () => {
  const compiled = contract({
    problem_id: "terminal_control",
    problem_label: "Too many end-of-move corrections after reaching the target",
    supporting_evidence: [{
      kind: "measured",
      text: "Both rule-based observations show reverse corrections",
      refs: ["analysis:42", "context:terminal-control"],
    }],
  });

  assert.deepEqual(parseTeachingTurnContract(compiled).supporting_evidence, compiled.supporting_evidence);
  assert.throws(
    () => parseTeachingTurnContract({
      ...compiled,
      supporting_evidence: [{
        kind: "body_detected",
        text: "Both rule-based observations show reverse corrections",
        refs: ["analysis:42"],
      }],
    }),
    /supporting_evidence/i,
  );
});

test("an intake without a grounded candidate is a local no-lesson result", () => {
  const noLesson = contract({
    phase: "intake",
    observation: null,
    primary_candidate: null,
    alternatives: [],
    cue: null,
    changed_variable: null,
    question_kind: "discriminator",
    question: "Internal question not shown to the user?",
  });

  const parsed = parseTeachingTurnContract(noLesson);
  const fallback = fallbackForTeachingTurn(parsed);

  assert.equal(teachingTurnRequiresLocalFallback(parsed), true);
  assert.equal(teachingTurnHoldsState(parsed), true);
  assert.equal(fallback.action, "pause");
  assert.match(fallback.text, /has already been attached/);
  assert.match(fallback.text, /evidence isn't enough to form a training prescription/);
  assert.doesNotMatch(fallback.text, /detach this analysis/);
  assert.doesNotMatch(fallback.text, /[?？]|candidate|fallback/i);
});

test("active item refs are required, nullable and bounded to safe plan item refs", () => {
  assert.equal(parseTeachingTurnContract(contract()).active_item_ref, null);
  assert.equal(
    parseTeachingTurnContract(contract({ active_item_ref: "plan-item:guided-loop@v1" })).active_item_ref,
    "plan-item:guided-loop@v1",
  );
  const { active_item_ref: _missing, ...missing } = contract();
  for (const raw of [
    missing,
    contract({ active_item_ref: "" }),
    contract({ active_item_ref: "item:guided-loop" }),
    contract({ active_item_ref: "plan-item:unsafe/path" }),
  ]) {
    assert.throws(() => parseTeachingTurnContract(raw), /active_item_ref/i);
  }
});

test("practice-ready item writes require one complete prepared command", () => {
  const prepared_item = {
    diagnosis_ref: "diagnosis:tracking-error@1",
    knowledge_ref: "knowledge:speed-matching@1",
    scenario_profile_ref: "scenario:tracking.smoothbot@1",
    baseline_metric_ref: "metric:tracking-error@v1",
    expected_direction: "lower_better" as const,
    practice_condition: "Repeat the reviewed tracking scenario.",
    cue: "When you see the target slow down, start slowing your own movement too.",
    dose_guardrail: "Keep the original scenario first and change only this focus point.",
    matched_retest_ref: "retest-spec:tracking-matched@1",
    near_transfer_retest_ref: "retest-spec:tracking-transfer@1",
    review_date: "after the next comparable practice run",
  };
  const unprepared = contract({
    phase: "practice_ready",
    question_kind: "none",
    question: null,
    allowed_command: null,
  });
  assert.equal(parseTeachingTurnContract(unprepared).allowed_command, null);
  assert.equal(teachingTurnHoldsState(unprepared), true);

  const prepared = contract({
    phase: "practice_ready",
    question_kind: "none",
    question: null,
    allowed_command: "training_plan.item.add",
    prepared_plan_ref: "plan:guided-loop",
    prepared_item,
  });
  assert.equal(parseTeachingTurnContract(prepared).allowed_command, "training_plan.item.add");
  assert.equal(teachingTurnHoldsState(prepared), false);
  assert.throws(
    () => parseTeachingTurnContract({ ...prepared, prepared_item: null }),
    /prepared command/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({ ...prepared, prepared_item: { ...prepared_item, extra: true } }),
    /prepared_item/i,
  );
  assert.throws(
    () => parseTeachingTurnContract({
      ...prepared,
      phase: "teach",
      allowed_command: null,
    }),
    /prepared command/i,
  );
});

test("retest comparability and revision decisions are strict", () => {
  for (const comparability of ["unresolved", "comparable", "not_comparable", "not_requested"] as const) {
    const revision_decision = comparability === "comparable" ? "retain" as const : null;
    const parsed = parseTeachingTurnContract(contract({
      retest: {
        intent: "immediate_matched",
        comparability_required: true,
        comparability,
        revision_decision,
      },
    }));
    assert.equal(parsed.retest.comparability, comparability);
    assert.equal(parsed.retest.revision_decision, revision_decision);
  }
  for (const revision_decision of [null, "retain", "lower", "reject"] as const) {
    const parsed = parseTeachingTurnContract(contract({
      retest: {
        intent: "immediate_matched",
        comparability_required: true,
        comparability: "comparable",
        revision_decision,
      },
    }));
    assert.equal(parsed.retest.revision_decision, revision_decision);
  }
  for (const retest of [
    {
      intent: "none",
      comparability_required: true,
      comparability: "not_requested",
      revision_decision: null,
    },
    {
      intent: "immediate_matched",
      comparability_required: true,
      comparability: "not_comparable",
      revision_decision: "retain",
    },
    {
      intent: "immediate_matched",
      comparability_required: true,
      comparability: "unknown",
      revision_decision: null,
    },
    {
      intent: "immediate_matched",
      comparability_required: true,
      comparability: "comparable",
      revision_decision: "promote",
    },
  ]) {
    assert.throws(() => parseTeachingTurnContract({ ...contract(), retest }), /retest/i);
  }
});

test("provider envelope contains only an action and user-facing text", () => {
  assert.deepEqual(
    parseTeachingProviderDraft('{"action":"ask_teach_back","text":"Can you restate this reminder?"}'),
    { action: "ask_teach_back", text: "Can you restate this reminder?" },
  );
  for (const raw of [
    "Can you restate this reminder?",
    '{"action":"ask_teach_back","text":"Can you restate this reminder?","phase":"practice_ready"}',
  ]) {
    assert.equal(parseTeachingProviderDraft(raw), null, raw);
  }
});

test("provider instruction includes the approved dose in natural language", () => {
  const instruction = teachingEnvelopeInstruction(contract({
    phase: "practice_ready",
    question_kind: "none",
    question: null,
    allowed_command: "training_plan.item.add",
    approved_dose: "Practice for 2 minutes.",
  }));

  assert.match(instruction, /Approved dose: Practice for 2 minutes\./);
});

test("retest envelope exposes only the versioned TeachingSession result vocabulary", () => {
  const instruction = teachingEnvelopeInstruction(contract({
    phase: "await_retest_confirmation",
    question_kind: "none",
    question: null,
    allowed_command: "training_plan.retest.record",
    confirmation_intent: "retest",
    active_item_ref: "plan-item:guided-loop",
    retest: {
      intent: "immediate_matched",
      comparability_required: true,
      comparability: "unresolved",
      revision_decision: null,
    },
  }));
  for (const outcome of ["improved", "unchanged", "worsened", "mixed_or_inconclusive"]) {
    assert.match(instruction, new RegExp(`coach_retest_outcome\\.v1:${outcome}`));
  }
});

test("planner selects one action and cannot advance an incorrect teach-back", () => {
  assert.deepEqual(planTeachingTurn(contract()), {
    action: "ask_teach_back",
    question: "Can you restate this one focus point in your own words?",
  });
  assert.deepEqual(
    planTeachingTurn(contract({ phase: "teach_back_repair", question_kind: "teach_back_repair" })),
    { action: "repair_teach_back", question: "Can you restate this one focus point in your own words?" },
  );
  assert.notEqual(planTeachingTurn(contract({ phase: "teach_back_repair", question_kind: "teach_back_repair" })).action, "practice");
});

test("revision scope follows immediate, delayed and near-transfer intent", () => {
  const cases = [
    ["immediate_matched", /helps right now/, /we can't call it solidly learned yet/],
    ["delayed_matched", /A later retest/, /stuck/],
    ["near_transfer", /similar task/, /does not mean your main-game/],
  ] as const;
  for (const [intent, expected, boundary] of cases) {
    const revision = fallbackForTeachingTurn(contract({
      phase: "revise",
      question_kind: "none",
      question: null,
      active_item_ref: "plan-item:guided-loop",
      retest: {
        intent,
        comparability_required: true,
        comparability: "comparable",
        revision_decision: "retain",
      },
    }));
    assert.match(revision.text, expected);
    assert.match(revision.text, boundary);
  }
});

test("a revise turn without a deterministic decision holds its lesson state", () => {
  for (const comparability of ["unresolved", "comparable", "not_comparable"] as const) {
    assert.equal(teachingTurnHoldsState(contract({
      phase: "revise",
      question_kind: "none",
      question: null,
      active_item_ref: "plan-item:guided-loop",
      retest: {
        intent: "immediate_matched",
        comparability_required: true,
        comparability,
        revision_decision: null,
      },
    })), true, comparability);
  }
});

test("teaching session phase transitions follow the guided loop", () => {
  assert.ok(isTeachingPhase("intake"));
  assert.ok(!isTeachingPhase("resting"));
  assert.ok(!isTeachingPhase(null));

  const loop = [
    "intake", "hypothesize", "teach", "await_teach_back", "practice_ready",
    "await_execution_confirmation", "retest_ready", "await_retest_confirmation", "revise",
  ] as const;
  for (let i = 0; i < loop.length - 1; i++) {
    assert.ok(
      isTeachingPhaseTransitionAllowed(loop[i], loop[i + 1]),
      `${loop[i]} -> ${loop[i + 1]}`,
    );
  }

  // No skipping ahead, no invented states.
  assert.ok(!isTeachingPhaseTransitionAllowed("intake", "practice_ready"));
  assert.ok(!isTeachingPhaseTransitionAllowed("intake", "revise"));
  assert.ok(!isTeachingPhaseTransitionAllowed("teach", "await_retest_confirmation"));
  assert.ok(!isTeachingPhaseTransitionAllowed("revise", "await_teach_back"));

  // Lesson-only updates keep the current phase.
  assert.ok(isTeachingPhaseTransitionAllowed("teach", "teach"));

  // One step back to re-teach, follow-up questions and repair stay local.
  assert.ok(isTeachingPhaseTransitionAllowed("await_teach_back", "teach_back_repair"));
  assert.ok(isTeachingPhaseTransitionAllowed("teach_back_repair", "teach"));
  assert.ok(isTeachingPhaseTransitionAllowed("practice_ready", "teach"));
  assert.ok(isTeachingPhaseTransitionAllowed("revise", "follow_up"));

  // Any active phase may pause; a paused session may resume to any active phase.
  for (const phase of loop) {
    assert.ok(isTeachingPhaseTransitionAllowed(phase, "paused"), `${phase} -> paused`);
    assert.ok(isTeachingPhaseTransitionAllowed("paused", phase), `paused -> ${phase}`);
  }
  assert.ok(isTeachingPhaseTransitionAllowed("paused", "paused"));
  assert.ok(!isTeachingPhaseTransitionAllowed("paused", "stopped_for_discomfort"));

  // Discomfort only restarts the loop.
  assert.ok(isTeachingPhaseTransitionAllowed("practice_ready", "stopped_for_discomfort"));
  assert.ok(isTeachingPhaseTransitionAllowed("stopped_for_discomfort", "intake"));
  assert.ok(!isTeachingPhaseTransitionAllowed("stopped_for_discomfort", "practice_ready"));
});

// ── next_recommendation boundary-discipline phrases: bilingual expectation set ─────────────────────────
//
// Coach reply language follows the user message language (2026-09 language-directive decision): cases are organized by
// “input message language → expected reply language” — Chinese message → Chinese reply passes Chinese checks,
// English message → English reply passes English checks. The checker uses a bilingual OR set: each concept counts as covered
// if matched in either language, so English replies are no longer silently rejected for only recognizing Chinese substrings.

function reviseContractWithRecommendation(message: string): TeachingTurnContract {
  return contract({
    phase: "revise",
    question_kind: "none",
    question: null,
    active_item_ref: "plan-item:guided-loop",
    retest: {
      intent: "immediate_matched",
      comparability_required: true,
      comparability: "comparable",
      revision_decision: "retain",
    },
    next_recommendation: {
      scenario_name: "Tracking GridShot Small",
      scenario_profile_ref: "scenario:tracking.gridshot-small@1",
      message,
    },
  });
}

test("zh user message → zh reply passes the discipline validation (legacy behavior)", () => {
  const parsed = parseTeachingTurnContract(reviseContractWithRecommendation(
    "Next, do a harder stress test with Tracking GridShot Small as the new baseline; this result does not prove transfer has happened.",
  ));
  assert.equal(parsed.next_recommendation?.scenario_name, "Tracking GridShot Small");
});

test("en user message → en reply passes the discipline validation (previously rejected)", () => {
  for (const message of [
    "Next: a harder stress test on Tracking GridShot Small as the new baseline; one result does not prove transfer.",
    "Try a harder stress-test on Tracking GridShot Small for a new baseline — this is not proof of transfer.",
    "Use Tracking GridShot Small as a new baseline stress test; a single pass doesn't prove transfer.",
  ]) {
    const parsed = parseTeachingTurnContract(reviseContractWithRecommendation(message));
    assert.equal(parsed.next_recommendation?.message, message);
  }
});

test("a discipline concept missing in both languages still fails validation", () => {
  // Chinese reply missing the “stress test” concept (and no English phrase either) → reject.
  assert.throws(
    () => parseTeachingTurnContract(reviseContractWithRecommendation(
      "Next, use Tracking GridShot Small to establish a new baseline; this result does not prove transfer has happened.",
    )),
    /next_recommendation message/i,
  );
  // English reply missing the “new baseline” concept → reject.
  assert.throws(
    () => parseTeachingTurnContract(reviseContractWithRecommendation(
      "Next: a harder stress test on Tracking GridShot Small; one result does not prove transfer.",
    )),
    /next_recommendation message/i,
  );
  // English reply missing the “does not prove transfer” concept → reject.
  assert.throws(
    () => parseTeachingTurnContract(reviseContractWithRecommendation(
      "Next: a harder stress test on Tracking GridShot Small as the new baseline for progress.",
    )),
    /next_recommendation message/i,
  );
  // Missing scenario name is still rejected (language-independent structural criterion).
  assert.throws(
    () => parseTeachingTurnContract(reviseContractWithRecommendation(
      "Next: a harder stress test as the new baseline; one result does not prove transfer.",
    )),
    /next_recommendation message/i,
  );
});

// ── Bilingual local fallback copy (2026-09 i18n wrap-up) ──────────────────────────────────
//
// fallbackForTeachingTurn currently has no runtime caller inside src (it is the fallback library for the guided teaching loop,
// with behavior locked by tests); the contract object carries no decidable language signal, so locale is
// passed explicitly by the caller per run language (RunRecord.locale, X-Locale pipeline), defaulting to
// zh-CN, byte-identical to the existing Chinese output. Contract fields themselves follow the turn message language — English
// turns fill English observation/cue/question; the template only supplies connectives and fixed sentences.

test("fallback default locale stays zh byte-for-byte", () => {
  assert.equal(
    fallbackForTeachingTurn(contract({ phase: "paused", question_kind: "none", question: null })).text,
    "Then let's skip this set for now — the training plan stays unchanged. Tell me whenever you're ready to continue.",
  );
  assert.equal(
    fallbackForTeachingTurn(contract({ phase: "stopped_for_discomfort", question_kind: "none", question: null })).text,
    "Then drop this set for now — take a rest and don't push through it.",
  );
  assert.equal(
    fallbackForTeachingTurn(contract({
      phase: "await_execution_confirmation",
      question_kind: "none",
      question: null,
      allowed_command: "training_plan.execution.record",
      confirmation_intent: "execution",
    })).text,
    "Ready to record this practice. Check the facts on the confirmation screen, then confirm or cancel.",
  );
});

/** English turn contract: fields follow the turn message language, all English. */
function enContract(overrides: Partial<TeachingTurnContract> = {}): TeachingTurnContract {
  return contract({
    observation: "When the target slows down, your movement keeps rushing past it",
    primary_candidate: "The thing worth checking first is speed matching",
    alternatives: ["It may also be about delayed target reading"],
    cue: "Start slowing your movement as soon as the target slows down",
    changed_variable: "when you start slowing down",
    question: "Can you say that one focus point back in your own words?",
    ...overrides,
  });
}

test("en run locale composes English fallback from English contract fields", () => {
  const teachBack = fallbackForTeachingTurn(enContract(), "en-US");
  assert.equal(teachBack.action, "ask_teach_back");
  assert.equal(
    teachBack.text,
    "For this set, remember just one thing: Start slowing your movement as soon as the target slows down. " +
      "Can you say that one focus point back in your own words?",
  );

  const discriminator = fallbackForTeachingTurn(enContract({
    phase: "intake",
    question_kind: "discriminator",
    question: "Does the late correction happen after the target slows?",
    problem_id: "tracking.speed_matching",
    problem_label: "Late speed matching",
    supporting_evidence: ["Corrections begin after the target decelerates."],
  }), "en-US");
  assert.equal(
    discriminator.text,
    "First, let's look at Late speed matching. When the target slows down, your movement keeps rushing past it. " +
      "So far I'm seeing Corrections begin after the target decelerates. " +
      "The thing worth checking first is speed matching. It may also be about delayed target reading. " +
      "Does the late correction happen after the target slows?",
  );
});

test("every synthesized en fallback branch is English with no CJK bleed", () => {
  const CJK = /[\u4e00-\u9fff]/;
  const branches: TeachingTurnContract[] = [
    enContract({
      phase: "practice_ready", question_kind: "none", question: null, allowed_command: null,
    }),
    enContract({
      phase: "await_execution_confirmation", question_kind: "none", question: null,
      allowed_command: "training_plan.execution.record", confirmation_intent: "execution",
    }),
    enContract({
      phase: "retest_ready", question_kind: "none", question: null,
      retest: { intent: "immediate_matched", comparability_required: true, comparability: "unresolved", revision_decision: null },
    }),
    enContract({
      phase: "retest_ready", question_kind: "none", question: null,
      retest: { intent: "delayed_matched", comparability_required: true, comparability: "unresolved", revision_decision: null },
    }),
    enContract({
      phase: "retest_ready", question_kind: "none", question: null,
      retest: { intent: "near_transfer", comparability_required: true, comparability: "unresolved", revision_decision: null },
    }),
    enContract({
      phase: "await_retest_confirmation", question_kind: "none", question: null,
      allowed_command: "training_plan.retest.record", confirmation_intent: "retest",
      retest: { intent: "immediate_matched", comparability_required: true, comparability: "unresolved", revision_decision: null },
    }),
    enContract({
      phase: "revise", question_kind: "none", question: null,
      retest: { intent: "immediate_matched", comparability_required: true, comparability: "not_comparable", revision_decision: null },
    }),
    ...(["retain", "lower", "reject"] as const).flatMap((decision) =>
      (["immediate_matched", "delayed_matched", "near_transfer"] as const).map((intent) =>
        enContract({
          phase: "revise", question_kind: "none", question: null,
          retest: { intent, comparability_required: true, comparability: "comparable", revision_decision: decision },
        }),
      ),
    ),
    enContract({
      phase: "revise", question_kind: "none", question: null,
      retest: { intent: "immediate_matched", comparability_required: true, comparability: "unresolved", revision_decision: null },
    }),
    enContract({
      phase: "intake", observation: null, primary_candidate: null, alternatives: [], cue: null, changed_variable: null,
      question_kind: "discriminator", question: "An internal question never shown to the user?",
    }),
    enContract({ phase: "paused", question_kind: "none", question: null }),
    enContract({ phase: "stopped_for_discomfort", question_kind: "none", question: null }),
  ];
  for (const branch of branches) {
    const draft = fallbackForTeachingTurn(branch, "en-US");
    assert.ok(draft.text.length > 0, `${branch.phase} must synthesize text`);
    assert.doesNotMatch(
      draft.text,
      CJK,
      `en fallback for ${branch.phase}/${branch.retest.intent}/${branch.retest.revision_decision} leaked CJK: ${draft.text}`,
    );
  }

  // revise+retain+next_recommendation: English template sentence + the contract's own English recommendation.
  const withRecommendation = fallbackForTeachingTurn(reviseContractWithRecommendation(
    "Next: a harder stress test on Tracking GridShot Small as the new baseline; one result does not prove transfer.",
  ), "en-US");
  assert.match(withRecommendation.text, /solidly learned yet\. Next: a harder stress test/);
  assert.doesNotMatch(withRecommendation.text, CJK);
});
