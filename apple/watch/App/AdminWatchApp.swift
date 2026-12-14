import SwiftUI

// MARK: - Alturath Admin on Apple Watch
//
// A companion of the iPhone app: how many orders and conversations wait for the person, which orders are late by the person's own limit,
// and one alert (the WhatsApp link). Faces and a Smart Stack card. It has no sign-in of its own and makes no network call: the iPhone
// hands it a ready reading (AdminWatchLink.swift there, `AdminWatchInbox` here on the kit's `WatchVault`). See apple/watch/README.md.

@main
struct AdminWatchApp: App {
    init() {
        WatchKitConfig.relevanceKinds = [AdminWatchKinds.stack]
        AdminWatchInbox.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            AdminRootView()
        }
        // The system wakes the app in the background when the iPhone sends something (a complication transfer).
        .backgroundTask(.watchConnectivity) {
            await AdminWatchInbox.shared.drain()
        }
    }
}
