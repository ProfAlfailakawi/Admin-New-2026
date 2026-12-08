import SwiftUI
import AppKit
import WebKit
import UniformTypeIdentifiers

// MARK: - The one web view of the window, and everything a hosted page needs from a Mac app
//
// Sign-in, dialogs, file choosers, popups, downloads and printing are all answered here, inside the app's own
// window. Only the window's own page (main frame) is held to the navigation list; anything else opens in the
// default browser.

struct MacPopup: Identifiable {
    let id = UUID()
    let webView: WKWebView
}

struct MacToast: Identifiable, Equatable {
    let id = UUID()
    var text: String
    var symbol: String = "checkmark.circle.fill"
    var file: URL? = nil
    var isError = false
}

@MainActor
final class MacWebHost: NSObject, ObservableObject {
    static let shellHandler = "nativeShell"
    static let printHandler = "macPrint"
    static let signInHandler = "macGoogleSignIn"

    @Published private(set) var loading = true
    @Published private(set) var progress: Double = 0
    /// The page could not be loaded at all (nothing to show under it).
    @Published private(set) var failure: KitError?
    @Published private(set) var canGoBack = false
    @Published private(set) var canGoForward = false
    @Published var popup: MacPopup?
    @Published var toast: MacToast?

    private let view: WKWebView
    /// Optional on purpose: the shared native screens read it the way they do on iOS.
    var webView: WKWebView? { view }
    var mainView: WKWebView { view }

    private var observers: [NSKeyValueObservation] = []
    private var placement = ""
    private let signIn = MacGoogleSignIn()
    private var signingIn = false
    private var downloadTargets: [ObjectIdentifier: URL] = [:]

    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.applicationNameForUserAgent = "AlturathAdminMac"
        configuration.preferences.isElementFullscreenEnabled = true
        view = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        let controller = configuration.userContentController
        let relay = Relay(host: self)
        controller.add(relay, name: Self.shellHandler)
        controller.add(relay, name: Self.printHandler)
        controller.addScriptMessageHandler(relay, contentWorld: .page, name: Self.signInHandler)
        controller.addUserScript(WKUserScript(source: MacPageScripts.signIn, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addUserScript(WKUserScript(source: MacPageScripts.print, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        controller.addUserScript(WKUserScript(source: MacPageScripts.shell, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.allowsMagnification = true
        #if DEBUG
        view.isInspectable = true
        #endif
        observers = [
            view.observe(\.estimatedProgress, options: [.new]) { [weak self] v, _ in Task { @MainActor in self?.progress = v.estimatedProgress } },
            view.observe(\.canGoBack, options: [.new]) { [weak self] v, _ in Task { @MainActor in self?.canGoBack = v.canGoBack } },
            view.observe(\.canGoForward, options: [.new]) { [weak self] v, _ in Task { @MainActor in self?.canGoForward = v.canGoForward } },
            view.observe(\.isLoading, options: [.new]) { [weak self] v, _ in Task { @MainActor in self?.loading = v.isLoading } },
        ]
        MacInvoiceFiles.clean()
        loadHome()
    }

    // MARK: Commands

    func loadHome() {
        failure = nil
        view.load(URLRequest(url: AdminConfig.baseURL, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 45))
    }

    func reload() {
        if failure != nil || view.url == nil { loadHome() } else { view.reload() }
    }

    func back() { if view.canGoBack { view.goBack() } }
    func forward() { if view.canGoForward { view.goForward() } }
    func openInBrowser() { NSWorkspace.shared.open(view.url ?? AdminConfig.baseURL) }
    func run(_ js: String) { view.evaluateJavaScript(js, completionHandler: nil) }

    func setPlacement(_ p: String) {
        guard p != placement else { return }
        placement = p
        run("window.__nativeShell && window.__nativeShell.place(\(ShellModel.quote(p)))")
    }

    /// The system print panel for the page (it also saves a PDF).
    func printPage(_ target: WKWebView? = nil) {
        let web = target ?? view
        let info = (NSPrintInfo.shared.copy() as? NSPrintInfo) ?? NSPrintInfo.shared
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.isHorizontallyCentered = true
        info.topMargin = 28; info.bottomMargin = 28; info.leftMargin = 24; info.rightMargin = 24
        let op = web.printOperation(with: info)
        op.showsPrintPanel = true
        op.showsProgressPanel = true
        op.view?.frame = web.bounds
        if let window = web.window { op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil) }
        else { op.run() }
    }

    /// Everything the site stored on this Mac (the sign-in included) is removed, then the page starts again.
    func eraseWebsiteData() async {
        let store = view.configuration.websiteDataStore
        await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        loadHome()
    }

    func say(_ text: String, symbol: String = "checkmark.circle.fill", file: URL? = nil, isError: Bool = false) {
        toast = MacToast(text: text, symbol: symbol, file: file, isError: isError)
    }

    // MARK: Messages from the page

    fileprivate func received(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame || message.name == Self.printHandler else { return }
        switch message.name {
        case Self.shellHandler:
            guard message.webView === view else { return }
            ShellModel.shared.receive(message.body)
        case Self.printHandler:
            printPage(message.webView)
        default: break
        }
    }

    /// The page asked to sign in with Google (its own button, through the same plugin call the iPhone app answers).
    fileprivate func signInRequested(_ message: WKScriptMessage) async -> (Any?, String?) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, message.webView === view, origin.protocol == "https",
              MacNavigation.inAppHosts.contains(origin.host.lowercased()) else { return (nil, "not-allowed") }
        guard !signingIn else { return (nil, "sign-in-in-progress") }
        signingIn = true
        defer { signingIn = false }
        do {
            return (try await signIn.idToken(anchor: view.window), nil)
        } catch let f as MacGoogleOAuth.Failure {
            if f != .cancelled { say(f.message, symbol: "exclamationmark.triangle.fill", isError: true) }
            return (nil, f == .cancelled ? "cancelled" : "google-sign-in-failed")
        } catch {
            say(MacGoogleOAuth.Failure.network.message, symbol: "exclamationmark.triangle.fill", isError: true)
            return (nil, "google-sign-in-failed")
        }
    }

    /// The content controller keeps its handlers alive: this small object stands between it and the host.
    private final class Relay: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
        weak var host: MacWebHost?
        init(host: MacWebHost) { self.host = host }
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
            MainActor.assumeIsolated { self.host?.received(message) }
        }
        func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
            Task { @MainActor in
                guard let host = self.host else { replyHandler(nil, "unavailable"); return }
                let (value, error) = await host.signInRequested(message)
                replyHandler(value, error)
            }
        }
    }

    private var window: NSWindow? { view.window ?? NSApp.keyWindow ?? NSApp.mainWindow }
}

// MARK: - Navigation, downloads

extension MacWebHost: WKNavigationDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, preferences: WKWebpagePreferences,
                 decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        if action.shouldPerformDownload { decisionHandler(.download, preferences); return }
        let url = action.request.url
        // nil target = the page asked for a new window; a popup's own page is a main frame too.
        switch MacNavigation.decide(url: url, isMainFrame: action.targetFrame?.isMainFrame) {
        case .allow:
            decisionHandler(.allow, preferences)
        case .external:
            if let url { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel, preferences)
            closeIfEmpty(webView)
        case .cancel:
            decisionHandler(.cancel, preferences)
            closeIfEmpty(webView)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased() ?? ""
        if disposition.hasPrefix("attachment") || !response.canShowMIMEType { decisionHandler(.download) } else { decisionHandler(.allow) }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === view { failure = nil }
    }

    /// A new document (a reload, a sign-out) starts bare: put it back in the place the window is showing.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === view, !placement.isEmpty {
            run("window.__nativeShell && window.__nativeShell.place(\(ShellModel.quote(placement)))")
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(webView, error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(webView, error) }

    private func failed(_ webView: WKWebView, _ error: Error) {
        let ns = error as NSError
        // Cancelled on purpose, or the load became a download: not a failure.
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        if ns.domain == "WebKitErrorDomain" && (ns.code == 102 || ns.code == 204) { return }
        guard webView === view else { return }
        // A page is already on screen: keep it, say what happened. Nothing on screen: the designed failure state.
        if view.url == nil || view.url?.absoluteString == "about:blank" || !ShellModel.shared.pageReady { failure = KitAPI.classify(error) }
        else { say(KitAPI.classify(error).message, symbol: "wifi.exclamationmark", isError: true) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === view { reload() } else { popup = nil }
    }

    /// A popup that was only a way to leave the app (an outside link) has nothing to show: close it.
    private func closeIfEmpty(_ webView: WKWebView) {
        guard let p = popup, p.webView === webView, webView.url == nil, !webView.isLoading else { return }
        popup = nil
    }

    // Downloads: a save panel that starts in Downloads.

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let panel = NSSavePanel()
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        panel.nameFieldStringValue = suggestedFilename.isEmpty ? "download" : suggestedFilename
        panel.canCreateDirectories = true
        panel.prompt = "حفظ"
        panel.title = "حفظ الملف"
        let answer: NSApplication.ModalResponse
        if let window { answer = await panel.beginSheetModal(for: window) } else { answer = panel.runModal() }
        guard answer == .OK, let url = panel.url else { return nil }
        // The panel already asked before replacing; the download itself refuses an existing file.
        try? FileManager.default.removeItem(at: url)
        downloadTargets[ObjectIdentifier(download)] = url
        return url
    }

    func downloadDidFinish(_ download: WKDownload) {
        let url = downloadTargets.removeValue(forKey: ObjectIdentifier(download))
        if let url {
            DistributedNotificationCenter.default().post(name: Notification.Name("com.apple.DownloadFileFinished"), object: url.path)
            say("حُفظ «\(url.lastPathComponent)»", symbol: "arrow.down.circle.fill", file: url)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadTargets.removeValue(forKey: ObjectIdentifier(download))
        if (error as NSError).code == NSURLErrorCancelled { return }
        say("تعذّر تنزيل الملف.", symbol: "exclamationmark.triangle.fill", isError: true)
    }
}

// MARK: - Dialogs, file choosers, popups, media

extension MacWebHost: WKUIDelegate {
    private func alert(_ message: String, buttons: [String], field: String? = nil, from webView: WKWebView, done: @escaping (NSApplication.ModalResponse, String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = ShellBrand.name
        alert.informativeText = message
        alert.alertStyle = .informational
        buttons.forEach { alert.addButton(withTitle: $0) }
        var input: NSTextField?
        if let field {
            let t = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
            t.stringValue = field
            t.alignment = .right
            alert.accessoryView = t
            alert.window.initialFirstResponder = t
            input = t
        }
        if let window = webView.window ?? window {
            alert.beginSheetModal(for: window) { done($0, input?.stringValue) }
        } else {
            done(alert.runModal(), input?.stringValue)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        alert(message, buttons: ["حسناً"], from: webView) { _, _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        alert(message, buttons: ["موافق", "إلغاء"], from: webView) { r, _ in completionHandler(r == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        alert(prompt, buttons: ["موافق", "إلغاء"], field: defaultText ?? "", from: webView) { r, text in completionHandler(r == .alertFirstButtonReturn ? (text ?? "") : nil) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.prompt = "اختيار"
        if let window = webView.window ?? window {
            panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
        } else {
            completionHandler(panel.runModal() == .OK ? panel.urls : nil)
        }
    }

    /// A real child web view for a popup the page opens, shown as a sheet of the same window.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard webView === view, action.targetFrame == nil else { return nil }
        let child = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 680), configuration: configuration)
        child.navigationDelegate = self
        child.uiDelegate = self
        popup = MacPopup(webView: child)
        return child
    }

    func webViewDidClose(_ webView: WKWebView) {
        if popup?.webView === webView { popup = nil }
    }

    /// The site never asks for the camera or the microphone, so the app holds no such entitlement: always refused.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }
}

// MARK: - Scripts that run in the page

enum MacPageScripts {
    /// The page signs in with Google through `Capacitor.Plugins.SocialLogin` when it is inside an app
    /// (src/native-signin.ts). The Mac app answers that same call: the system sign-in sheet runs outside the
    /// page and its ID token comes back here, so the page's own `signInWithCredential` finishes the job.
    static let signIn = #"""
    (function () {
      if (window.Capacitor && window.Capacitor.isNativePlatform) return;
      var MH = window.webkit && window.webkit.messageHandlers;
      if (!MH || !MH.macGoogleSignIn) return;
      var plugin = {
        initialize: function () { return Promise.resolve(); },
        login: function () {
          return MH.macGoogleSignIn.postMessage({ provider: 'google' }).then(function (token) {
            return { provider: 'google', result: { idToken: token } };
          });
        },
        logout: function () { return Promise.resolve(); }
      };
      window.Capacitor = {
        isNativePlatform: function () { return true; },
        getPlatform: function () { return 'macos'; },
        Plugins: { SocialLogin: plugin }
      };
    })();
    """#

    /// window.print() does nothing in a web view on its own: the window's page asks the app for the system
    /// print panel, and a frame (the invoice preview) asks its window.
    static let print = #"""
    (function () {
      var MH = window.webkit && window.webkit.messageHandlers;
      if (!MH || !MH.macPrint) return;
      if (window === window.top) {
        window.print = function () { try { MH.macPrint.postMessage('print'); } catch (e) {} };
      } else {
        window.print = function () { try { window.top.print(); } catch (e) { try { MH.macPrint.postMessage('print'); } catch (e2) {} } };
      }
    })();
    """#

    /// The same reader the iPhone shell uses (NativeShell.swift `ShellScript`): the page's own destinations,
    /// pressed through the page's own actions.
    static let shell = #"""
    (function () {
      if (window.__nativeShell) return;
      var MH = window.webkit && window.webkit.messageHandlers;
      if (!MH || !MH.nativeShell) return;
      var root = document.documentElement;
      var placement = '';
      function place(p) {
        placement = p || '';
        if (placement) root.setAttribute('data-native-shell', placement); else root.removeAttribute('data-native-shell');
        try { window.dispatchEvent(new CustomEvent('native-shell-place', { detail: placement })); } catch (e) {}
        schedule();
      }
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
        refresh: function () { last = ''; schedule(); }
      };
      function start() {
        // A reload keeps the chrome the window is showing: the page publishes its destinations again and the app re-places it.
        window.addEventListener('native-nav', schedule);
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

/// The web view inside SwiftUI. One instance for the life of the window.
struct MacWebView: NSViewRepresentable {
    let webView: WKWebView
    func makeNSView(context: Context) -> WKWebView { webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}
