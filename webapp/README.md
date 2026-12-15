# Aiming Cookie Webapp / Runtime

> This page only provides the local development entry point for `webapp/`. For repository-level environment, Desktop development, the full verification matrix and the code map, [`../docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md) is authoritative; for product, architecture and progress, see the PRD, Architecture and Progress respectively.

## Quick Start

First, follow [`../docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md) to create the repository `.venv` using CPython 3.11. On macOS / Linux, start the Coach sidecar and API from the repository root:

```bash
.venv/bin/python -m pip install -r webapp/requirements.txt
./scripts/dev-up.sh
```

Open another terminal to start the worker and the frontend:

```bash
.venv/bin/python -m webapp.backend.worker
cd webapp/frontend
npm install
npm run dev
```

Start only the API:

```bash
.venv/bin/python -m uvicorn webapp.backend.app:app --reload
```

On Windows PowerShell, use the corresponding venv interpreter:

```powershell
.\.venv\Scripts\python.exe -m pip install -r webapp\requirements.txt
.\.venv\Scripts\python.exe -m webapp.backend.worker
.\.venv\Scripts\python.exe -m uvicorn webapp.backend.app:app --reload
```

For Desktop/Tauri development commands, see [`../docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md).

## Testing

```bash
.venv/bin/python -m pytest webapp/tests/ -v
cd webapp/frontend && npm run type-check
```

The Python test entry point for Windows PowerShell is `.\.venv\Scripts\python.exe -m pytest webapp\tests -v`.

When build, Rust or Desktop runtime verification is needed, use the commands in [`../docs/DEVELOPMENT.md`](../docs/DEVELOPMENT.md) to avoid maintaining different versions across multiple READMEs.

## Common Environment Variables

- `DATABASE_URL`: defaults to local SQLite; the current backend configuration is authoritative for the specific default value;
- `LLM_PROVIDER`: for legacy environment compatibility only; active Coach/Analysis narration uses the local owner-scoped Provider profile;
- The Coach runtime always uses the Pi policy stack; on Provider/sidecar failure it only returns a retryable error and does not switch to the legacy Python Coach;
- `COACH_SIDECAR_URL`: the Coach sidecar address.

The current code, tests and example environment files are authoritative for the actual default values and supported ranges of environment variables; this page does not freeze versioned configuration.
