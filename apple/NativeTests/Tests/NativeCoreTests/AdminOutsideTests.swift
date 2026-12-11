import XCTest
@testable import AdminLogic

/// What an invoice may show of itself outside the app (Shortcuts, Siri, Spotlight) and where its links lead.
final class AdminOutsideTests: XCTestCase {
    private func record(_ id: String, kind: String = "invoice", state: String = "paid", date: String = "2026-12-09T10:00:00+03:00") -> AdminRecord {
        var r = AdminRecord()
        r.id = id; r.kind = kind; r.state = state; r.date = date
        r.customerName = "سارة الكندري"; r.customerPhone = "+96599998888"; r.total = 18.5
        return r
    }

    private func snapshot() -> AdminSnapshot {
        var s = AdminSnapshot()
        s.invoices = [record("INV-1042", date: "2026-12-08T09:00:00+03:00"), record("INV-1043")]
        s.orders = [record("ORD-77", kind: "order", state: "pending", date: "2026-12-09T12:00:00+03:00"), record("ORD-77", kind: "order", state: "pending")]
        return s
    }

    func testEntityIDsAreStableAndRoundTrip() {
        let inv = record("INV-1"), ord = record("ORD-1", kind: "order")
        XCTAssertEqual(AdminOutside.entityID(inv), "invoice:INV-1")
        XCTAssertEqual(AdminOutside.entityID(ord), "order:ORD-1")
        XCTAssertEqual(AdminOutside.parse(entityID: "order:ORD-1")?.number, "ORD-1")
        XCTAssertEqual(AdminOutside.parse(entityID: "order:ORD-1")?.isOrder, true)
        XCTAssertEqual(AdminOutside.parse(entityID: "invoice:INV:2")?.number, "INV:2")
        XCTAssertNil(AdminOutside.parse(entityID: "INV-1"))
        XCTAssertNil(AdminOutside.parse(entityID: "order:"))
    }

    func testRecordsAreNewestFirstAndOnceEach() {
        let ids = AdminOutside.records(snapshot()).map(AdminOutside.entityID)
        XCTAssertEqual(ids, ["order:ORD-77", "invoice:INV-1043", "invoice:INV-1042"])
        XCTAssertEqual(AdminOutside.record(entityID: "invoice:INV-1042", in: snapshot())?.id, "INV-1042")
        XCTAssertNil(AdminOutside.record(entityID: "invoice:NOPE", in: snapshot()))
    }

    func testSearchFromOutsideMatchesTheNumberNeverTheCustomer() {
        let s = snapshot()
        XCTAssertEqual(AdminOutside.matching(s, query: "1042").map(\.id), ["INV-1042"])
        XCTAssertEqual(AdminOutside.matching(s, query: "١٠٤٣").map(\.id), ["INV-1043"])   // Arabic digits
        XCTAssertEqual(AdminOutside.matching(s, query: "ord").map(\.id), ["ORD-77"])
        XCTAssertTrue(AdminOutside.matching(s, query: "سارة").isEmpty)
        XCTAssertTrue(AdminOutside.matching(s, query: "99998888").isEmpty)
        XCTAssertEqual(AdminOutside.matching(s, query: "", limit: 2).count, 2)
    }

    func testTitleAndSubtitleCarryNoNamePhoneOrAmount() {
        let r = record("INV-1043")
        let shown = AdminOutside.title(r) + " " + AdminOutside.subtitle(r)
        XCTAssertEqual(AdminOutside.title(r), "فاتورة INV-1043")
        XCTAssertEqual(AdminOutside.title(record("ORD-7", kind: "order")), "طلب ORD-7")
        XCTAssertEqual(AdminOutside.subtitle(r), "مدفوع · 9 ديسمبر 2026")
        for secret in ["سارة", "9999", "18.5", "18.500", "د.ك"] { XCTAssertFalse(shown.contains(secret), secret) }
        XCTAssertEqual(AdminOutside.subtitle(record("X", state: "pending", date: "")), "بانتظار الدفع")
    }

    func testRecordsOpenTheirOwnList() {
        XCTAssertEqual(AdminOutside.destination(record("ORD-1", kind: "order")), "orders")
        XCTAssertEqual(AdminOutside.destination(record("INV-1")), "invoices-list")
        // Every screen a shortcut can name is one the links accept, and the partner never reaches the admin-only ones.
        for screen in AdminOutside.Screen.allCases {
            XCTAssertEqual(AdminShared.allowedDestination(screen.rawValue, role: "admin"), screen.rawValue)
            XCTAssertFalse(screen.title.isEmpty)
        }
        XCTAssertNil(AdminShared.allowedDestination(AdminOutside.Screen.whatsapp.rawValue, role: "partner"))
        XCTAssertNil(AdminShared.allowedDestination(AdminOutside.Screen.customers.rawValue, role: "partner"))
        XCTAssertEqual(AdminShared.allowedDestination(AdminOutside.Screen.orders.rawValue, role: "partner"), "orders")
    }

    func testQueueIsTodaysCountsOnly() {
        let now = AdminLogic.parseDate("2026-12-09T15:00:00+03:00")!
        var b = AdminBriefing.sample
        b.updatedAt = AdminLogic.parseDate("2026-12-09T10:00:00+03:00")!
        b.pendingOrders = 3; b.needsSupport = 2; b.role = "admin"
        XCTAssertEqual(AdminQueue.from(b, now: now), AdminQueue(pending: 3, support: 2, updatedAt: b.updatedAt))
        XCTAssertEqual(AdminQueue.from(b, now: now)?.total, 5)
        b.role = "partner"
        XCTAssertNil(AdminQueue.from(b, now: now)?.support)
        b.updatedAt = AdminLogic.parseDate("2026-12-08T23:00:00+03:00")!
        XCTAssertNil(AdminQueue.from(b, now: now), "yesterday's reading is not today's queue")
        XCTAssertNil(AdminQueue.from(nil, now: now))
        b.updatedAt = now; b.pendingOrders = -1; b.role = "admin"; b.needsSupport = -4
        XCTAssertEqual(AdminQueue.from(b, now: now)?.total, 0)
    }
}

/// iPhone Duo: the page stayed at the closed width after unfolding.
final class AdminDuoViewportTests: XCTestCase {
    func testATabSlotCannotTakeThePageBackAfterUnfolding() {
        XCTAssertFalse(WebSlotPolicy.mayAdopt(placement: "tabs", regularWindow: true, signedIn: true))
        XCTAssertFalse(WebSlotPolicy.mayAdopt(placement: "stack", regularWindow: true, signedIn: true))
        XCTAssertTrue(WebSlotPolicy.mayAdopt(placement: "split", regularWindow: true, signedIn: true))
        XCTAssertTrue(WebSlotPolicy.mayAdopt(placement: "tabs", regularWindow: false, signedIn: true))
        XCTAssertFalse(WebSlotPolicy.mayAdopt(placement: "split", regularWindow: false, signedIn: true))
        XCTAssertTrue(WebSlotPolicy.mayAdopt(placement: "split", regularWindow: nil, signedIn: true))
        XCTAssertTrue(WebSlotPolicy.mayAdopt(placement: "", regularWindow: true, signedIn: false))
        XCTAssertFalse(WebSlotPolicy.mayAdopt(placement: "", regularWindow: true, signedIn: true))
        XCTAssertFalse(WebSlotPolicy.mayAdopt(placement: "tabs", regularWindow: false, signedIn: false))
    }

    func testAPageLeftAtTheClosedWidthIsRepairedStepByStep() {
        XCTAssertEqual(WebViewportRepair.step(slot: 866, web: 866, page: 866, attempt: 0), .none)
        XCTAssertEqual(WebViewportRepair.step(slot: 866, web: 866, page: 382, attempt: 0), .relayout)
        XCTAssertEqual(WebViewportRepair.step(slot: 866, web: 866, page: 382, attempt: 1), .nudge)
        XCTAssertEqual(WebViewportRepair.step(slot: 866, web: 866, page: 382, attempt: 2), .reattach)
        XCTAssertEqual(WebViewportRepair.step(slot: 866, web: 382, page: 382, attempt: 1), .reattach)
        XCTAssertEqual(WebViewportRepair.step(slot: 866, web: 866, page: 382, attempt: WebViewportRepair.maxAttempts), .none)
        XCTAssertEqual(WebViewportRepair.step(slot: 0, web: 382, page: nil, attempt: 0), .none)
    }
}
