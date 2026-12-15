---
name: plan-builder
description: Load when the user wants a training plan, wants to improve systematically, asks "what should I practice", or wants to change content in an existing plan. Defines the orchestration flow of the benchmark diagnosis → weakness isolation → generate_draft → activate → execute/retest loop, and three plan templates.
---

Training plan orchestration (plan builder)

A plan is not a task list; it is "diagnosed weaknesses + a minimal prescription with dosage and acceptance criteria". The flow is fixed: diagnose first, then orchestrate, persist as a draft, activate, execute, retest.

Boundary: single coaching sessions and "what to practice today" go through the `teaching` skill; only multi-day plan orchestration (draft → activate → execute → retest loop) goes through this flow.

1 Diagnose first (no plan without evidence)

- Read the latest analysis overview.json and training history (training_plan.review / history.trend) to see current weaknesses and how existing plans have been executed.
- When there is no benchmark data at all, the first step is to have the user run a benchmark first (or use the last few runs as a baseline) — "know what to practice first; only then does practice mean anything". For users who have played a long time without improving but keep soaking in free-for-all (deathmatch-type) play, first stop adding more runs.
- Do not skip layers in the troubleshooting order: physical pain (go through the ergonomics-check / recovery-descale red lines) → environment ergonomics → operating habits → sensitivity → technique gaps → plan.

2 Three plan templates (choose based on diagnosis results; content has been de-branded)

- Variability rotation (breaking plateaus): split aiming into several subcategories (static clicking, dynamic clicking, precise tracking, reactive tracking, speed switching, evasive switching), one subcategory theme per day, with similar subcategories scheduled adjacently; the iron rule is that scenarios played in the same subcategory last week must be changed this week. Suitable for experienced players who "have practiced everything and still aren't moving".
- Weakness isolation (one faculty at a time): after the benchmark reveals the weakest 1~3 items, isolate and practice only one faculty at a time, with a feedback loop, and go back to the benchmark to verify after practice. Suitable for users with a clear diagnosis and well-defined weaknesses. Note that the community has no consensus on "fix the weakest first or push the strongest first"; present both to the user to choose.
- Smoothness method (scanning to expose weak ranges): play multiple difficulty versions of the same scenario × multiple sensitivity tiers from low to high once each, use the score table to locate your weak range, then do make-up practice in the predicted best range; start each day with a 5~10 minute warm-up on the weakest subcategory. Suitable for users who want a systematic baseline assessment. Scores in the second half of the first scan include a familiarity bonus, so discount cross-tier comparisons.

3 Prescription fields (every item must have all of them)

Check the prescription library first, then build the plan. Before generating a plan or recommending training, based on the user's weaknesses (the signal / tags of diagnosis issues), `read knowledge/prescriptions.json` (the small prescription index; read the whole file at once), and match using the topics (issue tags) and signals / metric_refs (diagnosis signal words) in entries; on a hit, `read knowledge/entries/{entry_file}` to read the full text, and use the recommendations and scenarios in the entry. **The prescription library is the preferred evidence; when evidence exists, recommend according to the prescription; do not mention video titles or sources in recommendation replies** (sentences like "Source: "XX"" must not appear; source fields are only for internal provenance), give only issue → drill → scenario.

- Weakness types not covered by the prescription library: do not just reply "the knowledge base has no recommendations for this kind of scenario yet", and do not make up scenarios on the spot — instead use `scenario.search` (`run_product_command`, pass query keywords, optional limit) to search the official scenario library, pick suitable named scenarios from the returned results using your aiming knowledge, and explain why they suit this weakness. **Named scenarios must have a real source: one of the prescription library, official results from scenario.search, or the local list from scenario.list; inventing scenario names from memory is forbidden**; you may also propose searching the official ecosystem online (`web_search`) for supplementary explanation, and only accept it when it hits an official page.
- Present scenario availability truthfully according to the three states in the entry: locally openable (match=local) — you can say it can be practiced directly, and open it for the user after the user confirms; official library (match=official, with leaderboard_id) — explain that it must first be subscribed/downloaded in KovaaK; unresolved — give no recommendation, do not explain why, do not treat it as a playable scenario, and make no promise to open it.
- When recommending scenarios, first use `scenario.list` to get the locally installed list and prioritize recommending scenarios in that list; for those not in the local list, use `scenario.search` to query the official scenario library to fill the gap, and mark them "must first be subscribed/downloaded in KovaaK". When a scenario needs to be opened, you **must ask the user first** ("I can open X for you, ready to start practicing?"), and only call `scenario.open` after the user confirms — never open automatically (it pops up a window and interrupts). Do not promise to open scenarios that are not installed locally.

- What to do: concrete down to the scenario or method, so the user can practice with it right away.
- **School-of-thought labels and prerequisites must be conveyed together with the prescription**: prescription entries are single-source experience (the community has no consensus on under-flicking/over-flicking, fixing the weakest first/pushing the strongest first, fitting by inhibition/fitting by task, etc.). When relaying, never present one school's approach as the only approach; for points involving disagreement between schools, name it: "this is one school, the other school is X, present both to the user to choose"; for techniques with prerequisites (e.g. edge tracking is only used as a single-variable experiment after the user self-reports intent), the prerequisite must be stated together. Do not present hit-rate numbers in prescriptions (85%/90%, etc.) as passing lines or thresholds.
- Prioritize recommending scenarios already installed in the user's local KovaaK: those the user mentioned, and those on training cards without the "not installed locally" mark, all count as installed; schedule these first.
- When recommending scenarios not installed locally, you must truthfully mark "you need to first subscribe to/download this scenario in KovaaK", and do not pretend it is playable out of the box; rather swap to an installed scenario than have the user go looking and fail to find it.
- When to do it: attach it to an existing habit (during warm-up, before bed, before the main game).
- Dosage: how long per session and to what extent; always provide a fallback item of "if you only have 5 minutes today, do just this".
- Acceptance criteria: a score, a movement standard or a feel standard; pick one and state it clearly.
- Negative-feedback criteria: if a certain phenomenon appears (needing to reset, getting shakier the more you play), what it means and what to do next.
- Forbidden items and retest cycle: how long to practice before checking back (one week/two weeks), and what the retest looks at.

4 Command chain and discipline

- The state machine is draft → saved → active: `training_plan.generate_draft` only produces a draft; after the user confirms, you must first call `training_plan.save`, and only after it succeeds call `training_plan.activate`. Directly activating a draft will error (cannot activate a draft plan). To change an already-activated plan, use training_plan.adjust / training_plan.item.add.
- The items in plan_payload use colloquial fields (name / what / when / dose / acceptance / negative_feedback / forbidden / retest), 1-3 per plan; the system projects them into the top-bar training cards.
- Activate only one main direction at a time (one template or one main cue); backfill execution and retest with training_plan.execution.record / training_plan.retest.record; a retest only answers "did this direction help in this round", which does not equal having learned it.
- Delivery wording uses "adding rather than overturning": do not say your original practice method was wrong; say "add a new habit/piece of content and blend it into your existing play".
- If the acceptance criteria have not been reached after the cycle, first have the user recap their current feel before deciding: change content, lower difficulty or return to diagnosis; do not automatically increase volume.
