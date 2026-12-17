import XCTest
@testable import AdminLogic

/// The moments of the admin card (the WhatsApp link, the queues), their written order, «إخفاء», the switches, and what the Lock
/// Screen may say. Foundation-level: the same files the app and the widget compile.
final class AdminLiveMomentTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_796_817_600)
    private let queue = AdminLiveBuild.plan(pending: 3, support: 2, role: "admin", since: Date(timeIntervalSince1970: 1_796_817_600 - 14 * 60), today: 7,
                                            now: Date(timeIntervalSince1970: 1_796_817_600))!
    private func carried(event: String = "e1") -> AdminLiveState {
        var s = queue; s.moment = AdminLiveMoment.bridge; s.event = event; s.level = 1; return s
    }

    // MARK: the written order (charter section 6.5)

    func testTheLinkComesBeforeTheQueuesAndTheQueuesBecomeTheChip() throws {
        let s = try XCTUnwrap(AdminLiveBuild.resolve(queue: queue, carried: carried(), role: "admin", hide: LiveHideMemory(), settings: LiveCalmSettings()))
        XCTAssertEqual(s.moment, "bridge"); XCTAssertEqual(s.others, 1); XCTAssertEqual(s.event, "e1")
        XCTAssertEqual(s.pending, 3, "the counts behind it are still the app's own reading")
        XCTAssertEqual(AdminLiveWords.chip(s.others, english: false), "و1 غيرها")
        XCTAssertEqual(AdminLiveWords.chip(s.others, english: true), "+1 more")
    }

    func testTwoMomentsAtOnceShowOneCardInAnyOrder() throws {
        let a = AdminLiveMoment.candidates(queue: queue, bridgeEvent: "e1", role: "admin")
        let one = LivePriorityEngine.pick(a), two = LivePriorityEngine.pick(a.reversed())
        XCTAssertEqual(one, two)
        XCTAssertEqual(one.primary?.kind, "bridge"); XCTAssertEqual(one.othersCount, 1)
    }

    func testAPartnerNeverHasTheLinkMoment() throws {
        let partnerQueue = try XCTUnwrap(AdminLiveBuild.plan(pending: 2, support: nil, role: "partner"))
        var fake = partnerQueue; fake.moment = "bridge"; fake.event = "e1"
        let s = try XCTUnwrap(AdminLiveBuild.resolve(queue: partnerQueue, carried: fake, role: "partner", hide: LiveHideMemory(), settings: LiveCalmSettings()))
        XCTAssertNotEqual(s.moment, "bridge"); XCTAssertNil(s.others)
    }

    func testTheLinkCardStaysEvenWhenNothingElseWaits() throws {
        var only = carried(); only.pending = 0; only.support = 0
        let s = try XCTUnwrap(AdminLiveBuild.resolve(queue: nil, carried: only, role: "admin", hide: LiveHideMemory(), settings: LiveCalmSettings()))
        XCTAssertEqual(s.moment, "bridge"); XCTAssertEqual(s.total, 0); XCTAssertNil(s.others)
        XCTAssertNil(AdminLiveBuild.resolve(queue: nil, carried: nil, role: "admin", hide: LiveHideMemory(), settings: LiveCalmSettings()))
    }

    // MARK: «إخفاء»

    func testHidingTheLinkEventHidesOnlyThatEventAndANewOneShowsAgain() throws {
        var hide = LiveHideMemory()
        XCTAssertEqual(hide.hide(eventKey: "bridge-e1", kind: "bridge", now: now), .hidden)
        let after = try XCTUnwrap(AdminLiveBuild.resolve(queue: queue, carried: carried(event: "e1"), role: "admin", hide: hide, settings: LiveCalmSettings()))
        XCTAssertNil(after.moment, "the hidden link is gone; the queue card is what is left")
        XCTAssertNil(after.others)
        let again = try XCTUnwrap(AdminLiveBuild.resolve(queue: queue, carried: carried(event: "e2"), role: "admin", hide: hide, settings: LiveCalmSettings()))
        XCTAssertEqual(again.moment, "bridge", "a new event shows again")
        XCTAssertEqual(hide.hide(eventKey: "bridge-e1", kind: "bridge", now: now), .alreadyHidden)
    }

    func testTheThirdHiddenEventAsksOnceThenNeverAgain() {
        var hide = LiveHideMemory()
        XCTAssertEqual(hide.hide(eventKey: "queue-1", kind: "queue", now: now), .hidden)
        XCTAssertEqual(hide.hide(eventKey: "queue-2", kind: "queue", now: now), .hidden)
        XCTAssertEqual(hide.hide(eventKey: "queue-3", kind: "queue", now: now), .askToStop(kind: "queue"))
        XCTAssertEqual(hide.hide(eventKey: "queue-4", kind: "queue", now: now), .hidden)
        hide.answerStop(kind: "queue", stop: true)
        XCTAssertNil(AdminLiveBuild.resolve(queue: queue, carried: nil, role: "admin", hide: hide, settings: LiveCalmSettings()), "a stopped kind shows nothing")
        hide.resume(kind: "queue")
        XCTAssertNotNil(AdminLiveBuild.resolve(queue: queue, carried: nil, role: "admin", hide: hide, settings: LiveCalmSettings()))
    }

    func testASwitchedOffKindNeverShowsAndTheOtherStillDoes() throws {
        var settings = LiveCalmSettings(); settings.setCard("bridge", on: false)
        let s = try XCTUnwrap(AdminLiveBuild.resolve(queue: queue, carried: carried(), role: "admin", hide: LiveHideMemory(), settings: settings))
        XCTAssertNil(s.moment)
        settings.setCard("queue", on: false)
        XCTAssertNil(AdminLiveBuild.resolve(queue: queue, carried: carried(), role: "admin", hide: LiveHideMemory(), settings: settings))
    }

    func testAPhoneWithoutAnyHideOrSwitchBehavesAsBefore() throws {
        // Permission handling that does not regress: nothing stored means everything on, as the Phase 1 card was.
        let s = try XCTUnwrap(AdminLiveBuild.resolve(queue: queue, carried: nil, role: "admin", hide: LiveHideMemory(), settings: LiveCalmSettings()))
        XCTAssertEqual(s, queue)
        let none = try JSONDecoder().decode(LiveCalmSettings.self, from: Data("{}".utf8))
        XCTAssertTrue(none.cardAllowed(kind: "queue")); XCTAssertTrue(none.alertsAllowed(kind: "bridge")); XCTAssertFalse(none.quiet.enabled)
    }

    func testThePhoneOneCardFromAnOlderServerStillDecodesAsTheQueue() throws {
        let old = #"{"pending":2,"support":1,"phase":"queue","since":818509680,"level":1,"today":4}"#
        let s = try JSONDecoder().decode(AdminLiveState.self, from: Data(old.utf8))
        XCTAssertNil(s.moment); XCTAssertEqual(s.kind, "queue"); XCTAssertNil(s.others); XCTAssertNil(s.event)
        XCTAssertEqual(AdminLiveCard.summary(s, role: "admin", stale: false, now: now, english: false).hero, "3")
    }

    func testTheBodiesCarryOnlyKindLabelsAndOpaqueIds() {
        XCTAssertEqual(AdminLiveBodies.enroll(id: "d", key: "k")["moments"], "1")
        let b = AdminLiveBodies.prefs(id: "d", key: "k", off: ["queue", "bridge"], muted: ["bridge"], quiet: LiveQuietHours(enabled: true, startMinute: 1320, endMinute: 420), tzMinutes: 180, hide: "bridge:e1")
        XCTAssertEqual(b["off"], "bridge,queue"); XCTAssertEqual(b["muted"], "bridge"); XCTAssertEqual(b["quiet"], "1320-420"); XCTAssertEqual(b["tz"], "180"); XCTAssertEqual(b["hide"], "bridge:e1")
        XCTAssertEqual(AdminLiveBodies.prefs(id: "d", key: "k", quiet: LiveQuietHours())["quiet"], "off")
    }

    // MARK: what the card says

    func testWhatTheServerSendsForTheLinkDecodes() throws {
        struct Contract: Decodable { var bridge: AdminLiveState; var bridgeOnly: AdminLiveState }
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("admin-live-contract.json")
        let c = try JSONDecoder().decode(Contract.self, from: Data(contentsOf: url))
        XCTAssertEqual(c.bridge.moment, "bridge"); XCTAssertEqual(c.bridge.others, 1); XCTAssertEqual(c.bridge.event, "46794a684569")
        XCTAssertEqual(c.bridgeOnly.total, 0); XCTAssertNil(c.bridgeOnly.others)
    }

    func testAStaleCardIsDrawnOldNeverAsFresh() {
        let fresh = AdminLiveCard.summary(queue, role: "admin", stale: false, now: now, english: false)
        let old = AdminLiveCard.summary(queue, role: "admin", stale: true, now: now, english: false)
        XCTAssertFalse(fresh.isOld); XCTAssertTrue(old.isOld)
        XCTAssertEqual(old.footnote, "قد لا تكون الأرقام محدّثة"); XCTAssertEqual(old.tone, .muted)
        XCTAssertEqual(AdminLiveCard.summary(queue, role: "admin", stale: true, now: now, english: true).footnote, "Numbers may be out of date")
    }

    func testTheCompactIslandIsOneSymbolAndOneValueNoWords() throws {
        for s in [queue, carried(), AdminLiveBuild.clear(role: "admin")!] {
            let sum = AdminLiveCard.summary(s, role: "admin", stale: false, now: now, english: false)
            XCTAssertLessThanOrEqual(sum.compactValue.count, 3, "a few characters, never a word")
            XCTAssertFalse(sum.compactValue.unicodeScalars.contains { (0x0600...0x06FF).contains($0.value) })
        }
    }

    func testTheColourWarmsWithTheWait() {
        func heat(_ level: Int) -> LiveHeat {
            var s = queue; s.level = level
            return AdminLiveCard.summary(s, role: "admin", stale: false, now: now, english: false).progress.heat
        }
        XCTAssertEqual(heat(0), .calm); XCTAssertEqual(heat(1), .warm); XCTAssertEqual(heat(2), .hot)
    }

    /// PRIVACY: every string the card can put on the Lock Screen, island, Always-On or watch, in both languages, for every state.
    /// Words and counts only: no name, phone, address, order text or amount.
    func testEveryLockScreenStringIsAWordOrACount() throws {
        var states: [AdminLiveState] = [queue, carried(), AdminLiveBuild.clear(role: "admin")!, AdminLiveBuild.clear(role: "partner")!,
                                        AdminLiveBuild.plan(pending: 12, support: nil, role: "partner", since: now.addingTimeInterval(-3000), now: now)!]
        var hot = queue; hot.level = 2; hot.others = 2; states.append(hot)
        var onlyLink = carried(); onlyLink.pending = 0; onlyLink.support = 0; states.append(onlyLink)
        var seen = Set<String>()
        for s in states {
            for role in ["admin", "partner"] {
                for english in [false, true] {
                    for stale in [false, true] {
                        let sum = AdminLiveCard.summary(s, role: role, stale: stale, now: now, english: english)
                        for text in [sum.hero, sum.title, sum.footnote, sum.compactValue, sum.chip, sum.stateWord].compactMap({ $0 }) where !text.isEmpty { seen.insert(text) }
                    }
                }
            }
        }
        for text in [AdminLiveWords.hide(english: false), AdminLiveWords.hide(english: true), AdminLiveWords.claim(english: false), AdminLiveWords.claim(english: true),
                     AdminLiveWords.openLink(english: false), AdminLiveWords.openLink(english: true), "أقدم انتظار", "متوقف منذ"] { seen.insert(text) }
        XCTAssertGreaterThan(seen.count, 20)
        let letters = try NSRegularExpression(pattern: #"^[\p{Arabic}\p{M}A-Za-z0-9 ·+!/%:«»\-]+$"#)
        let money = ["د.ك", "KWD", "KD", "$", "﷼", "دينار", "@"]
        for text in seen {
            XCTAssertNotNil(letters.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)), "unexpected character in «\(text)»")
            for m in money { XCTAssertFalse(text.contains(m), "money in «\(text)»") }
            // A count has at most three digits; a longer run would be a phone, an id or an amount.
            XCTAssertNil(text.range(of: #"[0-9]{4,}"#, options: .regularExpression), "long number in «\(text)»")
        }
        print("LOCKSCREEN-STRINGS", seen.sorted().joined(separator: " | "))
    }

    func testTheCardOffersNoPayAction() {
        // The only actions are claim (a conversation), hide, and open the WhatsApp page. Nothing is offered for a payment.
        XCTAssertTrue(AdminLiveCard.offersClaim(queue, role: "admin"))
        XCTAssertFalse(AdminLiveCard.offersClaim(queue, role: "admin", stale: true), "refresh before claiming a conversation")
        XCTAssertFalse(AdminLiveCard.offersClaim(queue, role: "partner"))
        XCTAssertFalse(AdminLiveCard.offersClaim(carried(), role: "admin"), "the link card has no claim button")
        XCTAssertEqual(AdminLiveCard.destination(carried()), "whatsapp-support")
        XCTAssertEqual(AdminLiveCard.destination(AdminLiveBuild.plan(pending: 5, support: 1, role: "admin")!), "orders")
        XCTAssertFalse(AdminLiveCard.offersHide(AdminLiveBuild.clear(role: "admin")!))
        XCTAssertTrue(AdminShared.allowed.isSuperset(of: ["orders", "whatsapp-support"]))
    }

    func testTheKindsAreStaticLabelsTheMetricsAccept() {
        var m = LiveMetrics()
        for k in AdminLiveMoment.kinds { XCTAssertTrue(m.record(.shown, kind: k, allowed: AdminLiveMoment.kinds)) }
        XCTAssertFalse(m.record(.shown, kind: "queue-1234", allowed: AdminLiveMoment.kinds))
        XCTAssertEqual(m.export().kinds.map(\.kind), ["bridge", "queue"])
    }

    func testMainSwitchOffShowsNothingAndTellsTheServerEveryKind() {
        let queue = AdminLiveBuild.plan(pending: 2, support: 1, role: "admin")
        var settings = LiveCalmSettings()
        settings.setCard("bridge", on: false)
        settings.allOff = true
        XCTAssertNil(AdminLiveBuild.resolve(queue: queue, carried: nil, role: "admin", hide: LiveHideMemory(), settings: settings))
        XCTAssertEqual(AdminLiveBuild.serverOff(settings), AdminLiveMoment.kinds)
        // It stays off after a relaunch, and switching on brings back the choices underneath.
        let data = try! JSONEncoder().encode(settings)
        var loaded = try! JSONDecoder().decode(LiveCalmSettings.self, from: data)
        XCTAssertTrue(loaded.allOff)
        loaded.allOff = false
        XCTAssertEqual(AdminLiveBuild.serverOff(loaded), ["bridge"])
    }

    func testEveryKindOffBecomesTheMainSwitchOff() {
        var settings = LiveCalmSettings()
        settings.setCard("queue", on: false)
        let partner = AdminLiveBuild.normalised(settings, kinds: ["queue"])
        XCTAssertTrue(partner.allOff)
        XCTAssertTrue(partner.disabledCards.isEmpty)
        XCTAssertFalse(AdminLiveBuild.normalised(settings, kinds: ["bridge", "queue"]).allOff)
    }
}
