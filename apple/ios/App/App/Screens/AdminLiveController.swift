import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Starts, updates and ends the admin's Live Activity. The app does it whenever it reads the queues; while it sleeps the server
/// does it from the alerts it already sends (push-to-start on iOS 17.2+, then the card's own push token: src/lib/adminLivePush.ts).
/// It starts only while site orders wait for payment or WhatsApp conversations need a person, and ends when both queues are empty.
/// It carries two counts and nothing else: no name, number or amount. No audio, no speech. No App Group.
@MainActor
final class AdminLive {
    static let shared = AdminLive()
    /// The queues only refresh when the app loads them; past this the system marks the activity as possibly out of date.
    private static let staleAfter: TimeInterval = 45 * 60
    private static let lingerAfterClear: TimeInterval = 5 * 60
    private var watchedIDs: Set<String> = []

    func sync(pending: Int, support: Int?, role: String?) {
        if let role, role == "admin" || role == "partner" { reading = AdminLivePushReport.Reading(role: role, pending: max(0, pending), support: support.map { max(0, $0) }) }
        flushReports()
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        for gone in Activity<AdminLiveAttributes>.activities where gone.activityState != .active {
            Task { await gone.end(nil, dismissalPolicy: .immediate) }
        }
        let running = Activity<AdminLiveAttributes>.activities.filter { $0.activityState == .active }
        guard ActivityAuthorizationInfo().areActivitiesEnabled, let role else {
            for a in running { end(a, final: nil) }
            return
        }
        // Another role than the running one is another person: start over.
        for other in running where other.attributes.identity.role != role { end(other, final: nil) }
        let same = running.filter { $0.attributes.identity.role == role }
        guard let state = AdminLiveBuild.plan(pending: pending, support: support, role: role) else {
            for a in same { end(a, final: AdminLiveBuild.clear(role: role)) }
            return
        }
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(Self.staleAfter))
        if let current = same.first {
            for extra in same.dropFirst() { end(extra, final: nil) }
            Task { await current.update(content) }
        } else {
            do {
                let started = try Activity.request(attributes: AdminLiveAttributes(identity: AdminLiveIdentity(role: role)), content: content, pushType: .token)
                watch(started)
            } catch {
                NSLog("[AdminLive] request failed: %@", String(describing: error))
            }
        }
        #endif
    }

    /// Signed out or another account: nothing of the last person stays on the Lock Screen.
    func forget() {
        reading = nil
        reported = [:]
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        for a in Activity<AdminLiveAttributes>.activities { end(a, final: nil) }
        #endif
    }

    // MARK: Push tokens for the server

    /// The last trustworthy reading (the server's baseline) and the tokens iOS handed over; each is sent once per change.
    private var reading: AdminLivePushReport.Reading?
    private var startToken: String?
    private var activityTokens: [String: String] = [:]
    private var reported: [String: String] = [:]
    private var observing = false

    /// From launch: the push-to-start token (iOS 17.2) and every card, including one the server started while the app slept.
    func observePushTokens() {
        #if canImport(ActivityKit)
        guard !observing else { return }
        observing = true
        if #available(iOS 17.2, *) {
            Task { @MainActor in
                for await data in Activity<AdminLiveAttributes>.pushToStartTokenUpdates {
                    self.startToken = AdminLivePushReport.hex(data)
                    self.flushReports()
                }
            }
        }
        if #available(iOS 16.2, *) {
            for a in Activity<AdminLiveAttributes>.activities { watch(a) }
            Task { @MainActor in
                for await a in Activity<AdminLiveAttributes>.activityUpdates { self.watch(a) }
            }
        }
        #endif
    }

    /// Sends what the server does not have yet. Needs the signed-in person (the request carries their ID token through the page).
    /// Without a reading yet (a launch in the background for a card the server started) the token goes alone: the server must
    /// know that card is running, or the next alert would start another one.
    private func flushReports() {
        var bodies: [(key: String, body: [String: Any])] = []
        if let t = startToken { bodies.append(("start", AdminLivePushReport.body(token: t, kind: "start", reading: reading, end: false))) }
        for (id, t) in activityTokens { bodies.append((id, AdminLivePushReport.body(token: t, kind: "activity", reading: reading, end: false))) }
        for (key, body) in bodies {
            let signature = AdminLivePushReport.signature(body)
            guard reported[key] != signature else { continue }
            reported[key] = signature
            Task {
                do { try await AdminNative.shared.api.sendIgnoringBody("POST", "/api/push/live-token", json: body) }
                catch { await MainActor.run { if self.reported[key] == signature { self.reported[key] = nil } } }
            }
        }
    }

    #if canImport(ActivityKit)
    @available(iOS 16.2, *)
    private func watch(_ a: Activity<AdminLiveAttributes>) {
        guard activityTokens[a.id] == nil, !watchedIDs.contains(a.id) else { return }
        watchedIDs.insert(a.id)
        Task { @MainActor in
            for await data in a.pushTokenUpdates {
                self.activityTokens[a.id] = AdminLivePushReport.hex(data)
                self.flushReports()
            }
            self.watchedIDs.remove(a.id)
        }
    }

    /// The server stops sending to a card the app ended.
    @available(iOS 16.2, *)
    private func forgetToken(of a: Activity<AdminLiveAttributes>) {
        guard let token = activityTokens.removeValue(forKey: a.id) else { return }
        reported[a.id] = nil
        let body = AdminLivePushReport.body(token: token, kind: "activity", reading: nil, end: true)
        Task { try? await AdminNative.shared.api.sendIgnoringBody("POST", "/api/push/live-token", json: body) }
    }

    @available(iOS 16.2, *)
    private func end(_ a: Activity<AdminLiveAttributes>, final: AdminLiveState?) {
        forgetToken(of: a)
        Task {
            if let final {
                await a.end(ActivityContent(state: final, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(Self.lingerAfterClear)))
            } else {
                await a.end(nil, dismissalPolicy: .immediate)
            }
        }
    }
    #endif
}
