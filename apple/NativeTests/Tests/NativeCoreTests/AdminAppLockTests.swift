import XCTest
@testable import AdminLogic

/// The app lock is off by default, never shuts out a device without a passcode, and counts time away.
final class AdminAppLockTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_000_000)

    func testOffByDefaultAndNeverWithoutAPasscode() {
        XCTAssertFalse(AppLockPolicy.shouldLock(enabled: false, canAuthenticate: true, backgroundedAt: nil, now: now, delay: 0))
        XCTAssertFalse(AppLockPolicy.shouldLock(enabled: true, canAuthenticate: false, backgroundedAt: nil, now: now, delay: 0))
        XCTAssertFalse(UserDefaults(suiteName: "applock-test-\(UUID())")!.bool(forKey: AppLockPolicy.enabledKey))
    }

    func testLocksOnAColdStartAndAfterTheChosenTime() {
        XCTAssertTrue(AppLockPolicy.shouldLock(enabled: true, canAuthenticate: true, backgroundedAt: nil, now: now, delay: 300))
        XCTAssertFalse(AppLockPolicy.shouldLock(enabled: true, canAuthenticate: true, backgroundedAt: now.addingTimeInterval(-59), now: now, delay: 60))
        XCTAssertTrue(AppLockPolicy.shouldLock(enabled: true, canAuthenticate: true, backgroundedAt: now.addingTimeInterval(-60), now: now, delay: 60))
        XCTAssertTrue(AppLockPolicy.shouldLock(enabled: true, canAuthenticate: true, backgroundedAt: now, now: now, delay: 0), "«فورًا»")
    }

    func testDelayReadsTheSettingsValuesOnly() {
        XCTAssertEqual(AppLockPolicy.delay(nil), 60)
        XCTAssertEqual(AppLockPolicy.delay(NSNumber(value: 300)), 300)
        XCTAssertEqual(AppLockPolicy.delay("900"), 900)
        XCTAssertEqual(AppLockPolicy.delay(NSNumber(value: 0)), 0)
        XCTAssertEqual(AppLockPolicy.delay(NSNumber(value: 7)), 60)
        XCTAssertEqual(AppLockPolicy.delay("x"), 60)
    }

    func testSettingsBundleMatchesThePolicy() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("ios/App/App/Settings.bundle/Root.plist")
        let plist = try XCTUnwrap(NSDictionary(contentsOf: url) as? [String: Any])
        let specs = try XCTUnwrap(plist["PreferenceSpecifiers"] as? [[String: Any]])
        let toggle = try XCTUnwrap(specs.first { $0["Key"] as? String == AppLockPolicy.enabledKey })
        XCTAssertEqual(toggle["DefaultValue"] as? Bool, false)
        let delay = try XCTUnwrap(specs.first { $0["Key"] as? String == AppLockPolicy.delayKey })
        XCTAssertEqual((delay["Values"] as? [NSNumber])?.map(\.doubleValue), AppLockPolicy.allowedDelays)
        XCTAssertEqual((delay["DefaultValue"] as? NSNumber)?.doubleValue, AppLockPolicy.defaultDelay)
    }
}

/// Universal links open the panel in the app; customer and server pages never do.
final class AdminUniversalLinkTests: XCTestCase {
    let host = "admin.alturathkw.shop"
    func u(_ s: String) -> URL? { AdminUniversalLink.url(URL(string: s), host: host) }

    func testThePanelAndItsDeepLinksOpen() {
        XCTAssertEqual(u("https://admin.alturathkw.shop/")?.absoluteString, "https://admin.alturathkw.shop/")
        XCTAssertEqual(u("https://admin.alturathkw.shop/?invoice=INV-1")?.absoluteString, "https://admin.alturathkw.shop/?invoice=INV-1")
        XCTAssertNotNil(u("https://ADMIN.alturathkw.shop/?page=whatsapp-support&phone=965"))
    }

    func testCustomerServerAndForeignPagesStayOut() {
        for s in ["http://admin.alturathkw.shop/", "https://alturathkw.shop/", "https://evil.example/?x=admin.alturathkw.shop",
                  "https://admin.alturathkw.shop/invoice/INV-1", "https://admin.alturathkw.shop/track?tracked_order=1",
                  "https://admin.alturathkw.shop/success", "https://admin.alturathkw.shop/cancel", "https://admin.alturathkw.shop/failed",
                  "https://admin.alturathkw.shop/error", "https://admin.alturathkw.shop/api/x", "https://admin.alturathkw.shop/run-alerts",
                  "https://admin.alturathkw.shop/?payment_id=1", "https://admin.alturathkw.shop/?result=CAPTURED",
                  "https://admin.alturathkw.shop/privacy-policy.html"] {
            XCTAssertNil(u(s), s)
        }
        XCTAssertNil(AdminUniversalLink.url(nil, host: host))
        XCTAssertNil(AdminUniversalLink.url(URL(string: "https://admin.alturathkw.shop/"), host: nil))
    }
}
