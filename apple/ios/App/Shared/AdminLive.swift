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
    /// Which moment the card is about: nil or «queue» (the queues above), «bridge» (the WhatsApp link needs scanning again).
    /// Absent in what an older server sends, which is read as «queue».
    var moment: String? = nil
    /// How many other moments wait behind this one («و1 غيرها»).
    var others: Int? = nil
    /// An opaque id of this event (never a name, number or amount): «إخفاء» remembers it, so the same event is not shown again.
    var event: String? = nil

    var total: Int { pending + (support ?? 0) }
    var kind: String { moment == AdminLiveMoment.bridge ? AdminLiveMoment.bridge : AdminLiveMoment.queue }
}

/// The attributes' fixed part; the activity is one per device and role.
struct AdminLiveIdentity: Codable, Hashable {
    var role: String
}

// MARK: - The moments of the card and their written order (charter section 6.5)

/// What the card can be about. Admin: 1 the WhatsApp link (the bot is silent for every customer until a person scans),
/// 2 the queues (orders waiting for payment, conversations that need a person). A partner has the queues only.
/// Kinds are static labels (hide memory, settings and counters never hold anything else).
enum AdminLiveMoment {
    static let queue = "queue"
    static let bridge = "bridge"
    /// The kinds this app registers (`LiveMetrics.record(... allowed:)`, the settings page and the server's whitelist).
    static let kinds: Set<String> = [queue, bridge]

    /// Only the admin sees the link moment.
    static func candidates(queue queueState: AdminLiveState?, bridgeEvent: String?, role: String?) -> [LiveCandidate] {
        var out: [LiveCandidate] = []
        if queueState != nil {
            out.append(LiveCandidate(key: queue, kind: queue, priority: .needsYou, rank: 1, tiebreak: "2", eventKey: queue))
        }
        if role == "admin", let bridgeEvent, !bridgeEvent.isEmpty {
            out.append(LiveCandidate(key: bridge, kind: bridge, priority: .needsYou, rank: 0, tiebreak: "1", eventKey: "\(bridge)-\(bridgeEvent)"))
        }
        return out
    }

    /// The one decisive moment per kind: the one sound belongs to it (the server decides the sound; the app mirrors the rule).
    static func isDecisive(_ kind: String) -> Bool { kind == bridge }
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

    /// The one card for this person: the queue state and the link moment (carried from the card the server runs) go through
    /// the charter's priority and the person's hides and switches. nil when nothing is allowed to show.
    static func resolve(queue: AdminLiveState?, carried: AdminLiveState?, role: String?, hide: LiveHideMemory, settings: LiveCalmSettings) -> AdminLiveState? {
        let bridgeEvent = carried?.moment == AdminLiveMoment.bridge ? carried?.event : nil
        let pick = LivePriorityEngine.pick(AdminLiveMoment.candidates(queue: queue, bridgeEvent: bridgeEvent, role: role), hide: hide, settings: settings)
        guard let primary = pick.primary else { return nil }
        let others = pick.othersCount > 0 ? pick.othersCount : nil
        if primary.kind == AdminLiveMoment.bridge, let carried {
            // The app knows the counts; the link's age and event come from the server's card.
            var state = queue ?? AdminLiveState(pending: 0, support: role == "admin" ? 0 : nil, phase: "queue")
            state.moment = AdminLiveMoment.bridge
            state.event = carried.event
            state.since = carried.since
            state.level = carried.level
            state.others = others
            return state
        }
        guard var state = queue else { return nil }
        state.others = others
        return state
    }

    /// Every kind off one by one is the same as the main switch off: say it that way, and keep nothing switched off behind
    /// it, so switching on again brings the cards back.
    static func normalised(_ settings: LiveCalmSettings, kinds: [String]) -> LiveCalmSettings {
        guard !settings.allOff, !kinds.isEmpty, kinds.allSatisfy({ settings.disabledCards.contains($0) }) else { return settings }
        var out = settings
        out.disabledCards.subtract(kinds)
        out.allOff = true
        return out
    }

    /// The kinds the server must neither start nor update.
    static func serverOff(_ settings: LiveCalmSettings) -> Set<String> {
        settings.allOff ? AdminLiveMoment.kinds : settings.disabledCards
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
    /// Enrolment also says this build knows the moments (the link, «إخفاء»): the server sends them to such a phone only.
    static func enroll(id: String, key: String) -> [String: String] { ["deviceId": id, "deviceKey": key, "moments": "1"] }
    /// The person's switches and one hidden event, all text: kinds are static labels, `hide` is «kind:opaque event id».
    /// Quiet hours are minutes since midnight in the phone's zone; `tz` is that zone's offset from UTC in minutes.
    static func prefs(id: String, key: String, off: Set<String>? = nil, muted: Set<String>? = nil, quiet: LiveQuietHours? = nil,
                      tzMinutes: Int? = nil, hide: String? = nil) -> [String: String] {
        var body = ["deviceId": id, "deviceKey": key]
        if let off { body["off"] = off.sorted().joined(separator: ",") }
        if let muted { body["muted"] = muted.sorted().joined(separator: ",") }
        if let quiet { body["quiet"] = quiet.enabled ? "\(quiet.startMinute)-\(quiet.endMinute)" : "off" }
        if let tzMinutes { body["tz"] = String(tzMinutes) }
        if let hide { body["hide"] = hide }
        return body
    }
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
