import WidgetKit
import SwiftUI
#if canImport(ActivityKit)
import ActivityKit

// MARK: - Live Activity: what is waiting for a person (Lock Screen + Dynamic Island)
//
// Drawn from `AdminLiveState` only: two counts (site orders waiting for payment, WhatsApp conversations that need a person).
// No name, number, phone or amount ever reaches the Lock Screen. Colours are the app's own green, mint and amber (AdminPalette);
// no logo is drawn. Digits are Latin; Arabic, RTL.

@available(iOS 16.2, *)
struct AdminLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AdminLiveAttributes.self) { context in
            AdminLockScreen(state: context.state, stale: context.isStale)
                .activityBackgroundTint(AdminLiveInk.ground)
                .activitySystemActionForegroundColor(AdminPalette.mint)
                .widgetURL(AdminShared.url(AdminLiveLink.destination(context.state)))
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: s.phase == "clear" ? "checkmark.circle.fill" : "tray.full.fill")
                        .font(.title2).foregroundStyle(AdminPalette.mint).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(verbatim: String(s.total)).font(.system(.title2, design: .rounded).weight(.heavy).monospacedDigit())
                        .foregroundStyle(AdminPalette.amber).padding(.trailing, 4)
                        .environment(\.layoutDirection, .leftToRight)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(AdminLiveText.headline(s)).font(.headline).lineLimit(1).minimumScaleFactor(0.8)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    AdminCounts(state: s, compact: true).environment(\.layoutDirection, .rightToLeft)
                }
            } compactLeading: {
                Image(systemName: s.phase == "clear" ? "checkmark.circle.fill" : "tray.full.fill").foregroundStyle(AdminPalette.mint)
            } compactTrailing: {
                Text(verbatim: String(s.total)).font(.system(.caption, design: .rounded).weight(.bold).monospacedDigit())
                    .foregroundStyle(AdminPalette.amber).environment(\.layoutDirection, .leftToRight)
            } minimal: {
                Text(verbatim: String(s.total)).font(.system(.caption2, design: .rounded).weight(.bold).monospacedDigit())
                    .foregroundStyle(AdminPalette.amber).environment(\.layoutDirection, .leftToRight)
            }
            .keylineTint(AdminPalette.mint)
            .widgetURL(AdminShared.url(AdminLiveLink.destination(s)))
        }
    }
}

/// The app's own deep green ground (the shell's, darker than the widget gradient's top), used as the Lock Screen tint.
enum AdminLiveInk {
    static let ground = Color(red: 0.059, green: 0.157, blue: 0.11)
}

enum AdminLiveLink {
    /// A tap opens the larger queue; both are destinations the page announces (`AdminShared.allowed`).
    static func destination(_ s: AdminLiveState) -> String {
        if let support = s.support, support > s.pending { return "whatsapp-support" }
        return "orders"
    }
}

/// Arabic words, Latin digits (numbers go through String, never a localized formatter).
enum AdminLiveText {
    static func headline(_ s: AdminLiveState) -> String {
        if s.phase == "clear" { return "لا شيء بانتظارك الآن" }
        switch s.total {
        case 1: return "شيء واحد بانتظارك"
        case 2: return "شيئان بانتظارك"
        case 3...10: return "\(s.total) أشياء بانتظارك"
        default: return "\(s.total) شيئًا بانتظارك"
        }
    }
}

@available(iOS 16.2, *)
private struct AdminCounts: View {
    let state: AdminLiveState
    var compact = false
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
                Image(systemName: symbol).foregroundStyle(AdminPalette.mint).font(compact ? .footnote : .body)
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: String(count))
                        .font(.system(compact ? .headline : .title2, design: .rounded).weight(.heavy).monospacedDigit())
                        .foregroundStyle(count > 0 ? AdminPalette.amber : .white.opacity(0.8))
                        .environment(\.layoutDirection, .leftToRight)
                    Text(label).font(.caption2.weight(.medium)).foregroundStyle(.white.opacity(0.85)).lineLimit(2).minimumScaleFactor(0.8)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10).padding(.vertical, compact ? 6 : 8)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white.opacity(0.1)))
        }
        .frame(maxWidth: .infinity)
    }
}

@available(iOS 16.2, *)
private struct AdminLockScreen: View {
    let state: AdminLiveState
    let stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("بانتظار قرارك", systemImage: state.phase == "clear" ? "checkmark.circle.fill" : "tray.full.fill")
                .font(.system(.footnote, design: .rounded).weight(.bold)).foregroundStyle(AdminPalette.mint)
            Text(AdminLiveText.headline(state))
                .font(.system(.title3, design: .rounded).weight(.bold)).foregroundStyle(.white).lineLimit(2).minimumScaleFactor(0.8)
            AdminCounts(state: state)
            if stale {
                Text("قد لا تكون الأرقام محدّثة. افتح التطبيق لتحديثها.").font(.caption2).foregroundStyle(.white.opacity(0.75)).lineLimit(2)
            }
        }
        .padding(16)
        .environment(\.layoutDirection, .rightToLeft)
    }
}
#endif
