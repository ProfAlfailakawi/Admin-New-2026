import SwiftUI

/// «بطاقات القفل»: which Lock Screen cards, which may make their one sound, and quiet hours (charter rule 7). One page, opened from
/// «المزيد» (and the sidebar) as a sheet, so it is the same on every iPhone Duo posture. It has no search, help or bell of its own.
/// The page binds the kit's `LiveControlCenterModel` but draws only what the server honours: cards on or off, the one sound per
/// kind, quiet hours. The kit page's «ordinary notification» switch is left out: nothing sends a fallback notification here.
/// Nothing on this page touches an order, a message or a payment, and there is no logo.
struct AdminLiveSettingsView: View {
    @StateObject private var model: LiveControlCenterModel
    @Environment(\.dismiss) private var dismiss

    init() {
        let isAdmin = AdminNative.shared.role == .admin
        var kinds = [LiveControlKind(kind: AdminLiveMoment.queue, title: "ما ينتظر",
                                     detail: "طلبات تنتظر الدفع ومحادثات تحتاج موظفًا، بأعداد فقط", symbol: "tray.full")]
        if isAdmin {
            kinds.insert(LiveControlKind(kind: AdminLiveMoment.bridge, title: "واتساب يحتاج ربطًا",
                                         detail: "البوت متوقف عن الرد حتى تمسح الرمز", symbol: "qrcode.viewfinder"), at: 0)
        }
        _model = StateObject(wrappedValue: LiveControlCenterModel(kinds: kinds, settings: AdminLive.shared.currentSettings, english: false,
                                                                 onChange: { AdminLive.shared.applySettings($0) }))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(model.kinds) { kind in toggle(kind, model.cardBinding(kind.kind)) }
                } header: { Text(verbatim: model.strings.cardsHeader) } footer: { Text(verbatim: model.strings.cardsFooter) }

                Section {
                    ForEach(model.kinds) { kind in toggle(kind, model.alertBinding(kind.kind)) }
                } header: { Text(verbatim: model.strings.alertsHeader) } footer: { Text(verbatim: model.strings.alertsFooter) }

                Section {
                    Toggle(isOn: model.quietEnabled) { Text(verbatim: model.strings.quietToggle) }
                    if model.settings.quiet.enabled {
                        DatePicker(selection: model.quietStart, displayedComponents: .hourAndMinute) { Text(verbatim: model.strings.quietFrom) }
                        DatePicker(selection: model.quietEnd, displayedComponents: .hourAndMinute) { Text(verbatim: model.strings.quietTo) }
                    }
                } header: { Text(verbatim: model.strings.quietHeader) } footer: { Text(verbatim: model.strings.quietFooter) }
            }
            .navigationTitle("بطاقات القفل")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("تم") { dismiss() } } }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .environment(\.locale, Locale(identifier: "ar-u-nu-latn"))
    }

    private func toggle(_ kind: LiveControlKind, _ isOn: Binding<Bool>) -> some View {
        Toggle(isOn: isOn) {
            VStack(alignment: .leading, spacing: 2) {
                Label { Text(verbatim: kind.title) } icon: { Image(systemName: kind.symbol ?? "circle") }
                if let detail = kind.detail { Text(verbatim: detail).font(.footnote).foregroundStyle(.secondary) }
            }
        }
    }
}
