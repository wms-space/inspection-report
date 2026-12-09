# Inspection Viewer — cross-platform desktop shell

A lightweight Electron **viewer shell**. It ships **no inspection data**:
the analysis workspace exports a *runtime data directory*, and the user selects
that directory in the app on first launch. Pages, 3D model, reports and APIs
are then served from the selected directory by an embedded loopback HTTP
server. This keeps the public repository small (source only) and lets data be
updated without rebuilding the shell.

## 1. Architecture

```
Local analysis workspace (never published)
  └── export-runtime-data.py  ->  runtime_data/  (+ optional .zip)
                                      |
User installs the shell (from GitHub Actions / local build)
  └── first launch -> folder picker -> selects runtime_data/
        └── embedded HTTP server (127.0.0.1, random port) serves:
              full report (default) / 2D dashboard / 3D viewer / engineering report
              /api/status, /api/get_audit, /api/save_audit,
              /api/audit_version, /api/photo
```

Three roots, strictly separated:

| Root | Location | Writable | Content |
|---|---|---|---|
| app bundle | `process.resourcesPath` (or source tree in dev) | no | JS only |
| user data | `app.getPath('userData')` | yes | settings, audit reviews, thumb cache, window state |
| runtime data | user-selected directory | (read-only) | HTML, JSON, 3D model, images, reports |

The shell never writes into the runtime data directory; audit results are
stored in user data, so a read-only installation directory is safe.

## 2. Source layout

| Path | Purpose |
|---|---|
| `src/main.js` | Electron main process: window, menu, folder picker, IPC bridge |
| `src/server.js` | loopback HTTP server: static files, APIs, built-in guide page |
| `src/config.js` | path resolution + persisted settings (data directory) |
| `src/preload.js` | minimal whitelisted `contextBridge` API |
| `package.json` / `package-lock.json` | electron + electron-builder, three platform targets |
| `build/` | icons (placeholders) and macOS entitlements |
| `scripts/export-runtime-data.py` | exports the runtime data directory from the analysis workspace |
| `scripts/verify-build.py`, `scripts/verify-runtime.py` | build & launch validation |
| `scripts/build-*.sh`, `scripts/cross-build.sh` | local / cross build helpers |
| `.github/workflows/build-desktop.yml` | four-platform CI matrix |
| `data-manifest.json` | contract of files the runtime data directory must contain |
| `CROSS_PLATFORM.md`, `FALLBACK.md` | build notes and zero-dependency fallback |

`node_modules/`, `resources/`, `release/`, `cross-out/`, `.userdata/` are
generated locally and excluded by `.gitignore`.

## 3. Runtime data contract

The selected directory must contain at least `index.html`,
`defects_3d.json` and the full report page (`photo_verdicts.html`); the full
contract is in `data-manifest.json` (pages, 3D model and textures, JSON
datasets, report assets, image sets). The **full report is the default
landing page**; the 2D dashboard, 3D viewer and engineering report stay
available from the **View** menu, and the site root also resolves to the
default page. Large raw photo sets (for example an `udisk/` directory) are
never exported with the data directory — they are handled separately.
If the directory is not configured, the app shows a built-in guide page with
a folder picker; the choice is persisted and can be changed from the **Data**
menu at any time.

## 4. Build

```bash
npm ci                       # electron + electron-builder
npm run check                # node --check all sources
npm run dist:linux           # AppImage / deb / tar.gz
# Windows / macOS: run dist:win / dist:mac on the respective host, or use CI
python3 scripts/export-runtime-data.py --zip   # in the analysis workspace
```

GitHub Actions builds all four targets (`ubuntu-22.04`, `windows-2022`,
`macos-15-intel` x64, `macos-15` arm64) from this repository alone, since no data
is needed at build time. Installers are unsigned by default; code-signing /
notarization credentials can be supplied as repository secrets.

## 5. Security

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`;
  `preload.js` exposes only a small whitelist.
- Server binds `127.0.0.1` only, on a random port.
- Static paths are resolved and prefix-checked against the data directory
  (path-traversal guard).
- `/api/get_audit` / `/api/save_audit` use a v2, `defect_uid`-keyed schema;
  legacy index-based keys are rejected.

## 6. Limitations

- Windows `.exe` and macOS `.dmg` produced without certificates are usable but
  trigger SmartScreen / Gatekeeper warnings; full distribution requires
  Authenticode and Apple Developer ID + notarization.
- macOS `dmg`/signing/notarization require a macOS host; Linux cannot produce
  a distributable macOS package (see `CROSS_PLATFORM.md`).
- Large raw photo sets stay in the analysis workspace; the exported data
  directory contains downsampled images only.
