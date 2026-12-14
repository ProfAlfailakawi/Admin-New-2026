import XCTest
@testable import AdminLogic

/// The wrist: what the iPhone builds, how it crosses, what the screens and faces say, and the taps an arrival may cause.
final class AdminWatchTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_796_817_600) // 2026-12-09T12:00:00Z, 15:00 in Kuwait
    private let zone = AdminWristReading.kuwait
    private let iso = ISO8601DateFormatter()

    /// Everything a wrist must never carry: names, phones, addresses, numbers of invoices and orders, amounts, notes, links, a conversation.
    private let poison = ["علي السالم", "99887766", "قطعة 5 شارع 7", "ORD-SECRET-9", "INV-SECRET-3", "123.456", "بدون بصل", "pay.example/xyz", "برجر سري",
                          "رسالة خاصة", "alice@example.com", "uid-secret-77", "fatima", "9.875", "777.5"]

    // MARK: Builders

    private func order(_ id: String, minutesAgo: Double, state: String = "pending", converted: Bool = false, at t: Date? = nil) -> String {
        let when = iso.string(from: (t ?? now).addingTimeInterval(-minutesAgo * 60))
        return """
        {"id":"\(id)","kind":"order","date":"\(when)","customerName":"علي السالم","customerPhone":"99887766","total":123.456,"deliveryFee":9.875,
         "discount":1.5,"paymentMethod":"knet","state":"\(state)","statusText":"بدون بصل","address":"قطعة 5 شارع 7","notes":"بدون بصل",
         "paymentLink":"https://pay.example/xyz","converted":\(converted),"linkedInvoiceId":"INV-SECRET-3","profit":777.5,
         "lines":[{"n":"برجر سري","q":2,"p":4.5}],"split":{"kind":"traditional","participants":["fatima"],"payments":[],"loser":"fatima"}}
        """
    }

    private func snapshot(_ orders: [String], account: String = "uid-secret-77", extra: String = "") -> AdminSnapshot {
        AdminSnapshot.decode("""
        {"v":1,"role":"admin","account":{"uid":"\(account)","email":"alice@example.com"},"at":1,
         "invoices":[{"id":"INV-SECRET-3","kind":"invoice","date":"\(iso.string(from: now))","customerName":"علي السالم","total":123.456,"state":"paid","notes":"رسالة خاصة"}],
         "orders":[\(orders.joined(separator: ","))]\(extra)}
        """)!
    }

    /// 3 waiting (35, 12 and 6 minutes), one paid, one cancelled, one converted.
    private func mixed(account: String = "uid-secret-77") -> AdminSnapshot {
        snapshot([order("ORD-SECRET-9", minutesAgo: 35), order("o2", minutesAgo: 12), order("o3", minutesAgo: 6),
                  order("o4", minutesAgo: 50, state: "paid"), order("o5", minutesAgo: 20, state: "cancelled"), order("o6", minutesAgo: 60, converted: true)], account: account)
    }

    private func make(_ s: AdminSnapshot? = nil, role: AdminRole = .admin, support: Int? = 3, bridge: String? = nil, lateAfter: Int = 30, at t: Date? = nil) throws -> AdminWristReading {
        try XCTUnwrap(AdminWristReading.make(from: s ?? mixed(), role: role, support: support, bridge: bridge, lateAfter: lateAfter, now: t ?? now))
    }

    private func wire(_ r: AdminWristReading, readAt: Date? = nil, sentAt: Date? = nil) -> WatchSnapshot {
        AdminWristWire.snapshot(r, readAt: readAt ?? now, sentAt: sentAt ?? now, zone: zone)
    }

    private let ar = AdminWatchText(arabic: true)
    private let en = AdminWatchText(arabic: false)

    private func face(_ s: WatchSnapshot?, at t: Date? = nil, _ text: AdminWatchText? = nil) -> AdminWristFace {
        let at = t ?? now
        return AdminWristFace.make(AdminWristModel.make(s, now: at), now: at, text: text ?? ar)
    }

    // MARK: What the builder takes

    func testAnAdminReadingIsCountsAndWaitingMomentsOnly() throws {
        let r = try make()
        XCTAssertEqual(r.role, .admin)
        let q = try XCTUnwrap(r.queue)
        XCTAssertEqual(q.pending, 3, "paid, cancelled and converted orders are not waiting")
        XCTAssertEqual(q.support, 3)
        XCTAssertEqual(q.today, 5, "today's orders: the cancelled one is not counted")
        XCTAssertEqual(q.waiters.map(\.since), [now.addingTimeInterval(-35 * 60), now.addingTimeInterval(-12 * 60), now.addingTimeInterval(-6 * 60)])
        XCTAssertEqual(q.lateAfter, 30)
        XCTAssertEqual(q.lateCount(at: now), 1)
    }

    func testAPartnerNeverGetsTheInboxTheDaysCountOrTheLink() throws {
        let r = try make(role: .partner, support: 9, bridge: "tag")
        XCTAssertEqual(r.role, .partner)
        XCTAssertNil(r.queue?.support); XCTAssertNil(r.queue?.today); XCTAssertNil(r.queue?.weekAgo); XCTAssertNil(r.bridge)
        XCTAssertEqual(r.queue?.pending, 3)
        let back = try XCTUnwrap(AdminWristWire.reading(from: wire(r)))
        XCTAssertNil(back.queue?.support); XCTAssertNil(back.bridge)
    }

    func testNobodySignedInOrNoAccountMakesNothing() {
        XCTAssertNil(AdminWristReading.make(from: AdminSnapshot(), role: .admin, support: 1, bridge: nil, lateAfter: 30, now: now))
        XCTAssertNil(AdminWristReading.make(from: snapshot([], account: ""), role: .admin, support: 1, bridge: nil, lateAfter: 30, now: now))
    }

    func testAnUnknownRoleGetsThePlainOpenOnThePhoneState() throws {
        XCTAssertEqual(AdminWristRole.of("kitchen"), .phone)
        XCTAssertEqual(AdminWristRole.of(""), .phone)
        var r = AdminWristReading(role: .phone, event: "x")
        r.queue = AdminWristReading.Queue(pending: 9)   // even a stray queue is not drawn for it
        let m = AdminWristModel.make(wire(r), now: now)
        XCTAssertEqual(m.kind, .openOnPhone)
        XCTAssertTrue(face(wire(r)).isState)
        XCTAssertEqual(AdminWristWire.route(for: nil), "orders")
    }

    // MARK: Nothing forbidden crosses (poisoned fixtures, every role)

    private func everything(_ role: AdminRole) throws -> [String] {
        let r = try make(role: role, bridge: AdminWristWire.hash("evt-1"))
        let s = wire(r)
        var out: [String] = []
        out.append(String(decoding: try JSONEncoder().encode(s), as: UTF8.self))
        out.append(String(decoding: try XCTUnwrap(s.encoded()), as: UTF8.self))
        out.append(String(describing: try XCTUnwrap(AdminWristWire.reading(from: s))))
        out.append(String(describing: r))
        for text in [ar, en] {
            for t in [now, now.addingTimeInterval(40 * 60), now.addingTimeInterval(3 * 3600)] {
                let f = face(s, at: t, text)
                out.append(String(describing: f)); out.append(f.spoken(AdminWristModel.make(s, now: t), now: t, text: text))
            }
        }
        return out
    }

    func testNoPoisonStringReachesTheWireTheReadingOrAnyFace() throws {
        for role in [AdminRole.admin, .partner] {
            let all = try everything(role).joined(separator: "\n")
            for p in poison { XCTAssertFalse(all.contains(p), "«\(p)» reached the wrist for \(role)") }
        }
    }

    func testTheWireHoldsOnlyTheFixedFactsAndNoText() throws {
        let s = wire(try make(bridge: "tag"))
        for item in s.items {
            XCTAssertEqual(item.title, ""); XCTAssertEqual(item.place, ""); XCTAssertEqual(item.symbol, "")
            XCTAssertTrue(item.id == "queue" || item.id == "support" || item.id == "today" || item.id == "bridge" || item.id.hasPrefix("w."), item.id)
        }
        XCTAssertEqual(s.term, "admin.\(AdminWristWire.hash("uid-secret-77"))", "an opaque tag of the account, never the account")
        XCTAssertEqual(s.total, s.items.count, "marker facts never inflate a total")
        XCTAssertEqual(s.phoneOnly, 0)
        XCTAssertNil(s.badge)
    }

    func testOldAndNewPayloadsDecode() throws {
        let r = try make(bridge: "tag")
        let s = wire(r)
        // A payload from a watch that does not know today's count: the same snapshot without that item still reads.
        var older = s
        older.items.removeAll { $0.id == AdminWristWire.today }
        let a = try XCTUnwrap(AdminWristWire.reading(from: try XCTUnwrap(WatchSnapshot.decoded(try XCTUnwrap(older.encoded())))))
        XCTAssertNil(a.queue?.today); XCTAssertEqual(a.queue?.pending, 3)
        // A newer phone adds an item this build does not know: it is ignored, the rest reads as before.
        var newer = s
        newer.items.append(WatchItem(id: "future.x", source: "future.x", title: "", code: "", place: "", start: now, end: now.addingTimeInterval(1), count: 99))
        XCTAssertEqual(AdminWristWire.reading(from: newer)?.queue, r.queue)
        // The kit's own lenient decoding: a snapshot written before items had state/count still decodes (a plain empty queue).
        let legacy = #"{"status":"signedIn","readAt":1796817600,"sentAt":1796817600,"zone":"Asia/Kuwait","term":"admin.abc","items":[{"id":"queue","source":"queue","title":"","code":"","place":"","start":0,"end":1}]}"#
        let old = try XCTUnwrap(WatchSnapshot.decoded(Data(legacy.utf8)))
        let reading = try XCTUnwrap(AdminWristWire.reading(from: old))
        XCTAssertEqual(reading.queue?.pending, 0); XCTAssertEqual(reading.queue?.lateAfter, 30)
        // A snapshot of some other app's term never becomes an admin reading.
        var foreign = s; foreign.term = "judge.abc"
        XCTAssertNil(AdminWristWire.reading(from: foreign))
    }

    func testTheSameReadingIsTheSameBytes() throws {
        let a = try XCTUnwrap(wire(try make()).encoded()), b = try XCTUnwrap(wire(try make()).encoded())
        XCTAssertEqual(a, b)
    }

    // MARK: «Late» is the person's own limit

    func testLateIsCountedAgainstTheConfiguredLimit() throws {
        let s = mixed()
        XCTAssertEqual(try make(s, lateAfter: 30).queue?.lateCount(at: now), 1)
        XCTAssertEqual(try make(s, lateAfter: 10).queue?.lateCount(at: now), 2)
        XCTAssertEqual(try make(s, lateAfter: 120).queue?.lateCount(at: now), 0)
        // The same reading, later: the wrist applies the limit to the clock, not only to what the phone saw.
        let q = try XCTUnwrap(try make(s, lateAfter: 30).queue)
        XCTAssertEqual(q.lateCount(at: now.addingTimeInterval(20 * 60)), 2)
        XCTAssertEqual(q.lateCount(at: now.addingTimeInterval(25 * 60)), 3)
        XCTAssertEqual(q.nextLate(after: now), now.addingTimeInterval(18 * 60))
        XCTAssertNil(q.nextLate(after: now.addingTimeInterval(25 * 60)))
    }

    func testTheLimitIsAStoredSettingWithASafeDefault() throws {
        let suite = "AdminWatchTests.\(UUID().uuidString)"
        let d = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { d.removePersistentDomain(forName: suite) }
        XCTAssertEqual(AdminWristReading.lateAfter(d), 30, "nothing stored: the default")
        for choice in AdminWristReading.lateAfterChoices { d.set(choice, forKey: AdminWristReading.lateAfterKey); XCTAssertEqual(AdminWristReading.lateAfter(d), choice) }
        d.set(7, forKey: AdminWristReading.lateAfterKey); XCTAssertEqual(AdminWristReading.lateAfter(d), 30, "a value the setting does not offer is not used")
        d.set(-5, forKey: AdminWristReading.lateAfterKey); XCTAssertEqual(AdminWristReading.lateAfter(d), 30)
        // The builder never trusts a limit outside the choices either.
        XCTAssertEqual(try make(lateAfter: 3).queue?.lateAfter, 30)
        // The settings page offers exactly the choices the code accepts.
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("ios/App/App/Settings.bundle/Root.plist")
        let plist = try XCTUnwrap(NSDictionary(contentsOf: url))
        let specs = try XCTUnwrap(plist["PreferenceSpecifiers"] as? [[String: Any]])
        let spec = try XCTUnwrap(specs.first { $0["Key"] as? String == AdminWristReading.lateAfterKey })
        XCTAssertEqual(spec["Values"] as? [Int], AdminWristReading.lateAfterChoices)
        XCTAssertEqual(spec["DefaultValue"] as? Int, AdminWristReading.defaultLateAfter)
    }

    // MARK: Today against the same day last week

    func testLastWeekIsOnlyGivenWhenTheReadingReachesBackThatFar() throws {
        let week = now.addingTimeInterval(-7 * 24 * 3600)
        let reaching = snapshot([order("a", minutesAgo: 10), order("b", minutesAgo: 0, at: week), order("c", minutesAgo: 5, at: week), order("d", minutesAgo: 0, at: week.addingTimeInterval(-24 * 3600))])
        let q = try XCTUnwrap(try make(reaching).queue)
        XCTAssertEqual(q.today, 1); XCTAssertEqual(q.weekAgo, 2)
        let short = try XCTUnwrap(try make(mixed()).queue)
        XCTAssertNil(short.weekAgo, "the page's list does not reach back a week: no number rather than a wrong one")
    }

    // MARK: More than 60 items

    func testAHundredWaitingOrdersKeepTheExactCountAndTheOldestOnly() throws {
        let many = snapshot((0..<100).map { order("o\($0)", minutesAgo: Double(5 + $0)) })
        let r = try make(many)
        XCTAssertEqual(r.queue?.pending, 100)
        XCTAssertEqual(r.queue?.waiters.count, AdminWristReading.waiterCap)
        let s = wire(r)
        XCTAssertLessThanOrEqual(s.items.count, WatchSnapshot.limit)
        let back = try XCTUnwrap(AdminWristWire.reading(from: s))
        XCTAssertEqual(back.queue?.pending, 100, "the count is exact")
        XCTAssertEqual(back.queue?.waiters.first?.since, now.addingTimeInterval(-104 * 60), "the oldest come first")
        // Every order that is late (35+ minutes) is among the oldest ones kept.
        XCTAssertEqual(back.queue?.lateCount(at: now), 40)
        XCTAssertEqual(face(s).big, "99+")
        XCTAssertEqual(ar.ordersLine(100), "طلبات تنتظر: 99+")
    }

    // MARK: States and age

    func testFirstRunSignedOutStaleAndFarPhone() throws {
        XCTAssertEqual(AdminWristModel.make(nil, now: now).kind, .waiting)
        XCTAssertEqual(face(nil).line, ar.openPhoneShort)
        let out = WatchSnapshot.signedOut(at: now, zone: zone)
        XCTAssertEqual(AdminWristModel.make(out, now: now).kind, .signedOut)
        XCTAssertEqual(face(out).line, ar.signedOut)
        let r = try make()
        // A reading from yesterday: no number, only the way to refresh and when it was read.
        let yesterday = now.addingTimeInterval(-26 * 3600)
        let old = wire(r, readAt: yesterday)
        let m = AdminWristModel.make(old, now: now)
        XCTAssertEqual(m.kind, .stale)
        XCTAssertTrue(face(old).isState)
        XCTAssertNotNil(m.updatedLine(now: now, text: ar))
        // The phone is far: nothing arrives. 20 minutes, 45 minutes and 2 hours after the reading.
        let s = wire(r)
        XCTAssertEqual(AdminWristModel.make(s, now: now.addingTimeInterval(20 * 60)).level, .aging)
        let dim = AdminWristModel.make(s, now: now.addingTimeInterval(45 * 60))
        XCTAssertEqual(dim.level, .dim); XCTAssertTrue(dim.dimmed); XCTAssertNotNil(dim.updatedLine(now: now.addingTimeInterval(45 * 60), text: en))
        XCTAssertEqual(AdminWristModel.make(s, now: now.addingTimeInterval(2 * 3600)).kind, .stale)
        XCTAssertNil(AdminWristModel.make(s, now: now).updatedLine(now: now, text: ar), "a fresh reading has no «last update» line")
    }

    func testSwitchingTheAccountToAnotherRoleReplacesEverything() throws {
        let admin = wire(try make(role: .admin, bridge: "tag"))
        XCTAssertTrue(face(admin).isAlert)
        let partner = wire(try make(mixed(account: "someone-else"), role: .partner), sentAt: now.addingTimeInterval(5))
        XCTAssertTrue(partner.isNewer(than: admin), "the newer reading wins on the watch")
        let m = AdminWristModel.make(partner, now: now)
        XCTAssertEqual(m.role, .partner)
        XCTAssertNil(m.reading?.bridge); XCTAssertNil(m.reading?.queue?.support)
        XCTAssertFalse(face(partner).isAlert)
        XCTAssertNotEqual(AdminWristWire.reading(from: admin)?.event, AdminWristWire.reading(from: partner)?.event)
    }

    func testTwoEventsAtOnceTheAlertComesFirstAndTheCountsStayTrue() throws {
        let r = try make(bridge: "tag")
        let s = wire(r)
        let f = face(s)
        XCTAssertTrue(f.isAlert); XCTAssertEqual(f.big, "!"); XCTAssertEqual(f.line, ar.bridgeTitle); XCTAssertEqual(f.tone, .call)
        XCTAssertEqual(AdminWristRelevance.weight(s, at: now), 1)
        XCTAssertEqual(AdminWristWire.route(for: r), "support")
        let model = AdminWristModel.make(s, now: now)
        XCTAssertEqual(model.reading?.queue?.pending, 3, "the numbers are still on the screen under the alert")
        XCTAssertEqual(model.reading?.queue?.support, 3)
    }

    // MARK: What the faces say

    func testFacesAndWords() throws {
        let s = wire(try make())
        let f = face(s)
        XCTAssertEqual(f.big, "6"); XCTAssertEqual(f.line, "ينتظرك: 6"); XCTAssertEqual(f.detail, "طلبات 3 · محادثات 3 · متأخرة: 1"); XCTAssertEqual(f.tone, .call)
        let e = face(s, en)
        XCTAssertEqual(e.line, "6 waiting"); XCTAssertEqual(e.detail, "Orders 3 · Chats 3 · 1 late")
        // Nothing waits: a calm word, no number.
        let calm = face(wire(try make(snapshot([]), support: 0)))
        XCTAssertEqual(calm.big, "✓"); XCTAssertEqual(calm.line, ar.allClear); XCTAssertEqual(calm.tone, .calm)
        // Waiting but none late and young: calm tone; ten minutes: warms.
        let young = wire(try make(snapshot([order("a", minutesAgo: 3)]), support: nil))
        XCTAssertEqual(face(young).tone, .calm)
        XCTAssertEqual(face(young, at: now.addingTimeInterval(8 * 60)).tone, .near)
        XCTAssertEqual(face(young, at: now.addingTimeInterval(40 * 60)).tone, .call)
        // The partner sees orders only.
        let p = face(wire(try make(role: .partner, support: 7)))
        XCTAssertEqual(p.big, "3"); XCTAssertEqual(p.detail, "طلبات 3 · متأخرة: 1".replacingOccurrences(of: "طلبات 3 · متأخرة: 1", with: "طلبات 3 · متأخرة: 1"))
        XCTAssertEqual(ar.lateRule(30), "المتأخر بعد 30 دقيقة")
        XCTAssertEqual(ar.oldestWait(12 * 60), "أقدم انتظار منذ 12 دقيقة")
        XCTAssertEqual(en.oldestWait(60), "Oldest has waited 1 minute")
    }

    // MARK: Smart Stack

    func testSmartStackWantsTheCardOnlyWhenSomethingNeedsYou() throws {
        let s = wire(try make())
        XCTAssertEqual(AdminWristRelevance.weight(s, at: now), 0.9, "an order is late")
        let calm = wire(try make(snapshot([order("a", minutesAgo: 3)]), support: 0))
        XCTAssertEqual(AdminWristRelevance.weight(calm, at: now), 0.4)
        XCTAssertEqual(AdminWristRelevance.weight(calm, at: now.addingTimeInterval(30 * 60)), 0.9, "it turns urgent when the order turns late")
        XCTAssertEqual(AdminWristRelevance.weight(wire(try make(snapshot([]), support: 0)), at: now), 0)
        XCTAssertEqual(AdminWristRelevance.weight(WatchSnapshot.signedOut(at: now, zone: zone), at: now), 0)
        XCTAssertEqual(AdminWristRelevance.weight(s, at: now.addingTimeInterval(3 * 3600)), 0, "an old reading is not pushed")
        XCTAssertFalse(AdminWristRelevance.spans(s, from: now).isEmpty)
        XCTAssertTrue(AdminWristRelevance.spans(wire(try make(snapshot([]), support: 0)), from: now).isEmpty)
        let dates = AdminWristRelevance.timelineDates(calm, from: now)
        XCTAssertEqual(dates.first, now)
        XCTAssertTrue(dates.contains(now.addingTimeInterval(27 * 60)), "the moment the order turns late is on the timeline")
        XCTAssertEqual(dates, dates.sorted())
    }

    // MARK: Handoff

    func testHandoffRoutesAreValidatedAndRoleChecked() throws {
        for (route, destination) in AdminWristWire.routes {
            XCTAssertEqual(WatchHandoff.route(route), route, "the kit accepts the route's characters")
            XCTAssertTrue(AdminShared.allowed.contains(destination), "\(destination) is a destination the app knows")
        }
        XCTAssertNil(AdminWristWire.destination(forRoute: "whatsapp-support"))
        XCTAssertNil(AdminWristWire.destination(forRoute: "../x"))
        XCTAssertNil(AdminWristWire.destination(forRoute: ""))
        XCTAssertNil(WatchHandoff.route("a.b"))
        // The partner has no inbox: the app's own role check turns the route down.
        XCTAssertNil(AdminShared.allowedDestination(try XCTUnwrap(AdminWristWire.destination(forRoute: "support")), role: "partner"))
        XCTAssertEqual(AdminShared.allowedDestination(try XCTUnwrap(AdminWristWire.destination(forRoute: "orders")), role: "partner"), "orders")
        XCTAssertEqual(AdminWristWire.route(for: try make(role: .partner)), "orders")
        XCTAssertEqual(AdminWristWire.route(for: try make(snapshot([]), support: 4)), "support")
        XCTAssertEqual(AdminWristWire.route(for: try make(snapshot([]), support: 0)), "today")
        XCTAssertEqual(AdminWristWire.handoffType(bundleID: "com.dralfailakawi.alturath.admin"), "com.dralfailakawi.alturath.admin.watch.open")
        XCTAssertEqual(AdminWristWire.routeKey, WatchHandoff.routeKey)
        XCTAssertEqual(AdminWristWire.handoffType(bundleID: "x"), WatchHandoff.activityType(bundleID: "x"))
        // The activity type is declared in the app's Info.plist.
        let apple = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let info = try XCTUnwrap(NSDictionary(contentsOf: apple.appendingPathComponent("ios/App/App/Info.plist")))
        XCTAssertTrue((info["NSUserActivityTypes"] as? [String] ?? []).contains(AdminWristWire.handoffType(bundleID: AdminWristWire.bundleID)))
    }

    // MARK: The Live Activity's link moment is read, not changed

    func testTheLinkTagComesFromTheServersCardOnly() {
        var bridge = AdminLiveState(pending: 0, support: 0, phase: "queue"); bridge.moment = AdminLiveMoment.bridge; bridge.event = "evt-9"
        var queue = AdminLiveState(pending: 2, support: 1, phase: "queue"); queue.event = "q-1"
        XCTAssertEqual(AdminWristReading.linkTag(in: [queue, bridge]), AdminWristWire.hash("evt-9"))
        XCTAssertNil(AdminWristReading.linkTag(in: [queue]))
        bridge.event = ""
        XCTAssertNil(AdminWristReading.linkTag(in: [bridge]), "no event, no tag")
        XCTAssertNil(AdminWristReading.linkTag(in: []))
    }

    // MARK: Haptics

    private func arrival(before: WatchSnapshot?, after: WatchSnapshot, at t: Date? = nil) -> AdminWristTap? {
        AdminWristHaptics.onArrival(before: before, after: after, now: t ?? now)
    }

    func testTheLinkIsTheOneCallAndOnlyTheFirstTimeItAppears() throws {
        let calm = wire(try make(snapshot([order("a", minutesAgo: 3)])), sentAt: now)
        let alert = wire(try make(snapshot([order("a", minutesAgo: 3)]), bridge: "tag1"), sentAt: now.addingTimeInterval(1))
        let tap = try XCTUnwrap(arrival(before: calm, after: alert))
        XCTAssertEqual(tap.kind, .call)
        XCTAssertTrue(tap.eventID.hasPrefix("bridge."))
        // The same link again (a later reading, same tag): silent. A different one: a new event.
        XCTAssertNil(arrival(before: alert, after: wire(try make(snapshot([order("a", minutesAgo: 3)]), bridge: "tag1"), sentAt: now.addingTimeInterval(9))))
        XCTAssertNotEqual(try XCTUnwrap(arrival(before: alert, after: wire(try make(snapshot([order("a", minutesAgo: 3)]), bridge: "tag2"), sentAt: now.addingTimeInterval(9)))).eventID, tap.eventID)
        // A first look (nothing before it) and another account are shown, not tapped.
        XCTAssertNil(arrival(before: nil, after: alert))
        XCTAssertNil(arrival(before: wire(try make(snapshot([], account: "other"))), after: alert))
        // A reading that is already old when it arrives: the moment has passed.
        XCTAssertNil(arrival(before: calm, after: alert, at: now.addingTimeInterval(10 * 60)))
        // The link clearing is silent.
        XCTAssertNil(arrival(before: alert, after: calm))
    }

    func testALateOrderGivesOneReminderAtTheMomentItTurnsLate() throws {
        let s = wire(try make(snapshot([order("a", minutesAgo: 25)]), support: 0))   // turns late in 5 minutes
        XCTAssertNil(AdminWristHaptics.due(s, now: now), "not late yet")
        XCTAssertEqual(AdminWristHaptics.nextDue(s, after: now), now.addingTimeInterval(5 * 60))
        let tap = try XCTUnwrap(AdminWristHaptics.due(s, now: now.addingTimeInterval(5 * 60 + 2)))
        XCTAssertEqual(tap.kind, .reminder)
        XCTAssertTrue(tap.eventID.hasPrefix("late."))
        XCTAssertEqual(AdminWristHaptics.due(s, now: now.addingTimeInterval(7 * 60))?.eventID, tap.eventID, "the same event keeps the same id")
        XCTAssertNil(AdminWristHaptics.due(s, now: now.addingTimeInterval(15 * 60)), "a moment that passed is not tapped later")
        // An order that was already late when the watch learned of it, long ago, never taps.
        XCTAssertNil(arrival(before: nil, after: wire(try make(snapshot([order("a", minutesAgo: 90)]))), at: now))
        // Another order turning late later is another event.
        let two = wire(try make(snapshot([order("a", minutesAgo: 25), order("b", minutesAgo: 20)]), support: 0))
        let first = try XCTUnwrap(AdminWristHaptics.due(two, now: now.addingTimeInterval(5 * 60 + 2)))
        let second = try XCTUnwrap(AdminWristHaptics.due(two, now: now.addingTimeInterval(10 * 60 + 2)))
        XCTAssertNotEqual(first.eventID, second.eventID)
        XCTAssertEqual(AdminWristHaptics.nextDue(two, after: now.addingTimeInterval(6 * 60)), now.addingTimeInterval(10 * 60))
        // The person's own limit decides: with 10 minutes the same order is already late and tapped 5 minutes after it crossed.
        let tight = wire(try make(snapshot([order("a", minutesAgo: 12)]), support: 0, lateAfter: 10))
        XCTAssertNotNil(AdminWristHaptics.due(tight, now: now))
        // An old reading (the phone far away for an hour) never taps.
        XCTAssertNil(AdminWristHaptics.due(s, now: now.addingTimeInterval(2 * 3600)))
    }

    func testNoTapForAPartnerForAStateOrForAnUnknownRole() throws {
        let partner = wire(try make(snapshot([order("a", minutesAgo: 25)]), role: .partner))
        XCTAssertNil(AdminWristHaptics.due(partner, now: now.addingTimeInterval(6 * 60)))
        XCTAssertNil(AdminWristHaptics.nextDue(partner, after: now))
        XCTAssertNil(arrival(before: nil, after: WatchSnapshot.signedOut(at: now, zone: zone)))
        XCTAssertNil(AdminWristHaptics.due(WatchSnapshot.signedOut(at: now, zone: zone), now: now))
        XCTAssertNil(AdminWristHaptics.due(wire(AdminWristReading(role: .phone, event: "x")), now: now))
    }

    func testEachTapIsOnceAndNeverAtNight() throws {
        let tap = AdminWristTap(kind: .reminder, eventID: "late.x.y")
        var ledger = WatchHapticLedger()
        let day = now // 15:00 in Kuwait
        XCTAssertEqual(WatchHapticPolicy.take(eventID: tap.eventID, at: day, zone: zone, ledger: &ledger), .play)
        XCTAssertEqual(WatchHapticPolicy.take(eventID: tap.eventID, at: day.addingTimeInterval(60), zone: zone, ledger: &ledger), .alreadyPlayed)
        let night = Date(timeIntervalSince1970: 1_796_817_600 + 8 * 3600) // 23:00 in Kuwait
        XCTAssertEqual(WatchHapticPolicy.decide(eventID: "late.other", at: night, zone: zone, ledger: ledger), .quiet)
        let early = Date(timeIntervalSince1970: 1_796_817_600 - 9 * 3600) // 06:00
        XCTAssertEqual(WatchHapticPolicy.decide(eventID: "late.other", at: early, zone: zone, ledger: ledger), .quiet)
        let morning = early.addingTimeInterval(3600 + 60) // 07:01
        XCTAssertEqual(WatchHapticPolicy.decide(eventID: "late.other", at: morning, zone: zone, ledger: ledger), .play)
    }

    // MARK: Every string on the wrist

    /// Each string the watch app, its faces and its gallery can show, in both languages.
    static func everyString(_ t: AdminWatchText) -> [String] {
        [t.appName, t.waiting, t.waitingDetail, t.signedOut, t.stale, t.staleDetail, t.openOnPhone, t.openOnPhoneDetail, t.openPhoneShort, t.openToRefresh, t.handoff,
         t.lastUpdate("09:10"), t.nowTitle, t.todayTitle, t.allClear, t.allClearShort, t.ordersLabel, t.chatsLabel, t.lateLabel,
         t.ordersLine(5), t.chatsLine(3), t.lateLine(2), t.split(orders: 5, chats: 3), t.split(orders: 5, chats: nil), t.waitingCount(8),
         t.oldestWait(12 * 60), t.lateRule(30), t.bridgeTitle, t.bridgeShort, t.bridgeDetail,
         t.ordersToday(14), t.sameDayLastWeek(11), t.noOrdersToday,
         t.faceName, t.faceDescription, t.stackName, t.stackDescription, t.actionTitle, t.actionShort]
    }

    func testEveryWristStringIsFreeOfMoneyGradesAndNames() throws {
        for t in [ar, en] {
            for s in Self.everyString(t) {
                for (name, pattern) in WatchGuard.forbidden where name == "money" || name == "grades and ranking" {
                    XCTAssertNil(s.range(of: pattern, options: .regularExpression), "«\(s)» says \(name)")
                }
                for p in poison { XCTAssertFalse(s.contains(p)) }
            }
        }
        XCTAssertEqual(Self.everyString(ar).count, Self.everyString(en).count)
        XCTAssertNotEqual(Self.everyString(ar), Self.everyString(en))
    }
}
