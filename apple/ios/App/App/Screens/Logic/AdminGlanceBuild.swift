import Foundation

// The app's own reading for the widgets, from the lists «طلبات الموقع» already loaded. Mirrors `adminWidgetReading` on the server:
// counts and times only. What the app does not know (the WhatsApp link, the last alert) is kept from the server's last answer.
extension AdminGlance {
    static func make(from s: AdminSnapshot, role: AdminRole, needsSupport: Int?, now: Date) -> AdminGlance {
        let pending = AdminLogic.pendingOrders(s)
        let waits = pending.map { order -> AdminWait in
            let since = order.when.flatMap { $0 <= now ? Int($0.timeIntervalSince1970) : nil }
            return AdminWait(kind: "order", since: since)
        }
        let placed = s.orders.filter { $0.state != "cancelled" }.compactMap(\.when)
        func count(daysBack: Int) -> Int {
            let day = kuwaitDay(now.addingTimeInterval(Double(-daysBack) * 86_400))
            return placed.filter { kuwaitDay($0) == day }.count
        }
        // Four weeks of history, or no «usual» at all.
        let first = kuwaitDay(now.addingTimeInterval(-28 * 86_400))
        let past = placed.min().map { kuwaitDay($0) <= first } == true ? [28, 21, 14, 7].map { count(daysBack: $0) } : nil
        return AdminGlance(role: role.rawValue, day: kuwaitDay(now), pending: pending.count,
                           support: role == .admin ? needsSupport : nil,
                           waiting: Array(waits.sorted { ($0.since ?? Int.max) < ($1.since ?? Int.max) }.prefix(6)),
                           today: count(daysBack: 0), past: past, usual: past.map { p in let x = p.sorted(); return Int((Double(x[1] + x[2]) / 2).rounded()) })
    }
}
