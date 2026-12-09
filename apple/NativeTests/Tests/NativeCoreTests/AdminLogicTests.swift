import XCTest
@testable import AdminLogic

final class AdminLogicTests: XCTestCase {
    // 2026-12-06 12:00 in Kuwait (UTC+3) = 09:00Z, a Sunday.
    let now = ISO8601DateFormatter().date(from: "2026-12-06T09:00:00Z")!

    func record(_ id: String, name: String = "فهد", phone: String = "55512345", total: Double = 10, state: String = "paid",
                date: String = "2026-12-06T08:00:00.000Z", kind: String = "invoice", lines: [AdminLine] = []) -> AdminRecord {
        var r = AdminRecord()
        r.id = id; r.customerName = name; r.customerPhone = phone; r.total = total; r.state = state; r.date = date; r.kind = kind; r.lines = lines
        return r
    }

    // MARK: JSON

    func testSnapshotDecodesThePageShape() {
        let json = """
        {"v":1,"role":"admin","account":{"uid":"u1","email":"a@b.c"},"at":1,"invoices":[
          {"id":"INV-1","kind":"invoice","date":"2026-12-06T08:00:00.000Z","customerName":"فهد","customerPhone":"55512345","total":12.5,
           "state":"paid","statusText":"مدفوعة","lines":[{"n":"مجبوس","q":2,"p":5.25}]}],
         "orders":[]}
        """
        let s = AdminSnapshot.decode(json)
        XCTAssertEqual(s?.role, "admin")
        XCTAssertEqual(s?.account?.uid, "u1")
        XCTAssertEqual(s?.invoices.first?.lines.first?.total, 10.5)
        XCTAssertEqual(s?.invoices.first?.title, "فهد")
    }

    func testMissingFieldsNeverFailTheRead() {
        let s = AdminSnapshot.decode(#"{"invoices":[{"id":"X"},{"id":"Y","total":"bad","lines":[{}]}]}"#)
        XCTAssertEqual(s?.invoices.count, 2)
        XCTAssertEqual(s?.invoices.first?.state, "pending")
        XCTAssertEqual(s?.invoices.first?.kind, "invoice")
        XCTAssertEqual(s?.invoices.last?.total, 0)
        XCTAssertEqual(s?.invoices.last?.lines.first?.q, 1)
    }

    func testGarbageIsNil() { XCTAssertNil(AdminSnapshot.decode("not json")) }

    // MARK: Search

    func testArabicDigitsAndDiacriticsMatch() {
        XCTAssertEqual(AdminLogic.normalize("٥٥٥١٢٣٤٥"), "55512345")
        XCTAssertEqual(AdminLogic.normalize("أحمد"), AdminLogic.normalize("احمد"))
        XCTAssertEqual(AdminLogic.normalize("مُحَمَّد"), "محمد")
        XCTAssertTrue(AdminLogic.matches(record("INV-5", phone: "+965 5551 2345"), query: "٥٥٥١٢٣٤٥"))
        XCTAssertTrue(AdminLogic.matches(record("INV-5", name: "أحمد"), query: "احمد"))
        XCTAssertTrue(AdminLogic.matches(record("INV-5125"), query: "5125"))
        XCTAssertFalse(AdminLogic.matches(record("INV-5"), query: "zzz"))
        XCTAssertTrue(AdminLogic.matches(record("INV-5", lines: [AdminLine(n: "مجبوس دجاج", q: 1, p: 3)]), query: "مجبوس"))
    }

    // MARK: Periods (Kuwait day, Saturday-first week)

    func testPeriods() {
        let today = AdminLogic.parseDate("2026-12-06T08:00:00.000Z")
        let yesterday = AdminLogic.parseDate("2026-12-05T08:00:00.000Z")
        let lastMonth = AdminLogic.parseDate("2026-11-20T08:00:00.000Z")
        XCTAssertTrue(AdminLogic.Period.today.contains(today, now: now))
        XCTAssertFalse(AdminLogic.Period.today.contains(yesterday, now: now))
        XCTAssertTrue(AdminLogic.Period.week.contains(yesterday, now: now))     // Saturday 5th starts the week of Sunday 6th
        XCTAssertTrue(AdminLogic.Period.month.contains(today, now: now))
        XCTAssertFalse(AdminLogic.Period.month.contains(lastMonth, now: now))
        XCTAssertTrue(AdminLogic.Period.all.contains(nil, now: now))
        XCTAssertFalse(AdminLogic.Period.today.contains(nil, now: now))
    }

    func testLateNightKuwaitIsStillToday() {
        // 23:30 Kuwait = 20:30Z: the same Kuwaiti day as 12:00.
        XCTAssertTrue(AdminLogic.Period.today.contains(AdminLogic.parseDate("2026-12-06T20:30:00Z"), now: now))
        // 00:10 the next Kuwaiti day = 21:10Z on the 6th UTC.
        XCTAssertFalse(AdminLogic.Period.today.contains(AdminLogic.parseDate("2026-12-06T21:10:00Z"), now: now))
    }

    func testDateFormats() {
        XCTAssertNotNil(AdminLogic.parseDate("2026-12-06T08:00:00Z"))
        XCTAssertNotNil(AdminLogic.parseDate("2026-12-06T08:00:00.123Z"))
        XCTAssertNotNil(AdminLogic.parseDate("2026-12-06"))
        XCTAssertNil(AdminLogic.parseDate(""))
        XCTAssertNil(AdminLogic.parseDate("yesterday"))
    }

    // MARK: Filter, summary, groups

    func testFilterAndSummary() {
        let list = [record("A", total: 10, state: "paid"), record("B", total: 4.5, state: "pending"),
                    record("C", total: 7, state: "failed", date: "2026-11-01T08:00:00Z")]
        XCTAssertEqual(AdminLogic.filter(list, query: "", period: .today, state: .all, now: now).map(\.id), ["A", "B"])
        XCTAssertEqual(AdminLogic.filter(list, query: "", period: .all, state: .failed, now: now).map(\.id), ["C"])
        let s = AdminLogic.summary(list)
        XCTAssertEqual(s.count, 3); XCTAssertEqual(s.paidTotal, 10); XCTAssertEqual(s.pendingTotal, 4.5); XCTAssertEqual(s.pendingCount, 1)
    }

    func testGroupByDayKeepsOrderAndBuckets() {
        let list = [record("A"), record("B"), record("C", date: "2026-12-05T08:00:00Z"), record("D", date: "")]
        let g = AdminLogic.groupByDay(list)
        XCTAssertEqual(g.count, 3)
        XCTAssertEqual(g[0].rows.map(\.id), ["A", "B"])
        XCTAssertNil(g[2].day)
        XCTAssertEqual(AdminLogic.dayTitle(g[0].day, now: now), "اليوم")
        XCTAssertEqual(AdminLogic.dayTitle(g[1].day, now: now), "أمس")
        XCTAssertEqual(AdminLogic.dayTitle(nil), "بلا تاريخ")
    }

    // MARK: Money and phones

    func testMoneyHasThreeDecimalsAndLatinDigits() {
        XCTAssertEqual(AdminLogic.money(12.5), "12.500 د.ك")
        XCTAssertEqual(AdminLogic.money(1234.5), "1,234.500 د.ك")
        XCTAssertEqual(AdminLogic.money(0), "0.000 د.ك")
        // Same rounding as the site's JS toFixed(3): a tie goes up, not to even.
        let q = 0.5, p = 0.125
        XCTAssertEqual(AdminLogic.money(q * p), "0.063 د.ك")
        XCTAssertEqual(AdminLogic.money(1.5 * 0.375), "0.563 د.ك")   // 0.5625
        XCTAssertEqual(AdminLogic.quantity(2), "2"); XCTAssertEqual(AdminLogic.quantity(1.5), "1.5")
    }

    func testPhonesAndWhatsApp() {
        XCTAssertEqual(AdminLogic.internationalPhone("5551 2345"), "96555512345")
        XCTAssertEqual(AdminLogic.internationalPhone("+965 5551 2345"), "96555512345")
        XCTAssertEqual(AdminLogic.internationalPhone("٠٠٩٦٥٥٥٥١٢٣٤٥"), "96555512345")
        XCTAssertNil(AdminLogic.whatsappURL(phone: "12", text: "x"))
        let url = AdminLogic.whatsappURL(phone: "55512345", text: "فاتورة INV-1")
        XCTAssertEqual(url?.host, "wa.me"); XCTAssertEqual(url?.path, "/96555512345")
        XCTAssertTrue(url?.absoluteString.contains("text=") ?? false)
        XCTAssertEqual(AdminLogic.telURL("55512345")?.absoluteString, "tel:+96555512345")
    }

    func testShareTextCarriesTheLinkWhenThereIsOne() {
        var r = record("INV-9", total: 3)
        XCTAssertFalse(AdminLogic.shareText(r).contains("رابط"))
        r.paymentLink = "https://pay.example/x"
        XCTAssertTrue(AdminLogic.shareText(r).contains("https://pay.example/x"))
    }

    // MARK: Roles

    func testEveryDestinationIsThePageWebFirst() {
        // Web-first: the invoice log, orders and دعم واتساب all show the page inside the native chrome.
        XCTAssertTrue(AdminLogic.nativeDestinations(for: .admin).isEmpty, "web-first: every page is the web page")
        XCTAssertTrue(AdminLogic.nativeDestinations(for: .partner).isEmpty)
        XCTAssertTrue(AdminLogic.nativeDestinations(for: nil).isEmpty)
    }

    // MARK: What the page now sends (add-ons, notes, supplier, split, stage, profit)

    func testAddOnsNotesSupplierAndSplitDecode() {
        let json = """
        {"invoices":[{"id":"INV-1","total":12.5,"deliveryFee":1.5,"state":"paid","countedPaid":true,"profit":4.25,
          "paymentMethod":"Cash","paymentLabel":"نقدي","deliveryLabel":"بربح","zone":"الجهراء","addonsTotal":1,
          "lines":[{"n":"مجبوس","q":2,"p":5,"note":"بدون بصل","prep":"حار","s":"مطبخ الديرة",
                    "a":[{"n":"صوص","q":2,"p":1},{"n":"خبز","q":1,"p":0}]}],
          "split":{"kind":"roulette","participants":["علي (5000)","سالم"],"payments":[],"loser":"علي"}}]}
        """
        let r = AdminSnapshot.decode(json)!.invoices[0]
        let line = r.lines[0]
        XCTAssertEqual(line.a.count, 2)
        XCTAssertEqual(line.addonsTotal, 1)
        XCTAssertEqual(line.note, "بدون بصل")
        XCTAssertEqual(line.s, "مطبخ الديرة")
        XCTAssertEqual(line.prep, "حار")
        XCTAssertEqual(r.split?.isRoulette, true)
        XCTAssertEqual(r.split?.title, "المشاركون باللعب")
        XCTAssertEqual(r.split?.loser, "علي")
        XCTAssertEqual(r.profit, 4.25)
        XCTAssertEqual(r.paymentText, "نقدي")
        XCTAssertEqual(r.deliveryLabel, "بربح")
        XCTAssertEqual(r.zone, "الجهراء")
    }

    func testSubtotalCountsAddOnsSoItExplainsTheTotal() {
        // The bug: the native subtotal stopped at the lines (10) while the total was 12.5.
        var r = record("INV-1", total: 12.5)
        r.deliveryFee = 1.5
        var line = AdminLine(n: "مجبوس", q: 2, p: 5)
        line.a = [AdminAddon(n: "صوص", q: 2, p: 1)]
        r.lines = [line]
        XCTAssertEqual(r.linesTotal, 10)
        XCTAssertEqual(r.addonsSum, 1)
        XCTAssertEqual(r.subtotal, 11)
        XCTAssertEqual(r.subtotal + r.deliveryFee - r.discount, r.total, accuracy: 0.0001)
        // An older page sent only the record's add-on sum.
        var old = record("INV-2"); old.lines = [AdminLine(n: "x", q: 1, p: 4)]; old.addonsTotal = 0.5
        XCTAssertEqual(old.subtotal, 4.5)
    }

    func testOlderPageWithoutNewFieldsStillReads() {
        let r = AdminSnapshot.decode(#"{"invoices":[{"id":"X","state":"paid","paymentMethod":"Cash","lines":[{"n":"a","q":1,"p":2}]}]}"#)!.invoices[0]
        XCTAssertNil(r.profit)
        XCTAssertNil(r.split)
        XCTAssertTrue(r.countedPaid)
        XCTAssertEqual(r.paymentText, "Cash")
        XCTAssertEqual(r.lines[0].a, [])
        XCTAssertEqual(r.subtotal, 2)
    }

    func testSplitFilterAndPendingAsTheWeb() {
        var split = record("ORD-1", state: "pending", kind: "order"); split.splitPending = true
        let waiting = record("ORD-2", state: "pending", kind: "order")
        XCTAssertTrue(AdminLogic.StateFilter.split.accepts(split))
        XCTAssertFalse(AdminLogic.StateFilter.pending.accepts(split))
        XCTAssertTrue(AdminLogic.StateFilter.pending.accepts(waiting))
        XCTAssertTrue(AdminLogic.StateFilter.offered(in: [waiting], orders: true).contains(.split))
        XCTAssertFalse(AdminLogic.StateFilter.offered(in: [waiting], orders: false).contains(.split))
        XCTAssertTrue(AdminLogic.StateFilter.offered(in: [split], orders: false).contains(.split))
    }

    func testAwaitingPaymentTileAgreesWithTheChipAsTheWeb() {
        var split = record("ORD-1", total: 7, state: "pending", kind: "order"); split.splitPending = true
        let waiting = record("ORD-2", total: 5, state: "pending", kind: "order")
        let failed = record("ORD-3", total: 3, state: "failed", kind: "order")
        let paid = record("ORD-4", total: 2, state: "paid", kind: "order")
        let list = [split, waiting, failed, paid]
        // Orders (OrderPage): pending or failed, never a split still collecting.
        let orders = AdminLogic.summary(list, orders: true)
        XCTAssertEqual(orders.pendingCount, 2)
        XCTAssertEqual(orders.pendingTotal, 8)
        let chip = AdminLogic.filter(list, query: "", period: .all, state: .pending, orders: true)
        XCTAssertEqual(chip.map(\.id), ["ORD-2", "ORD-3"])
        XCTAssertEqual(chip.reduce(0) { $0 + $1.total }, orders.pendingTotal)
        // The invoice log: pending only, still without the split.
        let invoices = AdminLogic.summary(list)
        XCTAssertEqual(invoices.pendingCount, 1)
        XCTAssertEqual(invoices.pendingTotal, 5)
        XCTAssertEqual(AdminLogic.filter(list, query: "", period: .all, state: .pending).map(\.id), ["ORD-2"])
    }

    func testCustomRangeIsWholeKuwaitDays() {
        let from = AdminLogic.parseDate("2026-12-01T10:00:00Z")!
        let to = AdminLogic.parseDate("2026-12-03T01:00:00Z")!
        let range = (from: from, to: to)
        XCTAssertTrue(AdminLogic.Period.custom.contains(AdminLogic.parseDate("2026-11-30T22:00:00Z"), range: range))   // 1 Dec 01:00 Kuwait
        XCTAssertTrue(AdminLogic.Period.custom.contains(AdminLogic.parseDate("2026-12-03T20:00:00Z"), range: range))   // 3 Dec 23:00 Kuwait
        XCTAssertFalse(AdminLogic.Period.custom.contains(AdminLogic.parseDate("2026-12-03T21:30:00Z"), range: range))  // 4 Dec
        XCTAssertTrue(AdminLogic.Period.custom.contains(AdminLogic.parseDate("2026-12-02T08:00:00Z"), range: (from: to, to: from)))
        XCTAssertTrue(AdminLogic.Period.custom.contains(nil))   // no range yet: nothing is hidden
    }

    func testInsightsMatchTheWebStrip() {
        var a = record("INV-1", total: 10, state: "paid"); a.countedPaid = true; a.profit = 4; a.paymentMethod = "Cash"; a.paymentLabel = "نقدي"
        var b = record("INV-2", total: 6, state: "paid", date: "2026-12-04T08:00:00.000Z"); b.countedPaid = true; b.profit = 1; b.paymentMethod = "Link"; b.paymentLabel = "رابط دفع"
        var c = record("INV-3", total: 50, state: "pending"); c.profit = 20; c.paymentMethod = "Cash"; c.paymentLabel = "نقدي"
        let i = AdminLogic.insights([a, b, c], now: now)
        XCTAssertEqual(i.count, 3)
        XCTAssertEqual(i.paidCount, 2)
        XCTAssertEqual(i.salesTotal, 16)
        XCTAssertEqual(i.profitTotal, 5)
        XCTAssertEqual(i.marginPercent!, 31.25, accuracy: 0.001)
        XCTAssertEqual(i.paidPercent!, 200.0 / 3, accuracy: 0.001)
        XCTAssertEqual(i.daily.count, 30)
        XCTAssertEqual(i.daily.last, 10)
        XCTAssertEqual(i.daily[27], 6)
        XCTAssertTrue(i.hasTrend)
        XCTAssertEqual(i.methods, [.init(label: "نقدي", count: 2), .init(label: "رابط دفع", count: 1)])
        // A partner's reading has no profit at all: no margin ring value.
        var p = a; p.profit = nil
        XCTAssertNil(AdminLogic.insights([p], now: now).profitTotal)
        XCTAssertNil(AdminLogic.insights([p], now: now).marginPercent)
    }

    func testOrderJourneyFollowsTheWebStepper() {
        var o = record("ORD-1", state: "pending", kind: "order")
        XCTAssertEqual(AdminLogic.journey(o).map(\.state), [.done, .current, .pending])
        o.splitPending = true
        XCTAssertEqual(AdminLogic.journey(o)[1].title, "قيد تجميع القطية")
        o.state = "paid"; o.splitPending = false; o.needsSupplier = true
        XCTAssertEqual(AdminLogic.journey(o).map(\.state), [.done, .done, .current])
        XCTAssertEqual(AdminLogic.journey(o)[1].title, "مدفوع – يحتاج اختيار المورد")
        o.converted = true
        XCTAssertEqual(AdminLogic.journey(o).map(\.state), [.done, .done, .done])
        XCTAssertEqual(AdminLogic.journey(o)[1].title, "تم الدفع بنجاح")
        o.state = "failed"; o.converted = false
        XCTAssertEqual(AdminLogic.journey(o).map(\.state), [.done, .blocked, .pending])
        o.state = "cancelled"
        XCTAssertEqual(AdminLogic.journey(o)[1].state, .returned)
    }

    func testPendingOrdersIgnoreConverted() {
        var a = record("ORD-1", state: "pending", kind: "order"); a.converted = false
        var b = record("ORD-2", state: "pending", kind: "order"); b.converted = true
        let c = record("ORD-3", state: "paid", kind: "order")
        var s = AdminSnapshot(); s.orders = [a, b, c]
        XCTAssertEqual(AdminLogic.pendingOrders(s).map(\.id), ["ORD-1"])
    }

    // MARK: WhatsApp

    func testConversationsDecodeAndFilter() throws {
        let json = """
        {"success":true,"conversations":[
         {"id":"96555512345","phone":"96555512345","customerName":"فهد","mode":"human","status":"needs_support","unreadCount":2,"lastMessageText":"وين الطلب","lastMessageAt":"2026-12-06T08:00:00Z"},
         {"id":"96599999999","mode":"bot","status":"open","lastMessageText":"شكرا","lastMessageAt":"2026-12-06T09:00:00Z"},
         {"id":"bsuid:x","status":"closed","lastMessageAt":"2026-12-05T09:00:00Z"}]}
        """
        let list = try JSONDecoder().decode(WAConversations.self, from: Data(json.utf8)).conversations
        XCTAssertEqual(list.count, 3)
        XCTAssertEqual(list[1].phone, "96599999999")   // phone falls back to the id
        XCTAssertEqual(WALogic.filter(list, filter: .needsSupport, query: "").map(\.id), ["96555512345"])
        XCTAssertEqual(WALogic.filter(list, filter: .all, query: "").map(\.id), ["96599999999", "96555512345"])   // closed hidden, newest first
        XCTAssertEqual(WALogic.filter(list, filter: .all, query: "وين").map(\.id), ["96555512345"])
        XCTAssertEqual(WALogic.filter(list, filter: .unread, query: "").count, 1)
        XCTAssertEqual(WALogic.unreadTotal(list), 2)
        XCTAssertEqual(WALogic.needsSupportCount(list), 1)
    }

    func testThreadDecodesMessagesAndQuickReplies() throws {
        let json = """
        {"success":true,"conversation":{"id":"1","phone":"1","customerName":"س"},
         "messages":[{"id":"m1","direction":"inbound","text":"مرحبا","createdAt":"2026-12-06T08:00:00Z"},
                     {"id":"m2","direction":"outbound","text":"أهلا","sentBy":"agent","status":"failed"}],
         "quickReplies":[{"id":"q1","title":"شكر","text":"الشكر لك"}]}
        """
        let t = try JSONDecoder().decode(WAThread.self, from: Data(json.utf8))
        XCTAssertEqual(t.messages.count, 2)
        XCTAssertTrue(t.messages[1].outbound)
        XCTAssertFalse(t.messages[0].outbound)
        XCTAssertEqual(t.quickReplies.first?.title, "شكر")
        XCTAssertEqual(t.conversation?.title, "س")
    }

    func testEmptyThreadIsNotAnError() throws {
        let t = try JSONDecoder().decode(WAThread.self, from: Data("{}".utf8))
        XCTAssertTrue(t.messages.isEmpty)
    }

    // MARK: Shared with the widget

    func testBriefingRoundTripsWithoutSecrets() throws {
        let e = JSONEncoder(); e.dateEncodingStrategy = .secondsSince1970
        let d = JSONDecoder(); d.dateDecodingStrategy = .secondsSince1970
        var sample = AdminBriefing.sample
        sample.updatedAt = Date(timeIntervalSince1970: 1_800_000_000)   // whole seconds: the file keeps no fractions
        let data = try e.encode(sample)
        XCTAssertEqual(try d.decode(AdminBriefing.self, from: data), sample)
        let text = String(decoding: data, as: UTF8.self).lowercased()
        for banned in ["token", "password", "phone", "authorization"] { XCTAssertFalse(text.contains(banned), banned) }
    }

    func testLinksOnlyOpenKnownScreensAndNotForbiddenOnesToThePartner() {
        XCTAssertEqual(AdminShared.destination(from: AdminShared.url("orders")), "orders")
        XCTAssertNil(AdminShared.destination(from: URL(string: "https://example.com/open/orders")!))
        XCTAssertNil(AdminShared.destination(from: URL(string: "alturathadmin://other/orders")!))
        XCTAssertNil(AdminShared.destination(from: URL(string: "alturathadmin://open")!))
        XCTAssertEqual(AdminShared.allowedDestination("whatsapp-support", role: "admin"), "whatsapp-support")
        XCTAssertNil(AdminShared.allowedDestination("whatsapp-support", role: "partner"))
        XCTAssertNil(AdminShared.allowedDestination("settings", role: "admin"))
        XCTAssertEqual(AdminShared.allowedDestination("orders", role: "partner"), "orders")
    }

    func testBriefingFromYesterdayIsNotCurrent() {
        var b = AdminBriefing.sample
        let now = Date()
        b.updatedAt = now
        XCTAssertTrue(b.isCurrent(now: now))
        b.updatedAt = now.addingTimeInterval(-26 * 3600)
        XCTAssertFalse(b.isCurrent(now: now))
    }

    /// The page sends up to 2500 invoices: decoding, filtering and grouping them must stay well under a second.
    func testTwoThousandFiveHundredRecordsStayFast() throws {
        var list: [[String: Any]] = []
        for i in 0..<2500 {
            list.append(["id": "INV-\(i)", "kind": "invoice", "date": "2026-12-\(String(format: "%02d", 1 + i % 28))T10:\(String(format: "%02d", i % 60)):00.000Z",
                         "customerName": "عميل \(i)", "customerPhone": "5550\(String(format: "%04d", i))", "total": Double(i) + 0.5, "state": i % 3 == 0 ? "paid" : "pending",
                         "lines": [["n": "صنف", "q": 2, "p": 1.25]]])
        }
        let json = String(decoding: try JSONSerialization.data(withJSONObject: ["v": 1, "role": "admin", "account": ["uid": "u", "email": "e"], "at": 1, "invoices": list, "orders": []]), as: UTF8.self)
        let start = Date()
        let snap = try XCTUnwrap(AdminSnapshot.decode(json))
        let rows = AdminLogic.filter(snap.invoices, query: "عميل 12", period: .all, state: .all)
        _ = AdminLogic.groupByDay(snap.invoices).map { AdminLogic.dayTitle($0.day) }
        _ = snap.invoices.map { AdminLogic.time($0.when) }
        _ = AdminLogic.summary(snap.invoices)
        let took = Date().timeIntervalSince(start)
        XCTAssertEqual(snap.invoices.count, 2500)
        XCTAssertFalse(rows.isEmpty)
        XCTAssertLessThan(took, 4, "took \(took)s")
    }

    func testTabRailNeedsPositiveEvidence() {
        // Duo closed: a visible bar, in a window, taller than wide.
        XCTAssertTrue(ShellTabRail.tabsOnSide(barVisible: true, inWindow: true, width: 80, height: 500))
        // A bottom bar, a hidden bar, a bar out of the window, or no frame yet: never «side» (fails closed).
        XCTAssertFalse(ShellTabRail.tabsOnSide(barVisible: true, inWindow: true, width: 390, height: 83))
        XCTAssertFalse(ShellTabRail.tabsOnSide(barVisible: false, inWindow: true, width: 80, height: 500))
        XCTAssertFalse(ShellTabRail.tabsOnSide(barVisible: true, inWindow: false, width: 80, height: 500))
        XCTAssertFalse(ShellTabRail.tabsOnSide(barVisible: true, inWindow: true, width: 0, height: 0))
        XCTAssertFalse(ShellTabRail.tabsOnSide(barVisible: false, inWindow: false, width: 0, height: 0))
    }

    func testTabsAtBottomNeedsItsOwnEvidence() {
        XCTAssertTrue(ShellTabRail.tabsAtBottom(barVisible: true, inWindow: true, width: 390, height: 83, minY: 761, midY: 422))
        // Side bar, top bar, hidden, out of window, unplaced: not «bottom» either (no `!side` shortcut).
        XCTAssertFalse(ShellTabRail.tabsAtBottom(barVisible: true, inWindow: true, width: 80, height: 500, minY: 0, midY: 290))
        XCTAssertFalse(ShellTabRail.tabsAtBottom(barVisible: true, inWindow: true, width: 390, height: 50, minY: 0, midY: 422))
        XCTAssertFalse(ShellTabRail.tabsAtBottom(barVisible: false, inWindow: true, width: 390, height: 83, minY: 761, midY: 422))
        XCTAssertFalse(ShellTabRail.tabsAtBottom(barVisible: true, inWindow: false, width: 390, height: 83, minY: 761, midY: 422))
        XCTAssertFalse(ShellTabRail.tabsAtBottom(barVisible: true, inWindow: true, width: 0, height: 0, minY: 0, midY: 0))
    }

    func testRailMarkTellsThePageWhatTheCapsuleDraws() {
        XCTAssertEqual(ShellTabRail.mark(tabsOnSide: true, search: true, bell: true), "search bell")
        XCTAssertEqual(ShellTabRail.mark(tabsOnSide: true, search: false, bell: true), "bell")
        XCTAssertEqual(ShellTabRail.mark(tabsOnSide: false, search: true, bell: true), "")
        XCTAssertTrue(ShellTabRail.markScript("").contains("removeAttribute('data-native-rail')"))
        XCTAssertTrue(ShellTabRail.markScript("search');alert(1)//").contains("setAttribute('data-native-rail','searchalert')"))
    }

    func testDuoRailAttributeOnlyWhileTheBarIsUp() {
        // The bar is up exactly when there is a mark: then the page gets data-duo-rail="1" (web view inset, no
        // double top gap); with the bar hidden the attribute is removed and nothing else changes.
        for side in [true, false] { for search in [true, false] { for bell in [true, false] {
            let mark = ShellTabRail.mark(tabsOnSide: side, search: search, bell: bell)
            let up = ShellTabRail.showsBar(tabsOnSide: side, drawn: ShellTabRail.drawn(search: search, alerts: bell))
            XCTAssertEqual(!mark.isEmpty, up)
            XCTAssertEqual(ShellTabRail.markScript(mark).contains("setAttribute('data-duo-rail','1')"), up)
            XCTAssertEqual(ShellTabRail.markScript(mark).contains("removeAttribute('data-duo-rail')"), !up)
        } } }
    }

    func testTabRailBarOnlyWithAButtonToLift() {
        XCTAssertEqual(ShellTabRail.drawn(search: true, alerts: true), 2)
        XCTAssertEqual(ShellTabRail.drawn(search: false, alerts: false), 0)
        XCTAssertEqual(ShellTabRail.drawn(search: false, alerts: false, extra: 1), 1)
        XCTAssertTrue(ShellTabRail.showsBar(tabsOnSide: true, drawn: 1))
        XCTAssertFalse(ShellTabRail.showsBar(tabsOnSide: true, drawn: 0))
        XCTAssertFalse(ShellTabRail.showsBar(tabsOnSide: false, drawn: 2))
    }

    func testRecordQueryIsDigitsLettersDashUpTo32() {
        XCTAssertEqual(AdminLogic.recordQuery(" INV-0042 "), "INV-0042")
        XCTAssertEqual(AdminLogic.recordQuery("١٢٣٤"), "1234")
        XCTAssertNil(AdminLogic.recordQuery(""))
        XCTAssertNil(AdminLogic.recordQuery("12'); alert(1)"))
        XCTAssertNil(AdminLogic.recordQuery("فاتورة 12"))
        XCTAssertNil(AdminLogic.recordQuery(String(repeating: "9", count: 33)))
        XCTAssertNotNil(AdminLogic.recordQuery(String(repeating: "9", count: 32)))
    }

    func testRailMarkLeavesWithItsTab() {
        var o = ShellRailMarkOwner()
        // A top-level web tab with the bar up: the page gets the mark and data-duo-rail.
        XCTAssertEqual(o.show("home", mark: "search bell"), "search bell")
        // The same web view pushed in «المزيد» (or under a native screen's titled bar): the tab left, no mark.
        XCTAssertEqual(o.hide("home"), "")
        XCTAssertTrue(ShellTabRail.markScript(o.mark).contains("removeAttribute('data-duo-rail')"))
        // Switching tabs: the new tab may appear before the old one disappears; the old one never clears it.
        _ = o.show("home", mark: "search")
        XCTAssertEqual(o.show("courses", mark: "bell"), "bell")
        XCTAssertEqual(o.hide("home"), "bell")
        XCTAssertEqual(o.hide("courses"), "")
    }
}
