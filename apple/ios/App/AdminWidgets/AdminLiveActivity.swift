import WidgetKit
import SwiftUI
#if canImport(ActivityKit)
import ActivityKit
import AppIntents

// MARK: - Live Activity: what is waiting for a person (Lock Screen, Dynamic Island, Apple Watch Smart Stack)
//
// Drawn from `AdminLiveState` only. No name, number, phone or amount ever reaches the Lock Screen. Colours are the app's
// own mint and amber (AdminPalette) plus the system red for a long wait; no logo is drawn. Arabic, RTL, Latin digits.

@available(iOS 16.2, *)
struct AdminLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AdminLiveAttributes.self) { context in
            let s = context.state
            let stale = context.isStale
            LiveFamily {
                AdminSmall(state: s, stale: stale)
            } full: {
                AdminLockScreen(role: context.attributes.identity.role, state: s, stale: stale)
            }
            .activityBackgroundTint(AdminLiveInk.ground)
            .activitySystemActionForegroundColor(AdminPalette.mint)
            .widgetURL(AdminShared.url(AdminLiveLink.destination(s)))
        } dynamicIsland: { context in
            let s = context.state
            let stale = context.isStale
            let spoken = AdminLiveText.spoken(s, stale: stale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Link(destination: AdminShared.url("orders")) {
                        AdminGlyph(state: s, stale: stale).font(.title2).padding(.leading, 4)
                    }
                    .accessibilityLabel(Text(verbatim: "افتح طلبات الموقع"))
                    .liveDirection(english: false)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Link(destination: AdminShared.url(AdminLiveLink.destination(s))) {
                        AdminTotal(state: s, stale: stale, font: .system(.title2, design: .rounded).weight(.heavy)).padding(.trailing, 4)
                    }
                    .accessibilityLabel(Text(verbatim: spoken))
                    .liveDirection(english: false)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(verbatim: stale ? AdminLiveText.stale : AdminLiveText.headline(s))
                        .font(.headline).lineLimit(1).minimumScaleFactor(0.7).liveTypeCap().liveDirection(english: false)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 6) {
                        AdminCounts(state: s, compact: true)
                        AdminFooter(role: context.attributes.identity.role, state: s)
                    }
                    .liveTypeCap().liveDirection(english: false)
                }
            } compactLeading: {
                AdminGlyph(state: s, stale: stale).accessibilityLabel(Text(verbatim: spoken))
            } compactTrailing: {
                AdminTotal(state: s, stale: stale, font: .system(.caption, design: .rounded).weight(.bold))
            } minimal: {
                AdminTotal(state: s, stale: stale, font: .system(.caption2, design: .rounded).weight(.bold))
                    .accessibilityLabel(Text(verbatim: spoken))
            }
            .keylineTint(AdminPalette.mint)
            .widgetURL(AdminShared.url(AdminLiveLink.destination(s)))
        }
        .liveSmallFamily()
    }
}

/// The app's own deep green ground (the shell's, darker than the widget gradient's top), used as the Lock Screen tint.
enum AdminLiveInk {
    static let ground = Color(red: 0.059, green: 0.157, blue: 0.11)

    /// The longer the oldest item waits, the warmer: mint, amber, red.
    static func wait(_ level: Int?) -> Color {
        switch level ?? 0 {
        case 2...: return Color(red: 0.941, green: 0.639, blue: 0.616)  // DESIGN.md danger-on-dark #f0a39d
        case 1: return AdminPalette.amber
        default: return AdminPalette.mint
        }
    }
}

enum AdminLiveLink {
    /// A tap opens the larger queue; both are destinations the page announces (`AdminShared.allowed`).
    static func destination(_ s: AdminLiveState) -> String {
        if let support = s.support, support > s.pending { return "whatsapp-support" }
        return "orders"
    }
}

/// Tray while something waits, a tick when nothing does, a clock-with-question when the numbers may be old.
@available(iOS 16.2, *)
private struct AdminGlyph: View {
    let state: AdminLiveState
    let stale: Bool
    @Environment(\.isLuminanceReduced) private var dim

    var body: some View {
        Image(systemName: stale ? "clock.badge.questionmark" : state.phase == "clear" ? "checkmark.circle.fill" : "tray.full.fill")
            .foregroundStyle(LiveDim.color(stale ? .gray : AdminLiveInk.wait(state.level), dim))
    }
}

@available(iOS 16.2, *)
private struct AdminTotal: View {
    let state: AdminLiveState
    let stale: Bool
    let font: Font
    @Environment(\.isLuminanceReduced) private var dim

    var body: some View {
        Text(verbatim: String(state.total))
            .font(font).liveNumeric()
            .foregroundStyle(LiveDim.color(stale ? .gray : AdminPalette.amber, dim))
            .environment(\.layoutDirection, .leftToRight)
    }
}

/// «منذ 12 دقيقة», counting on its own between updates.
@available(iOS 16.2, *)
private struct AdminAge: View {
    let since: Date
    let level: Int?
    @Environment(\.isLuminanceReduced) private var dim

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "clock")
            Text(verbatim: "أقدم انتظار")
            Text(since, style: .relative).monospacedDigit()
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(LiveDim.color(AdminLiveInk.wait(level), dim))
        .lineLimit(1).minimumScaleFactor(0.7)
    }
}

/// The day's count (manager) and the claim button (manager, while a conversation waits).
@available(iOS 16.2, *)
private struct AdminFooter: View {
    let role: String
    let state: AdminLiveState

    var body: some View {
        HStack(spacing: 8) {
            if let since = state.since, state.phase != "clear" { AdminAge(since: since, level: state.level) }
            Spacer(minLength: 0)
            if role == "admin", state.phase != "clear", (state.support ?? 0) > 0, #available(iOS 17.0, *) {
                Button(intent: ClaimAdminConversationIntent()) {
                    Label("استلمت المحادثة", systemImage: "hand.raised.fill").font(.caption.weight(.bold)).lineLimit(1)
                }
                .tint(AdminPalette.mint)
                .buttonStyle(.bordered)
                .controlSize(.small)
            } else if let today = state.today, state.phase != "clear" {
                Text(verbatim: "طلبات اليوم: \(today)")
                    .font(.caption.weight(.medium)).foregroundStyle(.white.opacity(0.85)).liveNumeric().lineLimit(1)
                    .privacySensitive()
            }
        }
    }
}

@available(iOS 16.2, *)
private struct AdminCounts: View {
    let state: AdminLiveState
    var compact = false
    @Environment(\.isLuminanceReduced) private var dim
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: compact ? 10 : 12) {
            tile(count: state.pending, label: "طلبات تنتظر الدفع", symbol: "cart.badge.questionmark", destination: "orders")
            if let support = state.support {
                tile(count: support, label: "محادثات تحتاج موظفًا", symbol: "bubble.left.and.bubble.right.fill", destination: "whatsapp-support")
            }
        }
    }

    private func tile(count: Int, label: String, symbol: String, destination: String) -> some View {
        Link(destination: AdminShared.url(destination)) {
            HStack(spacing: 8) {
                Image(systemName: symbol).foregroundStyle(LiveDim.color(AdminPalette.mint, dim)).font(compact ? .footnote : .body)
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: String(count))
                        .font(.system(compact ? .headline : .title3, design: .rounded).weight(.heavy)).liveNumeric()
                        .foregroundStyle(LiveDim.color(count > 0 ? AdminPalette.amber : .white.opacity(0.8), dim))
                        .environment(\.layoutDirection, .leftToRight)
                    if !typeSize.isAccessibilitySize {
                        Text(label).font(.caption2.weight(.medium)).foregroundStyle(.white.opacity(0.85)).lineLimit(1).minimumScaleFactor(0.7)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10).padding(.vertical, compact ? 4 : 5)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white.opacity(dim ? 0.04 : 0.1)))
        }
        .accessibilityLabel(Text(verbatim: "\(label): \(count)"))
        .frame(maxWidth: .infinity)
    }
}

@available(iOS 16.2, *)
private struct AdminLockScreen: View {
    let role: String
    let state: AdminLiveState
    let stale: Bool
    @Environment(\.isLuminanceReduced) private var dim

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                AdminGlyph(state: state, stale: stale)
                Text(verbatim: AdminLiveText.headline(state))
                    .font(.system(.headline, design: .rounded).weight(.bold)).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
            }
            .liveSpoken(AdminLiveText.spoken(state, stale: stale))
            if state.phase != "clear" {
                AdminCounts(state: state)
                AdminFooter(role: role, state: state)
            }
            if stale {
                Text(verbatim: AdminLiveText.stale + "، افتح التطبيق.").font(.caption2).foregroundStyle(.white.opacity(0.75)).lineLimit(1)
            }
        }
        .padding(12)
        .liveTypeCap()
        .liveDirection(english: false)
    }
}

/// Apple Watch Smart Stack and CarPlay: the total, what it is, and how long.
@available(iOS 16.2, *)
private struct AdminSmall: View {
    let state: AdminLiveState
    let stale: Bool

    var body: some View {
        HStack(spacing: 8) {
            AdminTotal(state: state, stale: stale, font: .system(.title, design: .rounded).weight(.heavy))
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: stale ? AdminLiveText.stale : AdminLiveText.headline(state))
                    .font(.caption.weight(.bold)).foregroundStyle(.white).lineLimit(2).minimumScaleFactor(0.7)
                if let since = state.since, state.phase != "clear" { AdminAge(since: since, level: state.level) }
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .liveSpoken(AdminLiveText.spoken(state, stale: stale))
        .liveTypeCap()
        .liveDirection(english: false)
    }
}
#endif
