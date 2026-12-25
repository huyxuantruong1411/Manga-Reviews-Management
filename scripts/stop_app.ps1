[CmdletBinding()]
param(
    [string]$PidFile = "",
    [int]$BackendPort = 8000,
    [int]$DrainTimeoutSec = 5,
    [switch]$SkipInfraCleanup
)

$ErrorActionPreference = "SilentlyContinue"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if ([string]::IsNullOrWhiteSpace($PidFile)) {
    $PidFile = Join-Path $RepoRoot ".local\app-pids.json"
}

$AllowedProcessRegex = '^(python|python3|pythonw|uv|node|pnpm|uvicorn|arq|cmd)(\.exe)?$'

function Test-ManagedProcessIdentity {
    param(
        [int]$ProcessId,
        [string]$ExpectedName = "",
        [string]$ExpectedStartUtc = ""
    )
    if ($ProcessId -le 0) { return $false }
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $proc) { return $false }
    if ($proc.ProcessName -notmatch $AllowedProcessRegex) { return $false }
    if ($ExpectedName -and ($proc.ProcessName -ine $ExpectedName)) { return $false }
    if ($ExpectedStartUtc) {
        try {
            $expectedDt = [DateTime]::Parse(
                $ExpectedStartUtc,
                [System.Globalization.CultureInfo]::InvariantCulture,
                [System.Globalization.DateTimeStyles]::RoundtripKind
            ).ToUniversalTime()
            $actualDt = $proc.StartTime.ToUniversalTime()
            if ([Math]::Abs(($actualDt - $expectedDt).TotalSeconds) -gt 2.5) {
                return $false
            }
        } catch {
            return $false
        }
    }
    return $true
}

if (-not (Test-Path $PidFile)) {
    Write-Host "[stop_app] No PID file found ($PidFile)."
    exit 0
}

$rawJson = Get-Content -Path $PidFile -Raw
if ([string]::IsNullOrWhiteSpace($rawJson)) {
    Remove-Item -Path $PidFile -Force -ErrorAction SilentlyContinue
    Write-Host "[stop_app] Empty PID file removed ($PidFile)."
    exit 0
}

$data = $rawJson | ConvertFrom-Json
if (($data.PSObject.Properties.Name -contains "backend_port") -and $data.backend_port) {
    $BackendPort = [int]$data.backend_port
}

$serviceMap = @{}
if ($data.PSObject.Properties.Name -contains "services" -and $data.services) {
    foreach ($prop in $data.services.PSObject.Properties) {
        if ($prop.Value) {
            $serviceMap[$prop.Name] = [pscustomobject]@{
                pid            = [int]($prop.Value.pid)
                name           = [string]($prop.Value.name)
                start_time_utc = [string]($prop.Value.start_time_utc)
            }
        }
    }
} else {
    foreach ($prop in $data.PSObject.Properties) {
        if ($prop.Value -is [int] -or $prop.Value -is [long] -or $prop.Value -is [string]) {
            $serviceMap[$prop.Name] = [pscustomobject]@{
                pid            = [int]($prop.Value)
                name           = ""
                start_time_utc = ""
            }
        }
    }
}

if (-not $SkipInfraCleanup) {
    try {
        Invoke-WebRequest -Method Post -Uri "http://127.0.0.1:$BackendPort/api/semantic/worker/release-gpu" -TimeoutSec 2 -UseBasicParsing | Out-Null
    } catch {}
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    if ($dockerCmd) {
        try {
            docker exec manga-redis redis-cli DEL semantic:gpu_lock semantic:warm:state semantic:warm:release_requested *> $null
        } catch {}
    }
}

$orderedNames = @()
foreach ($preferred in @("semantic_worker", "backend", "frontend")) {
    if ($serviceMap.ContainsKey($preferred)) {
        $orderedNames += $preferred
    }
}
foreach ($extraName in $serviceMap.Keys) {
    if ($orderedNames -notcontains $extraName) {
        $orderedNames += $extraName
    }
}

foreach ($svcName in $orderedNames) {
    $entry = $serviceMap[$svcName]
    $procId = [int]$entry.pid
    if ($procId -le 0) { continue }

    $liveProc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if (-not $liveProc) {
        Write-Host "[stop_app] $($svcName) (PID=$procId) already exited."
        continue
    }

    if (-not (Test-ManagedProcessIdentity -ProcessId $procId -ExpectedName $entry.name -ExpectedStartUtc $entry.start_time_utc)) {
        Write-Host "[stop_app] SKIP $($svcName) (PID=$procId): process identity/StartTime mismatch (possible recycled PID)."
        continue
    }

    $waitSec = if ($svcName -eq "semantic_worker") { [Math]::Max(1, $DrainTimeoutSec) } else { 2 }
    Write-Host "[stop_app] Draining $($svcName) (PID=$procId, wait=${waitSec}s)..."
    Stop-Process -Id $procId -ErrorAction SilentlyContinue

    $deadline = (Get-Date).AddSeconds($waitSec)
    while ((Get-Date) -lt $deadline) {
        if (-not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 250
    }

    if (Get-Process -Id $procId -ErrorAction SilentlyContinue) {
        Write-Host "[stop_app] Force stopping $($svcName) tree (PID=$procId)..."
        cmd /c "taskkill /PID $procId /T /F >nul 2>&1" | Out-Null
    }
}

Remove-Item -Path $PidFile -Force -ErrorAction SilentlyContinue
Write-Host "[stop_app] Stopped managed local stack."
