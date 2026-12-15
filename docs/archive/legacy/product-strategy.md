# Product Strategy: Phased Capability Rollout for the webapp

> **Deprecated**: This document is an early strategy draft, kept only for historical reference. The current position is defined by `docs/PRD.md` (09-06 revision): core analysis capabilities are free, and monetization is a dual track of an official hosted plan + BYOK.

## Core Decisions

**One product** (the Aiming Cookie webapp), with analysis capabilities opened up in phases. The current scope is flicking (see the scope review in `docs/superpowers/specs/2026-07-05-tracking-coach-design.md`); the tracking analysis code is kept, but its theory is pending a rework; the hand camera is a future extension (not a parallel product line).

See the webapp design spec: `docs/superpowers/specs/2026-07-05-flicking-coach-webapp-design.md`.

---

## Phase 1 (current): flicking MVP

- Upload mp4 + KovaaK's Stats CSV → async analysis → diagnosis + prescription + LLM explanation
- Fair flicking metrics (`decel_frac` / `sparc` / `linearity` / `throughput`, etc.)
- Single-run diagnosis + persisted result history
- **Flow**: finish playing → upload mp4+csv → wait → view results (3 steps)
- Implementation status: Phase 1A-3 complete (worker wired to analyze_flicking_fair_summary + dashboard removed + agent loop + tracking v1 + 4-screen dark frontend + coach chat)

## Phase 2-3 (later)

### Phase 2: multi-session + ④ training plan + trends
- History aggregation → `build_progress_report` → progress trends + ④ progressive training plan
- Support more flicking scenarios

### Phase 3: tracking integration + monetization
- tracking coach v1 rework (based on accuracy / loss_count / off_time / avg_error, spec already written) → integrate into the webapp
- Monetization: subscription (we bundle the LLM key) or free + user-supplied key
- Overseas deployment + Cloudflare (domestic ICP filing not involved for now; see PRD §5.2 / §9.1) — no migration to mainland China

## Known Limitations (Phase 1)

- Video alone cannot detect missed clicks (zero on-screen feedback)
- flicking analysis can only cover hit samples, so there is survivorship bias
- This limitation must be clearly labeled in the UI

---

## Future Extension: Hand Camera + Local Capture (long-term, not merged into the current MVP)

Background capture of mouse events + screen recording + hand camera — provides data that video cannot (see "Value of the hand camera" below), but has the highest barrier to entry; **none of Phase 1-3 depend on it**. The misleading PTC naming in `analysis.py` (it does not directly measure muscle tension) can also only be validated and resolved with the camera at this stage; see tracking-coach spec §2.1 / §6.4.

### Value of the Hand Camera (long-term)

It provides data that no other method can obtain:
- Finger tension while gripping the mouse
- Wrist vs. arm movement ratio
- Finger force pattern when clicking
- Micro-tremors under tension

### Extended Value of Hand Data

**Sports science analysis** (virtually no competitors on the market):
- Fatigue detection — hand micro-tremor amplitude increases after continuous training; suggest a rest cadence
- Grip recognition — claw/fingertip/palm; different grips map to different training methods
- Force pattern — wrist-dominant vs. arm-dominant, directly related to DPI/sensitivity settings
- Muscle compensation — abnormal movement patterns may indicate that a particular muscle is overly tense; give stretching/relaxation advice

**Peripheral recommendations + affiliate commissions**: see "Monetization: data-driven peripheral recommendations" below.

## Local Capture Technical Plan (long-term)

```
Background capture service (Electron/Tauri)
├── Mouse events — pynput (event-driven, near-zero overhead)
├── Screen recording — mss/DXGI hardware encoding (CPU <5%)
├── Hand camera (optional) — OpenCV + MediaPipe (30fps, reduced resolution)
└── Timestamp alignment + data packaging + local storage/upload
```

Estimated combined impact of all three on game frame rate: <3%.

---

## Monetization: Data-Driven Peripheral Recommendations (long-term, Phase 3+; deprecated, not adopted)

> This section is an early concept, not adopted, kept only for historical reference. For the current monetization position, see the PRD.

Not ads, but product recommendations driven directly by diagnosis results. A user seeing "your grip is too strong because your mouse is too heavy" is far more persuasive than seeing an ad.

| Diagnostic signal | Source | Recommendation |
|---|---|---|
| Large hand + fingertip grip | Hand (long-term) | Large mouse (G502, DA V3) |
| Small hand + palm grip | Hand (long-term) | Small mouse (Viper Mini, GPX) |
| Wrist-dominant + high DPI | Hand + config | Control (rough) mousepad |
| Arm-dominant + low DPI | Hand + config | Speed (smooth) mousepad |
| Excessive grip force detected | Hand (long-term) | Lightweight mouse + grip tape |
| Frequent overshoot in deceleration phase | flicking | Sensitivity may be too high or mouse too heavy |
| Micro-tremors increase with training | Hand (long-term) | Suggest a rest cadence; can promote ergonomic accessories |
| Excessive wrist ulnar deviation | Hand (long-term) | Ergonomic mouse or mousepad height adjustment |

### Synergy Value (long-term, hand + video analysis)

- **Cross-validation**: when deceleration-phase SPARC is low, does the hand camera simultaneously detect increased grip force → validation rather than speculation
- **Causal inference**: flick overshoot → at the same moment the hand shows joint hyperextension → "the overshoot is caused by excessive grip force"
- **Prediction**: hand micro-tremor amplitude increases → does subsequent flicking performance decline
- **Closed-loop advice**: not just "you're tense", but "you're tense, and your grip is a claw grip; switching to a lightweight small mouse will help"

> Note: an early version attached PTC to the synergy value as a "muscle tension coefficient". **Corrected** — PTC is actually miss-frame acceleration-error density (see tracking-coach spec §2.1) and does not directly measure muscle tension, so the validation path "when PTC is high the hand is shaking" does not hold; the correct synergy signal should be based on fair flicking metrics such as SPARC + the hand camera.

## Architecture Layers

```
Data capture layer (game-agnostic)
├── Video analysis (CV) → target positions, view pan trajectory
├── KovaaK's Stats CSV → kill timestamps, hit/miss, TTK, metadata
├── Mouse event capture (long-term) → click timestamps, crosshair movement trajectory
└── (Optional/long-term) hand camera → hand pose, grip force analysis

Analysis engine layer (scenario-agnostic)
├── flicking analysis (main line) → deceleration-phase quality, SPARC, submovement, throughput, miss rate
├── tracking analysis (early, pending v1 rework) → accuracy, loss_count, off_time (PTC/J-E/TBR deprecated)
├── Hand analysis (long-term) → grip recognition, wrist deviation, micro-tremor detection, movement patterns
└── Synergy analysis (long-term) → multimodal cross-validation, causal inference, closed-loop advice

Presentation layer
└── webapp frontend (Next.js + Tailwind, Cursor-style design system)
```

The data capture layer can have multiple sources, and the analysis engine layer abstracts over data formats, so it is not locked to any single capture method. This way, adding support for a new game later only requires adding a new capturer, with no changes to the analysis logic.
