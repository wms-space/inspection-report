#!/usr/bin/env bash
# Cross-build helpers (run from desktop_shell/).
#   ./scripts/cross-build.sh win-docker      # Windows x64 via official Wine Docker image
#   ./scripts/cross-build.sh win-packager   # unsigned win32-x64 app dir (no Wine needed)
#   ./scripts/cross-build.sh darwin-x64     # unsigned macOS Intel .app (no signing)
#   ./scripts/cross-build.sh darwin-arm64   # unsigned macOS Apple Silicon .app (no signing)
#   ./scripts/cross-build.sh packager-all   # all three unsigned bundles via @electron/packager
set -euo pipefail
cd "$(dirname "$0")/.."

need_data() {
  if [ ! -d resources/www ]; then
    echo "[cross] collecting data first..."
    python3 scripts/package-data.py
  fi
}

case "${1:-}" in
  win-docker)
    need_data
    echo "[cross] Windows x64 via electronuserland/builder:wine"
    docker run --rm \
      -v "$(pwd)":/project \
      -v "$HOME/.cache/electron":/root/.cache/electron \
      -v "$HOME/.cache/electron-builder":/root/.cache/electron-builder \
      -w /project \
      electronuserland/builder:wine \
      /bin/bash -c "npm ci && npx electron-builder --win --x64 --publish never"
    ;;
  win-packager)
    need_data
    echo "[cross] unsigned win32-x64 bundle (no Wine)"
    npx --yes @electron/packager . InspectionViewer \
        --platform=win32 --arch=x64 --out=cross-out --overwrite --asar
    ;;
  darwin-x64)
    need_data
    echo "[cross] unsigned darwin-x64 .app (Intel, no signing)"
    npx --yes @electron/packager . InspectionViewer \
        --platform=darwin --arch=x64 --out=cross-out --overwrite --asar
    ;;
  darwin-arm64)
    need_data
    echo "[cross] unsigned darwin-arm64 .app (M-series, no signing)"
    npx --yes @electron/packager . InspectionViewer \
        --platform=darwin --arch=arm64 --out=cross-out --overwrite --asar
    ;;
  packager-all)
    need_data
    for spec in "win32 x64" "darwin x64" "darwin arm64"; do
      set -- $spec
      echo "[cross] $1 $2"
      npx --yes @electron/packager . InspectionViewer \
          --platform="$1" --arch="$2" --out=cross-out --overwrite --asar
    done
    ;;
  *)
    echo "Usage: $0 {win-docker|win-packager|darwin-x64|darwin-arm64|packager-all}"
    exit 1
    ;;
esac
echo "[cross] outputs:"
ls -lh release/ cross-out/ 2>/dev/null || true
