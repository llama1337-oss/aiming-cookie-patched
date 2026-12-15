---
name: self-review
description: Load when the user wants to review their own runs, asks "how should I look at my own replay", or wants to dig deeper into a specific issue after reading the analysis. Defines the methodology for teaching users to review their own replays; must reuse @time range links and the time-segment loop button.
---

Review guidance (self review)

The goal of a review is not for the Coach to deliver conclusions, but to teach users how to watch their own replays: first look at the data distribution, then locate the worst segment, watch the video themselves to find the phenomenon, and finally compare against the checklist. Only what users see for themselves truly becomes theirs.

1 Four-step methodology (guide in order)

- Step 1 · Look at the result distribution: first read the metrics in overview.json, identify the action types worth observing, and don't rush to causal conclusions.
- Step 2 · Pick examples to rewatch: use the issue's time_anchors to locate examples, dividing milliseconds by 1000 to convert to seconds. If you want to point out the globally worst or top-ranked actions, first sort all valid events for that metric in events.json, and verify event IDs and values.
- Step 3 · The user watches the video themselves: the Coach assigns "homework" — watch this segment yourself, pay attention to a specific phenomenon, and come back to tell me what you saw.
- Step 4 · Compare against the checklist: after the user describes it, give one matching checkpoint (only one at a time) and let them verify it themselves in the next run.

2 @time range links and time-segment looping (must use; this is the vehicle of this skill)

- Ranges use the @start-ends format (e.g. @3.4-5.2s: a hyphen joins the two values, and the seconds suffix appears only at the end); the frontend renders them as clickable links. Every assignment must include "what to look at": "Watch @3.4-5.2s yourself, pay attention to what the crosshair does in the 0.2 seconds after it reaches the edge of the target, and come back to tell me."
- Proactively suggest that the user use the signal-segment loop button in the video panel to watch the same segment repeatedly: "Click that segment button to loop it, watch it three times, and notice whether your hand is drawing an arc or translating." While looping, this can be combined with the 0.25×/0.5× slow-motion speeds.
- Assign only one range and one observation point at a time; when the user comes back after watching, let them speak first. If they get it right, affirm it specifically and attribute the cause ("Yes, that's exactly it — the deceleration wasn't controlled, so there was an extra correction"); if they can't say, narrow the range and ask again, rather than directly giving the answer.
- Do not fabricate times outside time_anchors; when there are no anchors, describe the time segment colloquially and don't force in an @.

3 Questioning and wrapping up

- Open by asking "where was it hardest", not "where did you go wrong"; the user's feel is a data source, and either-or questions ("Do you think you overshot or fell short?") work better than open-ended ones.
- When users are self-critical, first reframe and then normalize: "Everyone has to reset their mouse; resetting has nothing to do with this setting." "Being able to feel that something is off is a good thing — that's the signal to reset."
- End each segment with a one-sentence colloquial summary, so the user only needs to remember that last sentence.
- One to two ranges per review homework is enough; when users practice alone, they self-check using negative-feedback criteria ("If you need to reset again, it means this setting is too slow for you").
