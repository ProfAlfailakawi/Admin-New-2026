import Foundation
import Security
import SwiftUI

// MARK: - Shared between the app and its widget extension
//
// A *reading* of what the signed-in person's own native screens already showed: today's invoices, the
// site orders waiting for payment, the WhatsApp conversations that need a person. The app writes it; the
// widgets only read it. It holds no token, no password, no phone number and no address.

struct AdminBriefing: Codable, Equatable {
    struct Item: Codable, Equatable, Identifiable {
        var id: String
        var title: String
        var detail: String
        var state: String
    }
    var account: String
    var role: String           // "admin" | "partner"
    var updatedAt: Date
    var todayCount: Int
    var todayPaidTotal: Double
    var pendingOrders: Int
    /// WhatsApp conversations that need a person (admin only; nil when not read yet or not allowed).
    var needsSupport: Int?
    var latest: [Item]

    static let sample = AdminBriefing(
        account: "", role: "admin", updatedAt: Date(), todayCount: 12, todayPaidTotal: 184.500, pendingOrders: 3, needsSupport: 2,
        latest: [.init(id: "INV-1", title: "فاتورة INV-1", detail: "18.500 د.ك", state: "paid"),
                 .init(id: "INV-2", title: "طلب ORD-2", detail: "9.250 د.ك", state: "pending")])
}

extension AdminBriefing {
    /// «Today» in the reading is the Kuwait day it was written. After midnight (or a long silence of the app) it is
    /// yesterday's number, and the widget must not show it as today's.
    func isCurrent(now: Date = Date()) -> Bool {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "Asia/Kuwait") ?? .current
        return c.isDate(updatedAt, inSameDayAs: now)
    }
}

/// What the queue widget and the «ما ينتظر» shortcut show: today's reading only, counts only (no name, number or amount).
struct AdminQueue: Equatable {
    var pending: Int
    /// WhatsApp conversations that need a person; nil for a partner (no inbox) or when not read yet.
    var support: Int?
    var updatedAt: Date
    var total: Int { pending + (support ?? 0) }

    /// Nil: nothing current to show (signed out, or the reading is from an earlier Kuwait day).
    static func from(_ b: AdminBriefing?, now: Date = Date()) -> AdminQueue? {
        guard let b, b.isCurrent(now: now) else { return nil }
        return AdminQueue(pending: max(0, b.pendingOrders), support: b.role == "admin" ? b.needsSupport.map { max(0, $0) } : nil, updatedAt: b.updatedAt)
    }
}

enum AdminShared {
    /// No App Group: that capability cannot be registered through the App Store Connect API. The app and the
    /// widget extension share one keychain access group instead; its `$(AppIdentifierPrefix)` form is covered
    /// by the team wildcard every automatic profile already carries, so no portal registration is needed.
    static let account = "briefing"
    static let service = "com.dralfailakawi.alturath.admin.shared"
    static let scheme = "alturathadmin"

    /// Resolved from Info.plist (`$(AppIdentifierPrefix)` is expanded at build time). Nil in unsigned builds.
    static var accessGroup: String? {
        guard let g = Bundle.main.object(forInfoDictionaryKey: "AdminSharedKeychainGroup") as? String,
              !g.isEmpty, !g.contains("$(") else { return nil }
        return g
    }

    private static func query() -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        if let g = accessGroup { q[kSecAttrAccessGroup as String] = g }
        return q
    }

    static func readBriefing() -> AdminBriefing? {
        var q = query()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        let d = JSONDecoder(); d.dateDecodingStrategy = .secondsSince1970
        return try? d.decode(AdminBriefing.self, from: data)
    }

    static func writeBriefing(_ b: AdminBriefing) {
        let e = JSONEncoder(); e.dateEncodingStrategy = .secondsSince1970
        guard let data = try? e.encode(b) else { return }
        let update: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        if SecItemUpdate(query() as CFDictionary, update as CFDictionary) == errSecItemNotFound {
            var add = query()
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    static func clear() { SecItemDelete(query() as CFDictionary) }

    /// `alturathadmin://open/<destination>` (widgets, links). Only destinations the page can announce.
    static func url(_ destination: String) -> URL { URL(string: "\(scheme)://open/\(destination)")! }

    static func destination(from url: URL) -> String? {
        guard url.scheme == scheme, url.host == "open" else { return nil }
        let id = url.pathComponents.dropFirst().first ?? ""
        return id.isEmpty ? nil : id
    }

    static let allowed: Set<String> = ["dashboard", "invoices-list", "new-invoice", "orders", "whatsapp-support", "customers"]

    /// A destination a link may open: known, and (for the partner) one the partner's page has.
    static func allowedDestination(_ id: String, role: String) -> String? {
        guard allowed.contains(id) else { return nil }
        if role == "partner", ["whatsapp-support", "customers"].contains(id) { return nil }
        return id
    }
}

/// The shell's green (`ShellBrand.primary`) and the web's slate ground.
enum AdminPalette {
    static let green = Color(red: 0.122, green: 0.420, blue: 0.227)
    static let deep = Color(red: 0.059, green: 0.239, blue: 0.122)
    static let mint = Color(red: 0.373, green: 0.749, blue: 0.525)
    static let amber = Color(red: 0.91, green: 0.69, blue: 0.29)
    static var field: LinearGradient {
        LinearGradient(colors: [Color(red: 0.122, green: 0.420, blue: 0.227), Color(red: 0.059, green: 0.157, blue: 0.11)],
                       startPoint: .topLeading, endPoint: .bottomTrailing)
    }
}
