import SwiftUI
import Charts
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
    @State private var rangeFrom = AdminLogic.calendar.date(byAdding: .day, value: -6, to: Date()) ?? Date()
    @State private var rangeTo = Date()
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
        let rows = AdminLogic.filter(all, query: query, period: period, state: state, range: (rangeFrom, rangeTo), orders: mode == .orders)
        let sum = AdminLogic.summary(rows, orders: mode == .orders)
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
                    let insights = mode == .invoices ? AdminLogic.insights(rows) : nil
                    let tiles = Group {
                        StatTile(title: mode == .invoices ? "عدد الفواتير" : "عدد الطلبات", value: "\(sum.count)")
                        StatTile(title: "مدفوع", value: AdminLogic.money(sum.paidTotal), tint: KitTheme.success)
                        StatTile(title: "بانتظار الدفع", value: AdminLogic.money(sum.pendingTotal), tint: KitTheme.warning)
                        // «إجمالي الربح»: the admin's alone (a partner's reading carries no profit).
                        if native.role != .partner, let profit = insights?.profitTotal {
                            StatTile(title: "إجمالي الربح", value: AdminLogic.money(profit), tint: KitTheme.success)
                        }
                    }
                    if typeSize.isAccessibilitySize { VStack(alignment: .leading, spacing: KitTheme.Space.m) { tiles } }
                    else {
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: KitTheme.Space.l) { tiles }
                            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], alignment: .leading, spacing: KitTheme.Space.m) { tiles }
                        }
                    }
                    if let insights { RecordsInsightsCard(insights: insights) }
                    Picker("الفترة", selection: $period) {
                        ForEach(AdminLogic.Period.allCases) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    if period == .custom { CustomRangePicker(from: $rangeFrom, to: $rangeTo) }
                    FilterChips(items: AdminLogic.StateFilter.offered(in: all, orders: mode == .orders).map { f in
                        .init(id: f, title: f.title, count: f == .all ? nil : all.filter { f.accepts($0, orders: mode == .orders) }.count)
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
        let label = RecordRow(record: rec, showsJourney: mode == .orders)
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
    /// The orders screen shows each order's journey under it (the invoice log does not, as on the web).
    var showsJourney = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private var chips: some View {
        HStack(spacing: 6) {
            if record.splitPending { KitChip(text: "القطية", tint: SplitCard.tint) }
            else if record.isOrder && record.needsSupplier && !record.converted { KitChip(text: "يحتاج اختيار المورد", tint: KitTheme.warning) }
            else { StateChip(state: record.state) }
            if record.isOrder { KitChip(text: "موقع", tint: KitTheme.info) }
            if record.converted { KitChip(text: "حُوّل لفاتورة", tint: KitTheme.textSecondary) }
            if !record.paymentText.isEmpty {
                Text(record.paymentText).font(.caption).foregroundStyle(KitTheme.textSecondary).lineLimit(1)
            }
        }
    }

    /// «مراحل الطلب» under a site order, small (the web's xs stepper).
    @ViewBuilder private var journey: some View {
        if showsJourney && record.isOrder {
            JourneyStepper(steps: AdminLogic.journey(record), compact: true).frame(maxWidth: 220, alignment: .leading)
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
                    journey
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(record.title).font(.body.weight(.semibold)).foregroundStyle(KitTheme.textPrimary).lineLimit(1)
                        Text(record.id).font(.caption.monospaced()).foregroundStyle(KitTheme.textSecondary).lineLimit(1)
                        chips.padding(.top, 2)
                        journey.padding(.top, 2)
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
                if record.isOrder {
                    JourneyStepper(steps: AdminLogic.journey(record)).kitCard()
                }
                customer
                if !record.deliveryDate.isEmpty || !record.address.isEmpty || !record.deliveryLabel.isEmpty || !record.zone.isEmpty || !record.paymentText.isEmpty { delivery }
                items
                if let split = record.split { SplitCard(split: split) }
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
            if !record.deliveryLabel.isEmpty { labeled("النوع", record.deliveryLabel) }
            if !record.zone.isEmpty { labeled("المنطقة", record.zone) }
            if !record.deliveryDate.isEmpty { labeled("الموعد", [record.deliveryDate, record.deliveryTime].filter { !$0.isEmpty }.joined(separator: " — ")) }
            if !record.address.isEmpty { labeled("العنوان", record.address) }
            if !record.paymentText.isEmpty { labeled("الدفع", record.paymentText) }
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
            ForEach(Array(record.lines.enumerated()), id: \.offset) { i, line in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("\(AdminLogic.quantity(line.q)) ×").font(.callout.monospacedDigit()).foregroundStyle(KitTheme.textSecondary)
                        Text(line.n).lineLimit(2)
                        Spacer(minLength: 8)
                        MoneyText(value: line.total, font: .callout)
                    }
                    .accessibilityElement(children: .combine)
                    LineExtras(line: line)
                }
                if i < record.lines.count - 1 { Divider().opacity(0.5) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private var totals: some View {
        VStack(spacing: 8) {
            if record.addonsSum > 0 {
                totalRow("الأصناف", record.linesTotal)
                totalRow("الإضافات", record.addonsSum)
            }
            if !record.lines.isEmpty { totalRow("المجموع الفرعي", record.subtotal) }
            if record.deliveryFee > 0 { totalRow(record.deliveryLabel.isEmpty ? "التوصيل" : "التوصيل (\(record.deliveryLabel))", record.deliveryFee) }
            if record.discount > 0 { totalRow("الخصم", -record.discount) }
            Divider()
            HStack { Text("الإجمالي").font(KitTheme.headline()); Spacer(); MoneyText(value: record.total, font: KitTheme.number(.headline)) }
            // The admin's alone, as the web's «إجمالي الربح».
            if !isPartner, let profit = record.profit {
                HStack { Text("الربح").foregroundStyle(KitTheme.textSecondary); Spacer(); MoneyText(value: profit, font: .body.weight(.semibold)).foregroundStyle(KitTheme.success) }
            }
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

// MARK: - What a line, a split and an order's journey carry (shared by the iPhone, iPad and Mac details)

/// Under a line's name: its supplier, the line's own note, preparation instructions and its add-ons with
/// their prices («تفاصيل الإضافات»), as the web's expanded invoice and order show them.
struct LineExtras: View {
    let line: AdminLine
    var showSupplier = true

    var body: some View {
        if hasAny {
            VStack(alignment: .leading, spacing: 4) {
                if showSupplier, !line.s.isEmpty {
                    Label(line.s, systemImage: "shippingbox")
                        .font(.caption).foregroundStyle(KitTheme.textSecondary)
                        .accessibilityLabel("المورد: \(line.s)")
                }
                if !line.note.isEmpty {
                    Text("ملاحظة: \(line.note)")
                        .font(.caption.weight(.semibold)).foregroundStyle(KitTheme.warning)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(KitTheme.warning.opacity(0.12)))
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !line.prep.isEmpty {
                    Label(line.prep, systemImage: "exclamationmark.circle")
                        .font(.caption).foregroundStyle(KitTheme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !line.a.isEmpty {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("تفاصيل الإضافات").font(.caption2.weight(.bold)).foregroundStyle(KitTheme.textSecondary)
                        ForEach(Array(line.a.enumerated()), id: \.offset) { _, addon in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Image(systemName: "puzzlepiece.extension").font(.caption2).foregroundStyle(KitTheme.warning)
                                    .accessibilityHidden(true)
                                Text(addon.q > 1 ? "\(addon.n) (\(AdminLogic.quantity(addon.q))×)" : addon.n)
                                    .font(.caption.weight(.semibold))
                                Spacer(minLength: 6)
                                if addon.p > 0 {
                                    Text("+" + AdminLogic.money(addon.p)).font(.caption.weight(.bold).monospacedDigit())
                                        .foregroundStyle(KitTheme.warning)
                                } else {
                                    Text("مجاني").font(.caption.weight(.bold)).foregroundStyle(KitTheme.success)
                                }
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                    .padding(.top, 2)
                }
            }
        }
    }

    private var hasAny: Bool { (showSupplier && !line.s.isEmpty) || !line.note.isEmpty || !line.prep.isEmpty || !line.a.isEmpty }
}

/// «المشاركون باللعب» (roulette, with who paid) or «المشاركون بالقطية» (who paid what).
struct SplitCard: View {
    let split: AdminSplit

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(split.title, systemImage: "person.3").font(KitTheme.headline()).foregroundStyle(Self.tint)
            if !split.participants.isEmpty {
                KitFlow(spacing: 6) {
                    ForEach(Array(split.participants.enumerated()), id: \.offset) { _, name in
                        Text(name).font(.caption.weight(.semibold))
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(Capsule().fill(Self.tint.opacity(0.12)))
                            .overlay(Capsule().strokeBorder(Self.tint.opacity(0.3), lineWidth: 0.5))
                    }
                }
            }
            ForEach(Array(split.payments.enumerated()), id: \.offset) { _, p in
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(p.name).font(.callout.weight(.semibold))
                        if !p.phone.isEmpty {
                            Text(p.phone).font(.caption.monospacedDigit()).foregroundStyle(KitTheme.textSecondary)
                                .environment(\.layoutDirection, .leftToRight)
                        }
                    }
                    Spacer(minLength: 8)
                    MoneyText(value: p.amount, font: .callout.weight(.semibold))
                }
                .accessibilityElement(children: .combine)
            }
            if split.isRoulette, !split.loser.isEmpty {
                Label("بطل الليلة اللي دفعها: \(split.loser)", systemImage: "crown")
                    .font(.callout.weight(.semibold)).foregroundStyle(KitTheme.warning)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    /// The web's purple for split payments, in light and dark.
    static var tint: Color { .kitDynamic(light: "#7E22CE", dark: "#C4A1F5") }
}

/// A row of chips that wraps (participants' names).
struct KitFlow: Layout {
    var spacing: CGFloat = 6
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxW = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0, x + s.width > maxW { y += row + spacing; x = 0; row = 0 }
            x += s.width + spacing; row = max(row, s.height); widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + row)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0, x + s.width > bounds.width { y += row + spacing; x = 0; row = 0 }
            // Leading edge follows the layout direction (right in Arabic).
            v.place(at: CGPoint(x: bounds.minX + x, y: bounds.minY + y), proposal: ProposedViewSize(s))
            x += s.width + spacing; row = max(row, s.height)
        }
    }
}

/// «مراحل الطلب»: received → payment → invoice, as the web's DnaStepper (full in the detail, dots in a row).
struct JourneyStepper: View {
    let steps: [AdminLogic.JourneyStep]
    var compact = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    static func tint(_ s: AdminLogic.JourneyStep.State) -> Color {
        switch s {
        case .done: return KitTheme.success
        case .current: return KitTheme.accent
        case .blocked: return KitTheme.warning
        case .returned: return KitTheme.danger
        case .pending: return KitTheme.textSecondary.opacity(0.5)
        }
    }

    static func symbol(_ s: AdminLogic.JourneyStep.State) -> String {
        switch s {
        case .done: return "checkmark"
        case .current: return "circle.fill"
        case .blocked: return "exclamationmark"
        case .returned: return "xmark"
        case .pending: return "circle"
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
                VStack(spacing: compact ? 2 : 6) {
                    ZStack {
                        Circle().fill(Self.tint(step.state).opacity(step.state == .pending ? 0.12 : 0.18))
                        Circle().strokeBorder(Self.tint(step.state), lineWidth: compact ? 1 : 1.5)
                        Image(systemName: Self.symbol(step.state))
                            .font(.system(size: compact ? 7 : 11, weight: .bold))
                            .foregroundStyle(Self.tint(step.state))
                            .scaleEffect(step.state == .current && compact ? 0.6 : 1)
                    }
                    .frame(width: compact ? 16 : 28, height: compact ? 16 : 28)
                    Text(compact ? step.short : step.title)
                        .font(compact ? .caption2.weight(.semibold) : .caption.weight(.semibold))
                        .foregroundStyle(step.state == .pending ? KitTheme.textSecondary : KitTheme.textPrimary)
                        .multilineTextAlignment(.center).lineLimit(compact ? 1 : 2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity)
                .opacity(shown ? 1 : 0)
                .animation(KitMotion.animation(KitMotion.appear.delay(Double(i) * 0.08), reduce: reduceMotion), value: shown)
                if i < steps.count - 1 {
                    Capsule()
                        .fill(steps[i + 1].state == .pending ? KitTheme.separator : Self.tint(steps[i].state).opacity(0.6))
                        .frame(height: compact ? 1.5 : 2)
                        .frame(maxWidth: compact ? 18 : .infinity)
                        .padding(.top, compact ? 7 : 13)
                }
            }
        }
        .onAppear { shown = true }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("مراحل الطلب: " + steps.map { "\($0.title) \(Self.spoken($0.state))" }.joined(separator: "، "))
    }

    private static func spoken(_ s: AdminLogic.JourneyStep.State) -> String {
        switch s {
        case .done: return "تمّ"; case .current: return "الآن"; case .pending: return "لاحقاً"
        case .blocked: return "متعثر"; case .returned: return "ملغي"
        }
    }
}

// MARK: - The invoice log's insights strip (ReportsInsights.tsx): two rings, a 30-day line, a payment-method donut

struct RecordsInsightsCard: View {
    let insights: AdminLogic.Insights
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var drawn = false

    var body: some View {
        if insights.count > 0 {
            let parts = Group {
                rings
                trend
                methods
            }
            Group {
                if typeSize.isAccessibilitySize { VStack(alignment: .leading, spacing: KitTheme.Space.m) { parts } }
                else {
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .top, spacing: KitTheme.Space.m) { parts }
                        VStack(alignment: .leading, spacing: KitTheme.Space.m) { parts }
                    }
                }
            }
            .onAppear { withAnimation(KitMotion.animation(.easeOut(duration: 0.9), reduce: reduceMotion)) { drawn = true } }
        }
    }

    private var rings: some View {
        HStack(spacing: KitTheme.Space.l) {
            RingGauge(percent: insights.paidPercent, tint: KitTheme.success, drawn: drawn, caption: "فواتير مدفوعة",
                      spoken: insights.paidPercent.map { "نسبة الفواتير المدفوعة \(Int($0.rounded()))%" } ?? "نسبة المدفوع غير متوفرة")
            if insights.profitTotal != nil {
                RingGauge(percent: insights.marginPercent, tint: KitTheme.warning, drawn: drawn, caption: "هامش الربح",
                          spoken: insights.marginPercent.map { "هامش الربح \(Int($0.rounded()))%" } ?? "هامش الربح غير متوفر")
            }
        }
        .frame(maxWidth: .infinity)
        .kitCard(padding: KitTheme.Space.m)
    }

    private var trend: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("المبيعات المدفوعة · آخر 30 يوماً").font(.caption.weight(.semibold)).foregroundStyle(KitTheme.textSecondary)
            if insights.hasTrend {
                Chart(Array(insights.daily.enumerated()), id: \.offset) { i, v in
                    AreaMark(x: .value("اليوم", i), y: .value("المبيعات", drawn ? v : 0))
                        .foregroundStyle(LinearGradient(colors: [KitTheme.accent.opacity(0.28), KitTheme.accent.opacity(0)], startPoint: .top, endPoint: .bottom))
                        .interpolationMethod(.monotone)
                    LineMark(x: .value("اليوم", i), y: .value("المبيعات", drawn ? v : 0))
                        .foregroundStyle(KitTheme.accent)
                        .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round))
                        .interpolationMethod(.monotone)
                }
                .chartXAxis(.hidden).chartYAxis(.hidden)
                .chartYScale(domain: 0...(max(insights.daily.max() ?? 1, 0.001)))
                .frame(height: 56)
                .environment(\.layoutDirection, .leftToRight)   // time runs left to right, as on the web
                .accessibilityLabel("اتجاه المبيعات اليومية لآخر 30 يوماً")
            } else {
                Text("لا توجد مبيعات كافية لرسم الاتجاه").font(.caption.weight(.semibold)).foregroundStyle(KitTheme.textSecondary)
                    .frame(minHeight: 56, alignment: .center)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard(padding: KitTheme.Space.m)
    }

    private var methods: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("طرق الدفع").font(.caption.weight(.semibold)).foregroundStyle(KitTheme.textSecondary)
            if insights.methods.isEmpty {
                Text("—").font(.caption).foregroundStyle(KitTheme.textSecondary)
            } else {
                HStack(spacing: KitTheme.Space.m) {
                    DonutView(values: insights.methods.map { Double($0.count) }, tints: insights.methods.indices.map(Self.tint), drawn: drawn)
                        .frame(width: 64, height: 64)
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(Array(insights.methods.prefix(5).enumerated()), id: \.offset) { i, m in
                            HStack(spacing: 5) {
                                Circle().fill(Self.tint(i)).frame(width: 7, height: 7)
                                Text(m.label).font(.caption).lineLimit(1)
                                Spacer(minLength: 4)
                                Text("\(m.count)").font(.caption.monospacedDigit()).foregroundStyle(KitTheme.textSecondary)
                            }
                        }
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("توزيع الفواتير حسب طريقة الدفع: " + insights.methods.map { "\($0.label) \($0.count)" }.joined(separator: "، "))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard(padding: KitTheme.Space.m)
    }

    static func tint(_ i: Int) -> Color {
        [KitTheme.accent, KitTheme.warning, KitTheme.info, KitTheme.success, SplitCard.tint, KitTheme.danger][i % 6]
    }
}

/// A ring with its percentage in the middle (the web's DnaRing); «—» when there is no value.
struct RingGauge: View {
    let percent: Double?
    let tint: Color
    let drawn: Bool
    let caption: String
    let spoken: String

    var body: some View {
        VStack(spacing: 6) {
            ZStack {
                Circle().stroke(tint.opacity(0.15), lineWidth: 6)
                Circle()
                    .trim(from: 0, to: drawn ? CGFloat(min(max((percent ?? 0) / 100, 0), 1)) : 0)
                    .stroke(tint, style: StrokeStyle(lineWidth: 6, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text(percent.map { "\(Int($0.rounded()))%" } ?? "—")
                    .font(KitTheme.number(.subheadline)).foregroundStyle(KitTheme.textPrimary)
                    .environment(\.layoutDirection, .leftToRight)
            }
            .frame(width: 64, height: 64)
            Text(caption).font(.caption.weight(.semibold)).foregroundStyle(KitTheme.textSecondary).lineLimit(1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }
}

/// A donut of shares (the web's DnaDonut), drawn as trimmed rings so it works from iOS 16.
struct DonutView: View {
    let values: [Double]
    let tints: [Color]
    let drawn: Bool

    var body: some View {
        let total = max(values.reduce(0, +), 0.0001)
        ZStack {
            Circle().stroke(KitTheme.separator.opacity(0.6), lineWidth: 12)
            ForEach(Array(values.enumerated()), id: \.offset) { i, v in
                let start = values.prefix(i).reduce(0, +) / total
                let end = start + v / total
                Circle()
                    .trim(from: drawn ? CGFloat(start) : 0, to: drawn ? CGFloat(max(start, end - 0.006)) : 0)
                    .stroke(tints[i % max(tints.count, 1)], style: StrokeStyle(lineWidth: 12, lineCap: .butt))
                    .rotationEffect(.degrees(-90))
            }
        }
        .padding(6)
    }
}

/// «مخصص»: from and to (whole days), under the period picker.
struct CustomRangePicker: View {
    @Binding var from: Date
    @Binding var to: Date
    var body: some View {
        HStack(spacing: KitTheme.Space.m) {
            DatePicker("من", selection: $from, displayedComponents: .date)
            DatePicker("إلى", selection: $to, displayedComponents: .date)
        }
        .font(.subheadline)
        .environment(\.timeZone, AdminLogic.kuwait)
    }
}
