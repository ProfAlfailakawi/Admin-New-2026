import Foundation

// MARK: - The wrist's words (every string the watch app and its faces can show)
//
// Arabic first, with English. Short plain lines for a glance; Latin digits. Counts, minutes and states only: no name, no phone,
// no address, no number of an invoice or an order, no amount, no text of a conversation. The wrist never says more than the Lock Screen card.

struct AdminWatchText: Equatable {
    let arabic: Bool

    static var current: AdminWatchText { AdminWatchText(arabic: WatchKitWords.isArabic()) }

    var appName: String { arabic ? "إدارة التراث" : "Alturath Admin" }

    /// The kit's shared lines (the clock, «آخر تحديث», «ينتظرك: 8», «على الآيفون فقط»); the seven states are the app's own below.
    var kit: WatchKitWords {
        WatchKitWords(arabic: arabic, appName: appName, nothingToday: allClear, nothingShort: allClearShort, dayDone: allClear, holiday: allClear)
    }

    // MARK: States (the kit's seven, in the app's nouns)

    var waiting: String { arabic ? "افتح إدارة التراث على الآيفون" : "Open Alturath Admin on your iPhone" }
    var waitingDetail: String { arabic ? "تصل الأرقام إلى الساعة بعد أول فتح." : "The numbers come over after you open it once." }
    var signedOut: String { arabic ? "سجّل الدخول من تطبيق الآيفون" : "Sign in on the iPhone app" }
    var stale: String { arabic ? "لم تصل أرقام اليوم بعد" : "Today's numbers haven't arrived" }
    var staleDetail: String { arabic ? "افتح إدارة التراث على الآيفون لتصل." : "Open Alturath Admin on your iPhone to bring them over." }
    var openOnPhone: String { arabic ? "افتح إدارة التراث على الآيفون" : "Open Alturath Admin on your iPhone" }
    var openOnPhoneDetail: String { arabic ? "هذا الدور يُتابَع من الآيفون." : "This role is followed on the iPhone." }
    var openPhoneShort: String { kit.openPhoneShort }
    var openToRefresh: String { arabic ? "افتح التطبيق على الآيفون للتحديث" : "Open the app on your iPhone to refresh" }
    var handoff: String { kit.openOnPhone }

    func lastUpdate(_ when: String) -> String { kit.lastUpdate(when) }

    func lines(title: String, detail: String? = nil, footnote: String? = nil) -> WatchKitWords.Lines {
        WatchKitWords.Lines(title: title, detail: detail, footnote: footnote)
    }

    // MARK: The queues

    var nowTitle: String { arabic ? "الآن" : "Now" }
    var todayTitle: String { arabic ? "اليوم" : "Today" }
    var allClear: String { arabic ? "لا شيء بانتظارك" : "Nothing needs you" }
    var allClearShort: String { arabic ? "لا شيء" : "All clear" }
    var ordersLabel: String { arabic ? "طلبات تنتظر" : "Orders waiting" }
    var chatsLabel: String { arabic ? "محادثات تنتظر" : "Chats waiting" }
    var lateLabel: String { arabic ? "متأخرة" : "Late" }
    func ordersLine(_ n: Int) -> String { arabic ? "طلبات تنتظر: \(WatchWaiting.shown(n))" : "\(WatchWaiting.shown(n)) orders waiting" }
    func chatsLine(_ n: Int) -> String { arabic ? "محادثات تنتظر: \(WatchWaiting.shown(n))" : "\(WatchWaiting.shown(n)) chats waiting" }
    func lateLine(_ n: Int) -> String { arabic ? "متأخرة: \(WatchWaiting.shown(n))" : "\(WatchWaiting.shown(n)) late" }
    /// «طلبات 5 · محادثات 3» / "Orders 5 · Chats 3": the second line of a face.
    func split(orders: Int, chats: Int?) -> String {
        let o = arabic ? "طلبات \(WatchWaiting.shown(orders))" : "Orders \(WatchWaiting.shown(orders))"
        guard let chats else { return o }
        let c = arabic ? "محادثات \(WatchWaiting.shown(chats))" : "Chats \(WatchWaiting.shown(chats))"
        return "\(o) · \(c)"
    }
    func waitingCount(_ n: Int) -> String { kit.waitingCount(n) }
    /// «أقدم انتظار منذ 12 دقيقة» / "Oldest has waited 12 minutes".
    func oldestWait(_ seconds: TimeInterval) -> String {
        arabic ? "أقدم انتظار منذ \(kit.duration(seconds))" : "Oldest has waited \(kit.duration(seconds))"
    }
    /// «المتأخر بعد 30 دقيقة» / "Late after 30 minutes": the person's own setting, so the number on the wrist is not a mystery.
    func lateRule(_ minutes: Int) -> String {
        arabic ? "المتأخر بعد \(kit.duration(Double(minutes) * 60))" : "Late after \(kit.duration(Double(minutes) * 60))"
    }

    // MARK: The WhatsApp link (an alert, not a queue)

    var bridgeTitle: String { arabic ? "واتساب يحتاج ربطًا" : "WhatsApp needs linking" }
    var bridgeShort: String { arabic ? "اربط واتساب" : "Link WhatsApp" }
    var bridgeDetail: String { arabic ? "البوت لا يردّ حتى تمسح الرمز على الآيفون." : "The bot stays silent until you scan the code on the iPhone." }

    // MARK: Today

    func ordersToday(_ n: Int) -> String { arabic ? "طلبات اليوم: \(n)" : "Orders today: \(n)" }
    func sameDayLastWeek(_ n: Int) -> String { arabic ? "نفس اليوم الأسبوع الماضي: \(n)" : "Same day last week: \(n)" }
    var noOrdersToday: String { arabic ? "لا طلبات اليوم بعد" : "No orders yet today" }

    // MARK: Widget gallery and the Action button

    var faceName: String { arabic ? "ما ينتظر" : "Waiting" }
    var faceDescription: String { arabic ? "عدد الطلبات والمحادثات التي تنتظرك الآن." : "How many orders and chats are waiting for you now." }
    var stackName: String { arabic ? "الآن" : "Now" }
    var stackDescription: String { arabic ? "بطاقة ترتفع في المجموعة الذكية حين ينتظرك شيء أو يتأخر طلب." : "A card the Smart Stack raises when something waits or an order runs late." }
    var actionTitle: String { arabic ? "افتح «الآن»" : "Open Now" }
    var actionShort: String { arabic ? "افتح «الآن»" : "Open Now" }

    // MARK: Spoken labels (the faces and the app say the same short thing)

    func spoken(_ parts: [String]) -> String { parts.filter { !$0.isEmpty }.joined(separator: arabic ? "، " : ", ") }
}
