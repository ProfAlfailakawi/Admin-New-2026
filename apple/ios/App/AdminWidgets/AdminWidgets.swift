import WidgetKit
import SwiftUI

@main
struct AdminWidgetsBundle: WidgetBundle {
    var body: some Widget {
        AdminQueueWidget()
        AdminTodayWidget()
        if #available(iOS 17.0, *) { AdminQuickAccessWidget() }
        if #available(iOS 17.0, *) { AdminQueuePickWidget() }
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) { AdminLiveActivity() }
        #endif
        if #available(iOS 18.0, *) { AdminAlertsControl() }
    }
}

/// Control Center, the Lock Screen and the Action button: «التنبيهات» opens the site orders waiting for payment.
@available(iOS 18.0, *)
struct AdminAlertsControl: ControlWidget {
    static let kind = "com.dralfailakawi.alturath.admin.alerts-control"
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind) {
            ControlWidgetButton(action: OpenAdminAlertsIntent()) {
                Label("التنبيهات", systemImage: "bell.badge")
            }
        }
        .displayName("تنبيهات إدارة التراث")
        .description("افتح طلبات الموقع التي تنتظر الدفع.")
    }
}

// MARK: - Timeline (one reading for every widget)

struct AdminEntry: TimelineEntry {
    let date: Date
    let state: AdminGlanceState
    var choice: AdminQueuePickChoice = .auto
    var relevance: TimelineEntryRelevance? {
        guard let g = state.shown, !state.old else { return TimelineEntryRelevance(score: 0) }
        let q = g.queue(choice)
        if AdminHealth.of(g) == .needsYou { return TimelineEntryRelevance(score: 100) }
        switch AdminHeat.of(count: q.total, since: q.oldest, now: date) {
        case .clear: return TimelineEntryRelevance(score: 0)
        case .new: return TimelineEntryRelevance(score: 30)
        case .long: return TimelineEntryRelevance(score: 60)
        case .late: return TimelineEntryRelevance(score: 90)
        }
    }
}

enum AdminTimeline {
    static func saved(now: Date) -> (AdminGlance?, Date) {
        let source = GlanceSource<AdminGlance>.admin
        if let s = source.saved { return (s.reading, s.checkedAt) }
        // Before the first key only: what an older version of the app left.
        guard source.vault.text(.key) == nil, let b = AdminShared.readBriefing() else { return (nil, now) }
        return (AdminGlance(briefing: b, now: now), b.updatedAt)
    }

    static func entry(_ choice: AdminQueuePickChoice = .auto, preview: Bool = false) -> AdminEntry {
        let now = Date(), (glance, checkedAt) = saved(now: now)
        if glance == nil, preview { return sample }
        return AdminEntry(date: now, state: .of(glance, checkedAt: checkedAt, now: now), choice: choice)
    }

    static func timeline(_ choice: AdminQueuePickChoice = .auto) async -> Timeline<AdminEntry> {
        let answer = await GlanceSource<AdminGlance>.admin.refresh()
        let now = Date(), (glance, checkedAt) = saved(now: now)
        let dates = GlanceSchedule.dates(now: now, updatedAt: glance == nil ? nil : checkedAt, limits: AdminGlance.limits,
                                         moments: glance?.moments(now: now) ?? [])
        let active = (glance?.queue().total ?? 0) > 0 || glance.map { AdminHealth.of($0) == .needsYou } == true
        return Timeline(entries: dates.map { AdminEntry(date: $0, state: .of(glance, checkedAt: checkedAt, now: $0), choice: choice) },
                        policy: .after(GlanceSchedule.reload(now: now, active: active, failed: answer == .failed)))
    }

    static var sample: AdminEntry {
        let now = Date(), t = Int(now.timeIntervalSince1970)
        let g = AdminGlance(role: "admin", day: AdminGlance.kuwaitDay(now), pending: 3, support: 2,
                            waiting: [AdminWait(kind: "order", since: t - 2400), AdminWait(kind: "chat", since: t - 900), AdminWait(kind: "order", since: t - 500),
                                      AdminWait(kind: "order", since: t - 200), AdminWait(kind: "chat", since: t - 100)],
                            today: 8, past: [5, 7, 4, 6], usual: 6, link: "ok", alertAt: t - 300)
        return AdminEntry(date: now, state: .reading(g, age: .fresh, checkedAt: nil))
    }
}

struct AdminProvider: TimelineProvider {
    func placeholder(in context: Context) -> AdminEntry { AdminTimeline.sample }
    func getSnapshot(in context: Context, completion: @escaping (AdminEntry) -> Void) { completion(AdminTimeline.entry(preview: context.isPreview)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<AdminEntry>) -> Void) {
        Task { completion(await AdminTimeline.timeline()) }
    }
}

/// iOS 26 and later: the system hands the widgets their own push token; the next reading carries it to the server.
@available(iOS 26.0, *)
struct AdminWidgetPush: WidgetPushHandler {
    func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
        GlancePush.changed(pushInfo, source: GlanceSource<AdminGlance>.admin)
    }
}

extension WidgetConfiguration {
    func adminPush() -> some WidgetConfiguration {
        if #available(iOS 26.0, *) { return pushHandler(AdminWidgetPush.self) }
        return self
    }

    /// The faces set their own padding, so the system's margins are not added to it.
    func noContentMargins() -> some WidgetConfiguration {
        if #available(iOS 17.0, *) { return self.contentMarginsDisabled() } else { return self }
    }
}

// MARK: - Shared dress

/// The ledger page behind a Home Screen face, following the phone's appearance and the system's tinted rendering.
struct AdminLedger<Content: View>: View {
    @ViewBuilder var content: (LedgerInk) -> Content
    @Environment(\.colorScheme) private var scheme

    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        let dark = scheme == .dark
        let ink = LedgerInk(dark: dark, plain: mode != .fullColor)
        let face = content(ink).environment(\.layoutDirection, .rightToLeft).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        if #available(iOS 17.0, *) {
            face.padding(.init(top: 13, leading: 16, bottom: 12, trailing: 14))
                .containerBackground(for: .widget) { LedgerPaper(dark: dark) }
        } else {
            face.padding(.init(top: 13, leading: 16, bottom: 12, trailing: 14)).background(LedgerPaper(dark: dark))
        }
    }
}

private extension View {
    @ViewBuilder func accessoryBackground() -> some View {
        if #available(iOS 17.0, *) { self.containerBackground(for: .widget) { Color.clear } } else { self }
    }
}

/// A Lock Screen or Home Screen button that opens one of the app's screens. It creates and changes nothing.
struct LedgerButton: View {
    let title: String
    let symbol: String
    let destination: String
    let ink: LedgerInk
    var body: some View {
        let face = Label(title, systemImage: symbol).font(.caption.weight(.bold)).lineLimit(1).foregroundStyle(ink.ink)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .overlay(Capsule().strokeBorder(ink.brass.opacity(0.7), lineWidth: 1))
        if #available(iOS 17.0, *) {
            Button(intent: OpenAdminDestinationIntent(destination)) { face }.buttonStyle(.plain)
        } else {
            Link(destination: AdminShared.url(destination)) { face }
        }
    }
}

// MARK: - «كيف يمشي اليوم؟»

struct AdminTodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AdminToday", provider: AdminProvider()) { entry in
            AdminTodayView(entry: entry)
                .widgetURL(AdminShared.url(entry.state.shown == nil ? "dashboard" : "orders"))
        }
        .configurationDisplayName("طلبات اليوم")
        .description("طلبات الموقع اليوم مقابل المعتاد لنفس اليوم.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
        .accountCarPlayPolicy()
        .adminPush()
        .noContentMargins()
    }
}

struct AdminTodayView: View {
    let entry: AdminEntry
    @Environment(\.widgetFamily) private var family

    private var today: Int? { entry.state.old ? nil : entry.state.shown?.todayCount(now: entry.date) }
    private var usual: Int? { entry.state.shown?.usual }

    var body: some View {
        switch family {
        case .accessoryInline:
            Label(today.map { "طلبات اليوم \($0)" } ?? "إدارة التراث", systemImage: "calendar")
                .environment(\.layoutDirection, .rightToLeft).privacySensitive(today != nil).accessoryBackground()
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Image(systemName: "calendar").font(.caption2)
                    Text(verbatim: today.map(String.init) ?? "—").font(.title3.weight(.semibold).monospacedDigit()).privacySensitive()
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(today.map { "طلبات اليوم \($0)" } ?? "افتح إدارة التراث")
            .accessoryBackground()
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                Label("طلبات اليوم", systemImage: "calendar").font(.headline).widgetAccentable()
                if let today {
                    Text(verbatim: "\(today)" + (usual.map { " · المعتاد \($0)" } ?? "")).font(.title3.monospacedDigit()).privacySensitive()
                } else { Text("افتح التطبيق لقراءة جديدة").font(.caption) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .environment(\.layoutDirection, .rightToLeft).accessoryBackground()
        default:
            AdminLedger { ink in
                AdminTodayFace(state: entry.state, now: entry.date, size: family == .systemSmall ? .small : .medium, ink: ink,
                               action: family == .systemMedium && entry.state.shown != nil
                                   ? AnyView(LedgerButton(title: "فاتورة جديدة", symbol: "doc.badge.plus", destination: "new-invoice", ink: ink)) : nil)
                    .privacySensitive(entry.state != .empty)
            }
        }
    }
}

// MARK: - «هل النظام سليم؟» (the kind stays, so a widget already on a Home Screen stays too)

@available(iOS 17.0, *)
struct AdminQuickAccessWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AdminQuickAccess", provider: AdminProvider()) { entry in
            AdminHealthView(entry: entry).widgetURL(AdminShared.url("dashboard"))
        }
        .configurationDisplayName("صحة النظام")
        .description("ربط واتساب وآخر تنبيه.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .accountCarPlayPolicy()
        .adminPush()
        .noContentMargins()
    }
}

@available(iOS 17.0, *)
struct AdminHealthView: View {
    let entry: AdminEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        AdminLedger { ink in
            AdminHealthFace(state: entry.state, now: entry.date,
                            size: family == .systemSmall ? .small : family == .systemLarge ? .large : .medium, ink: ink,
                            actions: family == .systemLarge ? AnyView(HStack(spacing: 8) {
                                LedgerButton(title: "اللوحة", symbol: "square.grid.2x2", destination: "dashboard", ink: ink)
                                if entry.state.shown?.isAdmin == true { LedgerButton(title: "واتساب", symbol: "bubble.left.and.bubble.right", destination: "whatsapp-support", ink: ink) }
                            }) : nil)
                .privacySensitive(entry.state != .empty)
        }
    }
}

/// CarPlay displays small widgets in a shared vehicle. Keep account-specific screens disfavored there.
extension WidgetConfiguration {
    func accountCarPlayPolicy() -> some WidgetConfiguration {
        if #available(iOS 17.0, *) {
            return disfavoredLocations(carPlayAccountLocations, for: [.systemSmall])
        }
        return self
    }
}

@available(iOS 17.0, *)
private var carPlayAccountLocations: [WidgetLocation] {
    if #available(iOS 26.0, *) { return [.carPlay] }
    return []
}
