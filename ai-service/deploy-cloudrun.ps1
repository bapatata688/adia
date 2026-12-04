<#
.SYNOPSIS
    Reproducible, < $1/month FinOps-hardened Cloud Run deployment for ADIA AI Service.
.DESCRIPTION
    Deploys adia-ai-service to project adia-dev (us-central1) with:
      - --no-allow-unauthenticated (IAM OIDC enforcement at Google Frontend)
      - Scale-to-zero (--min-instances 0, --max-instances 1) + CPU throttling
      - Least-privilege runtime SA (adia-ai-runtime@adia-dev.iam.gserviceaccount.com)
      - Exclusive roles/run.invoker binding for adia-backend-invoker@adia-dev.iam.gserviceaccount.com
      - Runtime secrets read strictly from shell environment variables (never hardcoded)

.EXAMPLE
    $env:DATABASE_URL = "postgresql://user:pass@ep-xxx.us-east-1.aws.neon.tech/adia?sslmode=require"
    $env:INTERNAL_SERVICE_SECRET = "<64-char-hex-secret>"
    $env:GEMINI_API_KEY = "<your-free-ai-studio-key>"
    .\deploy-cloudrun.ps1
#>

[CmdletBinding()]
param(
    [string]$ProjectId = "adia-dev",
    [string]$Region = "us-central1",
    [string]$ServiceName = "adia-ai-service",
    [string]$LlmProvider = $(if ($env:LLM_PROVIDER) { $env:LLM_PROVIDER } else { "gemini" })
)

$ErrorActionPreference = "Stop"

$RuntimeSa = "adia-ai-runtime@$ProjectId.iam.gserviceaccount.com"
$InvokerSa = "adia-backend-invoker@$ProjectId.iam.gserviceaccount.com"

if (-not $env:DATABASE_URL) {
    throw "DATABASE_URL environment variable is required. Set `$env:DATABASE_URL before running."
}
if (-not $env:INTERNAL_SERVICE_SECRET -or $env:INTERNAL_SERVICE_SECRET.Length -lt 32) {
    throw "INTERNAL_SERVICE_SECRET environment variable (>= 32 chars) is required. Set `$env:INTERNAL_SERVICE_SECRET before running."
}
if ($LlmProvider -eq "gemini" -and -not $env:GEMINI_API_KEY) {
    throw "GEMINI_API_KEY environment variable is required when LLM_PROVIDER=gemini."
}

$DbSsl = if ($env:DB_SSL) { $env:DB_SSL } else { "true" }
$GeminiModel = if ($env:GEMINI_MODEL) { $env:GEMINI_MODEL } else { "gemini-4-hydrogen" }
$GeminiFallbackModels = if ($env:GEMINI_FALLBACK_MODELS) { $env:GEMINI_FALLBACK_MODELS } else { "gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.5-flash" }

$EnvList = @(
    "APP_ENV=production",
    "DB_SSL=$DbSsl",
    "LLM_PROVIDER=$LlmProvider",
    "GEMINI_MODEL=$GeminiModel",
    "GEMINI_FALLBACK_MODELS=$GeminiFallbackModels",
    "EMBEDDING_PROVIDER=onnx",
    "GUARD_MODE=shared_head",
    "GUARD_THRESHOLD=0.75",
    "TIMEZONE=America/El_Salvador",
    "AI_MAX_BODY_BYTES=65536",
    "AI_MAX_TOTAL_INPUT_CHARS=6000",
    "AI_CHAT_USER_RPM=15",
    "AI_CHAT_GLOBAL_RPM=60",
    "AI_INDEX_USER_RPM=5",
    "AI_INDEX_GLOBAL_RPM=20",
    "AI_GUARD_GLOBAL_RPM=30",
    "AI_HEALTH_IP_RPM=60",
    "AI_AUTH_FAIL_IP_RPM=10",
    "GEMINI_MAX_OUTPUT_TOKENS=1024",
    "GEMINI_TIMEOUT_SECONDS=25.0",
    "GEMINI_MAX_HOPS=3",
    "GEMINI_MAX_TOOL_CALLS_PER_REQUEST=5",
    "AI_DAILY_GLOBAL_REQUEST_CAP=80",
    "AI_DAILY_USER_REQUEST_CAP=25",
    "AI_DAILY_GLOBAL_TOKEN_CAP=120000",
    "AI_DAILY_USER_TOKEN_CAP=30000",
    "AI_MONTHLY_COST_CAP_USD=0.90",
    "GEMINI_EST_INPUT_COST_PER_1M=0.15",
    "GEMINI_EST_OUTPUT_COST_PER_1M=0.60",
    "AI_DAILY_INDEX_USER_CAP=10",
    "DATABASE_URL=$($env:DATABASE_URL)",
    "INTERNAL_SERVICE_SECRET=$($env:INTERNAL_SERVICE_SECRET)"
)

if ($env:GEMINI_API_KEY) {
    $EnvList += "GEMINI_API_KEY=$($env:GEMINI_API_KEY)"
}

$EnvVarsArg = "^|^" + ($EnvList -join "|")

$StagingDir = Join-Path ([System.IO.Path]::GetTempPath()) ("adia-ai-deploy-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

try {
    Copy-Item -Path (Join-Path $PSScriptRoot "Dockerfile") -Destination $StagingDir
    Copy-Item -Path (Join-Path $PSScriptRoot "requirements.txt") -Destination $StagingDir
    Copy-Item -Path (Join-Path $PSScriptRoot "app") -Destination $StagingDir -Recurse
    Copy-Item -Path (Join-Path $PSScriptRoot "models") -Destination $StagingDir -Recurse
    Get-ChildItem -Path $StagingDir -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force

    Write-Host "Deploying $ServiceName to project=$ProjectId region=$Region (private IAM + FinOps caps)..." -ForegroundColor Cyan

    & gcloud run deploy $ServiceName `
        --quiet `
        --project $ProjectId `
        --region $Region `
        --source $StagingDir `
        --no-allow-unauthenticated `
        --min-instances 0 `
        --max-instances 1 `
        --cpu 1 `
        --memory 1Gi `
        --concurrency 10 `
        --timeout 60 `
        --cpu-throttling `
        --ingress all `
        --service-account $RuntimeSa `
        --set-env-vars $EnvVarsArg

    if ($LASTEXITCODE -ne 0) {
        throw "gcloud run deploy failed with exit code $LASTEXITCODE"
    }

    Write-Host "Binding exclusive roles/run.invoker to $InvokerSa..." -ForegroundColor Cyan
    & gcloud run services add-iam-policy-binding $ServiceName `
        --project $ProjectId `
        --region $Region `
        --member "serviceAccount:$InvokerSa" `
        --role "roles/run.invoker" | Out-Null

    if ($LASTEXITCODE -ne 0) {
        throw "gcloud run services add-iam-policy-binding failed with exit code $LASTEXITCODE"
    }

    $ServiceUrl = & gcloud run services describe $ServiceName `
        --project $ProjectId `
        --region $Region `
        --format "value(status.url)"

    Write-Host "Deployment complete. Private Cloud Run URL: $ServiceUrl" -ForegroundColor Green
}
finally {
    if (Test-Path $StagingDir) {
        Remove-Item -Path $StagingDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
