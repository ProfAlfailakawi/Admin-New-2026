import SwiftUI
#if os(iOS)
import QuickLook
#endif

// MARK: - سجل الفواتير and طلبات الموقع (one list, two sources)

enum RecordsMode {
    case invoices, orders
    var title: String { self == .invoices ? "سجل الفواتير" : "طلبات الموقع" }
    var search: String { self == .invoices ? "رقم الفاتورة أو العميل أو الهاتف" : "رقم الطلب أو العميل أو الهاتف" }
    var emptySymbol: String { self == .invoices ? "doc.text" : "bag" }
    var emptyTitle: String { self == .invoices ? "ماكو فواتير!" : "ماكو طلبات" }
    func list(_ s: AdminSnapshot) -> [AdminRecord] { self == .invoices ? s.invoices : s.orders }
}

struct RecordRoute: Hashable { let id: String }

#if os(iOS)
struct RecordsScreen: View {
    let mode: RecordsMode
    var openWeb: (String?) -> Void
    var embedded: Bool

    @ObservedObject private var native = AdminNative.shared
    @ObservedObject private var feed = AdminNative.shared.feed
    @State private var query = ""
    @State private var period: AdminLogic.Period = .all
    @State private var state: AdminLogic.StateFilter = .all
    @State private var selected: String?
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    private var wide: Bool { width >= 700 }

    var body: some View {
        AdminNav(embedded: embedded) {
            ZStack {
                KitResourceView(resource: feed, retry: { Task { await native.refresh() } }) { snapshot in
                    content(snapshot)
                }
                WidthReader(width: $width).allowsHitTesting(false)
            }
            .navigationTitle(mode.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { AdminToolbar(openWeb: { openWeb(nil) }, refresh: { Task { await native.refresh() } }) }
        }
        .task { await native.refresh(force: false); takePending() }
        .onChange(of: native.pendingRecord) { _ in takePending() }
    }

    private func takePending() {
        guard let id = native.pendingRecord else { return }
        query = id; period = .all; state = .all
        native.pendingRecord = nil
    }

    @ViewBuilder
    private func content(_ snapshot: AdminSnapshot) -> some View {
        let all = mode.list(snapshot)
        let rows = AdminLogic.filter(all, query: query, period: period, state: state)
        let sum = AdminLogic.summary(rows)
        let isPartner = native.role == .partner
        if wide {
            HStack(spacing: 0) {
                list(rows: rows, all: all, sum: sum, wide: true)
                    .frame(width: min(420, width * 0.42))
                Divider()
                Group {
                    if let rec = all.first(where: { $0.id == selected }) {
                        RecordDetail(record: rec, isPartner: isPartner, openWeb: openWeb).id(rec.id)
                    } else {
                        KitEmptyView(symbol: mode.emptySymbol, title: "اختر من القائمة", message: "تظهر هنا التفاصيل.")
                    }
                }
                .frame(maxWidth: .infinity)
            }
        } else {
            list(rows: rows, all: all, sum: sum, wide: false)
                .navigationDestination(for: RecordRoute.self) { route in
                    if let rec = all.first(where: { $0.id == route.id }) {
                        RecordDetail(record: rec, isPartner: isPartner, openWeb: openWeb)
                    }
                }
        }
    }

    private func list(rows: [AdminRecord], all: [AdminRecord], sum: AdminLogic.Summary, wide: Bool) -> some View {
        let groups = AdminLogic.groupByDay(rows)
        return List(selection: wide ? $selected : .constant(nil)) {
            Section {
                VStack(spacing: KitTheme.Space.m) {
                    // Large text: one tile per line, so no number or caption is cut short.
                    let tiles = Group {
                        StatTile(title: mode == .invoices ? "عدد الفواتير" : "عدد الطلبات", value: "\(sum.count)")
                        StatTile(title: "مدفوع", value: AdminLogic.money(sum.paidTotal), tint: KitTheme.success)
                        StatTile(title: "بانتظار الدفع", value: AdminLogic.money(sum.pendingTotal), tint: KitTheme.warning)
                    }
                    if typeSize.isAccessibilitySize { VStack(alignment: .leading, spacing: KitTheme.Space.m) { tiles } }
                    else { HStack(spacing: KitTheme.Space.l) { tiles } }
                    Picker("الفترة", selection: $period) {
                        ForEach(AdminLogic.Period.allCases) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    FilterChips(items: AdminLogic.StateFilter.allCases.map {
                        .init(id: $0, title: $0.title, count: $0 == .all ? nil : all.filter($0.accepts).count)
                    }, selection: $state)
                    .padding(.horizontal, -KitTheme.Space.l)
                }
                .padding(.vertical, 2)
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
            if rows.isEmpty {
                Section {
                    KitEmptyView(symbol: all.isEmpty ? mode.emptySymbol : "magnifyingglass",
                                 title: all.isEmpty ? mode.emptyTitle : "لا نتائج",
                                 message: all.isEmpty ? nil : "غيّر البحث أو الفترة أو الحالة.",
                                 actionTitle: all.isEmpty ? nil : "امسح المرشحات",
                                 action: all.isEmpty ? nil : { query = ""; period = .all; state = .all })
                        .frame(minHeight: 260)
                        .listRowBackground(Color.clear)
                }
            }
            ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                Section(AdminLogic.dayTitle(group.day)) {
                    ForEach(group.rows) { rec in
                        row(rec, wide: wide)
                    }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: mode.search)
        .refreshable { await native.refresh() }
    }

    @ViewBuilder
    private func row(_ rec: AdminRecord, wide: Bool) -> some View {
        let label = RecordRow(record: rec)
        Group {
            if wide { label.tag(Optional(rec.id)) } else { NavigationLink(value: RecordRoute(id: rec.id)) { label } }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            if let url = AdminLogic.whatsappURL(phone: rec.customerPhone, text: AdminLogic.shareText(rec)) {
                Button { AdminOpen.url(url) } label: { Label("واتساب", systemImage: "message") }.tint(KitTheme.success)
            }
            if let tel = AdminLogic.telURL(rec.customerPhone) {
                Button { AdminOpen.url(tel) } label: { Label("اتصال", systemImage: "phone") }.tint(KitTheme.info)
            }
        }
        .swipeActions(edge: .leading, allowsFullSwipe: false) {
            Button { openWeb(rec.id) } label: { Label("في الويب", systemImage: "safari") }.tint(KitTheme.brand)
        }
        .contextMenu {
            Button { AdminOpen.copy(rec.id) } label: { Label("انسخ الرقم", systemImage: "doc.on.doc") }
            if !rec.paymentLink.isEmpty { Button { AdminOpen.copy(rec.paymentLink) } label: { Label("انسخ رابط الدفع", systemImage: "link") } }
            if let url = AdminLogic.whatsappURL(phone: rec.customerPhone, text: AdminLogic.shareText(rec)) {
                Button { AdminOpen.url(url) } label: { Label("أرسل بواتساب", systemImage: "message") }
            }
            Button { openWeb(rec.id) } label: { Label("عدّل أو اطبع في الويب", systemImage: "safari") }
        }
    }
}

#endif

struct RecordRow: View {
    let record: AdminRecord
    @Environment(\.dynamicTypeSize) private var typeSize

    private var chips: some View {
        HStack(spacing: 6) {
            StateChip(state: record.state)
            if record.isOrder { KitChip(text: "موقع", tint: KitTheme.info) }
            if record.converted { KitChip(text: "حُوّل لفاتورة", tint: KitTheme.textSecondary) }
        }
    }

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                // Large text: everything on its own line, nothing truncated.
                VStack(alignment: .leading, spacing: 4) {
                    Text(record.title).font(.body.weight(.semibold)).foregroundStyle(KitTheme.textPrimary)
                    Text(record.id).font(.caption.monospaced()).foregroundStyle(KitTheme.textSecondary)
                    MoneyText(value: record.total, font: .body.weight(.bold))
                    Text(AdminLogic.time(record.when)).font(.caption).foregroundStyle(KitTheme.textSecondary)
                    ScrollView(.horizontal, showsIndicators: false) { chips }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(record.title).font(.body.weight(.semibold)).foregroundStyle(KitTheme.textPrimary).lineLimit(1)
                        Text(record.id).font(.caption.monospaced()).foregroundStyle(KitTheme.textSecondary).lineLimit(1)
                        chips.padding(.top, 2)
                    }
                    Spacer(minLength: 8)
                    VStack(alignment: .trailing, spacing: 3) {
                        MoneyText(value: record.total, font: .body.weight(.bold))
                        Text(AdminLogic.time(record.when)).font(.caption).foregroundStyle(KitTheme.textSecondary)
                    }
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

#if os(iOS)
// MARK: - One invoice or order

struct RecordDetail: View {
    let record: AdminRecord
    let isPartner: Bool
    var openWeb: (String?) -> Void
    /// The invoice as a PDF in Quick Look (made on demand, temporary): its own share button sends it on.
    @State private var document: URL?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: KitTheme.Space.l) {
                header
                customer
                if !record.deliveryDate.isEmpty || !record.address.isEmpty || !record.deliveryType.isEmpty { delivery }
                items
                totals
                if !record.paymentLink.isEmpty { link }
                if !record.notes.isEmpty { notes }
                Button { openWeb(record.id) } label: {
                    Label(record.isOrder ? "غيّر الحالة أو حوّل لفاتورة أو ادفع في الويب" : "عدّل أو اطبع أو احذف في الويب", systemImage: "safari")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered).tint(KitTheme.brand).controlSize(.large)
                Text("التعديل والدفع والحذف والطباعة تبقى في الموقع نفسه لأنها تحدّث المخزون وحسابات الموردين.")
                    .font(.footnote).foregroundStyle(KitTheme.textSecondary)
            }
            .padding(KitTheme.Space.l)
            .frame(maxWidth: 720)
            .frame(maxWidth: .infinity)
        }
        .background(KitTheme.background)
        .navigationTitle(record.id)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button { document = InvoiceDocument.file(for: record) } label: { Image(systemName: "doc.richtext") }
                    .accessibilityLabel(record.isOrder ? "الطلب كملف PDF" : "الفاتورة كملف PDF")
                ShareLink(item: AdminLogic.shareText(record)) { Image(systemName: "square.and.arrow.up") }
                    .accessibilityLabel("مشاركة")
            }
        }
        .quickLookPreview($document)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                StateChip(state: record.state)
                if record.isOrder { KitChip(text: "طلب من الموقع", tint: KitTheme.info) }
                Spacer()
                Text(AdminLogic.time(record.when)).font(.footnote).foregroundStyle(KitTheme.textSecondary)
            }
            MoneyText(value: record.total, font: KitTheme.number(.largeTitle))
            if let d = record.when {
                Text(AdminLogic.dayTitle(AdminLogic.calendar.startOfDay(for: d))).font(.subheadline).foregroundStyle(KitTheme.textSecondary)
            }
            if record.statusText.unicodeScalars.contains(where: { (0x0600...0x06FF).contains($0.value) }), record.statusText != StateChip.title(record.state) {
                Text(record.statusText).font(.footnote).foregroundStyle(KitTheme.textSecondary)
            }
        }
        .kitCard()
    }

    private var customer: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("العميل").font(KitTheme.headline())
            Text(record.title).font(.body.weight(.semibold))
            if !record.customerPhone.isEmpty {
                Text(record.customerPhone).font(.callout.monospacedDigit()).foregroundStyle(KitTheme.textSecondary)
                HStack(spacing: 10) {
                    if let tel = AdminLogic.telURL(record.customerPhone) {
                        Button { AdminOpen.url(tel) } label: { Label("اتصال", systemImage: "phone").frame(maxWidth: .infinity) }
                            .buttonStyle(.bordered).tint(KitTheme.info)
                    }
                    if let wa = AdminLogic.whatsappURL(phone: record.customerPhone, text: AdminLogic.shareText(record)) {
                        Button { AdminOpen.url(wa) } label: { Label("واتساب", systemImage: "message").frame(maxWidth: .infinity) }
                            .buttonStyle(.borderedProminent).tint(KitTheme.success)
                    }
                }
                .controlSize(.regular)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private var delivery: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("التوصيل").font(KitTheme.headline())
            if !record.deliveryDate.isEmpty { labeled("الموعد", [record.deliveryDate, record.deliveryTime].filter { !$0.isEmpty }.joined(separator: " — ")) }
            if !record.address.isEmpty { labeled("العنوان", record.address) }
            if !record.paymentMethod.isEmpty { labeled("الدفع", record.paymentMethod) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private var items: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("الأصناف").font(KitTheme.headline())
            if record.lines.isEmpty {
                Text("لا أصناف مسجّلة.").font(.subheadline).foregroundStyle(KitTheme.textSecondary)
            }
            ForEach(Array(record.lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .firstTextBaseline) {
                    Text("\(AdminLogic.quantity(line.q)) ×").font(.callout.monospacedDigit()).foregroundStyle(KitTheme.textSecondary)
                    Text(line.n).lineLimit(2)
                    Spacer(minLength: 8)
                    MoneyText(value: line.total, font: .callout)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private var totals: some View {
        VStack(spacing: 8) {
            if !record.lines.isEmpty { totalRow("المجموع الفرعي", record.subtotal) }
            if record.deliveryFee > 0 { totalRow("التوصيل", record.deliveryFee) }
            if record.discount > 0 { totalRow("الخصم", -record.discount) }
            Divider()
            HStack { Text("الإجمالي").font(KitTheme.headline()); Spacer(); MoneyText(value: record.total, font: KitTheme.number(.headline)) }
        }
        .kitCard()
    }

    private var link: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("رابط الدفع").font(KitTheme.headline())
            Text(record.paymentLink).font(.footnote.monospaced()).foregroundStyle(KitTheme.textSecondary).lineLimit(2).textSelection(.enabled)
            Button { AdminOpen.copy(record.paymentLink) } label: { Label("انسخ الرابط", systemImage: "doc.on.doc") }
                .buttonStyle(.bordered).tint(KitTheme.brand)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private var notes: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("ملاحظات").font(KitTheme.headline())
            Text(record.notes).font(.callout)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private func labeled(_ k: String, _ v: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(k).font(.subheadline).foregroundStyle(KitTheme.textSecondary).frame(width: 64, alignment: .leading)
            Text(v).font(.callout)
        }
        .accessibilityElement(children: .combine)
    }

    private func totalRow(_ k: String, _ v: Double) -> some View {
        HStack { Text(k).foregroundStyle(KitTheme.textSecondary); Spacer(); MoneyText(value: v) }
    }
}
#endif
