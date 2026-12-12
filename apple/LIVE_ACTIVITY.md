# Live Activity «ما ينتظر» (admin app)

## What it shows
Site orders waiting for payment, WhatsApp conversations that need a person (manager only), how long the oldest has waited
(green, amber after 10 minutes, red after 30) and, for the manager, today's number of site orders. Never a name, number,
phone or amount. A partner sees site orders only.

## When
- Starts at the first waiting item: from the app, or by push-to-start (iOS 17.2+) on every enrolled phone of every manager.
  An unpaid order counts as new work only after the alerts' grace time (10 minutes), so a normal checkout starts nothing.
- Updates when the content changes; a repeat about every 30 minutes keeps it from going stale (45 minutes).
- Ends when nothing waits, and stays 5 minutes saying so.
- One run sends at a time: it first takes a short lease (`adminLive/lease`, 60 seconds, given back at the end), so two instances
  never send the same push; a run that finds it held waits briefly, then books a retry.
- A card the person withdrew while the app was closed answers «gone» at the next push. The same run then starts a new card
  for the items that just arrived (never for items the person already saw).
- An empty read of the stored orders, when the last run saw some waiting, ends no card at once: a second read minutes later
  must say the same. Meanwhile the run goes on with the orders it last saw, so a new conversation is still announced.
- The card routes accept 60 calls per phone (counted by its id and key together) every 5 minutes, (429 after). A phone not seen to succeed before also counts
  against 300 new ones per window, so invented ids cannot lock out an enrolled phone. The Eventarc and Cloud Tasks routes are not limited.
- Counts are counted from the stored orders and conversations on each run (same rule as the page: `src/lib/recordState.ts`).
- A swiped card stays away until more is waiting (app); the server may start it again only for a new item.
- «استلمت المحادثة» (iOS 17+, manager, device unlocked) takes the longest-waiting conversation that is not claimed or
  assigned to someone else. It records `claimedBy` (never `assignedTo`, so nobody is locked out of replying); the
  conversation leaves the card but stays in the inbox's «needs support» queue until answered. A claim ends when the
  conversation goes back to the bot, closes or asks for a person again. It sends no message to the customer. If it fails (offline, enrolment expired) nothing changes; open the app.

## Pieces
- `src/lib/adminLivePush.ts` (pure rules), `adminLiveService.ts` (I/O), `liveTrigger.ts`; routes in `server.ts` under
  `/api/admin-live/`. `/api/push/live-token` stays for builds up to 1.0.3.
- `apple/LiveActivityKit` (shared with the other apps; do not edit here only, check with `node verify.mjs`).
- A phone is enrolled by the signed-in page once (then weekly) with a random key kept in the keychain; the server stores
  only its hash and forgets it after 30 days without renewal or on sign-out.
- The Lock Screen is Arabic only, like the app.

## Setup and deploy (not done by the pull request)
1. Merge: Cloud Build deploys. The service's traffic is **pinned**, so the new revision gets 0%: tag it, smoke-test, then
   `gcloud run services update-traffic` by hand.
2. Only then `bash scripts/setup-admin-live-events.sh` (Eventarc triggers, one Cloud Tasks queue, one service account;
   free tier; no Scheduler, no always-on CPU). It changes no service setting and moves no traffic.
3. Release the iPhone build (1.0.4, 13) and the Android build (1.0.4, 5).

Without step 2 the card still follows the alert paths and the open app, but not silent changes.

## Android
An ongoing notification (Live Update on Android 16 where granted), read from `/api/admin-live/state` when the app is
opened or left and then about every 15 minutes (JobScheduler). There is no Firebase Cloud Messaging, so nothing arrives
the moment it happens while the app is closed.

## Rollback
Revert the merge (or move traffic back to the previous revision); delete the three Eventarc triggers and the queue
`admin-live-heartbeat`. Old tokens in `apnsAdminLiveTokens` expire by themselves.
