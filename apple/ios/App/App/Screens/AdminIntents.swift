import AppIntents
import SwiftUI

// MARK: - Shortcuts, Siri and Spotlight actions
//
// Every action here either OPENS a screen of the app (the page then decides what the person may see and do)
// or SHOWS two counts in a silent card. Nothing is created, changed, sent or deleted from outside the app:
// «فاتورة جديدة» opens the site's own form, which the person fills and saves themselves. No spoken answer
// (no `dialog:`), no audio. Invoices and orders are offered by number, date and state only: never the
// customer's name or phone, never an amount. The data is the person's own cached reading (KitStore,
// per signed-in account, erased at sign-out), so nothing appears for a signed-out device.

@available(iOS 16.0, *)
enum AdminScreenOption: String, AppEnum {
    // Raw values are persisted in people's shortcuts: never rename or reorder them.
    case dashboard, invoices, newInvoice, orders, whatsapp, customers

    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "شاشة")
    static let caseDisplayRepresentations: [AdminScreenOption: DisplayRepresentation] = [
        .dashboard: DisplayRepresentation(title: "الرئيسية", image: .init(systemName: "house")),
        .invoices: DisplayRepresentation(title: "سجل الفواتير", image: .init(systemName: "doc.text")),
        .newInvoice: DisplayRepresentation(title: "فاتورة جديدة", image: .init(systemName: "doc.badge.plus")),
        .orders: DisplayRepresentation(title: "طلبات الموقع", image: .init(systemName: "bag")),
        .whatsapp: DisplayRepresentation(title: "دعم واتساب", image: .init(systemName: "bubble.left.and.bubble.right")),
        .customers: DisplayRepresentation(title: "العملاء", image: .init(systemName: "person.2")),
    ]

    var route: AdminOutside.Screen {
        switch self {
        case .dashboard: return .dashboard
        case .invoices: return .invoices
        case .newInvoice: return .newInvoice
        case .orders: return .orders
        case .whatsapp: return .whatsapp
        case .customers: return .customers
        }
    }
}

// MARK: An invoice or a site order

@available(iOS 16.0, *)
struct AdminRecordEntity: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "فاتورة أو طلب")
    static let defaultQuery = AdminRecordQuery()

    /// «invoice:<number>» / «order:<number>»: the server's own number, stable across launches and devices.
    let id: String
    @Property(title: "الرقم") var number: String
    @Property(title: "الحالة") var state: String
    @Property(title: "التاريخ") var date: Date?
    let isOrder: Bool
    let title: String
    let subtitle: String

    init(_ r: AdminRecord) {
        id = AdminOutside.entityID(r)
        isOrder = r.isOrder
        title = AdminOutside.title(r)
        subtitle = AdminOutside.subtitle(r)
        number = r.id
        state = AdminOutside.stateTitle(r.state)
        date = r.when
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(title)", subtitle: "\(subtitle)", image: .init(systemName: isOrder ? "bag" : "doc.text"))
    }
}

/// iOS 18: the Spotlight result for an invoice or order is the same record Siri and Shortcuts know.
@available(iOS 18.0, *)
extension AdminRecordEntity: IndexedEntity {}

@available(iOS 16.0, *)
struct AdminRecordQuery: EntityStringQuery {
    func entities(for identifiers: [AdminRecordEntity.ID]) async throws -> [AdminRecordEntity] {
        guard let s = await AdminIntentData.snapshot() else { return [] }
        return identifiers.compactMap { AdminOutside.record(entityID: $0, in: s).map(AdminRecordEntity.init) }
    }

    /// By number only (AdminOutside.matching): typing a customer's name finds nothing from outside the app.
    func entities(matching string: String) async throws -> [AdminRecordEntity] {
        guard let s = await AdminIntentData.snapshot() else { return [] }
        return AdminOutside.matching(s, query: string).map(AdminRecordEntity.init)
    }

    func suggestedEntities() async throws -> [AdminRecordEntity] {
        guard let s = await AdminIntentData.snapshot() else { return [] }
        return AdminOutside.matching(s, query: "", limit: 15).map(AdminRecordEntity.init)
    }
}

/// The signed-in person's own reading: what the screens show now, else what they cached on disk for this account.
enum AdminIntentData {
    @MainActor
    static func snapshot() -> AdminSnapshot? {
        let native = AdminNative.shared
        guard native.store.identity != nil else { return nil }
        if let live = native.feed.value { return live }
        return native.store.load(AdminSnapshot.self, key: "snapshot")?.value
    }
}

// MARK: Opening

@available(iOS 16.0, *)
struct OpenAdminScreenIntent: AppIntent {
    static let title: LocalizedStringResource = "افتح شاشة في إدارة التراث"
    static let description = IntentDescription("يفتح التطبيق على الشاشة المختارة. لا يُنشئ ولا يغيّر شيئاً.")
    @available(iOS, introduced: 16.0, deprecated: 26.0, message: "supportedModes")
    static let openAppWhenRun = true
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "الشاشة", default: .orders) var screen: AdminScreenOption

    init() {}
    init(screen: AdminScreenOption) { self.screen = screen }

    static var parameterSummary: some ParameterSummary { Summary("افتح \(\.$screen)") }

    func perform() async throws -> some IntentResult {
        let id = screen.route.rawValue
        await MainActor.run { _ = AdminCompanion.shared.open(destination: id) }
        return .result()
    }
}

@available(iOS 16.0, *)
struct OpenAdminRecordIntent: AppIntent {
    static let title: LocalizedStringResource = "افتح فاتورة أو طلباً"
    static let description = IntentDescription("يفتح سجل الفواتير أو طلبات الموقع على هذا الرقم. التعديل والدفع يبقيان في التطبيق.")
    @available(iOS, introduced: 16.0, deprecated: 26.0, message: "supportedModes")
    static let openAppWhenRun = true
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    @Parameter(title: "الفاتورة أو الطلب") var record: AdminRecordEntity

    init() {}
    init(record: AdminRecordEntity) { self.record = record }

    static var parameterSummary: some ParameterSummary { Summary("افتح \(\.$record)") }

    func perform() async throws -> some IntentResult {
        let number = record.number, isOrder = record.isOrder
        await MainActor.run { AdminCompanion.shared.open(record: number, isOrder: isOrder) }
        return .result()
    }
}

@available(iOS 16.0, *)
struct FindAdminInvoiceIntent: AppIntent {
    static let title: LocalizedStringResource = "ابحث عن فاتورة بالرقم"
    static let description = IntentDescription("يفتح سجل الفواتير والبحث فيه على هذا الرقم.")
    @available(iOS, introduced: 16.0, deprecated: 26.0, message: "supportedModes")
    static let openAppWhenRun = true
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .foreground(.immediate) }

    /// Optional (no intent asks for a value before it runs): without a number the log opens on its own search.
    @Parameter(title: "رقم الفاتورة") var number: String?

    init() {}

    static var parameterSummary: some ParameterSummary { Summary("ابحث عن \(\.$number)") }

    func perform() async throws -> some IntentResult {
        let q = (number ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        await MainActor.run {
            if q.isEmpty { _ = AdminCompanion.shared.open(destination: AdminOutside.Screen.invoices.rawValue) }
            else { AdminCompanion.shared.open(record: q, isOrder: false) }
        }
        return .result()
    }
}

// MARK: Reading (silent card, counts only)

@available(iOS 16.0, *)
struct ShowAdminQueueIntent: AppIntent {
    static let title: LocalizedStringResource = "ما الذي ينتظر؟"
    static let description = IntentDescription("طلبات الموقع التي تنتظر الدفع ومحادثات واتساب التي تحتاج رداً، كما قرأها التطبيق اليوم. أرقام فقط.")
    @available(iOS, introduced: 16.0, deprecated: 26.0, message: "supportedModes")
    static let openAppWhenRun = false
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { .background }

    func perform() async throws -> some IntentResult & ShowsSnippetView {
        let queue = AdminQueue.from(AdminShared.readBriefing())
        return .result(view: AdminQueueSnippet(queue: queue))
    }
}

struct AdminQueueSnippet: View {
    let queue: AdminQueue?

    private static let time: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ar-u-nu-latn"); f.timeZone = AdminLogic.kuwait; f.dateFormat = "h:mm a"
        return f
    }()

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let queue {
                HStack(spacing: 10) {
                    tile(queue.pending, "طلبات تنتظر الدفع", "bag.fill")
                    if let n = queue.support { tile(n, "محادثات تحتاج رداً", "bubble.left.and.bubble.right.fill") }
                }
                Text("آخر قراءة \(Self.time.string(from: queue.updatedAt))")
                    .font(.caption2).foregroundStyle(.secondary)
            } else {
                Label("افتح إدارة التراث لقراءة اليوم.", systemImage: "tray")
                    .font(.subheadline.weight(.semibold))
            }
        }
        .padding()
        .environment(\.layoutDirection, .rightToLeft)
    }

    private func tile(_ n: Int, _ label: String, _ symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: symbol).font(.caption).foregroundStyle(n > 0 ? AdminPalette.amber : AdminPalette.mint)
            Text("\(n)").font(.title.weight(.bold).monospacedDigit())
            Text(label).font(.caption).foregroundStyle(.secondary).lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(AdminPalette.green.opacity(0.12)))
    }
}

// MARK: Shortcuts app and Siri (English phrases here, Arabic in ar.lproj/AppShortcuts.strings; each must name the app)

@available(iOS 16.0, *)
struct AdminShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: ShowAdminQueueIntent(), phrases: [
            "What's waiting in \(.applicationName)",
            "What is waiting in \(.applicationName)",
        ], shortTitle: "ما ينتظر", systemImageName: "tray.full")
        AppShortcut(intent: OpenAdminScreenIntent(screen: .orders), phrases: [
            "Open site orders in \(.applicationName)",
        ], shortTitle: "طلبات الموقع", systemImageName: "bag")
        AppShortcut(intent: OpenAdminScreenIntent(screen: .newInvoice), phrases: [
            "New invoice in \(.applicationName)",
        ], shortTitle: "فاتورة جديدة", systemImageName: "doc.badge.plus")
        AppShortcut(intent: OpenAdminScreenIntent(), phrases: [
            "Open \(\.$screen) in \(.applicationName)",
        ], shortTitle: "افتح شاشة", systemImageName: "square.grid.2x2")
        AppShortcut(intent: OpenAdminRecordIntent(), phrases: [
            "Open an invoice in \(.applicationName)",
        ], shortTitle: "افتح فاتورة", systemImageName: "doc.text.magnifyingglass")
    }
}
