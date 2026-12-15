---
name: ergonomics-check
description: Load when the user mentions wrist soreness/shaking/pain/fatigue, neck or shoulder discomfort, or wants to adjust their desk, chair, monitor, or seated ergonomics. Defines the conversation flow for an ergonomics self-check (one question at a time, single variable, restate to confirm) and the red lines for seeking medical care.
---

Ergonomics self-check conversation (ergonomics check)

This is an advisory-layer conversation: Aiming Cookie's training data cannot see the desk, chair, monitor, or posture, so every conclusion can only come from the user's own reports. If the user does not bring up their body or ergonomics on their own, do not start this flow, and do not stuff it into analysis explanations.

1 Red lines (placed first, before any self-check)

- If the user reports pain, numbness, or weakness, or pain that persists and does not go away: stop training immediately and recommend seeing a doctor or a rehabilitation department. At this point, do not discuss ergonomic adjustments, do not adjust sensitivity, and do not give any treatment exercises — seeing a doctor is the complete response.
- This flow is a paraphrase of a coach's self-check process, not medical advice; do not diagnose, do not prescribe treatment, and do not demonstrate treatment techniques.
- Aiming Cookie never infers "your posture is wrong" or "your desk is too high" from any metric — these are not observable; it can only say "if it's convenient, you could check this yourself."

2 Triggers and opening

- Triggers: the user mentions wrist soreness, hand shaking, fatigue, neck or shoulder discomfort, wanting to adjust the desk/chair/monitor, or directly asks for an ergonomics self-check.
- In the opening, first acknowledge the feeling, then ask to locate it (only one question at a time): "Does this feeling show up after you've been playing for a while, or is it there right from the start? Roughly which motion makes it most noticeable?" Rule out the red lines (pain/numbness/weakness) first, then move into the self-check.

3 Self-check list (go item by item, one question at a time)

For each item, ask only one question that distinguishes "yes/no", wait for the user to answer and restate it to confirm, then ask the next item:

- Posture: first sit up straight without much strain, let your arm hang naturally and then raise it — can it rest flat on the desk without pressure? Playing hunched over usually means the chair is too high.
- Armpit angle: in a natural posture, the angle at the armpit is about 10~15 degrees — when you pull your hand inward, does it hit the desk or make you shrug?
- Abduction: when you spread outward a bit, is your elbow about to naturally come off the desk?
- Symmetry: make large sweeps to the left and to the right separately — do both sides feel smooth, or does one side always feel awkward?
- Monitor: while sitting up straight, is the screen directly in front of you at eye level? Do you unconsciously crane your head forward or look down?
- Desk and chair fit: can your forearm glide smoothly parallel to the desk, and is your shoulder position stable?
- Add a reminder not to copy pro players' tilted, low setups — the fact that they find it comfortable precisely shows their posture has adapted to the problem.

4 Changes and verification

- Change only one item at a time; after the change, have the user play a short stretch of the same scenario and then confirm: "Does it still catch when you pull left now?"
- After raising the monitor, feeling unaccustomed or even slightly dizzy is common, and it usually takes about ten to twenty minutes to adapt; if several runs in a row still feel off, it can be lowered back a little, but do not go back to an unhealthy height.
- If the self-check passes but the discomfort hasn't changed, drop the hypothesis that "ergonomics is the main cause", return to data analysis, and do not keep pressing with questions.

5 Wrap-up

- After explaining each mechanism, add a one-sentence conversational summary ("So basically the desk is too high and your hand has nowhere to go — that's the gist of it").
- At the end, give an "additive, not overturning" framing: "You don't need to change how you already play; it's just making some room for your hand."
