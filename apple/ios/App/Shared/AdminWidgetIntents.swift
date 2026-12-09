import AppIntents
import WidgetKit

/// The queue widget's refresh button: reads the reading the app last wrote again (keychain access group, no App
/// Group, no network) and redraws. It changes nothing anywhere. Not offered in Shortcuts.
@available(iOS 17.0, *)
struct RefreshAdminWidgetsIntent: AppIntent {
    static let title: LocalizedStringResource = "حدّث ودجت إدارة التراث"
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

// MARK: - Intents compiled into the app AND the widget extension (Control Center, widget buttons)
//
// A control or a widget button can only run an intent its own extension knows. These open the app and hand the destination to
// the app through `AdminIntentRouter`, which only the app sets (the extension's copy is a description for the system).

enum AdminIntentRouter {
    @MainActor static var open: ((String) -> Void)?
}

/// Opens the app on one of its own destinations (`AdminShared.allowed`; the app re-checks it against the person's role).
/// Creates nothing and changes nothing. Not offered in Shortcuts (the app's own «افتح شاشة» is).
@available(iOS 17.0, *)
struct OpenAdminDestinationIntent: AppIntent {
    static let title: LocalizedStringResource = "افتح في إدارة التراث"
    static let isDiscoverable = false
    @available(iOS, introduced: 17.0, deprecated: 26.0, message: "supportedModes")
    static let openAppWhenRun = true
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "الوجهة", default: "orders") var destination: String

    init() {}
    init(_ destination: String) { self.destination = destination }

    func perform() async throws -> some IntentResult {
        let id = destination
        await MainActor.run { AdminIntentRouter.open?(id) }
        return .result()
    }
}

/// Control Center / Lock Screen / Action button: «التنبيهات» — the queue the alerts are about (site orders waiting for payment).
@available(iOS 18.0, *)
struct OpenAdminAlertsIntent: AppIntent {
    static let title: LocalizedStringResource = "افتح التنبيهات"
    static let description = IntentDescription("يفتح طلبات الموقع التي تنتظر الدفع، وهي ما تنبّه إليه إدارة التراث.")
    @available(iOS, introduced: 18.0, deprecated: 26.0, message: "supportedModes")
    static let openAppWhenRun = true
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    func perform() async throws -> some IntentResult {
        await MainActor.run { AdminIntentRouter.open?("orders") }
        return .result()
    }
}
