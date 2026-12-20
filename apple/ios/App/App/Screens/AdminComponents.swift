import SwiftUI
import WebKit

// MARK: - Which web destination each native screen replaces

enum AdminScreen: String, CaseIterable, Identifiable {
    case invoices, orders
    var id: String { rawValue }

    /// The destination id the page announces in its dock (src/App.tsx `publishNativeNav`).
    var destination: String {
        switch self {
        case .invoices: return "invoices-list"
        case .orders: return "orders"
        }
    }

    var title: String {
        switch self {
        case .invoices: return "سجل الفواتير"
        case .orders: return "طلبات الموقع"
        }
    }

    /// The native screen for a destination, only when the signed-in role may have it. Anything else stays web.
    static func screen(for id: String?, role: AdminRole?) -> AdminScreen? {
        guard let id, AdminLogic.nativeDestinations(for: role).contains(id) else { return nil }
        return allCases.first { $0.destination == id }
    }
}

#if os(iOS)
// MARK: - A native screen laid over the web view that stays underneath it

/// The web view is never taken out of the window (sign-in, print, downloads, the Duo geometry bridge and the
/// shell's own navigation all live in it). The native screen is drawn above the slot the page would have
/// filled; «افتح في الويب» lifts the native layer and the same destination is there, with everything the
/// native screen leaves to the page (edit, pay, convert, delete, print).
struct AdminHost<Content: View>: View {
    let placement: ShellPlacement
    /// The page destination underneath: «في الويب» for one record opens it there (an order on the orders page).
    var destination: String = ""
    var stopsAtBottomBar = false
    var ignoredEdges: Edge.Set = [.top, .bottom]
    @ViewBuilder var native: (_ openWeb: @escaping (_ recordID: String?) -> Void) -> Content
    @State private var showWeb = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            WebSlot(placement: placement, stopsAtBottomBar: stopsAtBottomBar)
                .ignoresSafeArea(edges: ignoredEdges)
                .accessibilityHidden(!showWeb)
                .allowsHitTesting(showWeb)
            if !showWeb {
                native { toggle(true, record: $0) }
                    .background(KitTheme.background.ignoresSafeArea())
                    .transition(KitMotion.page(reduce: reduceMotion))
            }
        }
        .overlay(alignment: .bottomLeading) {
            if showWeb {
                Button { toggle(false, record: nil) } label: {
                    Label("الشاشة الأصلية", systemImage: "rectangle.on.rectangle.angled")
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .background(.regularMaterial, in: Capsule())
                        .overlay(Capsule().strokeBorder(KitTheme.separator, lineWidth: 0.5))
                }
                .buttonStyle(KitPress())
                .foregroundStyle(KitTheme.accent)
                .padding(14)
                .transition(.scale.combined(with: .opacity))
            }
        }
    }

    private func toggle(_ web: Bool, record: String?) {
        KitHaptics.select()
        if web, let record { AdminDeepLink.open(record, destination: destination) }
        withAnimation(KitMotion.animation(KitMotion.pageAnimation, reduce: reduceMotion)) { showWeb = web }
        // Back from the page: what the person did there (edit, pay, delete) is read again.
        if !web { Task { await AdminNative.shared.refresh() } }
    }
}

#endif

/// Asks the page's own invoice log to search for one number, the way a push notification does
/// (`adminPushDeepLink`, read when the log mounts): the page goes elsewhere and back so it mounts again.
@MainActor
enum AdminDeepLink {
    /// One record in the page: an order on the orders page (OrderPage opens it), anything else in the invoice log.
    static func open(_ id: String, destination: String) {
        if destination == AdminScreen.orders.destination { order(id) } else { search(id) }
    }

    /// Leaves the order for OrderPage (`takeNativeOrderDeepLink`, src/native/nativeData.ts) and mounts the page again.
    static func order(_ id: String) {
        guard let webView = ShellModel.shared.bridge.webView else { return }
        let payload = (try? JSONSerialization.data(withJSONObject: ["id": id, "at": Date().timeIntervalSince1970 * 1000])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let js = """
        try { sessionStorage.setItem('nativeOrderDeepLink', \(quoted(payload))); } catch (e) {}
        window.__nativeShell && window.__nativeShell.dock('dashboard');
        setTimeout(function () { window.__nativeShell && window.__nativeShell.dock('orders'); }, 220);
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    static func search(_ id: String) {
        guard let webView = ShellModel.shared.bridge.webView else { return }
        let payload = (try? JSONSerialization.data(withJSONObject: ["search": id])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let js = """
        try { sessionStorage.setItem('adminPushDeepLink', \(quoted(payload))); } catch (e) {}
        window.__nativeShell && window.__nativeShell.dock('dashboard');
        setTimeout(function () { window.__nativeShell && window.__nativeShell.dock('invoices-list'); }, 220);
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private static func quoted(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
        let arr = String(decoding: data, as: UTF8.self)
        return String(arr.dropFirst().dropLast())
    }
}

#if os(iOS)
/// What a destination shows: the native screen when the signed-in role has one, else the page as before.
struct AdminContent: View {
    @ObservedObject var model: ShellModel
    @ObservedObject private var native = AdminNative.shared
    let id: String
    /// This tab page's identity as the owner of the page's rail mark (ShellRailMarkOwner).
    @State private var railOwner = UUID().uuidString
    let placement: ShellPlacement
    var stopsAtBottomBar = false
    var ignoredEdges: Edge.Set = [.top, .bottom]
    var embedded = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // A calm change between native and web (and between screens): a soft fade, none when Reduce Motion is on.
        Group {
            if let screen = AdminScreen.screen(for: id, role: native.role) {
                AdminHost(placement: placement, destination: screen.destination, stopsAtBottomBar: stopsAtBottomBar, ignoredEdges: ignoredEdges) { openWeb in
                    AdminScreens.view(screen, openWeb: openWeb, embedded: embedded)
                }
                .id(screen)
                .transition(KitMotion.page(reduce: reduceMotion))
            } else {
                webPage
                    .transition(KitMotion.page(reduce: reduceMotion))
            }
        }
        .animation(KitMotion.animation(KitMotion.pageAnimation, reduce: reduceMotion), value: native.role)
        .animation(KitMotion.animation(KitMotion.pageAnimation, reduce: reduceMotion), value: id)
    }

    /// The page. On an iPhone tab it also carries the side bar's top capsule (search, alerts): on iPhone
    /// Duo closed the system lifts that toolbar group above the side tabs, as it did for the native
    /// screens, so going web-first keeps the rail. Elsewhere the navigation bar stays hidden: one header only.
    @ViewBuilder private var webPage: some View {
        #if canImport(UIKit)
        if placement == .tabs && model.customRail {
            // iPhone Duo open: the app's own rail (DuoRailShell) already holds the capsules, so no navigation bar
            // here. A mark means the same as with the system bar: the page sits below the top and drops its
            // own top gap and the buttons the rail draws.
            let mark = ShellRailButtons.railMark()
            WebSlot(placement: placement, stopsAtBottomBar: stopsAtBottomBar)
                .ignoresSafeArea(edges: mark.isEmpty ? ignoredEdges : ignoredEdges.subtracting(.top))
                .task(id: mark) { model.showRail(railOwner, mark: mark) }
                .onDisappear { model.hideRail(railOwner) }
        } else if placement == .tabs {
            let railUp = ShellTabRail.showsBar(tabsOnSide: model.tabsOnSide, drawn: ShellRailButtons.drawnCount())
            NavigationStack {
                // While the rail bar is up the page starts below it (a clear bar still takes taps across its frame).
                WebSlot(placement: placement, stopsAtBottomBar: stopsAtBottomBar)
                    .ignoresSafeArea(edges: railUp ? ignoredEdges.subtracting(.top) : ignoredEdges)
                    .toolbar { ToolbarItemGroup(placement: .primaryAction) { ShellRailButtons() } }
                    .toolbar(railUp ? .visible : .hidden, for: .navigationBar)
                    .toolbarBackground(.hidden, for: .navigationBar)
                    .task(id: ShellRailButtons.railMark()) { model.showRail(railOwner, mark: ShellRailButtons.railMark()) }
                    .onDisappear { model.hideRail(railOwner) }
            }
        } else {
            WebSlot(placement: placement, stopsAtBottomBar: stopsAtBottomBar)
                .ignoresSafeArea(edges: ignoredEdges)
        }
        #else
        WebSlot(placement: placement, stopsAtBottomBar: stopsAtBottomBar)
            .ignoresSafeArea(edges: ignoredEdges)
        #endif
    }
}

@MainActor
enum AdminScreens {
    @ViewBuilder
    static func view(_ screen: AdminScreen, openWeb: @escaping (String?) -> Void, embedded: Bool) -> some View {
        switch screen {
        case .invoices: RecordsScreen(mode: .invoices, openWeb: openWeb, embedded: embedded)
        case .orders: RecordsScreen(mode: .orders, openWeb: openWeb, embedded: embedded)
        }
    }
}

/// A navigation stack of its own on a tab or in the split view's detail; none when pushed inside «المزيد».
struct AdminNav<Content: View>: View {
    var embedded: Bool
    @ViewBuilder var content: Content
    var body: some View {
        if embedded { content } else { NavigationStack { content } }
    }
}

/// Refresh in every native screen's navigation bar.
struct AdminToolbar: ToolbarContent {
    var refresh: (() -> Void)?
    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Menu {
                if let refresh { Button { refresh() } label: { Label("تحديث", systemImage: "arrow.clockwise") }.keyboardShortcut("r", modifiers: .command) }
            } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel("المزيد من الخيارات")
        }
        ShellRailSpacer()
        ToolbarItemGroup(placement: .primaryAction) {
            ShellRailButtons()
        }
    }
}

#endif

// MARK: - Small building blocks

struct StateChip: View {
    let state: String
    var text: String?
    static func title(_ state: String) -> String { AdminOutside.stateTitle(state) }
    static func tint(_ state: String) -> Color {
        switch state {
        case "paid": return KitTheme.success
        case "failed": return KitTheme.danger
        case "cancelled": return KitTheme.textSecondary
        default: return KitTheme.warning
        }
    }
    var body: some View { KitChip(text: text ?? Self.title(state), tint: Self.tint(state)) }
}

struct MoneyText: View {
    let value: Double
    var font: Font = .body
    var body: some View {
        Text(AdminLogic.money(value)).font(font).monospacedDigit().environment(\.layoutDirection, .rightToLeft)
    }
}

struct StatTile: View {
    let title: String
    let value: String
    var tint: Color = KitTheme.accent
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value).font(KitTheme.number(.headline)).foregroundStyle(tint).lineLimit(1).minimumScaleFactor(0.7)
            Text(title).font(.caption).foregroundStyle(KitTheme.textSecondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct FilterChips<ID: Hashable>: View {
    struct Item: Identifiable { let id: ID; let title: String; var count: Int? }
    let items: [Item]
    @Binding var selection: ID
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(items) { item in
                    let on = item.id == selection
                    Button {
                        KitHaptics.select()
                        selection = item.id
                    } label: {
                        HStack(spacing: 5) {
                            Text(item.title)
                            if let n = item.count, n > 0 { Text("\(n)").font(.caption2.monospacedDigit()).opacity(0.85) }
                        }
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 13).padding(.vertical, 7)
                        .foregroundStyle(on ? Color.white : KitTheme.textPrimary)
                        .background(Capsule().fill(on ? KitTheme.brand : KitTheme.surfaceRaised))
                    }
                    .buttonStyle(KitPress())
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.horizontal, KitTheme.Space.l)
        }
    }
}

/// Opens a link or a call (WhatsApp, phone) the way the system does.
@MainActor
enum AdminOpen {
    nonisolated(unsafe) private static var lastOpened: (url: URL, at: Date)?
    static func url(_ url: URL?) {
        guard let url else { return }
        // A double tap must not open the same chat or call twice: the same address within 1.5 s is ignored.
        if let last = lastOpened, last.url == url, Date().timeIntervalSince(last.at) < 1.5 { return }
        lastOpened = (url, Date())
        KitHaptics.tap()
        #if canImport(UIKit)
        UIApplication.shared.open(url)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }
    static func copy(_ text: String) {
        #if canImport(UIKit)
        UIPasteboard.general.string = text
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #endif
        KitHaptics.success()
    }
}

/// Reports the width the screen was given (an iPad, a Mac window or an iPhone Duo spread decide the columns).
struct WidthReader: View {
    @Binding var width: CGFloat
    var body: some View {
        GeometryReader { g in
            Color.clear
                .onAppear { width = g.size.width }
                .onChange(of: g.size.width) { width = $0 }
        }
    }
}
