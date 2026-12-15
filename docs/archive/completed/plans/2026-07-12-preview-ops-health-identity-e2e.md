# Preview Operability: Health + Identity Boundary + Browser E2E Skeleton — Executable Work Plan

> **Status: completed (2026-07-12, Task 1–4).**
> **Plain-language goal**: whether the service is alive can be checked; the preview environment does not rely on browser-forged users; there is one browser path that automatically clicks through the main flow.

## Frozen

1. `GET /healthz`: process alive → 200.
2. `GET /readyz`: DB reachable + (if a sidecar is configured) sidecar health reachable → 200, otherwise 503.
3. **Identity (preview)**:
   - Default dev: `X-User-Id` still allowed (local development).
   - When `TRUST_PROXY_USER=1`: trust only `X-Forwarded-User` (or `Remote-User`), and **ignore** any arbitrary `X-User-Id` supplied by the client.
   - Documentation must state clearly: production/preview must sit behind a VPN/SSO reverse proxy.
4. Browser E2E: one minimal **Playwright** test (or reuse the project's existing tool if there is one): opening the home page does not crash; add upload once a fixture exists (API may be mocked). Must not block dev machines running CI without a browser — mark tests skip if no browser.
5. No full Clerk/OAuth.

## Tasks

### Task 1 — healthz / readyz

**Allowed:** `routes.py` or `health.py`, `main` app include, tests

### Task 2 — Trusted user header mode

**Allowed:** config, auth helper, the single entry point where routes obtain the user, tests (a forged X-User-Id has no effect in trust mode)

### Task 3 — Playwright skeleton + docs

**Allowed:** `webapp/frontend` e2e or `webapp/tests/e2e_browser`, package devDep (install only once Diandian agrees to adding the dependency), PROGRESS, a short section in deployment-guide

### Task 4 — Regression

**Verify:** pytest + tsc; run browser tests if present

---

Definition of done: readyz can serve as a deployment liveness probe; trust mode is tested; at least 1 browser skeleton test file exists.
