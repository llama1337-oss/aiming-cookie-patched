<div align="center">

<img width="96" src="design/opendesign-landing/logo.png" alt="Aiming Cookie logo" />

# Aiming Cookie

**A locally run AI aim coach for FPS**

[![License](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/badge/release-v1.3.2-green.svg)](https://aimingcookie.com)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6.svg)](#quick-start)
[![Website](https://img.shields.io/badge/website-aimingcookie.com-FF6B2C.svg)](https://aimingcookie.com)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](docs/DEVELOPMENT.md)

**Simplified Chinese** · [English](README.en.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/opendesign-landing/hero-shot-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="design/opendesign-landing/hero-shot-light.png">
  <img width="820" alt="Aiming Cookie main interface: Coach conversation, video timestamps and data citations" src="design/opendesign-landing/hero-shot-dark.png">
</picture>

| ⬇️ [Download the latest version](https://aimingcookie.com) | 🚀 [Quick Start](#quick-start) | 📚 [Development Docs](docs/DEVELOPMENT.md) | 🧩 [Knowledge Base SDK](sdk/knowledge-pack/SPEC.md) |
| :---: | :---: | :---: | :---: |

</div>

---

Built for serious trainees of KovaaK's FPS Aim Trainer: by the time you finish a run, it has already gone through your mouse trace, run telemetry, kill records and recording, and can tell you what went wrong, by how many degrees you were off, and what to practice next.

No scoring, no mysticism — all evidence comes from your own machine, and analysis and data stay local.

## 🆕 Knowledge Base SDK Now Open (2026-09-20)

Coach's aiming knowledge is no longer limited to the official set. We have turned the entire knowledge system into a **replaceable open format**: if you know aiming — a coach, a content creator, a hardcore player — you can package your own knowledge as a "knowledge pack" and, after importing it into Aiming Cookie, **replace the official knowledge wholesale**. What Coach teaches and which training it recommends all follow your system; the official knowledge base always remains the built-in default profile, switchable back with one click, broken packs automatically fall back, and analysis is unaffected.

- Want to build your own knowledge base: start with the [Knowledge Base SDK Specification](sdk/knowledge-pack/SPEC.md) ([English](sdk/knowledge-pack/SPEC.en.md)); tweak the [template pack](sdk/knowledge-pack/template/) and it is ready to import
- Data reference document: spells out, category by category, what data AC captures, where it comes from and what it reflects — a prerequisite for writing "data → phenomenon" mapping rules ([Chinese](sdk/knowledge-pack/docs/data-reference.md) / [English](sdk/knowledge-pack/docs/data-reference.en.md))
- The official diagnostic rules ship with the product in the same format (`knowledge/mapping/`) and are the best reference sample; the validator CLI is provided with the repository

---

## Why We Built This

Aim tools on the market come in only two kinds: **data dashboards** (they give you KPS/hit rate but don't say why) and **feel-based teaching** (they can tell you why but can't see your data).

Aiming Cookie's stance is: **a coach must look at the evidence before speaking.** It breaks a training run into four streams of evidence, measures with a deterministic pipeline, "looks" at targets with a vision pipeline, and finally lets the LLM coach teach using these facts — every judgment can be traced back to specific data, and whatever it can't back up, it says it doesn't know.

## How It Works

```
You play a run of KovaaK
      │  (fully automatic, no action required)
      ▼
┌─────────────────────────────────────────┐
│  Multi-source evidence capture            │
│  Run telemetry · Stats kill table ·       │
│  Performance counts · Raw Input trace · Recording │
└─────────────────────────────────────────┘
      ▼
┌─────────────────────────────────────────┐
│  Deterministic analysis + general vision CV │
│  Kinematic metrics · Target detection · Hit determination · │
│  Offset vectors · Target-switching rhythm · Tracking error │
└─────────────────────────────────────────┘
      ▼
┌─────────────────────────────────────────┐
│  AI Coach explanation                    │
│  Read real data → Point out issues → @ video clips │
│  → Give training advice → Record progress │
└─────────────────────────────────────────┘
```

## Core Capabilities

### 🎯 Millisecond-level Telemetry — The Core Differentiator

A score panel only tells you "how well you did"; telemetry can answer "what actually happened in the scene and with your hand":

- **Fully automatic capture**: KovaaK kill tables, score counts, run telemetry and window recordings are automatically stored with each run, available as soon as you finish; source files are fingerprint-verified, so even a single changed byte is detected
- **Complete ground truth for targets**: when each target appears, where it is, how it moves, how big it is, and when it is eliminated — all from the game's own data, not estimated from the screen; sizes are taken directly from the scenario definition
- **Windows Raw Input** (opt-in authorization): real OS-level mouse signal at a 1ms sampling rate — not an approximation interpolated by the game
- **Metrics computed directly from ground truth**: hit/miss for every shot, angular error at the moment of a kill, tracking error curves, target-switching time — derived directly from "target ground truth + native input"; telemetry is authoritative for hit criteria, and angle measurement is precise to the sub-degree level
- **One shared millisecond timeline**: all evidence is mutually aligned, so every second Coach points to matches the footage

### 👁️ General Vision Analysis — A Fallback and Supplement That Can See Targets

For runs where telemetry is unavailable (old saves, special scenarios), the vision pipeline can independently reconstruct evidence from the recording:

- **Full scenario coverage**: all four major categories — static clicking (flicking/target clicking), dynamic clicking (moving targets), switching (target switching), and tracking — on any map with no pre-configuration
- **Zero training, zero model files**: automatically discovers target colors based on a closed three-shape prior (KovaaK targets are only spheres/vertical capsules/humanoids) plus a color hypothesis set; pure traditional CV, deterministic and reproducible
- **Behavioral detail**: screen-level evidence such as the shape of crosshair correction movements and target-switching trajectories, which can be cross-validated against telemetry
- **Honest degradation**: every run carries quality gates (target-color confidence, kill-pairing rate, coverage); for runs it can't understand (such as firework-particle scenarios), it never fabricates visual conclusions

### 🧠 Evidence-driven AI Coach

After connecting your own LLM Provider (OpenAI-compatible protocol), or using the official Aiming Cookie hosted service (in beta):

- **Explanations grounded in facts**: Coach reads analysis evidence (metrics, events, distributions) through controlled tools instead of relying on model guesswork; terminology follows the community-reviewed glossary (uses the Chinese community terms for flicking/settle/target switching rather than the English "flick/settle")
- **@ video review**: when an explanation says "watch your correction in these 3 seconds", clicking the @ marker jumps straight to the corresponding moment in the recording
- **Training loop**: generate a training plan from the diagnosis → track completion → retest to compare progress
- **Direct scenario access**: one-click search of KovaaK's official scenario library (170,000+ scenarios); once you confirm a recommended scenario, KovaaK launches directly so you can start practicing
- **Local knowledge base**: built-in structured knowledge on aiming theory, KovaaK data interpretation, and peripheral (mouse/mousepad) selection; Coach must consult the base before teaching, and say so plainly when it finds nothing
- **Long-term perspective**: cross-run trends and historical comparisons are Coach's job, so you don't need to dig through old records

### 🔒 Local-first Privacy Model

- Single-user desktop app: runs, analyses, conversations and knowledge all stay on this machine, stored as JSON files (`%APPDATA%`), human-readable and backup-friendly
- Only two kinds of automatic network access: update checks and fetching the KovaaK version compatibility table — neither involves your training data
- All other network access is your call: model traffic goes only to the Provider you configured yourself (or the official hosted service during beta); diagnostics bundles are sent only when you manually click "Upload"

## Interface Overview

Three everyday surfaces, no pile of dashboards:

- **Coach**: conversation + current training plan + runs attached to "This Discussion" (click to view that run's recording)
- **History**: each run's timeline, analysis status and recording playback
- **Analysis Workbench**: three columns — diagnostic conclusions / video player / data view — drill down from any metric

## Current Status

**v1.3.2 released** (installers and auto-updates are distributed via the official website; the installer is unsigned, so in SmartScreen you need to choose "Run anyway").

- ✅ Four-source capture pipeline, general vision analysis, full Coach capabilities, auto-update — all verified on real machines
- 🚧 Known limitations: analysis with video takes 1-2 minutes (with progress display); hit determination has a ±10px visual gray zone; the installer is unsigned
- 📋 For detailed status and blockers, see [`docs/PROGRESS.md`](docs/PROGRESS.md)

## Quick Start

**Regular users**: download the installer from the official website [aimingcookie.com](https://aimingcookie.com) → install → configure the LLM Provider on the Settings page → authorize Raw Input and window capture → open KovaaK and start playing.

**Running from source and development**: see [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) (three-process startup, test commands, Tauri packaging).

## Technical Architecture

| Layer | Technology | Key Points |
|---|---|---|
| Desktop shell | Tauri (Rust) | Window capture, Raw Input, local tokens, subprocess orchestration |
| Backend | Python FastAPI | Analysis task queue, KovaaK ingestion, deterministic analysis pipeline |
| Coach runtime | Bun/Node sidecar | LLM conversation orchestration, controlled tools, JSONL session persistence |
| Vision | OpenCV traditional CV | Three-shape classification + color hypothesis set, no neural networks |
| Frontend | Next.js | Coach / History / Analysis Workbench |
| Data | Local JSON files | No database, human-readable and backup-friendly |

Data contracts are governed as "frozen contracts": key schemas are explicitly versioned (`*.v1`), and upgrades must go through version evolution rather than silent rewrites.

## Repository Structure

| Path | Responsibility |
|---|---|
| `kovaak_tracker/` | Deterministic analysis and vision domain logic (kinematics, CV, evidence contracts) |
| `telemetry_capture/` | Run telemetry capture and KovaaK version compatibility |
| `webapp/backend/` | FastAPI, task queue, KovaaK ingestion, Coach orchestration |
| `webapp/coach-runtime/` | Node Coach sidecar (conversations, tools, knowledge base) |
| `webapp/frontend/` | Next.js frontend and Tauri desktop shell |
| `third_party/pi/` | Pi runtime source baseline taken over by the project |
| `design/` | Official website landing page and historical design drafts |
| `scripts/` | Build, packaging and e2e helper scripts |
| `docs/` | Product, architecture, roadmap, progress and historical materials |
| `tests/`, `webapp/tests/` | Core and Web/Desktop regression tests |

## Documentation Navigation

- Product goals and scope: [`docs/PRD.md`](docs/PRD.md)
- System boundaries and data contracts: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Installation, startup, testing: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)
- Delivery order: [`docs/ROADMAP.md`](docs/ROADMAP.md) · Current snapshot: [`docs/PROGRESS.md`](docs/PROGRESS.md)
- Main entry point to the documentation system: [`docs/README.md`](docs/README.md)

## License

This project is released as open source under [GPL-3.0-or-later](LICENSE). For third-party attributions, see [NOTICE](NOTICE):

- [RefleK's](https://github.com/ARm8-2/refleks) (GPL-3.0): the field mapping of the KovaaK `.perf` score parser is adapted from its implementation; see [`kovaak_tracker/performance_parser.py`](kovaak_tracker/performance_parser.py)
- [pi (Pi Agent Harness)](https://pi.dev) (MIT): vendored in [`third_party/pi/`](third_party/pi/)

This project is an independent personal project and has no affiliation whatsoever with KovaaK's / FPS Aim Trainer, Steam, or Valve.

---

*The capabilities described in this document are subject to the current code, tests, and real-machine run results.*
