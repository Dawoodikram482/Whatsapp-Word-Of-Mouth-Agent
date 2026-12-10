#!/usr/bin/env bash
# Deploy to Cloud Run. Run from the repo root after `gcloud auth login`.
#
#   PROJECT_ID=my-project REGION=europe-west4 ./scripts/deploy.sh setup    # once
#   PROJECT_ID=my-project REGION=europe-west4 ./scripts/deploy.sh secrets  # once, and when a secret changes
#   PROJECT_ID=my-project REGION=europe-west4 ./scripts/deploy.sh deploy   # every release
#
# Each step is safe to re-run.
set -euo pipefail

: "${PROJECT_ID:?Set PROJECT_ID}"
REGION="${REGION:-europe-west4}"          # Netherlands (Eemshaven)
SERVICE="${SERVICE:-klickie-wom-bot}"
SA_NAME="${SERVICE}-sa"
SA="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null

setup() {
  echo "Enabling APIs..."
  gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
    firestore.googleapis.com aiplatform.googleapis.com secretmanager.googleapis.com

  echo "Creating Firestore database (Native mode) if missing..."
  gcloud firestore databases describe --database="(default)" >/dev/null 2>&1 || \
    gcloud firestore databases create --database="(default)" --location="$REGION" --type=firestore-native

  echo "Creating service account with least privilege..."
  gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
    gcloud iam service-accounts create "$SA_NAME" --display-name="WhatsApp word-of-mouth bot"
  for role in roles/datastore.user roles/aiplatform.user roles/secretmanager.secretAccessor; do
    gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" --role="$role" --condition=None >/dev/null
  done
  echo "Setup done."
}

put_secret() {
  local name="$1" value="$2"
  if gcloud secrets describe "$name" >/dev/null 2>&1; then
    printf '%s' "$value" | gcloud secrets versions add "$name" --data-file=-
  else
    printf '%s' "$value" | gcloud secrets create "$name" --replication-policy=automatic --data-file=-
  fi
}

secrets() {
  # Prompts so secrets never end up in shell history or in this file.
  for name in API_KEY AUTHOR_HASH_SALT WHATSAPP_VERIFY_TOKEN WHATSAPP_APP_SECRET WHATSAPP_ACCESS_TOKEN; do
    read -r -s -p "Value for $name (leave empty to skip): " value; echo
    [[ -n "$value" ]] && put_secret "$name" "$value"
  done
  echo "Secrets stored."
}

deploy() {
  : "${WHATSAPP_PHONE_NUMBER_ID:?Set WHATSAPP_PHONE_NUMBER_ID (not secret, from the Meta API Setup page)}"
  gcloud run deploy "$SERVICE" \
    --source . \
    --region "$REGION" \
    --service-account "$SA" \
    --allow-unauthenticated \
    --memory 512Mi \
    --max-instances 2 \
    --set-env-vars "LLM_PROVIDER=gemini,STORE=firestore,GOOGLE_CLOUD_PROJECT=$PROJECT_ID,GOOGLE_CLOUD_LOCATION=global,WHATSAPP_PHONE_NUMBER_ID=$WHATSAPP_PHONE_NUMBER_ID" \
    --set-secrets "API_KEY=API_KEY:latest,AUTHOR_HASH_SALT=AUTHOR_HASH_SALT:latest,WHATSAPP_VERIFY_TOKEN=WHATSAPP_VERIFY_TOKEN:latest,WHATSAPP_APP_SECRET=WHATSAPP_APP_SECRET:latest,WHATSAPP_ACCESS_TOKEN=WHATSAPP_ACCESS_TOKEN:latest"
  URL=$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')
  echo
  echo "Deployed: $URL"
  echo "Webhook URL for Meta: $URL/webhook"
}

case "${1:-}" in
  setup) setup ;;
  secrets) secrets ;;
  deploy) deploy ;;
  *) echo "Usage: $0 setup|secrets|deploy"; exit 1 ;;
esac
