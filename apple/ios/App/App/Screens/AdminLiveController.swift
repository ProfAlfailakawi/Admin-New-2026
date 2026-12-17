import Foundation
import Security
import UIKit
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Starts, updates and ends the admin's Live Activity while the app is open; while it sleeps the server does the same
/// (push-to-start on iOS 17.2+, then the card's own push token: src/lib/adminLiveService.ts). Tokens, retries, launch
/// cleanup and swipes are LiveActivityKit's. It shows only while site orders wait for payment or WhatsApp conversations
/// need a person, and carries counts and a waiting time: no name, number or amount. No audio, no speech.
@MainActor
final class AdminLive {
    static let shared = AdminLive()
    /// The queues only refresh when the app loads them or the server pushes; past this the card says it may be old.
    private static let staleAfter: TimeInterval = 45 * 60
    private static let lingerAfterClear: TimeInterval = 5 * 60
    /// The server forgets a phone that has not enrolled again for 30 days.
    private static let enrollAgainAfter: TimeInterval = 7 * 24 * 3600
    /// A page that is only reloading says «nobody» for a moment; a real sign-out keeps saying it.
    private static let signOutGrace: UInt64 = 8 * 1_000_000_000
    private enum Key {
        static let account = "alturath.live.account"
        static let enrolledAt = "alturath.live.enrolledAt"
        static let dismissed = "alturath.live.dismissedTotal"
        static let total = "alturath.live.total"
        /// The build that enrolled this phone knew the moments (bridge, hide): the server sends them only then.
        static let moments = "alturath.live.enrolledMoments"
        /// A kind whose third hidden event is waiting for its one question.
        static let askStop = "alturath.live.askStop"
    }
    /// What the charter remembers on this phone: hidden events, switches, counters (UserDefaults.standard, no App Group).
    private let calm = LiveCalmStore(prefix: "alturath.live")
    private var defaults: UserDefaults { .standard }
    private var hostBox: AnyObject?
    private var enrolling = false
    private var signOut: Task<Void, Never>?
    private let transport = LiveTransport(baseURL: AdminConfig.baseURL)

    #if canImport(ActivityKit)
    @available(iOS 16.2, *)
    private var host: AdminLiveHost {
        if let h = hostBox as? AdminLiveHost { return h }
        let h = AdminLiveHost(transport: transport)
        hostBox = h
        return h
    }
    #endif

    /// From `didFinishLaunching` (also a background launch): cleans up after a forced quit, receives the tokens of cards
    /// the server started, and sends again what a lost connection kept back.
    func start() {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        host.kit.start()
        // These cards have no sound and no page control for it: a mute or quiet window kept from the earlier page goes, here
        // and at the server (it lowers the priority of its pushes).
        var kept = currentSettings
        if !kept.mutedAlerts.isEmpty || kept.quiet.enabled {
            kept.mutedAlerts = []
            kept.quiet = LiveQuietHours()
            calm.save(kept, "settings")
            pushPrefs()
        }
        // Switched off stays off: nothing of an earlier run stays up, and no push-to-start token is left at the server.
        if currentSettings.allOff { host.kit.endAll(); host.kit.removeStartRegistration() }
        #if DEBUG
        startDemo()
        #endif
        #endif
    }

    /// A fresh reading of the signed-in person's queues. `since` is the oldest unpaid order, `today` the day's orders.
    func sync(pending: Int, support: Int?, role: String?, since: Date?, today: Int?, account: String?) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        signOut?.cancel(); signOut = nil
        // The sample account of «جرّب النسخة التجريبية»: no card, no enrolment.
        guard let account, !account.isEmpty, account != "demo" else { return }
        // Another person: nothing of the last one stays.
        if let known = defaults.string(forKey: Key.account), known != account { tearDown() }
        let kit = host.kit
        guard kit.enabled else { kit.endAll(); return }
        enroll(account: account)

        let current = kit.activities.first { $0.attributes.identity.role == role && $0.activityState == .active }
        // The inbox not read yet: keep what the card (or the server) already says about it.
        let inbox = support ?? current?.content.state.support
        // The server knows when each conversation began waiting; the app only knows the orders.
        var oldest = since
        if (inbox ?? 0) > 0, let carried = current?.content.state.since, current?.content.state.moment != AdminLiveMoment.bridge {
            oldest = oldest.map { min($0, carried) } ?? carried
        }
        let queue = AdminLiveBuild.plan(pending: pending, support: inbox, role: role, since: oldest, today: today)

        let swipe = AdminLiveDismissal.decide(total: queue?.total, dismissedAt: defaults.object(forKey: Key.dismissed) as? Int)
        defaults.set(swipe.keep, forKey: Key.dismissed)
        defaults.set(queue?.total ?? 0, forKey: Key.total)

        // The charter's priority, the person's hides and switches: one card, or none. The link moment comes from the server's card.
        let settings = calm.load("settings", default: LiveCalmSettings())
        let hideMemory = calm.load("hide", default: LiveHideMemory())
        let state = AdminLiveBuild.resolve(queue: swipe.show ? queue : nil, carried: current?.content.state, role: role,
                                           hide: hideMemory, settings: settings)

        let plan = LiveReconcile.plan(kit.cards(), desired: state != nil ? role : nil)
        for id in plan.forget { kit.unregister(id) }
        for id in plan.end {
            let card = kit.activity(id)
            // Nothing waits: the card says so for five minutes. Hidden, switched off, or the link: it goes at once.
            let nothingWaits = queue == nil && card?.attributes.identity.role == role && settings.cardAllowed(kind: AdminLiveMoment.queue)
                && card?.content.state.moment != AdminLiveMoment.bridge
            let final = nothingWaits ? AdminLiveBuild.clear(role: role) : nil
            kit.end(card, final: final, linger: final == nil ? 0 : Self.lingerAfterClear)
        }
        if let state, let role {
            let urgent = state.moment == AdminLiveMoment.bridge || (state.support ?? 0) > 0 || state.level == 2
            let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(Self.staleAfter), relevanceScore: urgent ? 100 : 50)
            if let card = kit.activity(plan.keep) { kit.update(card, content: content) }
            else { kit.request(AdminLiveAttributes(identity: AdminLiveIdentity(role: role)), content: content) }
        }
        presentPendingQuestion()
        #endif
    }

    /// Signed out: nothing of the last person stays on the Lock Screen or at the server.
    func forget() {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *), signOut == nil,
              defaults.string(forKey: Key.account) != nil || !host.kit.activities.isEmpty else { return }
        signOut = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.signOutGrace)
            guard let self, !Task.isCancelled, AdminNative.shared.role == nil else { return }
            // A page still loading says nobody too: only its own «signed out» counts.
            if await Self.pageSaysSignedOut(), !Task.isCancelled { self.tearDown() }
            self.signOut = nil
        }
        #endif
    }

    private static func pageSaysSignedOut() async -> Bool {
        guard let webView = ShellModel.shared.bridge.webView else { return false }
        let answer = try? await webView.callAsyncJavaScript("return window.__nativeSignedOut === true;", arguments: [:], in: nil, contentWorld: .page)
        return (answer as? Bool) == true
    }

    /// «استلمت المحادثة»: the server gives this manager the conversation that has waited longest, then updates the card.
    /// Works in a background launch: the phone's own key signs it in, not the page.
    func claim() async {
        guard defaults.string(forKey: Key.account) != nil, let device = AdminLiveDevice.read() else { return }
        _ = await transport.post("/api/admin-live/claim", AdminLiveBodies.device(id: device.id, key: device.key))
    }

    // MARK: «إخفاء» and the person's switches (charter rules 6, 7 and 12)

    /// The Lock Screen button (`HideAdminCardIntent`, run in this process). Hides ONE event: the card goes now, the same event
    /// is not shown again, and the third hidden event of a kind asks once whether to stop that kind. It touches no order,
    /// message or payment.
    func hide(moment: String, event: String) async {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *), AdminLiveMoment.kinds.contains(moment) else { return }
        let now = Date()
        let isLink = moment == AdminLiveMoment.bridge
        // The queue's event is «now» (the swipe rule keeps it away until more waits); the link's is the server's own id.
        let eventKey = isLink ? "\(moment)-\(event)" : "\(moment)-\(Int(now.timeIntervalSince1970))"
        var memory = calm.load("hide", default: LiveHideMemory())
        let outcome = (isLink && event.isEmpty) ? LiveHideOutcome.ignored : memory.hide(eventKey: eventKey, kind: moment, now: now)
        calm.save(memory, "hide")
        var metrics = calm.load("metrics", default: LiveMetrics())
        metrics.record(.hidden, kind: moment, allowed: AdminLiveMoment.kinds)
        calm.save(metrics, "metrics")
        if case .askToStop(let kind) = outcome { defaults.set(kind, forKey: Key.askStop) }
        if !isLink { swiped() }
        let kit = host.kit
        var waiting: [Activity<AdminLiveAttributes>] = []
        for card in kit.activities where card.activityState == .active && card.content.state.kind == moment {
            let s = card.content.state
            if isLink, s.total > 0, var queue = AdminLiveBuild.plan(pending: s.pending, support: s.support, role: card.attributes.identity.role, today: s.today) {
                // The queues behind the link stay on the card; the server sends their real age with its next push.
                queue.others = nil
                kit.update(card, content: ActivityContent(state: queue, staleDate: Date().addingTimeInterval(Self.staleAfter), relevanceScore: 100))
            } else {
                kit.end(card)
                waiting.append(card)
            }
        }
        // A button run in the background must not return before the card is really gone.
        for _ in 0..<30 where waiting.contains(where: { $0.activityState == .active }) { try? await Task.sleep(nanoseconds: 50_000_000) }
        if isLink, !event.isEmpty, let device = enrolledDevice {
            await kit.outbox.enqueue("/api/admin-live/prefs", AdminLiveBodies.prefs(id: device.id, key: device.key, hide: "\(moment):\(event)"))
            await kit.outbox.flush()
        }
        #endif
    }

    /// The settings page saved a change: keep it, tell the server (it decides the one sound and what it starts), and let go of
    /// a card that is now switched off. Switching a kind back on forgets «stopped» for it.
    func applySettings(_ settings: LiveCalmSettings) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        var memory = calm.load("hide", default: LiveHideMemory())
        for kind in AdminLiveMoment.kinds where settings.cardAllowed(kind: kind) && memory.stopped.contains(kind) { memory.resume(kind: kind) }
        calm.save(memory, "hide")
        calm.save(settings, "settings")
        pushPrefs()
        let kit = host.kit
        if settings.allOff {
            // Off means off: every card goes (lingering ones too) and the server may not start another here.
            kit.endAll()
            kit.removeStartRegistration()
        } else {
            for card in kit.activities where card.activityState == .active && !settings.cardAllowed(kind: card.content.state.kind) { kit.end(card) }
            kit.refreshStartRegistration()
        }
        #endif
    }

    var currentSettings: LiveCalmSettings { calm.load("settings", default: LiveCalmSettings()) }

    /// The switches the server needs: which cards are off. Nothing here makes a sound and the page offers no mute or quiet hours,
    /// so both are always sent empty, which clears what an earlier build stored.
    private func pushPrefs() {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *), let device = enrolledDevice else { return }
        let s = calm.load("settings", default: LiveCalmSettings())
        let body = AdminLiveBodies.prefs(id: device.id, key: device.key, off: AdminLiveBuild.serverOff(s), muted: [], quiet: LiveQuietHours(),
                                         tzMinutes: TimeZone.current.secondsFromGMT() / 60)
        let kit = host.kit
        Task { await kit.outbox.enqueue("/api/admin-live/prefs", body); await kit.outbox.flush() }
        #endif
    }

    /// The one question after the third hidden event of a kind, asked the next time the app is open. Never twice for a kind.
    private func presentPendingQuestion() {
        guard let kind = defaults.string(forKey: Key.askStop), UIApplication.shared.applicationState == .active,
              let top = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first?.rootViewController else { return }
        defaults.removeObject(forKey: Key.askStop)
        var presenter = top
        while let next = presenter.presentedViewController { presenter = next }
        let what = kind == AdminLiveMoment.bridge ? "بطاقة «واتساب يحتاج ربطًا»" : "بطاقة «ما ينتظر»"
        let alert = UIAlertController(title: "أخفيت \(what) 3 مرات", message: "هل تريد إيقاف هذه البطاقة؟ تستطيع إعادتها من «المزيد ‹ شاشة القفل».", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "أوقفها", style: .destructive) { [weak self] _ in self?.answerStop(kind: kind, stop: true) })
        alert.addAction(UIAlertAction(title: "أبقِها", style: .cancel) { [weak self] _ in self?.answerStop(kind: kind, stop: false) })
        presenter.present(alert, animated: true)
    }

    private func answerStop(kind: String, stop: Bool) {
        var memory = calm.load("hide", default: LiveHideMemory())
        memory.answerStop(kind: kind, stop: stop)
        calm.save(memory, "hide")
        guard stop else { return }
        var settings = calm.load("settings", default: LiveCalmSettings())
        settings.setCard(kind, on: false)
        applySettings(settings)
    }

    // MARK: Enrolment

    /// Once per account (and weekly): the signed-in page vouches for this phone's key.
    private func enroll(account: String) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        // A phone enrolled by a build that did not know the moments enrols once more, so the server may send them to it.
        let fresh = defaults.string(forKey: Key.account) == account && defaults.bool(forKey: Key.moments)
            && Date().timeIntervalSince1970 - defaults.double(forKey: Key.enrolledAt) < Self.enrollAgainAfter
        guard !fresh else { host.kit.refreshStartRegistration(); return }
        guard !enrolling, let device = AdminLiveDevice.readOrCreate() else { return }
        enrolling = true
        Task {
            defer { enrolling = false }
            do {
                try await AdminNative.shared.api.sendIgnoringBody("POST", "/api/admin-live/enroll",
                                                                  json: AdminLiveBodies.enroll(id: device.id, key: device.key))
            } catch {
                NSLog("[AdminLive] enroll failed: %@", String(describing: error))
                return
            }
            defaults.set(account, forKey: Key.account)
            defaults.set(Date().timeIntervalSince1970, forKey: Key.enrolledAt)
            defaults.set(true, forKey: Key.moments)
            pushPrefs()
            // What could not be registered before the server knew this phone.
            host.kit.refreshStartRegistration()
            for card in host.kit.activities where card.activityState == .active { host.kit.update(card, content: card.content) }
        }
        #endif
    }

    private func tearDown() {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        let kit = host.kit
        kit.endAll()
        kit.removeStartRegistration()
        if let device = AdminLiveDevice.read() {
            let body = AdminLiveBodies.device(id: device.id, key: device.key)
            Task { await kit.outbox.enqueue("/api/admin-live/unenroll", body); await kit.outbox.flush() }
        }
        // The next person gets a new phone identity.
        AdminLiveDevice.delete()
        for key in [Key.account, Key.enrolledAt, Key.dismissed, Key.total, Key.moments, Key.askStop] { defaults.removeObject(forKey: key) }
        // The hides, switches and counters belong to the person, not to the phone.
        for name in ["hide", "settings", "metrics"] { calm.remove(name) }
        #endif
    }

    fileprivate var enrolledDevice: (id: String, key: String)? {
        defaults.string(forKey: Key.account) == nil ? nil : AdminLiveDevice.read()
    }

    fileprivate func swiped() { defaults.set(defaults.integer(forKey: Key.total), forKey: Key.dismissed) }

    #if DEBUG && canImport(ActivityKit)
    /// Simulator screenshots only (`-LiveDemo queue|clear [-LiveDemoStale YES]`): a local card with made-up values, no
    /// push token, no server. Compiled out of release builds.
    @available(iOS 16.2, *)
    private func startDemo() {
        guard let stage = defaults.string(forKey: "LiveDemo") else { return }
        let state = stage == "clear" ? AdminLiveBuild.clear(role: "admin")!
            : AdminLiveBuild.plan(pending: 3, support: 1, role: "admin", since: Date().addingTimeInterval(-14 * 60), today: 7)!
        let stale = Date().addingTimeInterval(defaults.bool(forKey: "LiveDemoStale") ? 2 : Self.staleAfter)
        let kit = host.kit
        Task {
            for a in kit.activities { await a.end(nil, dismissalPolicy: .immediate) }
            do {
                _ = try Activity.request(attributes: AdminLiveAttributes(identity: AdminLiveIdentity(role: "admin")),
                                         content: ActivityContent(state: state, staleDate: stale), pushType: nil)
            } catch { NSLog("[AdminLive] demo failed: %@", String(describing: error)) }
        }
    }
    #endif
}

/// This phone's random id and key, in the keychain, readable after the first unlock (a push can wake the app).
enum AdminLiveDevice {
    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "alturath.live.device", kSecAttrAccount as String: "device"]
    }

    static func read() -> (id: String, key: String)? {
        var q = query
        q[kSecReturnData as String] = true
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        let parts = String(decoding: data, as: UTF8.self).split(separator: "|").map(String.init)
        return parts.count == 2 ? (parts[0], parts[1]) : nil
    }

    static func readOrCreate() -> (id: String, key: String)? {
        if let existing = read() { return existing }
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
        let id = UUID().uuidString, key = liveHex(Data(bytes))
        var item = query
        item[kSecValueData as String] = Data("\(id)|\(key)".utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { return nil }
        return (id, key)
    }

    static func delete() { SecItemDelete(query as CFDictionary) }
}

#if canImport(ActivityKit)
/// This app's side of LiveActivityKit.
@available(iOS 16.2, *)
@MainActor
final class AdminLiveHost: LiveHost {
    typealias Attributes = AdminLiveAttributes
    private let transport: LiveTransport

    init(transport: LiveTransport) { self.transport = transport }

    private(set) lazy var kit = LiveCoordinator(
        host: self,
        paths: LivePaths(register: "/api/admin-live/register", unregister: "/api/admin-live/unregister",
                         registerStart: "/api/admin-live/start-token", removeStart: "/api/admin-live/start-token/remove",
                         prefix: "alturath.live"),
        transport: transport)

    func liveKey(_ attributes: AdminLiveAttributes) -> String { attributes.identity.role }

    func registration(_ activity: Activity<AdminLiveAttributes>, token: String) -> [String: String]? {
        // A card the server started just before its kind was switched off: it goes, and its token is not registered.
        guard AdminLive.shared.currentSettings.cardAllowed(kind: activity.content.state.kind) else {
            Task { @MainActor in self.kit.end(activity) }
            return nil
        }
        return AdminLive.shared.enrolledDevice.map { AdminLiveBodies.card(id: $0.id, key: $0.key, activityID: activity.id, token: token) }
    }

    func startRegistration(token: String) -> [String: String]? {
        guard !AdminLive.shared.currentSettings.allOff else { return nil }
        return AdminLive.shared.enrolledDevice.map { AdminLiveBodies.start(id: $0.id, key: $0.key, token: token) }
    }

    func dismissedByPerson(key: String) { AdminLive.shared.swiped() }
}
#endif
