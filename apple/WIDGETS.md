# Home Screen widgets («دفتر المراقبة»)

| Kind | Question | Families |
|---|---|---|
| `AdminQueue` | What waits for me, and since when? | small, medium, large, extra large, Lock Screen |
| `AdminToday` | How is today against the usual for this weekday? | small, medium, Lock Screen |
| `AdminQuickAccess` | Is the system healthy? (WhatsApp link, last alert) | small, medium, large |
| `AdminQueuePick` (iOS 17+) | One queue: site orders, conversations or all | small, large |

One reading (`ios/App/Shared/AdminGlance.swift`, `src/lib/adminWidget.ts`): counts and times only. No name, number, phone,
address, amount or order number. A partner gets site orders only (no conversations, no WhatsApp link).
Old after 45 minutes, expired after 2 hours. `GlanceKit` is a verbatim copy of Order's: change it there, then copy it.

Server: `/api/widget/{enroll,snapshot,revoke}`; keys (hashes) live in `apnsAdminLiveTokens`, so `firestore.rules` is unchanged.
Switches: `WIDGET_GLANCE=off` (reading and keys), `WIDGET_PUSH=off` (refresh pushes).

Cost: the Lock Screen card and the widgets share one read of the stored orders and of the waiting conversations; the widgets run after the card, in their own runner. «Nobody holds a key» is remembered for half an hour (an enrolment on the same instance counts at once).

Before the server deploy: the database is Enterprise edition and `firebase.json` does not deploy `firestore.indexes.json`, so create the `apnsAdminLiveTokens.owner` index (SPARSE_ANY) by hand with gcloud.

Before release: the widget extension now has `aps-environment`, so its App ID needs Push Notifications and a new profile.
Deploy the server first (admin traffic is pinned: tag, smoke-test, move traffic). Roll back by moving traffic back.

Gallery: `GLANCE_GALLERY_DIR=<scratch> swift test --package-path apple/NativeTests --filter AdminGlanceTests`.
