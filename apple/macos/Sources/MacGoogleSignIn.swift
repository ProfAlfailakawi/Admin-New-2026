import AppKit
import AuthenticationServices

// MARK: - Google sign-in in the system's own sign-in sheet
//
// Google does not show its sign-in page inside an embedded web view. ASWebAuthenticationSession is the system
// browser sheet made for this: the person signs in there (their Safari session is offered), Google answers on the
// app's own callback address with a one-time code, and the code is exchanged (PKCE, no secret) for an ID token.
// The token is handed to the page, which signs in to Firebase with it, exactly as on the iPhone. Nothing is
// stored by the app: the page's Firebase session lives in the web view's own storage.

@MainActor
final class MacGoogleSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private weak var anchor: NSWindow?

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { anchor ?? NSApp.keyWindow ?? NSApp.mainWindow ?? ASPresentationAnchor() }
    }

    func idToken(anchor: NSWindow?) async throws -> String {
        self.anchor = anchor
        let verifier = MacGoogleOAuth.randomToken(bytes: 48)
        let state = MacGoogleOAuth.randomToken(bytes: 24)
        let url = MacGoogleOAuth.authorizationURL(state: state, challenge: MacGoogleOAuth.challenge(for: verifier))
        let callback = try await authorize(url)
        let code = try MacGoogleOAuth.code(fromCallback: callback, expectedState: state).get()
        let data: Data, response: URLResponse
        do { (data, response) = try await Self.network.data(for: MacGoogleOAuth.tokenRequest(code: code, verifier: verifier)) }
        catch { throw MacGoogleOAuth.Failure.network }
        guard (response as? HTTPURLResponse)?.statusCode == 200, let token = MacGoogleOAuth.idToken(fromTokenResponse: data) else {
            throw MacGoogleOAuth.Failure.noToken
        }
        return token
    }

    /// No cookies, no cache: the exchange leaves nothing behind.
    private static let network = URLSession(configuration: .ephemeral)

    private func authorize(_ url: URL) async throws -> URL {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL, Error>) in
            let done: (URL?, Error?) -> Void = { [weak self] callback, error in
                Task { @MainActor in self?.session = nil }
                if let callback { continuation.resume(returning: callback); return }
                let ns = error as NSError?
                if ns?.domain == ASWebAuthenticationSessionErrorDomain, ns?.code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                    continuation.resume(throwing: MacGoogleOAuth.Failure.cancelled)
                } else {
                    continuation.resume(throwing: MacGoogleOAuth.Failure.network)
                }
            }
            let s: ASWebAuthenticationSession
            if #available(macOS 14.4, *) {
                s = ASWebAuthenticationSession(url: url, callback: .customScheme(MacGoogleOAuth.callbackScheme), completionHandler: done)
            } else {
                s = ASWebAuthenticationSession(url: url, callbackURLScheme: MacGoogleOAuth.callbackScheme, completionHandler: done)
            }
            s.presentationContextProvider = self
            s.prefersEphemeralWebBrowserSession = false
            session = s
            if !s.start() {
                session = nil
                continuation.resume(throwing: MacGoogleOAuth.Failure.network)
            }
        }
    }
}
