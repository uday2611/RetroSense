param([switch]$NoBrowser)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
$python = Join-Path $PWD ".venv\Scripts\python.exe"
if (-not (Test-Path $python) -or -not (Test-Path dashboard\dist\index.html)) {
    throw "Run scripts/setup.ps1 first."
}
New-Item -ItemType Directory -Force data | Out-Null
$backend = Start-Process -FilePath $python -ArgumentList "-m","uvicorn","retrosense.backend:app","--host","127.0.0.1","--port","8000","--no-access-log" -WindowStyle Hidden -PassThru -RedirectStandardOutput data/backend-out.log -RedirectStandardError data/backend-error.log
$edge = $null
try {
    $ready = $false
    for ($i=0; $i -lt 30; $i++) {
        try { $null = Invoke-RestMethod http://127.0.0.1:8000/api/health -TimeoutSec 1; $ready = $true; break }
        catch { Start-Sleep -Milliseconds 300 }
    }
    if (-not $ready -or $backend.HasExited) { throw "Backend failed to start. See data/backend-error.log." }
    $edge = Start-Process -FilePath $python -ArgumentList "-m","uvicorn","retrosense.edge:app","--host","127.0.0.1","--port","8765","--no-access-log" -WindowStyle Hidden -PassThru -RedirectStandardOutput data/edge-out.log -RedirectStandardError data/edge-error.log
    Write-Host "Dashboard: http://127.0.0.1:8000  |  Edge: http://127.0.0.1:8765"
    if (-not $NoBrowser) { Start-Process "http://127.0.0.1:8000" }
    Write-Host "Press Ctrl+C to stop RetroSense."
    while (-not $backend.HasExited -and -not $edge.HasExited) { Start-Sleep -Seconds 1 }
    throw "A RetroSense process exited. Check data/*.log."
} finally {
    if ($edge -and -not $edge.HasExited) { Stop-Process -Id $edge.Id }
    if (-not $backend.HasExited) { Stop-Process -Id $backend.Id }
}
