# Static CV Approach Survey: Generic Target Detection in KovaaK Videos (GitHub/Open Source)

Date: 2026-08-16 · Author: CV research subagent · Status: survey + real-footage testing on four runs complete (untracked file, not committed)
**Constraint update (confirmed by Diandian): this product is non-commercial, so AGPL-3.0 is usable. Licenses are noted for information only, not used as a filter. Re-evaluate if commercialized in the future.**

## 0. TL;DR

- The ready-made weights of the **only community project on the same problem**, [Ngambarde/aim_trainer_analysis](https://github.com/Ngambarde/aim_trainer_analysis) (AGPL-3.0, 2 stars, unmaintained since 2025-06), **cannot be used directly**: in testing, **humanoid targets got zero detections** (still 0 with conf lowered to 0.10; its dataset is entirely spherical targets), and the median conf on black capsules is only 0.57. Shape coverage is a hard flaw that tuning cannot fix.
- **ONNX Runtime is the unlocker for the YOLO route**: the community weights (actually YOLO11n-seg; the README's claim of YOLOv8 is wrong) take 231-266ms/frame on PyTorch CPU → ONNX at **square 960px takes only 82-93ms/frame, with detections identical to PyTorch** (per-frame conf identical to two decimal places; export is lossless). Feasible within the 160s budget but with no headroom (every-other-frame sampling 148-167s).
- **Pure OpenCV "Lab K-means dominant-color auto-calibration" works on all four runs (including humanoid)**, 39-66ms/frame, zero new dependencies, every-other-frame 70-119s, comfortably within budget. It is a "data-driven auto-calibration" upgrade of the existing detector family, not an external dependency.
- **Recommend a dual track**: short term, ship the classic auto-calibration (fast, generic, zero dependencies); in parallel, use the Ultralytics ecosystem (now usable under AGPL) as infrastructure for a **self-training route** — train a YOLO11n covering all three shapes using pseudo-labels from the classic detector + CC BY 4.0 datasets, deploy via ONNX, as an upgrade component for scenarios where the classic route fails (textured backgrounds, etc.).
- Tracking: Ultralytics ships built-in BYTETrack/BoT-SORT integration (`model.track`), usable now that AGPL is cleared; as standalone packages there are MIT-licensed BYTETrack/OC-SORT.

## 1. Problem and Method

Requirements: 1080p60 KovaaK recordings, three target shapes (sphere/vertical capsule/humanoid) × any color × any solid/split-color background; target spawn/death events; local CPU; per-run budget ~160s; Windows desktop app packaging; non-commercial product (AGPL usable).

Method: GitHub/API survey of candidates → sampled comparison of two representative routes (community fine-tuned model vs pure OpenCV auto-calibration) on **real footage from four runs** + IoU cross-validation + ONNX deployment testing + export fidelity verification.

## 2. Candidate List

### 2.1 Community Projects on the Same Problem

| Project | stars | License | Maintenance | Notes |
|---|---|---|---|---|
| [Ngambarde/aim_trainer_analysis](https://github.com/Ngambarde/aim_trainer_analysis) | 2 | AGPL-3.0 (now no obstacle) | Unmaintained since 2025-06 | Same problem: KovaaK video → target segmentation + OCR + flick/adjust metrics. Repo includes `Models/best.pt` (fine-tuned on YouTube footage, **architecture is actually YOLO11n-seg**, 2.83M params). Lessons: nano>medium (small dataset), center 1024² crop to avoid HUD, square-crop training (see §3 square effect), prioritize preserving resolution in imgsz |
| RefleK's (Reddit desktop app) | — | Source not found | — | Automatic session stats tracking, not video CV, different lane |
| Aimmy / YOLO aimbot ecosystem | — | Mixed | — | Real-time cheat software, unsuitable for a product; only proves real-time CPU detection with small domain models is feasible |

**Conclusion: no ready-made project is directly usable commercially; ready-made weights have incomplete shape coverage (zero humanoid detections in testing). The project's value lies in its empirical data and, now that AGPL is cleared, as a code reference.**

### 2.2 Lightweight General Detection Models (licenses noted only)

| Model | License | stars/maintenance | CPU reality | Notes |
|---|---|---|---|---|
| Ultralytics YOLOv8/11/26 | AGPL-3.0 | Largest ecosystem | 82-93ms/frame in this round's tests (ONNX 960 square) | **Preferred ecosystem for the self-training route**: integrated training/export/tracking; product runtime needs only onnxruntime+weights (do not ship the torch training stack) |
| YOLOX (Megvii) | Apache-2.0 | 10.6k, maintained 2025-06 | nano+ONNX/OpenVINO can reach 50+ FPS (community) | Ecosystem/toolchain weaker than Ultralytics; advantage shrinks now that AGPL is cleared |
| RF-DETR (Roboflow) | Apache-2.0 | 9.0k, active 2026-08 | Nano ~0.6s/frame (CPU tested) | Accurate but too slow, eliminated |
| PP-YOLOE / RT-DETR | Apache-2.0 | Paddle family | — | Drags in the whole Paddle stack, packaging-unfriendly |
| YOLO-NAS | Code Apache-2.0, weights have separate restrictions | Deci family | Medium | Weight licenses need item-by-item review |

Key fact: **COCO pretrained classes have no "aim trainer target" class**. Verified in testing: COCO yolo11n run directly on 54006 gives only 1.3 detections/frame (kite×22 / sports ball×17 random hits) vs 3.8-4.3 for the fine-tuned model. **Every model route requires fine-tuning; there is no "download and use".**

### 2.3 Trackers

| Tracker | License | stars | Notes |
|---|---|---|---|
| Ultralytics `model.track` (built-in BYTETrack/BoT-SORT) | AGPL-3.0 | — | Easiest integration now that AGPL is cleared |
| BYTETrack | MIT | 6.6k | Association algorithm is ~100 lines, can be absorbed in-house |
| OC-SORT | MIT | 1.1k | Strong on nonlinear motion; targets spawn/die teleport-style, so little difference |

### 2.4 Mature Zero-Training Libraries

- OpenCV `saliency`: noisy on flat-color synthetic scenes, worse than clustering.
- **There is no off-the-shelf "automatic color clustering detection" wheel**; Lab/HSV K-means dominant color + residual threshold is the industry-standard approach (this round's candidate B, under 100 lines).
- Kornia (Apache-2.0) drags in a PyTorch dependency, not worth it; scikit-image (BSD-3) felzenszwalb is a fallback classic route.

### 2.5 Datasets (Self-Training Fuel)

Multiple KovaaK target datasets on Roboflow Universe (kovaaks-basic, kovaak, target-image-segmentation-data, etc.) are all **CC BY 4.0** (commercial use allowed, attribution required). **Note: all are spherical targets; no humanoid target dataset was found** — humanoid samples for self-training must come from pseudo-labels on our own videos or manual annotation.

## 3. Real-Footage Testing (Full Four-Run Matrix)

Environment: Ryzen 7 5800H (8C16T) · OpenCV 5.0 / ultralytics 8.4 + onnxruntime 1.28 CPU · sampled frames skip first/last 10% · central 88% crop to avoid HUD · read-only copies of footage at `E:\DevCache\temp\cv-eval\videos\`.
Candidate A = community `best.pt` (YOLO11n-seg, ONNX deployment, square 960, conf 0.25); Candidate B = Lab K-means (K=6, 60-frame calibration, share ≥4% treated as background) + half-resolution distance threshold (30) + connected-component shape filtering.

### 3.1 Four Runs × Two Routes

| Video (ground truth) | B detections/frame | B zero-detection frames | B ar(h/w) | B ms/frame | A detections/frame | A median conf | A ms/frame |
|---|---|---|---|---|---|---|---|
| 54006 red sphere × cyan sky (hardest) | 3.21 | 2/100 | 0.87 (sphere✓) | 66 | 3.17 | ~0.7-0.8 | 93 |
| 54004 black sphere × white background | 2.64 | 7/100 | 0.667 (flattish⚠ pending manual check) | 53 | 4.14 | 0.61 | 92 |
| 54008 black capsule × white background (single centered target, ground-truth ar 0.33-0.47 w/h) | 1.33 | **0/100** | **2.96 (= reciprocal of ground truth✓)**, centroid near center✓ | 62 | 1.17 (square)/1.31 (rectangular 1280) | 0.574 | 82 |
| 53993 red humanoid | 2.28 | 1/100 | 0.368 (flat/wide⚠ pending manual check, possibly T-pose) | 39 | **0.00 ❌ (still 0 at conf 0.10)** | — | 84 |

- Cross-validation (same frame IoU>0.4): **80% of B's detections on 54006 are confirmed by A**; A-only detections on 54008 = 0.
- **Zero humanoid detections is the death sentence for the community weights**: the author's dataset is entirely spherical targets, and the README explicitly says "targets are all spherical". The three-shape requirement mandates self-training.
- B's detections on 54004 (2.64) are lower than A's (4.14): small black spheres may be cut by the area threshold or merged with dark HUD elements — needs a manual look at the visualizations to decide; does not affect the conclusion that "red/black spheres are detectable".

### 3.2 Deployment Testing (Key Numbers for the YOLO Route)

| Deployment | Input | ms/frame | 54006 detections/frame | Notes |
|---|---|---|---|---|
| PyTorch | 1280 square | 231-266 | 3.77-4.29 | Baseline |
| **ONNX Runtime** | **960 square** | **82-93** | **3.17** | **Sweet spot: detections ≈ PyTorch@960, within budget** |
| ONNX Runtime | 1280 square | 163-203 | 3.83 | Over budget |
| ONNX Runtime | 1280×736 rectangular | 52-56 | 2.45 | ⚠Rectangle trap: detections drop by 1/3 (model was trained on square crops, see below) |
| ONNX Runtime | 960×544 rectangular | 26-30 | 1.59 | Same as above; capsule scenario drops to 0.28 |

Three testing findings (all pitfalls/keys):
1. **Export fidelity is lossless**: on the same frame with the same input, ONNX and PyTorch produce identical detection counts and conf (same to two decimal places). The speedup is real (PyTorch→ONNX 4.6×).
2. **Square/rectangular letterbox trap**: at the same content resolution, square input gives 3.77 detections vs 2.40 for rectangular. The cause is that this model was trained on 1024×1024 square crops, so rectangular input is out of distribution. **When self-training, the input shape must match the inference shape.**
3. **Downgrading imgsz kills small targets**: at 640, detections on 54006 drop 4.29→1.63. Small targets require ≥960 effective resolution.

Budget conversion (60s@60fps = 3600 frames):
- Route B: all frames 140-238s (54006 slightly over); **every other frame 70-119s ✓ comfortable** (event granularity 33ms).
- Route A (ONNX 960 square): all frames 295-335s ✗; **every other frame 148-167s (borderline)**; 896 square or every 3rd frame can reach ~100-130s ✓ (event granularity 33-50ms).

### 3.3 COCO Zero-Fine-Tuning Verification

COCO yolo11n @1280 run directly on 54006: 1.3 detections/frame (kite 22 / sports ball 17). Unusable; fine-tuning is required.

## 4. Recommended Route (Revised After AGPL Clearance)

**Dual track: ship classic auto-calibration immediately in the short term; in the medium term, self-train a three-shape model with the Ultralytics ecosystem as an upgrade component.**

1. **Short term (shippable this week)**: K-means(6) × 60-frame calibration → clusters with share ≥4% are background → Lab distance threshold → existing connected-component/shape filtering → existing event logic. OpenCV-only, 39-66ms/frame, passes all four runs (including humanoid, where the community model is blind). Immune to "any color" by construction (ignores hue, only looks at distance from background) — which is exactly the root cause of the afternoon HSV prototype failing on red target × gray sky.
2. **Medium term (self-trained YOLO11n-seg, Ultralytics ecosystem)**:
   - Data: Roboflow CC BY sphere-target datasets + **pseudo-labels produced by route B on our own videos** (including humanoid/capsule — external datasets lack these two classes) + manual spot-check corrections;
   - Train with square input, preserving ≥960 effective resolution (both pitfalls in §3.2 come from this);
   - Deploy with only onnxruntime + ONNX weights (~50MB class); **do not ship the torch training stack with the product**;
   - For tracking, use `model.track` (BYTETrack) directly or absorb the MIT ByteTrack association algorithm;
   - Trigger condition: route B fails in beta on real-world scenario diversity (textured backgrounds, target color same as a background cluster), or robustness beyond the "flat-color world assumption" is needed.
3. **Do not adopt**: the community's ready-made weights (zero humanoid detections), RF-DETR/Paddle family (slow/heavy), COCO pretrained used directly (no target class).
4. Ngambarde project code (AGPL now no obstacle): crosshair motion–Hungarian matching and the flick/adjust state machine are isomorphic to Coach's existing approach and can serve as a reference for independent reproduction.

### 4.1 License overview (informational only, not a filtering criterion; all usable for non-commercial products)

| Component | License | When commercialized |
|---|---|---|
| OpenCV / numpy / scikit-image | Apache-2.0 / BSD | ✅ No issue |
| Ultralytics YOLO (code + self-trained weights) | AGPL-3.0 | Must buy a commercial license or open-source the entire desktop app |
| YOLOX / RF-DETR architecture | Apache-2.0 | ✅ |
| BYTETrack / OC-SORT | MIT | ✅ |
| Roboflow Universe KovaaK dataset | CC BY 4.0 | ✅ Attribution required |
| Ngambarde best.pt (third-party AGPL fine-tuned weights) | AGPL-3.0 derivative | Already eliminated technically due to zero humanoid detections |

## 5. Risks and unverified items

- No human ground truth: A/B accuracy relies on cross-validation (80%/71% agreement) + visual manual spot checks. **B's under-detection on 54004 (2.64 vs 4.14) and B's ar=0.368 (flat and wide) on 53993 require a human to inspect the images and decide** (images saved in the out\ directory).
- Route B assumes "background = a few dominant colors": textured backgrounds/dynamic skies will break it — this is the trigger condition for mid-term YOLO.
- Route A (after self-training) is right at the budget limit: every-other-frame 960 square takes 148-167s; needs 896/every 3rd frame to leave headroom; compounds when multiple runs are queued.
- ONNX rectangle trap and imgsz downgrade pitfall: the self-trained model's input shape must match deployment, and effective resolution must be ≥960.
- Community datasets have no humanoid targets: self-trained humanoid samples rely entirely on our own pseudo-labels, and first-round quality determines the upper bound of humanoid detection.
- Not tested this round: GPU path (product positioning is CPU-first); impact of KovaaK compression parameter changes (bitrate) on both routes.

## 6. Artifact locations

- Report: repo root `static-cv-github-survey-2026-08-16.md` (this file, untracked)
- Test scripts: `E:\DevCache\temp\cv-eval\scripts\{eval_yolo,eval_bgsub}.py`; benchmark/ablation code lives in heredocs within the temporary venv session (can be solidified as needed)
- Results/visualizations: `E:\DevCache\temp\cv-eval\out\{yolo,bgsub}-{54006,54008,bgsub-54004,bgsub-53993}\` (box-drawn JPGs + summary.json)
- Models: `E:\DevCache\temp\cv-eval\ngambarde-best.pt` (6.2MB), `ngambarde-best.onnx` (11.3MB, dynamic)
- Isolated environment (ultralytics+onnxruntime): `E:\DevCache\temp\cv-eval\venv\` (did not touch the repo .venv / requirements / product code)
