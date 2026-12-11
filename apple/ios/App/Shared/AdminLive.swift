import Foundation

// MARK: - What the Live Activity shows (the queues the signed-in person's own screens already show)
//
// Written by the app and by the server (src/lib/adminLivePush.ts, same field names) and drawn by the widget extension.
// Foundation only, so the unit tests run it. It holds NO name, phone, invoice number or amount: counts, how long the
// oldest item has waited and, for the manager only, today's number of site orders. See apple/LIVE_ACTIVITY.md.

struct AdminLiveState: Codable, Hashable {
    /// Site orders still waiting for payment (the page's «طلبات الموقع المعلّقة»).
    var pending: Int
    /// WhatsApp conversations that need a person; nil for a partner (who has no inbox).
    var support: Int?
    /// queue | clear (the last word, when both counts reached zero).
    var phase: String
    /// Since when the oldest item has been waiting.
    var since: Date? = nil
    /// 0 fresh, 1 waiting 10 minutes, 2 waiting 30 minutes: the card's colour.
    var level: Int? = nil
    /// Manager only: how many site orders were placed today. A count, never a sum.
    var today: Int? = nil

    var total: Int { pending + (support ?? 0) }
}

/// The attributes' fixed part; the activity is one per device and role.
struct AdminLiveIdentity: Codable, Hashable {
    var role: String
}

enum AdminLiveBuild {
    static let amberAfter: TimeInterval = 10 * 60
    static let redAfter: TimeInterval = 30 * 60

    static func level(since: Date?, now: Date) -> Int {
        guard let since else { return 0 }
        let age = now.timeIntervalSince(since)
        return age >= redAfter ? 2 : age >= amberAfter ? 1 : 0
    }

    /// A queue is an event only while someone has to act. Nothing when both counts are zero or when the person is unknown.
    static func plan(pending: Int, support: Int?, role: String?, since: Date? = nil, today: Int? = nil, now: Date = Date()) -> AdminLiveState? {
        guard let role, role == "admin" || role == "partner" else { return nil }
        let isAdmin = role == "admin"
        var state = AdminLiveState(pending: max(0, pending), support: isAdmin ? support.map { max(0, $0) } : nil, phase: "queue")
        guard state.total > 0 else { return nil }
        state.since = since
        state.level = level(since: since, now: now)
        state.today = isAdmin ? today : nil
        return state
    }

    /// The queues emptied: say so for a few minutes, then let it go.
    static func clear(role: String?) -> AdminLiveState? {
        guard let role, role == "admin" || role == "partner" else { return nil }
        return AdminLiveState(pending: 0, support: role == "admin" ? 0 : nil, phase: "clear")
    }
}

/// Arabic words, Latin digits (numbers go through String, never a localized formatter).
enum AdminLiveText {
    static let stale = "قد لا تكون الأرقام محدّثة"

    static func headline(_ s: AdminLiveState) -> String {
        if s.phase == "clear" { return "لا شيء بانتظارك الآن" }
        switch s.total {
        case 1: return "شيء واحد بانتظارك"
        case 2: return "شيئان بانتظارك"
        case 3...10: return "\(s.total) أشياء بانتظارك"
        default: return "\(s.total) شيئًا بانتظارك"
        }
    }

    /// «أقدم انتظار منذ» in words, for VoiceOver (the card itself shows a live timer).
    static func waited(since: Date, now: Date) -> String {
        let minutes = max(0, Int(now.timeIntervalSince(since) / 60))
        if minutes < 1 { return "أقدم انتظار منذ أقل من دقيقة" }
        if minutes < 120 { return "أقدم انتظار منذ \(minutes) دقيقة" }
        let hours = minutes / 60
        return hours < 48 ? "أقدم انتظار منذ \(hours) ساعة" : "أقدم انتظار منذ \(hours / 24) يومًا"
    }

    /// One sentence for the whole card.
    static func spoken(_ s: AdminLiveState, stale isStale: Bool, now: Date = Date()) -> String {
        var parts = ["إدارة التراث", headline(s)]
        if s.phase != "clear" {
            parts.append("طلبات تنتظر الدفع: \(s.pending)")
            if let support = s.support { parts.append("محادثات تحتاج موظفًا: \(support)") }
            if let since = s.since { parts.append(waited(since: since, now: now)) }
            if let today = s.today { parts.append("طلبات اليوم: \(today)") }
        }
        if isStale { parts.append(stale) }
        return LiveSentence.join(parts, english: false)
    }
}

/// The bodies native code posts to the server (/api/admin-live/…), without the page: the phone's own key signs them in.
enum AdminLiveBodies {
    static func device(id: String, key: String) -> [String: String] { ["deviceId": id, "deviceKey": key] }
    static func card(id: String, key: String, activityID: String, token: String) -> [String: String] {
        ["deviceId": id, "deviceKey": key, "activityId": activityID, "token": token]
    }
    static func start(id: String, key: String, token: String) -> [String: String] { ["deviceId": id, "deviceKey": key, "token": token] }
}

/// A card the person swiped away stays away until more is waiting than when they did, or the queue has emptied.
enum AdminLiveDismissal {
    /// Returns whether a card may be shown, and what to keep stored.
    static func decide(total: Int?, dismissedAt: Int?) -> (show: Bool, keep: Int?) {
        guard let total, total > 0 else { return (false, nil) }
        guard let dismissedAt else { return (true, nil) }
        return total > dismissedAt ? (true, nil) : (false, dismissedAt)
    }
}
