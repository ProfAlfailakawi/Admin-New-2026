import Foundation
import SwiftUI

// MARK: - What the Live Activity looks like (the app's identity on the kit's patterns)
//
// Pure SwiftUI + Foundation: no ActivityKit and no WidgetKit, so the same code is drawn by the widget extension and by the
// screenshot gallery (`AdminLiveGalleryTests`). The widget puts a real `Button(intent:)` around the button looks below.
//
// Privacy: everything on the Lock Screen is a count or a word. No name, phone, address, order text or amount, and nothing
// from a conversation. The full list of strings is in apple/LIVE_ACTIVITY.md.
// Payment: the queue follows «orders waiting for payment» as a number only. There is no pay, settle or refund control.

/// Phase 10 kill switches, one line each (a revert of this line is the rollback). The extension cannot read an app setting (there are
/// no App Groups), so these are compile-time. Seasons: Ramadan only (the kit computes it on the device); exam and competition windows are
/// never injected here because this app holds no such dates. Celebration: there is none. The prompt (4.4) names no Admin ending, and the
/// card's closing «لا شيء بانتظارك الآن» is an all-clear, not one of «تم التوصيل / تم اختبارك / رجع يعمل / تم التسليم»; the link card ends with
/// no final state at all. So no card here calls `liveCelebration` (a test keeps it that way) and nothing here is payment-adjacent.
enum AdminLiveFlags {
    static let seasonsEnabled = true
}

/// The app's own colours (DESIGN.md: the shell's mint and amber on its deep green ground, danger-on-dark #f0a39d). No logo.
enum AdminLiveTheme {
    static let ground = Color(red: 0.059, green: 0.157, blue: 0.11)
    static let danger = Color(red: 0.941, green: 0.639, blue: 0.616)

    /// «بلاطتان بأرقام كبيرة ولون يسخن مع طول الانتظار»: the kit's heat tiles. The symbol is a system symbol, never the app's mark.
    static func theme(for kind: String, now: Date = Date(), seasons: Bool = AdminLiveFlags.seasonsEnabled) -> LiveTheme {
        let base = LiveTheme(accent: AdminPalette.mint, symbol: kind == AdminLiveMoment.bridge ? "qrcode.viewfinder" : "tray.full.fill",
                             progress: .heatTiles, warm: AdminPalette.amber, hot: danger, done: AdminPalette.mint)
        // A colour touch on the queue card only: the link card is a fault and stays plain. Same accent, symbol, words and layout.
        return kind == AdminLiveMoment.queue ? LiveSeasonedTheme(base, now: now, enabled: seasons) : base
    }
}

/// The words of the card, Arabic (what ships: the Lock Screen is Arabic only, like the app) and English (the gallery and tests).
enum AdminLiveWords {
    static func pick(_ english: Bool, _ ar: String, _ en: String) -> String { english ? en : ar }
    static func stale(english: Bool) -> String { pick(english, "قد لا تكون الأرقام محدّثة", "Numbers may be out of date") }
    static func hide(english: Bool) -> String { pick(english, "إخفاء", "Hide") }
    static func claim(english: Bool) -> String { pick(english, "استلمت المحادثة", "I took the chat") }
    static func openLink(english: Bool) -> String { pick(english, "افتح الواتساب", "Open WhatsApp") }
    static func chip(_ others: Int?, english: Bool) -> String? {
        guard let others, others > 0 else { return nil }
        return english ? "+\(others) more" : "و\(others) غيرها"
    }
}

enum AdminLiveCard {
    /// The card as the kit's one summary: one hero, a title, a footnote, one value for the compact island.
    /// `stale`: the system says the content is old (rule 13: it is drawn old, never as current).
    static func summary(_ s: AdminLiveState, role: String, stale: Bool, now: Date, english: Bool) -> LivePatternSummary {
        var out: LivePatternSummary
        if s.phase == "clear" {
            out = LivePatternSummary(pattern: .queue, hero: AdminLiveWords.pick(english, "تم", "Clear"),
                                     title: AdminLiveWords.pick(english, "لا شيء بانتظارك الآن", "Nothing is waiting"), footnote: nil,
                                     compactValue: "", compactGlyph: "checkmark", tone: .done, progress: LiveProgressData(fraction: 1))
        } else if s.kind == AdminLiveMoment.bridge {
            let heat = LiveHeat(rawValue: max(1, min(2, s.level ?? 1))) ?? .warm
            out = LivePatternSummary(pattern: .queue, hero: AdminLiveWords.pick(english, "إعادة ربط", "Relink"),
                                     title: AdminLiveWords.pick(english, "واتساب", "WhatsApp"),
                                     footnote: AdminLiveWords.pick(english, "الرد الآلي متوقف", "Auto-replies are paused"),
                                     compactValue: "!", tone: heat.tone, progress: LiveProgressData(heat: heat),
                                     stateWord: heat == .hot ? AdminLiveWords.pick(english, "عاجل", "Urgent") : nil)
        } else {
            // The counts are the queue's; the colour is the server's `level` (the same bands as `AdminLiveBuild.level`).
            let heat = LiveHeat(rawValue: max(0, min(2, s.level ?? 0))) ?? .calm
            let counts: String? = {
                guard let support = s.support else { return nil }
                // The hero already says the total. A split is shown only when both kinds wait; with one kind the footnote says which,
                // in words, so the same number is not written twice (it was «3» above «محادثات 3»).
                if s.pending > 0 && support > 0 {
                    return AdminLiveWords.pick(english, "طلبات \(s.pending) · محادثات \(support)", "Orders \(s.pending) · Chats \(support)")
                }
                return support > 0 ? AdminLiveWords.pick(english, "محادثات تحتاج موظفًا", "Chats need a person") : nil
            }()
            out = LivePatternSummary(pattern: .queue, hero: "\(s.total)", title: AdminLiveWords.pick(english, "بانتظارك", "Waiting for you"),
                                     footnote: counts ?? AdminLiveWords.pick(english, "طلبات تنتظر الدفع", "Orders waiting for payment"),
                                     compactValue: "\(s.total)", tone: heat.tone, progress: LiveProgressData(heat: heat),
                                     stateWord: heat == .hot ? AdminLiveWords.pick(english, "عاجل", "Urgent")
                                         : (heat == .warm ? AdminLiveWords.pick(english, "يطول انتظاره", "Waiting longer") : nil))
        }
        out.chip = stale && s.phase != "clear" ? nil : AdminLiveWords.chip(s.others, english: english)
        if stale && s.phase != "clear" {
            out.isOld = true
            out.tone = .muted
            out.progress.active = false
            out.footnote = AdminLiveWords.stale(english: english)
            out.stateWord = nil
        }
        return out
    }

    /// Where a tap on the card goes (destinations the page announces, `AdminShared.allowed`).
    static func destination(_ s: AdminLiveState) -> String {
        if s.kind == AdminLiveMoment.bridge { return "whatsapp-support" }
        if let support = s.support, support > s.pending { return "whatsapp-support" }
        return "orders"
    }

    /// Whether the claim button shows: the admin's queue card while a conversation waits.
    static func offersClaim(_ s: AdminLiveState, role: String, stale: Bool = false) -> Bool {
        !stale && role == "admin" && s.phase != "clear" && s.kind == AdminLiveMoment.queue && (s.support ?? 0) > 0
    }

    /// Whether «إخفاء» shows: any card that is not already the closing «all clear» (that one leaves by itself).
    static func offersHide(_ s: AdminLiveState) -> Bool { s.phase != "clear" }
}

// MARK: - The small controls (looks only: the widget wraps them in `Button(intent:)` and `Link`)

struct AdminLiveButtonLook: View {
    let title: String
    let symbol: String
    var prominent = false
    @Environment(\.isLuminanceReduced) private var dim
    @Environment(\.liveRenderStyle) private var style
    /// Follows the person's text size up to the card's own cap, so a large size grows the button instead of clipping its words.
    @ScaledMetric(relativeTo: .caption) private var unit: CGFloat = 1

    var body: some View {
        let u = min(unit, 1.3)
        HStack(spacing: 4 * u) {
            Image(systemName: symbol)
            Text(verbatim: title).lineLimit(1).minimumScaleFactor(0.85)
        }
        .font(.system(size: 12 * u, weight: .bold))
        .foregroundStyle(prominent && style.isFullColor ? AdminLiveTheme.ground : Color.white.opacity(0.9))
        .padding(.horizontal, 10 * u).padding(.vertical, 5 * u)
        .background(Capsule().fill(prominent ? style.color(AdminPalette.mint, level: 0.35).opacity(dim ? 0.65 : 1) : Color.white.opacity(dim ? 0.06 : 0.14)))
        // A button never gives up its words to its neighbour: the wait gives way first (see `AdminLiveAccessory`).
        .fixedSize(horizontal: true, vertical: true)
    }
}

/// The accessory row of the card: the wait on the left (a live timer in the widget), the controls on the other side.
struct AdminLiveAccessory<Age: View, Actions: View>: View {
    let age: Age
    let actions: Actions

    init(@ViewBuilder age: () -> Age, @ViewBuilder actions: () -> Actions) {
        self.age = age()
        self.actions = actions()
    }

    var body: some View {
        // The wait is the least important part of the row: when the buttons and the wait do not fit side by side (a large text size,
        // a long timer), the wait goes and the buttons stay whole, never cut. If the buttons alone are too wide they stack.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                age
                Spacer(minLength: 0)
                actions
            }
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                actions
            }
            VStack(alignment: .trailing, spacing: 4) { actions }
        }
    }
}
