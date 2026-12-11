#!/usr/bin/env bash
# One-time setup of the admin Live Activity's event sources: `bash scripts/setup-admin-live-events.sh`, after the merged
# server is deployed AND serving traffic. Safe to run again: it creates only what is missing. It does not deploy, change
# the service's settings or move traffic (the service's traffic is pinned: see apple/LIVE_ACTIVITY.md).
# Cost: Cloud Tasks' first million operations a month are free, Eventarc charges nothing for Firestore events and their
# Pub/Sub transport stays far inside its 10 GiB free tier. No Scheduler job, no always-on CPU.
#   - Eventarc: every write to the stored orders and to a WhatsApp conversation posts to /api/admin-live/events, so the
#     card follows within seconds.
#   - Cloud Tasks: while a card is up, the server books the next moment it needs (colour change, refresh before stale).
set -euo pipefail
PROJECT=gen-lang-client-0200723670
REGION=europe-west3
SERVICE=service
DATABASE=ai-studio-7058254a-1b06-4783-89b7-2b95cb116681
QUEUE=admin-live-heartbeat
SA_NAME=admin-live-trigger
SA="$SA_NAME@$PROJECT.iam.gserviceaccount.com"
RUNTIME_SA="$(gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION" --format='value(spec.template.spec.serviceAccountName)')"
test -n "$RUNTIME_SA"

gcloud services enable eventarc.googleapis.com cloudtasks.googleapis.com pubsub.googleapis.com --project="$PROJECT"

# Its own identity for both wake-up sources; the server accepts no other. It may receive events and call this service.
gcloud iam service-accounts describe "$SA" --project="$PROJECT" >/dev/null 2>&1 || {
  gcloud iam service-accounts create "$SA_NAME" --project="$PROJECT" --display-name="Admin Live Activity wake-ups"
  sleep 20 # a new account takes a moment to be known to IAM
}
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role=roles/eventarc.eventReceiver --condition=None >/dev/null
gcloud run services add-iam-policy-binding "$SERVICE" --project="$PROJECT" --region="$REGION" \
  --member="serviceAccount:$SA" --role=roles/run.invoker >/dev/null

gcloud tasks queues describe "$QUEUE" --project="$PROJECT" --location="$REGION" >/dev/null 2>&1 ||
  gcloud tasks queues create "$QUEUE" --project="$PROJECT" --location="$REGION" --max-attempts=3 \
    --max-concurrent-dispatches=1 --max-dispatches-per-second=1

# The server books the wake-ups: it may add to this queue only, and sign the task as the trigger account.
gcloud tasks queues add-iam-policy-binding "$QUEUE" --project="$PROJECT" --location="$REGION" \
  --member="serviceAccount:$RUNTIME_SA" --role=roles/cloudtasks.enqueuer >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$SA" --project="$PROJECT" \
  --member="serviceAccount:$RUNTIME_SA" --role=roles/iam.serviceAccountUser >/dev/null

trigger() { # name, path pattern
  gcloud eventarc triggers describe "$1" --project="$PROJECT" --location="$REGION" >/dev/null 2>&1 ||
    gcloud eventarc triggers create "$1" --project="$PROJECT" --location="$REGION" \
      --destination-run-service="$SERVICE" --destination-run-region="$REGION" \
      --destination-run-path=/api/admin-live/events \
      --event-filters="type=google.cloud.firestore.document.v1.written" --event-filters="database=$DATABASE" \
      --event-filters-path-pattern="document=$2" \
      --event-data-content-type="application/protobuf" --service-account="$SA"
  # The transport's default is 10 seconds: a cold start would redeliver the event. Give the run time to answer.
  gcloud pubsub subscriptions update "$(gcloud eventarc triggers describe "$1" --project="$PROJECT" --location="$REGION" \
    --format='value(transport.pubsub.subscription)')" --project="$PROJECT" --ack-deadline=300 >/dev/null
}
trigger admin-live-orders 'orders/{docId}'
trigger admin-live-mirror 'appData/shared_company_data/shards/orders'
trigger admin-live-conversations 'whatsappConversations/{docId}'

echo "Done. Undo with: gcloud eventarc triggers delete admin-live-orders / admin-live-mirror / admin-live-conversations;"
echo "gcloud tasks queues delete $QUEUE; gcloud iam service-accounts delete $SA"
