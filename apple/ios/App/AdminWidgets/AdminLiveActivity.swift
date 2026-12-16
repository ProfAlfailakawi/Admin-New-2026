import WidgetKit
import SwiftUI
#if canImport(ActivityKit)
import ActivityKit
import AppIntents

// MARK: - Live Activity: what is waiting for a person (Lock Screen, Dynamic Island, Apple Watch Smart Stack, Always-On)
//
// Drawn from `AdminLiveState` only, through the kit's one renderer (`LivePatternView`: one hero, a title, a footnote) in the app's
// own colours (`AdminLiveTheme`: mint and amber on the deep green ground, danger-on-dark for a long wait). No logo is drawn.
// Only counts and words reach the Lock Screen: no name, number, phone, address, order text or amount. Arabic, RTL, Latin digits.
// The buttons are «استلمت المحادثة» (a conversation, admin) and «إخفاء» (this event). Neither touches an order, a message or a payment.

@available(iOS 16.2, *)
struct AdminLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AdminLiveAttributes.self) { context in
            let s = context.state
            let role = context.attributes.identity.role
            // Phase 10: tinted and clear looks (best effort, unverified for a Live Activity): the reader maps the system's rendering mode.
            LiveRenderStyleReader {
                LiveFamily {
                    AdminSmall(state: s, role: role, stale: context.isStale)
                } full: {
                    AdminLockScreen(state: s, role: role, stale: context.isStale)
                }
            }
            .activityBackgroundTint(AdminLiveTheme.ground)
            .activitySystemActionForegroundColor(AdminPalette.mint)
            .widgetURL(AdminShared.url(AdminLiveCard.destination(s)))
        } dynamicIsland: { context in
            let s = context.state
            let role = context.attributes.identity.role
            let summary = AdminLiveCard.summary(s, role: role, stale: context.isStale, now: Date(), english: false)
            let theme = AdminLiveTheme.theme(for: s.kind)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) {
                    LiveRenderStyleReader {
                        LivePatternView(summary: summary, theme: theme, surface: .expanded, english: false) {
                            AdminLiveAccessoryRow(state: s, role: role, stale: context.isStale)
                        }
                        .liveCardLanguage(english: false)
                    }
                }
            } compactLeading: {
                LiveRenderStyleReader { LiveCompactLeading(summary: summary, theme: theme).liveCardLanguage(english: false) }
            } compactTrailing: {
                LiveRenderStyleReader { LiveCompactTrailing(summary: summary, theme: theme).liveCardLanguage(english: false) }
            } minimal: {
                LiveRenderStyleReader { LiveMinimal(summary: summary, theme: theme).liveCardLanguage(english: false) }
            }
            .keylineTint(AdminPalette.mint)
            .widgetURL(AdminShared.url(AdminLiveCard.destination(s)))
        }
        .liveSmallFamily()
    }
}

/// The wait, counting on its own between updates: «أقدم انتظار منذ 12 دقيقة» (queue) or «متوقف منذ …» (the link).
@available(iOS 16.2, *)
private struct AdminAge: View {
    let since: Date
    let label: String
    let level: Int?
    @Environment(\.isLuminanceReduced) private var dim
    @Environment(\.liveRenderStyle) private var style

    private var tint: Color {
        let c: Color
        switch level ?? 0 {
        case 2...: c = AdminLiveTheme.danger
        case 1: c = AdminPalette.amber
        default: c = AdminPalette.mint
        }
        return style.color(c, level: 0.8)
    }

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "clock")
            Text(verbatim: label)
            Text(since, style: .relative).monospacedDigit()
        }
        .font(.system(size: 11, weight: .semibold))
        .foregroundStyle(LiveDim.color(tint, dim))
        .lineLimit(1).minimumScaleFactor(0.7)
    }
}

/// The accessory row: the wait, then the controls. The intents run in the app (`LiveActivityIntent`), so they work with the phone locked.
@available(iOS 16.2, *)
private struct AdminLiveAccessoryRow: View {
    let state: AdminLiveState
    let role: String
    let stale: Bool

    var body: some View {
        AdminLiveAccessory {
            if let since = state.since, state.phase != "clear", !stale {
                AdminAge(since: since, label: state.kind == AdminLiveMoment.bridge ? "متوقف منذ" : "أقدم انتظار", level: state.level)
            }
        } actions: {
            if AdminLiveCard.offersClaim(state, role: role, stale: stale), #available(iOS 17.0, *) {
                Button(intent: ClaimAdminConversationIntent()) {
                    AdminLiveButtonLook(title: AdminLiveWords.claim(english: false), symbol: "hand.raised.fill", prominent: true)
                }
                .buttonStyle(.plain)
            } else if state.kind == AdminLiveMoment.bridge, state.phase != "clear" {
                Link(destination: AdminShared.url("whatsapp-support")) {
                    AdminLiveButtonLook(title: AdminLiveWords.openLink(english: false), symbol: "qrcode.viewfinder", prominent: true)
                }
            }
            if AdminLiveCard.offersHide(state), #available(iOS 17.0, *) {
                Button(intent: HideAdminCardIntent(moment: state.kind, event: state.event ?? "")) {
                    AdminLiveButtonLook(title: AdminLiveWords.hide(english: false), symbol: "eye.slash")
                }
                .buttonStyle(.plain)
            }
        }
    }
}

@available(iOS 16.2, *)
private struct AdminLockScreen: View {
    let state: AdminLiveState
    let role: String
    let stale: Bool
    @Environment(\.isLuminanceReduced) private var dim

    var body: some View {
        LivePatternView(summary: AdminLiveCard.summary(state, role: role, stale: stale, now: Date(), english: false),
                        theme: AdminLiveTheme.theme(for: state.kind), surface: dim ? .alwaysOn : .lockScreen, english: false) {
            AdminLiveAccessoryRow(state: state, role: role, stale: stale)
        }
        // The card sits on the app's own dark ground whatever the phone's appearance.
        .environment(\.colorScheme, .dark)
        .liveCardLanguage(english: false)
    }
}

/// Apple Watch Smart Stack and CarPlay: the hero and a thin shape.
@available(iOS 16.2, *)
private struct AdminSmall: View {
    let state: AdminLiveState
    let role: String
    let stale: Bool

    var body: some View {
        LivePatternView(summary: AdminLiveCard.summary(state, role: role, stale: stale, now: Date(), english: false),
                        theme: AdminLiveTheme.theme(for: state.kind), surface: .small, english: false)
            .environment(\.colorScheme, .dark)
            .liveCardLanguage(english: false)
    }
}
#endif
