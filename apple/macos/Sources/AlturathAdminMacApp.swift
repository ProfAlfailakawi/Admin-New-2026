import SwiftUI
import AppKit

// MARK: - إدارة التراث for the Mac
//
// One window: a sidebar with the signed-in account's own sections, native screens for the invoice log, the
// site orders and the WhatsApp inbox (the same data and logic as the iPhone app), and the site itself for
// everything else, inside the same window.

final class MacAppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSWindow.allowsAutomaticWindowTabbing = false
        ShellModel.shared.applyAppearance()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

@main
struct AlturathAdminMacApp: App {
    @NSApplicationDelegateAdaptor(MacAppDelegate.self) private var delegate
    private let arabic = Locale(identifier: "ar-u-nu-latn")

    init() {
        _ = AdminNative.shared   // the app's address, palette and cache are set before anything draws
        _ = ShellModel.shared
    }

    var body: some Scene {
        // A single-window scene: ⌘N has nothing to duplicate, so the page is never opened blank in a second window.
        Window(ShellBrand.name, id: "main") {
            MacRootView()
                .frame(minWidth: 980, minHeight: 640)
                .environment(\.layoutDirection, .rightToLeft)
                .environment(\.locale, arabic)
        }
        .defaultSize(width: 1320, height: 860)
        .windowResizability(.contentMinSize)
        .windowToolbarStyle(.unified(showsTitle: true))
        .commands {
            MacCommands(shell: ShellModel.shared, host: ShellModel.shared.bridge, native: AdminNative.shared, focus: MacDocumentFocus.shared)
        }

        Settings {
            MacSettingsView()
                .environment(\.layoutDirection, .rightToLeft)
                .environment(\.locale, arabic)
        }
    }
}

// MARK: - Menu bar

struct MacCommands: Commands {
    @ObservedObject var shell: ShellModel
    @ObservedObject var host: MacWebHost
    @ObservedObject var native: AdminNative
    @ObservedObject var focus: MacDocumentFocus

    private var nativeOnScreen: Bool { shell.nativeScreen(role: native.role) != nil }
    private var canToggle: Bool { shell.selection.map { shell.hasNativeScreen($0, role: native.role) } ?? false }

    var body: some Commands {
        CommandGroup(replacing: .newItem) {}

        CommandGroup(replacing: .printItem) {
            Button("معاينة سريعة") { focus.quickLook() }
                .keyboardShortcut("y", modifiers: .command)
                .disabled(!(nativeOnScreen && focus.record != nil))
            Button("تصدير PDF…") { if let r = focus.record { MacInvoiceFiles.export(r) } }
                .keyboardShortcut("e", modifiers: [.command, .shift])
                .disabled(!(nativeOnScreen && focus.record != nil))
            Button("طباعة…") {
                if nativeOnScreen, let r = focus.record { MacInvoiceFiles.print(r) } else { host.printPage() }
            }
            .keyboardShortcut("p", modifiers: .command)
        }

        CommandGroup(after: .textEditing) {
            Button("بحث…") { shell.find() }
                .keyboardShortcut("f", modifiers: .command)
                .disabled(!shell.signedIn || !(nativeOnScreen || shell.canSearch))
        }

        CommandGroup(after: .toolbar) {
            Button("تحديث") { shell.refresh() }.keyboardShortcut("r", modifiers: .command)
            Button(nativeOnScreen ? "افتح هذه الشاشة في الويب" : "الشاشة الأصلية") { shell.showWeb(nativeOnScreen) }
                .keyboardShortcut("o", modifiers: [.command, .shift])
                .disabled(!canToggle)
            Divider()
            Button("السابق") { host.back() }.keyboardShortcut("[", modifiers: .command).disabled(nativeOnScreen || !host.canGoBack)
            Button("التالي") { host.forward() }.keyboardShortcut("]", modifiers: .command).disabled(nativeOnScreen || !host.canGoForward)
            Divider()
        }

        CommandMenu("الأقسام") {
            if shell.destinations.isEmpty {
                Text("سجّل الدخول لتظهر الأقسام")
            }
            ForEach(Array(shell.destinations.enumerated()), id: \.element.id) { index, item in
                if index < 9 {
                    Button(item.label) { shell.choose(item.id) }
                        .keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command)
                } else {
                    Button(item.label) { shell.choose(item.id) }
                }
            }
            if shell.signedIn {
                Divider()
                Button("الحساب وإعدادات الموقع") { shell.choose(ShellModel.accountID) }
            }
            Divider()
            Button("افتح الصفحة في المتصفح") { host.openInBrowser() }
        }
    }
}
