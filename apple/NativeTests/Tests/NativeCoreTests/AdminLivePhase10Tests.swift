import SwiftUI
import XCTest
import ImageIO
import UniformTypeIdentifiers
@testable import AdminLogic

/// Phase 10 («الجمال») for the Admin card: a Ramadan colour touch on the queue card only, the duplicate count gone, the buttons never
/// cut, tinted looks, and NO celebration (the prompt names no Admin ending). Pure code and Mac renders; nothing here ran on a device.
final class AdminLivePhase10Tests: XCTestCase {
    private let ramadan = Date(timeIntervalSince1970: 1_803_114_000)   // 2027-02-20T09:00:00Z, inside Ramadan 1448
    private let ordinary = Date(timeIntervalSince1970: 1_813_482_000)  // 2027-06-20T09:00:00Z
    private let utc = TimeZone(identifier: "UTC")!

    // MARK: seasons

    func testRamadanAddsOneSymbolToTheQueueCardAndChangesNothingElse() {
        let plain = AdminLiveTheme.theme(for: AdminLiveMoment.queue, now: ordinary, seasons: true)
        let ram = AdminLiveTheme.theme(for: AdminLiveMoment.queue, now: ramadan, seasons: true)
        XCTAssertNil(plain.season)
        XCTAssertEqual(ram.season?.symbol, "moon.stars.fill")
        var stripped = ram; stripped.season = nil
        XCTAssertEqual(stripped, plain, "accent, symbol, progress shape and heat colours are the app's own, season or not")
    }

    func testTheSwitchOffAndTheLinkCardNeverCarryASeason() {
        XCTAssertNil(AdminLiveTheme.theme(for: AdminLiveMoment.queue, now: ramadan, seasons: false).season)
        XCTAssertNil(AdminLiveTheme.theme(for: AdminLiveMoment.bridge, now: ramadan, seasons: true).season, "a fault card stays plain")
        XCTAssertTrue(AdminLiveFlags.seasonsEnabled, "the shipped default is on; the rollback is flipping this one line")
    }

    func testThisAppInjectsNoExamOrCompetitionDates() {
        // Admin holds no such dates, so only Ramadan can ever show; a day in term time is plain.
        let theme = AdminLiveTheme.theme(for: AdminLiveMoment.queue, now: ordinary, seasons: true)
        XCTAssertNil(theme.season)
        XCTAssertEqual(LiveSeasonCalendar.current(now: ordinary, windows: LiveSeasonWindows(), timeZone: utc), .none)
    }

    // MARK: no duplicate count

    func testTheFootnoteDoesNotWriteTheHeroNumberAgain() throws {
        let both = AdminLiveBuild.plan(pending: 3, support: 2, role: "admin", since: ordinary, today: nil, now: ordinary)!
        let s1 = AdminLiveCard.summary(both, role: "admin", stale: false, now: ordinary, english: false)
        XCTAssertEqual(s1.hero, "5"); XCTAssertEqual(s1.footnote, "طلبات 3 · محادثات 2", "a real split of two kinds stays")

        let chatsOnly = AdminLiveBuild.plan(pending: 0, support: 3, role: "admin", since: ordinary, today: nil, now: ordinary)!
        for english in [false, true] {
            let s = AdminLiveCard.summary(chatsOnly, role: "admin", stale: false, now: ordinary, english: english)
            XCTAssertEqual(s.hero, "3")
            XCTAssertFalse(try XCTUnwrap(s.footnote).contains("3"), "«3» above «محادثات 3» was the same count twice")
            XCTAssertFalse(try XCTUnwrap(s.footnote).contains("0"))
        }
        let ordersOnly = AdminLiveBuild.plan(pending: 4, support: 0, role: "admin", since: ordinary, today: nil, now: ordinary)!
        let s3 = AdminLiveCard.summary(ordersOnly, role: "admin", stale: false, now: ordinary, english: false)
        XCTAssertEqual(s3.footnote, "طلبات تنتظر الدفع")
        XCTAssertFalse(s3.spoken(english: false).contains("0"))
    }

    // MARK: no celebration, visual only

    func testNoAdminCardCelebrates() throws {
        // The prompt (4.4) lists «تم التوصيل / تم اختبارك / رجع يعمل / تم التسليم». The Admin card has none of them as a final state: the
        // closing «لا شيء بانتظارك الآن» is an all-clear and the link card ends without a final card. So nothing may start the moment.
        let here = URL(fileURLWithPath: #filePath)
        let root = here.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        for rel in ["ios/App/Shared/AdminLiveCard.swift", "ios/App/AdminWidgets/AdminLiveActivity.swift",
                    "ios/App/App/Screens/AdminLiveController.swift"] {
            let text = try String(contentsOf: root.appendingPathComponent(rel), encoding: .utf8)
            XCTAssertFalse(text.contains(".liveCelebration("), "\(rel) must not celebrate")
            XCTAssertFalse(text.contains("LiveCelebrationRequest"), "\(rel) must not celebrate")
            for audio in ["AVSpeech", "AVAudio", "AudioToolbox", "AudioServices"] { XCTAssertFalse(text.contains(audio), "\(rel) imports \(audio)") }
        }
        let clear = AdminLiveCard.summary(AdminLiveBuild.clear(role: "admin")!, role: "admin", stale: false, now: ordinary, english: false)
        XCTAssertEqual(clear.tone, .done)
        XCTAssertFalse(LiveCelebrationEnding.allCases.map { $0.word(english: false) }.contains(clear.title ?? ""))
    }

    // MARK: tinted looks and the buttons

    @MainActor
    func testTintedAndSeasonedCardsRenderOnEverySurface() throws {
        let queue = AdminLiveBuild.plan(pending: 3, support: 2, role: "admin", since: ramadan.addingTimeInterval(-840), today: 7, now: ramadan)!
        for surface in LiveSurface.allCases {
            for style in [LiveRenderStyle.fullColor, .accented, .vibrant] {
                let entry = AdminGalleryEntry(id: "x", state: queue)
                let summary = AdminLiveCard.summary(entry.state, role: "admin", stale: false, now: ramadan, english: false)
                let view = AdminGalleryChrome.framed(AnyView(LivePatternView(summary: summary, theme: AdminLiveTheme.theme(for: queue.kind, now: ramadan),
                                                                              surface: surface, english: false) {
                    AdminGalleryChrome.accessory(queue, role: "admin", english: false)
                }.liveRenderStyle(style)), surface: surface, english: false, scheme: .dark)
                let renderer = ImageRenderer(content: view)
                renderer.scale = 1
                XCTAssertNotNil(renderer.cgImage, "\(surface) \(style)")
            }
        }
    }

    /// Phase 10 gallery (charter 4.7): Ramadan and tinted frames next to the plain ones. LIVE_GALLERY_DIR as for the main gallery.
    @MainActor
    func testWritePhase10Gallery() throws {
        guard let path = ProcessInfo.processInfo.environment["LIVE_GALLERY_DIR"], !path.isEmpty else {
            throw XCTSkip("Set LIVE_GALLERY_DIR to a scratch folder to write the gallery.")
        }
        let folder = URL(fileURLWithPath: path, isDirectory: true).appendingPathComponent("phase10", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let queue = AdminLiveBuild.plan(pending: 3, support: 2, role: "admin", since: ramadan.addingTimeInterval(-840), today: 7, now: ramadan)!
        let cases: [(String, Date, LiveRenderStyle)] = [("plain", ordinary, .fullColor), ("ramadan", ramadan, .fullColor),
                                                        ("ramadan-accented", ramadan, .accented), ("ramadan-vibrant", ramadan, .vibrant)]
        for (name, date, style) in cases {
            for surface in [LiveSurface.lockScreen, .expanded, .small, .stand] {
                for english in [false, true] {
                    let summary = AdminLiveCard.summary(queue, role: "admin", stale: false, now: date, english: english)
                    let card = LivePatternView(summary: summary, theme: AdminLiveTheme.theme(for: queue.kind, now: date), surface: surface, english: english) {
                        AdminGalleryChrome.accessory(queue, role: "admin", english: english)
                    }.liveRenderStyle(style)
                    let view = AdminGalleryChrome.framed(AnyView(card), surface: surface, english: english, scheme: .dark)
                    let renderer = ImageRenderer(content: view)
                    renderer.scale = 2
                    let image = try XCTUnwrap(renderer.cgImage)
                    let data = NSMutableData()
                    let dest = try XCTUnwrap(CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil))
                    CGImageDestinationAddImage(dest, image, nil)
                    XCTAssertTrue(CGImageDestinationFinalize(dest))
                    try (data as Data).write(to: folder.appendingPathComponent("\(name)-\(surface.rawValue)-\(english ? "en" : "ar").png"))
                }
            }
        }
    }
}
