import SwiftUI
import WatchConnectivity
import WatchKit
import WidgetKit

// MARK: - What arrives from the iPhone, and the taps it may cause
//
// The kit's `WatchReceiver` taps lightly whenever a changed reading arrives while the app is on screen. The admin's counts change by the
// minute, so this app takes the same three paths (application context, complication transfer, an answer to its own request) with the kit's own
// `WatchKitInbox` (the newest wins) and `WatchVault`, and decides its taps itself: `AdminWristHaptics`, through the kit's single function
// `WatchKitHaptic.fire`. A tap that arrives while the app is not on screen waits a few minutes for the person's wrist, then is dropped:
// a tap while the app is suspended is best effort, reliable only while the app is on screen.

@MainActor
final class AdminWatchInbox: NSObject, ObservableObject {
    static let shared = AdminWatchInbox()

    @Published private(set) var snapshot: WatchSnapshot?
    private var lastAsked: Date = .distantPast
    private var waiting: (tap: AdminWristTap, until: Date)?
    private var timer: Task<Void, Never>?

    private override init() {
        snapshot = WatchVault.read()
        super.init()
        #if DEBUG
        // `-AdminWatchRole admin|partner|signedout|waiting`: a demo reading for reviewing the screens on a simulator.
        let key = UserDefaults.standard.string(forKey: "AdminWatchRole")
        if key == "signedout" {
            snapshot = WatchSnapshot.outgoing(reading: nil, forgotten: true, at: Date(), zone: AdminWristReading.kuwait)
        } else if key == "waiting" {
            snapshot = nil
        } else if let raw = key, let role = AdminWristRole(rawValue: raw) {
            var readAt = Date()
            let ago = UserDefaults.standard.integer(forKey: "AdminWatchAgeMinutes")
            if ago > 0 { readAt = readAt.addingTimeInterval(-Double(ago) * 60) }
            var reading = AdminWristReading.sample(role, now: Date())
            if UserDefaults.standard.bool(forKey: "AdminWatchBridge"), role == .admin { reading.bridge = "demo" }
            snapshot = AdminWristWire.snapshot(reading, readAt: readAt, sentAt: Date(), zone: AdminWristReading.kuwait)
        }
        #endif
    }

    private var session: WCSession? { WCSession.isSupported() ? WCSession.default : nil }

    func activate() {
        guard let s = session, s.delegate == nil else { return }
        s.delegate = self
        s.activate()
    }

    /// The app is on screen: ask the iPhone for its reading (at most once a minute). The answer is the iPhone's stored reading.
    func ask() {
        guard let s = session, s.activationState == .activated, s.isReachable, Date().timeIntervalSince(lastAsked) > 60 else { return }
        lastAsked = Date()
        s.sendMessage([WatchSnapshot.requestKey: 1], replyHandler: { reply in
            AdminWatchInbox.receive(reply)
        }, errorHandler: { error in
            NSLog("[Watch] no answer from the iPhone: %@", String(describing: error))
        })
    }

    /// The system woke the app for data from the iPhone: stay until all of it has arrived (ten seconds at most).
    func drain() async {
        activate()
        guard let s = session else { return }
        var tries = 0
        while tries < 50, s.activationState != .activated || s.hasContentPending {
            try? await Task.sleep(nanoseconds: 200_000_000)
            tries += 1
        }
    }

    // MARK: Arrival

    nonisolated static func absorb(_ new: WatchSnapshot) -> (kept: Bool, before: WatchSnapshot?) {
        let r = WatchKitInbox.absorb(new, into: WatchVault.shared)
        if r.kept, r.changed {
            WidgetCenter.shared.reloadAllTimelines()
            for kind in WatchKitConfig.relevanceKinds { WidgetCenter.shared.invalidateRelevance(ofKind: kind) }
        }
        return (r.kept, r.before)
    }

    nonisolated static func receive(_ payload: [String: Any]) {
        guard let new = WatchSnapshot.from(payload: payload) else { return }
        let result = absorb(new)
        guard result.kept else { return }
        Task { @MainActor in AdminWatchInbox.shared.show(new, before: result.before) }
    }

    private func show(_ new: WatchSnapshot, before: WatchSnapshot?) {
        snapshot = new
        if let tap = AdminWristHaptics.onArrival(before: before, after: new, now: Date()) { deliver(tap) }
        evaluate()
    }

    // MARK: The taps

    private func deliver(_ tap: AdminWristTap) {
        if WKApplication.shared().applicationState == .active {
            play(tap)
        } else {
            // Not on the person's wrist right now: held for a few minutes only; a moment that passed is not tapped later.
            waiting = (tap, Date().addingTimeInterval(tap.kind == .call ? AdminWristHaptics.callFreshness : AdminWristHaptics.reminderFreshness))
        }
    }

    private func play(_ tap: AdminWristTap) {
        WatchKitHaptic.fire(tap.kind, eventID: tap.eventID, zone: snapshot?.timeZone ?? AdminWristReading.kuwait)
    }

    /// The app came to the front: a held tap (if still fresh), an order that just turned late, and the next wake-up.
    func becameActive() {
        if let held = waiting {
            waiting = nil
            if Date() <= held.until { play(held.tap) }
        }
        ask()
        evaluate()
    }

    /// The late-order reminder: now if one is due, and a wake-up for the next while the app stays on screen.
    func evaluate() {
        timer?.cancel()
        timer = nil
        guard let s = snapshot else { return }
        let now = Date()
        if WKApplication.shared().applicationState == .active, let tap = AdminWristHaptics.due(s, now: now) { play(tap) }
        guard let next = AdminWristHaptics.nextDue(s, after: now) else { return }
        timer = Task { [weak self] in
            let wait = next.timeIntervalSinceNow
            if wait > 0 { try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) }
            guard !Task.isCancelled else { return }
            // A moment after the limit, so the order is on the late side of it.
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            self?.evaluate()
        }
    }
}

extension AdminWatchInbox: WCSessionDelegate {
    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        guard activationState == .activated else { return }
        AdminWatchInbox.receive(session.receivedApplicationContext)
        Task { @MainActor in
            if WKApplication.shared().applicationState == .active { AdminWatchInbox.shared.ask() }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        AdminWatchInbox.receive(applicationContext)
    }

    /// Complication transfers arrive here.
    nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
        AdminWatchInbox.receive(userInfo)
    }
}
