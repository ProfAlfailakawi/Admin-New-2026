import Foundation
import CryptoKit

// MARK: - What the Mac app decides without a window (pure Foundation: unit-tested in apple/NativeTests)

/// Where a navigation may happen. Only the window's own page (the main frame) is held to the list: frames inside
/// the page (the print preview, Firebase's own helper frame) are the page's business and are never redirected.
enum MacNavigation {
    static let appHost = "admin.alturathkw.shop"
    /// The site itself and the two Firebase Hosting names of the same site. Nothing else is opened in the window.
    static let inAppHosts: Set<String> = [appHost, "alturath-admin-0200723670.web.app", "alturath-admin-0200723670.firebaseapp.com"]
    /// Addresses handed to the system (the default browser, Mail, FaceTime, WhatsApp).
    static let externalSchemes: Set<String> = ["https", "http", "mailto", "tel", "sms", "facetime", "whatsapp"]

    enum Decision: Equatable { case allow, external, cancel }

    static func isInApp(_ url: URL?) -> Bool {
        guard let url, url.scheme?.lowercased() == "https", let host = url.host?.lowercased() else { return false }
        return inAppHosts.contains(host) && url.user == nil && url.password == nil
    }

    /// `isMainFrame`: nil means a new window was asked for (a popup), which is judged as a main frame.
    static func decide(url: URL?, isMainFrame: Bool?) -> Decision {
        guard let url, let scheme = url.scheme?.lowercased() else { return .cancel }
        if isMainFrame == false {
            // Inside the page: web content only. A frame can never start another app.
            return ["https", "about", "blob", "data"].contains(scheme) ? .allow : .cancel
        }
        if isInApp(url) { return .allow }
        if scheme == "about" { return url.absoluteString.lowercased().hasPrefix("about:blank") || url.absoluteString.lowercased() == "about:srcdoc" ? .allow : .cancel }
        if scheme == "blob" {
            // «blob:https://host/…»: only the page's own blobs.
            let inner = URL(string: String(url.absoluteString.dropFirst("blob:".count)))
            return isInApp(inner) ? .allow : .cancel
        }
        return externalSchemes.contains(scheme) ? .external : .cancel
    }

    /// A message from the page (print, the shell reader) is answered only when it comes from the main frame of
    /// the window's own web view, on one of the site's own https hosts: never from a frame inside the page,
    /// a popup or another origin.
    static func acceptsMessage(isMainFrame: Bool, fromMainView: Bool, scheme: String, host: String) -> Bool {
        isMainFrame && fromMainView && scheme.lowercased() == "https" && inAppHosts.contains(host.lowercased())
    }
}

/// Google sign-in for the Mac window. Google refuses its sign-in page inside an embedded web view, so the Mac
/// app does what the iPhone app does (a system sign-in outside the page, then the ID token goes to Firebase in
/// the page): an authorization-code request with PKCE in the system's own web sign-in sheet, with the same
/// iOS OAuth client the iPhone app uses (public identifier, no secret exists for this kind of client).
enum MacGoogleOAuth {
    /// The iOS client Firebase made for com.dralfailakawi.alturath.admin (src/native-signin.ts `IOS_CLIENT_ID`).
    static let clientID = "119610604304-ifli758ngabjl2pam2gslmvgeeovtq1q.apps.googleusercontent.com"
    static let authorizationEndpoint = "https://accounts.google.com/o/oauth2/v2/auth"
    static let tokenEndpoint = URL(string: "https://oauth2.googleapis.com/token")!

    /// «com.googleusercontent.apps.<client number>»: the client id, reversed.
    static var callbackScheme: String {
        clientID.split(separator: ".").reversed().joined(separator: ".")
    }
    static var redirectURI: String { callbackScheme + ":/oauth2redirect" }

    enum Failure: Error, Equatable {
        case cancelled, denied(String), stateMismatch, noCode, noToken, network
        var message: String {
            switch self {
            case .cancelled: return "أُلغي تسجيل الدخول."
            case .denied: return "رفض Google طلب الدخول."
            case .stateMismatch, .noCode, .noToken: return "تعذّر إكمال الدخول بحساب Google. حاول مرة أخرى."
            case .network: return "تعذّر الاتصال بـ Google. تحقق من الإنترنت."
            }
        }
    }

    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    static func randomToken(bytes: Int = 32) -> String {
        var g = SystemRandomNumberGenerator()
        return base64URL(Data((0..<bytes).map { _ in UInt8.random(in: .min ... .max, using: &g) }))
    }

    /// S256 challenge of a verifier (RFC 7636).
    static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    static func authorizationURL(state: String, challenge: String) -> URL {
        var c = URLComponents(string: authorizationEndpoint)!
        c.queryItems = [
            .init(name: "client_id", value: clientID),
            .init(name: "redirect_uri", value: redirectURI),
            .init(name: "response_type", value: "code"),
            .init(name: "scope", value: "openid email profile"),
            .init(name: "code_challenge", value: challenge),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "state", value: state),
            .init(name: "prompt", value: "select_account"),
        ]
        return c.url!
    }

    /// The code Google sent back, only when the answer is ours (same scheme, same state).
    static func code(fromCallback url: URL, expectedState: String) -> Result<String, Failure> {
        guard url.scheme?.lowercased() == callbackScheme.lowercased(),
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return .failure(.noCode) }
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        if let error = value("error") { return .failure(error == "access_denied" ? .cancelled : .denied(error)) }
        guard value("state") == expectedState else { return .failure(.stateMismatch) }
        guard let code = value("code"), !code.isEmpty else { return .failure(.noCode) }
        return .success(code)
    }

    static func tokenRequest(code: String, verifier: String) -> URLRequest {
        var req = URLRequest(url: tokenEndpoint)
        req.httpMethod = "POST"
        req.timeoutInterval = 30
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var allowed = CharacterSet.alphanumerics; allowed.insert(charactersIn: "-._~")
        func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: allowed) ?? "" }
        let fields = [("client_id", clientID), ("code", code), ("code_verifier", verifier),
                      ("grant_type", "authorization_code"), ("redirect_uri", redirectURI)]
        req.httpBody = Data(fields.map { $0.0 + "=" + enc($0.1) }.joined(separator: "&").utf8)
        return req
    }

    /// The ID token of a token answer: three dot-separated parts, nothing else is accepted.
    static func idToken(fromTokenResponse data: Data) -> String? {
        guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let t = o["id_token"] as? String, t.split(separator: ".").count == 3 else { return nil }
        return t
    }
}

/// How an invoice's lines fall on A4 pages: whole rows only, the totals never alone without context when avoidable.
enum MacInvoicePaging {
    struct Page: Equatable {
        var lines: Range<Int>
        var showsHeader: Bool
        var showsTotals: Bool
    }

    /// - firstCapacity: rows that fit under the header block on page 1 when the totals are NOT on that page.
    /// - otherCapacity: rows on a continuation page without totals.
    /// - totalsRows: how many rows of height the totals block takes.
    static func pages(lineCount: Int, firstCapacity: Int, otherCapacity: Int, totalsRows: Int) -> [Page] {
        let first = max(1, firstCapacity), other = max(1, otherCapacity), tail = max(0, totalsRows)
        var out: [Page] = []
        var start = 0
        var capacity = first
        while true {
            let remaining = lineCount - start
            if remaining == 0 || remaining + tail <= capacity {
                out.append(Page(lines: start..<lineCount, showsHeader: out.isEmpty, showsTotals: true))
                return out
            }
            let take = min(remaining, capacity)
            out.append(Page(lines: start..<(start + take), showsHeader: out.isEmpty, showsTotals: false))
            start += take
            capacity = other
        }
    }

    /// A file name the Finder accepts for an invoice number.
    static func fileName(for id: String, isOrder: Bool) -> String {
        let bad = CharacterSet(charactersIn: "/\\:*?\"<>|\n\r\t").union(.controlCharacters)
        let clean = String(String.UnicodeScalarView(id.unicodeScalars.filter { !bad.contains($0) })).trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        return (isOrder ? "طلب-" : "فاتورة-") + (clean.isEmpty ? "بدون-رقم" : String(clean.prefix(80))) + ".pdf"
    }
}

/// The site's theme choice as the page stores it (src/lib/theme.ts: localStorage «ktk_theme», absent = auto).
enum MacThemeScript {
    static func apply(_ mode: String) -> String {
        let m = (mode == "light" || mode == "dark") ? mode : "auto"
        return """
        (function(){try{
          var cur = localStorage.getItem('ktk_theme'); var want = '\(m)';
          if ((cur === 'light' || cur === 'dark' ? cur : 'auto') === want) return;
          if (want === 'auto') localStorage.removeItem('ktk_theme'); else localStorage.setItem('ktk_theme', want);
          window.dispatchEvent(new StorageEvent('storage', { key: 'ktk_theme' }));
        }catch(e){}})();
        """
    }
}
