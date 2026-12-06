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
    private var lastSignature = ""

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
        indexSpotlight(s)
    }

    /// The WhatsApp inbox count (admin only), for the widget.
    func updateInbox(needsSupport: Int) {
        guard AdminNative.shared.role == .admin else { return }
        waNeedsSupport = needsSupport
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
        AdminShared.clear()
        lastSignature = ""
        waNeedsSupport = nil
        WidgetCenter.shared.reloadAllTimelines()
        CSSearchableIndex.default().deleteSearchableItems(withDomainIdentifiers: [Self.spotlightDomain]) { _ in }
    }

    // MARK: Links

    @discardableResult
    func open(destination id: String) -> Bool {
        ShellModel.shared.whenSignedIn {
            let role = AdminNative.shared.role?.rawValue ?? "admin"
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
        guard activity.activityType == CSSearchableItemActionType,
              let raw = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String, raw.hasPrefix(Self.recordPrefix) else { return false }
        let id = String(raw.dropFirst(Self.recordPrefix.count))
        ShellModel.shared.whenSignedIn {
            guard AdminNative.shared.role != nil else { return }
            ShellModel.shared.open("invoices-list")
            // The native log is on top of the page; the number goes to the page's own search for «افتح في الويب».
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { AdminNative.shared.focus(record: id) }
        }
        return true
    }

    // MARK: Spotlight

    private func indexSpotlight(_ s: AdminSnapshot) {
        var items: [CSSearchableItem] = []
        for r in s.invoices.prefix(30) {
            let a = CSSearchableItemAttributeSet(contentType: .content)
            a.title = (r.isOrder ? "طلب " : "فاتورة ") + r.id + (r.customerName.isEmpty ? "" : " — " + r.customerName)
            a.contentDescription = [AdminLogic.money(r.total), StateChip.title(r.state)].joined(separator: " · ")
            a.keywords = [r.id, r.customerName].filter { !$0.isEmpty }
            let it = CSSearchableItem(uniqueIdentifier: Self.recordPrefix + r.id, domainIdentifier: Self.spotlightDomain, attributeSet: a)
            it.expirationDate = Date().addingTimeInterval(7 * 24 * 3600)
            items.append(it)
        }
        // Only what the current person has: the previous list goes first.
        CSSearchableIndex.default().deleteSearchableItems(withDomainIdentifiers: [Self.spotlightDomain]) { _ in
            if !items.isEmpty { CSSearchableIndex.default().indexSearchableItems(items) { _ in } }
        }
    }
}
