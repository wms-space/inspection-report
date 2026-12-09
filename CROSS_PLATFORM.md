# Cross-platform build notes

## 1. Feasibility matrix (from a Linux host)

| Target | Cross-build from Linux | Requirement | Distributable? |
|---|---|---|---|
| Linux x64 | native | node + npm | yes |
| Windows x64 | yes | electron-builder downloads the `win32-x64` Electron binary; **Wine** is needed to run `makensis.exe` for the NSIS installer (or the official `electronuserland/builder:wine` Docker image) | unsigned `.exe` usable |
| macOS x64 (Intel) | limited | `@electron/packager --platform=darwin --arch=x64` can produce an **unsigned `.app`**; signing, `hdiutil`, `notarytool` and `lipo` are macOS-only | no |
| macOS arm64 (Apple Silicon) | limited | same, `--arch=arm64`; build x64/arm64 separately rather than `--universal` on Linux | no |

This project is pure JavaScript with no native Node modules, so there is no
`node-gyp` cross-compilation obstacle.

## 2. Recommended production path

`.github/workflows/build-desktop.yml` uses a four-runner matrix:

| Runner | Target | Output |
|---|---|---|
| `ubuntu-22.04` | linux x64 | AppImage / deb / tar.gz |
| `windows-2022` | win x64 | NSIS `.exe` + portable |
| `macos-15-intel` | mac x64 | `.dmg` + `.zip` |
| `macos-15` | mac arm64 | `.dmg` + `.zip` |

Signing (optional, **disabled by default**):
- macOS: `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
- Windows: `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`.

Without credentials the builds are ad-hoc / unsigned. Do **not** declare these
as `env:` entries fed directly from secrets: an unset secret becomes an empty
string, and electron-builder treats an empty `CSC_LINK` as a *set* certificate
(`getCscLink()` returns `""`, not `null`), so macOS builds enter
`createKeychain()` and fail immediately. When signing is actually needed,
export each secret to `$GITHUB_ENV` **only when it is non-empty**, e.g.:

```yaml
- name: Export signing secrets (only when configured)
  shell: bash
  env:
    IN_CSC_LINK: ${{ secrets.MAC_CSC_LINK }}
  run: |
    if [ -n "$IN_CSC_LINK" ]; then
      printf 'CSC_LINK=%s\n' "$IN_CSC_LINK" >> "$GITHUB_ENV"
    fi
```

The build step itself must not receive any empty signing env vars.

## 3. Linux-host alternatives

```bash
# Windows x64, unsigned app directory (no Wine needed)
npx @electron/packager . InspectionViewer --platform=win32 --arch=x64 --out=cross-out
# macOS, unsigned .app (cannot be signed on Linux)
npx @electron/packager . InspectionViewer --platform=darwin --arch=x64 --out=cross-out
npx @electron/packager . InspectionViewer --platform=darwin --arch=arm64 --out=cross-out
```

The Wine/Docker route requires a working Docker daemon; on hosts where it is
unavailable, use the `windows-2022` CI runner instead.

## 4. Notes

- GitHub Actions artifact storage quotas are per-account; upload one
  representative installer per job (short retention), or publish installers as
  Release assets.
- GitHub single-file limit is 100 MiB; no data files are committed to this
  repository, so it is unaffected.
- `hardenedRuntime` is disabled by default because the CI artifacts are
  unsigned; enable it together with signing credentials for distribution.
- Pin current macOS runner labels. The `macos-13` (Intel) and `macos-14`
  (arm64) hosted images have been retired; jobs requesting them are cancelled
  at queue time before any step runs (annotation: *"The configuration
  'macos-14-arm64-us-default' is not supported"*). Use `macos-15-intel` for
  x64 and `macos-15` for arm64. The Intel image is itself scheduled to be
  retired after macOS 15 (fall 2027), so plan to move the x64 leg to arm64.
