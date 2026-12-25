[CmdletBinding()]
param(
    [switch]$OpenBrowser,
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 5173,
    [string]$PidFile = "",
    [switch]$Force,
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$LocalDir = Join-Path $RepoRoot ".local"
$LogDir = Join-Path $LocalDir "logs"
if ([string]::IsNullOrWhiteSpace($PidFile)) {
    $PidFile = Join-Path $LocalDir "app-pids.json"
}

$AllowedProcessRegex = '^(python|python3|pythonw|uv|node|pnpm|uvicorn|arq|cmd)(\.exe)?$'

function Test-TrackedProcessAlive {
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

function Get-TrackedServicesFromPidFile {
    param([string]$Path)
    $list = @()
    if (-not (Test-Path $Path)) { return $list }
    $raw = Get-Content -Path $Path -Raw -ErrorAction SilentlyContinue
    if ([string]::IsNullOrWhiteSpace($raw)) { return $list }
    $data = $raw | ConvertFrom-Json -ErrorAction SilentlyContinue
    if (-not $data) { return $list }

    if ($data.PSObject.Properties.Name -contains "services" -and $data.services) {
        foreach ($prop in $data.services.PSObject.Properties) {
            $val = $prop.Value
            if ($val) {
                $list += [pscustomobject]@{
                    service        = $prop.Name
                    pid            = [int]($val.pid)
                    name           = [string]($val.name)
                    start_time_utc = [string]($val.start_time_utc)
                }
            }
        }
    } else {
        foreach ($prop in $data.PSObject.Properties) {
            if ($prop.Value -is [int] -or $prop.Value -is [long] -or $prop.Value -is [string]) {
                $list += [pscustomobject]@{
                    service        = $prop.Name
                    pid            = [int]($prop.Value)
                    name           = ""
                    start_time_utc = ""
                }
            }
        }
    }
    return $list
}

function New-TrackedProcessRecord {
    param([System.Diagnostics.Process]$Proc)
    $procName = ""
    $startUtc = ""
    try { $procName = [string]$Proc.ProcessName } catch {}
    try { $startUtc = $Proc.StartTime.ToUniversalTime().ToString("o") } catch {}
    return @{
        pid            = [int]$Proc.Id
        name           = $procName
        start_time_utc = $startUtc
    }
}

# Preflight 1: Refuse if existing PID file points to live identity-matched managed processes
if ((Test-Path $PidFile) -and (-not $Force)) {
    $tracked = Get-TrackedServicesFromPidFile -Path $PidFile
    $aliveList = @()
    foreach ($entry in $tracked) {
        if (Test-TrackedProcessAlive -ProcessId $entry.pid -ExpectedName $entry.name -ExpectedStartUtc $entry.start_time_utc) {
            $aliveList += "$($entry.service)(PID=$($entry.pid))"
        }
    }
    if ($aliveList.Count -gt 0) {
        Write-Error "[start_app] Managed stack already running ($($aliveList -join ', ')). Run scripts/stop_app.ps1 first or pass -Force."
        exit 1
    }
}

# Preflight 2: Refuse if BackendPort or FrontendPort is already listening
if (-not $Force) {
    foreach ($port in @($BackendPort, $FrontendPort)) {
        $listeners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
        if ($listeners.Count -gt 0) {
            $ownerPid = [int]$listeners[0].OwningProcess
            $ownerProc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
            $ownerName = if ($ownerProc) { $ownerProc.ProcessName } else { "unknown" }
            Write-Error "[start_app] Port $port is already in use by PID=$ownerPid ($ownerName). Stop the existing process or pass -Force."
            exit 1
        }
    }
}

if ($CheckOnly) {
    Write-Host "[start_app] Preflight checks passed (ports $BackendPort, $FrontendPort available)." -ForegroundColor Green
    exit 0
}

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# 1. Start Redis & MinIO if Docker daemon is reachable
$dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
if ($dockerCmd) {
    try {
        docker info *> $null
        if ($LASTEXITCODE -eq 0) {
            Write-Host "[start_app] Starting Redis & MinIO containers..." -ForegroundColor Cyan
            docker compose -f (Join-Path $RepoRoot "backend\docker-compose.yml") up -d redis minio
        }
    } catch {
        Write-Warning "Docker daemon unreachable; assuming Redis & MinIO are already running."
    }
}

$services = @{}

Write-Host "[start_app] Starting FastAPI Backend on port $BackendPort..." -ForegroundColor Cyan
$backendProc = Start-Process -FilePath "uv" `
    -ArgumentList @("run", "--project", "backend", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", "$BackendPort", "--timeout-graceful-shutdown", "5") `
    -WorkingDirectory $RepoRoot `
    -RedirectStandardOutput (Join-Path $LogDir "backend.out.log") `
    -RedirectStandardError (Join-Path $LogDir "backend.err.log") `
    -PassThru -WindowStyle Hidden
$services["backend"] = New-TrackedProcessRecord -Proc $backendProc

Write-Host "[start_app] Starting Semantic ARQ Worker (arq:semantic)..." -ForegroundColor Cyan
$workerProc = Start-Process -FilePath "uv" `
    -ArgumentList @("run", "--project", "backend", "arq", "backend.tasks.semantic_worker.WorkerSettings") `
    -WorkingDirectory $RepoRoot `
    -RedirectStandardOutput (Join-Path $LogDir "semantic-worker.out.log") `
    -RedirectStandardError (Join-Path $LogDir "semantic-worker.err.log") `
    -PassThru -WindowStyle Hidden
$services["semantic_worker"] = New-TrackedProcessRecord -Proc $workerProc

Write-Host "[start_app] Starting Frontend Vite dev server on port $FrontendPort..." -ForegroundColor Cyan
$viteBin = Join-Path $RepoRoot "frontend\node_modules\vite\bin\vite.js"
if (Test-Path $viteBin) {
    $frontendProc = Start-Process -FilePath "node" `
        -ArgumentList @($viteBin, "--port", "$FrontendPort") `
        -WorkingDirectory (Join-Path $RepoRoot "frontend") `
        -RedirectStandardOutput (Join-Path $LogDir "frontend.out.log") `
        -RedirectStandardError (Join-Path $LogDir "frontend.err.log") `
        -PassThru -WindowStyle Hidden
} else {
    $frontendProc = Start-Process -FilePath "cmd.exe" `
        -ArgumentList @("/c", "pnpm.cmd", "--dir", "frontend", "run", "dev", "--", "--port", "$FrontendPort") `
        -WorkingDirectory $RepoRoot `
        -RedirectStandardOutput (Join-Path $LogDir "frontend.out.log") `
        -RedirectStandardError (Join-Path $LogDir "frontend.err.log") `
        -PassThru -WindowStyle Hidden
}
$services["frontend"] = New-TrackedProcessRecord -Proc $frontendProc

$pidDir = Split-Path -Parent $PidFile
if ($pidDir) {
    New-Item -ItemType Directory -Force -Path $pidDir | Out-Null
}
@{
    schema_version = 2
    created_at     = (Get-Date).ToUniversalTime().ToString("o")
    backend_port   = $BackendPort
    frontend_port  = $FrontendPort
    services       = $services
} | ConvertTo-Json -Depth 4 | Set-Content -Path $PidFile -Encoding UTF8

# Wait for backend health
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$BackendPort/health" -TimeoutSec 2 -UseBasicParsing
        if ($resp.StatusCode -eq 200) {
            $ready = $true
            break
        }
    } catch {}
    Start-Sleep -Seconds 1
}

if ($ready) {
    Write-Host "[start_app] Ready! UI: http://localhost:$FrontendPort/semantic-lab" -ForegroundColor Green
    if ($OpenBrowser) {
        Start-Process "http://localhost:$FrontendPort"
    }
} else {
    Write-Warning "Backend did not answer /health within 30s; inspect .local/logs/backend.*.log"
}
