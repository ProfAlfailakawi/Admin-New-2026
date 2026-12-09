import SwiftUI
import Combine

// MARK: - دعم واتساب: المحادثات (REST /api/whatsapp/conversations*, through the page)
//
// The rules, bot texts, ratings and the bridge device console stay in the page: they are technical
// consoles with their own diagnostics and one-way repairs. Here: the inbox, a thread, a reply.

@MainActor
final class WhatsAppData: ObservableObject {
    static let shared = WhatsAppData()
    let list = KitResource<WAConversations>()
    private var native: AdminNative { AdminNative.shared }

    func loadList(force: Bool = false) async {
        await list.load(key: "wa-conversations", store: native.store, force: force) { [native] in
            try await native.api.get("/api/whatsapp/conversations", query: ["limit": "100"])
        }
        if let all = list.value?.conversations { AdminCompanion.shared.updateInbox(needsSupport: WALogic.needsSupportCount(all)) }
    }
}

@MainActor
final class WAThreadModel: ObservableObject {
    let phone: String
    let thread = KitResource<WAThread>()
    @Published var sending = false
    /// A mode / close / rating request is running: a second tap on any of them is ignored until it answers.
    @Published var acting = false
    @Published var notice: String?
    private var native: AdminNative { AdminNative.shared }

    private var forward: AnyCancellable?

    init(phone: String) {
        self.phone = phone
        // The screen observes this model (a @StateObject, created once), so the resource's changes are passed on through it.
        forward = thread.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
    }

    private var base: String {
        "/api/whatsapp/conversations/" + (phone.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/?#"))) ?? phone)
    }
    /// One key per message: a retry of the same text (the first answer was lost) reaches the server as the same
    /// send, so the customer never gets the reply twice. A different text is a different send.
    private var pending: (text: String, key: String)?

    func load(force: Bool = false) async {
        await thread.load(key: "wa-thread-" + phone, store: native.store, force: force) { [native, base] in
            try await native.api.get(base + "/messages")
        }
    }

    func markRead() async {
        try? await native.api.sendIgnoringBody("POST", base + "/read", json: [:])
        await WhatsAppData.shared.loadList(force: true)
    }

    func send(_ text: String) async -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !sending else { return false }
        sending = true; defer { sending = false }
        do {
            let key = (pending?.text == t) ? pending!.key : UUID().uuidString
            pending = (t, key)
            try await native.api.sendIgnoringBody("POST", base + "/reply", json: ["text": t, "sentBy": "admin", "idempotencyKey": key])
            pending = nil
            KitHaptics.success()
            await load(force: true)
            await WhatsAppData.shared.loadList(force: true)
            return true
        } catch {
            KitHaptics.error()
            notice = (error as? KitError)?.message ?? "تعذّر الإرسال."
            return false
        }
    }

    func setMode(_ human: Bool) async {
        await act("/mode", ["mode": human ? "human" : "bot"], done: human ? "صارت المحادثة بشرية." : "رجعت المحادثة للبوت.")
    }
    func close() async { await act("/close", [:], done: "أُغلقت المحادثة.") }
    func requestRating() async { await act("/request-rating", [:], done: "أُرسل طلب التقييم.") }

    private func act(_ path: String, _ body: [String: Any], done: String) async {
        guard !acting else { return }
        acting = true; defer { acting = false }
        do {
            try await native.api.sendIgnoringBody("POST", base + path, json: body)
            KitHaptics.success()
            notice = done
            await load(force: true)
            await WhatsAppData.shared.loadList(force: true)
        } catch {
            KitHaptics.error()
            notice = (error as? KitError)?.message ?? "تعذّر تنفيذ الطلب."
        }
    }
}

struct WARoute: Hashable { let phone: String }

#if os(iOS)
struct WhatsAppScreen: View {
    var openWeb: () -> Void
    var embedded: Bool

    @ObservedObject private var data = WhatsAppData.shared
    @ObservedObject private var list = WhatsAppData.shared.list
    @State private var filter: WAFilter = .all
    @State private var query = ""
    @State private var selected: String?
    @State private var width: CGFloat = 0

    private var wide: Bool { width >= 700 }

    var body: some View {
        AdminNav(embedded: embedded) {
            ZStack {
                KitResourceView(resource: list, retry: { Task { await data.loadList(force: true) } }) { all in
                    content(all.conversations)
                }
                WidthReader(width: $width).allowsHitTesting(false)
            }
            .navigationTitle("دعم واتساب")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { AdminToolbar(openWeb: openWeb, refresh: { Task { await data.loadList(force: true) } }) }
        }
        .task {
            // The inbox refreshes by itself every 15 seconds while it is on screen (the page does the same).
            while !Task.isCancelled {
                await data.loadList(force: false)
                try? await Task.sleep(nanoseconds: 15_000_000_000)
            }
        }
    }

    @ViewBuilder
    private func content(_ all: [WAConversation]) -> some View {
        let rows = WALogic.filter(all, filter: filter, query: query)
        if wide {
            HStack(spacing: 0) {
                inbox(rows, all: all, wide: true).frame(width: min(400, width * 0.4))
                Divider()
                Group {
                    if let phone = selected, let conv = all.first(where: { $0.phone == phone }) {
                        WAThreadView(conversation: conv, openWeb: openWeb).id(phone)
                    } else {
                        KitEmptyView(symbol: "message", title: "اختر محادثة", message: "تظهر هنا الرسائل.")
                    }
                }
                .frame(maxWidth: .infinity)
            }
        } else {
            inbox(rows, all: all, wide: false)
                .navigationDestination(for: WARoute.self) { r in
                    if let conv = all.first(where: { $0.phone == r.phone }) { WAThreadView(conversation: conv, openWeb: openWeb) }
                }
        }
    }

    private func inbox(_ rows: [WAConversation], all: [WAConversation], wide: Bool) -> some View {
        List(selection: wide ? $selected : .constant(nil)) {
            Section {
                FilterChips(items: WAFilter.allCases.map {
                    .init(id: $0, title: $0.title, count: $0 == .all ? nil : (all.filter($0.accepts).count))
                }, selection: $filter)
                .padding(.horizontal, -KitTheme.Space.l)
                .listRowSeparator(.hidden)
            }
            if rows.isEmpty {
                Section {
                    KitEmptyView(symbol: "message", title: all.isEmpty ? "ما في محادثات" : "لا نتائج",
                                 message: all.isEmpty ? nil : "غيّر المرشح أو البحث.")
                        .frame(minHeight: 240).listRowBackground(Color.clear)
                }
            }
            ForEach(rows) { conv in
                Group {
                    if wide { ConversationRow(conv: conv).tag(Optional(conv.phone)) }
                    else { NavigationLink(value: WARoute(phone: conv.phone)) { ConversationRow(conv: conv) } }
                }
                .swipeActions(edge: .trailing) {
                    if let tel = AdminLogic.telURL(conv.phone) {
                        Button { AdminOpen.url(tel) } label: { Label("اتصال", systemImage: "phone") }.tint(KitTheme.info)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "اسم أو رقم أو نص رسالة")
        .refreshable { await data.loadList(force: true) }
    }
}

#endif

struct ConversationRow: View {
    let conv: WAConversation
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack {
                Circle().fill(KitTheme.accentSoft)
                Text(String(conv.title.prefix(1))).font(.headline).foregroundStyle(KitTheme.accent)
            }
            .frame(width: 42, height: 42)
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(conv.title).font(.body.weight(conv.unreadCount > 0 ? .bold : .semibold)).lineLimit(1)
                    Spacer(minLength: 6)
                    Text(AdminLogic.time(conv.when)).font(.caption).foregroundStyle(KitTheme.textSecondary)
                }
                HStack(spacing: 4) {
                    if conv.lastMessageDirection == "outbound" { Image(systemName: "arrowshape.turn.up.left.fill").imageScale(.small).foregroundStyle(KitTheme.textSecondary) }
                    Text(conv.lastMessageText).font(.subheadline).foregroundStyle(KitTheme.textSecondary).lineLimit(2)
                }
                HStack(spacing: 6) {
                    if conv.needsSupport { KitChip(text: "تحتاج دعم", tint: KitTheme.danger) }
                    KitChip(text: conv.isHuman ? "بشري" : "بوت", tint: conv.isHuman ? KitTheme.info : KitTheme.textSecondary)
                    if conv.isClosed { KitChip(text: "مغلقة", tint: KitTheme.textSecondary) }
                    Spacer()
                    if conv.unreadCount > 0 {
                        Text("\(conv.unreadCount)").font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(.white)
                            .padding(.horizontal, 7).padding(.vertical, 2).background(Capsule().fill(KitTheme.brand))
                            .accessibilityLabel("\(conv.unreadCount) غير مقروءة")
                    }
                }
            }
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
    }
}

#if os(iOS)
struct WAThreadView: View {
    let conversation: WAConversation
    var openWeb: () -> Void

    @StateObject private var model: WAThreadModel
    @State private var draft = ""
    @State private var confirmClose = false
    @State private var confirmRating = false
    @FocusState private var focused: Bool

    init(conversation: WAConversation, openWeb: @escaping () -> Void) {
        self.conversation = conversation
        self.openWeb = openWeb
        _model = StateObject(wrappedValue: WAThreadModel(phone: conversation.phone))
    }

    private var thread: KitResource<WAThread> { model.thread }
    private var current: WAConversation { thread.value?.conversation ?? conversation }

    var body: some View {
        VStack(spacing: 0) {
            KitResourceView(resource: thread, retry: { Task { await model.load(force: true) } }) { t in
                messages(t)
            }
            if let notice = model.notice {
                Text(notice).font(.footnote).foregroundStyle(KitTheme.textSecondary)
                    .padding(.vertical, 6).frame(maxWidth: .infinity).background(KitTheme.surfaceRaised)
                    .task(id: notice) { try? await Task.sleep(nanoseconds: 3_000_000_000); if model.notice == notice { model.notice = nil } }
            }
            composer
        }
        .background(KitTheme.background)
        .navigationTitle(current.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Menu {
                    Button { Task { await model.setMode(!current.isHuman) } } label: {
                        Label(current.isHuman ? "رجّعها للبوت" : "استلمها بشرياً", systemImage: current.isHuman ? "bolt.horizontal" : "person.fill")
                    }.disabled(model.acting)
                    Button { confirmRating = true } label: { Label("اطلب تقييماً", systemImage: "star") }.disabled(model.acting)
                    if let tel = AdminLogic.telURL(current.phone) { Button { AdminOpen.url(tel) } label: { Label("اتصال", systemImage: "phone") } }
                    Button(role: .destructive) { confirmClose = true } label: { Label("أغلق المحادثة", systemImage: "xmark.circle") }.disabled(model.acting)
                    Divider()
                    Button { openWeb() } label: { Label("افتح الدعم في الويب", systemImage: "safari") }
                } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("خيارات المحادثة")
            }
        }
        .confirmationDialog("ترسل طلب التقييم للعميل؟", isPresented: $confirmRating, titleVisibility: .visible) {
            Button("أرسل") { Task { await model.requestRating() } }
            Button("تراجع", role: .cancel) {}
        } message: { Text("تصل رسالة واتساب للعميل ولا يمكن سحبها.") }
        .confirmationDialog("تغلق هذه المحادثة؟", isPresented: $confirmClose, titleVisibility: .visible) {
            Button("أغلق", role: .destructive) { Task { await model.close() } }
            Button("تراجع", role: .cancel) {}
        } message: { Text("ترجع للبوت وتُصفّر غير المقروء.") }
        .task {
            await model.load(force: true)
            await model.markRead()
            // Messages refresh every 5 seconds while the thread is open (the page does the same).
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                await model.load(force: true)
            }
        }
    }

    private func messages(_ t: WAThread) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 6) {
                    if t.messages.isEmpty { KitEmptyView(symbol: "bubble.left", title: "ما في رسائل بعد").frame(minHeight: 240) }
                    ForEach(t.messages) { m in
                        Bubble(message: m).id(m.id)
                    }
                }
                .padding(KitTheme.Space.l)
            }
            .scrollDismissesKeyboard(.interactively)
            .onAppear { scrollToEnd(t, proxy, animated: false) }
            .onChange(of: t.messages.last?.id) { _ in scrollToEnd(t, proxy, animated: true) }
        }
    }

    private func scrollToEnd(_ t: WAThread, _ proxy: ScrollViewProxy, animated: Bool) {
        guard let last = t.messages.last?.id else { return }
        if animated { withAnimation(KitMotion.quick) { proxy.scrollTo(last, anchor: .bottom) } } else { proxy.scrollTo(last, anchor: .bottom) }
    }

    private var composer: some View {
        VStack(spacing: 6) {
            if let q = thread.value?.quickReplies, !q.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(q) { reply in
                            Button { draft = reply.text; focused = true; KitHaptics.select() } label: {
                                Text(reply.title).font(.footnote.weight(.semibold))
                                    .padding(.horizontal, 12).padding(.vertical, 6)
                                    .background(Capsule().fill(KitTheme.accentSoft)).foregroundStyle(KitTheme.accent)
                            }
                            .buttonStyle(KitPress())
                        }
                    }
                    .padding(.horizontal, KitTheme.Space.l)
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("اكتب ردّاً…", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .focused($focused)
                    .padding(.horizontal, 12).padding(.vertical, 9)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(KitTheme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(KitTheme.separator, lineWidth: 0.5))
                Button {
                    let text = draft
                    Task { if await model.send(text) { draft = "" } }
                } label: {
                    Group {
                        if model.sending { ProgressView() } else { Image(systemName: "arrow.up.circle.fill").font(.system(size: 32)) }
                    }
                    .frame(width: 36, height: 36)
                }
                .foregroundStyle(KitTheme.brand)
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.sending)
                .accessibilityLabel("إرسال")
            }
            .padding(.horizontal, KitTheme.Space.l)
        }
        .padding(.vertical, 8)
        .background(.bar)
    }
}

#endif

struct Bubble: View {
    let message: WAMessage
    var body: some View {
        HStack {
            if message.outbound { Spacer(minLength: 48) }
            VStack(alignment: message.outbound ? .trailing : .leading, spacing: 2) {
                Text(message.text.isEmpty ? "(\(message.type))" : message.text)
                    .font(.body)
                    .foregroundStyle(message.outbound ? Color.white : KitTheme.textPrimary)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(message.outbound ? KitTheme.brand : KitTheme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(message.outbound ? Color.clear : KitTheme.separator, lineWidth: 0.5))
                    .textSelection(.enabled)
                HStack(spacing: 4) {
                    if message.outbound && message.sentBy == "bot" { Image(systemName: "bolt.fill").imageScale(.small) }
                    Text(AdminLogic.time(message.when))
                    if message.outbound && message.status == "failed" { Text("لم تصل").foregroundStyle(KitTheme.danger) }
                }
                .font(.caption2).foregroundStyle(KitTheme.textSecondary)
            }
            if !message.outbound { Spacer(minLength: 48) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel((message.outbound ? "أنتم: " : "العميل: ") + message.text)
    }
}
