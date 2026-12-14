import UIKit
@preconcurrency import CoreSpotlight
import WidgetKit

/// Everything that lives outside the app's own screens: the widget's reading, Spotlight entries for the
/// latest invoices and orders, and the `alturathadmin://open/<screen>` links the widget uses. Home Screen quick
/// actions and the screen entries in Spotlight belong to the shell (`ShellModel.publishSystemEntries`).
/// No audio, no speech: only what the person sees on screen.
@MainActor
final class AdminCompanion {
    static let shared = AdminCompanion()

    private static let spotlightDomain = "alturath.records"
    private static let recordPrefix = "alturath.rec:"
    private var waNeedsSupport: Int?
    /// The same without claimed conversations: what the Live Activity counts.
    private var waOnCard: Int?
    private var lastSignature = ""
    private var lastPending: Int?
    private var lastRole: String?
    private var lastSince: Date?
    private var lastToday: Int?
    private var lastAccount: String?

    /// The quick actions: the screens the native shell has, first, then the rest in the page's order.
    nonisolated static func prioritized(_ list: [ShellNavItem]) -> [ShellNavItem] {
        let first = ["invoices-list", "new-invoice", "orders", "whatsapp-support"]
        let head = first.compactMap { id in list.first { $0.id == id } }
        let rest = (list.filter(\.tab) + list.filter { !$0.tab }).filter { i in !head.contains { $0.id == i.id } }
        return head + rest
    }

    // MARK: A new reading

    /// Called with each fresh (not cached) reading of the person's own invoices and orders.
    func update(from s: AdminSnapshot, role: AdminRole?, now: Date = Date()) {
        guard let role, let account = s.account, !account.uid.isEmpty else { return }
        let b = Self.briefing(from: s, role: role, needsSupport: role == .admin ? waNeedsSupport : nil, now: now)
        let signature = "\(b.account)|\(b.todayCount)|\(b.todayPaidTotal)|\(b.pendingOrders)|\(b.needsSupport ?? -1)|\(b.latest.map(\.id).joined(separator: ","))"
        if signature != lastSignature {
            lastSignature = signature
            AdminShared.writeBriefing(b)
            WidgetCenter.shared.reloadAllTimelines()
        }
        lastPending = AdminLogic.pendingOrders(s).count
        lastRole = role.rawValue
        let waiting = AdminLogic.pendingOrders(s)
        lastSince = waiting.compactMap(\.when).filter { $0 <= now }.min()
        lastToday = role == .admin ? s.orders.filter { $0.state != "cancelled" && AdminLogic.Period.today.contains($0.when, now: now) }.count : nil
        lastAccount = account.uid
        syncLive()
        // The Apple Watch gets its own reading of the same data (AdminWatchLink.swift); it follows every new reading.
        AdminWatchLink.shared.reading(s, role: role, now: now)
        indexSpotlight(s)
    }

    /// The Lock Screen's Live Activity: site orders waiting for payment and WhatsApp conversations that need a person (counts only).
    private func syncLive() {
        guard let pending = lastPending else { return }
        // An admin's inbox is not read yet (a cold start): an empty site queue alone must not end a running activity with a false «nothing waits».
        if lastRole == "admin", waOnCard == nil, pending == 0 { return }
        AdminLive.shared.sync(pending: pending, support: lastRole == "admin" ? waOnCard : nil, role: lastRole,
                              since: lastSince, today: lastToday, account: lastAccount)
    }

    /// The WhatsApp inbox count (admin only), for the widget.
    func updateInbox(needsSupport: Int, onCard: Int) {
        guard AdminNative.shared.role == .admin else { return }
        waNeedsSupport = needsSupport
        waOnCard = onCard
        syncLive()
        AdminWatchLink.shared.inbox(onCard: onCard)
        if var b = AdminShared.readBriefing(), b.needsSupport != needsSupport {
            b.needsSupport = needsSupport
            AdminShared.writeBriefing(b)
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    nonisolated static func briefing(from s: AdminSnapshot, role: AdminRole, needsSupport: Int?, now: Date) -> AdminBriefing {
        let today = s.invoices.filter { AdminLogic.Period.today.contains($0.when, now: now) }
        let paid = today.filter { $0.state == "paid" }.reduce(0) { $0 + $1.total }
        let latest = s.invoices.prefix(3).map {
            AdminBriefing.Item(id: $0.id, title: ($0.isOrder ? "طلب " : "فاتورة ") + $0.id, detail: AdminLogic.money($0.total), state: $0.state)
        }
        return AdminBriefing(account: s.account?.uid ?? "", role: role.rawValue, updatedAt: now, todayCount: today.count,
                             todayPaidTotal: paid, pendingOrders: AdminLogic.pendingOrders(s).count, needsSupport: needsSupport, latest: latest)
    }

    /// Signed out (or another account): nothing of the last person remains outside the app.
    func forget() {
        AdminLive.shared.forget()
        AdminWatchLink.shared.signedOut()
        lastPending = nil; lastRole = nil; lastSince = nil; lastToday = nil; lastAccount = nil
        AdminShared.clear()
        lastSignature = ""
        waNeedsSupport = nil
        waOnCard = nil
        WidgetCenter.shared.reloadAllTimelines()
        KitSpotlight.clear(domain: Self.spotlightDomain)
        ShellContinuity.shared.stop()
        InvoiceDocument.clean()
    }

    // MARK: Links

    @discardableResult
    func open(destination id: String) -> Bool {
        ShellModel.shared.whenSignedIn {
            // Until the role is known (cold launch from an intent), treat the person as the least-privileged role.
            let role = AdminNative.shared.role?.rawValue ?? "partner"
            guard let allowed = AdminShared.allowedDestination(id, role: role) else { return }
            ShellModel.shared.open(allowed)
        }
        return true
    }

    func handle(url: URL) -> Bool {
        guard url.scheme == AdminShared.scheme else { return false }
        if let id = AdminShared.destination(from: url) { _ = open(destination: id) }
        return true
    }

    /// A Spotlight result for one invoice or order: the log opens on that number.
    func handle(activity: NSUserActivity) -> Bool {
        // «افتح على الآيفون» on the watch: a short route name, mapped to a destination the app knows, then checked against the person's
        // role by `open(destination:)` (never anything else).
        if activity.activityType == AdminWristWire.handoffType(bundleID: Bundle.main.bundleIdentifier ?? AdminWristWire.bundleID) {
            if let route = activity.userInfo?[AdminWristWire.routeKey] as? String, let id = AdminWristWire.destination(forRoute: route) {
                _ = open(destination: id)
            }
            return true
        }
        guard activity.activityType == CSSearchableItemActionType,
              let raw = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String, raw.hasPrefix(Self.recordPrefix) else { return false }
        let key = String(raw.dropFirst(Self.recordPrefix.count))
        // Entries indexed before orders were indexed carry the bare invoice number.
        if let parsed = AdminOutside.parse(entityID: key) { open(record: parsed.number, isOrder: parsed.isOrder) }
        else { open(record: key, isOrder: false) }
        return true
    }

    /// One invoice or order (Spotlight, Shortcuts, Siri): its list opens with the number as the search. Opens only.
    func open(record number: String, isOrder: Bool) {
        ShellModel.shared.whenSignedIn {
            guard let role = AdminNative.shared.role,
                  let screen = AdminShared.allowedDestination(isOrder ? AdminOutside.Screen.orders.rawValue : AdminOutside.Screen.invoices.rawValue, role: role.rawValue)
            else { return }
            guard let query = AdminLogic.recordQuery(number) else { return }
            ShellModel.shared.open(screen)
            // Web-first: an order opens on the orders page (OrderPage takes it, as a push does); an invoice
            // opens the page's invoice log searched by its number.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                if isOrder { AdminDeepLink.open(query, destination: screen) } else { ShellModel.shared.findRecord(query) }
            }
        }
    }

    // MARK: Spotlight

    private func indexSpotlight(_ s: AdminSnapshot) {
        // Only the number, the state and the date: a customer's name, phone and the amount never enter the system-wide index.
        var items: [CSSearchableItem] = []
        let recent = Array(s.invoices.prefix(30)) + Array(s.orders.prefix(20))
        for r in recent where !r.id.isEmpty {
            let a = CSSearchableItemAttributeSet(contentType: .content)
            a.title = AdminOutside.title(r)
            a.contentDescription = AdminOutside.subtitle(r)
            a.keywords = [r.id]
            a.contentCreationDate = r.when
            let it = CSSearchableItem(uniqueIdentifier: Self.recordPrefix + AdminOutside.entityID(r), domainIdentifier: Self.spotlightDomain, attributeSet: a)
            it.expirationDate = Date().addingTimeInterval(7 * 24 * 3600)
            // iOS 18: «open it» from Spotlight is the same record Siri and Shortcuts know (AdminRecordEntity).
            if #available(iOS 18.0, *) { it.associateAppEntity(AdminRecordEntity(r), priority: r.isOrder && r.state == "pending" ? 2 : 1) }
            items.append(it)
        }
        // Only what the current person has: the previous list goes first (an empty list clears the domain).
        let index = CSSearchableIndex.default()
        index.deleteSearchableItems(withDomainIdentifiers: [Self.spotlightDomain]) { _ in
            if !items.isEmpty { index.indexSearchableItems(items) { _ in } }
        }
    }
}
