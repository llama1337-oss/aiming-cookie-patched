# Release SOP (RELEASE)

This file is the sole authoritative procedure for **building the full installer and publishing it**. Each step is one directly copyable command; pitfalls are collected in the quick-reference table at the end, one per line.
For single-machine development, startup and test commands see [`DEVELOPMENT.md`](DEVELOPMENT.md); they are not repeated here.

The full archaeology of past pitfalls lives in ops-hub and agent memory; **this file only maintains the currently correct practice** — when a new pitfall is found, update the quick-reference table instead of appending paragraphs.

## Prerequisites (one-time; only touch when broken)

| Dependency | Location / command | Notes |
|---|---|---|
| Updater signing key | `~/.tauri-keys/aiming-cookie.key` | minisign private key, never committed to the repo; loss = key rotation + full reinstall |
| wrangler | `npx wrangler whoami` | Used for R2 uploads; OAuth login with the Diandian account |
| gh CLI | `gh auth status` | Used for GH Release |
| push proxy | `http://127.0.0.1:7897` | When a direct push reports Empty reply, add `-c http.proxy=… -c https.proxy=…` |

## Process overview

```
① bump+changelog → ② release-build.ps1 → ③ release-install.ps1
→ ④ local item-by-item verification → ⑤ publish (external, manual) → ⑥ three online checks
```

⑤ may only be executed after ①–④ all pass. ⑤–⑥ are external actions, executed manually one by one, keeping the human gate.

## ① Version and changelog bump

**When the official model name changes, verify billing first, then release the client.** Check the new request alias item by item against the formal model it should inherit: in `GET /api/option/model_pricing?model=<old name>&model=<new name>` the new name must have an explicit `configured`, and the mode, expression, cache and output rules of `tiered_expr` must be complete; the generic multiplier 37.5 returned by `SelfUseModeEnabled` does not count as priced. After saving via a single-model `expected_version` PATCH, check the in-process memory of `GET /api/option/`, and check again after one actual `SYNC_FREQUENCY` has elapsed; send one tiny real request through the formal membership gateway with an internal account, independently recompute the quota from actual usage, cache and Beijing time, and at the same time check the wallet/token net deduction and settlement errors. Keep before/after backups and the admin audit; if any step does not match, stop the new alias release — never rely on channel mapping to inherit pricing. (2026-10-29: v4.1 missing-pricing incident.)

```powershell
# Version number in four files: webapp/frontend/package.json, src-tauri/tauri.conf.json,
# src-tauri/Cargo.toml, src-tauri/Cargo.lock (the version line of aiming-cookie-desktop in the lock)
# Insert a new block at the top of design/opendesign-landing/changelog.json:
#   - The first entry's type must be "new" (release-notice.test.ts asserts items[0].type=="new" and items>=3)
cd webapp/frontend; npm run sync-changelog; cd ../..
```

Commit as `chore(release): X.Y.Z bump + changelog (<entry summary>)`.

## ② Packaging (one-click)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release-build.ps1
# To save 3 minutes on frontend-only changes: add -SkipRuntimeRebuild (forbidden when webapp/backend/** or telemetry_capture/** changed)
```

The script runs in two stages internally: **Stage A** (read version → pin MSVC toolchain → clear signing environment variables → kill the whole process family → rebuild PyInstaller runtime → tauri NSIS; the signing step's exit 1 under `-Unsigned` is **by-design behavior**, the exe is fully produced) → **Stage B** (underscore-named copy → bash re-sign via `scripts/resign.sh` → recompute sha256 → **artifact self-check (sig freshness/size, version consistency; throws on any missing piece)** → generate latest.json). Signing must go through bash: only bash can set an empty-string environment variable; assigning an empty string in PowerShell/cmd deletes the variable, and tauri will hang waiting for a password in a terminal-less background run. Incomplete artifacts never reach the end; only a final `== BUILD OK ==` counts as success.

## ③ Local install (one-click)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release-install.ps1
# By default installs the newest underscore-named package in the nsis directory to %LOCALAPPDATA%\Aiming Cookie, then auto-verifies:
# main exe version matches / runtime exe timestamp updated / registry InstallLocation not redirected
```

## ④ Local item-by-item verification

Walk through the change list item by item on a real machine. **When changes touch Coach / the analysis pipeline, the walkthrough must include a sentence-by-sentence review of "answer content quality"**: have Coach interpret a run whose situation is known, and check sentence by sentence — do cited numbers match what analysis persisted to disk, are there fabricated diagnoses/ratings, do named recommendations come from the knowledge base or the local scenario list, is any internal metric definition presented as data coverage. An answer that "looks professional" is not the pass criterion. (Set 2026-10-07: the 1.4.3 walkthrough only verified "can reply, can cite" without checking content, letting through a broken metric + Coach fabrication.)

**Cross-feature intersection items (set 2026-10-12, incident lesson)**: if this change introduces or touches "**paths that restart/kill processes**" (update install, storage migration, window-close teardown, supervisor restart) or "**subsystems with in-flight state**" (Coach turns, analysis, capture, telemetry window switching), the walkthrough must cover the **intersection** of the two, not test each in isolation: after a kill/restart, what is the **final presentation** of the in-flight state in the UI — is the cause labeled truthfully? Is there a recovery entry point? Could "interrupted" be shown as "user stopped it" (or vice versa)? All existing tests assume "process alive", so the intersection can only be caught by this walkthrough. (1.4.12 incident: an update install/storage migration restart killed a Coach turn, and after restart it showed "Answer stopped" — the process death × session presentation intersection was not in any single-item walkthrough.)

**First-frame visibility (when touching window creation/the startup chain)**: the gap between window creation and first-frame render shows as a black screen in dark theme; after changing window config, verify frame by frame (continuous screenshots covering the first 2 seconds of startup), not just "it eventually came up".

Common recipes:

- **Trigger analysis**: read `E:\ACData\desktop-runtime.json` to get `python_base_url`+`python_token` (refreshed on every launch), `POST {base}/api/kovaak-runs/{id}/analyze`, body `{"force":true}`, headers `X-Aiming-Cookie-Desktop-Token: <token>`+`X-User-Id: desktop-local`; poll `GET /api/sessions` for status (don't use `/sessions/{id}`, owner-based auth easily returns forbidden).
- **Real-machine UI walkthrough**: before launch set `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9223"`, playwright-core `connectOverCDP("http://127.0.0.1:9223")`.
- **Coach sidecar API**: port is random (scan LISTENING or the frontend network panel); calls must carry `X-User-Id: desktop-local` **and** `X-Aiming-Cookie-Desktop-Token`.
- **Diagnostics bundle fields** (check here first for capture/attach issues): `desktop_collect_capture_diagnostics` (Tauri invoke) → `schemaVersion` / `windowCapture.resizeEvents` / `telemetryCaptureSnapshot.attach_causes`.

## ⑤ Publish (external, one by one manually)

```powershell
# 1) R2 trio (bucket aiming-cookie-downloads, domain dl.aimingcookie.com)
cd webapp\frontend\src-tauri\target\release\bundle\nsis
npx wrangler r2 object put "aiming-cookie-downloads/Aiming_Cookie_X.Y.Z_x64-setup.exe" --file "Aiming_Cookie_X.Y.Z_x64-setup.exe" --remote --content-type application/octet-stream
npx wrangler r2 object put "aiming-cookie-downloads/Aiming_Cookie_X.Y.Z_x64-setup.exe.sig" --file "Aiming_Cookie_X.Y.Z_x64-setup.exe.sig" --remote --content-type application/octet-stream
# 2) — latest.json must be uploaded last: as soon as it goes live, old clients pop the update prompt —
npx wrangler r2 object put "aiming-cookie-downloads/latest.json" --file "latest.json" --remote --content-type application/json

# 3) Landing page: sed the 2 download links each in index.html and en/index.html to the new version
#    (links are not in changelog.json), then render the updates page:
node design/opendesign-landing/scripts/render-changelog.mjs
git add design/opendesign-landing/ && git commit -m "docs(landing): download links X.Y.Z + changelog page render"
git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 push origin main   # CF Pages auto-deploys in ~2 minutes

# 4) tag + GH Release (via proxy)
git tag vX.Y.Z && git -c http.proxy=http://127.0.0.1:7897 -c https.proxy=http://127.0.0.1:7897 push origin vX.Y.Z
gh release create vX.Y.Z --title "Aiming Cookie X.Y.Z" --notes-file <notes.md> "webapp/frontend/src-tauri/target/release/bundle/nsis/Aiming_Cookie_X.Y.Z_x64-setup.exe"
```

## ⑥ Three online checks

```powershell
curl -s https://dl.aimingcookie.com/latest.json | grep version          # = X.Y.Z
curl -sI https://dl.aimingcookie.com/Aiming_Cookie_X.Y.Z_x64-setup.exe | grep -i "^HTTP"   # 200
curl -sL https://www.aimingcookie.com/ | grep -o "Aiming_Cookie_X.Y.Z_x64-setup.exe"       # landing page deployed
```

## Pitfall quick-reference table

| Pitfall | One-line fix |
|---|---|
| Packaging os error 32 / exe locked | Kill the whole `aiming-cookie-desktop` / `-runtime` / `-coach-sidecar` family (built into the script) |
| Changed backend/telemetry but it has no effect in the package | runtime is a build artifact and must be rebuilt and re-embedded (the script does this by default; don't use -Skip carelessly) |
| Signing hangs at "Decrypting updater signing key" | Only bash can set an empty-string environment variable (assigning an empty string in PS/cmd = deleting the variable); **always use the two-stage flow**: `-Unsigned` packaging (signing step exit 1 is expected) + `scripts/resign.sh` re-sign (built into release-build; sig is bound to the file name — sign the underscore-named copy) |
| cargo reports GNU toolchain ld/dlltool errors | `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc` (built into the script) |
| Passing a Chinese path when calling ps1 from bash | Don't pass `-RepoRoot`; the script derives the repo root from its own location (built into release-build) |
| NSIS pops an interactive wizard instead of running silently | Don't run the exe bare in Git Bash; use release-install.ps1 (PowerShell Start-Process) |
| Overwrite install went into temp/an old directory | `/S` + `/D=<target>` with `/D` last and its value unquoted; check registry InstallLocation after install (built into the script) |
| Same-version overwrite install can't be verified | Check main exe `aiming-cookie-desktop.exe` ProductVersion + runtime exe LastWriteTime (built into the script) |
| ps1 parsing blows up on Chinese comments | Scripts must be UTF-8 with BOM (PS 5.1 reads BOM-less files as GBK) |
| Running a build in the background in parallel with the full test suite | CPU contention causes a fake hang of 40+ minutes; wait for tests to finish before building |
| Local `~/.curlrc` reports `"http2" is unknown` | Known noise; the request still succeeds, don't treat it as a failure |
| Smoke test leaves registry residue | `test-packaged-runtime.ps1` once redirected InstallLocation to temp; an explicit `/D=` provides immunity; when anomalous, check and correct the registry |
