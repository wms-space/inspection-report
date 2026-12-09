#!/usr/bin/env bash
# Build the macOS desktop shell (dmg + zip).
# Run on a macOS host with node + npm + Xcode command line tools.
# Signing/notarization requires Apple credentials; without them the build is
# ad-hoc signed and Gatekeeper will warn on first launch.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "[mac] collecting live workspace data..."
python3 scripts/package-data.py
echo "[mac] installing dependencies..."
npm ci
echo "[mac] checking JS syntax..."
npm run check
echo "[mac] building..."
npm run dist:mac
echo "[mac] artifacts -> desktop_shell/release/"
ls -lh release/ 2>/dev/null || true
echo
echo "For signed/notarized distribution set: APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID"
