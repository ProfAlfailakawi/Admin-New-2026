import AppIntents
import SwiftUI

// MARK: - The Action button (Apple Watch Ultra)
//
// One clear action: open «الآن». The watch app opens on the screen of what waits and offers the right iPhone screen to the phone
// (Handoff). Nothing is claimed, changed, hidden or sent from the wrist.

@MainActor
final class AdminWatchRouter: ObservableObject {
    static let shared = AdminWatchRouter()
    /// Set by the Action button; the screen offers its iPhone route at once, then clears it.
    @Published var offerNow = false

    func requestNow() {
        offerNow = true
        Task { try? await Task.sleep(nanoseconds: 35_000_000_000); offerNow = false }
    }
}

struct OpenAdminNowIntent: AppIntent {
    static let title: LocalizedStringResource = "افتح «الآن»"
    static let description = IntentDescription("Opens Alturath Admin on the watch, on what is waiting, and offers the matching screen to the iPhone.")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        AdminWatchRouter.shared.requestNow()
        return .result()
    }
}

struct AdminWatchShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: OpenAdminNowIntent(), phrases: ["افتح «الآن» في \(.applicationName)", "Open Now in \(.applicationName)"],
                    shortTitle: "افتح «الآن»", systemImageName: "tray.full")
    }
}
