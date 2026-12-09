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
