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

/// What the app tells the server about its Live Activity (POST /api/push/live-token): a token and, when it has read them, the
/// counts, which the server uses as its baseline until the next reading. The server decides the role from the signed-in
/// account itself (never from this body). Counts only, as on the card.
enum AdminLivePushReport {
    struct Reading: Equatable { var role: String; var pending: Int; var support: Int? }

    static func hex(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }

    static func body(token: String, kind: String, reading: Reading?, end: Bool) -> [String: Any] {
        var b: [String: Any] = ["token": token, "kind": kind, "end": end]
        guard let reading, !end else { return b }
        b["pending"] = reading.pending
        if reading.role == "admin", let s = reading.support { b["support"] = s }
        return b
    }

    /// A stable string for "already sent this".
    static func signature(_ body: [String: Any]) -> String {
        body.keys.sorted().map { "\($0)=\(body[$0].map { "\($0)" } ?? "")" }.joined(separator: "&")
    }
}
