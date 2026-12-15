# Flicking Coach Web App — Design Spec

> §2 Auth / §3 Architecture / §5 Design of this spec have each been evolved by 2026-07-06-aiming-cookie-ia-redesign-design.md (password + OTP / desktop hybrid / dark editorial). Other sections (product positioning / data flow / error handling / cost) remain valid.
>
> 2026-07-08 further evolution: §3 Deployment / §10 Phase 3 ICP filing are superseded by `docs/PRD.md` §5.2 + §9.1 — **overseas deployment + Cloudflare** (domestic ICP filing not involved for now), cloud option A (small overseas VPS + CF Pages). Paragraphs about ICP filing / migrating to domestic cloud are void.

> 2026-07-05 · Status: design pending Diandian review → once approved, move to writing-plans to produce the implementation plan

## 1. Goals and Scope

Wrap the existing KovaaK flicking analysis + coach system (`kovaak_tracker` package + ①②③④ + knowledge.py) into a **web product for mainland China KovaaK's players**, so that novice users (no Python install, no environment setup) can use it just by opening a web page.

**Product positioning**:
- Trial period: free + Diandian provides the LLM key
- Phase 3 commercialization direction: subscription (Diandian covers the key) or free + users bring their own key

**MVP scope** (this spec):
- flicking single scenario (1w6ts-style world-static clicking)
- Account system (email verification code OTP)
- Single diagnosis + persistence of result history
- Not doing for now: multi-session ④ training plan, tracking scenarios, payments

**Non-goals** (explicitly excluded):
- tracking scenarios (option A does not apply)
- Multi-session ④ plan (Phase 2; lay the account + data foundation first)
- Domestic deployment and ICP filing (does not fit the current product form; overseas throughout)
- Hand camera (product B, long-term)

## 2. Users and Core Flow

**Target users**: KovaaK's flicking players, mainly in mainland China.

**Core flow**:
1. Sign up/log in: email → receive 6-digit verification code → enter code → in (browser keeps the login state)
2. Upload: flicking recording (mp4) + KovaaK's Stats CSV
3. Wait: asynchronous analysis (~160s), progress bar + stage text
4. View results: diagnosis + community knowledge + cues + LLM Coach explanation
5. History page: revisit past analyses

## 3. System Architecture

### Service Components (single-machine Docker Compose)

| Service | Role |
|---|---|
| Next.js frontend | Upload/wait/result/history/login pages |
| FastAPI backend API | Receive uploads, enqueue, query, auth middleware |
| Worker (async process) | Runs `analyze_flicking_fair_summary` + `build_report` + LLM narration |
| Postgres | User mapping + result history + task queue (`FOR UPDATE SKIP LOCKED`) |
| Nginx | Reverse proxy + HTTPS |

### Deployment (overseas + Cloudflare)

```
[Mainland users]
   ↓ HTTPS (domain registered overseas)
[Cloudflare free CDN]   ← slow from mainland but reachable
   ↓
[Hong Kong lightweight application server 2-core 4G — single-machine Docker Compose]
   ├─ Next.js / FastAPI / Worker / Postgres / Nginx
   ↓ LLM
[DeepSeek API]
```

**Key decisions**:
- **Overseas deployment**: overseas server + Cloudflare, accessible from mainland (fast MVP validation)
- **Single-machine Docker Compose**: low MVP traffic, simpler ops
- **No Redis**: Postgres as the task queue (`FOR UPDATE SKIP LOCKED`)
- **Source video files deleted right after analysis** (privacy + disk savings); only result data is persisted

### Data Flow

```
User uploads mp4+csv
  → FastAPI validates + enqueues in Postgres + temporarily stores video (/tmp)
  → Worker consumes → runs analyze_flicking_fair_summary (~160s)
                → build_report (diagnosis)
                → DeepSeek narration (called by backend, key in environment variable)
                → results written to Postgres (linked to user_id)
                → delete source video file
  → frontend polls GET /api/sessions/{id} → fetch results when done
```

### Data Model (Postgres)

- `users`: Clerk user_id mapping (we don't store passwords; Clerk handles auth)
- `sessions`: one analysis record (id, user_id, video_meta, status, created_at, ...)
- `diagnosis_results`: diagnosis results (session_id, signals, metrics, narration, cues, ...)

> **Implementation status (2026-07-05)**: the current webapp backend (`webapp/backend/db.py`) has only **one table, `sessions`** (SQLite, `user_id` hardcoded to `'dev'`); no `users` table, no Clerk auth, no per-user quota. `diagnosis_results` is inlined in the sessions table (`signals` / `metrics` / `narration` / `cues` columns). `users` + auth + per-user quota **were decided to be added in Phase 2D** (Wave 2D, see `docs/PROGRESS.md` 2026-07-05 continued + webapp slices 1+2 records).

## 4. Tech Stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | Next.js 16 + Tailwind v4 + shadcn/ui | Follows `DESIGN-cursor.md` (Cursor style: warm cream + hairline + editorial feel). Actual versions in `webapp/frontend/package.json` (Next.js 16.2.10 / React 19) |
| Backend API | FastAPI | Uses `import kovaak_tracker` directly |
| Auth | Clerk (email code OTP) | Email reachable in mainland, browser keeps login state |
| DB | Postgres 16 | Single-machine Docker |
| Task queue | Postgres (`FOR UPDATE SKIP LOCKED`) | No Redis introduced |
| Video storage | Server temp disk `/tmp`, deleted after analysis | No OSS for MVP |
| LLM | DeepSeek (`deepseek-chat`) | Already configured in `providers.json`; just change the default provider |
| Deployment | Single-machine Docker Compose + Cloudflare | Hong Kong lightweight server |

## 5. Page Design (5 pages)

| Page | Content |
|---|---|
| Login | Email field + "Send code" → enter 6-digit code → in |
| Upload (home) | Drag-and-drop mp4 + csv + "Start analysis" |
| Waiting | Progress bar + stage text ("Tracking / Computing metrics / Coach generating") + estimated time remaining |
| Results | See wireframe |
| History | List of past analyses (date + top signal + one-liner) → click into details |

**Results page wireframe** (Cursor style: focus on the top issue, no chart pile-up):

```
┌──────────────────────────────────────┐
│  2026-07-04 · Multiclick 180         │
│                                      │
│  Your top issue                       │
│  ┌─────────────────────────────┐    │
│  │ Deceleration phase too long   │    │
│  │ decel_frac 0.75 · high       │    │
│  └─────────────────────────────┘    │
│                                      │
│  Root cause                           │
│  braking after the flick drags on, inefficient │
│                                      │
│  Community attribution (your 12-entry knowledge base) │
│  Static clicking consensus: arm flick into place → │
│  wrist micro → hit-confirm           │
│                                      │
│  How to practice                      │
│  • Practice it like tracking: approach fast, land slow │
│  • Click after confirming landing, don't click mid-flick │
│                                      │
│  Coach explanation                    │
│  [LLM narration 150-300 characters]  │
│                                      │
│  ─── Other signals (click to expand) ─────────    │
│  · SPARC low · path_efficiency ...    │
└──────────────────────────────────────┘
```

**Design points**: focus on the "top issue" in large type + root cause + knowledge + cues + narration; other signals collapsed. **No metrics card wall** (that's the root of ugly dashboards). The `knowledge.py` 12-entry knowledge base + cues are shown directly to users for the first time, instead of hidden in the LLM prompt.

### Design Guidelines (follow `DESIGN-cursor.md`)

Diandian has decided: the frontend uses `DESIGN-cursor.md` directly (the Cursor editor marketing site design system). Key tokens:

- **Canvas**: warm cream `#f7f7f4` (not pure white); ink is warm near-black `#26251e`
- **Brand color**: Cursor Orange `#f54e00` (CTA + wordmark, used very sparingly) — keep it or switch to an "aiming theme color"; Diandian decides at implementation time
- **Typography**: CursorGothic (licensed) → MVP open-source substitute **Inter** (weight 400 + negative letter-spacing for editorial feel); code uses JetBrains Mono
- **Depth**: hairline (1px borders) only, no shadows
- **AI timeline pills** (peach/mint/blue/lavender/gold) → used for the "analysis progress" display (Tracking / Computing metrics / Coach generating), a very close fit
- **Border radius**: CTA 8px, cards 12px
- **Rhythm**: 80px sections
- **light + dark dual mode**: `DESIGN-cursor.md` mainly describes light (warm cream); dark mode is filled in by inversion at implementation time (warm ink canvas + cream text)

## 6. Error Handling

| Scenario | Handling |
|---|---|
| Wrong upload format / missing CSV | Frontend validation, red error text |
| Video too large | 100MB limit, prompt when exceeded |
| Target detection failure / video analysis exception | job `failed` + return "known limitations" explanation (the 6 items in `PROGRESS.md`) |
| LLM timeout / failure | **Degrade**: show diagnosis + cues, hide narration |
| Worker crash | Auto-retry once; if it fails again mark `failed`; user can retry manually |
| Concurrency abuse | Only 1 job at a time per user |
| **LLM quota (trial period)** | **No limit on count, limit on spend**: per-user daily cap of ¥X (backend accumulates token-based cost); DeepSeek is about ¥0.003 per call → the spend limit is loose, so **add a concurrency limit on top** (1 job at a time per user) to prevent script abuse. Exact amount to be decided after waking up |

## 7. Testing Strategy

- **Backend API**: FastAPI TestClient + pytest, unit test per endpoint
- **Worker**: run an end-to-end integration test with `June 23.mp4`, assert the result structure
- **Frontend**: React Testing Library (components) + Playwright (upload → wait → results E2E)
- **LLM**: use mocks in tests, no real calls every time (save money)
- **Existing 57 coach tests**: all kept; new code gets new tests

## 8. Cost (trial period, paid by Diandian)

| Item | Monthly cost |
|---|---|
| Domain (.com, registered overseas) | ~$10/year (≈¥6/month) |
| Hong Kong lightweight server (2-core 4G) | ~¥60-120/month |
| Cloudflare CDN | Free |
| Clerk auth (<1000 MAU) | Free |
| DeepSeek API | Usage-based (low during MVP trial) |
| **Total** | **~¥70-130/month + LLM usage** |

## 9. Implementation Slices (delivery cadence)

1. **Backend API + Worker** (pure Python, FastAPI wrapping `kovaak_tracker`, end-to-end working locally) — Diandian does an in-depth code review
2. **Frontend skeleton**: upload → wait → results (no auth, local)
3. **Add auth + DB persistence + history page**
4. **shadcn polish** (A+D style) — Diandian reviews rendering and tunes styles
5. **Deploy to Hong Kong + Cloudflare + real end-to-end validation**

Step 1 is pure Python, which Diandian can review; the later frontend steps are produced with shadcn, and Diandian tunes them by looking at the rendering.

## 10. Known Limitations / Future Phases

**MVP known limitations**:
- Slow video uploads (small upstream bandwidth on mainland home broadband + Hong Kong server; needs progress bar + reassuring text)
- Cloudflare occasionally flaky in mainland
- **Clerk verification emails occasionally delayed / at risk of landing in spam in mainland** (acceptable for MVP, user retries; Phase 3 could switch to self-hosted SMTP or a domestic email service)
- **Product name: Aiming Cookie** (matching GitHub repo `Clickist/Aiming-cookie`); MVP brand color defaults to Cursor Orange (Diandian adjusts after seeing the rendering); Inter font replaces licensed CursorGothic; the DESIGN-cursor.md visual system (warm cream/hairline/editorial feel) is borrowed directly
- No multi-session plan (④ not yet wired to the frontend)

**Phase 2** (next spec):
- Multi-session history → ④ `build_plan` training plan goes live
- Trend charts
- Support more flicking scenarios

**Phase 3** (commercialization):
- Paid subscription or users bring their own key
- Migrate to domestic cloud and ICP filing (user experience + compliance; whether a corporate entity is needed to be evaluated then)

---

## Decision Log

- **Deploy overseas**: fast MVP validation; re-evaluate domestic cloud and ICP filing at the commercialization stage
- **Use DeepSeek for LLM**: saves money for MVP (10-50× cheaper than Claude), Chinese quality is good enough; switching back to Claude is a one-line config change (change the default in `providers.json`)
- **Accounts pulled into MVP**: Diandian wants results persisted and accessible per account, and it paves the way for the Phase 2 ④ plan
- **Single-machine Docker Compose**: low MVP traffic, simpler ops; split services when scaling in Phase 3
- **Email OTP rather than magic link**: user stays on the page to enter the code, coherent experience (same as Linear/Vercel)
- **Design follows DESIGN-cursor.md**: Diandian rejected dashboard (high information density), chose Cursor style (warm cream + hairline + editorial feel + AI timeline pills fit the analysis progress display)
- **Product name Aiming Cookie**: decided by Diandian, matches the GitHub repo
- **LLM limited by spend, not count**: DeepSeek is about ¥0.003 per call (extremely cheap), so the spend limit is loose; hence a concurrency limit is added on top (1 job at a time per user) to prevent script abuse

## Related

- ④ plan adjustment (merged into main): `docs/superpowers/specs/2026-06-29-plan-adjustment-design.md`
- Product strategy (two product lines): `docs/product-strategy.md`
- flicking panning approach: memory `flicking-pan-tracker`
