import XCTest
@testable import AdminLogic

/// The Live Activity's reading: only while someone has to act, only for a known role, and never a name, number or amount.
final class AdminLiveTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_796_817_600) // 2026-12-09T12:00:00Z

    func testAnAdminsQueueStartsOnlyWhileSomethingWaits() throws {
        let s = try XCTUnwrap(AdminLiveBuild.plan(pending: 3, support: 2, role: "admin"))
        XCTAssertEqual(s.pending, 3); XCTAssertEqual(s.support, 2); XCTAssertEqual(s.total, 5); XCTAssertEqual(s.phase, "queue")
        XCTAssertNotNil(AdminLiveBuild.plan(pending: 0, support: 1, role: "admin"), "a conversation alone is an event")
        XCTAssertNotNil(AdminLiveBuild.plan(pending: 2, support: nil, role: "admin"), "the inbox not read yet")
        XCTAssertNil(AdminLiveBuild.plan(pending: 0, support: 0, role: "admin"))
        XCTAssertNil(AdminLiveBuild.plan(pending: -4, support: -1, role: "admin"), "negative counts never start one")
    }

    func testAPartnerNeverGetsTheInboxOrTheDaysCountAndAnUnknownRoleGetsNothing() throws {
        let s = try XCTUnwrap(AdminLiveBuild.plan(pending: 4, support: 9, role: "partner", today: 12))
        XCTAssertNil(s.support); XCTAssertNil(s.today); XCTAssertEqual(s.total, 4)
        XCTAssertNil(AdminLiveBuild.plan(pending: 0, support: 9, role: "partner"), "a partner has no inbox, so nothing waits")
        XCTAssertNil(AdminLiveBuild.plan(pending: 4, support: 1, role: nil))
        XCTAssertNil(AdminLiveBuild.plan(pending: 4, support: 1, role: "guest"))
        XCTAssertNil(AdminLiveBuild.clear(role: "guest"))
        XCTAssertEqual(AdminLiveBuild.clear(role: "admin")?.phase, "clear")
        XCTAssertEqual(AdminLiveBuild.clear(role: "partner")?.support, nil)
    }

    func testTheColourFollowsTheWait() {
        XCTAssertEqual(AdminLiveBuild.level(since: nil, now: now), 0)
        XCTAssertEqual(AdminLiveBuild.level(since: now.addingTimeInterval(-9 * 60), now: now), 0)
        XCTAssertEqual(AdminLiveBuild.level(since: now.addingTimeInterval(-10 * 60), now: now), 1)
        XCTAssertEqual(AdminLiveBuild.level(since: now.addingTimeInterval(-30 * 60), now: now), 2)
    }

    /// The same file the server's test (src/tests/adminLivePush.test.ts) compares with what it sends.
    func testWhatTheServerSendsDecodes() throws {
        struct Contract: Decodable { var admin: AdminLiveState; var partner: AdminLiveState; var clear: AdminLiveState }
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("admin-live-contract.json")
        let c = try JSONDecoder().decode(Contract.self, from: Data(contentsOf: url))
        let since = now.addingTimeInterval(-12 * 60)
        XCTAssertEqual(c.admin, AdminLiveBuild.plan(pending: 1, support: 1, role: "admin", since: since, today: 4, now: now))
        XCTAssertEqual(c.partner, AdminLiveBuild.plan(pending: 1, support: 1, role: "partner", since: since, today: 4, now: now))
        XCTAssertEqual(c.clear, AdminLiveBuild.clear(role: "admin"))
    }

    func testOneSentenceWithCountsOnly() throws {
        let s = try XCTUnwrap(AdminLiveBuild.plan(pending: 3, support: 2, role: "admin", since: now.addingTimeInterval(-14 * 60), today: 7, now: now))
        XCTAssertEqual(AdminLiveText.spoken(s, stale: false, now: now),
                       "إدارة التراث، 5 أشياء بانتظارك، طلبات تنتظر الدفع: 3، محادثات تحتاج موظفًا: 2، أقدم انتظار منذ 14 دقيقة، طلبات اليوم: 7")
        XCTAssertTrue(AdminLiveText.spoken(s, stale: true, now: now).hasSuffix(AdminLiveText.stale))
        XCTAssertEqual(AdminLiveText.spoken(try XCTUnwrap(AdminLiveBuild.clear(role: "admin")), stale: false, now: now),
                       "إدارة التراث، لا شيء بانتظارك الآن")
    }

    func testBodiesCarryThePhonesKeyAndTheTokenOnly() {
        XCTAssertEqual(Set(AdminLiveBodies.card(id: "d", key: "k", activityID: "a", token: "t").keys), ["deviceId", "deviceKey", "activityId", "token"])
        XCTAssertEqual(Set(AdminLiveBodies.start(id: "d", key: "k", token: "t").keys), ["deviceId", "deviceKey", "token"])
        XCTAssertEqual(Set(AdminLiveBodies.device(id: "d", key: "k").keys), ["deviceId", "deviceKey"])
    }

    func testAClaimedConversationStaysInTheInboxButLeavesTheCard() throws {
        let list = try JSONDecoder().decode(WAConversations.self, from: Data(
            #"{"conversations":[{"id":"1","status":"needs_support"},{"id":"2","status":"needs_support","claimedBy":"a@x.com"},{"id":"3","status":"needs_support","claimedBy":""}]}"#.utf8)).conversations
        XCTAssertEqual(WALogic.needsSupportCount(list), 3)
        XCTAssertEqual(WALogic.cardSupportCount(list), 2)
    }

    func testASwipedCardStaysAwayUntilMoreWaits() {
        XCTAssertTrue(AdminLiveDismissal.decide(total: 2, dismissedAt: nil).show)
        XCTAssertFalse(AdminLiveDismissal.decide(total: 2, dismissedAt: 2).show)
        XCTAssertEqual(AdminLiveDismissal.decide(total: 1, dismissedAt: 2).keep, 2)
        XCTAssertTrue(AdminLiveDismissal.decide(total: 3, dismissedAt: 2).show)
        XCTAssertNil(AdminLiveDismissal.decide(total: nil, dismissedAt: 2).keep, "an emptied queue forgets the swipe")
    }
}
