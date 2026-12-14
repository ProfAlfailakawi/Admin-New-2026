import SwiftUI

// MARK: - The wrist's screens
//
// One scrolling screen per role, two sections at most: «الآن» (what waits: orders, conversations, the late ones, the one alert) and, for the
// admin, «اليوم» (how many orders today). Then how old the reading is when it is not brand new, and «افتح على الآيفون». The crown scrolls and
// nothing else. Nothing is claimed, changed, hidden or sent from here. Always On: nothing moves each second (the minute is the finest).

struct AdminRootView: View {
    @ObservedObject private var inbox = AdminWatchInbox.shared
    @ObservedObject private var router = AdminWatchRouter.shared
    @Environment(\.scenePhase) private var scenePhase
    private let text = AdminWatchText.current

    var body: some View {
        NavigationStack {
            TimelineView(.everyMinute) { context in
                AdminWristScreen(snapshot: inbox.snapshot, now: context.date, text: text, offerNow: router.offerNow)
            }
            .navigationTitle(text.appName)
            .containerBackground(Color.black, for: .navigation)
        }
        .tint(AdminWatchStyle.mint)
        .watchKitTheme(AdminWatchStyle.theme)
        .watchLanguage(text)
        .onAppear { inbox.becameActive() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { inbox.becameActive() }
        }
    }
}

struct AdminWristScreen: View {
    let snapshot: WatchSnapshot?
    let now: Date
    let text: AdminWatchText
    var offerNow = false

    var body: some View {
        let model = AdminWristModel.make(snapshot, now: now)
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                switch model.kind {
                case .waiting:
                    WatchKitStateCard(symbol: "iphone", lines: text.lines(title: text.waiting, detail: text.waitingDetail))
                case .signedOut:
                    WatchKitStateCard(symbol: "person.crop.circle.badge.exclamationmark", lines: text.lines(title: text.signedOut))
                case .stale:
                    WatchKitStateCard(symbol: "clock.arrow.circlepath", lines: text.lines(title: text.stale, detail: text.staleDetail, footnote: model.updatedLine(now: now, text: text)))
                    AdminHandoffButton(route: "orders", label: text.handoff, activityType: handoffType)
                case .openOnPhone:
                    WatchKitStateCard(symbol: "iphone", lines: text.lines(title: text.openOnPhone, detail: text.openOnPhoneDetail))
                    AdminHandoffButton(route: "orders", label: text.handoff, activityType: handoffType)
                case .content:
                    if let r = model.reading, let q = r.queue {
                        NowSection(reading: r, queue: q, model: model, now: now, text: text)
                        if r.role == .admin { TodaySection(queue: q, model: model, text: text) }
                        if model.dimmed { Text(text.openToRefresh).font(.caption2).foregroundStyle(.secondary) }
                        if let line = model.updatedLine(now: now, text: text) {
                            Text(line).font(.caption2).foregroundStyle(AdminWatchStyle.amber).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        AdminHandoffButton(route: AdminWristWire.route(for: r), label: text.handoff, activityType: handoffType, offerNow: offerNow)
                    }
                }
                WatchKitQuietHoursLink(arabic: text.kit.arabic)
            }
            .padding(.horizontal, 2)
        }
    }

    private var handoffType: String { AdminWristWire.handoffType(bundleID: AdminWristWire.bundleID) }
}

// MARK: - «الآن»: what waits

private struct NowSection: View {
    let reading: AdminWristReading
    let queue: AdminWristReading.Queue
    let model: AdminWristModel
    let now: Date
    let text: AdminWatchText

    private var isAdmin: Bool { reading.role == .admin }

    var body: some View {
        let late = queue.lateCount(at: now)
        let chats = isAdmin ? queue.support : nil
        let total = queue.pending + (chats ?? 0)
        VStack(alignment: .leading, spacing: 8) {
            Text(text.nowTitle).font(.caption.weight(.semibold)).foregroundStyle(AdminWatchStyle.mint)
            if isAdmin, reading.bridge != nil {
                BridgeAlert(text: text)
            }
            if total == 0 {
                WatchKitStateCard(symbol: "checkmark.circle.fill", lines: text.lines(title: text.allClear))
            } else {
                WatchCountBadge(count: total, oldestAge: queue.oldest.map { max(now.timeIntervalSince($0), 0) })
                Text(text.ordersLine(queue.pending)).font(.footnote.weight(.semibold))
                if let chats { Text(text.chatsLine(chats)).font(.footnote.weight(.semibold)) }
                if late > 0 {
                    Label(text.lateLine(late), systemImage: "exclamationmark.circle.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AdminWatchStyle.theme.late)
                }
                if let oldest = queue.oldest, !model.dimmed {
                    Text(text.oldestWait(max(now.timeIntervalSince(oldest), 0))).font(.caption2).foregroundStyle(.secondary)
                }
                Text(text.lateRule(queue.lateAfter)).font(.caption2).foregroundStyle(.secondary)
            }
        }
        .opacity(model.dimmed ? 0.45 : 1)
    }
}

private struct BridgeAlert: View {
    let text: AdminWatchText

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Label(text.bridgeTitle, systemImage: "qrcode.viewfinder")
                .font(.footnote.weight(.bold))
                .foregroundStyle(AdminWatchStyle.danger)
            Text(text.bridgeDetail).font(.caption2).foregroundStyle(.secondary)
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { RoundedRectangle(cornerRadius: 12, style: .continuous).fill(AdminWatchStyle.danger.opacity(0.14)) }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - «اليوم»: how many orders today (admin)

private struct TodaySection: View {
    let queue: AdminWristReading.Queue
    let model: AdminWristModel
    let text: AdminWatchText

    var body: some View {
        if let today = queue.today {
            VStack(alignment: .leading, spacing: 4) {
                Text(text.todayTitle).font(.caption.weight(.semibold)).foregroundStyle(AdminWatchStyle.mint)
                if today == 0 {
                    Text(text.noOrdersToday).font(.footnote.weight(.semibold))
                } else {
                    Text(verbatim: String(today))
                        .font(.system(.title2, design: .rounded).weight(.bold).monospacedDigit())
                        .clockDirection()
                    Text(text.ordersToday(today)).font(.footnote.weight(.semibold))
                }
                if let week = queue.weekAgo { Text(text.sameDayLastWeek(week)).font(.caption2).foregroundStyle(.secondary) }
            }
            .opacity(model.dimmed ? 0.45 : 1)
        }
    }
}

// MARK: - «افتح على الآيفون»

/// One tap marks the route as the watch's current activity, so the iPhone offers it (Handoff). The kit's `WatchOpenOnPhone` does the same;
/// this one can also offer the route at once when the Action button asked.
struct AdminHandoffButton: View {
    let route: String
    let label: String
    let activityType: String
    var offerNow = false
    @State private var active = false

    var body: some View {
        Button {
            offer()
        } label: {
            Label(label, systemImage: "iphone")
        }
        .userActivity(activityType, isActive: active) { activity in
            activity.isEligibleForHandoff = true
            activity.userInfo = [AdminWristWire.routeKey: WatchHandoff.route(route) ?? ""]
            activity.title = label
        }
        .onAppear { if offerNow { offer() } }
        .onChange(of: offerNow) { _, now in if now { offer() } }
    }

    private func offer() {
        active = true
        // Offered for a moment, then withdrawn, so the next tap offers it again.
        Task { try? await Task.sleep(nanoseconds: 30_000_000_000); active = false }
    }
}
