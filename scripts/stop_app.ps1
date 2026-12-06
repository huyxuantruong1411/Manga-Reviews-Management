$ErrorActionPreference = "SilentlyContinue"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PidFile = Join-Path $RepoRoot ".local\app-pids.json"

if (-not (Test-Path $PidFile)) {
    Write-Host "[stop_app] No PID file found ($PidFile)."
    exit 0
}

$pids = Get-Content -Path $PidFile -Raw | ConvertFrom-Json
foreach ($prop in $pids.PSObject.Properties) {
    $procId = [int]$prop.Value
    if ($procId -gt 0) {
        Write-Host "[stop_app] Stopping $($prop.Name) (PID=$procId)..."
        cmd /c "taskkill /PID $procId /T /F >nul 2>&1" | Out-Null
    }
}
Remove-Item -Path $PidFile -Force -ErrorAction SilentlyContinue
Write-Host "[stop_app] Stopped managed local stack."
