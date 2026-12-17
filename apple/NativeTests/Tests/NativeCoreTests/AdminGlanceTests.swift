import SwiftUI
import XCTest
import ImageIO
import UniformTypeIdentifiers
@testable import AdminLogic

final class AdminGlanceTests: XCTestCase {
    /// Thursday 17 December 2026, 12:00 in Kuwait.
    private let now = Date(timeIntervalSince1970: 1_797_498_000)
    private var t: Int { Int(now.timeIntervalSince1970) }

    private func glance(role: String = "admin") -> AdminGlance {
        AdminGlance(role: role, day: "2026-12-17", pending: 3, support: role == "admin" ? 2 : nil,
                    waiting: [AdminWait(kind: "order", since: t - 2400), AdminWait(kind: "chat", since: t - 900), AdminWait(kind: "order", since: t - 500),
                              AdminWait(kind: "order", since: t - 200), AdminWait(kind: "chat", since: t - 100)],
                    today: 8, past: [5, 7, 4, 6], usual: 6, link: role == "admin" ? "ok" : nil, alertAt: t - 300)
    }

    /// The server's JSON (src/lib/adminWidget.ts) decodes into the widget's reading.
    func testServerShape() throws {
        let json = #"{"role":"admin","day":"2026-12-17","pending":2,"support":1,"waiting":[{"kind":"order","since":1797490000},{"kind":"chat"}],"today":3,"past":[0,0,1,2],"usual":1,"link":"scan","alertAt":1797490000}"#
        let g = try JSONDecoder().decode(AdminGlance.self, from: Data(json.utf8))
        XCTAssertEqual(g.queue().total, 3); XCTAssertEqual(g.queue().oldest, 1_797_490_000); XCTAssertEqual(AdminHealth.of(g), .needsYou)
    }
    func testEveryColourHasItsWordAtTenAndThirtyMinutes() {
        XCTAssertEqual(AdminHeat.of(count: 0, since: t, now: now).word, "خالص")
        XCTAssertEqual(AdminHeat.of(count: 1, since: t - 599, now: now).word, "جديد")
        XCTAssertEqual(AdminHeat.of(count: 1, since: t - 600, now: now).word, "طال")
        XCTAssertEqual(AdminHeat.of(count: 1, since: t - 1800, now: now).word, "متأخر")
    }
    func testThePickedQueueAndThePartner() {
        XCTAssertEqual(glance().queue(.orders).total, 3); XCTAssertEqual(glance().queue(.chats).total, 2); XCTAssertEqual(glance().queue().total, 5)
        let partner = glance(role: "partner").queue(.chats)
        XCTAssertTrue(partner.fellBack); XCTAssertNil(partner.chats); XCTAssertEqual(partner.total, 3)
        XCTAssertTrue(partner.waiting.allSatisfy { $0.kind == "order" })
    }
    func testAgesAndYesterdaysCount() {
        XCTAssertEqual(AdminGlance.limits.age(of: now, at: now.addingTimeInterval(46 * 60)), .old)
        XCTAssertEqual(AdminGlanceState.of(glance(), checkedAt: now, now: now.addingTimeInterval(2 * 3600)).shown, nil)
        XCTAssertEqual(glance().todayCount(now: now), 8)
        XCTAssertNil(glance().todayCount(now: now.addingTimeInterval(13 * 3600)), "yesterday's count is not today's")
        XCTAssertEqual(AdminGlance.clock(t - 3600, now: now), "11:00 ص")
        XCTAssertEqual(AdminGlance.clock(t - 86_400, now: now), "أمس 12:00 م")
    }
    func testTheAppsReadingCarriesNothingPrivateAndKeepsTheServersLink() throws {
        let snapshot = try XCTUnwrap(AdminSnapshot.decode(#"{"v":2,"role":"admin","account":{"uid":"u","email":"a@b"},"at":0,"invoices":[],"orders":[{"id":"ORD-SECRET","kind":"order","state":"pending","date":"2026-12-17T08:00:00Z","customerName":"فلانة","customerPhone":"99887766","total":18.5}]}"#))
        let g = AdminGlance.make(from: snapshot, role: .admin, needsSupport: 1, now: now).keeping(glance())
        XCTAssertEqual(g.pending, 1); XCTAssertEqual(g.today, 1); XCTAssertNil(g.usual); XCTAssertEqual(g.link, "ok")
        XCTAssertEqual(g.waiting.map(\.kind), ["order", "chat"])
        let text = String(data: try JSONEncoder().encode(g), encoding: .utf8)!
        for secret in ["SECRET", "فلانة", "99887766", "18.5"] { XCTAssertFalse(text.contains(secret), secret) }
        let partner = AdminGlance.make(from: snapshot, role: .partner, needsSupport: 4, now: now).keeping(glance())
        XCTAssertNil(partner.support); XCTAssertNil(partner.link)
    }

    /// PNGs only when GLANCE_GALLERY_DIR names a folder; never committed.
    @MainActor func testGallery() throws {
        guard let dir = ProcessInfo.processInfo.environment["GLANCE_GALLERY_DIR"] else { throw XCTSkip("GLANCE_GALLERY_DIR") }
        var busy = glance(); busy.pending = 128; busy.support = 47; busy.today = 214; busy.past = [180, 9, 205, 166]; busy.usual = 173; busy.link = "scan"
        var calm = glance(); calm.pending = 0; calm.support = 0; calm.waiting = []; calm.today = 0; calm.alertAt = nil
        let states: [(String, AdminGlanceState)] = [
            ("1-normal", .reading(glance(), age: .fresh, checkedAt: now)), ("2-crowded", .reading(busy, age: .fresh, checkedAt: now)),
            ("3-clear", .reading(calm, age: .fresh, checkedAt: now)), ("4-old", .reading(glance(), age: .old, checkedAt: now.addingTimeInterval(-3000))),
            ("5-expired", .reading(glance(), age: .expired, checkedAt: now)), ("6-empty", .empty),
            ("7-partner", .reading(glance(role: "partner"), age: .fresh, checkedAt: now)),
        ]
        let now = self.now
        for (name, dark, plain) in [("light", false, false), ("dark", true, false), ("tinted", true, true)] {
            let ink = LedgerInk(dark: dark, plain: plain)
            func tile<V: View>(_ v: V, _ w: CGFloat, _ h: CGFloat) -> some View {
                v.padding(.init(top: 13, leading: 16, bottom: 12, trailing: 14)).frame(width: w, height: h, alignment: .topLeading)
                    .environment(\.layoutDirection, .rightToLeft)
                    .background { if plain { Color(white: 0.2) } else { LedgerPaper(dark: dark) } }
                    .clipShape(RoundedRectangle(cornerRadius: 22))
            }
            for (sheetName, list) in [("a", Array(states.prefix(4))), ("b", Array(states.dropFirst(4)))] {
                let sheet = VStack(alignment: .leading, spacing: 18) {
                    ForEach(list, id: \.0) { _, state in
                        VStack(alignment: .leading, spacing: 10) {
                            HStack(spacing: 12) {
                                tile(AdminQueueFace(state: state, now: now, ink: ink), 158, 158)
                                tile(AdminQueueFace(state: state, now: now, size: .medium, ink: ink), 338, 158)
                                tile(AdminTodayFace(state: state, now: now, ink: ink), 158, 158)
                                tile(AdminTodayFace(state: state, now: now, size: .medium, ink: ink), 338, 158)
                                tile(AdminHealthFace(state: state, now: now, ink: ink), 158, 158)
                            }
                            HStack(alignment: .top, spacing: 12) {
                                tile(AdminQueueFace(state: state, now: now, size: .large, ink: ink), 338, 354)
                                tile(AdminHealthFace(state: state, now: now, size: .medium, ink: ink), 338, 158)
                                tile(AdminHealthFace(state: state, now: now, size: .large, ink: ink), 338, 354)
                                tile(AdminQueueFace(state: state, now: now, size: .extra, ink: ink), 715, 354)
                            }
                        }
                    }
                }.padding(18).background(Color(white: dark ? 0.02 : 0.75)).environment(\.colorScheme, dark ? .dark : .light)
                let r = ImageRenderer(content: sheet); r.scale = 1
                let image = try XCTUnwrap(r.cgImage)
                let url = URL(fileURLWithPath: dir).appendingPathComponent("admin-\(name)-\(sheetName).png")
                let d = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil))
                CGImageDestinationAddImage(d, image, nil); CGImageDestinationFinalize(d)
            }
        }
    }
}
