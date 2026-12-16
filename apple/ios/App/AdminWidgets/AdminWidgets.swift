import WidgetKit
import SwiftUI

@main
struct AdminWidgetsBundle: WidgetBundle {
    var body: some Widget {
        if #available(iOS 17.0, *) { AdminQuickAccessWidget() }
        AdminTodayWidget()
        AdminQueueWidget()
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

// MARK: - Timeline

struct AdminEntry: TimelineEntry {
    let date: Date
    let briefing: AdminBriefing?
}

struct AdminProvider: TimelineProvider {
    func placeholder(in context: Context) -> AdminEntry { AdminEntry(date: Date(), briefing: .sample) }
    func getSnapshot(in context: Context, completion: @escaping (AdminEntry) -> Void) {
        completion(AdminEntry(date: Date(), briefing: AdminShared.readBriefing() ?? (context.isPreview ? .sample : nil)))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<AdminEntry>) -> Void) {
        let now = Date()
        // A reading from an earlier Kuwait day is not shown as today's (AdminBriefing.isCurrent); the 30 minutes re-check that.
        // The app rewrites the reading and reloads the timelines whenever it has a fresher one.
        completion(Timeline(entries: [AdminEntry(date: now, briefing: AdminShared.readBriefing())], policy: .after(now.addingTimeInterval(30 * 60))))
    }
}

// MARK: - Widget

struct AdminTodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AdminToday", provider: AdminProvider()) { entry in
            AdminTodayView(entry: entry)
                .widgetURL(AdminShared.url(entry.briefing == nil ? "dashboard" : "invoices-list"))
        }
        .configurationDisplayName("إدارة التراث")
        .description("فواتير اليوم والطلبات التي تنتظر.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline, .accessoryCircular])
        .noContentMargins()
    }
}

private extension WidgetConfiguration {
    /// الواجهات تضع حشوتها بنفسها (14)، فنلغي هوامش iOS 17 كي لا تتضاعف.
    func noContentMargins() -> some WidgetConfiguration {
        if #available(iOS 17.0, *) { return self.contentMarginsDisabled() } else { return self }
    }
}

private extension View {
    /// iOS 17+: خلفية الودجت عبر containerBackground (المطلوبة وإلا تظهر «Please adopt containerBackground API»).
    /// أحجام شاشة القفل تأخذ خلفية شفافة (النظام يرسم الخلفية). iOS 16: خلفية عادية للأحجام الرئيسية فقط.
    @ViewBuilder func fieldBackground(_ family: WidgetFamily) -> some View {
        let isAccessory = family == .accessoryRectangular || family == .accessoryInline || family == .accessoryCircular
        if #available(iOS 17.0, *) {
            if isAccessory { self.containerBackground(for: .widget) { Color.clear } }
            else { self.containerBackground(for: .widget) { AdminPalette.field } }
        } else {
            if isAccessory { self } else { self.background(AdminPalette.field) }
        }
    }
}

struct AdminTodayView: View {
    let entry: AdminEntry
    @Environment(\.widgetFamily) private var family

    private var b: AdminBriefing? { entry.briefing.flatMap { $0.isCurrent(now: entry.date) ? $0 : nil } }

    private static func money(_ v: Double) -> String {
        let f = NumberFormatter(); f.locale = Locale(identifier: "en_US_POSIX")
        f.minimumFractionDigits = 3; f.maximumFractionDigits = 3
        return (f.string(from: NSNumber(value: v)) ?? "0.000") + " د.ك"
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryInline: inline
            case .accessoryCircular: circular
            case .accessoryRectangular: rectangular
            case .systemMedium: medium
            default: small
            }
        }
        .environment(\.layoutDirection, .rightToLeft)
        .fieldBackground(family)
    }

    private var signedOut: some View { Text("افتح إدارة التراث").font(.footnote.weight(.semibold)).foregroundStyle(.white) }

    private var inline: some View {
        // The day's counts stay off a locked Lock Screen (the person's setting for sensitive widget content).
        Group {
            if let b { Text("اليوم \(b.todayCount) فاتورة · \(b.pendingOrders) طلب ينتظر").privacySensitive() } else { Text("إدارة التراث") }
        }
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Text("\(b?.pendingOrders ?? 0)").font(.title3.weight(.bold).monospacedDigit()).privacySensitive()
                Image(systemName: "bag").font(.caption2)
            }
        }
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 2) {
            if let b {
                Text("اليوم").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                // The day's takings and counts stay off a locked Lock Screen.
                Text(Self.money(b.todayPaidTotal)).font(.headline.monospacedDigit()).lineLimit(1).privacySensitive()
                Text("\(b.todayCount) فاتورة · \(b.pendingOrders) طلب ينتظر").font(.caption).lineLimit(1).privacySensitive()
            } else { Text("إدارة التراث").font(.headline) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("إدارة التراث", systemImage: "fork.knife").font(.caption.weight(.semibold)).foregroundStyle(AdminPalette.mint)
            Spacer(minLength: 0)
            if let b {
                Text("مدفوع اليوم").font(.caption).foregroundStyle(.white.opacity(0.7))
                Text(Self.money(b.todayPaidTotal)).font(.headline.monospacedDigit()).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
                if b.pendingOrders > 0 {
                    Text("\(b.pendingOrders) طلب ينتظر").font(.caption2.weight(.semibold)).foregroundStyle(AdminPalette.amber)
                }
            } else { signedOut }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading).padding(14)
    }

    private var medium: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Label("إدارة التراث", systemImage: "fork.knife").font(.caption.weight(.semibold)).foregroundStyle(AdminPalette.mint)
                Spacer(minLength: 0)
                if let b {
                    Text("مدفوع اليوم").font(.caption).foregroundStyle(.white.opacity(0.7))
                    Text(Self.money(b.todayPaidTotal)).font(.title3.weight(.bold).monospacedDigit()).foregroundStyle(.white).lineLimit(1).minimumScaleFactor(0.7)
                    ForEach(b.latest.prefix(2)) { i in
                        Text("\(i.title) · \(i.detail)").font(.caption).foregroundStyle(.white.opacity(0.8)).lineLimit(1)
                    }
                } else { signedOut }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let b {
                VStack(alignment: .leading, spacing: 10) {
                    stat(b.todayCount, "فواتير اليوم")
                    stat(b.pendingOrders, "طلبات تنتظر")
                    if let n = b.needsSupport { stat(n, "واتساب يحتاج دعم") }
                }
                .frame(width: 112, alignment: .leading)
            }
        }
        .padding(14)
    }

    private func stat(_ n: Int, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("\(n)").font(.title3.weight(.bold).monospacedDigit()).foregroundStyle(n > 0 ? AdminPalette.amber : .white)
            Text(label).font(.caption2).foregroundStyle(.white.opacity(0.75)).lineLimit(2)
        }
    }
}


// Home Screen shortcuts to existing, authenticated app destinations.
@available(iOS 17.0, *)
struct AdminQuickAccessWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AdminQuickAccess", provider: AdminQuickAccessProvider()) { _ in
            AdminQuickAccessPanel(title: "إدارة التراث", tint: Color(red: 0.1490, green: 0.2392, blue: 0.3176),
                first: ("لوحة الإدارة", "square.grid.2x2", AdminShared.url("dashboard")),
                second: ("الطلبات", "bag", AdminShared.url("orders")))
        }
        .configurationDisplayName("إدارة التراث · وصول سريع")
        .description("اختصارات للوجهات الموجودة في التطبيق.")
        .supportedFamilies([.systemMedium])
    }
}

@available(iOS 17.0, *)
private struct AdminQuickAccessProvider: TimelineProvider {
    func placeholder(in context: Context) -> DateEntry { DateEntry(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (DateEntry) -> Void) { completion(DateEntry(date: .now)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<DateEntry>) -> Void) {
        completion(Timeline(entries: [DateEntry(date: .now)], policy: .never))
    }
    struct DateEntry: TimelineEntry { let date: Date }
}

@available(iOS 17.0, *)
private struct AdminQuickAccessPanel: View {
    let title: String
    let tint: Color
    let first: (String, String, URL)
    let second: (String, String, URL)
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(title).font(.headline)
                Spacer()
                Image(systemName: "square.grid.2x2").font(.caption.weight(.semibold))
            }
            HStack(spacing: 10) {
                shortcut(first)
                shortcut(second)
            }
        }
        .foregroundStyle(.white)
        .environment(\.layoutDirection, .rightToLeft)
        .containerBackground(for: .widget) {
            LinearGradient(colors: [tint, tint.opacity(0.78), .black], startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }
    private func shortcut(_ item: (String, String, URL)) -> some View {
        Link(destination: item.2) {
            HStack(spacing: 8) {
                Image(systemName: item.1).font(.title3.weight(.semibold))
                Text(item.0).font(.subheadline.weight(.semibold)).lineLimit(2)
                Spacer(minLength: 0)
            }
            .padding(10)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(.white.opacity(0.16), in: RoundedRectangle(cornerRadius: 15))
        }
    }
}

