import SwiftUI
import AppKit
import WebKit

// MARK: - The Mac shell's model
//
// Same contract as the iPhone/iPad shell (apple/ios/App/App/NativeShell.swift): the shell never decides what a
// person may open. It lists the destinations the page publishes for the signed-in account (window.__nativeNav)
// and, when one is chosen, calls the page's own action for it. Roles and rules stay in the page and the server.
// The shared native screens (Screens/, NativeKit/) reach the page through `ShellModel.shared.bridge.webView`,
// exactly as they do on iOS.

struct ShellNavItem: Identifiable, Hashable {
    let id: String
    let label: String
    let badge: Int
    var symbol: String = "square.grid.2x2"
    var tab: Bool = false
    var group: String = ""
}

enum ShellBrand {
    static let name = "إدارة التراث"
    /// The web's own tokens: the deep green of the invoice header and its gold rule (src/lib/printUtils.ts).
    static let green = Color(kitHex: "#0F4F2D")
    static let greenDeep = Color(kitHex: "#08371F")
    static let gold = Color(kitHex: "#D7A94F")
}

@MainActor
final class ShellModel: ObservableObject {
    static let shared = ShellModel()
    static let accountID = "__account"

    let bridge = MacWebHost()

    @Published private(set) var destinations: [ShellNavItem] = []
    /// The destination the page says it is showing.
    @Published private(set) var active: String?
    @Published private(set) var canSearch = false
    @Published private(set) var pageReady = false
    /// The sidebar's selection.
    @Published var selection: String?
    /// Native screens the person asked to see as the page instead («افتح في الويب»).
    @Published private(set) var webOverride: Set<String> = []
    /// Bumped by ⌘F: the screen on display puts the cursor in its search field.
    @Published var searchFocusTick = 0
    @Published private(set) var theme: KitThemeMode = KitThemeMode.from(UserDefaults.standard.string(forKey: ShellModel.themeKey))

    private static let themeKey = "mac.theme"
    private static let sectionKey = "mac.section"
    private var restored = false

    var signedIn: Bool { !destinations.isEmpty }

    func grouped() -> [(title: String, items: [ShellNavItem])] {
        var out: [(title: String, items: [ShellNavItem])] = []
        for item in destinations {
            if let i = out.firstIndex(where: { $0.title == item.group }) { out[i].items.append(item) }
            else { out.append((item.group, [item])) }
        }
        return out
    }

    func label(for id: String?) -> String {
        guard let id else { return ShellBrand.name }
        if id == Self.accountID { return "الحساب والإعدادات" }
        return destinations.first { $0.id == id }?.label ?? ShellBrand.name
    }

    /// The native screen on display now (nil: the page is).
    func nativeScreen(role: AdminRole?) -> AdminScreen? {
        guard signedIn, let id = selection, !webOverride.contains(id) else { return nil }
        return AdminScreen.screen(for: id, role: role)
    }

    func hasNativeScreen(_ id: String, role: AdminRole?) -> Bool { AdminScreen.screen(for: id, role: role) != nil }

    // MARK: Page → shell

    func receive(_ body: Any) {
        guard let dict = body as? [String: Any] else { return }
        switch dict["kind"] as? String {
        case "ready": if !pageReady { pageReady = true }; return
        case "data": AdminNative.shared.pageMoved(); return
        default: break
        }
        let list: [ShellNavItem] = (dict["dock"] as? [[String: Any]] ?? []).compactMap { d in
            guard let id = d["id"] as? String, !id.isEmpty else { return nil }
            return ShellNavItem(id: id, label: (d["label"] as? String) ?? id, badge: (d["badge"] as? Int) ?? 0,
                                symbol: (d["symbol"] as? String) ?? "square.grid.2x2",
                                tab: (d["tab"] as? Bool) ?? false, group: (d["group"] as? String) ?? "")
        }
        let pagePref = KitThemeMode.from(dict["themePref"] as? String)
        if pagePref != theme { setTheme(pagePref, tellPage: false) }
        let search = (dict["search"] as? Bool) ?? false
        if search != canSearch { canSearch = search }
        let wasSignedIn = signedIn
        if list != destinations {
            destinations = list
            AdminNative.shared.pageMoved()
            if list.isEmpty { selection = nil; webOverride = []; restored = false; AdminNative.shared.applyWho(role: nil, account: nil) }
        }
        let a = dict["active"] as? String
        if a != active { active = a }
        if signedIn {
            if !pageReady { pageReady = true }
            bridge.setPlacement("split")
            if !wasSignedIn || !restored { restoreSection() }
            else if let a, a != selection, destinations.contains(where: { $0.id == a }) { selection = a }   // the page moved by itself
        } else {
            bridge.setPlacement("")
        }
    }

    /// Back where the person was last time, when that destination still exists for this account.
    private func restoreSection() {
        restored = true
        let saved = UserDefaults.standard.string(forKey: Self.sectionKey)
        if let saved, destinations.contains(where: { $0.id == saved }) {
            selection = saved
            if saved != active { openDestination(saved) }
        } else {
            selection = active ?? destinations.first?.id
        }
    }

    // MARK: Shell → page

    /// A destination chosen in the sidebar or the menu bar.
    func choose(_ id: String?) {
        guard let id, signedIn else { return }
        if id == Self.accountID { openDestination(id); return }
        guard destinations.contains(where: { $0.id == id }) else { return }
        webOverride.remove(id)
        if selection != id { selection = id }
        UserDefaults.standard.set(id, forKey: Self.sectionKey)
        if active != id { openDestination(id) }
    }

    func openDestination(_ id: String) {
        if id == Self.accountID { bridge.run("window.__nativeShell && window.__nativeShell.account()") }
        else { bridge.run("window.__nativeShell && window.__nativeShell.dock(\(Self.quote(id)))") }
    }

    func openSearch() { bridge.run("window.__nativeShell && window.__nativeShell.search()") }

    /// «افتح في الويب» / «الشاشة الأصلية» for the destination on screen.
    func showWeb(_ web: Bool, record: String? = nil) {
        guard let id = selection else { return }
        if web {
            if let record { AdminDeepLink.open(record, destination: id) }
            webOverride.insert(id)
        } else {
            webOverride.remove(id)
            Task { await AdminNative.shared.refresh() }
        }
    }

    func refresh() {
        if nativeScreen(role: AdminNative.shared.role) != nil {
            Task { await AdminNative.shared.refresh(); await WhatsAppData.shared.loadList(force: true) }
        } else {
            bridge.reload()
        }
    }

    func find() {
        if nativeScreen(role: AdminNative.shared.role) != nil { searchFocusTick += 1 }
        else if canSearch { openSearch() }
    }

    // MARK: Theme (auto + the person's choice; the page and the window never disagree)

    func setTheme(_ mode: KitThemeMode, tellPage: Bool = true) {
        if mode != theme { theme = mode }
        UserDefaults.standard.set(mode.rawValue, forKey: Self.themeKey)
        applyAppearance()
        if tellPage { bridge.run(MacThemeScript.apply(mode.rawValue)) }
    }

    func applyAppearance() {
        NSApp?.appearance = theme == .dark ? NSAppearance(named: .darkAqua) : theme == .light ? NSAppearance(named: .aqua) : nil
    }

    static func quote(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
        return String(String(decoding: data, as: UTF8.self).dropFirst().dropLast())
    }
}

// MARK: - What the iPhone app keeps in widgets and a Live Activity is, on the Mac, the Dock badge and the menu bar

@MainActor
final class AdminCompanion: ObservableObject {
    static let shared = AdminCompanion()
    /// Site orders waiting for payment, and WhatsApp conversations that need a person (admin only). Counts only.
    @Published private(set) var pendingOrders = 0
    @Published private(set) var needsSupport = 0
    @Published private(set) var updatedAt: Date?
    @Published private(set) var role: AdminRole?

    func update(from s: AdminSnapshot, role: AdminRole?) {
        pendingOrders = AdminLogic.pendingOrders(s).count
        self.role = role
        if role == .partner { needsSupport = 0 }
        updatedAt = Date()
        publish()
    }

    /// `onCard` is the iPhone Live Activity's count; the Mac has no card.
    func updateInbox(needsSupport n: Int, onCard: Int) { needsSupport = n; updatedAt = Date(); publish() }

    /// Signed out: nothing of the last person stays on the Dock or in the menu bar.
    func forget() { pendingOrders = 0; needsSupport = 0; role = nil; updatedAt = nil; publish() }

    /// Another person or another role (AdminNative.applyWho): the Mac has no widgets, so the Dock badge and the menu bar drop the last one's counts.
    func forgetWidgets() { forget() }

    var total: Int { MacMenuBarLogic.total(pending: pendingOrders, support: needsSupport, role: role?.rawValue) }

    private func publish() {
        let n = total
        NSApp?.dockTile.badgeLabel = n > 0 ? (n > 99 ? "99+" : String(n)) : nil
    }
}
