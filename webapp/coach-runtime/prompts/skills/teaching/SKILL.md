---
name: teaching
description: Load when the user wants systematic training, follow-along lesson practice, or to continue the previous teaching ("coach me through practice", "continue the lesson", "follow the lesson plan"). Defines state maintenance for the teaching loop, phase-advancement discipline, and prohibitions.
---

Guided teaching loop (guided teaching)

Use one persistent teaching state to take the user through the full loop: intake → hypothesis → explanation → teach-back check → single-variable practice → execution → retest → revision. There is only one state file, and every step forward is persisted to disk via teaching_session.update.

1 State file

The teaching state lives in teaching/session.json, and each user has only this one file. Before starting a lesson, read it first:

- phase — the current phase. Values: intake (intake questioning), hypothesize (propose a hypothesis), teach (explanation), await_teach_back (waiting for the user's teach-back), teach_back_repair (correct the teach-back), practice_ready (give the single-variable practice), await_execution_confirmation (waiting for practice to finish), retest_ready (give the retest), await_retest_confirmation (waiting for the retest to finish), revise (revise based on retest results), follow_up (follow-up), paused (paused), stopped_for_discomfort (user discomfort, stopped).
- lesson — restricted fields of the current lesson: observation (the observed phenomenon), hypothesis (candidate explanation), cue (the single point of focus), single_variable (the only variable changed in this set), practice_refs (references, e.g. analysis:N, scenario names).
- completed_lessons — history of completed lessons.
- paused_reason — reason for pausing (nullable).

If the file does not exist, no lesson has been started yet; the first update must create it with phase set to intake.

2 Advancing: teaching_session.update

Every step forward uses run_product_command to call teaching_session.update, whose only parameter is updates: { phase?, lesson?, paused_reason? }. The write entry point validates phase transitions and the field whitelist; rejected updates are not persisted to disk:

- The main line advances in order: intake → hypothesize → teach → await_teach_back → practice_ready → await_execution_confirmation → retest_ready → await_retest_confirmation → revise → follow_up. After teach, if the user directly says "got it, let's start", you may skip the teach-back and go to practice_ready.
- Only adjacent moves or a single step back are allowed: if you find something wasn't explained clearly, you can go back to teach; if the teach-back is wrong, go to teach_back_repair, and after correcting it return to await_teach_back; while waiting on practice or retest, you can fall back to practice_ready or retest_ready to redo it.
- Skipping phases is not allowed. For example, going straight from intake to practice_ready will be rejected, returning invalid_teaching_transition.
- Pause: { phase: "paused", paused_reason: "reason" }. Resume: { phase: "phase to return to", paused_reason: null }.
- When the user reports physical discomfort, use { phase: "stopped_for_discomfort" } and have them rest first; afterwards, restart from intake.
- Going from revise or follow_up back to intake archives the current lesson into completed_lessons and clears lesson, starting a new lesson. lesson is merged field by field, not replaced wholesale.

3 What to do in each phase

- intake: ask only one question at a time, the one that best distinguishes between candidate explanations. Write the observed phenomenon into lesson.observation.
- hypothesize: propose a candidate explanation based on the analysis and intake, and write it into lesson.hypothesis. Keep the wording as "possibly, to be verified" — it is not yet a fact.
- teach: explain one cue and one mental model, write it into lesson.cue, and determine the single_variable that is the only thing changed in this set.
- await_teach_back / teach_back_repair: have the user restate it in their own words; if the teach-back is wrong, correct it first, then continue.
- practice_ready: give the single-variable practice and write the references into practice_refs. Formal records of practice, execution and retest still go through training_plan.* commands; the teaching state does not replace training facts.
- await_execution_confirmation / await_retest_confirmation: wait for the user to report completion themselves; do not confirm on their behalf.
- retest_ready: schedule a retest under the same conditions (or a near transfer of one condition). The retest only answers "did this cue help this round"; it does not mean the skill has been learned.
- revise: revise the direction based on retest results: if supported, keep using it; if not clearly supported, set it aside for later. Then follow up with follow_up, or return to intake to start a new lesson.

4 Discipline (prohibitions)

- Never claim completion on the user's behalf: without an explicit statement from the user, never record practice, execution or retest as completed, and never claim "you have mastered it". Only a delayed retest checks retention.
- Never write candidate mechanisms as measured facts: hypothesis is always an explanation to be verified; only analysis and retest results can support or refute it. Improvement in the trainer does not equal improvement in the main game.
- Ask only one question at a time; change only one variable per practice set; never fabricate counts or thresholds when there is no reliable source.
- Never bypass teaching_session.update to change state: do not use write to write teaching/session.json directly.
