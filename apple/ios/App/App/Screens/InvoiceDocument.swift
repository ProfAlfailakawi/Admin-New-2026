import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

// MARK: - An invoice (or a site order) as a document: Quick Look, share, print, PDF (iOS and the Mac)
//
// Drawn from the same record the screen shows (the page's own reading: no cost, no profit), on A4 pages with
// whole rows only. Fixed colours: paper is paper in both appearances. The official invoice with the legal
// identity block stays the site's own print («اطبع في الويب»); this is the working copy the person can preview,
// share or print without leaving the app. Made only when the person asks for it, kept in the temporary folder,
// erased at launch and at sign-out.

enum InvoiceDocument {
    static let root = FileManager.default.temporaryDirectory.appendingPathComponent("AlturathInvoices", isDirectory: true)
    static let pageSize = CGSize(width: 595, height: 842)   // A4 in points

    /// Previews are temporary: none of them survives a launch or a sign-out.
    static func clean() { try? FileManager.default.removeItem(at: root) }

    @MainActor
    static func data(for record: AdminRecord) -> Data? {
        let pages = InvoicePaging.pages(lineCount: record.lines.count, firstCapacity: 13, otherCapacity: 20, totalsRows: 7)
        let out = NSMutableData()
        var box = CGRect(origin: .zero, size: pageSize)
        let meta = [kCGPDFContextTitle: record.id, kCGPDFContextCreator: ShellBrand.name] as CFDictionary
        guard let consumer = CGDataConsumer(data: out as CFMutableData),
              let ctx = CGContext(consumer: consumer, mediaBox: &box, meta) else { return nil }
        for (i, page) in pages.enumerated() {
            let view = InvoicePage(record: record, page: page, number: i + 1, count: pages.count)
                .frame(width: pageSize.width, height: pageSize.height)
                .environment(\.layoutDirection, .rightToLeft)
                .environment(\.locale, Locale(identifier: "ar-u-nu-latn"))
                .environment(\.colorScheme, .light)
            let renderer = ImageRenderer(content: view)
            renderer.proposedSize = ProposedViewSize(pageSize)
            ctx.beginPDFPage(nil)
            renderer.render { _, draw in draw(ctx) }
            ctx.endPDFPage()
        }
        ctx.closePDF()
        return out as Data
    }

    /// The PDF as a temporary file (for Quick Look and sharing). Readable only while the device is unlocked.
    @MainActor
    static func file(for record: AdminRecord) -> URL? {
        guard let data = data(for: record) else { return nil }
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let url = root.appendingPathComponent(InvoicePaging.fileName(for: record.id, isOrder: record.isOrder))
        #if os(iOS)
        let options: Data.WritingOptions = [.atomic, .completeFileProtection]
        #else
        let options: Data.WritingOptions = [.atomic]
        #endif
        do { try data.write(to: url, options: options); return url } catch { return nil }
    }

    /// The app's own icon as it is (never redrawn), for the masthead. Nil when it cannot be read.
    static var appIcon: Image? {
        #if os(macOS)
        return Image(nsImage: NSApplication.shared.applicationIconImage)
        #else
        let icons = Bundle.main.object(forInfoDictionaryKey: "CFBundleIcons") as? [String: Any]
        let primary = icons?["CFBundlePrimaryIcon"] as? [String: Any]
        let names = (primary?["CFBundleIconFiles"] as? [String]) ?? []
        for name in names.reversed() { if let ui = UIImage(named: name) { return Image(uiImage: ui) } }
        if let name = primary?["CFBundleIconName"] as? String, let ui = UIImage(named: name) { return Image(uiImage: ui) }
        return nil
        #endif
    }
}

// MARK: - The page

private enum Paper {
    static let ink = Color(kitHex: "#172033")
    static let soft = Color(kitHex: "#5B6475")
    static let rule = Color(kitHex: "#E3E6EC")
    static let wash = Color(kitHex: "#F6F7F4")
    static let green = Color(kitHex: "#0F4F2D")
    static let greenDeep = Color(kitHex: "#08371F")
    static let gold = Color(kitHex: "#D7A94F")
    static let goldSoft = Color(kitHex: "#E8D5A1")
    static let rowHeight: CGFloat = 30
    /// A document carries its full date (Kuwait time, Latin digits), never «اليوم».
    static let date: DateFormatter = {
        let f = DateFormatter()
        f.calendar = AdminLogic.calendar; f.timeZone = AdminLogic.kuwait; f.locale = Locale(identifier: "ar-u-nu-latn")
        f.dateFormat = "d MMMM yyyy — h:mm a"
        return f
    }()

    static func stateColor(_ s: String) -> Color {
        switch s {
        case "paid": return Color(kitHex: "#1F7A45")
        case "failed": return Color(kitHex: "#B3261E")
        case "cancelled": return soft
        default: return Color(kitHex: "#8F5200")
        }
    }
}

private struct InvoicePage: View {
    let record: AdminRecord
    let page: InvoicePaging.Page
    let number: Int
    let count: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if page.showsHeader { masthead; parties } else { continuation }
            table
            if page.showsTotals { totals }
            Spacer(minLength: 0)
            footer
        }
        .padding(36)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Color.white)
        .foregroundStyle(Paper.ink)
    }

    private var kind: String { record.isOrder ? "طلب" : "فاتورة" }

    private var masthead: some View {
        HStack(alignment: .center, spacing: 14) {
            if let icon = InvoiceDocument.appIcon {
                icon.resizable().interpolation(.high).frame(width: 54, height: 54)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 2) {
                Text("التراث").font(.system(size: 24, weight: .heavy))
                Text("Alturath.kw").font(.system(size: 10, weight: .medium)).foregroundStyle(Paper.goldSoft)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 3) {
                Text(kind).font(.system(size: 20, weight: .heavy)).foregroundStyle(Paper.gold)
                Text(record.id).font(.system(size: 11, weight: .semibold, design: .monospaced))
                    .environment(\.layoutDirection, .leftToRight)
            }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 18).frame(height: 92)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(LinearGradient(colors: [Paper.green, Paper.greenDeep], startPoint: .topLeading, endPoint: .bottomTrailing))
        )
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Paper.gold, lineWidth: 1.5))
    }

    private var continuation: some View {
        HStack {
            Text("\(kind) \(record.id)").font(.system(size: 12, weight: .bold))
            Spacer()
            Text("تابع").font(.system(size: 10)).foregroundStyle(Paper.soft)
        }
        .frame(height: 28)
        .overlay(alignment: .bottom) { Rectangle().fill(Paper.gold).frame(height: 1) }
    }

    private var parties: some View {
        HStack(alignment: .top, spacing: 12) {
            block("العميل") {
                field("الاسم", record.title)
                if !record.customerPhone.isEmpty { field("الهاتف", record.customerPhone, latin: true) }
                if !record.address.isEmpty { field("العنوان", record.address, lines: 2) }
            }
            block("البيان") {
                if let d = record.when {
                    field("التاريخ", Paper.date.string(from: d))
                }
                HStack(spacing: 6) {
                    Text("الحالة").font(.system(size: 9)).foregroundStyle(Paper.soft).frame(width: 44, alignment: .leading)
                    Text(StateChip.title(record.state)).font(.system(size: 10, weight: .bold))
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .foregroundStyle(Paper.stateColor(record.state))
                        .background(Capsule().fill(Paper.stateColor(record.state).opacity(0.12)))
                }
                if !record.paymentMethod.isEmpty { field("الدفع", record.paymentMethod) }
                if !record.deliveryDate.isEmpty {
                    field("التوصيل", [record.deliveryDate, record.deliveryTime].filter { !$0.isEmpty }.joined(separator: " — "))
                }
            }
        }
        .frame(height: 112, alignment: .top)
    }

    private func block<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(.system(size: 10, weight: .heavy)).foregroundStyle(Paper.green)
            content()
            Spacer(minLength: 0)
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Paper.wash))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Paper.rule, lineWidth: 0.8))
    }

    private func field(_ k: String, _ v: String, latin: Bool = false, lines: Int = 1) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(k).font(.system(size: 9)).foregroundStyle(Paper.soft).frame(width: 44, alignment: .leading)
            Text(v).font(.system(size: 10.5, weight: .semibold)).lineLimit(lines)
                .environment(\.layoutDirection, latin ? .leftToRight : .rightToLeft)
        }
    }

    private var table: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("الصنف").frame(maxWidth: .infinity, alignment: .leading)
                Text("الكمية").frame(width: 52, alignment: .center)
                Text("السعر").frame(width: 84, alignment: .trailing)
                Text("الإجمالي").frame(width: 92, alignment: .trailing)
            }
            .font(.system(size: 9.5, weight: .heavy)).foregroundStyle(.white)
            .padding(.horizontal, 12).frame(height: 26)
            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(Paper.green))
            if record.lines.isEmpty {
                Text("لا أصناف مسجّلة.").font(.system(size: 10)).foregroundStyle(Paper.soft).frame(height: Paper.rowHeight)
            }
            ForEach(Array(page.lines), id: \.self) { i in
                let line = record.lines[i]
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(line.n).font(.system(size: 10.5, weight: .medium)).lineLimit(line.a.isEmpty ? 2 : 1).minimumScaleFactor(0.85)
                        // The add-ons in one line under the name (the web print lists them there too); their sum is in the totals.
                        if !line.a.isEmpty {
                            Text("+ " + line.a.map { $0.q > 1 ? "\($0.n) ×\(AdminLogic.quantity($0.q))" : $0.n }.joined(separator: "، "))
                                .font(.system(size: 8)).foregroundStyle(Paper.soft).lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Text(AdminLogic.quantity(line.q)).frame(width: 52, alignment: .center)
                    Text(AdminLogic.money(line.p)).frame(width: 84, alignment: .trailing)
                    Text(AdminLogic.money(line.total)).fontWeight(.bold).frame(width: 92, alignment: .trailing)
                }
                .font(.system(size: 10).monospacedDigit())
                .padding(.horizontal, 12).frame(height: Paper.rowHeight)
                .background(i.isMultiple(of: 2) ? Color.clear : Paper.wash)
                .overlay(alignment: .bottom) { Rectangle().fill(Paper.rule).frame(height: 0.5) }
            }
        }
    }

    private var totals: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                if !record.notes.isEmpty {
                    Text("ملاحظات").font(.system(size: 10, weight: .heavy)).foregroundStyle(Paper.green)
                    Text(record.notes).font(.system(size: 10)).lineLimit(5)
                }
                if !record.paymentLink.isEmpty, record.state != "paid" {
                    Text("رابط الدفع").font(.system(size: 10, weight: .heavy)).foregroundStyle(Paper.green).padding(.top, 2)
                    Text(record.paymentLink).font(.system(size: 8.5, design: .monospaced)).foregroundStyle(Paper.soft).lineLimit(2)
                        .environment(\.layoutDirection, .leftToRight)
                }
            }
            .frame(maxWidth: .infinity, alignment: .topLeading)
            VStack(spacing: 6) {
                if record.addonsSum > 0 { sum("الإضافات", record.addonsSum) }
                if !record.lines.isEmpty { sum("المجموع الفرعي", record.subtotal) }
                if record.deliveryFee > 0 { sum("التوصيل", record.deliveryFee) }
                if record.discount > 0 { sum("الخصم", -record.discount) }
                Rectangle().fill(Paper.gold).frame(height: 1)
                HStack {
                    Text("الإجمالي").font(.system(size: 12, weight: .heavy))
                    Spacer()
                    Text(AdminLogic.money(record.total)).font(.system(size: 14, weight: .heavy).monospacedDigit()).foregroundStyle(Paper.green)
                }
            }
            .padding(12)
            .frame(width: 232)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Paper.wash))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Paper.gold.opacity(0.7), lineWidth: 1))
        }
        .padding(.top, 6)
    }

    private func sum(_ k: String, _ v: Double) -> some View {
        HStack {
            Text(k).font(.system(size: 10)).foregroundStyle(Paper.soft)
            Spacer()
            Text(AdminLogic.money(v)).font(.system(size: 10.5).monospacedDigit())
        }
    }

    private var footer: some View {
        HStack {
            Text("شكراً لتعاملكم معنا").font(.system(size: 9.5, weight: .bold)).foregroundStyle(Paper.green)
            Spacer()
            Text("نسخة من تطبيق \(ShellBrand.name)").font(.system(size: 8.5)).foregroundStyle(Paper.soft)
            Spacer()
            Text("\(number) / \(count)").font(.system(size: 9).monospacedDigit()).foregroundStyle(Paper.soft)
                .environment(\.layoutDirection, .leftToRight)
        }
        .padding(.top, 8)
        .overlay(alignment: .top) { Rectangle().fill(Paper.rule).frame(height: 0.8) }
    }
}
