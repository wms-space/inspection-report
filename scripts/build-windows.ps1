# Build the Windows desktop shell (NSIS installer + portable exe).
# Run on a Windows host in PowerShell with node + npm available.
# Note: electron-builder cannot cross-compile Windows binaries on Linux/macOS.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
Write-Host "[win] collecting live workspace data..."
python scripts/package-data.py
if ($LASTEXITCODE -ne 0) { throw "package-data.py failed" }
Write-Host "[win] installing dependencies..."
npm ci
if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
Write-Host "[win] checking JS syntax..."
npm run check
if ($LASTEXITCODE -ne 0) { throw "node --check failed" }
Write-Host "[win] building..."
npm run dist:win
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed" }
Write-Host "[win] artifacts -> desktop_shell/release/"
Get-ChildItem release | Select-Object Name, Length
