// The Admin Live Activity's screenshot gallery (charter 4.7): every state of the card on every surface, Arabic and English,
// rendered by the app's own card code (`AdminLiveCard`, `AdminLiveTheme`) and the kit's views with SwiftUI `ImageRenderer` on the Mac.
// The catalog is code and is committed; the pictures are not. Make them with (through the machine gate):
//   LIVE_GALLERY_DIR=<scratch folder> ~/.appstoreconnect/rel/heavy.sh swift test --package-path apple/NativeTests --filter AdminLiveGalleryTests
// It writes `<state>/<surface>-<light|dark>-<ar|en>.png` (2x), `<surface>-light-<ar|en>-<ax1|ax3>.png` and one `index.html`, and nothing
// else outside that folder. The widget forces the card dark on its own deep green ground, so «light» and «dark» differ only where the
// kit draws the stand; they are both written so the sheet has the same shape as the kit's.
import SwiftUI
import XCTest
import ImageIO
import UniformTypeIdentifiers
@testable import AdminLogic

struct AdminGalleryEntry {
    var id: String
    var state: AdminLiveState
    var role = "admin"
    var stale = false
}

enum AdminGalleryCatalog {
    static let now = Date(timeIntervalSince1970: 1_800_000_000)
    private static func at(_ s: TimeInterval) -> Date { now.addingTimeInterval(s) }
    private static func queue(_ pending: Int, _ support: Int?, role: String = "admin", waited: TimeInterval, today: Int? = 7) -> AdminLiveState {
        AdminLiveBuild.plan(pending: pending, support: support, role: role, since: at(-waited), today: today, now: now)!
    }
    private static func link(level: Int, others: Int?, pending: Int = 0, support: Int = 0) -> AdminLiveState {
        var s = AdminLiveState(pending: pending, support: support, phase: "queue", since: at(-Double(level) * 15 * 60 - 120), level: level, today: 7)
        s.moment = AdminLiveMoment.bridge; s.event = "b1a2b3c4d5e6"; s.others = others
        return s
    }

    static var entries: [AdminGalleryEntry] {
        [
            .init(id: "queue-calm", state: queue(2, 1, waited: 120)),
            .init(id: "queue-warm", state: queue(3, 2, waited: 14 * 60)),
            .init(id: "queue-hot", state: queue(9, 4, waited: 47 * 60)),
            .init(id: "queue-conversations-only", state: queue(0, 3, waited: 5 * 60)),
            .init(id: "queue-partner", state: queue(4, nil, role: "partner", waited: 12 * 60, today: nil), role: "partner"),
            .init(id: "queue-stale", state: queue(3, 2, waited: 14 * 60), stale: true),
            .init(id: "queue-clear", state: AdminLiveBuild.clear(role: "admin")!),
            .init(id: "bridge-new", state: link(level: 1, others: nil)),
            .init(id: "bridge-hot", state: link(level: 2, others: nil)),
            .init(id: "bridge-with-queue-behind", state: link(level: 1, others: 1, pending: 3, support: 2)),
            .init(id: "bridge-stale", state: link(level: 1, others: 1, pending: 3, support: 2), stale: true),
        ]
    }
}

enum AdminGalleryChrome {
    static let accessibilitySizes: [(name: String, size: DynamicTypeSize)] = [("ax1", .accessibility1), ("ax3", .accessibility3)]
    static let accessibilitySurfaces: [LiveSurface] = [.lockScreen, .expanded, .small, .stand]

    /// What the widget declares: the app's ground behind the Lock Screen card and the stand; black for the island and Always-On.
    static func background(_ surface: LiveSurface) -> Color {
        switch surface {
        case .lockScreen, .stand: return AdminLiveTheme.ground
        case .small: return Color(white: 0.09)
        case .expanded, .compact, .minimal, .alwaysOn: return .black
        }
    }

    /// Looks only: the widget wraps these in `Button(intent:)` and `Link`; the age is a live timer there.
    @MainActor static func accessory(_ s: AdminLiveState, role: String, stale: Bool = false, english: Bool) -> some View {
        AdminLiveAccessory {
            if let since = s.since, s.phase != "clear", !stale {
                let minutes = max(1, Int(AdminGalleryCatalog.now.timeIntervalSince(since) / 60))
                HStack(spacing: 4) {
                    Image(systemName: "clock")
                    Text(verbatim: AdminLiveWords.pick(english, (s.kind == AdminLiveMoment.bridge ? "متوقف منذ " : "أقدم انتظار ") + "\(minutes) د",
                                                       (s.kind == AdminLiveMoment.bridge ? "Down for " : "Oldest ") + "\(minutes) min"))
                }
                .font(.system(size: 11, weight: .semibold)).foregroundStyle(AdminPalette.mint).lineLimit(1)
            }
        } actions: {
            if AdminLiveCard.offersClaim(s, role: role, stale: stale) {
                AdminLiveButtonLook(title: AdminLiveWords.claim(english: english), symbol: "hand.raised.fill", prominent: true)
            } else if s.kind == AdminLiveMoment.bridge, s.phase != "clear" {
                AdminLiveButtonLook(title: AdminLiveWords.openLink(english: english), symbol: "qrcode.viewfinder", prominent: true)
            }
            if AdminLiveCard.offersHide(s) { AdminLiveButtonLook(title: AdminLiveWords.hide(english: english), symbol: "eye.slash") }
        }
    }

    @MainActor
    static func card(_ e: AdminGalleryEntry, surface: LiveSurface, english: Bool) -> AnyView {
        let summary = AdminLiveCard.summary(e.state, role: e.role, stale: e.stale, now: AdminGalleryCatalog.now, english: english)
        let theme = AdminLiveTheme.theme(for: e.state.kind)
        return AnyView(LivePatternView(summary: summary, theme: theme, surface: surface, english: english) {
            accessory(e.state, role: e.role, stale: e.stale, english: english)
        })
    }

    @MainActor
    static func framed(_ card: AnyView, surface: LiveSurface, english: Bool, scheme: ColorScheme, typeSize: DynamicTypeSize = .large) -> AnyView {
        let size = surface.designSize
        // iOS gives a Lock Screen activity up to 160 pt, so the Lock Screen and Always-On are drawn at that, not at the kit's 120 pt
        // floor (where the kit drops the title and the footnote first, which the ax rows below also show).
        let height: CGFloat = [.lockScreen, .alwaysOn].contains(surface) ? 160 : (typeSize.isAccessibilitySize && surface == .expanded ? 160 : size.height)
        return AnyView(card
            // The widget puts its own dark scheme inside; the stand and the others follow what the gallery sets.
            .environment(\.colorScheme, .dark)
            .frame(width: size.width, height: height)
            .background(background(surface))
            .liveCardLanguage(english: english)
            .environment(\.colorScheme, surface == .stand ? scheme : .dark)
            .environment(\.dynamicTypeSize, typeSize))
    }
}

final class AdminLiveGalleryTests: XCTestCase {
    @MainActor
    private static func png(_ view: some View, scale: CGFloat = 2) -> Data? {
        let renderer = ImageRenderer(content: view)
        renderer.scale = scale
        guard let image = renderer.cgImage else { return nil }
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, nil)
        return CGImageDestinationFinalize(dest) ? data as Data : nil
    }

    @MainActor
    func testWriteTheWholeGallery() throws {
        guard let path = ProcessInfo.processInfo.environment["LIVE_GALLERY_DIR"], !path.isEmpty else {
            throw XCTSkip("Set LIVE_GALLERY_DIR to a scratch folder to write the gallery.")
        }
        let dir = URL(fileURLWithPath: path, isDirectory: true)
        var html = "<!doctype html><meta charset=utf-8><title>Admin Live Activity gallery</title><style>body{font:13px system-ui;margin:16px;background:#777}h2{margin:24px 0 4px}table{border-collapse:collapse}td,th{padding:4px;vertical-align:top}img{display:block;max-width:420px}</style><h1>Admin Live Activity gallery</h1>"
        var count = 0
        for e in AdminGalleryCatalog.entries {
            let folder = dir.appendingPathComponent(e.id)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            html += "<h2>\(e.id)</h2><table><tr><th>surface</th><th>light ar</th><th>light en</th><th>dark ar</th><th>dark en</th></tr>"
            for surface in LiveSurface.allCases {
                html += "<tr><th>\(surface.rawValue)</th>"
                for scheme in [ColorScheme.light, .dark] {
                    for english in [false, true] {
                        let name = "\(surface.rawValue)-\(scheme == .dark ? "dark" : "light")-\(english ? "en" : "ar").png"
                        let view = AdminGalleryChrome.framed(AdminGalleryChrome.card(e, surface: surface, english: english), surface: surface, english: english, scheme: scheme)
                        let data = try XCTUnwrap(Self.png(view))
                        try data.write(to: folder.appendingPathComponent(name))
                        html += "<td><img src=\"\(e.id)/\(name)\"></td>"
                        count += 1
                    }
                }
                html += "</tr>"
            }
            for (name, size) in AdminGalleryChrome.accessibilitySizes {
                for surface in AdminGalleryChrome.accessibilitySurfaces {
                    html += "<tr><th>\(surface.rawValue) \(name)</th>"
                    for english in [false, true] {
                        let file = "\(surface.rawValue)-light-\(english ? "en" : "ar")-\(name).png"
                        let view = AdminGalleryChrome.framed(AdminGalleryChrome.card(e, surface: surface, english: english), surface: surface, english: english, scheme: .light, typeSize: size)
                        try XCTUnwrap(Self.png(view)).write(to: folder.appendingPathComponent(file))
                        html += "<td><img src=\"\(e.id)/\(file)\"></td>"
                        count += 1
                    }
                    html += "</tr>"
                }
            }
            html += "</table>"
        }
        try html.write(to: dir.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
        let perEntry = LiveSurface.allCases.count * 4 + AdminGalleryChrome.accessibilitySizes.count * AdminGalleryChrome.accessibilitySurfaces.count * 2
        XCTAssertEqual(count, AdminGalleryCatalog.entries.count * perEntry)
    }

    /// Every state renders on every surface in both languages, is not blank, and the two languages differ where there is text.
    @MainActor
    func testEveryStateRendersOnEverySurfaceInArabicAndEnglish() throws {
        for e in AdminGalleryCatalog.entries {
            for surface in LiveSurface.allCases {
                var seen: [Bool: Data] = [:]
                for english in [false, true] {
                    let view = AdminGalleryChrome.framed(AdminGalleryChrome.card(e, surface: surface, english: english), surface: surface, english: english, scheme: .dark)
                    let data = try XCTUnwrap(Self.png(view, scale: 1), "\(e.id) \(surface) \(english)")
                    XCTAssertGreaterThan(data.count, 100)
                    XCTAssertEqual(Array(data.prefix(4)), [0x89, 0x50, 0x4E, 0x47])
                    seen[english] = data
                }
                if surface == .lockScreen || surface == .stand { XCTAssertNotEqual(seen[true], seen[false], "\(e.id) \(surface): Arabic and English look the same") }
            }
        }
    }

    func testTheCatalogCoversEveryMomentAndEveryStateTheCardHas() {
        let ids = AdminGalleryCatalog.entries.map(\.id)
        XCTAssertEqual(Set(ids).count, ids.count)
        let kinds = Set(AdminGalleryCatalog.entries.map(\.state.kind))
        XCTAssertEqual(kinds, AdminLiveMoment.kinds)
        XCTAssertTrue(AdminGalleryCatalog.entries.contains { $0.state.phase == "clear" })
        XCTAssertTrue(AdminGalleryCatalog.entries.contains { $0.stale })
        XCTAssertTrue(AdminGalleryCatalog.entries.contains { $0.role == "partner" })
        XCTAssertTrue(AdminGalleryCatalog.entries.contains { $0.state.others != nil })
        XCTAssertEqual(Set(AdminGalleryCatalog.entries.compactMap { $0.state.level }), [0, 1, 2])
    }
}
