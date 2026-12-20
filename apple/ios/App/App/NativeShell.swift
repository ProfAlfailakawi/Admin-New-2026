import SwiftUI
import UIKit
import WebKit
import TipKit
import CoreSpotlight
import UniformTypeIdentifiers

// MARK: - Native shell (SwiftUI) around إدارة التراث's web screens (generated from shellkit)
//
// The app keeps ONE Capacitor web view (MainViewController): passkeys, print,
// downloads, links and the Duo geometry bridge all live on it and keep working
// unchanged. The SwiftUI shell only adds native chrome for a signed-in teacher:
//   · compact width (iPhone, Duo closed): TabView with the system tab bar;
//   · regular width (iPad, Mac, Duo open):  NavigationSplitView with a sidebar.
// The single web view moves into whichever container is on screen.
//
// The shell never decides what a person may open. It reads the destinations the
// web app itself renders for the signed-in teacher (its dock) and, when one is
// chosen, presses that same web control. Roles, routes and rules stay in the web
// app and the server. A student (and anyone signed out) sees the page bare, as
// before: no native chrome around an exam.

struct ShellNavItem: Identifiable, Hashable {
    let id: String
    let label: String
    let badge: Int
    /// SF Symbol chosen by the web app for this destination.
    var symbol: String = "square.grid.2x2"
    /// The web app asks for this destination in the iPhone tab bar (at most four).
    var tab: Bool = false
    /// Section title in «المزيد» and the sidebar.
    var group: String = ""
}

struct ShellRequest: Equatable {
    let id: String
    let at = Date()
}

/// Where the web view currently sits; the page's stylesheet hides the web
/// controls the native chrome replaces in that position.
enum ShellPlacement: String {
    case bare = ""        // signed out, student, loading: the page as it is today
    case tabs             // root of an iPhone tab
    case stack            // pushed from «المزيد», under a native navigation bar
    case split            // detail column of the split view
}

enum ShellBrand {
    static let name = "إدارة التراث"
    static let mark = "ت"
    static let primary = Color(red: 0.122, green: 0.420, blue: 0.227)
    static let deep = Color(red: 0.059, green: 0.239, blue: 0.122)
    static let menuID = "com.dralfailakawi.alturath.admin.go"
}

@MainActor
final class ShellModel: ObservableObject {
    static let shared = ShellModel()

    let bridge = MainViewController()

    /// The system set the tab bar down the trailing side (iPhone Duo closed). Read by the web tabs,
    /// which then show the side bar's top capsule (ShellRailButtons) as the native screens did.
    @Published var tabsOnSide = false
    /// iPhone Duo open: the app draws its own rail (`DuoRailShell`, rules v1.1), so no system tab bar is expected.
    @Published var customRail = false

    /// «شاشة القفل» is the page on screen (pushed in «المزيد», or in the sidebar's detail column), so folding keeps it.
    @Published var lockPageOpen = false

    /// Every destination of the teacher's dock, in the web's order, «الرئيسية» first.
    @Published private(set) var destinations: [ShellNavItem] = []
    @Published private(set) var active: String?
    /// The web dock offers quick search (admin teachers).
    @Published private(set) var canSearch = false
    @Published var pageReady = false
    @Published var request: ShellRequest?

    /// Signed in as a teacher = the web app renders its dock. Before that the page is shown bare.
    var signedIn: Bool { !destinations.isEmpty }

    /// The iPhone tab bar: the destinations the web app marks as tabs (at most four); the rest live under «المزيد».
    var tabs: [ShellNavItem] { Array(destinations.filter(\.tab).prefix(4)) }
    var moreItems: [ShellNavItem] { let t = Set(tabs.map(\.id)); return destinations.filter { !t.contains($0.id) } }
    /// Destinations grouped as the web app groups them, in order.
    func grouped(_ list: [ShellNavItem]) -> [(title: String, items: [ShellNavItem])] {
        var out: [(title: String, items: [ShellNavItem])] = []
        for item in list {
            if let i = out.firstIndex(where: { $0.title == item.group }) { out[i].items.append(item) }
            else { out.append((item.group, [item])) }
        }
        return out
    }

    func label(for id: String) -> String {
        if id == ShellScript.accountID { return "الحساب والإعدادات" }
        if id == ShellScript.searchID { return "بحث سريع" }
        return destinations.first { $0.id == id }?.label ?? ShellBrand.name
    }

    var placement: ShellPlacement = .bare {
        didSet { if placement != oldValue { pushPlacement() } }
    }

    private var pending: [() -> Void] = []

    // MARK: Web → native

    func receive(_ body: Any) {
        guard let dict = body as? [String: Any] else { return }
        if (dict["kind"] as? String) == "ready" {
            if !pageReady { pageReady = true }
            if !railMark.isEmpty { pushRailMark() }
            if splitSidebar { pushSplitSidebar() }
            #if DEBUG
            ShellDebug.readyHook(signedIn: signedIn)
            #endif
            return
        }
        if (dict["kind"] as? String) == "data" { AdminNative.shared.pageMoved(); return }
        let wasSignedIn = signedIn
        let list: [ShellNavItem] = (dict["dock"] as? [[String: Any]] ?? []).compactMap { d in
            guard let id = d["id"] as? String, !id.isEmpty else { return nil }
            return ShellNavItem(id: id, label: (d["label"] as? String) ?? id, badge: (d["badge"] as? Int) ?? 0,
                                symbol: (d["symbol"] as? String) ?? "square.grid.2x2",
                                tab: (d["tab"] as? Bool) ?? false, group: (d["group"] as? String) ?? "")
        }
        applyTheme(dict["themePref"] as? String)
        ShellContinuity.shared.pageChanged()
        ShellNotifications.shared.installIfNeeded()
        let search = (dict["search"] as? Bool) ?? false
        if search != canSearch { canSearch = search }
        if list.map(\.id) != destinations.map(\.id) || search != canSearch {
            DispatchQueue.main.async { UIMenuSystem.main.setNeedsRebuild() }
        }
        if list != destinations { destinations = list; publishSystemEntries(list); AdminNative.shared.pageMoved() }
        let a = dict["active"] as? String
        if a != active { active = a }
        if !wasSignedIn && signedIn {
            pageReady = true
            let queue = pending
            pending = []
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { queue.forEach { $0() } }
        }
    }

    // MARK: System entry points — Home Screen quick actions and Spotlight
    //
    // Only the destinations the page already published for the signed-in account. Signing out
    // publishes none, which clears both, so nothing of one account is left for the next.
    private static let spotlightDomain = "shell.destinations"
    private func publishSystemEntries(_ list: [ShellNavItem]) {
        let ordered = AdminCompanion.prioritized(list)
        UIApplication.shared.shortcutItems = ordered.prefix(4).map {
            UIApplicationShortcutItem(type: "shell.open", localizedTitle: $0.label, localizedSubtitle: nil,
                                      icon: UIApplicationShortcutIcon(systemImageName: $0.symbol),
                                      userInfo: ["id": $0.id as NSString])
        }
        KitSpotlight.replace(domain: Self.spotlightDomain, appName: ShellBrand.name,
                             entries: ordered.map { KitSpotlight.Entry(id: $0.id, title: $0.label, detail: ShellBrand.name, keywords: [$0.label]) })
    }

    /// A Home Screen quick action: opens its destination once the page is signed in.
    static func handle(shortcut: UIApplicationShortcutItem) -> Bool {
        guard shortcut.type == "shell.open", let id = shortcut.userInfo?["id"] as? String else { return false }
        shared.open(id)
        return true
    }

    /// A Spotlight result for one of the destinations above, or a page continued from another device (Handoff).
    static func handle(activity: NSUserActivity) -> Bool {
        _ = AdminNative.shared   // the app's address and name are set before a continued page is checked
        if let id = KitSpotlight.routeID(from: activity) { shared.open(id); return true }
        return ShellContinuity.shared.continueActivity(activity) || ShellContinuity.shared.openUniversalLink(activity)
    }

    /// The page's theme choice (account menu): «تلقائي» (the default) follows the
    /// device. The native bars follow it so they never disagree with the page. Under
    /// «تلقائي» the window stays unspecified, so the page's prefers-color-scheme keeps tracking.
    private var appliedThemePref = ""
    /// The page's appearance choice as last published («المزيد» marks it).
    @Published private(set) var themePref = "auto"
    /// «المزيد»'s «المظهر»: the page applies and stores it, then publishes it back, which moves the bars.
    func setPageTheme(_ pref: String) {
        guard ["auto", "light", "dark"].contains(pref) else { return }
        run("window.__nativeShell && window.__nativeShell.theme && window.__nativeShell.theme(\(Self.quote(pref)))")
    }
    private func applyTheme(_ pref: String?) {
        let p = pref ?? "auto"
        if themePref != p { themePref = p }
        let style: UIUserInterfaceStyle = p == "dark" ? .dark : p == "auto" ? .unspecified : .light
        // While «المزيد» is on screen the web view is out of the window, so its scene is not the only way to the windows.
        var windows = bridge.viewIfLoaded?.window?.windowScene?.windows ?? []
        if windows.isEmpty {
            windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        }
        guard p != appliedThemePref || windows.contains(where: { $0.overrideUserInterfaceStyle != style }) else { return }
        if !windows.isEmpty { appliedThemePref = p }
        for w in windows { w.overrideUserInterfaceStyle = style }
    }

    // MARK: Native → web

    func openDestination(_ id: String) {
        if id == ShellScript.accountID { run("window.__nativeShell && window.__nativeShell.account()") }
        else if id == ShellScript.searchID { openSearch() }
        else { run("window.__nativeShell && window.__nativeShell.dock(\(Self.quote(id)))") }
        if id != ShellScript.searchID { DuoTabLoading.shared.track(bridge.webView) }
    }
    func openSearch() { run("window.__nativeShell && window.__nativeShell.search()") }
    /// Web-first: a record asked for from outside opens the page's invoice log searched by its number.
    func findRecord(_ number: String) {
        guard let number = AdminLogic.recordQuery(number) else { return }
        run("window.__nativeShell && window.__nativeShell.find(\(Self.quote(number)))")
    }

    /// A destination asked for from outside the page (menu bar, ⌘ shortcut). Selected as a tap would be.
    func open(_ id: String) { whenSignedIn { self.request = ShellRequest(id: id) } }

    func whenSignedIn(_ action: @escaping () -> Void) {
        if signedIn { action() } else { pending.append(action) }
    }

    func pushPlacement() {
        ShellScript.placement = placement
        run("window.__nativeShell && window.__nativeShell.place(\(Self.quote(placement.rawValue)))")
    }

    /// What the rail capsule draws on the page's behalf right now (html[data-native-rail]).
    private(set) var railMark = ""
    func markRail(_ mark: String) {
        guard mark != railMark else { return }
        railMark = mark
        pushRailMark()
    }
    func pushRailMark() { run(ShellTabRail.markScript(railMark)) }

    /// iPad, Mac and Duo open: the split shell's sidebar is on screen, and its toolbar already has search. The page
    /// drops its own top-bar search (html[data-split-sidebar], STYLE below) and a native screen's toolbar drops its
    /// own (ShellRailButtons): one magnifier per screen. Re-applied on every page «ready» (a new document).
    @Published var splitSidebar = false { didSet { if splitSidebar != oldValue { pushSplitSidebar() } } }
    func pushSplitSidebar() {
        run(splitSidebar ? "document.documentElement.setAttribute('data-split-sidebar','1')"
                         : "document.documentElement.removeAttribute('data-split-sidebar')")
    }
    private var railOwner = ShellRailMarkOwner()
    /// A top-level web tab with this identity is on screen (its rail mark may be empty).
    func showRail(_ who: String, mark: String) { markRail(railOwner.show(who, mark: mark)) }
    /// That tab left the screen («المزيد», another tab, a native screen): its mark goes with it.
    func hideRail(_ who: String) { markRail(railOwner.hide(who)) }

    private func run(_ js: String) {
        bridge.webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private static func quote(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
        let arr = String(decoding: data, as: UTF8.self)
        return String(arr.dropFirst().dropLast())
    }
}

// MARK: - The page script (read the web's own dock; press its own controls)

enum ShellScript {
    static let handlerName = "nativeShell"
    static let moreID = "__more"
    static let accountID = "__account"
    static let searchID = "__search"
    static let liveID = "__live"
    /// Read at document start so a reload keeps the right chrome hidden.
    static var placement: ShellPlacement = .bare
    private static var handler: Handler?

    static func install(on webView: WKWebView) {
        let controller = webView.configuration.userContentController
        controller.removeScriptMessageHandler(forName: handlerName)
        let h = Handler()
        handler = h
        controller.add(h, name: handlerName)
        let js = source.replacingOccurrences(of: "__PLACEMENT__", with: placement.rawValue)
        controller.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // The first document may already be loading: run once now as well (idempotent).
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private final class Handler: NSObject, WKScriptMessageHandler {
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame else { return }
            let body = message.body
            Task { @MainActor in ShellModel.shared.receive(body) }
        }
    }

    // CSS: only hides the web dock the native chrome now provides, and only while
    // the page is inside the native shell (html[data-native-shell]).
    private static let source = #"""
    (function () {
      if (window.__nativeShell) return;
      var MH = window.webkit && window.webkit.messageHandlers;
      if (!MH || !MH.nativeShell) return;
      var root = document.documentElement;
      // The web app publishes its own destinations (src/native/nativeNav.ts):
      //   window.__nativeNav = { items:[{id,label,badge,symbol,tab,group}], active, themePref, search }
      //   window.__nativeNavActions = { open(id), account(), search() }
      // and fires 'native-nav' whenever they change. Signed out (or a role that gets no
      // native chrome) = no items: the page is shown bare.
      // A selector that starts with '[' is one more attribute of <html> itself: with the split shell's sidebar on
      // screen (data-split-sidebar) its toolbar search stands in for the page's top-bar search.
      var STYLE = [".phone-tabbar", ".duo-dock", ".hdr-tabbar-dup", ".ktk-install-sheet",
                   "[data-native-shell=\"split\"][data-split-sidebar] [data-rail-dup=\"search\"]"];
      function ensureStyle() {
        if (document.getElementById('native-shell-style')) return;
        var s = document.createElement('style');
        s.id = 'native-shell-style';
        s.textContent = STYLE.map(function (sel) { return 'html' + (sel.charAt(0) === '[' ? '' : '[data-native-shell] ') + sel + '{display:none!important}'; }).join('\n');
        (document.head || root).appendChild(s);
      }
      function place(p) {
        if (p) root.setAttribute('data-native-shell', p); else root.removeAttribute('data-native-shell');
        try { window.dispatchEvent(new CustomEvent('native-shell-place', { detail: p || '' })); } catch (e) {}
        schedule();
      }
      // Signed out the page publishes no __nativeNav (so no themePref): read the saved choice itself,
      // «تلقائي» (no saved choice) follows the device. The login screen is never forced light.
      function storedTheme() {
        try { var t = localStorage.getItem('ktk_theme'); if (t === 'light' || t === 'dark') return t; } catch (e) {}
        return 'auto';
      }
      function read() {
        var n = window.__nativeNav || {};
        var items = Array.isArray(n.items) ? n.items : [];
        return { dock: items.map(function (i) { return { id: String(i.id), label: String(i.label || i.id), badge: Number(i.badge) || 0,
                   symbol: String(i.symbol || 'square.grid.2x2'), tab: !!i.tab, group: String(i.group || '') }; }),
                 active: items.length ? (n.active || null) : null,
                 themePref: n.themePref || storedTheme(), search: !!n.search };
      }
      var last = '', timer = 0;
      function send() {
        timer = 0;
        var json = JSON.stringify(read());
        if (json === last) return;
        last = json;
        post(JSON.parse(json));
      }
      function schedule() { if (!timer) timer = setTimeout(send, 80); }
      function post(msg) { try { MH.nativeShell.postMessage(msg); } catch (e) {} }
      function watchReady() {
        var tries = 0;
        (function look() {
          var r = document.getElementById('root') || document.body;
          if (r && r.firstElementChild && r.textContent.trim().length > 0) {
            requestAnimationFrame(function () { requestAnimationFrame(function () { post({ kind: 'ready' }); }); });
            return;
          }
          if (++tries < 300) setTimeout(look, 100); else post({ kind: 'ready' });
        })();
      }
      function act(name, arg) { var a = window.__nativeNavActions; if (a && typeof a[name] === 'function') { a[name](arg); schedule(); } }
      window.__nativeShell = {
        place: place,
        dock: function (id) { act('open', id); },
        search: function () { act('search'); },
        account: function () { act('account'); },
        // «المظهر» from «المزيد»: the page's own key and its own cross-tab path (src/lib/theme.ts listens for
        // 'storage' on ktk_theme and re-applies), so the live page needs nothing new. It then publishes themePref back.
        theme: function (p) {
          if (p !== 'auto' && p !== 'light' && p !== 'dark') return;
          try { if (p === 'auto') localStorage.removeItem('ktk_theme'); else localStorage.setItem('ktk_theme', p); } catch (e) {}
          try { window.dispatchEvent(new StorageEvent('storage', { key: 'ktk_theme' })); } catch (e) {}
          last = ''; schedule();
        },
        // A record number from Siri, Shortcuts or Spotlight: the invoice log opens searched by it (App.tsx).
        find: function (q) { window.__nativePendingSearch = q; try { window.dispatchEvent(new CustomEvent('native-record-search', { detail: q })); } catch (e) {} },
        refresh: function () { last = ''; schedule(); }
      };
      function start() {
        ensureStyle();
        place('__PLACEMENT__');
        window.addEventListener('native-nav', schedule);
        // The native screens read the page's invoices/orders (src/native/nativeData.ts): tell them when those moved.
        var dataTimer = 0;
        window.addEventListener('native-data', function () {
          if (dataTimer) return;
          dataTimer = setTimeout(function () { dataTimer = 0; post({ kind: 'data' }); }, 400);
        });
        window.addEventListener('storage', schedule);
        schedule();
        watchReady();
      }
      if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
    })();
    """#
}

// MARK: - The slot that hosts the single web view

/// A container that takes the shared web view when it appears on screen.
final class WebSlotController: UIViewController {
    var placement: ShellPlacement = .bare
    /// iPhone tabs: the page ends above the glass tab bar, so no web control sits under it.
    var stopsAtBottomBar = false
    private var bottom: NSLayoutConstraint?
    private var bottomIsOverBar = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "ShellBackground") ?? .systemBackground
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        adopt()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        adopt()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // Safety net: a slot that is on screen while the web view is nowhere takes it.
        let web = ShellModel.shared.bridge
        if view.window != nil, web.viewIfLoaded?.window == nil { adopt() }
        pinBottom()
        // A fold or a sidebar can change the page's width without a window transition reaching
        // this slot (half-open iPhone Duo kept a squeezed home page). Any real size change of
        // the web view tells the page to lay out again, then checks that it did (the slot's own size is
        // watched too: a web view left at its old frame never reports a new size of its own).
        if web.parent === self {
            let size = web.view.bounds.size
            if size.width > 0, size != lastWebSize || view.bounds.size != lastSlotSize {
                lastWebSize = size
                lastSlotSize = view.bounds.size
                relayoutPage()
                verifyViewport()
            }
        }
    }
    private var lastWebSize: CGSize = .zero
    private var lastSlotSize: CGSize = .zero
    private var sides: (leading: NSLayoutConstraint, trailing: NSLayoutConstraint)?
    private var pendingCheck: DispatchWorkItem?
    private static let slots = NSHashTable<WebSlotController>.weakObjects()

    /// The window changed width class (Duo opened or closed): once the containers have been swapped, the
    /// slot now on screen takes the web view if it does not have it, and the page's width is checked.
    static func settle() {
        for delay in [0.35, 1.2] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                let web = ShellModel.shared.bridge
                let onScreen = slots.allObjects.filter { $0.viewIfLoaded?.window != nil && $0.mayAdopt }
                if let current = onScreen.first(where: { web.parent === $0 }) { current.verifyViewport() }
                else if let next = onScreen.first { next.adopt(); next.verifyViewport() }
            }
        }
    }

    private var mayAdopt: Bool {
        // iPhone Duo open is a regular window too, but it shows the tab slots with the app's own rail: only
        // iPad and Mac take the split slot.
        WebSlotPolicy.mayAdopt(placement: placement.rawValue,
                               regularWindow: viewIfLoaded?.window.map {
                                   $0.traitCollection.horizontalSizeClass == .regular && $0.traitCollection.userInterfaceIdiom != .phone
                               },
                               signedIn: ShellModel.shared.signedIn)
    }

    private func verifyViewport(attempt: Int = 0) {
        pendingCheck?.cancel()
        let check = DispatchWorkItem { [weak self] in
            let web = ShellModel.shared.bridge
            guard let self, web.parent === self, self.view.window != nil, let webView = web.webView else { return }
            webView.evaluateJavaScript("document.documentElement.clientWidth") { [weak self] value, _ in
                guard let self, web.parent === self else { return }
                let step = WebViewportRepair.step(slot: Double(self.view.bounds.width), web: Double(webView.bounds.width),
                                                  page: (value as? NSNumber)?.doubleValue, attempt: attempt)
                if step == .none { return }
                #if DEBUG
                NSLog("[NativeShell] viewport step=%@ slot=%.0f web=%.0f", String(describing: step), self.view.bounds.width, webView.bounds.width)
                #endif
                switch step {
                case .none: return
                case .relayout:
                    self.view.setNeedsLayout()
                    self.view.layoutIfNeeded()
                    self.relayoutPage()
                case .nudge:
                    // A one-point change of frame makes WebKit measure its viewport again.
                    self.sides?.trailing.constant = -1
                    self.view.layoutIfNeeded()
                    DispatchQueue.main.async { [weak self] in
                        self?.sides?.trailing.constant = 0
                        self?.view.layoutIfNeeded()
                        self?.relayoutPage()
                    }
                case .reattach:
                    web.willMove(toParent: nil)
                    web.view.removeFromSuperview()
                    web.removeFromParent()
                    self.adopt()
                }
                self.verifyViewport(attempt: attempt + 1)
            }
        }
        pendingCheck = check
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: check)
    }

    /// The page stops above the tab bar only while that bar runs along the bottom. When the
    /// system sets the tabs down the side (iPhone Duo closed), the page reaches the bottom edge.
    private var bottomOverBar: Bool {
        guard stopsAtBottomBar, let bar = tabBarController?.tabBar else { return false }
        let frame = bar.convert(bar.bounds, to: view)
        return ShellTabRail.tabsAtBottom(barVisible: !bar.isHidden && bar.alpha > 0.01, inWindow: bar.window != nil,
                                         width: Double(frame.width), height: Double(frame.height),
                                         minY: Double(frame.minY), midY: Double(view.bounds.midY))
    }

    private func pinBottom() {
        // Tabs down the side (iPhone Duo closed): the web tabs show the rail's top capsule then. Positive
        // evidence only (ShellTabRail.tabsOnSide): a missing, hidden or unplaced bar never counts as «side».
        if stopsAtBottomBar, view.window != nil {
            let bar = tabBarController?.tabBar
            let frame = bar.map { $0.convert($0.bounds, to: view) } ?? .zero
            let side = ShellTabRail.tabsOnSide(barVisible: bar.map { !$0.isHidden && $0.alpha > 0.01 } ?? false,
                                               inWindow: bar?.window != nil,
                                               width: Double(frame.width), height: Double(frame.height))
            if ShellModel.shared.tabsOnSide != side { DispatchQueue.main.async { ShellModel.shared.tabsOnSide = side } }
        }
        let web = ShellModel.shared.bridge
        guard web.parent === self, let current = bottom else { return }
        let overBar = bottomOverBar
        if overBar == bottomIsOverBar { return }
        current.isActive = false
        let b = web.view.bottomAnchor.constraint(equalTo: overBar ? view.safeAreaLayoutGuide.bottomAnchor : view.bottomAnchor)
        b.isActive = true
        bottom = b
        bottomIsOverBar = overBar
    }

    func adopt() {
        let model = ShellModel.shared
        let web = model.bridge
        Self.slots.add(self)
        guard mayAdopt else { return }
        model.placement = placement
        #if DEBUG
        NSLog("[NativeShell] adopt placement=%@ already=%d", placement.rawValue, web.parent === self ? 1 : 0)
        #endif
        guard web.parent !== self else { return }
        if web.parent != nil {
            web.willMove(toParent: nil)
            web.view.removeFromSuperview()
            web.removeFromParent()
        }
        addChild(web)
        web.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web.view)
        let bottomAnchor = stopsAtBottomBar ? view.safeAreaLayoutGuide.bottomAnchor : view.bottomAnchor
        let b = web.view.bottomAnchor.constraint(equalTo: bottomAnchor)
        bottom = b
        bottomIsOverBar = stopsAtBottomBar
        let leading = web.view.leadingAnchor.constraint(equalTo: view.leadingAnchor)
        let trailing = web.view.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        sides = (leading, trailing)
        NSLayoutConstraint.activate([
            // Inside the shell the page starts under the status bar, never behind it: the web
            // header has no safe-area padding of its own. Signed out, the page is shown as before.
            web.view.topAnchor.constraint(equalTo: placement == .bare ? view.topAnchor : view.safeAreaLayoutGuide.topAnchor),
            leading,
            trailing,
            b
        ])
        web.didMove(toParent: self)
        relayoutPage()
    }

    override func viewWillTransition(to size: CGSize, with coordinator: UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.relayoutPage() }
    }

    /// A page that measured itself while the web view was elsewhere (another slot, another
    /// screen of a foldable) can keep that layout: tell it, the way a window resize would.
    private func relayoutPage() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            guard let self, ShellModel.shared.bridge.parent === self else { return }
            guard let webView = ShellModel.shared.bridge.webView else { return }
            webView.setNeedsLayout()
            webView.layoutIfNeeded()
            webView.evaluateJavaScript("window.dispatchEvent(new Event('resize'))", completionHandler: nil)
        }
    }
}

struct WebSlot: UIViewControllerRepresentable {
    var placement: ShellPlacement
    var stopsAtBottomBar = false

    func makeUIViewController(context: Context) -> WebSlotController {
        let c = WebSlotController()
        c.placement = placement
        c.stopsAtBottomBar = stopsAtBottomBar
        return c
    }

    func updateUIViewController(_ c: WebSlotController, context: Context) {
        if c.placement != placement || c.stopsAtBottomBar != stopsAtBottomBar {
            c.placement = placement
            c.stopsAtBottomBar = stopsAtBottomBar
            if c.view.window != nil {
                // Re-pin with the new placement.
                let web = ShellModel.shared.bridge
                if web.parent === c {
                    web.willMove(toParent: nil); web.view.removeFromSuperview(); web.removeFromParent()
                }
                c.adopt()
            }
        }
    }
}


// MARK: - Icons for the web's destinations (visual only; unknown ones get a neutral glyph)

@MainActor
enum ShellSymbols {
    static func symbol(for id: String) -> String {
        switch id {
        case ShellScript.searchID: return "magnifyingglass"
        case ShellScript.moreID: return "ellipsis.circle"
        case ShellScript.accountID: return "person.crop.circle"
        case ShellScript.liveID: return "lock.iphone"
        default: return ShellModel.shared.destinations.first { $0.id == id }?.symbol ?? "square.grid.2x2"
        }
    }
}

// MARK: - SwiftUI root

struct ShellRoot: View {
    @ObservedObject var model: ShellModel
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var curtain = true

    var body: some View {
        ZStack {
            Group {
                if !model.signedIn {
                    WebSlot(placement: .bare).ignoresSafeArea()
                } else if sizeClass == .regular && UIDevice.current.userInterfaceIdiom != .phone {
                    SplitShell(model: model)
                } else {
                    // Duo closed: the system tab bar down the side. Duo open (regular width, iPhone): the same
                    // rail, drawn by the app (rules v1.1). No sidebar and no title bar on an iPhone.
                    TabsShell(model: model, railMode: sizeClass == .regular)
                }
            }
            if curtain {
                LaunchCurtain()
                    .transition(reduceMotion ? .opacity : .asymmetric(insertion: .identity,
                                                                     removal: .opacity.combined(with: .scale(scale: 1.08))))
                    .zIndex(1)
            }
        }
        .duoTabLoading()
        .duoTypeCap()
        .onChange(of: sizeClass) { _ in WebSlotController.settle() }
        .onReceive(model.$pageReady) { ready in if ready { lift(after: 0.35) } }
        .onAppear { lift(after: 15) }   // never hold the page hostage
        .tint(Color("ShellAccent"))
        .environment(\.layoutDirection, .rightToLeft)
        .environment(\.locale, Locale(identifier: "ar-u-nu-latn"))
    }

    private func lift(after delay: Double) {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            guard curtain else { return }
            withAnimation(reduceMotion ? .easeOut(duration: 0.2) : .spring(response: 0.6, dampingFraction: 0.9)) { curtain = false }
        }
    }
}

/// Holds the OS launch frame until the page has drawn, then lifts away (no second splash).
struct LaunchCurtain: View {
    // The same flat frame the OS already shows from LaunchScreen.storyboard, so the only
    // splash the person sees is the web one. No re-drawn letter, no second logo.
    var body: some View {
        // The picture is drawn INSIDE a layout-neutral frame. A bare `scaledToFill` image reports
        // its filled size (the splash is square, so a screen-high width), which made the ZStack of
        // ShellRoot wider than the window while the curtain was up: the page was laid out and
        // clipped at that wider width, then jumped into place when the curtain lifted.
        Color.clear
            .overlay { Image("Splash").resizable().scaledToFill() }
            .clipped()
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }
}

private func selectionHaptic() {
    UISelectionFeedbackGenerator().selectionChanged()
}

/// iPhone (and Duo closed): the system tab bar.
struct TabsShell: View {
    @ObservedObject var model: ShellModel
    /// iPhone Duo open: the same rail as closed, drawn by the app (rules v1.1).
    var railMode = false
    @State private var selection = ""
    @State private var morePath = NavigationPath()

    var body: some View {
        Group { if railMode { railBody } else { tabView } }
        .onDisappear { if railMode { model.customRail = false } }
        .onChange(of: railMode) { on in model.customRail = on }
        .onAppear {
            model.customRail = railMode
            // Folded while «شاشة القفل» was on screen: it stays on screen.
            if model.lockPageOpen {
                selection = ShellScript.moreID
                morePath = NavigationPath([ShellScript.liveID])
                return
            }
            if selection.isEmpty { selection = model.tabs.first?.id ?? "" }; follow(model.active)
        }
        .onChange(of: morePath.count) { if $0 == 0 { model.lockPageOpen = false } }
        .onReceive(model.$active) { follow($0) }
        .onReceive(model.$request) { r in
            guard let r else { return }
            model.lockPageOpen = false
            if model.tabs.contains(where: { $0.id == r.id }) {
                if selection == r.id { model.openDestination(r.id) } else { choose(r.id) }
            } else {
                selection = ShellScript.moreID
                morePath = NavigationPath([r.id])
            }
        }
    }

    private var moreBadge: Int { model.moreItems.reduce(0) { $0 + $1.badge } }

    private var railTabs: [DuoRailTab] {
        model.tabs.map { DuoRailTab(id: $0.id, symbol: ShellSymbols.symbol(for: $0.id), label: $0.label, badge: $0.badge) }
            + [DuoRailTab(id: ShellScript.moreID, symbol: ShellSymbols.symbol(for: ShellScript.moreID), label: "المزيد", badge: moreBadge)]
    }

    /// The rail's two capsules around the page. Only the selected tab is built: the one web view moves into the
    /// slot that appears, exactly as the tab bar does it.
    private var railBody: some View {
        DuoRailShell(tabs: railTabs, selection: selection, select: { choose($0) }) {
            ZStack {
                if selection == ShellScript.moreID {
                    MoreView(model: model, path: $morePath)
                } else if let item = model.tabs.first(where: { $0.id == selection }) {
                    AdminContent(model: model, id: item.id, placement: .tabs, stopsAtBottomBar: true)
                        .id(item.id)
                }
            }
        } commands: {
            ShellRailButtons()
            // Never an empty capsule: with no search and no alerts, the account stays in reach.
            if ShellRailButtons.drawnCount() == 0 {
                Button {
                    UISelectionFeedbackGenerator().selectionChanged()
                    model.openDestination(ShellScript.accountID)
                } label: { Image(systemName: "person.crop.circle") }
                .accessibilityLabel("الحساب والإعدادات")
            }
        }
    }

    private var tabView: some View {
        TabView(selection: Binding(get: { selection }, set: choose)) {
            ForEach(model.tabs) { item in
                AdminContent(model: model, id: item.id, placement: .tabs, stopsAtBottomBar: true)
                    .tabItem { Label(item.label, systemImage: ShellSymbols.symbol(for: item.id)) }
                    .tag(item.id)
                    .badge(item.badge)
            }
            MoreView(model: model, path: $morePath)
                .tabItem { Label("المزيد", systemImage: ShellSymbols.symbol(for: ShellScript.moreID)) }
                .tag(ShellScript.moreID)
                .badge(moreBadge)
        }
    }

    private func choose(_ new: String) {
        if new == selection {
            if new == ShellScript.moreID { morePath = NavigationPath() }   // re-tap: back to the list
            return
        }
        selection = new
        model.lockPageOpen = false
        selectionHaptic()
        if new == ShellScript.moreID { morePath = NavigationPath() } else { model.openDestination(new) }
    }

    /// The page moved on its own (a card, a link): the tab follows, without navigating again.
    private func follow(_ active: String?) {
        guard let active, selection != ShellScript.moreID, active != selection,
              model.tabs.contains(where: { $0.id == active }) else { return }
        selection = active
    }
}

/// «المزيد»: the rest of the teacher's destinations, search, and the account.
/// «المظهر» in «المزيد»: تلقائي / نهاري / ليلي, the same three choices as the site's own control (ThemeSwitcher).
struct ShellThemePicker: View {
    @ObservedObject private var shell = ShellModel.shared
    var body: some View {
        Picker("المظهر", selection: Binding(get: { shell.themePref }, set: { selectionHaptic(); shell.setPageTheme($0) })) {
            Text("تلقائي").tag("auto")
            Text("نهاري").tag("light")
            Text("ليلي").tag("dark")
        }
        .pickerStyle(.segmented)
        .accessibilityLabel("المظهر")
    }
}

struct MoreView: View {
    @ObservedObject var model: ShellModel
    @Binding var path: NavigationPath

    var body: some View {
        NavigationStack(path: $path) {
            List {
                // The first-use hint is an ordinary row at the top of this list: it never covers a page,
                // a bar, a button or the tab bar.
                AppQuickAccessTipRow()
                ForEach(model.grouped(model.moreItems), id: \.title) { g in
                    Section(g.title) {
                        ForEach(g.items) { item in
                            NavigationLink(value: item.id) { ShellRow(item: item) }
                        }
                    }
                }
                if model.canSearch && !model.tabsOnSide && !model.customRail {
                    Section {
                        NavigationLink(value: ShellScript.searchID) {
                            ShellRow(item: ShellNavItem(id: ShellScript.searchID, label: "بحث سريع", badge: 0))
                        }
                    }
                }
                Section { ShellThemePicker() }
                if AdminNative.shared.role != nil {
                    Section {
                        NavigationLink(value: ShellScript.liveID) {
                            ShellRow(item: ShellNavItem(id: ShellScript.liveID, label: "شاشة القفل", badge: 0), neutral: true)
                        }
                    }
                }
                Section {
                    NavigationLink(value: ShellScript.accountID) {
                        ShellRow(item: ShellNavItem(id: ShellScript.accountID, label: "الحساب والإعدادات", badge: 0), neutral: true)
                    }
                } footer: {
                    Text("الإعدادات وتسجيل الخروج — كما في الموقع.")
                }
            }
            .navigationTitle("المزيد")
            // Duo closed: the rail keeps the same two capsules on every tab (search above the tabs).
            .toolbar {
                if model.tabsOnSide && model.canSearch {
                    ToolbarItem(placement: .primaryAction) {
                        Button { path.append(ShellScript.searchID) } label: { Image(systemName: "magnifyingglass") }
                            .accessibilityLabel("بحث")
                    }
                }
            }
            // Shown once (MaxDisplayCount 1). It is done for good once the list has been seen: this also
            // covers an app that reopens with «المزيد» already selected, where no tab change fires.
            .onAppear { AppQuickAccessTipRow.markSeen() }
            .onDisappear { AppQuickAccessTipRow.done() }
            .navigationDestination(for: String.self) { id in
                if id == ShellScript.liveID {
                    AdminLiveSettingsView()
                        // The same top capsule as every page opened from here (Duo closed).
                        .toolbar { if !model.customRail { ToolbarItemGroup(placement: .primaryAction) { ShellRailButtons() } } }
                        .onAppear { model.lockPageOpen = true }
                } else {
                // A web page pushed here starts BELOW the navigation bar. It used to run under it (the default
                // ignored edges include the top), so the web slot's opaque launch navy and the page itself sat
                // behind the bar's title and hid it (dark title on navy in the light appearance); the strip
                // painted below it never showed. Native screens keep their own edges.
                AdminContent(model: model, id: id, placement: .stack, stopsAtBottomBar: true,
                             ignoredEdges: AdminScreen.screen(for: id, role: AdminNative.shared.role) == nil ? [.bottom] : [.top, .bottom],
                             embedded: true)
                    // Under the bar the strip follows the appearance, so the title is always read on the system background.
                    .background(Color(.systemBackground).ignoresSafeArea(edges: .top))
                    .navigationTitle(model.label(for: id))
                    .navigationBarTitleDisplayMode(.inline)
                    // A web page opened from «المزيد» carries the rail's top capsule (search, alerts), as in الجدول.
                    // A native screen has its own (AdminToolbar), so it is not doubled.
                    .toolbar {
                        if AdminScreen.screen(for: id, role: AdminNative.shared.role) == nil && !model.customRail {
                            ToolbarItemGroup(placement: .primaryAction) { ShellRailButtons() }
                        }
                    }
                    .onAppear {
                        selectionHaptic()
                        // The account sheet and search open over the page the teacher was on.
                        model.openDestination(id)
                    }
                    // A new screen asked for while another is pushed is a new view, so it opens too.
                    .id(id)
                }
            }
        }
    }
}

struct ShellRow: View {
    let item: ShellNavItem
    var neutral = false
    var body: some View {
        HStack(spacing: 12) {
            IconTile(symbol: ShellSymbols.symbol(for: item.id), neutral: neutral)
            Text(item.label)
            Spacer(minLength: 8)
            if item.badge > 0 {
                Text(item.badge > 99 ? "99+" : "\(item.badge)")
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background(Capsule().fill(Color.accentColor))
                    .foregroundStyle(.white)
                    .accessibilityLabel("\(item.badge) جديدة")
            }
        }
    }
}

/// iPad, Mac and Duo open: a sidebar with every destination.
struct SplitShell: View {
    @ObservedObject var model: ShellModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var visibility: NavigationSplitViewVisibility = .all
    @State private var hingeSidebarWidth: CGFloat?
    @State private var width: CGFloat = 0

    /// Too narrow for the sidebar and the page side by side (an iPad in portrait, a narrow
    /// Stage Manager window): the sidebar slides over the page, so it gives the page back once
    /// a destination is chosen. A hinge always keeps both columns. 900: an 11" iPad in portrait
    /// (834) slides the sidebar over; an iPhone Duo opened flat (951) keeps both columns.
    private var overlaysPage: Bool { Self.overlays(width: width, hinge: hingeSidebarWidth) }
    private static func overlays(width: CGFloat, hinge: CGFloat?) -> Bool { width > 0 && width < 900 && hinge == nil }

    var body: some View {
        NavigationSplitView(columnVisibility: $visibility) {
            List(selection: Binding(get: { model.lockPageOpen ? ShellScript.liveID : model.active }, set: choose)) {
                ForEach(model.grouped(model.destinations), id: \.title) { g in
                    Section(g.title) {
                        ForEach(g.items) { item in ShellRow(item: item).tag(Optional(item.id)) }
                    }
                }
                Section {
                    ShellRow(item: ShellNavItem(id: ShellScript.accountID, label: "الحساب والإعدادات", badge: 0), neutral: true)
                        .tag(Optional(ShellScript.accountID))
                    if AdminNative.shared.role != nil {
                        ShellRow(item: ShellNavItem(id: ShellScript.liveID, label: "شاشة القفل", badge: 0), neutral: true)
                            .tag(Optional(ShellScript.liveID))
                    }
                }
            }
            .navigationTitle(ShellBrand.name)
            .toolbar {
                if model.canSearch {
                    ToolbarItem(placement: .primaryAction) {
                        Button { model.openSearch() } label: { Image(systemName: "magnifyingglass") }
                            .accessibilityLabel("بحث سريع")
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 240, ideal: hingeSidebarWidth ?? 280, max: max(340, hingeSidebarWidth ?? 0))
        } detail: {
            // Top and bottom, plus a thin screen-edge side: the sidebar reports itself as a wide side
            // safe area, so the page still stops at it rather than run underneath (SplitDetailEdges).
            Group {
                if model.lockPageOpen {
                    NavigationStack { AdminLiveSettingsView() }
                } else {
                    GeometryReader { g in
                        AdminContent(model: model, id: model.active ?? "", placement: .split, ignoredEdges: SplitDetailEdges.ignored(g.safeAreaInsets))
                    }
                }
            }
                .toolbar(.hidden, for: .navigationBar)
                // Never floating over the page: a title bar above it while the sidebar is away.
                .duoMenuBar(shown: visibility == .detailOnly, title: model.lockPageOpen ? "شاشة القفل" : model.label(for: model.active ?? "")) {
                    selectionHaptic()
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { visibility = .all }
                }
        }
        .navigationSplitViewStyle(.balanced)
        .background(HingeReader(sidebarWidth: $hingeSidebarWidth))
        .background(GeometryReader { g in
            Color.clear
                .onAppear {
                    width = g.size.width
                    if overlaysPage { visibility = .detailOnly }
                    // A split view ignores a visibility set before its first layout: say it again once laid out.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                        if overlaysPage { visibility = .detailOnly }
                    }
                }
                .onChange(of: g.size.width) { w in
                    width = w
                    visibility = Self.overlays(width: w, hinge: hingeSidebarWidth) ? .detailOnly : .all
                }
                .onChange(of: hingeSidebarWidth) { h in
                    visibility = Self.overlays(width: g.size.width, hinge: h) ? .detailOnly : .all
                }
        })
        .onReceive(model.$request) { r in
            guard let r else { return }
            model.lockPageOpen = false
            choose(r.id)
        }
        .onChange(of: model.active) { _ in model.lockPageOpen = false }
        // The sidebar on screen owns search: the page's top bar and a native screen's toolbar drop theirs.
        .onAppear { model.splitSidebar = visibility != .detailOnly }
        .onChange(of: visibility) { v in model.splitSidebar = v != .detailOnly }
        .onDisappear { model.splitSidebar = false }
    }

    private func choose(_ id: String?) {
        guard let id else { return }
        if id == ShellScript.liveID {
            selectionHaptic()
            model.lockPageOpen = true
            if overlaysPage { withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { visibility = .detailOnly } }
            return
        }
        let wasLockPage = model.lockPageOpen
        model.lockPageOpen = false
        if !wasLockPage && id != ShellScript.accountID && id == model.active { return }
        selectionHaptic()
        model.openDestination(id)
        if overlaysPage { withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { visibility = .detailOnly } }
    }
}

/// The split view's detail column carries a side safe area on both sides: the sidebar's side is a wide inset (240 pt
/// or more), the other side is the screen's own edge. A half-open iPhone Duo reports about 20 pt there, and a page
/// that stopped at it left a pure-black strip down that edge. The page runs to a thin screen-edge inset instead (the
/// web view keeps its text inside the safe area itself); the sidebar's side still stops the page, and so does the
/// open Duo's clock column (about 84 pt), which stays the page's own reserve.
enum SplitDetailEdges {
    static let screenEdgeMax: CGFloat = 32
    static func ignored(_ insets: EdgeInsets) -> Edge.Set {
        var edges: Edge.Set = .vertical
        if insets.leading > 0 && insets.leading <= screenEdgeMax { edges.insert(.leading) }
        if insets.trailing > 0 && insets.trailing <= screenEdgeMax { edges.insert(.trailing) }
        return edges
    }
}

/// iPhone Duo open: when the screen reports a vertical division (the hinge), the
/// sidebar ends exactly at it, so the hinge falls between the two columns and
/// never across a control. Verified against the iOS 27.2 SDK: UIView.reservedRegions(kind: .division).
struct HingeReader: UIViewRepresentable {
    @Binding var sidebarWidth: CGFloat?

    func makeUIView(context: Context) -> Probe { Probe { sidebarWidth = $0 } }
    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        let report: (CGFloat?) -> Void
        private var lastValue: CGFloat?? = .none
        init(report: @escaping (CGFloat?) -> Void) {
            self.report = report
            super.init(frame: .zero)
            isUserInteractionEnabled = false
        }
        required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            var width: CGFloat?
            if #available(iOS 27.1, *) {
                let bounds: CGRect = self.bounds
                var best: CGRect?
                for region in reservedRegions(kind: .division) where region.isActive {
                    let r: CGRect = region.frame.intersection(bounds)
                    guard r.height > r.width, r.width > 0 else { continue }
                    if best == nil || r.height > best!.height { best = r }
                }
                if let d = best {
                    // RTL: the sidebar sits on the right of the hinge.
                    let rtl: Bool = effectiveUserInterfaceLayoutDirection == .rightToLeft
                    let w: CGFloat = rtl ? bounds.maxX - d.maxX : d.minX
                    if w >= 200 { width = w }
                }
            }
            if case .some(let previous) = lastValue, previous == width { return }
            lastValue = .some(width)
            DispatchQueue.main.async { [report] in report(width) }
        }
    }
}


/// One quiet tile per destination: the brand colour for every screen, neutral grey for the account row.
struct IconTile: View {
    let symbol: String
    var neutral = false
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 29
    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: side * 0.5, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: side, height: side)
            .background(
                RoundedRectangle(cornerRadius: side * 0.26, style: .continuous)
                    .fill((neutral ? Color.gray : ShellBrand.primary).gradient)
            )
            .accessibilityHidden(true)
    }
}

/// Root view controller for the scene.
final class ShellHostingController: UIHostingController<ShellRoot> {
    init() {
        super.init(rootView: ShellRoot(model: ShellModel.shared))
        // The page handles the keyboard itself, as it did before the shell.
        if #available(iOS 16.4, *) { safeAreaRegions = .container }
    }
    @MainActor required dynamic init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.semanticContentAttribute = .forceRightToLeft
        view.backgroundColor = UIColor(named: "ShellBackground") ?? .systemBackground
    }
}

// MARK: - Menu bar (Mac) and keyboard shortcuts (iPad, Mac)

/// «انتقال» in the Mac menu bar, also listed when ⌘ is held on an iPad keyboard: ⌘1…⌘7 for the
/// teacher's destinations, ⌘K for quick search. Rebuilt whenever the destinations change.
@MainActor
enum ShellMenu {
    static let identifier = UIMenu.Identifier(ShellBrand.menuID)

    static func build(_ builder: UIMenuBuilder) {
        let model = ShellModel.shared
        guard builder.system == .main, model.signedIn else { return }
        let items: [UIMenuElement] = model.destinations.prefix(9).enumerated().map { i, item in
            UIKeyCommand(title: item.label, image: UIImage(systemName: ShellSymbols.symbol(for: item.id)),
                         action: #selector(AppDelegate.shellOpen(_:)), input: "\(i + 1)",
                         modifierFlags: .command, propertyList: item.id)
        }
        var tools: [UIMenuElement] = []
        if model.canSearch {
            tools.append(UIKeyCommand(title: "بحث سريع", image: UIImage(systemName: "magnifyingglass"),
                                      action: #selector(AppDelegate.shellOpen(_:)), input: "k",
                                      modifierFlags: .command, propertyList: ShellScript.searchID))
        }
        tools.append(UICommand(title: "الحساب والإعدادات", image: UIImage(systemName: "person.crop.circle"),
                               action: #selector(AppDelegate.shellOpen(_:)), propertyList: ShellScript.accountID))
        let menu = UIMenu(title: "انتقال", identifier: identifier, children: [
            UIMenu(options: .displayInline, children: items),
            UIMenu(options: .displayInline, children: tools)
        ])
        builder.remove(menu: identifier)
        builder.insertSibling(menu, afterMenu: .view)
    }
}

#if DEBUG
/// Debug-only hooks for simulator review; not compiled into release builds.
@MainActor
enum ShellDebug {
    static func readyHook(signedIn: Bool) {
        guard UserDefaults.standard.bool(forKey: "AdminDemo"), !signedIn else { return }
        ShellModel.shared.bridge.webView?.evaluateJavaScript("if(!/demo=1/.test(location.search)){location.replace(location.origin+'/?demo=1')}", completionHandler: nil)
    }
}
#endif

@available(iOS 17.0, *)
private struct AppQuickAccessTip: Tip {
    var title: Text { Text("أقسام إضافية") }
    var message: Text? { Text("هنا الفواتير والمخزون وطلبات العملاء وبقية الأقسام.") }
    var image: Image? { Image(systemName: "ellipsis.circle") }
    /// Shown once in the life of the install, whether or not it was closed.
    var options: [TipOption] { [Tips.MaxDisplayCount(1)] }
}

/// The hint as an inline row at the top of «المزيد» (TipKit's own card, with its close button).
/// Closing it invalidates the tip (TipKit does that for an inline card); tapping it or leaving the list does too.
struct AppQuickAccessTipRow: View {
    private static let seenKey = "AppQuickAccessTipSeen"

    var body: some View {
        if #available(iOS 17.0, *) {
            TipView(AppQuickAccessTip())
                .onTapGesture { Self.done() }
                .listRowInsets(EdgeInsets(top: 4, leading: 8, bottom: 4, trailing: 8))
                .listRowBackground(Color.clear)
        }
    }

    /// The list is on screen. If it had already been seen in an earlier run (the app reopened with
    /// «المزيد» selected), the hint is finished now; otherwise this first showing is its one display.
    static func markSeen() {
        if UserDefaults.standard.bool(forKey: seenKey) { done() }
        UserDefaults.standard.set(true, forKey: seenKey)
    }

    static func done() {
        if #available(iOS 17.0, *) { AppQuickAccessTip().invalidate(reason: .actionPerformed) }
    }
}

// MARK: - The side bar's top capsule (iPhone Duo closed), as in الجدول

/// Search and notifications next to a screen's «المزيد» menu, the way الجدول lays out its
/// toolbar. On iPhone Duo closed the system sets the tab bar down the trailing side and stacks
/// this group in its own glass capsule at the top, above the tabs. A button shows only when the
/// page offers it, and the bell never repeats a tab that is already in the tab bar.
struct ShellRailButtons: View {
    /// Off where the screen already has its own bell (مجال).
    var bell = true
    @ObservedObject private var shell = ShellModel.shared

    private var alerts: ShellNavItem? { Self.alertsItem(in: shell) }

    static func alertsItem(in shell: ShellModel) -> ShellNavItem? {
        let keys = ["notification", "alert", "inbox", "bell", "إشعار", "تنبيه"]
        return shell.destinations.first { item in
            !shell.tabs.contains(where: { $0.id == item.id })
                && keys.contains { item.id.lowercased().contains($0) || item.label.contains($0) }
        }
    }

    /// How many buttons this capsule draws right now (plus any the caller adds next to it).
    static func drawnCount(bell: Bool = true, extra: Int = 0, shell: ShellModel = .shared) -> Int {
        ShellTabRail.drawn(search: shell.canSearch, alerts: bell && alertsItem(in: shell) != nil, extra: extra)
    }
    /// The page's mark for what the capsule draws (see ShellTabRail.mark). `ownBell`: a bell the caller draws.
    static func railMark(bell: Bool = true, ownBell: Bool = false, shell: ShellModel = .shared) -> String {
        ShellTabRail.mark(tabsOnSide: shell.tabsOnSide || shell.customRail, search: shell.canSearch,
                          bell: ownBell || (bell && alertsItem(in: shell) != nil))
    }

    var body: some View {
        // The split shell's sidebar already shows search in its own toolbar: never a second magnifier beside it.
        if shell.canSearch && !shell.splitSidebar {
            Button {
                UISelectionFeedbackGenerator().selectionChanged()
                shell.openSearch()
            } label: { Image(systemName: "magnifyingglass") }
            .accessibilityLabel("بحث")
        }
        if bell, let alerts {
            Button {
                UISelectionFeedbackGenerator().selectionChanged()
                shell.open(alerts.id)
            } label: { Image(systemName: alerts.badge > 0 ? "bell.badge" : "bell") }
            .accessibilityLabel(alerts.badge > 0 ? "\(alerts.label)، \(alerts.badge) جديدة" : alerts.label)
        }
    }
}

/// On iOS 26 and later: the options button stands in its own glass circle at the top of the side
/// bar, with search and alerts in a capsule beneath it, then the tabs. Earlier systems keep one group.
struct ShellRailSpacer: ToolbarContent {
    var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .primaryAction)
        }
    }
}
