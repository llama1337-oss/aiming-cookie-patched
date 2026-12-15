# ⚠️ Frontend change notice (2026-09-19, first wave of the membership system merged into main)

To sessions working in parallel in this repo (knowledge base SDK / troubleshooting): the membership system client changes were merged into main today (commit `027281b`, 44 files +3789/−291). Please `git pull` before starting work, and be aware of the following overlap information.

## Areas touched today (read this before touching them)

| Area | What changed |
|---|---|
| Sidebar (session rail) | New account card at the bottom (pinned to the bottom, no orange accent), layout adjustments |
| Routing layer | New user center route `memberCenterRoute`; `data-page-motion` / `data-page-workspace` logic changed (fixes window jitter) |
| Onboarding wizard | New "Aiming Cookie (Recommended)" tier in the Provider catalog (locked to deepseek-v4-flash), login/subscription intermediate states |
| Settings page | New member-exclusive template |
| coach-runtime | New `member-auth.ts` + five sidecar routes (deep-link ticket exchange, membership query) |
| Tauri config | `aimingcookie://` deep-link protocol registration (NSIS + dev self-healing), single-instance |

## Known test baseline (don't misjudge)

- `e2e/screenshots.spec.ts` has **8 visual baseline failures that are pre-existing issues** (reproduced on the baseline code before the changes); they were not introduced today, so do not roll back to investigate.

## Where the membership system context lives

- Implementation plan: `design/member-pay/IMPLEMENTATION-PLAN.md` (four work packages, wiring sequence, test design)
- Business rules and wireframes: `design/member-pay/` (README + wireframes.html, 18 screens)
- Finalized login page: `design/member-login/` (V1 split-pane draft + visual-art.png; the live /login has not yet been implemented per this design, still a to-do)
- Full pause snapshot: ops-hub `journal/2026-09-19.md` §⑫

## Backend side (accounts repo / ECS), for awareness

- accounts Worker v2 and ECS gateway/poller v2 all went live today (testmode all green). **All `.bak-timestamp` files on ECS are old v1 versions; restoring from .bak is forbidden** (it would overwrite v2 and revert to the state where renewals are not fulfilled). Before touching gateway/poller/ac-member.sh/keys.json, read `INTERFACE.md` in the accounts repo first.
