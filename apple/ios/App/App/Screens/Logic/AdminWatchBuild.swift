import Foundation

// MARK: - The iPhone's reading for the wrist (built from what the page already published; nothing new is asked of the server)
//
// Only counts and the moments site orders began to wait, plus the person's own limit for «late». This file never reads a customer's name,
// phone or address, a record's number, an amount, a note, a line of an order, a payment link, or the text of a conversation: the guard
// test (AdminWatchGuardTests) scans it for those fields. It reads from an order only its state, whether it was converted, and when it was
// placed. Foundation only, so the unit tests run it.

extension AdminWristReading {
    /// The person's own limit for «late», in minutes (Settings ‹ إدارة التراث ‹ «الطلب متأخر بعد»). One of `lateAfterChoices`.
    static let lateAfterKey = "watch_late_after_minutes"

    static func lateAfter(_ defaults: UserDefaults = .standard) -> Int {
        let stored = defaults.integer(forKey: lateAfterKey)
        return lateAfterChoices.contains(stored) ? stored : defaultLateAfter
    }

    /// Nil when nobody is signed in. A role the wrist does not know gets `.phone`: the plain «open on the iPhone» state.
    /// - support: the WhatsApp conversations that need a person (admin only), nil when not read yet.
    /// - bridge: an opaque tag of the moment the WhatsApp link needed scanning again (admin only), nil when it does not.
    static func make(from s: AdminSnapshot, role: AdminRole, support: Int?, bridge: String?, lateAfter: Int, now: Date) -> AdminWristReading? {
        guard let account = s.account?.uid, !account.isEmpty else { return nil }
        let wristRole = AdminWristRole.of(role.rawValue)
        var r = AdminWristReading(role: wristRole, event: AdminWristWire.hash(account))
        guard wristRole != .phone else { return r }
        let isAdmin = wristRole == .admin

        let waiting = AdminLogic.pendingOrders(s)
        let since = waiting.compactMap { $0.when }.filter { $0 <= now }.sorted()
        var q = Queue()
        q.pending = waiting.count
        q.lateAfter = lateAfterChoices.contains(lateAfter) ? lateAfter : defaultLateAfter
        q.waiters = since.prefix(waiterCap).map { Waiter(since: $0) }
        if isAdmin {
            q.support = support.map { max($0, 0) }
            let placed = s.orders.filter { $0.state != "cancelled" }
            q.today = placed.filter { AdminLogic.Period.today.contains($0.when, now: now) }.count
            q.weekAgo = sameDayLastWeek(placed.compactMap { $0.when }, now: now)
            r.bridge = bridge.flatMap { $0.isEmpty ? nil : $0 }
        }
        r.queue = q
        return r
    }

    /// How many orders were placed on the same weekday last week, or nil when the reading does not provably reach back to the start of
    /// that day (the page's list could be shorter than a week, and a missing number is better than a wrong one).
    static func sameDayLastWeek(_ placed: [Date], now: Date) -> Int? {
        let cal = AdminLogic.calendar
        guard let day = cal.date(byAdding: .day, value: -7, to: now), let oldest = placed.min(), oldest <= cal.startOfDay(for: day) else { return nil }
        return placed.filter { cal.isDate($0, inSameDayAs: day) }.count
    }

    /// An opaque tag of the WhatsApp link moment's event among the Live Activity cards' states (the server's card carries it), or nil.
    /// The event id is the server's own opaque id; only its hash goes on.
    static func linkTag(in states: [AdminLiveState]) -> String? {
        states.first { $0.kind == AdminLiveMoment.bridge && !($0.event ?? "").isEmpty }.flatMap { $0.event }.map { AdminWristWire.hash($0) }
    }
}
