import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

// MARK: - The Apple Watch: the same readings the widgets and the Live Activity already have
//
// What crosses: a `WatchSnapshot` built from what the page published (counts, the moments orders began to wait, the person's own limit for
// «late»; no name, no phone, no address, no number, no amount, no conversation text, no cookie, no token). The sending itself (the three
// paths, the sixty-item cap, the quarter-hour rule) is the shared kit's `WatchKitPhoneLink`; this file only decides what the admin app says.
// It reads the Live Activity's state (the card the server keeps for the WhatsApp link) and changes nothing there.
// No call to the server is made for the wrist. See apple/watch/README.md.

@MainActor
final class AdminWatchLink: NSObject {
    static let shared = AdminWatchLink()

    private static let readingKey = "alturath.watch.reading"
    /// Set only by `signedOut()`, cleared by the next reading.
    private static let forgottenKey = "alturath.watch.forgotten"

    private struct Stored: Codable {
        var reading: AdminWristReading
        var readAt: Date
    }

    private var stored: Stored?
    /// What the Live Activity's server card says about the WhatsApp link (an opaque tag), and the inbox count: kept apart from the orders
    /// reading because they arrive on their own.
    private var support: Int?
    private var bridgeTag: String?
    private var watching = false
    private var signOut: Task<Void, Never>?
    private static let signOutGrace: UInt64 = 8 * 1_000_000_000

    private override init() {
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .secondsSince1970
        stored = UserDefaults.standard.data(forKey: Self.readingKey).flatMap { try? dec.decode(Stored.self, from: $0) }
        super.init()
        WatchKitPhoneLink.shared.source = { [unowned self] now in self.snapshot(at: now) }
    }

    /// At launch, before anything else: the app may have been started in the background only to answer the watch.
    func activate() {
        WatchKitPhoneLink.shared.activate()
        watchSetting()
        watchBridge()
    }

    // MARK: Inputs

    /// The page published a fresh reading of the person's orders (`now` is when its answer arrived, so the wrist is never made to look fresher).
    func reading(_ s: AdminSnapshot, role: AdminRole, now: Date) {
        signOut?.cancel(); signOut = nil
        guard let r = AdminWristReading.make(from: s, role: role, support: support, bridge: bridgeTag,
                                             lateAfter: AdminWristReading.lateAfter(), now: now) else { return }
        UserDefaults.standard.removeObject(forKey: Self.forgottenKey)
        stored = Stored(reading: r, readAt: now)
        save()
        WatchKitPhoneLink.shared.schedulePush()
    }

    /// The WhatsApp inbox count (admin only): the Live Activity's own number, the conversations that need a person.
    func inbox(onCard: Int) {
        support = max(onCard, 0)
        guard var s = stored else { return }
        guard s.reading.role == .admin, s.reading.queue?.support != support else { return }
        s.reading.queue?.support = support
        stored = s
        save()
        WatchKitPhoneLink.shared.schedulePush()
    }

    /// Signed out, or another account: nothing of the last person stays on the watch either. A page that is only reloading says «nobody»
    /// for a moment (the Lock Screen card waits for the same reason), so the wrist waits a few seconds and a fresh reading cancels it.
    func signedOut() {
        signOut?.cancel()
        signOut = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.signOutGrace)
            guard let self, !Task.isCancelled, AdminNative.shared.role == nil else { return }
            self.forgetNow()
            self.signOut = nil
        }
    }

    private func forgetNow() {
        stored = nil
        support = nil
        bridgeTag = nil
        UserDefaults.standard.removeObject(forKey: Self.readingKey)
        UserDefaults.standard.set(true, forKey: Self.forgottenKey)
        WatchKitPhoneLink.shared.schedulePush()
    }

    private func save() {
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .secondsSince1970
        if let s = stored, let data = try? enc.encode(s) { UserDefaults.standard.set(data, forKey: Self.readingKey) }
    }

    /// The snapshot for `now`, or nil when there is nothing to say (no reading yet and the account was not forgotten).
    func snapshot(at now: Date) -> WatchSnapshot? {
        let zone = AdminWristReading.kuwait
        let reading = stored.map { AdminWristWire.snapshot($0.reading, readAt: $0.readAt, sentAt: now, zone: zone) }
        return WatchSnapshot.outgoing(reading: reading, forgotten: UserDefaults.standard.bool(forKey: Self.forgottenKey), at: now, zone: zone)
    }

    // MARK: The person's limit for «late»

    /// A change of the limit in Settings goes to the wrist at once (the numbers themselves do not change: the wrist applies the limit).
    private func watchSetting() {
        guard !watching else { return }
        watching = true
        NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.limitMayHaveChanged() }
        }
    }

    private func limitMayHaveChanged() {
        let limit = AdminWristReading.lateAfter()
        guard var s = stored, s.reading.queue?.lateAfter != limit else { return }
        s.reading.queue?.lateAfter = limit
        stored = s
        save()
        WatchKitPhoneLink.shared.schedulePush()
    }

    // MARK: The WhatsApp link (read from the Live Activity's state; nothing there is changed)

    /// The Live Activity's card carries the link moment when the server says the bot needs scanning again (admin only). Following its
    /// updates costs nothing: the activity delivers them while the app runs. Best effort: while the app is suspended the wrist learns of it
    /// at the next reading.
    private func watchBridge() {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        Task { @MainActor [weak self] in
            for activity in Activity<AdminLiveAttributes>.activities { self?.follow(activity) }
            for await activity in Activity<AdminLiveAttributes>.activityUpdates { self?.follow(activity) }
        }
        #endif
    }

    #if canImport(ActivityKit)
    @available(iOS 16.2, *)
    private func follow(_ activity: Activity<AdminLiveAttributes>) {
        refreshBridge(replacing: activity.id, with: activity.content.state)
        Task { @MainActor [weak self] in
            for await content in activity.contentUpdates { self?.refreshBridge(replacing: activity.id, with: content.state) }
            // The card ended: the link moment is no longer shown by it.
            self?.refreshBridge(replacing: activity.id, with: nil)
        }
    }

    /// The link moment is on when any running card carries it; `replacing` is the card that just changed, with what it says now.
    @available(iOS 16.2, *)
    private func refreshBridge(replacing id: String, with state: AdminLiveState?) {
        var states: [AdminLiveState] = Activity<AdminLiveAttributes>.activities
            .filter { $0.id != id && $0.activityState == .active }.map { $0.content.state }
        if let state { states.append(state) }
        apply(bridge: AdminWristReading.linkTag(in: states))
    }
    #endif

    private func apply(bridge tag: String?) {
        guard tag != bridgeTag else { return }
        bridgeTag = tag
        guard var s = stored, s.reading.role == .admin else { return }
        s.reading.bridge = tag
        stored = s
        save()
        WatchKitPhoneLink.shared.schedulePush()
    }
}
