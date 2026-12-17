import SwiftUI
import WebKit
import Combine

// MARK: - The app's identity for the shared kit (the web's own tokens, not new ones)

enum AdminConfig {
    /// The address the web view loads (capacitor.config.json `server.url`).
    static let baseURL: URL = {
        if let url = Bundle.main.url(forResource: "capacitor.config", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let s = (o["server"] as? [String: Any])?["url"] as? String, let u = URL(string: s) { return u }
        return URL(string: "https://admin.alturathkw.shop")!
    }()

    static let urlScheme = "alturathadmin"

    /// Call once at launch, before anything reads `KitConfig.current` or `KitTheme`.
    /// Green is the shell's own (`ShellBrand.primary`), the surfaces are the web's slate tokens.
    static func install() {
        KitConfig.current = KitConfig(
            appName: "إدارة التراث", baseURL: baseURL,
            accentLight: "#1F6B3A", accentDark: "#5FBF86",
            backgroundLight: "#F4F6F5", backgroundDark: "#0F172A",
            cacheNamespace: "alturath-admin", sessionCookieName: "none")
        KitTheme.palette = KitPalette(
            surface: ("#FFFFFF", "#1B2538"), surfaceRaised: ("#EEF2F0", "#243049"),
            separator: ("#DFE5E2", "#2E3B55"),
            textPrimary: ("#0F1B14", "#EEF2F7"), textSecondary: ("#52605A", "#A9B4C7"),
            success: ("#1F7A45", "#5FBF86"), warning: ("#8F5200", "#E8B04A"),
            danger: ("#B3261E", "#F28B82"), info: ("#1D5FA8", "#8DB8E8"))
    }
}

// MARK: - Requests travel through the page

/// Every native request to the app's server is made by the page itself (`window.fetch` in the web view).
/// The server asks for the signed-in person's Firebase ID token in an `Authorization: Bearer` header and the
/// token lives in the page's Firebase session, not in a cookie: the page hands it over here, per request, and
/// nothing is stored on the native side. In the demo the page's own network guard answers, exactly as it does
/// for the web screens. Sign-in stays in the page.
final class AdminWebTransport: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool {
        guard let host = request.url?.host, host == KitConfig.current.baseURL.host else { return false }
        return request.value(forHTTPHeaderField: "X-Kit-Direct") == nil
    }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() { work?.cancel() }

    private var work: Task<Void, Never>?

    override func startLoading() {
        let request = self.request
        work = Task { [weak self] in
            let outcome = await Self.run(request)
            guard let self, !Task.isCancelled else { return }
            switch outcome {
            case .failure(let code):
                self.client?.urlProtocol(self, didFailWithError: URLError(code))
            case .success(let status, let type, let data):
                let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1",
                                               headerFields: ["Content-Type": type])!
                self.client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                self.client?.urlProtocol(self, didLoad: data)
                self.client?.urlProtocolDidFinishLoading(self)
            }
        }
    }

    enum Outcome: Equatable { case success(Int, String, Data); case failure(URLError.Code) }

    static func body(of request: URLRequest) -> String? {
        if let d = request.httpBody { return String(decoding: d, as: UTF8.self) }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open(); defer { stream.close() }
        var data = Data(); var buffer = [UInt8](repeating: 0, count: 8192)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return String(decoding: data, as: UTF8.self)
    }

    @MainActor
    static func run(_ request: URLRequest) async -> Outcome {
        guard let url = request.url, let webView = ShellModel.shared.bridge.webView else { return .failure(.notConnectedToInternet) }
        var headers: [String: String] = [:]
        for (k, v) in request.allHTTPHeaderFields ?? [:] where ["accept", "accept-language", "content-type", "x-idempotency-key"].contains(k.lowercased()) { headers[k] = v }
        let path = (url.path.isEmpty ? "/" : url.path) + (url.query.map { "?" + $0 } ?? "")
        let args: [String: Any] = [
            "method": request.httpMethod ?? "GET", "path": path, "headers": headers,
            "body": body(of: request).map { $0 as Any } ?? NSNull(),
            "timeout": max(5, request.timeoutInterval)
        ]
        do {
            let any = try await webView.callAsyncJavaScript(script, arguments: args, in: nil, contentWorld: .page)
            guard let d = any as? [String: Any], let status = (d["status"] as? NSNumber)?.intValue else { return .failure(.networkConnectionLost) }
            switch status {
            case -1: return .failure(.notConnectedToInternet)
            case -2: return .failure(.timedOut)
            case -3: return .failure(.networkConnectionLost)
            default: return .success(status, (d["type"] as? String) ?? "application/json", Data(((d["text"] as? String) ?? "").utf8))
            }
        } catch {
            // The page was navigating or reloading while we asked.
            return .failure(.networkConnectionLost)
        }
    }

    /// Runs inside the page. Mirrors `apiAuthHeaders()` (src/lib/apiAuthHeaders.ts).
    static let script = #"""
    const nd = window.__nativeData;
    if (!nd) return { status: -1 };
    // The token only ever goes to this page's own origin: a path, never a host.
    if (typeof path !== 'string' || path.charAt(0) !== '/' || path.charAt(1) === '/' || path.indexOf('\\') >= 0) return { status: -3 };
    const h = Object.assign({}, headers);
    let tok = '';
    try { tok = await nd.idToken(); } catch (e) {}
    if (tok) h['Authorization'] = 'Bearer ' + tok;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout * 1000);
    try {
      const init = { method: method, headers: h, credentials: 'same-origin', cache: 'no-store', signal: ctl.signal };
      if (body !== null && method !== 'GET' && method !== 'HEAD') init.body = body;
      const r = await fetch(path, init);
      const text = await r.text();
      return { status: r.status, type: r.headers.get('content-type') || 'application/json', text: text };
    } catch (e) {
      return { status: (e && e.name === 'AbortError') ? -2 : -3 };
    } finally { clearTimeout(timer); }
    """#

    static let snapshotScript = #"""
    const nd = window.__nativeData;
    if (!nd) return null;
    return JSON.stringify(nd.snapshot());
    """#
}

// MARK: - The signed-in person and what the page shows, as the native screens see them

@MainActor
final class AdminNative: ObservableObject {
    static let shared = AdminNative()

    let session: KitSession
    /// The invoices and orders the page shows now (cached on disk per person, so a cold start is not empty).
    let feed = KitResource<AdminSnapshot>()

    @Published private(set) var role: AdminRole?
    @Published private(set) var account: AdminAccount?
    /// Bumped every time the page says its data moved.
    @Published private(set) var revision = 0
    private var refreshTask: Task<Void, Never>?
    private var lastRefresh = Date.distantPast

    var api: KitAPI { session.api }
    var store: KitStore { session.store }
    var snapshot: AdminSnapshot { feed.value ?? AdminSnapshot() }

    init() {
        AdminConfig.install()
        let cfg = URLSessionConfiguration.default
        cfg.protocolClasses = [AdminWebTransport.self] + (cfg.protocolClasses ?? [])
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = KitSession(config: KitConfig.current, configuration: cfg)
        // The same person as last time keeps their cache for a cold start; the page confirms who it is.
        if let saved = UserDefaults.standard.string(forKey: "alturath.native.account") { session.setIdentity(saved) }
    }

    /// Who is signed in right now according to the page (nil: nobody, or the page has not published yet).
    func readWho() async {
        guard let webView = ShellModel.shared.bridge.webView else { return }
        let js = "const nd = window.__nativeData; return nd ? JSON.stringify(nd.who()) : null;"
        guard let text = try? await webView.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page) as? String,
              let data = text.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { applyWho(role: nil, account: nil); return }
        let role = (o["role"] as? String).flatMap(AdminRole.init(rawValue:))
        var account: AdminAccount?
        if let a = o["account"] as? [String: Any] { account = AdminAccount(uid: (a["uid"] as? String) ?? "", email: (a["email"] as? String) ?? "") }
        applyWho(role: role, account: account)
    }

    func applyWho(role: AdminRole?, account: AdminAccount?) {
        // Another account, or the same one with another role: the widgets drop what they had before anything new is read.
        let next = account?.uid ?? ""
        if !next.isEmpty, (session.identity != nil && session.identity != next) || (self.role != nil && role != self.role) {
            AdminCompanion.shared.forgetWidgets()
        }
        if role != self.role { self.role = role }
        if account != self.account { self.account = account }
        let key = (account?.uid.isEmpty ?? true) ? nil : account?.uid
        if let key {
            // Another person than the last one: whatever the last one left in the cache is erased first.
            if session.identity != key { session.setIdentity(key) }
            UserDefaults.standard.set(key, forKey: "alturath.native.account")
        } else if role == nil, account == nil {
            // Signed out: nothing of the last person stays on disk, in a widget, or in Spotlight.
            if session.identity != nil { session.setIdentity(nil) }
            UserDefaults.standard.removeObject(forKey: "alturath.native.account")
            AdminCompanion.shared.forget()
        }
    }

    /// The page said something changed: re-read, at most every 1.5 seconds.
    func pageMoved() {
        revision += 1
        guard refreshTask == nil else { return }
        let wait = max(0, 1.5 - Date().timeIntervalSince(lastRefresh))
        refreshTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
            await self?.refresh()
            self?.refreshTask = nil
        }
    }

    func refresh(force: Bool = true) async {
        lastRefresh = Date()
        await readWho()
        guard role != nil else { return }
        await feed.load(key: "snapshot", store: store, force: force) { [weak self] in
            guard let self else { throw KitError.cancelled }
            return try await self.readSnapshot()
        }
        if let s = feed.value, !(feedIsStale) { AdminCompanion.shared.update(from: s, role: role) }
    }

    private var feedIsStale: Bool { if case .loaded(_, true, _) = feed.state { return true }; return false }

    private func readSnapshot() async throws -> AdminSnapshot {
        // The page not being ready is not a network problem: say what it is (the device may be online).
        let notReady = KitError.server(0, KitConfig.say("الصفحة لم تجهز بعد. حاول بعد لحظة.", "The page is not ready yet. Try again in a moment."))
        guard let webView = ShellModel.shared.bridge.webView else { throw notReady }
        let any: Any?
        do { any = try await webView.callAsyncJavaScript(AdminWebTransport.snapshotScript, arguments: [:], in: nil, contentWorld: .page) }
        catch { throw notReady }
        guard let text = any as? String else { throw notReady }
        guard let s = AdminSnapshot.decode(text) else { throw KitError.decoding("snapshot") }
        return s
    }

    /// Open the web screen of this destination (the page keeps everything that writes).
    func openInWeb(_ destination: String) { ShellModel.shared.openDestination(destination) }
}
