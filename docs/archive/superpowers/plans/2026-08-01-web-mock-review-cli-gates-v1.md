# Web Mock Review, Integration, And Desktop Gates v1 Implementation Plan

> **Status: active.** Diandian has confirmed the implementation order as Web Mock review -> Web real integration -> Tauri command-driven acceptance. This plan currently authorizes only Task 1; later phases must register separate Tasks once the real DTOs, product operations and Tauri runtime boundaries are determined.

**Goal:** Provide a local Web Mock mode used solely for continuous frontend review, so pages can use real `/api` DTO shapes and visible operation flows without depending on a running FastAPI, worker or Tauri.

**Architecture:** Under `AIMING_COOKIE_API_MODE=mock`, the Next.js catch-all Route consumes a pure TypeScript review scenario and a framework-independent request handler. The default mode continues to use the existing FastAPI rewrite. Playwright fixtures reuse adapters over the same scenario and handler, so Browser E2E, Mock review and later Web integration do not maintain three sets of data shapes.

**Non-goals:** Do not mock or rewrite FastAPI, SQLite, worker, Provider real network requests, KovaaK local discovery, Tauri command/runtime, or owner/confirmation permission boundaries; do not create any developer backdoor or new product pages.

## Task 1 - Shared Web Mock review mode

### Allowed files

- `docs/superpowers/plans/README.md`
- this plan
- `webapp/frontend/next.config.ts`
- `webapp/frontend/package.json`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/api.test.ts`
- `webapp/frontend/mocks/review-scenario.ts`
- `webapp/frontend/mocks/review-api.ts`
- `webapp/frontend/mocks/review-api.test.ts`
- `webapp/frontend/app/api/[...path]/route.ts`
- `webapp/frontend/fixtures/task7-fixtures.ts`
- `webapp/frontend/e2e/mock-review.spec.ts`
- `webapp/frontend/playwright.mock.config.ts`

### Tests first

1. A framework-independent request handler returns the same versioned DTOs consumed by the frontend for the default review scenario, and unknown routes fail explicitly.
2. Mock-only mutations preserve user-visible state across requests: onboarding completion; provider profile create/test/default/delete; KovaaK connect/refresh/remove; start/retry analysis; Coach message/agent run; and settings calibration update/delete.
3. With `AIMING_COOKIE_API_MODE=mock`, `/api/*` resolves to the Next handler. Without it, the existing FastAPI rewrite remains unchanged.
4. A real browser can traverse onboarding, history, analysis (Diagnosis/Video/Data), Coach, Settings, and KovaaK content against `dev:mock`, including at least one mutation and reload.
5. Existing Playwright API fixtures delegate route matching to the shared handler; fixture-only desktop bridge and local video byte delivery remain adapters, not mock scenario data.

### Verification

```powershell
Push-Location webapp\frontend
npm.cmd run test:unit
npm.cmd run type-check
npm.cmd run build
npm.cmd exec playwright test --config playwright.mock.config.ts
Pop-Location
```

### Stop rule

Stop if any mock path is reachable in the normal API mode, if a secret/Steam identity/desktop launch token is introduced into scenario responses, if an operation would bypass a confirmation or owner boundary in a real runtime, or if one of the listed API DTOs must be invented rather than taken from the current frontend contract.

### Handoff after Task 1

Record the verified command and scenario names in `docs/PROGRESS.md` only after point-in-time verification. Task 2 may introduce a bounded `devctl` only by mapping user-visible operations to existing application services. Task 3 is Web real-integration gates. Task 4 is a real Tauri command-driven smoke and cannot be satisfied by Browser E2E.
