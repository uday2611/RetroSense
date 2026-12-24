param([string]$Python = "python")
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
& $Python -m venv .venv
if ($LASTEXITCODE -ne 0) { throw "Install Python 3.12 and pass -Python <path> if needed." }
& .\.venv\Scripts\python.exe -m pip install -r requirements-lock.txt
if ($LASTEXITCODE -ne 0) { throw "Python dependency installation failed." }
Push-Location dashboard
try {
    if (Test-Path package-lock.json) { npm.cmd ci } else { npm.cmd install }
    if ($LASTEXITCODE -ne 0) { throw "Dashboard dependency installation failed." }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Dashboard build failed." }
} finally { Pop-Location }
Write-Host "RetroSense is ready. Run powershell -ExecutionPolicy Bypass -File scripts/start.ps1"
