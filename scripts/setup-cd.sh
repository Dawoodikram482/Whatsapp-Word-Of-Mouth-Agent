#!/usr/bin/env bash
# One-time setup so GitHub Actions can deploy to Cloud Run without any stored key.
# Run in Cloud Shell from the repo root:
#
#   PROJECT_ID=wom-bot-517313 GITHUB_REPO=<github-user>/<repo-name> ./scripts/setup-cd.sh
#
# How it works (Workload Identity Federation):
#   GitHub gives each workflow run a signed token saying "I am repo X".
#   Google trusts tokens from GitHub, but ONLY for the repo named below,
#   and lets them act as a deployer service account with minimal rights.
# Safe to re-run.
set -euo pipefail

: "${PROJECT_ID:?Set PROJECT_ID}"
: "${GITHUB_REPO:?Set GITHUB_REPO as owner/name, e.g. jane/wom-bot}"
SERVICE="${SERVICE:-wom-bot}"
POOL=github
PROVIDER=github-repo
DEPLOYER=github-deployer
DEPLOYER_SA="${DEPLOYER}@${PROJECT_ID}.iam.gserviceaccount.com"
RUNTIME_SA="${SERVICE}-sa@${PROJECT_ID}.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID" >/dev/null
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')

gcloud services enable iamcredentials.googleapis.com sts.googleapis.com

echo "Creating identity pool and GitHub provider (limited to $GITHUB_REPO)..."
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" \
    --location=global --workload-identity-pool="$POOL" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition="assertion.repository=='${GITHUB_REPO}'"

echo "Creating deployer service account with minimal roles..."
gcloud iam service-accounts describe "$DEPLOYER_SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "$DEPLOYER" --display-name="GitHub Actions deployer"
for role in roles/run.developer roles/artifactregistry.writer; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$DEPLOYER_SA" --role="$role" --condition=None >/dev/null
done
# The deployer may launch the service AS the runtime account, nothing more.
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --member="serviceAccount:$DEPLOYER_SA" --role=roles/iam.serviceAccountUser >/dev/null

echo "Letting only $GITHUB_REPO act as the deployer..."
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${GITHUB_REPO}" >/dev/null

cat <<EOF

Done. Add these three as GitHub repository VARIABLES
(repo → Settings → Secrets and variables → Actions → Variables tab → New repository variable).
They are not secrets: knowing them is useless without being that exact repo.

  GCP_PROJECT_ID     ${PROJECT_ID}
  GCP_WIF_PROVIDER   projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}
  GCP_DEPLOYER_SA    ${DEPLOYER_SA}

EOF
