import XCTest
@testable import MacLogic
@testable import AdminLogic

final class MacLogicTests: XCTestCase {
    // MARK: Navigation: only the window's own page is held to the list

    func testPageMessagesOnlyFromTheWindowsOwnMainFrame() {
        XCTAssertTrue(MacNavigation.acceptsMessage(isMainFrame: true, fromMainView: true, scheme: "https", host: "admin.alturathkw.shop"))
        XCTAssertTrue(MacNavigation.acceptsMessage(isMainFrame: true, fromMainView: true, scheme: "HTTPS", host: "Alturath-Admin-0200723670.web.app"))
        XCTAssertFalse(MacNavigation.acceptsMessage(isMainFrame: false, fromMainView: true, scheme: "https", host: "admin.alturathkw.shop"))
        XCTAssertFalse(MacNavigation.acceptsMessage(isMainFrame: true, fromMainView: false, scheme: "https", host: "admin.alturathkw.shop"))
        XCTAssertFalse(MacNavigation.acceptsMessage(isMainFrame: true, fromMainView: true, scheme: "http", host: "admin.alturathkw.shop"))
        XCTAssertFalse(MacNavigation.acceptsMessage(isMainFrame: true, fromMainView: true, scheme: "https", host: "evil.example.com"))
        XCTAssertFalse(MacNavigation.acceptsMessage(isMainFrame: true, fromMainView: true, scheme: "https", host: "x.admin.alturathkw.shop"))
    }

    func testMainFrameStaysOnTheSite() {
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "https://admin.alturathkw.shop/?x=1"), isMainFrame: true), .allow)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "https://alturath-admin-0200723670.web.app/"), isMainFrame: true), .allow)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "about:blank"), isMainFrame: true), .allow)
    }

    func testMainFrameElsewhereGoesToTheBrowser() {
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "https://accounts.google.com/o/oauth2/v2/auth"), isMainFrame: true), .external)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "https://wa.me/96512345678?text=hi"), isMainFrame: true), .external)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "mailto:a@example.com"), isMainFrame: true), .external)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "tel:+96512345678"), isMainFrame: true), .external)
        // A popup is judged as a main frame.
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "https://example.com/"), isMainFrame: nil), .external)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "https://admin.alturathkw.shop/print"), isMainFrame: nil), .allow)
    }

    func testNoBlanketFirebaseOrGoogleHosts() {
        for host in ["evil.firebaseapp.com", "storage.googleapis.com", "x.web.app", "admin.alturathkw.shop.evil.com", "sub.admin.alturathkw.shop"] {
            XCTAssertNotEqual(MacNavigation.decide(url: URL(string: "https://\(host)/"), isMainFrame: true), .allow, host)
        }
        XCTAssertFalse(MacNavigation.isInApp(URL(string: "http://admin.alturathkw.shop/")))
        XCTAssertFalse(MacNavigation.isInApp(URL(string: "https://user:pw@admin.alturathkw.shop/")))
    }

    func testMainFrameRefusesWhatIsNotAnAddress() {
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "javascript:alert(1)"), isMainFrame: true), .cancel)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "file:///etc/passwd"), isMainFrame: true), .cancel)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "data:text/html,hi"), isMainFrame: true), .cancel)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "blob:https://evil.example/1"), isMainFrame: true), .cancel)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "blob:https://admin.alturathkw.shop/1"), isMainFrame: true), .allow)
        XCTAssertEqual(MacNavigation.decide(url: nil, isMainFrame: true), .cancel)
    }

    func testFramesAreNotHeldToTheList() {
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "https://gen-lang-client-0200723670.firebaseapp.com/__/auth/iframe"), isMainFrame: false), .allow)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "about:srcdoc"), isMainFrame: false), .allow)
        // …but a frame never starts another app.
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "tel:+96512345678"), isMainFrame: false), .cancel)
        XCTAssertEqual(MacNavigation.decide(url: URL(string: "file:///etc/passwd"), isMainFrame: false), .cancel)
    }

    // MARK: Google sign-in (PKCE)

    func testCallbackSchemeIsTheReversedClient() {
        XCTAssertEqual(MacGoogleOAuth.callbackScheme, "com.googleusercontent.apps.119610604304-ifli758ngabjl2pam2gslmvgeeovtq1q")
        XCTAssertEqual(MacGoogleOAuth.redirectURI, MacGoogleOAuth.callbackScheme + ":/oauth2redirect")
    }

    func testChallengeMatchesRFC7636Vector() {
        XCTAssertEqual(MacGoogleOAuth.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    func testRandomTokensAreURLSafeAndDiffer() {
        let a = MacGoogleOAuth.randomToken(bytes: 48), b = MacGoogleOAuth.randomToken(bytes: 48)
        XCTAssertNotEqual(a, b)
        XCTAssertGreaterThanOrEqual(a.count, 43)
        XCTAssertNil(a.range(of: #"[^A-Za-z0-9_\-]"#, options: .regularExpression))
    }

    func testAuthorizationURLCarriesPKCEAndNoSecret() throws {
        let url = MacGoogleOAuth.authorizationURL(state: "st", challenge: "ch")
        let items = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        func v(_ n: String) -> String? { items.first { $0.name == n }?.value }
        XCTAssertEqual(url.host, "accounts.google.com")
        XCTAssertEqual(v("client_id"), MacGoogleOAuth.clientID)
        XCTAssertEqual(v("redirect_uri"), MacGoogleOAuth.redirectURI)
        XCTAssertEqual(v("response_type"), "code")
        XCTAssertEqual(v("code_challenge"), "ch")
        XCTAssertEqual(v("code_challenge_method"), "S256")
        XCTAssertEqual(v("state"), "st")
        XCTAssertNil(v("client_secret"))
    }

    func testCallbackIsAcceptedOnlyWhenOurs() {
        let base = MacGoogleOAuth.redirectURI
        XCTAssertEqual(MacGoogleOAuth.code(fromCallback: URL(string: base + "?state=s1&code=abc")!, expectedState: "s1"), .success("abc"))
        XCTAssertEqual(MacGoogleOAuth.code(fromCallback: URL(string: base + "?state=other&code=abc")!, expectedState: "s1"), .failure(.stateMismatch))
        XCTAssertEqual(MacGoogleOAuth.code(fromCallback: URL(string: base + "?state=s1")!, expectedState: "s1"), .failure(.noCode))
        XCTAssertEqual(MacGoogleOAuth.code(fromCallback: URL(string: base + "?error=access_denied&state=s1")!, expectedState: "s1"), .failure(.cancelled))
        XCTAssertEqual(MacGoogleOAuth.code(fromCallback: URL(string: base + "?error=invalid_scope")!, expectedState: "s1"), .failure(.denied("invalid_scope")))
        XCTAssertEqual(MacGoogleOAuth.code(fromCallback: URL(string: "https://evil.example/?state=s1&code=abc")!, expectedState: "s1"), .failure(.noCode))
    }

    func testTokenRequestIsAFormWithTheVerifier() throws {
        let req = MacGoogleOAuth.tokenRequest(code: "4/a+b", verifier: "ver")
        XCTAssertEqual(req.url?.absoluteString, "https://oauth2.googleapis.com/token")
        XCTAssertEqual(req.httpMethod, "POST")
        let body = String(decoding: try XCTUnwrap(req.httpBody), as: UTF8.self)
        XCTAssertTrue(body.contains("code=4%2Fa%2Bb"))
        XCTAssertTrue(body.contains("code_verifier=ver"))
        XCTAssertTrue(body.contains("grant_type=authorization_code"))
        XCTAssertFalse(body.contains("client_secret"))
    }

    func testIDTokenIsReadOnlyWhenItLooksLikeOne() {
        XCTAssertEqual(MacGoogleOAuth.idToken(fromTokenResponse: Data(#"{"id_token":"a.b.c","access_token":"x"}"#.utf8)), "a.b.c")
        XCTAssertNil(MacGoogleOAuth.idToken(fromTokenResponse: Data(#"{"id_token":"nope"}"#.utf8)))
        XCTAssertNil(MacGoogleOAuth.idToken(fromTokenResponse: Data(#"{"error":"invalid_grant"}"#.utf8)))
        XCTAssertNil(MacGoogleOAuth.idToken(fromTokenResponse: Data("<html>".utf8)))
    }

    // MARK: Invoice paging: whole rows, every line exactly once, totals once

    func testShortInvoiceIsOnePage() {
        let p = InvoicePaging.pages(lineCount: 3, firstCapacity: 13, otherCapacity: 20, totalsRows: 7)
        XCTAssertEqual(p, [.init(lines: 0..<3, showsHeader: true, showsTotals: true)])
        XCTAssertEqual(InvoicePaging.pages(lineCount: 0, firstCapacity: 13, otherCapacity: 20, totalsRows: 7),
                       [.init(lines: 0..<0, showsHeader: true, showsTotals: true)])
    }

    func testTotalsMoveToANewPageWhenTheyDoNotFit() {
        let p = InvoicePaging.pages(lineCount: 10, firstCapacity: 13, otherCapacity: 20, totalsRows: 7)
        XCTAssertEqual(p.count, 2)
        XCTAssertEqual(p[0], .init(lines: 0..<10, showsHeader: true, showsTotals: false))
        XCTAssertEqual(p[1], .init(lines: 10..<10, showsHeader: false, showsTotals: true))
    }

    func testEveryLineAppearsOnceForAnyLength() {
        for n in 0...120 {
            let p = InvoicePaging.pages(lineCount: n, firstCapacity: 13, otherCapacity: 20, totalsRows: 7)
            XCTAssertEqual(p.flatMap { Array($0.lines) }, Array(0..<n), "\(n)")
            XCTAssertEqual(p.filter(\.showsTotals).count, 1)
            XCTAssertEqual(p.last?.showsTotals, true)
            XCTAssertEqual(p.filter(\.showsHeader).count, 1)
            XCTAssertEqual(p.first?.showsHeader, true)
            for (i, page) in p.enumerated() {
                let cap = i == 0 ? 13 : 20
                XCTAssertLessThanOrEqual(page.lines.count + (page.showsTotals ? 7 : 0), max(cap, 7))
            }
        }
    }

    func testPagingNeverLoopsOnOddCapacities() {
        XCTAssertEqual(InvoicePaging.pages(lineCount: 2, firstCapacity: 0, otherCapacity: 0, totalsRows: 50).last?.showsTotals, true)
    }

    func testFileNameIsSafeForTheFinder() {
        XCTAssertEqual(InvoicePaging.fileName(for: "INV-2026/12:7", isOrder: false), "فاتورة-INV-2026127.pdf")
        XCTAssertEqual(InvoicePaging.fileName(for: "ORD-1", isOrder: true), "طلب-ORD-1.pdf")
        XCTAssertEqual(InvoicePaging.fileName(for: "..", isOrder: false), "فاتورة-بدون-رقم.pdf")
    }

    // MARK: Theme script

    func testThemeScriptOnlyWritesKnownValues() {
        XCTAssertTrue(MacThemeScript.apply("dark").contains("var want = 'dark'"))
        XCTAssertTrue(MacThemeScript.apply("light").contains("var want = 'light'"))
        XCTAssertTrue(MacThemeScript.apply("auto").contains("var want = 'auto'"))
        XCTAssertTrue(MacThemeScript.apply("');alert(1);('").contains("var want = 'auto'"))
    }
}

final class MacMenuBarLogicTests: XCTestCase {
    func testAPartnerHasNoInboxCount() {
        XCTAssertEqual(MacMenuBarLogic.total(pending: 2, support: 3, role: "admin"), 5)
        XCTAssertEqual(MacMenuBarLogic.total(pending: 2, support: 3, role: "partner"), 2)
        XCTAssertEqual(MacMenuBarLogic.total(pending: 2, support: -1, role: nil), 2)
    }

    func testLabelAndHeadline() {
        XCTAssertNil(MacMenuBarLogic.label(total: 0))
        XCTAssertEqual(MacMenuBarLogic.label(total: 7), "7")
        XCTAssertEqual(MacMenuBarLogic.label(total: 120), "99+")
        XCTAssertEqual(MacMenuBarLogic.headline(total: 0, signedIn: true), "لا شيء ينتظر")
        XCTAssertEqual(MacMenuBarLogic.headline(total: 2, signedIn: true), "أمران ينتظران")
        XCTAssertEqual(MacMenuBarLogic.headline(total: 4, signedIn: true), "4 أمور تنتظر")
        XCTAssertEqual(MacMenuBarLogic.headline(total: 4, signedIn: false), "سجّل الدخول في إدارة التراث")
    }
}
