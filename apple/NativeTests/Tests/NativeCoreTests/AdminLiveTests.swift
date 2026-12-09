import XCTest
@testable import AdminLogic

/// The Live Activity's reading: only while someone has to act, only for a known role, and never a name, number or amount.
final class AdminLiveTests: XCTestCase {
    func testAnAdminsQueueStartsOnlyWhileSomethingWaits() throws {
        let s = try XCTUnwrap(AdminLiveBuild.plan(pending: 3, support: 2, role: "admin"))
        XCTAssertEqual(s.pending, 3); XCTAssertEqual(s.support, 2); XCTAssertEqual(s.total, 5); XCTAssertEqual(s.phase, "queue")
        XCTAssertNotNil(AdminLiveBuild.plan(pending: 0, support: 1, role: "admin"), "a conversation alone is an event")
        XCTAssertNotNil(AdminLiveBuild.plan(pending: 2, support: nil, role: "admin"), "the inbox not read yet")
        XCTAssertNil(AdminLiveBuild.plan(pending: 0, support: 0, role: "admin"))
        XCTAssertNil(AdminLiveBuild.plan(pending: 0, support: nil, role: "admin"))
    }

    func testAPartnerNeverGetsTheInboxAndAnUnknownRoleGetsNothing() throws {
        let s = try XCTUnwrap(AdminLiveBuild.plan(pending: 4, support: 9, role: "partner"))
        XCTAssertNil(s.support); XCTAssertEqual(s.total, 4)
        XCTAssertNil(AdminLiveBuild.plan(pending: 0, support: 9, role: "partner"), "a partner has no inbox, so nothing waits")
        XCTAssertNil(AdminLiveBuild.plan(pending: 4, support: 1, role: nil))
        XCTAssertNil(AdminLiveBuild.plan(pending: 4, support: 1, role: "guest"))
        XCTAssertNil(AdminLiveBuild.clear(role: "guest"))
        XCTAssertEqual(AdminLiveBuild.clear(role: "admin")?.phase, "clear")
        XCTAssertEqual(AdminLiveBuild.clear(role: "partner")?.support, nil)
    }

    func testTheReadingCarriesTwoCountsAndNothingElse() throws {
        let s = try XCTUnwrap(AdminLiveBuild.plan(pending: 3, support: 2, role: "admin"))
        let json = String(decoding: try JSONEncoder().encode(s), as: UTF8.self)
        XCTAssertEqual(Set(try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]).keys), ["pending", "support", "phase"])
        XCTAssertEqual(AdminLiveBuild.plan(pending: -4, support: -1, role: "admin")?.total, nil, "negative counts never start one")
    }

    func testPushReportCarriesCountsOnlyAndHidesTheInboxFromAPartner() {
        let admin = AdminLivePushReport.body(token: AdminLivePushReport.hex(Data([0x0A, 0xFF])), kind: "start",
                                             reading: .init(role: "admin", pending: 2, support: 3), end: false)
        XCTAssertEqual(admin["token"] as? String, "0aff")
        XCTAssertEqual(Set(admin.keys), ["token", "kind", "pending", "support", "end"])
        // Before any reading (a background launch): the token alone, so the server knows the card runs.
        XCTAssertEqual(Set(AdminLivePushReport.body(token: "ab", kind: "activity", reading: nil, end: false).keys), ["token", "kind", "end"])
        let partner = AdminLivePushReport.body(token: "ab", kind: "activity", reading: .init(role: "partner", pending: 1, support: 4), end: false)
        XCTAssertNil(partner["support"])
        XCTAssertEqual(AdminLivePushReport.signature(admin), AdminLivePushReport.signature(admin))
        XCTAssertNotEqual(AdminLivePushReport.signature(admin), AdminLivePushReport.signature(partner))
    }
}
