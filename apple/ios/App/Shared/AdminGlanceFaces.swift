import SwiftUI

// MARK: - «دفتر المراقبة»: the widgets' faces
//
// The web's ledger drawn for a Home Screen: metallic paper and petrol ink by day, night blue and cream by night, ruled lines,
// a double margin, a brass ruler, the waiting counted in tally strokes, and the state stamped. Plain SwiftUI, so the widget
// extension and the screenshot gallery draw the same thing. Colour never carries a meaning alone: every state has its word.

enum AdminGlanceState: Equatable {
    /// `checkedAt` is nil in the gallery of widgets.
    case reading(AdminGlance, age: GlanceAge, checkedAt: Date?)
    /// Never signed in, or signed out.
    case empty

    static func of(_ glance: AdminGlance?, checkedAt: Date, now: Date) -> AdminGlanceState {
        guard let glance else { return .empty }
        return .reading(glance, age: AdminGlance.limits.age(of: checkedAt, at: now), checkedAt: checkedAt)
    }
    /// Nil when there is nothing that may still be shown.
    var shown: AdminGlance? {
        if case .reading(let g, let age, _) = self, age != .expired { return g }
        return nil
    }
    var old: Bool { if case .reading(_, .old, _) = self { return true }; return false }
    var checkedAt: Date? { if case .reading(_, _, let at) = self { return at }; return nil }
}

struct LedgerInk {
    var dark = false
    /// The system's tinted or clear rendering: one ink, the accent for what is brass.
    var plain = false

    private static func hex(_ v: UInt32) -> Color {
        Color(red: Double((v >> 16) & 255) / 255, green: Double((v >> 8) & 255) / 255, blue: Double(v & 255) / 255)
    }
    var paper: Color { dark ? Self.hex(0x0F1724) : Self.hex(0xF8FAF9) }
    var mist: Color { dark ? Self.hex(0x0B111C) : Self.hex(0xEAEEEC) }
    var ink: Color { plain ? .primary : dark ? Self.hex(0xEEE8DA) : Self.hex(0x0B2A31) }
    var soft: Color { plain ? .primary.opacity(0.75) : dark ? Self.hex(0xAAB2C0) : Self.hex(0x46595E) }
    var rule: Color { plain ? .primary.opacity(0.22) : dark ? Color.white.opacity(0.09) : Self.hex(0x0B2A31).opacity(0.10) }
    var brass: Color { plain ? .primary : dark ? Self.hex(0xE2C264) : Self.hex(0x8A6118) }
    func heat(_ h: AdminHeat) -> Color {
        if plain { return .primary }
        switch h {
        case .clear: return dark ? Self.hex(0x5FC59A) : Self.hex(0x1F6B4F)
        case .new: return dark ? Self.hex(0x5FC59A) : Self.hex(0x1F6B4F)
        case .long: return dark ? Self.hex(0xE7B54A) : Self.hex(0x875C10)
        case .late: return dark ? Self.hex(0xF09189) : Self.hex(0x9C3A34)
        }
    }
}

/// The ledger page: ruled lines, the double margin on the reading side's start (right), and a fold of darker paper below.
struct LedgerPaper: View {
    var dark: Bool
    var body: some View {
        let ink = LedgerInk(dark: dark)
        ZStack {
            LinearGradient(colors: [ink.paper, ink.mist], startPoint: .top, endPoint: .bottom)
            Canvas { context, size in
                var y: CGFloat = 38
                while y < size.height - 8 {
                    context.fill(Path(CGRect(x: 0, y: y, width: size.width, height: 0.6)), with: .color(ink.rule))
                    y += 22
                }
                for x in [size.width - 9, size.width - 6] {
                    context.fill(Path(CGRect(x: x, y: 0, width: 0.8, height: size.height)), with: .color(ink.brass.opacity(0.45)))
                }
            }
            .environment(\.layoutDirection, .leftToRight)
        }
    }
}

/// The web's brass ruler: short dashes, every eight points.
private struct LedgerRuler: View {
    let ink: LedgerInk
    var body: some View {
        Canvas { context, size in
            var x: CGFloat = 0
            var i = 0
            while x < size.width {
                let h: CGFloat = i % 5 == 0 ? size.height : size.height * 0.55
                context.fill(Path(CGRect(x: size.width - x - 1.5, y: 0, width: 1.5, height: h)), with: .color(ink.brass.opacity(0.75)))
                x += 8; i += 1
            }
        }
        .environment(\.layoutDirection, .leftToRight)
        .frame(height: 5)
        .accessibilityHidden(true)
    }
}

/// Counting by hand: four strokes and a fifth across them, right to left. Above `limit`, the rest is a «+».
struct LedgerTally: View {
    let count: Int
    let color: Color
    var limit = 25
    var body: some View {
        let drawn = min(count, limit)
        Canvas { context, size in
            let h = size.height
            let step: CGFloat = 4.6, gap: CGFloat = 7
            var x = size.width - 1.5
            var left = drawn
            var n = 0
            while left > 0, x > 3 {
                let group = min(5, left)
                let start = x
                for i in 0..<min(4, group) {
                    var p = Path()
                    // A hand is never quite upright: each stroke leans a little, always the same way for the same place.
                    let lean = CGFloat((n + i) % 3 - 1) * 0.9
                    p.move(to: CGPoint(x: x + lean, y: 1.5))
                    p.addLine(to: CGPoint(x: x - lean, y: h - 1.5))
                    context.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: 1.7, lineCap: .round))
                    x -= step
                }
                if group == 5 {
                    var p = Path()
                    p.move(to: CGPoint(x: start + 2.5, y: h * 0.72))
                    p.addLine(to: CGPoint(x: x + 2, y: h * 0.24))
                    context.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: 1.7, lineCap: .round))
                }
                x -= gap; left -= group; n += group
            }
            if count > drawn {
                context.draw(Text(verbatim: "+").font(.system(size: h, weight: .semibold)).foregroundColor(color), at: CGPoint(x: max(5, x), y: h / 2))
            }
        }
        .environment(\.layoutDirection, .leftToRight)
        .frame(height: 16)
        .accessibilityHidden(true)
    }
}

/// The rubber stamp: the state in a word, pressed a little askew.
struct LedgerStamp: View {
    let word: String
    let color: Color
    var body: some View {
        Text(word)
            .font(.system(size: 12, weight: .heavy))
            .lineLimit(1)
            .foregroundStyle(color)
            .padding(.horizontal, 9).padding(.vertical, 3)
            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(color, lineWidth: 1.6))
            .padding(2.5)
            .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(color.opacity(0.55), lineWidth: 0.8))
            .rotationEffect(.degrees(-7))
    }
}

/// «طلبات ........ 3»: a ledger entry with its dot leader.
struct LedgerEntry: View {
    let label: String
    let value: String
    var symbol: String? = nil
    let ink: LedgerInk
    var color: Color? = nil
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            if let symbol { Image(systemName: symbol).font(.caption2).foregroundStyle(ink.brass).frame(width: 16) }
            Text(label).font(.caption).foregroundStyle(ink.soft).lineLimit(1).layoutPriority(1)
            LedgerDots().stroke(ink.soft.opacity(0.45), style: StrokeStyle(lineWidth: 1.2, lineCap: .round, dash: [0.1, 4.5]))
                .frame(height: 2).frame(minWidth: 8)
            Text(value).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(color ?? ink.ink)
                .lineLimit(1).layoutPriority(2)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct LedgerDots: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.minX, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return p
    }
}

private struct LedgerHeading: View {
    let title: String
    let symbol: String
    let ink: LedgerInk
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Label(title, systemImage: symbol).font(.caption.weight(.bold)).foregroundStyle(ink.ink).lineLimit(1).minimumScaleFactor(0.8)
            LedgerRuler(ink: ink)
        }
    }
}

/// «آخر تحديث» once the reading is old.
private struct LedgerAge: View {
    let state: AdminGlanceState
    let now: Date
    let ink: LedgerInk
    var body: some View {
        if state.old, let at = state.checkedAt {
            Label("آخر تحديث \(AdminGlance.clock(Int(at.timeIntervalSince1970), now: now))", systemImage: "clock.arrow.circlepath")
                .font(.caption2).foregroundStyle(ink.soft).lineLimit(1).minimumScaleFactor(0.75)
        }
    }
}

/// Signed out, or too old to repeat: a quiet sentence and no numbers.
struct LedgerQuiet: View {
    let title: String
    let symbol: String
    let state: AdminGlanceState
    let ink: LedgerInk
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            LedgerHeading(title: title, symbol: symbol, ink: ink)
            Spacer(minLength: 0)
            Image(systemName: state == .empty ? "book.closed" : "clock.badge.questionmark").font(.title2).foregroundStyle(ink.brass)
            Text(state == .empty ? "افتح إدارة التراث" : "افتح التطبيق لقراءة جديدة")
                .font(.footnote.weight(.semibold)).foregroundStyle(ink.ink).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private func ledgerNumber(_ n: Int, size: CGFloat, color: Color) -> some View {
    Text(verbatim: "\(n)").font(.system(size: size, weight: .light).monospacedDigit()).foregroundStyle(color)
        .lineLimit(1).minimumScaleFactor(0.5)
}

enum AdminGlanceSize { case small, medium, large, extra }

// MARK: «ماذا ينتظرني الآن؟»

struct AdminQueueFace: View {
    let state: AdminGlanceState
    var now = Date()
    var size: AdminGlanceSize = .small
    var choice: AdminQueuePickChoice = .auto
    var ink = LedgerInk()
    /// Wraps a part in a link to its screen (the widget supplies it).
    var link: (String, AnyView) -> AnyView = { _, v in v }
    /// The refresh button (it runs an intent).
    var action: AnyView? = nil

    private var title: String { choice == .orders ? "طلبات الموقع" : choice == .chats && state.shown?.isAdmin != false ? "المحادثات" : "ما ينتظرك" }

    var body: some View {
        if let g = state.shown {
            let q = g.queue(choice)
            Group {
                switch size {
                case .small: small(q)
                case .medium: medium(q)
                case .large: large(q)
                case .extra:
                    HStack(alignment: .top, spacing: 22) {
                        large(q).frame(maxWidth: .infinity)
                        VStack(alignment: .leading, spacing: 18) {
                            AdminTodayFace(state: state, now: now, size: .medium, ink: ink)
                            AdminHealthFace(state: state, now: now, size: .medium, ink: ink)
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
            }
            .opacity(state.old ? 0.72 : 1)
        } else {
            LedgerQuiet(title: title, symbol: "tray", state: state, ink: ink)
        }
    }

    private func heat(_ q: AdminQueueCount) -> AdminHeat { AdminHeat.of(count: q.total, since: q.oldest, now: now) }

    private func since(_ q: AdminQueueCount) -> String {
        if q.total == 0 { return "لا شيء ينتظر" }
        return q.oldest.map { "الأقدم \(AdminGlance.clock($0, now: now))" } ?? "بانتظارك"
    }

    private var head: some View {
        HStack(alignment: .top, spacing: 6) {
            LedgerHeading(title: title, symbol: "tray", ink: ink)
            if let action { action }
        }
    }

    private func small(_ q: AdminQueueCount) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            head
            Spacer(minLength: 0)
            HStack(alignment: .center) {
                ledgerNumber(q.total, size: 46, color: ink.ink)
                Spacer(minLength: 4)
                LedgerStamp(word: heat(q).word, color: ink.heat(heat(q)))
            }
            if q.total > 0 { LedgerTally(count: q.total, color: ink.brass, limit: 20) }
            Spacer(minLength: 0)
            if state.old { LedgerAge(state: state, now: now, ink: ink) }
            else {
                Text(q.fellBack ? "المحادثات للمدير · \(since(q))" : since(q))
                    .font(.caption2).foregroundStyle(ink.soft).lineLimit(1).minimumScaleFactor(0.75)
            }
        }
    }

    private func column(_ n: Int, _ label: String, kind: String, _ q: AdminQueueCount) -> some View {
        let oldest = q.waiting.filter { $0.kind == kind }.compactMap(\.since).min()
        let h = AdminHeat.of(count: n, since: oldest, now: now)
        return VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                ledgerNumber(n, size: 36, color: ink.ink)
                LedgerStamp(word: h.word, color: ink.heat(h))
            }
            Text(label).font(.caption).foregroundStyle(ink.soft).lineLimit(1).minimumScaleFactor(0.8)
            if n > 0 { LedgerTally(count: n, color: ink.brass, limit: 15) } else { Color.clear.frame(height: 16) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func medium(_ q: AdminQueueCount) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            head
            Spacer(minLength: 0)
            HStack(alignment: .top, spacing: 16) {
                if let n = q.orders { link("orders", AnyView(column(n, "طلبات تنتظر الدفع", kind: "order", q))) }
                if q.orders != nil, q.chats != nil { Rectangle().fill(ink.brass.opacity(0.4)).frame(width: 0.8) }
                if let n = q.chats { link("whatsapp-support", AnyView(column(n, "محادثات تحتاج رداً", kind: "chat", q))) }
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if state.old { LedgerAge(state: state, now: now, ink: ink) }
            else { Text(since(q)).font(.caption2).foregroundStyle(ink.soft).lineLimit(1) }
        }
    }

    private func large(_ q: AdminQueueCount) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            head
            HStack(alignment: .center, spacing: 12) {
                ledgerNumber(q.total, size: 54, color: ink.ink)
                VStack(alignment: .leading, spacing: 4) {
                    Text([q.orders.map { "طلبات \($0)" }, q.chats.map { "محادثات \($0)" }].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption.weight(.semibold)).foregroundStyle(ink.soft).lineLimit(1)
                    if q.total > 0 { LedgerTally(count: q.total, color: ink.brass) }
                }
                Spacer(minLength: 0)
                LedgerStamp(word: heat(q).word, color: ink.heat(heat(q)))
            }
            Rectangle().fill(ink.ink.opacity(0.35)).frame(height: 1)
            if q.waiting.isEmpty {
                Text(q.total == 0 ? "الدفتر خالص: لا شيء ينتظر" : "التفاصيل داخل التطبيق").font(.caption).foregroundStyle(ink.soft)
            }
            ForEach(Array(q.waiting.prefix(6).enumerated()), id: \.offset) { _, wait in
                let h = AdminHeat.of(count: 1, since: wait.since, now: now)
                let order = wait.kind == "order"
                link(order ? "orders" : "whatsapp-support", AnyView(
                    LedgerEntry(label: order ? "طلب موقع" : "محادثة",
                                value: wait.since.map { "\(h.word) · \(AdminGlance.clock($0, now: now))" } ?? h.word,
                                symbol: order ? "bag" : "bubble.left", ink: ink, color: ink.heat(h))))
            }
            Spacer(minLength: 0)
            LedgerAge(state: state, now: now, ink: ink)
        }
    }
}

// MARK: «كيف يمشي اليوم؟»

struct AdminTodayFace: View {
    let state: AdminGlanceState
    var now = Date()
    var size: AdminGlanceSize = .small
    var ink = LedgerInk()
    var action: AnyView? = nil

    var body: some View {
        if let g = state.shown {
            VStack(alignment: .leading, spacing: 4) {
                LedgerHeading(title: "طلبات اليوم", symbol: "calendar", ink: ink)
                Spacer(minLength: 0)
                if let today = g.todayCount(now: now) {
                    HStack(alignment: .bottom, spacing: 14) {
                        VStack(alignment: .leading, spacing: 0) {
                            ledgerNumber(today, size: size == .small ? 46 : 52, color: ink.ink)
                            Text(compare(today, g.usual)).font(.caption2.weight(.semibold)).foregroundStyle(ink.brass)
                                .lineLimit(2).minimumScaleFactor(0.8).fixedSize(horizontal: false, vertical: true)
                        }
                        if size != .small, let past = g.past { Spacer(minLength: 0); columns(past, today) }
                    }
                    if size == .small, today > 0 { LedgerTally(count: today, color: ink.brass, limit: 20) }
                } else {
                    Text("يوم جديد، لم يُقرأ بعد").font(.footnote.weight(.semibold)).foregroundStyle(ink.ink)
                }
                Spacer(minLength: 0)
                LedgerAge(state: state, now: now, ink: ink)
                if let action { action }
            }
            .opacity(state.old ? 0.72 : 1)
        } else {
            LedgerQuiet(title: "طلبات اليوم", symbol: "calendar", state: state, ink: ink)
        }
    }

    private func compare(_ today: Int, _ usual: Int?) -> String {
        guard let usual else { return "طلب من الموقع" }
        let day = Self.weekday(now)
        if today > usual { return "فوق المعتاد ليوم \(day) (\(usual))" }
        // The day is not over: fewer is «so far», never a verdict.
        return today == usual ? "مثل المعتاد ليوم \(day)" : "المعتاد ليوم \(day): \(usual)"
    }

    static func weekday(_ date: Date) -> String {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(secondsFromGMT: 3 * 3600)!
        return ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"][c.component(.weekday, from: date) - 1]
    }

    /// The same weekday in the four weeks before (hairline columns), then today (ink).
    private func columns(_ past: [Int], _ today: Int) -> some View {
        let all = past + [today]
        let top = max(1, all.max() ?? 1)
        return HStack(alignment: .bottom, spacing: 8) {
            ForEach(Array(all.enumerated()), id: \.offset) { i, n in
                let last = i == all.count - 1
                VStack(spacing: 3) {
                    Text(verbatim: "\(n)").font(.caption2.monospacedDigit().weight(last ? .bold : .regular)).foregroundStyle(last ? ink.ink : ink.soft)
                    RoundedRectangle(cornerRadius: 1.5)
                        .fill(last ? ink.ink : ink.brass.opacity(0.4))
                        .frame(width: 14, height: max(2, 46 * CGFloat(n) / CGFloat(top)))
                    Text(last ? "اليوم" : "−\(all.count - 1 - i)").font(.system(size: 9)).foregroundStyle(ink.soft)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("الأسابيع الأربعة الماضية \(past.map(String.init).joined(separator: "، "))، واليوم \(today)")
    }
}

// MARK: «هل النظام سليم؟»

enum AdminHealth {
    case good, needsYou, unknown
    static func of(_ g: AdminGlance) -> AdminHealth {
        guard g.isAdmin else { return .good }
        switch g.link {
        case "ok": return .good
        case "scan", "down": return .needsYou
        default: return .unknown
        }
    }
    static func linkWords(_ link: String?) -> String {
        switch link {
        case "ok": return "متصل"
        case "scan": return "يحتاج ربط"
        case "down": return "منقطع"
        default: return "لم يُقرأ"
        }
    }
}

struct AdminHealthFace: View {
    let state: AdminGlanceState
    var now = Date()
    var size: AdminGlanceSize = .small
    var ink = LedgerInk()
    var actions: AnyView? = nil

    var body: some View {
        if let g = state.shown {
            let health = AdminHealth.of(g)
            let color = ink.heat(health == .good ? .clear : health == .needsYou ? .late : .long)
            VStack(alignment: .leading, spacing: size == .large ? 10 : 6) {
                LedgerHeading(title: "صحة النظام", symbol: "waveform.path.ecg", ink: ink)
                Spacer(minLength: 0)
                HStack(spacing: 10) {
                    Image(systemName: health == .good ? "checkmark.seal" : health == .needsYou ? "exclamationmark.triangle" : "questionmark.circle")
                        .font(.system(size: size == .small ? 30 : 36, weight: .light)).foregroundStyle(color)
                    Spacer(minLength: 0)
                    LedgerStamp(word: health == .good ? "سليم" : health == .needsYou ? "تدخّل" : "غير معروف", color: color)
                }
                Spacer(minLength: 0)
                if g.isAdmin { LedgerEntry(label: "واتساب", value: AdminHealth.linkWords(g.link), ink: ink, color: color) }
                // An old reading has room for one of the two: its age matters more than the last alert.
                if size == .large || !state.old { LedgerEntry(label: "آخر تنبيه", value: g.alertAt.map { AdminGlance.clock($0, now: now) } ?? "لا يوجد", ink: ink) }
                if size == .large {
                    Text(advice(g)).font(.caption).foregroundStyle(ink.soft).fixedSize(horizontal: false, vertical: true)
                    if let at = state.checkedAt {
                        LedgerEntry(label: "آخر قراءة", value: AdminGlance.clock(Int(at.timeIntervalSince1970), now: now), ink: ink)
                    }
                    Spacer(minLength: 0)
                } else {
                    LedgerAge(state: state, now: now, ink: ink)
                }
                if let actions { actions }
            }
            .opacity(state.old ? 0.72 : 1)
        } else {
            LedgerQuiet(title: "صحة النظام", symbol: "waveform.path.ecg", state: state, ink: ink)
        }
    }

    private func advice(_ g: AdminGlance) -> String {
        guard g.isAdmin else { return "تنبيهات طلبات الموقع تصلك على هذا الجهاز." }
        switch g.link {
        case "ok": return "الرد الآلي يعمل، ولا شيء مطلوب منك."
        case "scan": return "الرد الآلي متوقف حتى يُعاد الربط من صفحة واتساب في اللوحة."
        case "down": return "جهاز الربط لا يردّ. تأكد أن الماك يعمل ومتصل."
        default: return "تظهر حالة الربط بعد أول قراءة من الخادم."
        }
    }
}
