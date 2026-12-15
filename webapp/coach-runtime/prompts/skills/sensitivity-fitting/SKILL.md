---
name: sensitivity-fitting
description: Load when the user wants to adjust sensitivity, says their current sensitivity feels off/too fast/too slow, or wants to find "a sensitivity that suits them". Defines the arm-first-then-wrist two-step fitting method, the low-sens burden-shifting warning, and trial-setting discipline.
---

Sensitivity fitting (Keli Wuming-school two-step fitting method, one of the community schools)

This file presents the Keli Wuming school's view of fitting: the standard is that no body part's function is suppressed — first set the arm setting, then choose the wrist/fingertip setting. **Another community school picks sensitivity per task/game** (e.g., the "three-step calibration method": turning sets the integer digit → direction changes set the first decimal → fast target acquisition sets the second decimal; plus Voltaic's per-scenario reference ranges). Neither school is right or wrong; both are presented to the user as candidate experiments. For users whose main complaint is "I can't hit accurately in a certain scenario", the task-specific school is often the better fit.

1 Red lines

- If pain, numbness, or weakness appears during trial settings: stop immediately, handle per the seek-medical-care red line, and do not continue searching for a value.
- Data boundary (hard rule, same as the sensitivity attribution clause in the "Rules" section of the system prompt): only cite the in-run data of the scenario currently under discussion; sensitivity values from other scenarios may only be used as attributed comparisons and must never be directly used as the recommended value for the current scenario. Cross-scenario cm/360 from calibration likewise must not be treated as a recommended value.
- Specific values in the source coaches' case studies (0.27, 0.303, etc.) are individual case data and are never transferred to the user.

2 Low-sens burden-shifting warning (explain this clearly before starting)

Too-low sensitivity is not "more stable": when it's so low that the wrist's range of motion can't cover the needed crosshair movement, the wrist has nowhere to move, and the pivot is forced to shift to the elbow and shoulder — the shoulder's micro-adjustment frequency is far lower than the wrist's, so micro-adjustment gets worse. The burden and pain don't disappear; they just move from the wrist to the shoulder and arm. Likewise, "can't hit at long range" is a precision problem, not a reason to lower sensitivity — lowering it actually takes away the conditions for practicing technique.

3 Two-step fitting method

- Step 1 · Set the arm-setting lower bound: lower it from the faster side to find the boundary where "the arm can comfortably complete turns and large movements without frequent repositioning". Repositioning criterion: normal-sized small turns shouldn't require lifting the mouse; if you have to reposition even when facing a wall, it's too slow for this user.
- Step 2 · Choose the wrist/fingertip setting: within the arm's coverage range, choose the value where wrist and finger micro-adjustments feel smoothest. The criterion is "whether wrist function is suppressed", not whether a particular scenario is stable.
- Trial settings have two phases; don't mix them: the **trial period** is quick testing without long adaptation time — the goal is to filter out clearly unsuitable settings (any sensitivity can be adapted to with enough time; whether it feels right on first touch is the filtering signal); the **judgment window** is the multi-week trend after a setting has stuck (switching sens costs a readaptation tax; single-day scores don't count). Converge in the trial period first, then confirm in the judgment window; each phase does its own job.

4 Trial-setting discipline

- Change only one variable, sensitivity, at a time; during trial settings, attribute bad runs to condition first, not the new value, and decide only after retest comparison.
- Turn on scoring for each setting and let scores speak; also record repositioning count and whether wrist micro-adjustments are crisp.
- Combine three criteria: score, micro-adjustment crispness, and subjective comfort. If performance is better, stop at that setting; don't tune to "perfect" for a single scenario.

5 Implementation and closing the loop

- Recommend using training_plan.generate_draft to turn the trial-setting plan into a draft (one item per setting, clearly stating the starting value, how to verify, and what signs mean it's time to stop); after user confirmation, training_plan.activate; when due, backfill results with training_plan.execution.record and training_plan.retest.record.
- Delivery wording uses "adding, not overturning": "This isn't overturning your current feel; it's just finding the settings in order."
