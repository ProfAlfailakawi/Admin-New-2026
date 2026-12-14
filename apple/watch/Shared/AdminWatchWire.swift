import Foundation

// MARK: - What crosses to the wrist (the iPhone builds it, the watch reads it)
//
// The kit's `WatchSnapshot` is generic: a list of items with a title, a place, a state word, a count and two times. The admin's reading
// is a handful of counts and one list of waiting-since moments, so each fact rides in one item, found by its fixed id. Nothing here is a
// person or an order: no name, no phone, no address, no number of an invoice or an order, no amount, no text of a conversation. The
// only things that identify an event are an opaque tag of the account and the moment an order began to wait. The iPhone side is
// `AdminWristReading.make` (Screens/Logic); the watch and its faces read it back with `AdminWristWire.reading(from:)`.
// Foundation only, so the unit tests run it.

/// The roles that have a wrist screen: the app knows two (`AdminRole`). Every other value gets the plain «open on the iPhone» state.
enum AdminWristRole: String, Codable, Equatable {
    case admin, partner, phone

    static func of(_ appRole: String) -> AdminWristRole {
        switch appRole {
        case "admin": return .admin
        case "partner": return .partner
        default: return .phone
        }
    }
}

struct AdminWristReading: Codable, Equatable {
    /// One site order that is waiting: only since when. Never which order, whose, or for how much.
    struct Waiter: Codable, Equatable, Hashable {
        var since: Date
    }

    struct Queue: Codable, Equatable {
        /// How many site orders are waiting (the page's «طلبات الموقع المعلّقة»); the list below keeps the oldest ones only.
        var pending = 0
        /// Admin only: how many WhatsApp conversations need a person; nil when not read yet (or for a partner).
        var support: Int?
        /// The person's own setting on the iPhone: an order waiting longer than this many minutes is «late».
        var lateAfter = AdminWristReading.defaultLateAfter
        /// The oldest waiting orders, oldest first (at most `AdminWristReading.waiterCap`).
        var waiters: [Waiter] = []
        /// Admin only: how many site orders were placed today (cancelled ones are not counted). A count, never a sum.
        var today: Int?
        /// Admin only: the same weekday last week, only when the reading provably reaches back that far.
        var weekAgo: Int?
    }

    var role: AdminWristRole = .phone
    /// A short hash of the account: only for the haptic ledger's event ids and for telling accounts apart. Never shown.
    var event = ""
    /// Admin only: an opaque tag of the moment the WhatsApp link needed scanning again (the bot is silent until a person scans).
    var bridge: String?
    var queue: Queue?

    static let defaultLateAfter = 30
    static let waiterCap = 40
    /// The values the iPhone's setting offers; anything else is read as the default.
    static let lateAfterChoices = [10, 15, 30, 45, 60, 120]
}

extension AdminWristReading.Queue {
    /// The orders that have waited longer than the person's limit at `now`.
    func late(at now: Date) -> [AdminWristReading.Waiter] {
        waiters.filter { $0.since.addingTimeInterval(Double(lateAfter) * 60) <= now }
    }

    func lateCount(at now: Date) -> Int { late(at: now).count }

    /// The oldest order still waiting.
    var oldest: Date? { waiters.first?.since }

    /// When the next waiting order becomes late after `now`.
    func nextLate(after now: Date) -> Date? {
        waiters.map { $0.since.addingTimeInterval(Double(lateAfter) * 60) }.filter { $0 > now }.min()
    }
}

enum AdminWristWire {
    /// The kit keeps at most this many items; the wrist shows far fewer.
    static let limit = WatchSnapshot.limit

    // Item ids (the wire format: add, never rename).
    static let queue = "queue", support = "support", today = "today", bridge = "bridge", waiter = "w."

    /// A 32-bit FNV hash for the haptic ledger's event ids and the account tag. It is NOT secrecy: it only keeps ids short and stable,
    /// and nothing sensitive is ever hashed to hide it.
    static func hash(_ text: String) -> String {
        var h: UInt32 = 2_166_136_261
        for b in text.utf8 { h = (h ^ UInt32(b)) &* 16_777_619 }
        return String(h, radix: 16)
    }

    /// A fixed moment for facts that carry no time, so that the same reading is always the same bytes.
    private static func still(_ order: Int) -> (Date, Date) {
        (Date(timeIntervalSince1970: Double(order)), Date(timeIntervalSince1970: Double(order) + 1))
    }

    private static func fact(_ id: String, order: Int, code: String = "", state: String = "", count: Int = 0, from: Date? = nil) -> WatchItem {
        let s = still(order)
        let start = from ?? s.0
        return WatchItem(id: id, source: id, title: "", code: String(code.prefix(24)), place: "", start: start,
                         end: start.addingTimeInterval(1), symbol: "", state: String(state.prefix(24)), count: max(count, 0))
    }

    // MARK: The iPhone's side

    static func snapshot(_ r: AdminWristReading, readAt: Date, sentAt: Date, zone: TimeZone) -> WatchSnapshot {
        var items: [WatchItem] = []
        if r.role == .admin || r.role == .partner, let q = r.queue {
            items.append(fact(queue, order: 0, code: "a\(q.lateAfter)", count: q.pending))
            if r.role == .admin {
                if let s = q.support { items.append(fact(support, order: 1, count: s)) }
                if let t = q.today { items.append(fact(today, order: 2, code: q.weekAgo.map { "w\($0)" } ?? "", count: t)) }
                if let b = r.bridge, !b.isEmpty { items.append(fact(bridge, order: 3, code: b, state: "on")) }
            }
            for w in q.waiters.sorted(by: { $0.since < $1.since }).prefix(AdminWristReading.waiterCap) {
                items.append(fact(waiter + String(Int(w.since.timeIntervalSince1970)), order: 0, count: 1, from: w.since))
            }
        }
        let kept = Array(items.prefix(limit))
        return WatchSnapshot(status: .signedIn, readAt: readAt, sentAt: sentAt, zone: zone.identifier,
                             term: "\(r.role.rawValue).\(r.event)", weekend: false, items: kept, total: kept.count, beyond: 0, badge: nil)
    }

    // MARK: The watch's side

    static func reading(from s: WatchSnapshot) -> AdminWristReading? {
        guard s.status == .signedIn else { return nil }
        let parts = s.term.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        guard let first = parts.first, let role = AdminWristRole(rawValue: first) else { return nil }
        var r = AdminWristReading(role: role, event: parts.count > 1 ? parts[1] : "")
        guard role != .phone else { return r }
        let byID = Dictionary(s.items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        guard let q = byID[queue] else { return r }
        var x = AdminWristReading.Queue()
        x.pending = q.count
        x.lateAfter = lateAfter(from: q.code)
        x.waiters = s.items.filter { $0.id.hasPrefix(waiter) }.map { AdminWristReading.Waiter(since: $0.start) }.sorted { $0.since < $1.since }
        if role == .admin {
            x.support = byID[support]?.count
            if let t = byID[today] {
                x.today = t.count
                x.weekAgo = t.code.hasPrefix("w") ? Int(t.code.dropFirst()) : nil
            }
            if let b = byID[bridge], b.state == "on", !b.code.isEmpty { r.bridge = b.code }
        }
        r.queue = x
        return r
    }

    private static func lateAfter(from code: String) -> Int {
        guard code.hasPrefix("a"), let n = Int(code.dropFirst()), (5...720).contains(n) else { return AdminWristReading.defaultLateAfter }
        return n
    }

    // MARK: Handoff routes (`WatchHandoff.route` allows letters, digits, - _ /: never a dot)

    /// What the watch offers for Handoff, and the page destination the iPhone opens for it. The phone still checks the destination
    /// against the person's role (`AdminShared.allowedDestination`), so a partner never lands on the inbox.
    static let routes: [String: String] = ["orders": "orders", "support": "whatsapp-support", "today": "dashboard"]

    static func destination(forRoute route: String) -> String? { routes[route] }

    /// The route a reading's «open on the iPhone» button names: the link first, then the orders, then the conversations.
    static func route(for r: AdminWristReading?) -> String {
        guard let r, r.role != .phone, let q = r.queue else { return "orders" }
        if r.role == .admin, r.bridge != nil { return "support" }
        if q.pending > 0 || r.role == .partner { return "orders" }
        if (q.support ?? 0) > 0 { return "support" }
        return "today"
    }
}

extension AdminWristWire {
    /// The `NSUserActivity` type of the watch's handoff and the key of its route: the kit's `WatchHandoff` rule
    /// (`<iPhone bundle id>.watch.open`, `route`), repeated here because the iPhone app does not build the kit's pattern file.
    /// A unit test holds the two together. The type is declared in the app's Info.plist (`NSUserActivityTypes`).
    static func handoffType(bundleID: String) -> String { "\(bundleID).watch.open" }
    static let routeKey = "route"
    static let bundleID = "com.dralfailakawi.alturath.admin"
}

extension AdminWristReading {
    /// The business's clock: every time on the wrist is read in it, wherever the watch is.
    static let kuwait = TimeZone(identifier: "Asia/Kuwait") ?? .current
}
