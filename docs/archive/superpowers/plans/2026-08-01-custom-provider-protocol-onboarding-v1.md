# Custom Provider Protocol And Onboarding v1 Implementation Plan

> **Status: active.** On 2026-08-01, Diandian explicitly required that custom Providers support both
> OpenAI-compatible and Anthropic-compatible APIs, and that Onboarding be fixed to
> the order Provider/URL -> API key -> discovered models -> manual model-ID fallback.
> This plan overrides the "do not modify the Provider contract" freeze item in the earlier OpenDesign realization plan;
> all other Provider, analysis and Coach boundaries remain unchanged.

**Goal:** Let users use a custom URL for any supported protocol, safely read the model list and complete model selection.

**Architecture:** Keep the existing `builtin` profile and authentication flow. Custom profiles record the OpenAI or Anthropic protocol with two explicit
`kind` values; the API key is used only within a single model-list read or the local profile credential
path; the Pi runtime selects the corresponding stream adapter based on the profile kind. The frontend does not store the key, and the
recovery entry for manually entering a model ID is shown only when the model list fails.

**Discovery behavior:** custom onboarding probes both model-list protocols after URL and API key entry. A successful probe selects the stored profile kind internally; the protocol control is shown only when both probes fail and a manual model ID fallback is needed.

## Task 1 - Dual custom protocol and automatic onboarding

### Allowed files

- `docs/ARCHITECTURE.md`
- `docs/superpowers/plans/README.md`
- this plan
- `webapp/backend/coach_runtime.py`
- `webapp/backend/db.py`
- `webapp/backend/provider_store.py`
- `webapp/backend/routes.py`
- `webapp/backend/schemas.py`
- `webapp/tests/test_provider_auth_routes.py`
- `webapp/tests/test_provider_auth.py`
- `webapp/tests/test_provider_routes.py`
- `webapp/tests/test_provider_store.py`
- `webapp/tests/test_db.py`
- `webapp/coach-runtime/src/contracts.ts`
- `webapp/coach-runtime/src/pi-source.ts`
- `webapp/coach-runtime/src/provider-models.ts`
- `webapp/coach-runtime/src/provider-profile.ts`
- `webapp/coach-runtime/test/provider-models.test.ts`
- `webapp/coach-runtime/test/sidecar-server.test.ts`
- `webapp/frontend/components/task3/OnboardingFlow.tsx`
- `webapp/frontend/components/task3/task3.css`
- `webapp/frontend/components/task6/SettingsWorkspace.tsx`
- `webapp/frontend/lib/api.ts`
- `webapp/frontend/lib/api.test.ts`
- `webapp/frontend/lib/types.ts`
- `webapp/frontend/tests/task3-source.test.ts`
- `webapp/frontend/tests/task6-source.test.ts`
- focused existing onboarding Browser E2E and snapshot files only where behavior requires it

### Tests first

1. A custom OpenAI profile and custom Anthropic profile validate, persist and resolve to their matching Pi stream adapters without serializing credentials.
2. Automatic discovery probes both corresponding model-list requests and sends the required authentication headers; response parsing is bounded and returns only model IDs.
3. The onboarding control prevents profile creation until the selected Provider/custom URL and required credential are supplied, attempts discovery, then offers list selection; manual model ID is available only after discovery finds no matching model or fails.
4. Built-in API-key, OAuth and ambient flows are unchanged.
5. Settings recognizes both custom profile types for credential replacement, connection testing and deletion; creating a custom profile uses the same automatic discovery and rare manual fallback.

### Verification

```powershell
$env:KOVAAK_INSTALL_DIR = Join-Path $env:TEMP "aiming-cookie-no-kovaak"
.\.venv\Scripts\python.exe -m pytest webapp/tests/test_provider_store.py webapp/tests/test_provider_auth_routes.py -q
cd webapp\coach-runtime
npm.cmd test -- --test-name-pattern="custom|provider"
cd ..\frontend
npm.cmd run test:unit
npm.cmd run type-check
npm.cmd run build
npm.cmd exec playwright test e2e/browser-smoke.spec.ts e2e/accessibility.spec.ts --grep "onboarding"
```

### Stop rule

Stop if a secret appears in a public API response, browser storage, exception text or test fixture; if an unselected protocol can be inferred only from URL text; or if the change requires changing built-in catalog/OAuth behavior.
