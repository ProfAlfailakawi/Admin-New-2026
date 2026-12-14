import Foundation

// MARK: - What the wrist makes of a reading (pure rules; the views and the faces only draw them)
//
// One reading in, one model out: how old it is, what the screen says, what the face says, when the Smart Stack should want it,
// and the taps it may cause. Foundation only, so the unit tests run these very files.

// MARK: Age

enum AdminWristTrust {
    /// The reading's numbers are dimmed for this long after their trust window, then they are not drawn at all.
    static let grace: TimeInterval = 30 * 60

    enum Level: String, Equatable { case fresh, aging, dim, expired }

    /// How long a count of waiting orders still says something true: the Lock Screen card calls its own numbers old after 45 minutes.
    static let trust: TimeInterval = 30 * 60

    static func level(readAt: Date, now: Date) -> Level {
        let age = WatchKitFreshness.age(of: readAt, at: now)
        if age <= WatchKitFreshness.freshFor { return .fresh }
        if age <= trust { return .aging }
        return age <= trust + grace ? .dim : .expired
    }
}

// MARK: The model

struct AdminWristModel: Equatable {
    enum Kind: Equatable { case waiting, signedOut, stale, openOnPhone, content }

    var kind: Kind
    var reading: AdminWristReading?
    var readAt: Date?
    var zone: TimeZone
    var level: AdminWristTrust.Level

    var role: AdminWristRole { reading?.role ?? .phone }
    /// The numbers are drawn faint (their trust window has passed).
    var dimmed: Bool { level == .dim }

    static func make(_ snapshot: WatchSnapshot?, now: Date) -> AdminWristModel {
        guard let s = snapshot else { return AdminWristModel(kind: .waiting, reading: nil, readAt: nil, zone: .current, level: .expired) }
        if s.status == .signedOut { return AdminWristModel(kind: .signedOut, reading: nil, readAt: nil, zone: s.timeZone, level: .expired) }
        guard let r = AdminWristWire.reading(from: s), r.role != .phone, r.queue != nil else {
            return AdminWristModel(kind: .openOnPhone, reading: nil, readAt: s.readAt, zone: s.timeZone, level: .fresh)
        }
        let level = AdminWristTrust.level(readAt: s.readAt, now: now)
        return AdminWristModel(kind: level == .expired ? .stale : .content, reading: r, readAt: s.readAt, zone: s.timeZone, level: level)
    }

    /// The «last update» line, once a reading is no longer brand new.
    func updatedLine(now: Date, text: AdminWatchText) -> String? {
        guard let readAt, level != .fresh, kind == .content || kind == .stale else { return nil }
        return WatchKitFreshness.updatedLine(readAt, now: now, zone: zone, words: text.kit)
    }
}

// MARK: The face (circular, corner, inline, rectangular and the Smart Stack card draw the same few facts)

struct AdminWristFace: Equatable {
    enum Tone: Equatable { case calm, near, call }

    var symbol: String
    /// The one number or word: «8» · «99+» · «✓» · «!».
    var big: String
    /// «ينتظرك: 8» · «واتساب يحتاج ربطًا».
    var line: String
    /// «طلبات 5 · محادثات 3 · متأخرة 2», or the quiet second line.
    var detail: String
    var tone: Tone
    var dimmed: Bool
    /// A state with no number (waiting, signed out, stale, open on the iPhone).
    var isState: Bool
    /// The WhatsApp link needs scanning: the one alert.
    var isAlert: Bool

    static func make(_ m: AdminWristModel, now: Date, text: AdminWatchText) -> AdminWristFace {
        func state(_ symbol: String, _ line: String) -> AdminWristFace {
            AdminWristFace(symbol: symbol, big: "", line: line, detail: "", tone: .calm, dimmed: false, isState: true, isAlert: false)
        }
        switch m.kind {
        case .waiting: return state("iphone", text.openPhoneShort)
        case .signedOut: return state("person.crop.circle.badge.exclamationmark", text.signedOut)
        case .stale: return state("clock.arrow.circlepath", text.openPhoneShort)
        case .openOnPhone: return state("iphone", text.openPhoneShort)
        case .content: break
        }
        guard let r = m.reading, let q = r.queue else { return state("iphone", text.openPhoneShort) }
        let isAdmin = r.role == .admin
        if isAdmin, r.bridge != nil {
            return AdminWristFace(symbol: "qrcode.viewfinder", big: "!", line: text.bridgeTitle, detail: text.bridgeDetail, tone: .call,
                                  dimmed: m.dimmed, isState: false, isAlert: true)
        }
        let chats = isAdmin ? q.support : nil
        let total = q.pending + (chats ?? 0)
        var f = AdminWristFace(symbol: "tray.full.fill", big: "", line: "", detail: "", tone: .calm, dimmed: m.dimmed, isState: false, isAlert: false)
        guard total > 0 else {
            f.symbol = "checkmark.circle.fill"
            f.big = "✓"
            f.line = text.allClear
            return f
        }
        let late = q.lateCount(at: now)
        f.big = WatchWaiting.shown(total)
        f.line = text.waitingCount(total)
        f.detail = [text.split(orders: q.pending, chats: chats), late > 0 ? text.lateLine(late) : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        let age = q.oldest.map { max(now.timeIntervalSince($0), 0) }
        switch WatchWaiting.heat(count: q.pending, oldestAge: age, warm: 10 * 60, hot: Double(q.lateAfter) * 60) {
        case .cool: f.tone = .calm
        case .warm: f.tone = .near
        case .hot: f.tone = .call
        }
        if late > 0 { f.tone = .call }
        return f
    }

    /// What VoiceOver says for a face or the card: the same short lines, and how old the reading is when it is old.
    func spoken(_ m: AdminWristModel, now: Date, text: AdminWatchText) -> String {
        var parts = [text.appName, line, detail]
        if let u = m.updatedLine(now: now, text: text) { parts.append(u) }
        return text.spoken(parts)
    }
}

// MARK: Smart Stack and the face's timeline

enum AdminWristRelevance {
    /// The moments at which what a face says can change: its reading getting old, an order turning late, midnight.
    static func timelineDates(_ s: WatchSnapshot, from now: Date, limit: Int = 60) -> [Date] {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = s.timeZone
        let midnight = cal.date(byAdding: .day, value: 1, to: cal.startOfDay(for: now)) ?? now.addingTimeInterval(24 * 3600)
        var dates: Set<Date> = [midnight]
        if let r = AdminWristWire.reading(from: s), r.role != .phone {
            for d in [WatchKitFreshness.freshFor, AdminWristTrust.trust, AdminWristTrust.trust + AdminWristTrust.grace] { dates.insert(s.readAt.addingTimeInterval(d)) }
            if let q = r.queue {
                for w in q.waiters {
                    dates.insert(w.since.addingTimeInterval(Double(q.lateAfter) * 60))
                    dates.insert(w.since.addingTimeInterval(10 * 60))
                }
            }
        }
        let later = dates.filter { $0 > now && $0 <= midnight }.sorted()
        return [now] + later.prefix(max(limit - 1, 0))
    }

    /// How much the Smart Stack should want the card at `date`, from 0 to 1.
    static func weight(_ s: WatchSnapshot, at date: Date) -> Float {
        let m = AdminWristModel.make(s, now: date)
        guard m.kind == .content, let r = m.reading, let q = r.queue else { return 0 }
        if r.role == .admin, r.bridge != nil { return 1 }
        let total = q.pending + (r.role == .admin ? (q.support ?? 0) : 0)
        guard total > 0 else { return 0 }
        if q.lateCount(at: date) > 0 { return 0.9 }
        return 0.4
    }

    /// The spans in which the card is worth suggesting.
    static func spans(_ s: WatchSnapshot, from now: Date) -> [DateInterval] {
        guard let r = AdminWristWire.reading(from: s), r.role != .phone, let q = r.queue else { return [] }
        let end = s.readAt.addingTimeInterval(AdminWristTrust.trust + AdminWristTrust.grace)
        guard end > now else { return [] }
        let total = q.pending + (r.role == .admin ? (q.support ?? 0) : 0)
        guard total > 0 || (r.role == .admin && r.bridge != nil) else { return [] }
        return [DateInterval(start: now, end: end)]
    }
}

// MARK: The haptics (three kinds exist; this app uses two: a call for the link, a reminder for a late order)

struct AdminWristTap: Equatable {
    var kind: WatchHapticKind
    var eventID: String
}

enum AdminWristHaptics {
    /// A reading older than this when it arrives never taps: the moment has passed.
    static let callFreshness: TimeInterval = 120
    static let reminderFreshness: TimeInterval = 300

    /// What the arrival of `after` says, given what the watch already had. At most one tap, and only for the admin:
    ///  • the WhatsApp link needing a scan that the watch had not seen (a CALL: the bot is silent for every customer until a person scans);
    ///  • an order that turned late a moment ago (a REMINDER, see `due`).
    /// A partner follows the numbers and is never tapped. A first look at an account (nothing before it, or another account) is shown,
    /// not tapped for the link.
    static func onArrival(before: WatchSnapshot?, after: WatchSnapshot, now: Date) -> AdminWristTap? {
        guard after.status == .signedIn, let new = AdminWristWire.reading(from: after), new.role == .admin else { return nil }
        let age = WatchKitFreshness.age(of: after.readAt, at: now)
        let old = before.flatMap(AdminWristWire.reading(from:))
        let sameAccount = old?.event == new.event && old?.role == new.role
        if let bridge = new.bridge, sameAccount, old?.bridge != bridge, age <= callFreshness {
            return AdminWristTap(kind: .call, eventID: "bridge.\(new.event).\(bridge)")
        }
        return due(after, now: now)
    }

    /// The reminder: an order that turned late within the last five minutes (by the person's own limit), on a reading still believable.
    /// The event is the set of orders that crossed, so the same one never taps twice and another one, later, does.
    static func due(_ s: WatchSnapshot, now: Date) -> AdminWristTap? {
        guard s.status == .signedIn, let r = AdminWristWire.reading(from: s), r.role == .admin, let q = r.queue else { return nil }
        guard WatchKitFreshness.age(of: s.readAt, at: now) <= AdminWristTrust.trust + AdminWristTrust.grace else { return nil }
        let crossed = q.waiters.filter {
            let at = $0.since.addingTimeInterval(Double(q.lateAfter) * 60)
            return at <= now && now.timeIntervalSince(at) <= reminderFreshness
        }
        guard !crossed.isEmpty else { return nil }
        let key = AdminWristWire.hash(crossed.map { String(Int($0.since.timeIntervalSince1970)) }.joined(separator: ","))
        return AdminWristTap(kind: .reminder, eventID: "late.\(r.event).\(key)")
    }

    /// The next moment a reminder could come due after `now` (the watch app wakes itself for it while it is on screen).
    static func nextDue(_ s: WatchSnapshot, after now: Date) -> Date? {
        guard let r = AdminWristWire.reading(from: s), r.role == .admin, let q = r.queue else { return nil }
        return q.nextLate(after: now)
    }
}
