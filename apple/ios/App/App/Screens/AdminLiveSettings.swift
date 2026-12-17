import SwiftUI

/// «شاشة القفل»: the shared page (`LiveScreenPage`) with the app's own card on it, one main switch, and the kinds this role
/// receives. Reached from one row in «المزيد» (pushed, so the Duo rail stays) and the sidebar (in the detail column). No sound
/// or quiet-hours controls: neither the server's push nor the app's card carries a sound, so there is nothing to switch.
/// Nothing on this page touches an order, a message or a payment, and there is no logo.
struct AdminLiveSettingsView: View {
    @StateObject private var model: LiveControlCenterModel
    private let role: String

    init() {
        let isAdmin = AdminNative.shared.role == .admin
        role = isAdmin ? "admin" : "partner"
        var kinds = [LiveControlKind(kind: AdminLiveMoment.queue, title: "ما ينتظر",
                                     detail: "طلبات تنتظر الدفع ومحادثات تحتاج موظفًا", symbol: "tray.full", hasAlert: false)]
        if isAdmin {
            kinds.insert(LiveControlKind(kind: AdminLiveMoment.bridge, title: "واتساب يحتاج ربطًا",
                                         detail: "حين يتوقف الرد الآلي", symbol: "qrcode.viewfinder", hasAlert: false), at: 0)
        }
        let settings = AdminLiveBuild.normalised(AdminLive.shared.currentSettings, kinds: kinds.map(\.kind))
        if settings != AdminLive.shared.currentSettings { AdminLive.shared.applySettings(settings) }
        _model = StateObject(wrappedValue: LiveControlCenterModel(kinds: kinds, settings: settings, english: false,
                                                                 onChange: { AdminLive.shared.applySettings($0) }))
    }

    var body: some View {
        LiveScreenPage(tint: Color("ShellAccent"), summary: summary,
                       privacy: "لا أسماء ولا أرقام هواتف ولا مبالغ على الشاشة.", model: model) {
            AdminLivePreview(role: role)
        }
        // Switching off the last kind is switching the page off, so the main switch never says «on» for nothing.
        .onChange(of: model.settings) { settings in
            let tidy = AdminLiveBuild.normalised(settings, kinds: model.kinds.map(\.kind))
            if tidy != settings { model.settings = tidy }
        }
    }

    private var summary: String {
        role == "admin" ? "تظهر بطاقة حين ينتظرك طلب أو محادثة أو يتوقف واتساب، وتختفي حين ينتهي الانتظار."
            : "تظهر بطاقة حين ينتظر طلب الدفع، وتختفي حين ينتهي الانتظار."
    }
}

/// The real card (`LivePatternView` with the widget's theme and controls) with made-up counts. The buttons are pictures here.
private struct AdminLivePreview: View {
    let role: String

    var body: some View {
        let state = AdminLiveBuild.plan(pending: 3, support: role == "admin" ? 1 : nil, role: role,
                                        since: Date().addingTimeInterval(-14 * 60), today: nil)
        if let state {
            LivePatternView(summary: AdminLiveCard.summary(state, role: role, stale: false, now: Date(), english: false),
                            theme: AdminLiveTheme.theme(for: state.kind), surface: .lockScreen, english: false) {
                AdminLiveAccessory {
                    Label { Text(verbatim: "أقدم انتظار 14 د") } icon: { Image(systemName: "clock") }
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(AdminPalette.amber)
                        .lineLimit(1)
                } actions: {
                    if AdminLiveCard.offersClaim(state, role: role) {
                        AdminLiveButtonLook(title: AdminLiveWords.claim(english: false), symbol: "hand.raised.fill", prominent: true)
                    }
                    AdminLiveButtonLook(title: AdminLiveWords.hide(english: false), symbol: "eye.slash")
                }
            }
            .background(AdminLiveTheme.ground, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .liveCardLanguage(english: false)
        }
    }
}
