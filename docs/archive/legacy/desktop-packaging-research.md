# Aiming Cookie Desktop Packaging Research (Tauri 2.0 Recommended)

> 2026-07-10 · **Shell selection + packaging engineering** plan for the desktop hybrid architecture (PRD §5.1 / IA redesign spec §2.3). Independent of the IA redesign; this is the engineering layer of desktop-hybrid. The PRD is the authoritative direction anchor.
>
> Data obtained via gemini-grounding-search on 2026-07-10, marked ✅ (has sources) / ⚠️ (general knowledge, to be verified).

## 1. Selection Conclusion

**Recommend Tauri 2.0** (pending sign-off by Diandian). Rationale for the Aiming Cookie use case:

- **CV + agent are CPU-intensive and run in the Python sidecar**; the shell is just a lightweight carrier → no need for Electron's heavy Node ecosystem
- **Size 2-10MB** (Electron 80-200MB+): friendly for GitHub Releases distribution, fast downloads for users
- **Memory 30-60MB** (Electron 150-380MB+): running in the background doesn't eat into game/system resources (Diandian's users play KovaaK's while using it)
- Tauri 2.0 is mature and supports future mobile expansion
- **Concern**: the shell layer is Rust, but the code volume is tiny (config + sidecar spawn + updates); the main logic lives in the Python sidecar and the frontend, so this is acceptable

**When Electron fits** (if Diandian leans that way): the frontend depends heavily on Node/SSR, absolutely consistent cross-platform rendering is required, or the team doesn't want to touch Rust at all. Aiming Cookie is not in any of these cases, so it is not recommended.

---

## 2. Tauri 2.0 vs Electron Comparison ✅

| Metric | Tauri 2.0 | Electron |
|---|---|---|
| Installer | **2-10MB** | 80-200MB+ |
| Idle memory | **30-60MB** | 150-380MB+ |
| Cold start | **0.3-1s** | 1.5-3s+ |
| Architecture | Rust + OS-native WebView | Node.js + bundled Chromium |
| Cross-platform rendering consistency | Depends on system WebView (differences exist) | **Absolutely consistent** (same Chromium) |
| Ecosystem maturity | Growing (2.0 is stable) | **Extremely mature** |
| Mobile | **2.0 supports iOS/Android** | None |

sources: openreplay.com / pkgpulse.com / reddit.com, etc.

---

## 3. Architecture

```
Tauri shell (Rust, very thin: config + sidecar management + updates)
├── Frontend: Next.js static export (output: 'export') → Tauri loads local build/out
├── Python sidecar (standalone executable packaged with PyInstaller)
│   └── pan_tracker / flicking / track metric computation + coach agent framework (tool-use loop)
└── Cloud (HTTPS): calls backend API (auth / LLM proxy / data sync)
```

---

## 4. Python Sidecar Packaging ✅ (sources: tauri.app official)

- **Packaging**: `pyinstaller --onefile` (or `--onedir`) builds the `kovaak_tracker` entry point into a standalone executable
- **Platform target-triple naming** (required): e.g. `aiming-cookie-sidecar-x86_64-pc-windows-msvc.exe`; use `rustc -vV` to find the current platform triple
- **Configuration**: `src-tauri/tauri.conf.json` → `bundle.externalBin` (paths relative to `src-tauri`)
- **Permissions**: `src-tauri/capabilities/default.json` → `shell:allow-execute`
- **IPC options** (pick one):
  - **STDIN/STDOUT streaming** (recommended): `app.shell().sidecar(name).spawn()` from `tauri-plugin-shell`; the Rust side listens to stdout via `rx` and writes stdin via `child.write()`; the frontend receives events emitted by Rust via `@tauri-apps/api/event`. No ports needed, more secure
  - **Local HTTP/WS**: sidecar listens on `localhost:PORT`, suited to complex bidirectional APIs (analysis progress, video frames)

> ⚠️ **Size risk**: `opencv-contrib-python` + `numpy` + `scipy` + `pandas` + `plotly` packaged with `--onefile` may reach **200-300MB**. Suggested measurement: first use `--onedir` to see the real size, and split if necessary (plotly charts can move to frontend rendering, with the sidecar only computing metrics and outputting JSON).

---

## 5. Bringing Next.js into the Shell

- Set `output: 'export'` in `next.config.js` for static export → point Tauri `frontendDist` to `out/`
- Video streaming (`GET /api/sessions/{id}/video`), coach chat, etc. all go through **HTTPS calls to the cloud API**; the frontend makes pure client-side requests
- ⚠️ **Implementation risk**: the current `webapp/frontend/` uses the dynamic route `app/sessions/[id]/...`; static export requires switching to client-side routing or `generateStaticParams` (empty + runtime resolution). Must be handled in the IA implementation plan

---

## 6. Auto-Update + Cross-Platform Signing ✅

| Platform | Certificate | Cost | Tooling |
|---|---|---|---|
| macOS | Apple Developer Program + Developer ID | **$99/year** | `codesign` + `xcrun notarytool` notarization (required, otherwise Gatekeeper blocks it) |
| Windows | OV code-signing certificate | **$100-150/year** (EV $300-600) | `signtool.exe` Authenticode; optional Azure Key Vault cloud signing ~$10/month |

**Tauri Updater**: an Ed25519 key pair (`minisign` format) signs update packages to produce `.sig`; configure the updater plugin in `tauri.conf.json`, publish a `latest.json` manifest (version + download URL + signature), and the app verifies signatures with the embedded public key.

> ⚠️ **Windows SmartScreen reputation**: a new OV certificate must build reputation through user download volume and still shows warnings early on; an EV certificate gets instant reputation but is expensive. **Optional v1 strategy**: distribute unsigned first (accept SmartScreen warnings + manual user trust), then buy a certificate once the user base grows.

---

## 7. Costs (in addition to deployment-guide)

- Signing certificates: **~$200-250/year** (macOS $99 + Windows OV $100-150); can be deferred for v1
- GitHub Actions build matrix: within the free quota

---

## 8. Pending Decisions for Diandian

1. **Tauri vs Electron** (Tauri 2.0 recommended)
2. **First-release platform**: suggest building only **Windows** first (Diandian's main platform + KovaaK's ecosystem), macOS later
3. **Signing**: buy certificates for v1, or distribute unsigned first to build reputation and sign later
4. **Sidecar packaging**: `--onefile` (single file, larger) vs `--onedir` (directory, smaller but distributes multiple files) — decide after measuring the size

---

## Related

- Architecture prerequisites: `docs/PRD.md` §5.1 / §9; IA redesign spec §2.3
- Production deployment: `docs/deployment-guide.md`
