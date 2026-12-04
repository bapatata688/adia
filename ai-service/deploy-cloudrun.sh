#!/usr/bin/env bash
# Reproducible, < $1/month FinOps-hardened Cloud Run deployment for ADIA AI Service.
# Reads DATABASE_URL, INTERNAL_SERVICE_SECRET, and GEMINI_API_KEY from shell env vars only.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ID="${GCP_PROJECT_ID:-adia-dev}"
REGION="${GCP_REGION:-us-central1}"
SERVICE_NAME="${CLOUD_RUN_SERVICE:-adia-ai-service}"
LLM_PROVIDER="${LLM_PROVIDER:-gemini}"
DB_SSL="${DB_SSL:-true}"
GEMINI_MODEL="${GEMINI_MODEL:-gemini-4-hydrogen}"
GEMINI_FALLBACK_MODELS="${GEMINI_FALLBACK_MODELS:-gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.5-flash}"

RUNTIME_SA="adia-ai-runtime@${PROJECT_ID}.iam.gserviceaccount.com"
INVOKER_SA="adia-backend-invoker@${PROJECT_ID}.iam.gserviceaccount.com"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL environment variable is required." >&2
  exit 1
fi

if [[ -z "${INTERNAL_SERVICE_SECRET:-}" || "${#INTERNAL_SERVICE_SECRET}" -lt 32 ]]; then
  echo "ERROR: INTERNAL_SERVICE_SECRET (>= 32 chars) environment variable is required." >&2
  exit 1
fi

if [[ "${LLM_PROVIDER}" == "gemini" && -z "${GEMINI_API_KEY:-}" ]]; then
  echo "ERROR: GEMINI_API_KEY environment variable is required when LLM_PROVIDER=gemini." >&2
  exit 1
fi

ENV_PAIRS=(
  "APP_ENV=production"
  "DB_SSL=${DB_SSL}"
  "LLM_PROVIDER=${LLM_PROVIDER}"
  "GEMINI_MODEL=${GEMINI_MODEL}"
  "GEMINI_FALLBACK_MODELS=${GEMINI_FALLBACK_MODELS}"
  "EMBEDDING_PROVIDER=onnx"
  "GUARD_MODE=shared_head"
  "GUARD_THRESHOLD=0.75"
  "TIMEZONE=America/El_Salvador"
  "AI_MAX_BODY_BYTES=65536"
  "AI_MAX_TOTAL_INPUT_CHARS=6000"
  "AI_CHAT_USER_RPM=15"
  "AI_CHAT_GLOBAL_RPM=60"
  "AI_INDEX_USER_RPM=5"
  "AI_INDEX_GLOBAL_RPM=20"
  "AI_GUARD_GLOBAL_RPM=30"
  "AI_HEALTH_IP_RPM=60"
  "AI_AUTH_FAIL_IP_RPM=10"
  "GEMINI_MAX_OUTPUT_TOKENS=1024"
  "GEMINI_TIMEOUT_SECONDS=25.0"
  "GEMINI_MAX_HOPS=3"
  "GEMINI_MAX_TOOL_CALLS_PER_REQUEST=5"
  "AI_DAILY_GLOBAL_REQUEST_CAP=80"
  "AI_DAILY_USER_REQUEST_CAP=25"
  "AI_DAILY_GLOBAL_TOKEN_CAP=120000"
  "AI_DAILY_USER_TOKEN_CAP=30000"
  "AI_MONTHLY_COST_CAP_USD=0.90"
  "GEMINI_EST_INPUT_COST_PER_1M=0.15"
  "GEMINI_EST_OUTPUT_COST_PER_1M=0.60"
  "AI_DAILY_INDEX_USER_CAP=10"
  "DATABASE_URL=${DATABASE_URL}"
  "INTERNAL_SERVICE_SECRET=${INTERNAL_SERVICE_SECRET}"
)

if [[ -n "${GEMINI_API_KEY:-}" ]]; then
  ENV_PAIRS+=("GEMINI_API_KEY=${GEMINI_API_KEY}")
fi

JOINED_ENV=$(IFS='|'; echo "${ENV_PAIRS[*]}")
ENV_VARS_ARG="^|^${JOINED_ENV}"

STAGING_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${STAGING_DIR}"
}
trap cleanup EXIT

cp "${SCRIPT_DIR}/Dockerfile" "${STAGING_DIR}/"
cp "${SCRIPT_DIR}/requirements.txt" "${STAGING_DIR}/"
cp -R "${SCRIPT_DIR}/app" "${STAGING_DIR}/app"
cp -R "${SCRIPT_DIR}/models" "${STAGING_DIR}/models"
find "${STAGING_DIR}" -type d -name "__pycache__" -exec rm -rf {} +

echo "Deploying ${SERVICE_NAME} to project=${PROJECT_ID} region=${REGION} (private IAM + FinOps caps)..."

gcloud run deploy "${SERVICE_NAME}" \
  --quiet \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --source "${STAGING_DIR}" \
  --no-allow-unauthenticated \
  --min-instances 0 \
  --max-instances 1 \
  --cpu 1 \
  --memory 1Gi \
  --concurrency 10 \
  --timeout 60 \
  --cpu-throttling \
  --ingress all \
  --service-account "${RUNTIME_SA}" \
  --set-env-vars "${ENV_VARS_ARG}"

echo "Binding exclusive roles/run.invoker to ${INVOKER_SA}..."
gcloud run services add-iam-policy-binding "${SERVICE_NAME}" \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --member "serviceAccount:${INVOKER_SA}" \
  --role "roles/run.invoker" >/dev/null

SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --project "${PROJECT_ID}" --region "${REGION}" --format 'value(status.url)')"
echo "Deployment complete. Private Cloud Run URL: ${SERVICE_URL}"
