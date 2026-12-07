#if canImport(ActivityKit)
import ActivityKit

/// Shared by the app (which starts and updates the activity) and the widget extension (which draws it).
@available(iOS 16.1, *)
struct AdminLiveAttributes: ActivityAttributes {
    typealias ContentState = AdminLiveState
    var identity: AdminLiveIdentity
}
#endif
