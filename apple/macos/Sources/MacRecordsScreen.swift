import SwiftUI
import AppKit

// MARK: - سجل الفواتير and طلبات الموقع on the Mac
//
// The same reading, filters and totals as the iPhone screens (AdminNative, AdminLogic), laid out for a window:
// the log on one side, the open record on the other, with Quick Look, print and PDF on the record itself.
// Everything that writes (edit, pay, convert, delete) stays in the site, one click away.

struct MacRecordsScreen: View {
    let mode: RecordsMode

    @ObservedObject private var native = AdminNative.shared
    @ObservedObject private var feed = AdminNative.shared.feed
    @ObservedObject private var shell = ShellModel.shared
    @ObservedObject private var focus = MacDocumentFocus.shared
    @State private var query = ""
    @State private var searching = false
    @State private var period: AdminLogic.Period = .all
    @State private var state: AdminLogic.StateFilter = .all
    @State private var rangeFrom = AdminLogic.calendar.date(byAdding: .day, value: -6, to: Date()) ?? Date()
    @State private var rangeTo = Date()
    @State private var selected: String?

    var body: some View {
        KitResourceView(resource: feed, skeletonRows: 6, retry: { Task { await native.refresh() } }) { snapshot in
            content(snapshot)
        }
        .background(KitBackdrop())
        .searchable(text: $query, isPresented: $searching, placement: .toolbar, prompt: mode.search)
        .task { await native.refresh(force: false) }
        .onChange(of: shell.searchFocusTick) { _, _ in searching = true }
        // Only this screen's own record is let go (the other log may already have taken the focus).
        .onDisappear { if focus.owner == ownerKey { focus.record = nil; focus.owner = nil } }
        .toolbar { documentToolbar }
    }

    private func record(in snapshot: AdminSnapshot) -> AdminRecord? {
        guard let selected else { return nil }
        return mode.list(snapshot).first { $0.id == selected }
    }

    @ViewBuilder
    private func content(_ snapshot: AdminSnapshot) -> some View {
        let all = mode.list(snapshot)
        let rows = AdminLogic.filter(all, query: query, period: period, state: state, range: (rangeFrom, rangeTo), orders: mode == .orders)
        let open = record(in: snapshot)
        GeometryReader { geo in
        HStack(spacing: 0) {
            // The log keeps a comfortable measure; in a narrow window it gives room to the open record.
            log(rows: rows, all: all)
                .frame(width: min(410, max(320, geo.size.width * 0.42)))
            Divider()
            Group {
                if let open {
                    MacRecordDetail(record: open, isPartner: native.role == .partner, compact: geo.size.width < 980).id(open.id)
                } else {
                    KitEmptyView(symbol: mode.emptySymbol, title: all.isEmpty ? mode.emptyTitle : "اختر من القائمة",
                                 message: all.isEmpty ? "تظهر هنا حين تُسجَّل في الموقع." : "تظهر هنا التفاصيل، ومعها المعاينة السريعة والطباعة وتصدير PDF.")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        }
        .onAppear { settle(rows); focus.owner = ownerKey; focus.record = open }
        .onChange(of: rows.map(\.id)) { _, _ in settle(rows) }
        .onChange(of: open) { _, new in focus.owner = ownerKey; focus.record = new }
    }

    private var ownerKey: String { mode == .invoices ? "invoices" : "orders" }

    /// The first row is open when nothing is (a window this wide should never show an empty half), and a
    /// selection the filters removed is let go.
    private func settle(_ rows: [AdminRecord]) {
        if let selected, rows.contains(where: { $0.id == selected }) { return }
        selected = rows.first?.id
    }

    private func log(rows: [AdminRecord], all: [AdminRecord]) -> some View {
        let sum = AdminLogic.summary(rows, orders: mode == .orders)
        let groups = AdminLogic.groupByDay(rows)
        let insights = mode == .invoices ? AdminLogic.insights(rows) : nil
        let isPartner = native.role == .partner
        return VStack(spacing: 0) {
            VStack(spacing: KitTheme.Space.m) {
                HStack(spacing: KitTheme.Space.m) {
                    StatTile(title: mode == .invoices ? "عدد الفواتير" : "عدد الطلبات", value: "\(sum.count)")
                    StatTile(title: "مدفوع", value: AdminLogic.money(sum.paidTotal), tint: KitTheme.success)
                    StatTile(title: "بانتظار الدفع", value: AdminLogic.money(sum.pendingTotal), tint: KitTheme.warning)
                }
                .kitCard(padding: KitTheme.Space.m)
                // «إجمالي الربح» and the insights strip (ReportsInsights): the profit is the admin's alone.
                if let insights {
                    if !isPartner, let profit = insights.profitTotal {
                        StatTile(title: "إجمالي الربح", value: AdminLogic.money(profit), tint: KitTheme.success).kitCard(padding: KitTheme.Space.m)
                    }
                    DisclosureGroup("مؤشرات السجل") { RecordsInsightsCard(insights: insights).padding(.top, 6) }
                        .font(.subheadline.weight(.semibold))
                }
                Picker("الفترة", selection: $period) {
                    ForEach(AdminLogic.Period.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented).labelsHidden()
                if period == .custom { CustomRangePicker(from: $rangeFrom, to: $rangeTo) }
                FilterChips(items: AdminLogic.StateFilter.offered(in: all, orders: mode == .orders).map { f in
                    .init(id: f, title: f.title, count: f == .all ? nil : all.filter { f.accepts($0, orders: mode == .orders) }.count)
                }, selection: $state)
                .padding(.horizontal, -KitTheme.Space.l)
            }
            .padding(.horizontal, KitTheme.Space.l).padding(.top, KitTheme.Space.l).padding(.bottom, KitTheme.Space.s)

            if rows.isEmpty {
                KitEmptyView(symbol: all.isEmpty ? mode.emptySymbol : "magnifyingglass",
                             title: all.isEmpty ? mode.emptyTitle : "لا نتائج",
                             message: all.isEmpty ? nil : "غيّر البحث أو الفترة أو الحالة.",
                             actionTitle: all.isEmpty ? nil : "امسح المرشحات",
                             action: all.isEmpty ? nil : { query = ""; period = .all; state = .all })
            } else {
                List(selection: $selected) {
                    ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                        Section(AdminLogic.dayTitle(group.day)) {
                            ForEach(group.rows) { rec in
                                RecordRow(record: rec, showsJourney: mode == .orders).tag(rec.id)
                            }
                        }
                    }
                }
                .listStyle(.inset)
                .scrollContentBackground(.hidden)
                .contextMenu(forSelectionType: String.self) { ids in
                    if let rec = all.first(where: { ids.contains($0.id) }) { menu(rec) }
                } primaryAction: { ids in
                    // A double click (or Return) on a row: the document itself.
                    if let rec = all.first(where: { ids.contains($0.id) }) { preview(rec) }
                }
                .onKeyPress(.space) { focus.quickLook(); return .handled }
            }
        }
    }

    private func preview(_ rec: AdminRecord) {
        if let url = MacInvoiceFiles.file(for: rec) { focus.preview = url }
    }

    @ViewBuilder
    private func menu(_ rec: AdminRecord) -> some View {
        Button { preview(rec) } label: { Label("معاينة سريعة", systemImage: "eye") }
        Button { MacInvoiceFiles.print(rec) } label: { Label("طباعة…", systemImage: "printer") }
        Button { MacInvoiceFiles.export(rec) } label: { Label("تصدير PDF…", systemImage: "arrow.down.doc") }
        Divider()
        Button { AdminOpen.copy(rec.id) } label: { Label("انسخ الرقم", systemImage: "doc.on.doc") }
        if !rec.paymentLink.isEmpty { Button { AdminOpen.copy(rec.paymentLink) } label: { Label("انسخ رابط الدفع", systemImage: "link") } }
        if let url = AdminLogic.whatsappURL(phone: rec.customerPhone, text: AdminLogic.shareText(rec)) {
            Button { AdminOpen.url(url) } label: { Label("أرسل بواتساب", systemImage: "message") }
        }
        Divider()
        Button { shell.showWeb(true, record: rec.id) } label: { Label("عدّل أو ادفع في الويب", systemImage: "globe") }
    }

    @ToolbarContentBuilder
    private var documentToolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Button { focus.quickLook() } label: { Label("معاينة سريعة", systemImage: "eye") }
                .disabled(focus.record == nil).help("معاينة سريعة (مسافة أو ⌘Y)")
            Button { if let r = focus.record { MacInvoiceFiles.print(r) } } label: { Label("طباعة", systemImage: "printer") }
                .disabled(focus.record == nil).help("طباعة (⌘P)")
            Button { if let r = focus.record { MacInvoiceFiles.export(r) } } label: { Label("تصدير PDF", systemImage: "arrow.down.doc") }
                .disabled(focus.record == nil).help("تصدير PDF (⇧⌘E)")
        }
    }
}

// MARK: - One invoice or order

struct MacRecordDetail: View {
    let record: AdminRecord
    let isPartner: Bool
    var compact = false
    @ObservedObject private var shell = ShellModel.shared
    @ObservedObject private var focus = MacDocumentFocus.shared

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: KitTheme.Space.l) {
                hero.kitReveal()
                if record.isOrder { JourneyStepper(steps: AdminLogic.journey(record)).kitCard().kitReveal(delay: 0.02) }
                Group {
                    if compact {
                        VStack(spacing: KitTheme.Space.l) { customer; if hasDelivery { delivery } }
                    } else {
                        HStack(alignment: .top, spacing: KitTheme.Space.l) { customer; if hasDelivery { delivery } }
                    }
                }
                .kitReveal(delay: 0.04)
                items.kitReveal(delay: 0.08)
                if let split = record.split { SplitCard(split: split).kitReveal(delay: 0.09) }
                if !record.paymentLink.isEmpty { link.kitReveal(delay: 0.1) }
                if !record.notes.isEmpty { notes.kitReveal(delay: 0.12) }
                Text("التعديل والدفع والحذف تبقى في الموقع نفسه لأنها تحدّث المخزون وحسابات الموردين.")
                    .font(.footnote).foregroundStyle(KitTheme.textSecondary)
            }
            .padding(compact ? KitTheme.Space.l : KitTheme.Space.xl)
            .frame(maxWidth: 820)
            .frame(maxWidth: .infinity)
        }
    }

    private var hasDelivery: Bool { !record.deliveryDate.isEmpty || !record.address.isEmpty || !record.deliveryLabel.isEmpty || !record.zone.isEmpty || !record.paymentText.isEmpty }

    // The record's face: what it is worth, where it stands, and what the Mac can do with it.
    private var hero: some View {
        VStack(alignment: .leading, spacing: KitTheme.Space.m) {
            HStack(spacing: 8) {
                StateChip(state: record.state)
                if record.isOrder { KitChip(text: "طلب من الموقع", tint: KitTheme.info) }
                if record.converted { KitChip(text: "حُوّل لفاتورة", tint: KitTheme.textSecondary) }
                Spacer()
                Button { AdminOpen.copy(record.id); shell.bridge.say("نُسخ الرقم", symbol: "doc.on.doc.fill") } label: {
                    Text(record.id).font(.callout.monospaced()).foregroundStyle(KitTheme.textSecondary)
                        .environment(\.layoutDirection, .leftToRight)
                }
                .buttonStyle(.plain).help("انسخ الرقم")
            }
            HStack(alignment: .lastTextBaseline) {
                MoneyText(value: record.total, font: .system(size: 40, weight: .bold, design: .rounded))
                    .foregroundStyle(KitTheme.textPrimary)
                Spacer()
                if let d = record.when {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(AdminLogic.dayTitle(AdminLogic.calendar.startOfDay(for: d))).font(.subheadline.weight(.semibold))
                        Text(AdminLogic.time(d)).font(.footnote).foregroundStyle(KitTheme.textSecondary)
                    }
                }
            }
            if record.statusText.unicodeScalars.contains(where: { (0x0600...0x06FF).contains($0.value) }), record.statusText != StateChip.title(record.state) {
                Text(record.statusText).font(.footnote).foregroundStyle(KitTheme.textSecondary)
            }
            LinearGradient(colors: [ShellBrand.gold.opacity(0.7), ShellBrand.gold.opacity(0)], startPoint: .leading, endPoint: .trailing).frame(height: 1)
            // Full labels when they fit; the same actions as icons (with their names on hover) when the window is narrow.
            ViewThatFits(in: .horizontal) {
                actions(iconOnly: false)
                actions(iconOnly: true)
            }
            .controlSize(.large)
        }
        .kitCard(padding: compact ? KitTheme.Space.l : KitTheme.Space.xl)
        .macHoverLift()
    }

    @ViewBuilder
    private func actions(iconOnly: Bool) -> some View {
        let webTitle = record.isOrder ? "غيّر الحالة أو حوّل في الويب" : "عدّل في الويب"
        let row = HStack(spacing: 8) {
            Button { focus.quickLook() } label: { Label("معاينة سريعة", systemImage: "eye") }
                .buttonStyle(.borderedProminent).tint(KitTheme.brand).help("معاينة سريعة")
            Button { MacInvoiceFiles.print(record) } label: { Label("طباعة", systemImage: "printer") }.help("طباعة")
            Button { MacInvoiceFiles.export(record) } label: { Label("تصدير PDF", systemImage: "arrow.down.doc") }.help("تصدير PDF")
            ShareLink(item: AdminLogic.shareText(record)) { Label("مشاركة", systemImage: "square.and.arrow.up") }.help("مشاركة")
            Spacer(minLength: 8)
            Button { shell.showWeb(true, record: record.id) } label: { Label(webTitle, systemImage: "globe") }.help(webTitle)
        }
        if iconOnly { row.labelStyle(.iconOnly) } else { row.labelStyle(.titleAndIcon) }
    }

    private var customer: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("العميل").font(KitTheme.headline())
            Text(record.title).font(.title3.weight(.semibold)).textSelection(.enabled)
            if !record.customerPhone.isEmpty {
                Text(record.customerPhone).font(.callout.monospacedDigit()).foregroundStyle(KitTheme.textSecondary)
                    .environment(\.layoutDirection, .leftToRight).textSelection(.enabled)
                HStack(spacing: 8) {
                    if let wa = AdminLogic.whatsappURL(phone: record.customerPhone, text: AdminLogic.shareText(record)) {
                        Button { AdminOpen.url(wa) } label: { Label("واتساب", systemImage: "message") }
                            .buttonStyle(.borderedProminent).tint(KitTheme.success)
                    }
                    if let tel = AdminLogic.telURL(record.customerPhone) {
                        Button { AdminOpen.url(tel) } label: { Label("اتصال", systemImage: "phone") }
                    }
                    Button { AdminOpen.copy(record.customerPhone); shell.bridge.say("نُسخ الهاتف", symbol: "doc.on.doc.fill") } label: {
                        Label("انسخ", systemImage: "doc.on.doc")
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
        .macHoverLift()
    }

    private var delivery: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("التوصيل والدفع").font(KitTheme.headline())
            if !record.deliveryLabel.isEmpty { labeled("النوع", record.deliveryLabel) }
            if !record.zone.isEmpty { labeled("المنطقة", record.zone) }
            if !record.deliveryDate.isEmpty { labeled("الموعد", [record.deliveryDate, record.deliveryTime].filter { !$0.isEmpty }.joined(separator: " — ")) }
            if !record.address.isEmpty { labeled("العنوان", record.address) }
            if !record.paymentText.isEmpty { labeled("الدفع", record.paymentText) }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
        .macHoverLift()
    }

    private var items: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("الأصناف").font(KitTheme.headline()).padding(.bottom, 10)
            if record.lines.isEmpty {
                Text("لا أصناف مسجّلة.").font(.subheadline).foregroundStyle(KitTheme.textSecondary)
            } else {
                HStack(spacing: 8) {
                    Text("الصنف").frame(maxWidth: .infinity, alignment: .leading)
                    Text("الكمية").frame(width: 64, alignment: .center)
                    Text("السعر").frame(width: 110, alignment: .trailing)
                    Text("الإجمالي").frame(width: 120, alignment: .trailing)
                }
                .font(.caption.weight(.semibold)).foregroundStyle(KitTheme.textSecondary)
                .padding(.vertical, 6)
                Divider()
                ForEach(Array(record.lines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(line.n).lineLimit(2).textSelection(.enabled)
                            LineExtras(line: line)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text(AdminLogic.quantity(line.q)).monospacedDigit().frame(width: 64, alignment: .center)
                        MoneyText(value: line.p, font: .callout).foregroundStyle(KitTheme.textSecondary).frame(width: 110, alignment: .trailing)
                        MoneyText(value: line.total, font: .callout.weight(.semibold)).frame(width: 120, alignment: .trailing)
                    }
                    .padding(.vertical, 7)
                    .accessibilityElement(children: .combine)
                    Divider().opacity(0.6)
                }
            }
            VStack(spacing: 6) {
                if record.addonsSum > 0 {
                    totalRow("الأصناف", record.linesTotal)
                    totalRow("الإضافات", record.addonsSum)
                }
                if !record.lines.isEmpty { totalRow("المجموع الفرعي", record.subtotal) }
                if record.deliveryFee > 0 { totalRow(record.deliveryLabel.isEmpty ? "التوصيل" : "التوصيل (\(record.deliveryLabel))", record.deliveryFee) }
                if record.discount > 0 { totalRow("الخصم", -record.discount) }
                HStack {
                    Text("الإجمالي").font(KitTheme.headline())
                    Spacer()
                    MoneyText(value: record.total, font: KitTheme.number(.title3)).foregroundStyle(KitTheme.accent)
                }
                .padding(.top, 4)
                if !isPartner, let profit = record.profit {
                    HStack { Text("الربح").foregroundStyle(KitTheme.textSecondary); Spacer(); MoneyText(value: profit, font: .body.weight(.semibold)).foregroundStyle(KitTheme.success) }
                }
            }
            .frame(maxWidth: 320)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.top, 12)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private var link: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("رابط الدفع").font(KitTheme.headline())
                Text(record.paymentLink).font(.footnote.monospaced()).foregroundStyle(KitTheme.textSecondary).lineLimit(1).truncationMode(.middle)
                    .environment(\.layoutDirection, .leftToRight).textSelection(.enabled)
            }
            Spacer(minLength: 8)
            Button { AdminOpen.copy(record.paymentLink); shell.bridge.say("نُسخ رابط الدفع", symbol: "link") } label: { Label("انسخ الرابط", systemImage: "doc.on.doc") }
        }
        .kitCard()
    }

    private var notes: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("ملاحظات").font(KitTheme.headline())
            Text(record.notes).font(.callout).textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .kitCard()
    }

    private func labeled(_ k: String, _ v: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(k).font(.subheadline).foregroundStyle(KitTheme.textSecondary).frame(width: 64, alignment: .leading)
            Text(v).font(.callout).textSelection(.enabled)
        }
        .accessibilityElement(children: .combine)
    }

    private func totalRow(_ k: String, _ v: Double) -> some View {
        HStack { Text(k).foregroundStyle(KitTheme.textSecondary); Spacer(); MoneyText(value: v) }
    }
}
