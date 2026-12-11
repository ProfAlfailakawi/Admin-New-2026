import Foundation

// MARK: - What the native screens read (pure Foundation: no UI, no web view; unit-tested)
//
// The page (src/native/nativeData.ts) hands over the invoices and orders it already shows, never with a
// cost; the profit only in an admin's reading. Everything below only reads that and the WhatsApp inbox answers.

/// One add-on of a line: its name, the quantity chosen and its total price (0 = free).
struct AdminAddon: Codable, Hashable {
    var n: String = ""
    var q: Double = 1
    var p: Double = 0
    init(n: String = "", q: Double = 1, p: Double = 0) { self.n = n; self.q = q; self.p = p }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        n = (try? c.decodeIfPresent(String.self, forKey: .n)) ?? ""
        q = (try? c.decodeIfPresent(Double.self, forKey: .q)) ?? 1
        p = (try? c.decodeIfPresent(Double.self, forKey: .p)) ?? 0
    }
}

struct AdminLine: Codable, Hashable {
    var n: String = ""
    var q: Double = 1
    var p: Double = 0
    /// Add-ons («تفاصيل الإضافات»), the line's note, preparation instructions and supplier, as the web detail shows them.
    var a: [AdminAddon] = []
    var note: String = ""
    var prep: String = ""
    var s: String = ""
    var total: Double { q * p }
    var addonsTotal: Double { a.reduce(0) { $0 + $1.p } }
}

/// «القطية» (traditional: who paid what) or «الروليت» (who played, who paid).
struct AdminSplit: Codable, Hashable {
    struct Payment: Codable, Hashable {
        var name: String = ""
        var phone: String = ""
        var amount: Double = 0
        init(name: String = "", phone: String = "", amount: Double = 0) { self.name = name; self.phone = phone; self.amount = amount }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
            phone = (try? c.decodeIfPresent(String.self, forKey: .phone)) ?? ""
            amount = (try? c.decodeIfPresent(Double.self, forKey: .amount)) ?? 0
        }
    }
    var kind: String = ""
    var participants: [String] = []
    var payments: [Payment] = []
    var loser: String = ""
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)) ?? ""
        participants = (try? c.decodeIfPresent([String].self, forKey: .participants)) ?? []
        payments = (try? c.decodeIfPresent([Payment].self, forKey: .payments)) ?? []
        loser = (try? c.decodeIfPresent(String.self, forKey: .loser)) ?? ""
    }
    var isRoulette: Bool { kind == "roulette" }
    var title: String { isRoulette ? "المشاركون باللعب" : "المشاركون بالقطية" }
}

struct AdminRecord: Codable, Identifiable, Hashable {
    var id: String = ""
    /// "invoice" | "order"
    var kind: String = "invoice"
    var date: String = ""
    var customerName: String = ""
    var customerPhone: String = ""
    var total: Double = 0
    var deliveryFee: Double = 0
    var discount: Double = 0
    var paymentMethod: String = ""
    /// "paid" | "pending" | "failed" | "cancelled"
    var state: String = "pending"
    var statusText: String = ""
    var deliveryType: String = ""
    var deliveryDate: String = ""
    var deliveryTime: String = ""
    var address: String = ""
    var notes: String = ""
    var paymentLink: String = ""
    var converted: Bool = false
    var linkedInvoiceId: String = ""
    var lines: [AdminLine] = []
    var addonsTotal: Double = 0
    var paymentLabel: String = ""
    var deliveryLabel: String = ""
    var zone: String = ""
    var splitPending: Bool = false
    var needsSupplier: Bool = false
    var countedPaid: Bool = false
    var split: AdminSplit? = nil
    /// Only in an admin's reading (the page never sends it to a partner).
    var profit: Double? = nil

    init() {}

    // A field the page does not send is empty, never a failure: the page may be newer or older than the app.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func s(_ k: CodingKeys) -> String { (try? c.decodeIfPresent(String.self, forKey: k)) ?? "" }
        func d(_ k: CodingKeys) -> Double { (try? c.decodeIfPresent(Double.self, forKey: k)) ?? 0 }
        id = s(.id); kind = s(.kind).isEmpty ? "invoice" : s(.kind); date = s(.date)
        customerName = s(.customerName); customerPhone = s(.customerPhone)
        total = d(.total); deliveryFee = d(.deliveryFee); discount = d(.discount)
        paymentMethod = s(.paymentMethod); state = s(.state).isEmpty ? "pending" : s(.state); statusText = s(.statusText)
        deliveryType = s(.deliveryType); deliveryDate = s(.deliveryDate); deliveryTime = s(.deliveryTime)
        address = s(.address); notes = s(.notes); paymentLink = s(.paymentLink)
        converted = (try? c.decodeIfPresent(Bool.self, forKey: .converted)) ?? false
        linkedInvoiceId = s(.linkedInvoiceId)
        lines = (try? c.decodeIfPresent([AdminLine].self, forKey: .lines)) ?? []
        addonsTotal = d(.addonsTotal)
        paymentLabel = s(.paymentLabel); deliveryLabel = s(.deliveryLabel); zone = s(.zone)
        splitPending = (try? c.decodeIfPresent(Bool.self, forKey: .splitPending)) ?? false
        needsSupplier = (try? c.decodeIfPresent(Bool.self, forKey: .needsSupplier)) ?? false
        // An older page does not send it: the paid state is the closest reading.
        countedPaid = (try? c.decodeIfPresent(Bool.self, forKey: .countedPaid)) ?? (state == "paid" && !splitPending)
        split = try? c.decodeIfPresent(AdminSplit.self, forKey: .split)
        profit = try? c.decodeIfPresent(Double.self, forKey: .profit)
    }

    var isOrder: Bool { kind == "order" }
    var when: Date? { AdminLogic.parseDate(date) }
    var title: String { customerName.isEmpty ? "عميل" : customerName }
    /// The lines alone, before add-ons.
    var linesTotal: Double { lines.reduce(0) { $0 + $1.total } }
    /// Add-ons of every line (what the lines carry; the page's own sum when an older page sent no add-on detail).
    var addonsSum: Double {
        let fromLines = lines.reduce(0) { $0 + $1.addonsTotal }
        return fromLines > 0 ? fromLines : addonsTotal
    }
    /// Lines plus add-ons, as the web print counts it: with delivery and discount it explains the total.
    var subtotal: Double { linesTotal + addonsSum }
    /// Payment method in Arabic (the page's own label; the raw value from an older page).
    var paymentText: String { paymentLabel.isEmpty ? paymentMethod : paymentLabel }
}

extension AdminLine {
    init(n: String, q: Double, p: Double) { self.n = n; self.q = q; self.p = p }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        n = (try? c.decodeIfPresent(String.self, forKey: .n)) ?? ""
        q = (try? c.decodeIfPresent(Double.self, forKey: .q)) ?? 1
        p = (try? c.decodeIfPresent(Double.self, forKey: .p)) ?? 0
        a = (try? c.decodeIfPresent([AdminAddon].self, forKey: .a)) ?? []
        note = (try? c.decodeIfPresent(String.self, forKey: .note)) ?? ""
        prep = (try? c.decodeIfPresent(String.self, forKey: .prep)) ?? ""
        s = (try? c.decodeIfPresent(String.self, forKey: .s)) ?? ""
    }
}

struct AdminAccount: Codable, Hashable {
    var uid: String = ""
    var email: String = ""
}

struct AdminSnapshot: Codable, Equatable {
    var v: Int = 1
    var role: String? = nil
    var account: AdminAccount? = nil
    var at: Double = 0
    var invoices: [AdminRecord] = []
    var orders: [AdminRecord] = []

    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        v = (try? c.decodeIfPresent(Int.self, forKey: .v)) ?? 1
        role = try? c.decodeIfPresent(String.self, forKey: .role)
        account = try? c.decodeIfPresent(AdminAccount.self, forKey: .account)
        at = (try? c.decodeIfPresent(Double.self, forKey: .at)) ?? 0
        invoices = (try? c.decodeIfPresent([AdminRecord].self, forKey: .invoices)) ?? []
        orders = (try? c.decodeIfPresent([AdminRecord].self, forKey: .orders)) ?? []
    }

    static func == (a: AdminSnapshot, b: AdminSnapshot) -> Bool {
        a.at == b.at && a.role == b.role && a.invoices.count == b.invoices.count && a.orders.count == b.orders.count
            && a.account == b.account && a.invoices.first == b.invoices.first && a.orders.first == b.orders.first
    }

    static func decode(_ json: String) -> AdminSnapshot? {
        guard let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(AdminSnapshot.self, from: data)
    }
}

// MARK: - Roles

enum AdminRole: String, Codable {
    case admin, partner
    var title: String { self == .admin ? "المدير" : "الشريك" }
}

// MARK: - Logic

enum AdminLogic {
    /// An invoice or order number asked for from outside the page (Siri, Shortcuts, Spotlight): Arabic-Indic
    /// digits read as Western, then only digits, Latin letters and «-», at most 32. Anything else opens nothing.
    static func recordQuery(_ raw: String) -> String? {
        let map: [Character: Character] = ["٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
                                           "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9"]
        let q = String(raw.trimmingCharacters(in: .whitespacesAndNewlines).map { map[$0] ?? $0 })
        guard (1...32).contains(q.count),
              q.unicodeScalars.allSatisfy({ ("0"..."9").contains($0) || ("A"..."Z").contains($0) || ("a"..."z").contains($0) || $0 == "-" })
        else { return nil }
        return q
    }

    // MARK: Dates (Kuwait, like the web)

    static let kuwait = TimeZone(identifier: "Asia/Kuwait") ?? .current

    static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = kuwait
        c.firstWeekday = 7   // Saturday, as the Kuwaiti week
        c.locale = Locale(identifier: "ar")
        return c
    }

    // Formatters are built once: the log parses and prints a date for every one of up to 2500 rows on each redraw.
    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f
    }()
    private static let isoPlain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime]; return f
    }()
    private static let looseFormatters: [DateFormatter] = ["yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd"].map { fmt in
        let g = DateFormatter()
        g.locale = Locale(identifier: "en_US_POSIX"); g.timeZone = kuwait; g.dateFormat = fmt
        return g
    }

    static func parseDate(_ s: String) -> Date? {
        guard !s.isEmpty else { return nil }
        if let d = isoFractional.date(from: s) { return d }
        if let d = isoPlain.date(from: s) { return d }
        for g in looseFormatters { if let d = g.date(from: s) { return d } }
        return nil
    }

    enum Period: String, CaseIterable, Identifiable {
        case all, today, week, month, custom
        var id: String { rawValue }
        var title: String {
            switch self {
            case .all: return "الكل"; case .today: return "اليوم"; case .week: return "الأسبوع"; case .month: return "الشهر"
            case .custom: return "مخصص"
            }
        }

        /// - range: the «مخصص» days (from and to, whole Kuwait days, either order). Ignored by the other periods.
        func contains(_ date: Date?, now: Date = Date(), range: (from: Date, to: Date)? = nil) -> Bool {
            if self == .all { return true }
            if self == .custom && range == nil { return true }
            guard let date else { return false }
            let cal = AdminLogic.calendar
            switch self {
            case .all: return true
            case .custom:
                guard let range else { return true }
                let a = cal.startOfDay(for: min(range.from, range.to))
                let b = cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: max(range.from, range.to))) ?? .distantFuture
                return date >= a && date < b
            case .today: return cal.isDate(date, inSameDayAs: now)
            case .week: return cal.dateInterval(of: .weekOfYear, for: now)?.contains(date) ?? false
            case .month: return cal.dateInterval(of: .month, for: now)?.contains(date) ?? false
            }
        }
    }

    // MARK: Search (Arabic digits, alef forms, diacritics)

    static func normalize(_ text: String) -> String {
        var out = ""
        for ch in text.unicodeScalars {
            switch ch.value {
            case 0x0660...0x0669: out.unicodeScalars.append(Unicode.Scalar(ch.value - 0x0660 + 0x30)!)   // ٠-٩
            case 0x06F0...0x06F9: out.unicodeScalars.append(Unicode.Scalar(ch.value - 0x06F0 + 0x30)!)   // ۰-۹
            case 0x064B...0x065F, 0x0670, 0x0640: continue                                                 // tashkeel, tatweel
            case 0x0622, 0x0623, 0x0625: out.append("ا")
            case 0x0649: out.append("ي")
            case 0x0629: out.append("ه")
            default: out.unicodeScalars.append(ch)
            }
        }
        return out.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func digits(_ text: String) -> String { normalize(text).filter(\.isNumber) }

    static func matches(_ r: AdminRecord, query: String) -> Bool {
        let q = normalize(query)
        if q.isEmpty { return true }
        let haystack = [r.id, r.customerName, r.customerPhone, r.address, r.statusText].map(normalize)
        if haystack.contains(where: { $0.contains(q) }) { return true }
        let qd = digits(query)
        if qd.count >= 3, digits(r.customerPhone).contains(qd) || digits(r.id).contains(qd) { return true }
        return r.lines.contains { normalize($0.n).contains(q) }
    }

    // MARK: Filters

    enum StateFilter: String, CaseIterable, Identifiable {
        case all, split, pending, paid, failed, cancelled
        var id: String { rawValue }
        var title: String {
            switch self {
            case .all: return "الكل"; case .split: return "القطية"; case .pending: return "بانتظار الدفع"; case .paid: return "مدفوع"
            case .failed: return "فشل"; case .cancelled: return "ملغي"
            }
        }
        /// - orders: the site-orders list, where «بانتظار الدفع» also holds failed payments (OrderPage's filter and count).
        func accepts(_ r: AdminRecord, orders: Bool = false) -> Bool {
            switch self {
            case .all: return true
            case .split: return r.splitPending
            // As the web: a split still collecting is «القطية», not an ordinary wait for payment.
            case .pending: return AdminLogic.isAwaitingPayment(r, orders: orders)
            default: return r.state == rawValue
            }
        }
        /// The chips a list offers: «القطية» only where there is one (the web shows it on the orders bar).
        static func offered(in list: [AdminRecord], orders: Bool) -> [StateFilter] {
            allCases.filter { $0 != .split || orders || list.contains(where: \.splitPending) }
        }
    }

    /// «بانتظار الدفع», the chip and the tile alike: pending and not a split still collecting; on the orders list
    /// a failed payment counts too (OrderPage: `(isPending || isFailed) && !split`).
    static func isAwaitingPayment(_ r: AdminRecord, orders: Bool) -> Bool {
        (r.state == "pending" || (orders && r.state == "failed")) && !r.splitPending
    }

    static func filter(_ list: [AdminRecord], query: String, period: Period, state: StateFilter, now: Date = Date(),
                       range: (from: Date, to: Date)? = nil, orders: Bool = false) -> [AdminRecord] {
        list.filter { period.contains($0.when, now: now, range: range) && state.accepts($0, orders: orders) && matches($0, query: query) }
    }

    // MARK: Totals

    struct Summary: Equatable {
        var count = 0
        var paidCount = 0
        var pendingCount = 0
        var paidTotal = 0.0
        var pendingTotal = 0.0
    }

    static func summary(_ list: [AdminRecord], orders: Bool = false) -> Summary {
        var s = Summary()
        for r in list {
            s.count += 1
            if r.state == "paid" { s.paidCount += 1; s.paidTotal += r.total }
            else if isAwaitingPayment(r, orders: orders) { s.pendingCount += 1; s.pendingTotal += r.total }
        }
        return s
    }

    // MARK: Insights (ReportsInsights.tsx: paid ratio, margin, 30-day paid sales, payment methods)

    struct Insights: Equatable {
        struct Method: Equatable { var label: String; var count: Int }
        var count = 0
        var paidCount = 0
        var salesTotal = 0.0
        /// nil when the reading has no profit (a partner, or an older page).
        var profitTotal: Double? = nil
        /// Paid sales per Kuwait day, the last 30 days, oldest first.
        var daily: [Double] = []
        var methods: [Method] = []
        var paidPercent: Double? { count > 0 ? Double(paidCount) / Double(count) * 100 : nil }
        var marginPercent: Double? {
            guard let profitTotal, salesTotal > 0 else { return nil }
            return profitTotal / salesTotal * 100
        }
        /// As the web: the line is drawn only when at least two days had sales.
        var hasTrend: Bool { daily.filter { $0 > 0 }.count >= 2 }
    }

    static func insights(_ list: [AdminRecord], now: Date = Date()) -> Insights {
        var out = Insights()
        out.count = list.count
        let paid = list.filter(\.countedPaid)
        out.paidCount = paid.count
        out.salesTotal = paid.reduce(0) { $0 + max(0, $1.total) }
        let profits = paid.compactMap(\.profit)
        if list.contains(where: { $0.profit != nil }) { out.profitTotal = profits.reduce(0) { $0 + max(0, $1) } }
        let cal = calendar
        let today = cal.startOfDay(for: now)
        var daily = [Double](repeating: 0, count: 30)
        for r in paid {
            guard let d = r.when else { continue }
            let days = cal.dateComponents([.day], from: cal.startOfDay(for: d), to: today).day ?? 99
            if (0..<30).contains(days) { daily[29 - days] += max(0, r.total) }
        }
        out.daily = daily
        var order: [String] = []
        var counts: [String: Int] = [:]
        for r in list where !r.paymentMethod.isEmpty {
            let k = r.paymentText
            if counts[k] == nil { order.append(k) }
            counts[k, default: 0] += 1
        }
        out.methods = order.map { Insights.Method(label: $0, count: counts[$0] ?? 0) }.sorted { $0.count > $1.count }
        return out
    }

    // MARK: Order journey (OrderPage getOrderJourneySteps: received → payment → invoice)

    struct JourneyStep: Equatable, Identifiable {
        enum State: String { case done, current, pending, blocked, returned }
        var key: String
        var title: String
        var short: String
        var state: State
        var id: String { key }
    }

    /// The web's status wording for an order («تم الدفع بنجاح», «قيد تجميع القطية», …).
    static func orderStatusTitle(_ r: AdminRecord) -> String {
        switch r.state {
        case "cancelled": return r.statusText.contains("انتهى وقت القطية") ? "ملغي - انتهى وقت القطية" : "ملغي"
        case "paid": return r.needsSupplier && !r.converted ? "مدفوع – يحتاج اختيار المورد" : "تم الدفع بنجاح"
        case "failed": return "فشل في عملية الدفع"
        default: return r.splitPending ? "قيد تجميع القطية" : "بانتظار الدفع"
        }
    }

    static func journey(_ r: AdminRecord) -> [JourneyStep] {
        let payment: JourneyStep.State = {
            switch r.state {
            case "cancelled": return .returned
            case "paid": return .done
            case "failed": return .blocked
            default: return .current
            }
        }()
        let invoice: JourneyStep.State = r.converted ? .done : (r.state == "paid" ? .current : .pending)
        return [
            JourneyStep(key: "received", title: "استلام الطلب", short: "استلام", state: .done),
            JourneyStep(key: "payment", title: orderStatusTitle(r), short: "الدفع", state: payment),
            JourneyStep(key: "invoice", title: "تحويل لفاتورة", short: "فاتورة", state: invoice),
        ]
    }

    /// Calendar-day buckets, newest first (rows already newest first keep their order inside).
    static func groupByDay(_ list: [AdminRecord]) -> [(day: Date?, rows: [AdminRecord])] {
        var out: [(day: Date?, rows: [AdminRecord])] = []
        let cal = calendar
        for r in list {
            let day = r.when.map { cal.startOfDay(for: $0) }
            if let last = out.indices.last, out[last].day == day { out[last].rows.append(r) }
            else if let i = out.firstIndex(where: { $0.day == day }) { out[i].rows.append(r) } else { out.append((day, [r])) }
        }
        return out
    }

    // MARK: Formatting (Latin digits, three decimals: the dinar is divided in 1000 fils)

    private static let moneyFormatter: NumberFormatter = {
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.minimumFractionDigits = 3; f.maximumFractionDigits = 3
        // The site prints amounts with JS `toFixed(3)`, which rounds a tie up (0.0625 → 0.063);
        // NumberFormatter's default is banker's rounding (0.062), so the PDF would differ by a fils.
        f.roundingMode = .halfUp
        f.usesGroupingSeparator = true; f.groupingSeparator = ","
        return f
    }()

    static func money(_ value: Double) -> String {
        (moneyFormatter.string(from: NSNumber(value: value)) ?? String(format: "%.3f", value)) + " د.ك"
    }

    static func quantity(_ q: Double) -> String { q == q.rounded() ? String(Int(q)) : String(q) }

    static func dayTitle(_ day: Date?, now: Date = Date()) -> String {
        guard let day else { return "بلا تاريخ" }
        let cal = calendar
        if cal.isDate(day, inSameDayAs: now) { return "اليوم" }
        if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(day, inSameDayAs: y) { return "أمس" }
        return dayFormatter.string(from: day)
    }

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = calendar; f.timeZone = kuwait; f.locale = Locale(identifier: "ar")
        f.dateFormat = "EEEE d MMMM"
        return f
    }()
    private static let timeFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = calendar; f.timeZone = kuwait; f.locale = Locale(identifier: "ar")
        f.dateFormat = "h:mm a"
        return f
    }()

    static func time(_ date: Date?) -> String {
        guard let date else { return "" }
        return timeFormatter.string(from: date)
    }

    // MARK: Phone and WhatsApp

    /// International digits for wa.me: an 8-digit Kuwaiti number gets 965 in front.
    static func internationalPhone(_ raw: String) -> String {
        var d = digits(raw)
        if d.hasPrefix("00") { d.removeFirst(2) }
        if d.count == 8 { d = "965" + d }
        return d
    }

    static func whatsappURL(phone: String, text: String) -> URL? {
        let p = internationalPhone(phone)
        guard p.count >= 8 else { return nil }
        var c = URLComponents(string: "https://wa.me/\(p)")
        if !text.isEmpty { c?.queryItems = [URLQueryItem(name: "text", value: text)] }
        return c?.url
    }

    static func telURL(_ raw: String) -> URL? {
        let p = internationalPhone(raw)
        return p.count >= 8 ? URL(string: "tel:+\(p)") : nil
    }

    /// The message the web's own invoice sheet starts from, short: number, total, link when there is one.
    static func shareText(_ r: AdminRecord) -> String {
        var t = "\(r.isOrder ? "طلبكم" : "فاتورتكم") رقم \(r.id)\nالمبلغ: \(money(r.total))"
        if !r.paymentLink.isEmpty { t += "\nرابط الدفع: \(r.paymentLink)" }
        return t
    }

    // MARK: Orders

    static func pendingOrders(_ snapshot: AdminSnapshot) -> [AdminRecord] {
        snapshot.orders.filter { $0.state == "pending" && !$0.converted }
    }

    // MARK: Roles

    /// The destinations the native screens replace, by role. The page decides what a person may open;
    /// this only says which of the page's own destinations have a native screen.
    static func nativeDestinations(for role: AdminRole?) -> Set<String> {
        switch role {
        // Web-first (owner, Dec 9 2026: «كل الويب جميل … التطبيقات تلوث بصري»). Every destination shows the
        // dashboard's own web page inside the native chrome (tab bar, Duo rail, widgets, Siri, Live Activities):
        // the web invoice log and orders page carry the insights, add-ons, journey stepper and payment
        // methods the native lists never had. A destination returns here only when its native screen is
        // proven, side by side, more beautiful than the page and equal in features.
        case .admin, .partner, nil: return []
        }
    }
}

// MARK: - WhatsApp inbox models (server.ts /api/whatsapp/conversations*)

struct WAConversation: Codable, Identifiable, Hashable {
    var id: String = ""
    var phone: String = ""
    var customerName: String = ""
    var mode: String = "bot"
    var status: String = "open"
    var unreadCount: Int = 0
    var lastMessageText: String = ""
    var lastMessageDirection: String = ""
    var lastMessageAt: String = ""
    var claimedBy: String = ""

    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func s(_ k: CodingKeys) -> String { (try? c.decodeIfPresent(String.self, forKey: k)) ?? "" }
        id = s(.id); phone = s(.phone).isEmpty ? id : s(.phone)
        customerName = s(.customerName)
        mode = s(.mode).isEmpty ? "bot" : s(.mode); status = s(.status).isEmpty ? "open" : s(.status)
        unreadCount = (try? c.decodeIfPresent(Int.self, forKey: .unreadCount)) ?? 0
        lastMessageText = s(.lastMessageText); lastMessageDirection = s(.lastMessageDirection); lastMessageAt = s(.lastMessageAt)
        claimedBy = s(.claimedBy)
    }

    var title: String { customerName.isEmpty ? phone : customerName }
    var needsSupport: Bool { status == "needs_support" }
    /// Waiting on the Live Activity: nobody has pressed «استلمت المحادثة» for it (server: `claimedBy`).
    var waitsOnCard: Bool { needsSupport && claimedBy.isEmpty }
    var isHuman: Bool { mode == "human" }
    var isClosed: Bool { status == "closed" }
    var when: Date? { AdminLogic.parseDate(lastMessageAt) }
}

struct WAMessage: Codable, Identifiable, Hashable {
    var id: String = ""
    var direction: String = "inbound"
    var text: String = ""
    var type: String = "text"
    var sentBy: String = ""
    var status: String = ""
    var createdAt: String = ""

    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func s(_ k: CodingKeys) -> String { (try? c.decodeIfPresent(String.self, forKey: k)) ?? "" }
        id = s(.id); direction = s(.direction).isEmpty ? "inbound" : s(.direction); text = s(.text)
        type = s(.type).isEmpty ? "text" : s(.type); sentBy = s(.sentBy); status = s(.status); createdAt = s(.createdAt)
    }

    var outbound: Bool { direction == "outbound" }
    var when: Date? { AdminLogic.parseDate(createdAt) }
}

struct WAQuickReply: Codable, Identifiable, Hashable {
    var id: String = ""
    var title: String = ""
    var text: String = ""
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decodeIfPresent(String.self, forKey: .id)) ?? UUID().uuidString
        title = (try? c.decodeIfPresent(String.self, forKey: .title)) ?? ""
        text = (try? c.decodeIfPresent(String.self, forKey: .text)) ?? ""
    }
}

struct WAConversations: Codable {
    var conversations: [WAConversation] = []
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        conversations = (try? c.decodeIfPresent([WAConversation].self, forKey: .conversations)) ?? []
    }
}

struct WAThread: Codable {
    var conversation: WAConversation? = nil
    var messages: [WAMessage] = []
    var quickReplies: [WAQuickReply] = []
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        conversation = try? c.decodeIfPresent(WAConversation.self, forKey: .conversation)
        messages = (try? c.decodeIfPresent([WAMessage].self, forKey: .messages)) ?? []
        quickReplies = (try? c.decodeIfPresent([WAQuickReply].self, forKey: .quickReplies)) ?? []
    }
}

enum WAFilter: String, CaseIterable, Identifiable {
    case all, needsSupport, human, bot, unread
    var id: String { rawValue }
    var title: String {
        switch self {
        case .all: return "الكل"; case .needsSupport: return "تحتاج دعم"; case .human: return "بشري"
        case .bot: return "بوت"; case .unread: return "غير مقروء"
        }
    }
    func accepts(_ c: WAConversation) -> Bool {
        switch self {
        case .all: return !c.isClosed
        case .needsSupport: return c.needsSupport
        case .human: return c.isHuman && !c.isClosed
        case .bot: return !c.isHuman && !c.isClosed
        case .unread: return c.unreadCount > 0
        }
    }
}

enum WALogic {
    static func filter(_ list: [WAConversation], filter: WAFilter, query: String) -> [WAConversation] {
        let q = AdminLogic.normalize(query)
        return list.filter { c in
            filter.accepts(c) && (q.isEmpty || AdminLogic.normalize(c.title).contains(q) || AdminLogic.digits(c.phone).contains(AdminLogic.digits(query)) && !AdminLogic.digits(query).isEmpty
                                  || AdminLogic.normalize(c.lastMessageText).contains(q))
        }
        .sorted { ($0.when ?? .distantPast) > ($1.when ?? .distantPast) }
    }

    static func unreadTotal(_ list: [WAConversation]) -> Int { list.reduce(0) { $0 + $1.unreadCount } }
    static func needsSupportCount(_ list: [WAConversation]) -> Int { list.filter(\.needsSupport).count }
    static func cardSupportCount(_ list: [WAConversation]) -> Int { list.filter(\.waitsOnCard).count }
}

// MARK: - The invoice as a document (iOS Quick Look and the Mac's print/export share it)

/// How an invoice's lines fall on A4 pages: whole rows only, the totals never alone without context when avoidable.
enum InvoicePaging {
    struct Page: Equatable {
        var lines: Range<Int>
        var showsHeader: Bool
        var showsTotals: Bool
    }

    /// - firstCapacity: rows that fit under the header block on page 1 when the totals are NOT on that page.
    /// - otherCapacity: rows on a continuation page without totals.
    /// - totalsRows: how many rows of height the totals block takes.
    static func pages(lineCount: Int, firstCapacity: Int, otherCapacity: Int, totalsRows: Int) -> [Page] {
        let first = max(1, firstCapacity), other = max(1, otherCapacity), tail = max(0, totalsRows)
        var out: [Page] = []
        var start = 0
        var capacity = first
        while true {
            let remaining = lineCount - start
            if remaining == 0 || remaining + tail <= capacity {
                out.append(Page(lines: start..<lineCount, showsHeader: out.isEmpty, showsTotals: true))
                return out
            }
            let take = min(remaining, capacity)
            out.append(Page(lines: start..<(start + take), showsHeader: out.isEmpty, showsTotals: false))
            start += take
            capacity = other
        }
    }

    /// A file name the Finder accepts for an invoice number.
    static func fileName(for id: String, isOrder: Bool) -> String {
        let bad = CharacterSet(charactersIn: "/\\:*?\"<>|\n\r\t").union(.controlCharacters)
        let clean = String(String.UnicodeScalarView(id.unicodeScalars.filter { !bad.contains($0) })).trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        return (isOrder ? "طلب-" : "فاتورة-") + (clean.isEmpty ? "بدون-رقم" : String(clean.prefix(80))) + ".pdf"
    }
}

// MARK: - Outside the app: Shortcuts, Siri, Spotlight (what an invoice may show of itself there)
//
// An invoice or order seen outside the app carries its kind, number, date and state: never the customer's
// name or phone, never an amount. Searching from outside matches the number only, for the same reason.

enum AdminOutside {
    /// The screens a shortcut may open. The page still decides what each person may see (AdminShared.allowedDestination).
    enum Screen: String, CaseIterable {
        case dashboard
        case invoices = "invoices-list"
        case newInvoice = "new-invoice"
        case orders
        case whatsapp = "whatsapp-support"
        case customers

        var title: String {
            switch self {
            case .dashboard: return "الرئيسية"
            case .invoices: return "سجل الفواتير"
            case .newInvoice: return "فاتورة جديدة"
            case .orders: return "طلبات الموقع"
            case .whatsapp: return "دعم واتساب"
            case .customers: return "العملاء"
            }
        }

        var symbol: String {
            switch self {
            case .dashboard: return "house"
            case .invoices: return "doc.text"
            case .newInvoice: return "doc.badge.plus"
            case .orders: return "bag"
            case .whatsapp: return "bubble.left.and.bubble.right"
            case .customers: return "person.2"
            }
        }
    }

    /// Stable across launches and devices: the kind and the number the server gave.
    static func entityID(_ r: AdminRecord) -> String { (r.isOrder ? "order:" : "invoice:") + r.id }

    static func parse(entityID: String) -> (isOrder: Bool, number: String)? {
        for (prefix, isOrder) in [("order:", true), ("invoice:", false)] where entityID.hasPrefix(prefix) {
            let n = String(entityID.dropFirst(prefix.count))
            return n.isEmpty ? nil : (isOrder, n)
        }
        return nil
    }

    /// Every invoice and order of the person's own reading, newest first, once each.
    static func records(_ s: AdminSnapshot) -> [AdminRecord] {
        var seen = Set<String>()
        return (s.invoices + s.orders)
            .filter { !$0.id.isEmpty && seen.insert(entityID($0)).inserted }
            .sorted { ($0.when ?? .distantPast) > ($1.when ?? .distantPast) }
    }

    static func record(entityID: String, in s: AdminSnapshot) -> AdminRecord? {
        records(s).first { Self.entityID($0) == entityID }
    }

    /// By number only (Arabic or Latin digits, any case): a customer's name is never a way in from outside.
    static func matching(_ s: AdminSnapshot, query: String, limit: Int = 30) -> [AdminRecord] {
        let q = AdminLogic.normalize(query)
        guard !q.isEmpty else { return Array(records(s).prefix(limit)) }
        let qd = AdminLogic.digits(query)
        return Array(records(s).filter { r in
            AdminLogic.normalize(r.id).contains(q) || (qd.count >= 2 && AdminLogic.digits(r.id).contains(qd))
        }.prefix(limit))
    }

    static func title(_ r: AdminRecord) -> String { (r.isOrder ? "طلب " : "فاتورة ") + r.id }

    static func stateTitle(_ state: String) -> String {
        switch state {
        case "paid": return "مدفوع"
        case "failed": return "فشل"
        case "cancelled": return "ملغي"
        default: return "بانتظار الدفع"
        }
    }

    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = AdminLogic.calendar; f.timeZone = AdminLogic.kuwait; f.locale = Locale(identifier: "ar-u-nu-latn")
        f.dateFormat = "d MMMM yyyy"
        return f
    }()

    /// «مدفوع · 9 ديسمبر 2026»: the state and the full date (Latin digits), nothing else.
    static func subtitle(_ r: AdminRecord) -> String {
        [stateTitle(r.state), r.when.map { dayFormatter.string(from: $0) }].compactMap { $0 }.joined(separator: " · ")
    }

    /// The screen that lists this record.
    static func destination(_ r: AdminRecord) -> String { r.isOrder ? Screen.orders.rawValue : Screen.invoices.rawValue }
}

// MARK: - Universal links (public/.well-known/apple-app-site-association)
//
// A tapped https link to the panel opens in the app. The association file already leaves the customers'
// pages (payment, result, tracking) to the browser; the same list is checked again here so a link the system
// hands over anyway never puts a customer page or the server inside the staff app.

enum AdminUniversalLink {
    static let excludedPrefixes = ["/api/", "/run-alerts", "/track", "/invoice/", "/success", "/cancel", "/failed", "/error", "/.well-known/"]
    static let excludedQueryKeys: Set<String> = ["payment_id", "result"]

    /// The address to open in the web view, or nil: https, the panel's own host, not a customer or server page.
    static func url(_ url: URL?, host: String?) -> URL? {
        guard let url, let host, var c = URLComponents(url: url, resolvingAgainstBaseURL: false),
              c.scheme?.lowercased() == "https", c.host?.lowercased() == host.lowercased() else { return nil }
        let path = c.path.isEmpty ? "/" : c.path
        let lowered = path.lowercased()
        if excludedPrefixes.contains(where: { lowered.hasPrefix($0) }) || lowered.hasSuffix(".html") { return nil }
        if (c.queryItems ?? []).contains(where: { excludedQueryKeys.contains($0.name.lowercased()) }) { return nil }
        c.user = nil; c.password = nil; c.port = nil
        return c.url
    }
}

// MARK: - App lock (Face ID / Touch ID with the device passcode)
//
// Off until the person turns it on in the iOS Settings app (Settings.bundle: «قفل التطبيق»). When on, the app
// locks on a cold start and after it has been away for the chosen time; the device passcode always opens it, and
// a device with no passcode is never locked out. Nothing leaves the device.

enum AppLockPolicy {
    /// UserDefaults keys, written by Settings.bundle/Root.plist.
    static let enabledKey = "app_lock_enabled"
    static let delayKey = "app_lock_delay"
    /// «بعد دقيقة»: the Settings.bundle default.
    static let defaultDelay: TimeInterval = 60
    static let allowedDelays: [TimeInterval] = [0, 60, 300, 900]

    /// The chosen delay; an unknown or missing value is the default.
    static func delay(_ raw: Any?) -> TimeInterval {
        let value: TimeInterval?
        switch raw {
        case let n as NSNumber: value = n.doubleValue
        case let s as String: value = TimeInterval(s)
        default: value = nil
        }
        guard let v = value, allowedDelays.contains(v) else { return defaultDelay }
        return v
    }

    /// Whether the app must ask before showing anything. `backgroundedAt` nil means a cold start.
    /// `canAuthenticate` false (no passcode on the device): never lock, or the person would be shut out.
    static func shouldLock(enabled: Bool, canAuthenticate: Bool, backgroundedAt: Date?, now: Date, delay: TimeInterval) -> Bool {
        guard enabled, canAuthenticate else { return false }
        guard let since = backgroundedAt else { return true }
        return now.timeIntervalSince(since) >= delay
    }
}

// MARK: - The web tab's rail capsule (iPhone Duo closed)

/// When a web tab shows its navigation bar, only so the system can lift the rail's top capsule
/// (search, alerts) above tabs set down the side. Pure, so it is tested without UIKit.
enum ShellTabRail {
    /// The tabs sit down the side only on positive evidence: a bar that is visible, in a window,
    /// and taller than it is wide. Anything unknown (no bar, hidden, not laid out) is «not on the side».
    static func tabsOnSide(barVisible: Bool, inWindow: Bool, width: Double, height: Double) -> Bool {
        barVisible && inWindow && width > 0 && height > width
    }
    /// The tabs run along the bottom only on the same kind of evidence: visible, in a window, wider than
    /// tall, and in the lower half of the screen. Never derived as «not on the side».
    static func tabsAtBottom(barVisible: Bool, inWindow: Bool, width: Double, height: Double,
                             minY: Double, midY: Double) -> Bool {
        barVisible && inWindow && height > 0 && width > height && minY > midY
    }
    /// How many buttons the capsule draws.
    static func drawn(search: Bool, alerts: Bool, extra: Int = 0) -> Int {
        (search ? 1 : 0) + (alerts ? 1 : 0) + max(0, extra)
    }
    /// What the capsule draws, as the page reads it on html[data-native-rail] to hide its own copies
    /// (header search, bell). Empty while the tabs are not on the side: the page keeps its own.
    static func mark(tabsOnSide: Bool, search: Bool, bell: Bool) -> String {
        guard tabsOnSide else { return "" }
        return [search ? "search" : nil, bell ? "bell" : nil].compactMap { $0 }.joined(separator: " ")
    }
    /// The script that sets (or clears) that mark on the page. A mark means the rail bar is up: the page
    /// sits below it (the web view is inset) and drops its own top safe gap under html[data-duo-rail="1"].
    static func markScript(_ mark: String) -> String {
        let safe = mark.filter { $0.isLetter || $0 == " " }
        return safe.isEmpty
            ? "(function(r){r.removeAttribute('data-native-rail');r.removeAttribute('data-duo-rail')})(document.documentElement)"
            : "(function(r){r.setAttribute('data-native-rail','\(safe)');r.setAttribute('data-duo-rail','1')})(document.documentElement)"
    }
    /// The bar shows only with the tabs on the side AND at least one button to lift: never an empty band.
    static func showsBar(tabsOnSide: Bool, drawn: Int) -> Bool { tabsOnSide && drawn > 0 }
}

/// iPhone Duo: the one web view moves between the tab slots and the split view's detail while the window
/// changes size. These are the two decisions that keep it in the right slot at the right width.
enum WebSlotPolicy {
    /// Whether a slot of this kind (ShellPlacement's raw value) may take the web view now. A slot of the
    /// container being torn down (a tab slot after the unfold) is still in the window for a moment, and
    /// must not take the page back from the new one. `regularWindow` nil: the slot is not in a window yet.
    static func mayAdopt(placement: String, regularWindow: Bool?, signedIn: Bool) -> Bool {
        if placement.isEmpty { return !signedIn }
        guard signedIn else { return false }
        guard let regularWindow else { return true }
        return (placement == "split") == regularWindow
    }
}

enum WebViewportRepair {
    enum Step: Equatable { case none, relayout, nudge, reattach }
    static let tolerance = 24.0
    static let maxAttempts = 4

    /// `slot`: the width the page should have; `web`: the web view's frame; `page`: the width the document
    /// itself was laid out at (documentElement.clientWidth). Any of the two lagging behind is repaired,
    /// from the gentlest step to taking the web view out and putting it back.
    static func step(slot: Double, web: Double, page: Double?, attempt: Int) -> Step {
        guard slot > 0, attempt < maxAttempts else { return .none }
        let frameOff = abs(web - slot) > tolerance
        let pageOff = page.map { $0 > 0 && abs($0 - web) > tolerance } ?? false
        guard frameOff || pageOff else { return .none }
        if attempt == 0 { return .relayout }
        if attempt == 1 && !frameOff { return .nudge }
        return .reattach
    }
}

/// Who set the page's rail mark (html[data-native-rail], data-duo-rail). Only a top-level web tab that is on
/// screen sets it, and it leaves with that tab: the same web view shown in «المزيد» or under a native screen's
/// titled bar never carries it (it would zero the page's top inset and slide its header under that bar).
struct ShellRailMarkOwner {
    private(set) var owner: String?
    private(set) var mark = ""
    /// A top-level web tab is on screen, or its mark changed. Returns the mark the page should have now.
    mutating func show(_ who: String, mark next: String) -> String { owner = who; mark = next; return mark }
    /// That tab left the screen. Only its own mark is cleared: another tab may already have taken over.
    mutating func hide(_ who: String) -> String {
        if owner == who { owner = nil; mark = "" }
        return mark
    }
}
