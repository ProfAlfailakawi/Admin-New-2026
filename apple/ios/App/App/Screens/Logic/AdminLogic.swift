import Foundation

// MARK: - What the native screens read (pure Foundation: no UI, no web view; unit-tested)
//
// The page (src/native/nativeData.ts) hands over the invoices and orders it already shows, with no
// cost and no profit. Everything below only reads that and the WhatsApp inbox answers.

struct AdminLine: Codable, Hashable {
    var n: String = ""
    var q: Double = 1
    var p: Double = 0
    var total: Double { q * p }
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
    }

    var isOrder: Bool { kind == "order" }
    var when: Date? { AdminLogic.parseDate(date) }
    var title: String { customerName.isEmpty ? "عميل" : customerName }
    var subtotal: Double { lines.reduce(0) { $0 + $1.total } }
}

extension AdminLine {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        n = (try? c.decodeIfPresent(String.self, forKey: .n)) ?? ""
        q = (try? c.decodeIfPresent(Double.self, forKey: .q)) ?? 1
        p = (try? c.decodeIfPresent(Double.self, forKey: .p)) ?? 0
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
        case all, today, week, month
        var id: String { rawValue }
        var title: String {
            switch self { case .all: return "الكل"; case .today: return "اليوم"; case .week: return "الأسبوع"; case .month: return "الشهر" }
        }

        func contains(_ date: Date?, now: Date = Date()) -> Bool {
            if self == .all { return true }
            guard let date else { return false }
            let cal = AdminLogic.calendar
            switch self {
            case .all: return true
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
        case all, pending, paid, failed, cancelled
        var id: String { rawValue }
        var title: String {
            switch self {
            case .all: return "الكل"; case .pending: return "بانتظار الدفع"; case .paid: return "مدفوع"
            case .failed: return "فشل"; case .cancelled: return "ملغي"
            }
        }
        func accepts(_ r: AdminRecord) -> Bool { self == .all || r.state == rawValue }
    }

    static func filter(_ list: [AdminRecord], query: String, period: Period, state: StateFilter, now: Date = Date()) -> [AdminRecord] {
        list.filter { period.contains($0.when, now: now) && state.accepts($0) && matches($0, query: query) }
    }

    // MARK: Totals

    struct Summary: Equatable {
        var count = 0
        var paidCount = 0
        var pendingCount = 0
        var paidTotal = 0.0
        var pendingTotal = 0.0
    }

    static func summary(_ list: [AdminRecord]) -> Summary {
        var s = Summary()
        for r in list {
            s.count += 1
            if r.state == "paid" { s.paidCount += 1; s.paidTotal += r.total }
            else if r.state == "pending" { s.pendingCount += 1; s.pendingTotal += r.total }
        }
        return s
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
        case .admin: return ["invoices-list", "orders", "whatsapp-support"]
        case .partner: return ["invoices-list", "orders"]
        case nil: return []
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

    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func s(_ k: CodingKeys) -> String { (try? c.decodeIfPresent(String.self, forKey: k)) ?? "" }
        id = s(.id); phone = s(.phone).isEmpty ? id : s(.phone)
        customerName = s(.customerName)
        mode = s(.mode).isEmpty ? "bot" : s(.mode); status = s(.status).isEmpty ? "open" : s(.status)
        unreadCount = (try? c.decodeIfPresent(Int.self, forKey: .unreadCount)) ?? 0
        lastMessageText = s(.lastMessageText); lastMessageDirection = s(.lastMessageDirection); lastMessageAt = s(.lastMessageAt)
    }

    var title: String { customerName.isEmpty ? phone : customerName }
    var needsSupport: Bool { status == "needs_support" }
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
