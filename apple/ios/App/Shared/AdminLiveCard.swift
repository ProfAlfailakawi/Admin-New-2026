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

/// The app's own colours (DESIGN.md: the shell's mint and amber on its deep green ground, danger-on-dark #f0a39d). No logo.
enum AdminLiveTheme {
    static let ground = Color(red: 0.059, green: 0.157, blue: 0.11)
    static let danger = Color(red: 0.941, green: 0.639, blue: 0.616)

    /// «بلاطتان بأرقام كبيرة ولون يسخن مع طول الانتظار»: the kit's heat tiles. The symbol is a system symbol, never the app's mark.
    static func theme(for kind: String) -> LiveTheme {
        LiveTheme(accent: AdminPalette.mint, symbol: kind == AdminLiveMoment.bridge ? "qrcode.viewfinder" : "tray.full.fill",
                  progress: .heatTiles, warm: AdminPalette.amber, hot: danger, done: AdminPalette.mint)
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
                return AdminLiveWords.pick(english, "طلبات \(s.pending) · محادثات \(support)", "Orders \(s.pending) · Chats \(support)")
            }()
            out = LivePatternSummary(pattern: .queue, hero: "\(s.total)", title: AdminLiveWords.pick(english, "بانتظارك", "Waiting for you"),
                                     footnote: counts ?? AdminLiveWords.pick(english, "طلبات تنتظر الدفع", "Orders waiting for payment"),
                                     compactValue: "\(s.total)", tone: heat.tone, progress: LiveProgressData(heat: heat),
                                     stateWord: heat == .hot ? AdminLiveWords.pick(english, "عاجل", "Urgent")
                                         : (heat == .warm ? AdminLiveWords.pick(english, "يطول انتظاره", "Waiting longer") : nil))
        }
        out.chip = AdminLiveWords.chip(s.others, english: english)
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
    static func offersClaim(_ s: AdminLiveState, role: String) -> Bool {
        role == "admin" && s.phase != "clear" && s.kind == AdminLiveMoment.queue && (s.support ?? 0) > 0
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

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: symbol)
            Text(verbatim: title).lineLimit(1)
        }
        .font(.system(size: 12, weight: .bold))
        .foregroundStyle(prominent ? AdminLiveTheme.ground : Color.white.opacity(0.9))
        .padding(.horizontal, 10).padding(.vertical, 5)
        .background(Capsule().fill(prominent ? AdminPalette.mint.opacity(dim ? 0.65 : 1) : Color.white.opacity(dim ? 0.06 : 0.14)))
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
        HStack(spacing: 8) {
            age
            Spacer(minLength: 0)
            actions
        }
    }
}
