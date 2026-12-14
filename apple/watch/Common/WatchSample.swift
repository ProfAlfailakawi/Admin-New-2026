import Foundation

// MARK: - The gallery's sample, and the debug demo (never real data)

extension AdminWristReading {
    /// One reading per role for the widget gallery and, in debug builds only, for reviewing the screens on a simulator.
    static func sample(_ role: AdminWristRole, now: Date) -> AdminWristReading {
        var r = AdminWristReading(role: role, event: "sample")
        switch role {
        case .admin:
            r.queue = Queue(pending: 5, support: 3, lateAfter: 30,
                            waiters: [Waiter(since: now.addingTimeInterval(-35 * 60)), Waiter(since: now.addingTimeInterval(-12 * 60)),
                                      Waiter(since: now.addingTimeInterval(-6 * 60))],
                            today: 14, weekAgo: 11)
        case .partner:
            r.queue = Queue(pending: 4, support: nil, lateAfter: 30,
                            waiters: [Waiter(since: now.addingTimeInterval(-14 * 60)), Waiter(since: now.addingTimeInterval(-3 * 60))])
        case .phone:
            break
        }
        return r
    }

    static func sampleSnapshot(_ role: AdminWristRole, now: Date, readAt: Date? = nil) -> WatchSnapshot {
        AdminWristWire.snapshot(sample(role, now: now), readAt: readAt ?? now, sentAt: now, zone: AdminWristReading.kuwait)
    }
}
