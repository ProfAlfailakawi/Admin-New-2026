import Foundation

// MARK: - What the Home Screen widgets show
//
// The server's answer (src/lib/adminWidget.ts) and the app's own reading have this one shape: counts and times, never a
// name, number, phone, address, amount or order number. Foundation only, so the unit tests run it.

struct AdminWait: Codable, Equatable, Hashable, Sendable {
    var kind: String          // "order" | "chat"
    var since: Int? = nil
}

struct AdminGlance: Codable, Equatable, Sendable {
    var role: String          // "admin" | "partner"
    /// The Kuwait day `today` counts.
    var day: String
    var pending: Int
    var support: Int? = nil
    var waiting: [AdminWait] = []
    var today: Int? = nil
    /// The same weekday in the four weeks before, oldest first.
    var past: [Int]? = nil
    var usual: Int? = nil
    /// "ok" | "scan" | "down"; nil when the server has not said.
    var link: String? = nil
    var alertAt: Int? = nil

    static let limits = GlanceLimits(oldMinutes: 45, expiredMinutes: 120)
    var isAdmin: Bool { role == "admin" }
}

/// What a queue widget counts. «تلقائي» is everything this person may see.
enum AdminQueuePickChoice: String, Sendable { case auto, orders, chats }

/// How long the longest wait is: a word goes with every colour.
enum AdminHeat: Int, Sendable {
    case clear, new, long, late
    static let longAfter: TimeInterval = 10 * 60
    static let lateAfter: TimeInterval = 30 * 60
    var word: String {
        switch self {
        case .clear: return "خالص"
        case .new: return "جديد"
        case .long: return "طال"
        case .late: return "متأخر"
        }
    }
    static func of(count: Int, since: Int?, now: Date) -> AdminHeat {
        guard count > 0 else { return .clear }
        guard let since else { return .new }
        let waited = now.timeIntervalSince1970 - Double(since)
        return waited >= lateAfter ? .late : waited >= longAfter ? .long : .new
    }
}

struct AdminQueueCount: Equatable {
    var total: Int
    var orders: Int?
    var chats: Int?
    var waiting: [AdminWait]
    var oldest: Int? { waiting.compactMap(\.since).min() }
    /// A partner who chose the conversations is shown everything they have, and told so.
    var fellBack = false
}

extension AdminGlance {
    func queue(_ choice: AdminQueuePickChoice = .auto) -> AdminQueueCount {
        let chats = isAdmin ? support : nil
        switch choice {
        case .orders:
            return AdminQueueCount(total: pending, orders: pending, chats: nil, waiting: waiting.filter { $0.kind == "order" })
        case .chats where isAdmin:
            return AdminQueueCount(total: chats ?? 0, orders: nil, chats: chats, waiting: waiting.filter { $0.kind == "chat" })
        default:
            return AdminQueueCount(total: pending + (chats ?? 0), orders: pending, chats: chats,
                                   waiting: isAdmin ? waiting : waiting.filter { $0.kind == "order" }, fellBack: choice == .chats)
        }
    }

    /// The instants at which a face changes by the clock alone: a wait turning long or late, and Kuwait's midnight.
    func moments(now: Date) -> [Date] {
        var all = waiting.compactMap(\.since).flatMap { since -> [Date] in
            let at = Date(timeIntervalSince1970: Double(since))
            return [at.addingTimeInterval(AdminHeat.longAfter), at.addingTimeInterval(AdminHeat.lateAfter)]
        }
        let kuwait = now.timeIntervalSince1970 + 3 * 3600
        all.append(Date(timeIntervalSince1970: (kuwait / 86_400).rounded(.down) * 86_400 + 86_400 - 3 * 3600))
        return all
    }

    static func kuwaitDay(_ date: Date) -> String {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(secondsFromGMT: 3 * 3600)!
        let d = c.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", d.year!, d.month!, d.day!)
    }

    /// Nil once Kuwait's day has turned: yesterday's count is never shown as today's.
    func todayCount(now: Date) -> Int? { day == Self.kuwaitDay(now) ? today : nil }

    /// «4:12 م», «أمس 4:12 م», «من 3 أيام»: an absolute time never goes stale between two drawings.
    static func clock(_ at: Int, now: Date) -> String {
        let local = at + 3 * 3600
        let minutes = ((local % 86_400) + 86_400) % 86_400 / 60
        let hour = minutes / 60, twelve = hour % 12 == 0 ? 12 : hour % 12
        let time = "\(twelve):\(minutes % 60 < 10 ? "0" : "")\(minutes % 60) \(hour < 12 ? "ص" : "م")"
        let days = (Int(now.timeIntervalSince1970) + 3 * 3600) / 86_400 - local / 86_400
        if days <= 0 { return time }
        return days == 1 ? "أمس \(time)" : days == 2 ? "قبل يومين" : days <= 10 ? "قبل \(days) أيام" : "قبل \(days) يوماً"
    }

    /// The app's own reading carries what the server last said about the things the app does not know.
    func keeping(_ saved: AdminGlance?) -> AdminGlance {
        guard let saved, saved.role == role else { return self }
        var out = self
        if out.support == nil { out.support = saved.support }
        out.link = out.link ?? saved.link
        out.alertAt = out.alertAt ?? saved.alertAt
        let chats = saved.waiting.filter { $0.kind == "chat" }.prefix(max(0, out.support ?? 0))
        if !out.waiting.contains(where: { $0.kind == "chat" }), !chats.isEmpty {
            out.waiting = Array((out.waiting + chats).sorted { ($0.since ?? Int.max) < ($1.since ?? Int.max) }.prefix(6))
        }
        return out
    }

    /// A phone updated from the version that saved only the older reading, until the app or the server gives a new one.
    init?(briefing b: AdminBriefing?, now: Date) {
        guard let b, b.isCurrent(now: now) else { return nil }
        self.init(role: b.role, day: Self.kuwaitDay(b.updatedAt), pending: max(0, b.pendingOrders),
                  support: b.role == "admin" ? b.needsSupport : nil)
    }
}
