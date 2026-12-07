import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

/// Starts, updates and ends the admin's Live Activity from the app only: no push token, no server, no App Group.
/// It starts only while site orders wait for payment or WhatsApp conversations need a person, and ends when both queues are empty.
/// It carries two counts and nothing else: no name, number or amount. No audio, no speech.
@MainActor
final class AdminLive {
    static let shared = AdminLive()
    /// The queues only refresh when the app loads them; past this the system marks the activity as possibly out of date.
    private static let staleAfter: TimeInterval = 45 * 60
    private static let lingerAfterClear: TimeInterval = 5 * 60

    func sync(pending: Int, support: Int?, role: String?) {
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
                _ = try Activity.request(attributes: AdminLiveAttributes(identity: AdminLiveIdentity(role: role)), content: content, pushType: nil)
            } catch {
                NSLog("[AdminLive] request failed: %@", String(describing: error))
            }
        }
        #endif
    }

    /// Signed out or another account: nothing of the last person stays on the Lock Screen.
    func forget() {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        for a in Activity<AdminLiveAttributes>.activities { end(a, final: nil) }
        #endif
    }

    #if canImport(ActivityKit)
    @available(iOS 16.2, *)
    private func end(_ a: Activity<AdminLiveAttributes>, final: AdminLiveState?) {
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
