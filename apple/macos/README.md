# إدارة التراث for macOS

A real Mac app in one window, target `AlturathAdminMac` (bundle id `com.dralfailakawi.alturath.admin`, the same as the iPhone/iPad app, so one purchase covers both).

## What is native and what is the site

| Section | On the Mac |
|---|---|
| سجل الفواتير (`invoices-list`) | Native: log + open record (add-ons, item notes, supplier, split participants, admin-only profit), filters incl. «مخصص» range, totals, insights (paid ring, margin ring, 30-day line, payment-method donut), Quick Look, print, PDF export |
| طلبات الموقع (`orders`) | Native: same screen over the site orders, with «مراحل الطلب», «القطية» filter, delivery type and zone; «في الويب» opens that order in OrderPage |
| دعم واتساب (`whatsapp-support`) | The site (its temperature, diagnosis, smart replies, urgent strip and rules / bot texts / ratings / device tabs have no native equal) |
| Everything else (dashboard, new invoice, customers, products, expenses, suppliers, AI, reports, settings) | The site, inside the same window |

The sidebar lists the destinations the page itself publishes for the signed-in account (`window.__nativeNav`), so roles stay decided by the site. The native screens compile the iOS app's own files (`../ios/App/App/NativeKit`, `Screens/AdminNative.swift`, `Screens/Logic/AdminLogic.swift`, the models and rows of `AdminScreens.swift`, and the WhatsApp inbox count of `WhatsAppInbox.swift`) and read the same data through the page (`window.__nativeData`): nothing is mocked. Editing, paying, converting and deleting stay in the site («افتح في الويب», ⇧⌘O).

## Sign-in

The site is Google-only and Google refuses its sign-in page inside an embedded web view. The Mac app answers the same `Capacitor.Plugins.SocialLogin` call the page already makes inside the iPhone app (`src/native-signin.ts`): `ASWebAuthenticationSession` runs Google's authorization-code flow with PKCE using the existing iOS OAuth client, the ID token goes back to the page, and the page's own `signInWithCredential` signs in to Firebase. No web or server change, no secret in the app.

## Web container

Arabic JavaScript dialogs, file choosers, popups as a child web view in a sheet, downloads through a save panel that starts in Downloads, printing (`window.print()` → the system print panel), and a navigation list applied to main-frame navigations only (`Sources/Logic/MacLogic.swift`): the site and its two Firebase Hosting names stay in the window, everything else opens in the default browser. The site does not use the camera or microphone, so the app has no such entitlement.

## Keyboard

⌘1…⌘9 sections · ⌘R refresh · ⌘F search · ⇧⌘O site/native · ⌘[ ⌘] back/forward · ⌘P print · ⇧⌘E export PDF · ⌘Y or Space Quick Look · ⌘, settings (theme: تلقائي / نهاري / ليلي, shared with the site).

## Build and test

```sh
xcodebuild -project apple/macos/AlturathAdminMac.xcodeproj -scheme AlturathAdminMac -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO build
cd apple/NativeTests && swift test   # includes MacLogicTests
```

Entitlements: App Sandbox, outgoing network, user-selected files (save/open panels), printing. The marketing version follows the iOS app's.
