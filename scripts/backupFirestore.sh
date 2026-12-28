#!/usr/bin/env bash
set -euo pipefail

PROJECT_ID="${FIREBASE_PROJECT_ID:-partnersportalllp}"
BUCKET="gs://${PROJECT_ID}-autoworkflow-backups/$(date +%Y-%m-%d)"

gcloud firestore export "$BUCKET" \
  --project="$PROJECT_ID" \
  --collection-ids="partners,partner_private,partner_users,deal_locks,deal_registrations,active_retainers,commission_ledger,partner_invoices,approval_queue,enablement_assets,audit_logs,alert_queue,sync_telemetry"

echo "Partner Portal Firestore backup completed: $BUCKET"
