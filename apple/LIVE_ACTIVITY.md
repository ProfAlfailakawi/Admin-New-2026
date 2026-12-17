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

## Phase 7: moments, «إخفاء», settings

The card is ONE moment at a time (charter section 6.5). For the admin the written order is:

| # | Moment | Kind | Decisive | Source |
|---|--------|------|----------|--------|
| 1 | WhatsApp needs to be linked again (the bot is silent for every customer) | `bridge` | yes, once, when it starts | `whatsappBridgeDevices` heartbeat reason `needs_auth` (the same fact the hourly alert push uses) |
| 2 | Unpaid site orders and conversations that need a person | `queue` | when something new arrives | the Phase 1 reading |

Only the first is shown; the other is the chip «و1 غيرها». A partner has the queue only. Hiding a moment hides only that event
(`LiveHideMemory`: a queue hide ends the card like a swipe; a bridge hide is also sent to the server as `bridge:<event>`, so the next
push does not bring it back). The third hide of a kind asks once whether to stop that kind.

Settings «شاشة القفل» (the kit's `LiveScreenPage`: one row in «المزيد» and the sidebar, pushed or in the detail column): the real card as a
preview, one main switch (`LiveCalmSettings.allOff`: ends every card, removes the push-to-start token, sends every kind as off) and, for the
manager, one switch per kind. No sound or quiet-hours controls: no push carries a sound. They are sent to `POST /api/admin-live/prefs` (the phone's own key; kinds are whitelisted, minutes and zone are
integers in range, the hidden list is capped at 20 and expires after 7 days) and the server honours them: an off kind is never started or
updated; a muted kind or quiet hours (from an earlier build) start the card at priority 5. It is UNVERIFIED on a device whether APNs accepts a push-to-start without `alert`, so the alert stays: at worst a silent banner, never no card. A fault that clears must hold 3 minutes before the card ends (flapping mints no new event id), and a stored fault is forgotten when no moments phone has a live token.

No regression: a phone enrolled by an older build has no `moments` flag on its device document, so it gets exactly the Phase 1 queue card. The
app re-enrols once to set the flag. A failed status read starts nothing and ends nothing. The queue reading, the admission limiter, the run
lease and the held empty-orders read are unchanged. Priority 10 is used only when something new starts the card, 5 otherwise.

### Every Lock Screen string (Arabic only on the device; English exists for tests and the gallery)
Hero numbers (counts, `!` in the compact island), «تم»; titles «بانتظارك», «واتساب», «لا شيء بانتظارك الآن»; footnotes «طلبات N · محادثات M»,
«طلبات تنتظر الدفع» (partner, or an admin with orders only), «محادثات تحتاج موظفًا» (chats only), «الرد الآلي متوقف», «قد لا تكون الأرقام محدّثة»; chip «و1 غيرها»; age line «أقدم انتظار N د» / «متوقف منذ N د»
(a live timer); buttons «استلمت المحادثة», «افتح الواتساب», «إخفاء»; push-to-start alerts «محادثة واتساب تحتاج رداً», «طلب جديد ينتظر الدفع»,
«واتساب يحتاج إعادة ربط» (title «إدارة التراث»). No name, phone, address, amount or order text, and no money. The line «طلبات اليوم» is no longer drawn.

### Not built here
Deliveries today, shop pulse, booth day, studio jobs: no reliable source or an owner definition is missing. Invoices with payment links and
the qattia: payment-adjacent, so no card. Kitchen, employee, accountant roles and the quiet-hours prayer window: owner decisions (section 8).
Android parity and any fallback notification: not touched.

### Deploy
Admin deploys land at 0% traffic. Tag `status.latestCreatedRevisionName`, smoke-test `/api/health` and `/api/push/alerts-status`, then
`gcloud run services update-traffic service --region europe-west3 --to-revisions=<rev>=100`, confirm `/api/version`, keep the previous revision for
rollback. No new trigger, queue or scheduler is needed. Roll back by moving traffic to the previous revision; the old build ignores the new fields.

## Phase 10: identity, seasons, tinted, no celebration
- **Seasons:** Ramadan only, computed on the device by the kit (no network, no server field), as one small moon symbol and a tint on the
  queue card's leading glyph. The link card (a fault) stays plain. The accent, symbol, heat tiles, words and layout are unchanged. This app holds no
  exam or competition dates, so none are injected. Rollback: set `AdminLiveFlags.seasonsEnabled` to `false` (one line). It is compile-time and
  not a settings switch: the extension cannot read an app setting (no App Groups), and a flag carried in the card would be overwritten by the next
  server push.
- **Celebration: none, on purpose.** The prompt (4.4) lists «تم التوصيل / تم اختبارك / رجع يعمل / تم التسليم». The queue's closing
  «لا شيء بانتظارك الآن» is an all-clear and the link card ends with no final card, so nothing here calls `liveCelebration` (a test keeps it so).
  To celebrate «رجع يعمل» when WhatsApp is linked again, the server would have to end the link card with a final state that carries the end time
  and the event id; that is a separate change.
- **Tinted and clear:** `LiveRenderStyleReader` at the root of every presentation; the buttons and the wait read the style. Best effort, unverified
  on a device (Apple documents the mode for widgets, not for Live Activities).
- **Fixed on the card:** the footnote no longer writes the hero's number a second time when only one kind waits; the buttons keep their words at a large
  text size (they grow with the text up to the card's cap and are never cut: when they and the wait do not fit side by side the wait goes, then the buttons stack).
- No string was added that shows a name or an amount. The Lock Screen strings listed above are unchanged except the one-kind footnote
  («محادثات تحتاج موظفًا»).

## Android
Admin Android now has a data-only FCM receiver behind authenticated device enrollment; it can render a queue event without opening the app, with `JobScheduler` as a delayed recovery path. The FCM server change must be deployed before the Android build. This does not claim FCM delivery while force-stopped, during Doze, or on a physical device has been verified. Android 16 may promote the ongoing notification to Live Update when the OS allows it; earlier versions show a normal ongoing notification. See `android/LIVE_ACTIVITY_ANDROID.md` for lock-screen text, privacy fields, CI requirements, and unverified device cases. Other app repositories retain their own Android implementation status.

## Rollback
Revert the merge (or move traffic back to the previous revision); delete the three Eventarc triggers and the queue
`admin-live-heartbeat`. Old tokens in `apnsAdminLiveTokens` expire by themselves.
