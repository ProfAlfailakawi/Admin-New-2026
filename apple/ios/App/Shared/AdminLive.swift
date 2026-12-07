import Foundation

// MARK: - What the Live Activity shows (the queues the signed-in person's own screens already show)
//
// Written by the app and drawn by the widget extension. Foundation only, so the unit tests run it.
// It holds NO name, phone, invoice number or amount: only two counts. The activity is started, updated and ended
// locally by the app (no push token, no server, no App Group).

struct AdminLiveState: Codable, Hashable {
    /// Site orders still waiting for payment (the page's «طلبات الموقع المعلّقة»).
    var pending: Int
    /// WhatsApp conversations that need a person; nil for a partner (who has no inbox).
    var support: Int?
    /// queue | clear (the last word, when both counts reached zero).
    var phase: String

    var total: Int { pending + (support ?? 0) }
}

/// The attributes' fixed part; the activity is one per device and role.
struct AdminLiveIdentity: Codable, Hashable {
    var role: String
}

enum AdminLiveBuild {
    /// A queue is an event only while someone has to act. Nothing when both counts are zero or when the person is unknown.
    static func plan(pending: Int, support: Int?, role: String?) -> AdminLiveState? {
        guard let role, role == "admin" || role == "partner" else { return nil }
        let state = AdminLiveState(pending: max(0, pending), support: role == "admin" ? support.map { max(0, $0) } : nil, phase: "queue")
        return state.total > 0 ? state : nil
    }

    /// The queues emptied: say so for a few minutes, then let it go.
    static func clear(role: String?) -> AdminLiveState? {
        guard let role, role == "admin" || role == "partner" else { return nil }
        return AdminLiveState(pending: 0, support: role == "admin" ? 0 : nil, phase: "clear")
    }
}
