import SwiftUI
import AppKit

// MARK: - دعم واتساب on the Mac: the inbox beside the open conversation
//
// The same models and requests as the iPhone screen (WhatsAppData, WAThreadModel: through the page, with the
// signed-in person's own token). Rules, bot texts and the device console stay in the site.

struct MacWhatsAppScreen: View {
    @ObservedObject private var data = WhatsAppData.shared
    @ObservedObject private var list = WhatsAppData.shared.list
    @ObservedObject private var shell = ShellModel.shared
    @State private var filter: WAFilter = .all
    @State private var query = ""
    @State private var searching = false
    @State private var selected: String?

    var body: some View {
        KitResourceView(resource: list, skeletonRows: 6, retry: { Task { await data.loadList(force: true) } }) { all in
            content(all.conversations)
        }
        .background(KitBackdrop())
        .searchable(text: $query, isPresented: $searching, placement: .toolbar, prompt: "اسم أو رقم أو نص رسالة")
        .onChange(of: shell.searchFocusTick) { _, _ in searching = true }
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
        GeometryReader { geo in
        HStack(spacing: 0) {
            inbox(rows, all: all).frame(width: min(380, max(300, geo.size.width * 0.4)))
            Divider()
            Group {
                if let phone = selected, let conv = all.first(where: { $0.phone == phone }) {
                    MacThreadView(conversation: conv).id(phone)
                } else {
                    KitEmptyView(symbol: "message", title: all.isEmpty ? "ما في محادثات" : "اختر محادثة",
                                 message: all.isEmpty ? "تظهر هنا رسائل العملاء حين تصل." : "تظهر هنا الرسائل والردّ.")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        }
    }

    private func inbox(_ rows: [WAConversation], all: [WAConversation]) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: KitTheme.Space.m) {
                StatTile(title: "تحتاج دعم", value: "\(WALogic.needsSupportCount(all))", tint: KitTheme.danger)
                StatTile(title: "غير مقروء", value: "\(WALogic.unreadTotal(all))", tint: KitTheme.accent)
                StatTile(title: "مفتوحة", value: "\(all.filter { !$0.isClosed }.count)", tint: KitTheme.textPrimary)
            }
            .kitCard(padding: KitTheme.Space.m)
            .padding(.horizontal, KitTheme.Space.l).padding(.top, KitTheme.Space.l)
            FilterChips(items: WAFilter.allCases.map {
                .init(id: $0, title: $0.title, count: $0 == .all ? nil : all.filter($0.accepts).count)
            }, selection: $filter)
            .padding(.vertical, KitTheme.Space.m)
            if rows.isEmpty {
                KitEmptyView(symbol: "message", title: all.isEmpty ? "ما في محادثات" : "لا نتائج",
                             message: all.isEmpty ? nil : "غيّر المرشح أو البحث.",
                             actionTitle: all.isEmpty ? nil : "امسح المرشحات",
                             action: all.isEmpty ? nil : { query = ""; filter = .all })
            } else {
                List(selection: $selected) {
                    ForEach(rows) { conv in
                        ConversationRow(conv: conv).tag(conv.phone)
                            .contextMenu {
                                if let tel = AdminLogic.telURL(conv.phone) {
                                    Button { AdminOpen.url(tel) } label: { Label("اتصال", systemImage: "phone") }
                                }
                                Button { AdminOpen.copy(conv.phone) } label: { Label("انسخ الرقم", systemImage: "doc.on.doc") }
                            }
                    }
                }
                .listStyle(.inset)
                .scrollContentBackground(.hidden)
            }
        }
    }
}

private struct MacThreadView: View {
    let conversation: WAConversation

    @StateObject private var model: WAThreadModel
    @ObservedObject private var shell = ShellModel.shared
    @State private var draft = ""
    @State private var confirmClose = false
    @State private var confirmRating = false
    @FocusState private var focused: Bool

    init(conversation: WAConversation) {
        self.conversation = conversation
        _model = StateObject(wrappedValue: WAThreadModel(phone: conversation.phone))
    }

    private var thread: KitResource<WAThread> { model.thread }
    private var current: WAConversation { thread.value?.conversation ?? conversation }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            KitResourceView(resource: thread, skeletonRows: 4, retry: { Task { await model.load(force: true) } }) { t in
                messages(t)
            }
            if let notice = model.notice {
                Text(notice).font(.footnote).foregroundStyle(KitTheme.textSecondary)
                    .padding(.vertical, 6).frame(maxWidth: .infinity).background(KitTheme.surfaceRaised)
                    .task(id: notice) { try? await Task.sleep(nanoseconds: 3_000_000_000); if model.notice == notice { model.notice = nil } }
            }
            composer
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

    private var header: some View {
        HStack(spacing: 12) {
            ZStack {
                Circle().fill(KitTheme.accentSoft)
                Text(String(current.title.prefix(1))).font(.headline).foregroundStyle(KitTheme.accent)
            }
            .frame(width: 38, height: 38)
            VStack(alignment: .leading, spacing: 3) {
                Text(current.title).font(.headline).lineLimit(1)
                HStack(spacing: 6) {
                    Text(current.phone).font(.caption.monospacedDigit()).foregroundStyle(KitTheme.textSecondary)
                        .environment(\.layoutDirection, .leftToRight).textSelection(.enabled)
                    if current.needsSupport { KitChip(text: "تحتاج دعم", tint: KitTheme.danger) }
                    KitChip(text: current.isHuman ? "بشري" : "بوت", tint: current.isHuman ? KitTheme.info : KitTheme.textSecondary)
                    if current.isClosed { KitChip(text: "مغلقة", tint: KitTheme.textSecondary) }
                }
            }
            Spacer(minLength: 8)
            Button { Task { await model.setMode(!current.isHuman) } } label: {
                Label(current.isHuman ? "رجّعها للبوت" : "استلمها بشرياً", systemImage: current.isHuman ? "bolt.horizontal" : "person.fill")
            }
            .disabled(model.acting)
            Menu {
                Button { confirmRating = true } label: { Label("اطلب تقييماً", systemImage: "star") }.disabled(model.acting)
                if let tel = AdminLogic.telURL(current.phone) { Button { AdminOpen.url(tel) } label: { Label("اتصال", systemImage: "phone") } }
                Button { AdminOpen.copy(current.phone) } label: { Label("انسخ الرقم", systemImage: "doc.on.doc") }
                Divider()
                Button(role: .destructive) { confirmClose = true } label: { Label("أغلق المحادثة", systemImage: "xmark.circle") }.disabled(model.acting)
                Divider()
                Button { shell.showWeb(true) } label: { Label("افتح الدعم في الويب", systemImage: "globe") }
            } label: { Image(systemName: "ellipsis.circle") }
            .menuStyle(.borderlessButton).fixedSize()
            .accessibilityLabel("خيارات المحادثة")
        }
        .padding(.horizontal, KitTheme.Space.l).padding(.vertical, 10)
        .background(.bar)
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
                .frame(maxWidth: 780)
                .frame(maxWidth: .infinity)
            }
            .onAppear { scrollToEnd(t, proxy, animated: false) }
            .onChange(of: t.messages.last?.id) { _, _ in scrollToEnd(t, proxy, animated: true) }
        }
    }

    private func scrollToEnd(_ t: WAThread, _ proxy: ScrollViewProxy, animated: Bool) {
        guard let last = t.messages.last?.id else { return }
        if animated { withAnimation(KitMotion.quick) { proxy.scrollTo(last, anchor: .bottom) } } else { proxy.scrollTo(last, anchor: .bottom) }
    }

    private func send() {
        let text = draft
        Task { if await model.send(text) { draft = "" } }
    }

    private var composer: some View {
        VStack(spacing: 8) {
            if let q = thread.value?.quickReplies, !q.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(q) { reply in
                            Button { draft = reply.text; focused = true } label: {
                                Text(reply.title).font(.footnote.weight(.semibold))
                                    .padding(.horizontal, 12).padding(.vertical, 6)
                                    .background(Capsule().fill(KitTheme.accentSoft)).foregroundStyle(KitTheme.accent)
                            }
                            .buttonStyle(KitPress())
                            .help(reply.text)
                        }
                    }
                    .padding(.horizontal, KitTheme.Space.l)
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("اكتب ردّاً… (Return للإرسال، ⌥Return لسطر جديد)", text: $draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .lineLimit(1...6)
                    .focused($focused)
                    .onSubmit(send)
                    .padding(.horizontal, 12).padding(.vertical, 9)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(KitTheme.surface))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(focused ? KitTheme.accent.opacity(0.6) : KitTheme.separator, lineWidth: focused ? 1 : 0.5))
                Button(action: send) {
                    Group {
                        if model.sending { ProgressView().controlSize(.small) } else { Label("إرسال", systemImage: "paperplane.fill") }
                    }
                    .frame(minWidth: 64)
                }
                .buttonStyle(.borderedProminent).tint(KitTheme.brand).controlSize(.large)
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.sending)
            }
            .padding(.horizontal, KitTheme.Space.l)
        }
        .padding(.vertical, 10)
        .background(.bar)
    }
}
