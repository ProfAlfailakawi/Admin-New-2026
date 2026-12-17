import WidgetKit
import SwiftUI
import AppIntents

// MARK: - «ماذا ينتظرني الآن؟»
//
// Counts, ages and a word for each age (no name, number or amount): site orders waiting for payment and WhatsApp
// conversations that need a person (admin only). Each part opens its own screen. The widget never writes anything.

struct AdminQueueWidget: Widget {
    private var families: [WidgetFamily] {
        [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline]
    }
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AdminQueue", provider: AdminProvider()) { entry in
            AdminQueueView(entry: entry).widgetURL(AdminShared.url(entry.state.shown == nil ? "dashboard" : "orders"))
        }
        .configurationDisplayName("ما ينتظر")
        .description("طلبات الموقع التي تنتظر الدفع ومحادثات واتساب التي تحتاج رداً، ومنذ متى.")
        .supportedFamilies(families)
        .accountCarPlayPolicy()
        .adminPush()
        .noContentMargins()
    }
}

struct AdminQueueView: View {
    let entry: AdminEntry
    @Environment(\.widgetFamily) private var family

    private var queue: AdminQueueCount? { entry.state.old ? nil : entry.state.shown?.queue(entry.choice) }
    private var heat: AdminHeat { queue.map { AdminHeat.of(count: $0.total, since: $0.oldest, now: entry.date) } ?? .clear }

    var body: some View {
        switch family {
        case .accessoryInline:
            Label(queue.map { $0.total == 0 ? "لا شيء ينتظر" : "ينتظرك \($0.total) · \(heat.word)" } ?? "إدارة التراث", systemImage: "tray")
                .environment(\.layoutDirection, .rightToLeft).privacySensitive(queue != nil).lockBackground()
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Text(verbatim: queue.map { String($0.total) } ?? "—").font(.title2.weight(.semibold).monospacedDigit()).privacySensitive()
                    Text(queue == nil ? "افتح" : heat.word).font(.system(size: 10, weight: .bold)).widgetAccentable()
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(queue.map { "ينتظرك \($0.total)، \(heat.word)" } ?? "افتح إدارة التراث")
            .lockBackground()
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                if let queue {
                    Label(queue.total == 0 ? "لا شيء ينتظر" : "ينتظرك \(queue.total) · \(heat.word)", systemImage: "tray")
                        .font(.headline).lineLimit(1).minimumScaleFactor(0.8).widgetAccentable()
                    Text([queue.orders.map { "طلبات \($0)" }, queue.chats.map { "محادثات \($0)" }].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).privacySensitive()
                    if let oldest = queue.oldest { Text("الأقدم \(AdminGlance.clock(oldest, now: entry.date))").font(.caption2).privacySensitive() }
                } else {
                    Text("افتح إدارة التراث").font(.headline)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .environment(\.layoutDirection, .rightToLeft).lockBackground()
        default:
            AdminLedger { ink in
                AdminQueueFace(state: entry.state, now: entry.date, size: size, choice: entry.choice, ink: ink,
                               link: { destination, view in family == .systemSmall ? view : AnyView(Link(destination: AdminShared.url(destination)) { view }) },
                               action: refresh(ink))
                    .privacySensitive(entry.state != .empty)
            }
        }
    }

    private var size: AdminGlanceSize {
        switch family {
        case .systemSmall: return .small
        case .systemMedium: return .medium
        case .systemExtraLarge: return .extra
        default: return .large
        }
    }

    private func refresh(_ ink: LedgerInk) -> AnyView? {
        guard #available(iOS 17.0, *), family != .systemSmall else { return nil }
        return AnyView(Button(intent: RefreshAdminWidgetsIntent()) {
            Image(systemName: "arrow.clockwise").font(.caption.weight(.bold)).foregroundStyle(ink.brass)
                .frame(width: 24, height: 24).overlay(Circle().strokeBorder(ink.brass.opacity(0.6), lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("حدّث"))
    }
}

private extension View {
    @ViewBuilder func lockBackground() -> some View {
        if #available(iOS 17.0, *) { self.containerBackground(for: .widget) { Color.clear } } else { self }
    }
}

// MARK: - «طابور محدد»

@available(iOS 17.0, *)
enum AdminQueueOption: String, AppEnum {
    case auto, orders, chats
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "الطابور"
    static let caseDisplayRepresentations: [AdminQueueOption: DisplayRepresentation] = [
        .auto: "تلقائي (الكل)", .orders: "طلبات الموقع", .chats: "محادثات واتساب",
    ]
}

@available(iOS 17.0, *)
struct AdminQueuePickIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "طابور محدد"
    static let description = IntentDescription("اختر ما يعدّه الودجت.")

    @Parameter(title: "الطابور", default: .auto) var queue: AdminQueueOption
}

@available(iOS 17.0, *)
struct AdminQueuePickProvider: AppIntentTimelineProvider {
    private func choice(_ intent: AdminQueuePickIntent) -> AdminQueuePickChoice { AdminQueuePickChoice(rawValue: intent.queue.rawValue) ?? .auto }
    func placeholder(in context: Context) -> AdminEntry { AdminTimeline.sample }
    func snapshot(for intent: AdminQueuePickIntent, in context: Context) async -> AdminEntry {
        AdminTimeline.entry(choice(intent), preview: context.isPreview)
    }
    func timeline(for intent: AdminQueuePickIntent, in context: Context) async -> Timeline<AdminEntry> {
        await AdminTimeline.timeline(choice(intent))
    }
}

@available(iOS 17.0, *)
struct AdminQueuePickWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "AdminQueuePick", intent: AdminQueuePickIntent.self, provider: AdminQueuePickProvider()) { entry in
            AdminQueueView(entry: entry)
                .widgetURL(AdminShared.url(entry.choice == .chats && entry.state.shown?.isAdmin == true ? "whatsapp-support" : "orders"))
        }
        .configurationDisplayName("طابور محدد")
        .description("طلبات الموقع وحدها، أو المحادثات وحدها، أو الكل.")
        .supportedFamilies([.systemSmall, .systemLarge])
        .accountCarPlayPolicy()
        .adminPush()
        .noContentMargins()
    }
}
