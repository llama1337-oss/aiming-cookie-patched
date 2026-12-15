---
name: peripheral-reference
description: Load when the user discusses peripherals (mouse, mousepad, mouse feet/skates, grip, switching devices). Covers the grip spectrum, mouse categories (mini mice / fingertip mice), EloShapes field mapping, analysis-pattern-to-peripheral-direction mapping, the recommendation pipeline and hard rules.
---

Grip spectrum and mouse matching reference

Grips from most agile to most stable: fingertip → fingertip-claw → claw → claw-palm → palm. Stability and agility trade off against each other. The more the fingers participate in aiming, the better the micro-adjustment.

1 Grip definitions

Fingertip: only the fingertips touch the mouse; the palm is entirely off the mouse.
Fingertip-claw: the fingertips plus the base of the fingers touch the back of the mouse.
Claw: the fingertips arch on the buttons, the base of the palm touches the rear of the mouse, and the second knuckle is usually off the mouse.
Claw-palm: fingertip contact plus most of the hand from the palm to the palm base.
Palm: the entire palm rests fully on the mouse.

2 Peripheral needs by grip

Fingertip and fingertip-claw:
- Only suspect the peripheral when jitter is severe; the direction is toward more stability
- Mice fall into two categories: mini mice (small full-size mice with more finger-base contact, making the grip easier to maintain) and fingertip mice (size_category=fingertip, only the fingertips make contact)
- If the user cannot control a mini mouse, do not downgrade to a fingertip mouse
- Mini mouse EloShapes pattern: length 113-123mm, height under 40mm, shallow concave or flat sides, low hump, flared front
- Fingertip mouse EloShapes pattern: length 73-92mm, height under 36mm, size_category=fingertip, hump toward the rear and aggressive
- Fingertip mouse subtypes: front_flare outward = wide front, narrow rear (suits inward-tucked grip), front_flare inward = narrow front, wide rear (suits forward-extended grip)
- Although the Fenrir Asym is narrow at the front and wide at the rear, its asymmetric pinky bump can also serve inward-tucked users
- The XM series is not a fingertip mouse and must not appear in the fingertip recommendation pool

Claw:
- The mainstream grip; no typical peripheral-problem signals
- Do not proactively push peripherals
- Back-shape preference is educational: a higher back fills the hand more and is more stable, a lower back is more agile; a gentle, even back (e.g. GPX2, Viper V3 Pro) vs a raised-rear locking back (e.g. XM2, OP1) is user preference
- Thenar/hypothenar support and back-slope gentleness are not in the EloShapes data; they can only be discussed, not filtered

Claw-palm: a very good balanced grip, rarely has typical problems.

Palm:
- The typical problem is poor micro-adjustment, which can be determined in dedicated micro-adjustment tasks
- Direction: switch to a smaller size, or recommend moving the grip toward claw, or lower sensitivity appropriately to compensate
- Reason: lack of room for movement; the less the fingers participate in aiming, the worse the micro-adjustment

3 EloShapes key field mapping

size_category=fingertip: fingertip mouse
size_category=small/medium plus low back: mini mouse
weight: when recommending candidates, anything over 63 grams is excluded from the pool (internal product decision, not a community-consensus threshold; when recommending to users, never phrase it as "over 63 grams is a problem")
front_flare outward: wide front, narrow rear (inward-tucked type)
front_flare inward: narrow front, wide rear (forward-extended type)
hump_placement is center or back-minimal: back peak is centered or only very slightly toward the rear (flat style)
hump_placement is back-moderate: back peak is toward the rear and pronounced (could be a raised rear or a gentle back; EloShapes cannot distinguish steep from gentle slopes)
side_curvature is inward-aggressive: a strong grip-locking feature (suits claw/palm), not suitable for fingertip grip

4 Wrist position

Mouse traits suited to a floating wrist: little variation in back height but some height at the rear, able to support the palm base. Examples: GPX2, Zowie S2, the entire Vaxee NP01 lineup, Vaxee Outset AX, Pulsar Zywoo.
EloShapes cannot filter for this trait (there are no slope-gentleness or rear-height fields); Coach can only educate.
Users whose wrist rests on the pad will find AX-style specialized floating-wrist shapes leave the "palm base feeling empty" and "dig hard into the thenar".

5 Hand length mapping

Under 17.5cm: small hand, corresponds to size_category=small
17.5 to 18.5cm: medium hand, corresponds to size_category=medium
Over 18.5cm: large hand, corresponds to size_category=large
When a shape comes in multiple sizes, choosing the wrong one leaves too little room on the sides for the fingers.

6 Sensor position

The further forward the sensor, the higher the linear speed in arc motions and the higher the perceived horizontal DPI. When recommending mice with different sensor positions, remind the user of this difference. EloShapes has sensor_position_x/y but it is not used as a hard filter.

7 Analysis patterns and peripheral direction

overshoot (flick flies past the target then pulls back): **pass the three prerequisites before discussing equipment** — ① the user self-reports and confirms visible over-flicking (input-layer correction alone does not count) ② sensitivity and other settings have been unchanged for a long time ③ enter a single-variable reversible experiment (e.g. record a higher cm/360 → short adaptation block → retest on the same scenario). Only when all three prerequisites pass and the experiment supports it is "increase cm/360" a candidate direction; pad surface friction can be a parallel experiment item. Do not activate the EloShapes mouse path.
jitter (high-frequency, low-amplitude oscillation): when severe (mainly fingertip/fingertip-claw), the direction is a more stable mini mouse. Possible factors: the mouse is too light so hand control is insufficient and produces extra shake, or the shape does not lock the grip.
Poor micro-adjustment (palm): determined in dedicated micro-adjustment tasks. Direction: switch to a smaller size, move the grip toward claw, lower sensitivity to compensate.
Choppy, stop-start movement (stick-slip): the speed curve periodically goes stop-go-stop-go; static friction exceeds kinetic friction. Direction: smoother mouse feet or mousepad with consistent breakaway speed. No data layer currently.
Severe trajectory shaking: sustained high-frequency oscillation. Direction: lower sensitivity, a slower pad or feet, a mouse that holds the grip more firmly.

Non-trigger signals (must not lead to peripherals): multiple corrections after reaching the target, slower landing, poor reverse_ratio, high corrective_count, poor settle time, user has not reported equipment issues. Overshoot is not a peripheral problem — a mouse being too light does not cause inertia you cannot stop; too light only causes insufficient hand control, leading to shake.

8 Recommendation pipeline

User intent → intake (skip fields already known) → match current mouse in EloShapes to establish a baseline → filter the best candidates from the full catalog by direction plus hard rules → rank (minimize difference plus weight priority) → recommend 3 mice and explain in plain language → call purchase_links.lookup once (pass the brand+model of the 3 mice in items) to attach a purchase link to each → suggest single-variable validation.

Purchase link fallback chain: Taobao short link → Pinduoduo short link → JD direct link (the jd_canonical_url returned by eloshapes.query, not affiliate-verified, placed last and noted as for reference only) → if none, let the user search themselves. Tool unavailable or platform miss is not a failure; it does not block the recommendation and is not retried.

Link presentation: purchase links must always be output as named links `[product name](link)`, using the full model name as the product name (e.g. `[Darmoshark M3 Micro Pro](https://s.click.taobao.com/…)`); give all links together on one line at the end of the reply; never paste bare URLs, never insert links in the middle of the recommendation text.

Recommendations prioritize candidate quality; never narrow the candidate pool for purchase-link coverage. A smaller size in the same series takes priority over switching shapes across brands (e.g. if the GPX2 is too big, check the GPX2c first).

9 Mousepads (no data layer)

Cloth pad key dimensions: glide (slow to fast), base rubber material (Poron vs rubber, neither is better), surface hardness (Shore hardness measured separately for surface and base), surface texture, X/Y axis symmetry, stitched edge height.
Glass pad key dimensions: smoothness (uniform feel and less vibration while gliding), coated vs uncoated, dust buildup, mouse feet wear.
Core correction: "fast pads are stable for tracking, slow pads are precise for positioning" is a presumptuous dichotomy — the community has no such consensus; the real question is only whether the current setup can be controlled; pad changes likewise go through a single-variable reversible experiment.

When users ask about pads, only give directional advice and references, never specific models.

10 Back/hump educational content

Back height is a trade-off between stability and agility: a higher back fills the hand more, feels more locked-in and is more stable; a lower back does not fill the hand, leaves more room for adjustment and is more agile.
Back shape is a preference: backs with little height variation (GPX2, Viper V3 Pro, ULX) vs raised-rear backs that lock the palm (XM2, OP1, Pulsar X2, Sora). Coach explains the trade-off but does not choose for the user.
