import WidgetKit
import SwiftUI

// MARK: - «ما ينتظر»: the two queues that need a decision, one tap from each
//
// Counts only (no name, number or amount): site orders waiting for payment and WhatsApp conversations that need a
// person (admin only). Each tile opens its own screen; on iOS 17 the refresh button re-reads the app's last reading
// in place (RefreshAdminWidgetsIntent). The widget never writes anything.

struct AdminQueueEntry: TimelineEntry {
    let date: Date
    let queue: AdminQueue?
}

struct AdminQueueProvider: TimelineProvider {
    private static let sample = AdminQueue(pending: 3, support: 2, updatedAt: Date())

    func placeholder(in context: Context) -> AdminQueueEntry { AdminQueueEntry(date: Date(), queue: Self.sample) }
    func getSnapshot(in context: Context, completion: @escaping (AdminQueueEntry) -> Void) {
        let q = AdminQueue.from(AdminShared.readBriefing())
        completion(AdminQueueEntry(date: Date(), queue: q ?? (context.isPreview ? Self.sample : nil)))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<AdminQueueEntry>) -> Void) {
        let now = Date()
        // A reading from an earlier Kuwait day is not shown (AdminQueue.from); the 30 minutes re-check that.
        completion(Timeline(entries: [AdminQueueEntry(date: now, queue: AdminQueue.from(AdminShared.readBriefing(), now: now))],
                            policy: .after(now.addingTimeInterval(30 * 60))))
    }
}

struct AdminQueueWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AdminQueue", provider: AdminQueueProvider()) { entry in
            AdminQueueView(entry: entry)
                .widgetURL(AdminShared.url(entry.queue == nil ? "dashboard" : "orders"))
        }
        .configurationDisplayName("ما ينتظر")
        .description("طلبات الموقع التي تنتظر الدفع ومحادثات واتساب التي تحتاج رداً.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .accountCarPlayPolicy()
        .queueContentMargins()
    }
}

private extension WidgetConfiguration {
    func queueContentMargins() -> some WidgetConfiguration {
        if #available(iOS 17.0, *) { return self.contentMarginsDisabled() } else { return self }
    }
}

struct AdminQueueView: View {
    let entry: AdminQueueEntry
    @Environment(\.widgetFamily) private var family

    private static let time: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "ar-u-nu-latn"); f.timeZone = TimeZone(identifier: "Asia/Kuwait"); f.dateFormat = "h:mm a"
        return f
    }()

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            header
            if let q = entry.queue {
                if family == .systemMedium {
                    HStack(spacing: 10) {
                        Link(destination: AdminShared.url("orders")) { tile(q.pending, "طلبات تنتظر الدفع", "bag.fill") }
                        if let n = q.support {
                            Link(destination: AdminShared.url("whatsapp-support")) { tile(n, "محادثات تحتاج رداً", "bubble.left.and.bubble.right.fill") }
                        }
                    }
                } else {
                    row(q.pending, "طلب ينتظر الدفع", "bag.fill")
                    if let n = q.support { row(n, "محادثة تحتاج رداً", "bubble.left.and.bubble.right.fill") }
                }
                Spacer(minLength: 0)
                Text(q.total == 0 ? "لا شيء ينتظر · \(Self.time.string(from: q.updatedAt))" : "آخر قراءة \(Self.time.string(from: q.updatedAt))")
                    .font(.caption2).foregroundStyle(.white.opacity(0.7)).lineLimit(1)
            } else {
                Spacer(minLength: 0)
                Text("افتح إدارة التراث لقراءة اليوم").font(.footnote.weight(.semibold)).foregroundStyle(.white)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(14)
        .environment(\.layoutDirection, .rightToLeft)
        .queueBackground()
    }

    private var header: some View {
        HStack {
            Label("ما ينتظر", systemImage: "tray.full").font(.caption.weight(.semibold)).foregroundStyle(AdminPalette.mint)
            Spacer(minLength: 0)
            if #available(iOS 17.0, *) {
                // «فاتورة جديدة»: opens the app on the new-invoice form (nothing is created from the widget).
                Button(intent: OpenAdminDestinationIntent("new-invoice")) {
                    Image(systemName: "doc.badge.plus").font(.caption.weight(.bold)).foregroundStyle(.white)
                        .frame(width: 26, height: 26)
                        .background(Circle().fill(.white.opacity(0.16)))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("فاتورة جديدة")
                Button(intent: RefreshAdminWidgetsIntent()) {
                    Image(systemName: "arrow.clockwise").font(.caption.weight(.bold)).foregroundStyle(.white)
                        .frame(width: 26, height: 26)
                        .background(Circle().fill(.white.opacity(0.16)))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("حدّث")
            }
        }
    }

    private func tile(_ n: Int, _ label: String, _ symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Image(systemName: symbol).font(.caption).foregroundStyle(n > 0 ? AdminPalette.amber : AdminPalette.mint)
            Text("\(n)").font(.title2.weight(.bold).monospacedDigit()).foregroundStyle(.white)
            Text(label).font(.caption2).foregroundStyle(.white.opacity(0.8)).lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(.white.opacity(0.1)))
    }

    private func row(_ n: Int, _ label: String, _ symbol: String) -> some View {
        HStack(spacing: 6) {
            Image(systemName: symbol).font(.caption2).foregroundStyle(n > 0 ? AdminPalette.amber : AdminPalette.mint)
            Text("\(n)").font(.headline.weight(.bold).monospacedDigit()).foregroundStyle(.white)
            Text(label).font(.caption2).foregroundStyle(.white.opacity(0.8)).lineLimit(1).minimumScaleFactor(0.8)
        }
    }
}

private extension View {
    @ViewBuilder func queueBackground() -> some View {
        if #available(iOS 17.0, *) { self.containerBackground(for: .widget) { AdminPalette.field } }
        else { self.background(AdminPalette.field) }
    }
}
