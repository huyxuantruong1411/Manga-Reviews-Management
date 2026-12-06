param(
    [switch]$OpenBrowser,
    [int]$BackendPort = 8000,
    [int]$FrontendPort = 5173
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$LocalDir = Join-Path $RepoRoot ".local"
$LogDir = Join-Path $LocalDir "logs"
$PidFile = Join-Path $LocalDir "app-pids.json"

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

$pids = @{}

Write-Host "[start_app] Starting FastAPI Backend on port $BackendPort..." -ForegroundColor Cyan
$backendProc = Start-Process -FilePath "uv" `
    -ArgumentList @("run", "--project", "backend", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", "$BackendPort") `
    -WorkingDirectory $RepoRoot `
    -RedirectStandardOutput (Join-Path $LogDir "backend.out.log") `
    -RedirectStandardError (Join-Path $LogDir "backend.err.log") `
    -PassThru -WindowStyle Hidden
$pids["backend"] = $backendProc.Id

Write-Host "[start_app] Starting Semantic ARQ Worker (arq:semantic)..." -ForegroundColor Cyan
$workerProc = Start-Process -FilePath "uv" `
    -ArgumentList @("run", "--project", "backend", "arq", "backend.tasks.semantic_worker.WorkerSettings") `
    -WorkingDirectory $RepoRoot `
    -RedirectStandardOutput (Join-Path $LogDir "semantic-worker.out.log") `
    -RedirectStandardError (Join-Path $LogDir "semantic-worker.err.log") `
    -PassThru -WindowStyle Hidden
$pids["semantic_worker"] = $workerProc.Id

Write-Host "[start_app] Starting Frontend Vite dev server on port $FrontendPort..." -ForegroundColor Cyan
$frontendProc = Start-Process -FilePath "pnpm" `
    -ArgumentList @("--dir", "frontend", "run", "dev", "--", "--port", "$FrontendPort") `
    -WorkingDirectory $RepoRoot `
    -RedirectStandardOutput (Join-Path $LogDir "frontend.out.log") `
    -RedirectStandardError (Join-Path $LogDir "frontend.err.log") `
    -PassThru -WindowStyle Hidden
$pids["frontend"] = $frontendProc.Id

$pids | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8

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
