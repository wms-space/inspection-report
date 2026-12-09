#!/usr/bin/env bash
# Build the Linux desktop shell (AppImage / deb / tar.gz).
# Run on a Linux x86_64 (or arm64) host with node + npm available.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "[linux] collecting live workspace data..."
python3 scripts/package-data.py
echo "[linux] installing dependencies..."
npm ci
echo "[linux] checking JS syntax..."
npm run check
echo "[linux] building..."
npm run dist:linux
echo "[linux] artifacts -> desktop_shell/release/"
ls -lh release/ 2>/dev/null || true
