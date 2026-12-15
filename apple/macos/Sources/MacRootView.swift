import SwiftUI
import AppKit
import WebKit
import QuickLook

// MARK: - The window

struct MacRootView: View {
    @ObservedObject private var shell = ShellModel.shared
    @ObservedObject private var host = ShellModel.shared.bridge
    @ObservedObject private var native = AdminNative.shared
    @ObservedObject private var focus = MacDocumentFocus.shared
    @SceneStorage("mac.sidebar.hidden") private var sidebarHidden = false
    @State private var columns: NavigationSplitViewVisibility = .all
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var screen: AdminScreen? { shell.nativeScreen(role: native.role) }
    private var canToggle: Bool { shell.selection.map { shell.hasNativeScreen($0, role: native.role) } ?? false }

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            MacSidebar()
                .navigationSplitViewColumnWidth(min: 224, ideal: 256, max: 320)
        } detail: {
            MacDetail(screen: screen)
                .toolbar { toolbar }
        }
        .navigationTitle(shell.signedIn ? shell.label(for: shell.selection) : ShellBrand.name)
        .navigationSubtitle(subtitle)
        .tint(KitTheme.accent)
        .sheet(item: $host.popup) { MacPopupSheet(popup: $0) }
        .quickLookPreview($focus.preview)
        .overlay(alignment: .bottom) { MacToastView(toast: $host.toast).padding(.bottom, 18) }
        .onAppear { columns = sidebarHidden ? .detailOnly : .all }
        .onChange(of: columns) { _, new in sidebarHidden = (new == .detailOnly) }
        .animation(KitMotion.animation(KitMotion.pageAnimation, reduce: reduceMotion), value: screen)
    }

    private var subtitle: String {
        guard shell.signedIn else { return "" }
        if screen != nil { return "شاشة أصلية" }
        return native.role?.title ?? ""
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .navigation) {
            if screen == nil {
                Button { host.back() } label: { Label("السابق", systemImage: "chevron.backward") }
                    .disabled(!host.canGoBack).help("السابق (⌘[)")
                Button { host.forward() } label: { Label("التالي", systemImage: "chevron.forward") }
                    .disabled(!host.canGoForward).help("التالي (⌘])")
            }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            if canToggle {
                Button { shell.showWeb(screen != nil) } label: {
                    Label(screen != nil ? "افتح في الويب" : "الشاشة الأصلية", systemImage: screen != nil ? "globe" : "macwindow")
                }
                .help(screen != nil ? "افتح هذه الشاشة في الموقع للتعديل والدفع والحذف (⇧⌘O)" : "ارجع إلى الشاشة الأصلية (⇧⌘O)")
            }
            if screen == nil, shell.signedIn, shell.canSearch {
                Button { shell.openSearch() } label: { Label("بحث سريع", systemImage: "magnifyingglass") }.help("بحث سريع (⌘F)")
            }
            if screen != nil || host.failure == nil {
                Button { shell.refresh() } label: { Label("تحديث", systemImage: "arrow.clockwise") }.help("تحديث (⌘R)")
            }
        }
    }
}

// MARK: - Sidebar

private struct MacSidebar: View {
    @ObservedObject private var shell = ShellModel.shared
    @ObservedObject private var native = AdminNative.shared

    var body: some View {
        Group {
            if shell.signedIn { sections } else { signedOut }
        }
        .safeAreaInset(edge: .top, spacing: 0) { MacBrandHeader(role: shell.signedIn ? native.role : nil) }
        .safeAreaInset(edge: .bottom, spacing: 0) { if shell.signedIn { account } }
    }

    private var sections: some View {
        List(selection: Binding(get: { shell.selection }, set: { shell.choose($0) })) {
            ForEach(shell.grouped(), id: \.title) { group in
                if group.title.isEmpty {
                    Section { rows(group.items) }
                } else {
                    Section(group.title) { rows(group.items) }
                }
            }
        }
        .listStyle(.sidebar)
    }

    private func rows(_ items: [ShellNavItem]) -> some View {
        ForEach(items) { item in
            Label {
                Text(item.label)
            } icon: {
                Image(systemName: item.symbol)
            }
            .badge(item.badge)
            .tag(item.id)
            .help(shell.hasNativeScreen(item.id, role: native.role) ? "\(item.label) — شاشة أصلية" : item.label)
        }
    }

    private var signedOut: some View {
        VStack(spacing: 14) {
            Spacer(minLength: 0)
            ZStack {
                Circle().fill(KitTheme.accent.opacity(0.10)).frame(width: 72, height: 72)
                Circle().strokeBorder(ShellBrand.gold.opacity(0.55), lineWidth: 1).frame(width: 72, height: 72)
                Image(systemName: "lock.fill").font(.system(size: 26, weight: .light)).foregroundStyle(KitTheme.accent)
            }
            .accessibilityHidden(true)
            Text("سجّل الدخول للمتابعة").font(KitTheme.headline())
            Text("اضغط «الدخول بحساب Google» في الصفحة. تفتح نافذة الدخول الآمنة من النظام، ثم تظهر هنا أقسام حسابك.")
                .font(.callout).foregroundStyle(KitTheme.textSecondary).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .kitReveal()
    }

    private var account: some View {
        MacHoverButton(action: { shell.choose(ShellModel.accountID) }) {
            HStack(spacing: 10) {
                ZStack {
                    Circle().fill(KitTheme.accentSoft)
                    Text(String((native.account?.email ?? "").prefix(1)).uppercased())
                        .font(.system(size: 13, weight: .bold, design: .rounded)).foregroundStyle(KitTheme.accent)
                }
                .frame(width: 28, height: 28)
                VStack(alignment: .leading, spacing: 1) {
                    Text(native.account?.email ?? "").font(.caption.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                        .environment(\.layoutDirection, .leftToRight)
                    Text("الحساب وإعدادات الموقع").font(.caption2).foregroundStyle(KitTheme.textSecondary)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10).padding(.vertical, 8)
        }
        .padding(.horizontal, 10).padding(.bottom, 10)
        .help("الحساب وإعدادات الموقع")
    }
}

/// The app's mark and name over a hairline of the site's gold: the sidebar's signature.
private struct MacBrandHeader: View {
    let role: AdminRole?
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 11) {
                Image(nsImage: NSApplication.shared.applicationIconImage)
                    .resizable().interpolation(.high).frame(width: 40, height: 40)
                    .shadow(color: .black.opacity(0.18), radius: 5, y: 2)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(ShellBrand.name).font(.system(size: 15, weight: .bold, design: .rounded))
                    if let role { KitChip(text: role.title, tint: KitTheme.accent) }
                    else { Text("alturathkw.shop").font(.caption2).foregroundStyle(KitTheme.textSecondary) }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 12)
            LinearGradient(colors: [.clear, ShellBrand.gold.opacity(0.7), .clear], startPoint: .leading, endPoint: .trailing)
                .frame(height: 1).padding(.horizontal, 14)
        }
        .padding(.bottom, 4)
    }
}

// MARK: - Detail: the page, and a native screen over it when the destination has one

private struct MacDetail: View {
    let screen: AdminScreen?
    @ObservedObject private var shell = ShellModel.shared
    @ObservedObject private var host = ShellModel.shared.bridge
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            // The page never leaves the window: sign-in, the native screens' requests and printing all run in it.
            MacWebView(webView: host.mainView)
                .opacity(screen == nil ? 1 : 0)
                .accessibilityHidden(screen != nil)
            if let screen {
                MacNativeScreen(screen: screen)
                    .id(screen)
                    .transition(KitMotion.page(reduce: reduceMotion))
            }
            if screen == nil {
                if let failure = host.failure {
                    KitErrorView(error: failure, retry: { host.loadHome() })
                        .background(KitBackdrop())
                } else if !shell.pageReady {
                    MacLaunchView(progress: host.progress)
                        .transition(.opacity)
                }
            }
        }
        .overlay(alignment: .top) {
            if screen == nil, host.loading, shell.pageReady, host.failure == nil {
                ProgressView(value: min(1, max(0.05, host.progress)))
                    .progressViewStyle(.linear).tint(KitTheme.accent).frame(height: 2)
                    .accessibilityLabel("جارٍ التحميل")
            }
        }
        .animation(KitMotion.animation(.easeOut(duration: 0.3), reduce: reduceMotion), value: shell.pageReady)
    }
}

private struct MacNativeScreen: View {
    let screen: AdminScreen
    var body: some View {
        switch screen {
        case .invoices: MacRecordsScreen(mode: .invoices)
        case .orders: MacRecordsScreen(mode: .orders)
        }
    }
}

/// While the page loads for the first time: the app's own mark on its own backdrop, and how far the load is.
private struct MacLaunchView: View {
    let progress: Double
    var body: some View {
        VStack(spacing: 18) {
            Image(nsImage: NSApplication.shared.applicationIconImage)
                .resizable().interpolation(.high).frame(width: 96, height: 96)
                .shadow(color: .black.opacity(0.22), radius: 18, y: 8)
                .accessibilityHidden(true)
            Text(ShellBrand.name).font(.system(size: 22, weight: .bold, design: .rounded))
            ProgressView(value: min(1, max(0.04, progress)))
                .progressViewStyle(.linear).tint(ShellBrand.gold).frame(width: 180)
            Text("جارٍ فتح لوحة الإدارة…").font(.callout).foregroundStyle(KitTheme.textSecondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(KitBackdrop())
        .accessibilityElement(children: .combine)
    }
}

// MARK: - A popup the page opened: a real web view in a sheet of the same window

private struct MacPopupSheet: View {
    let popup: MacPopup
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("نافذة من الموقع").font(.headline)
                Spacer()
                Button("افتح في المتصفح") { if let url = popup.webView.url { NSWorkspace.shared.open(url) } }
                Button("إغلاق") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 16).padding(.vertical, 10)
            Divider()
            MacWebView(webView: popup.webView)
        }
        .frame(minWidth: 720, idealWidth: 920, minHeight: 520, idealHeight: 680)
    }
}

// MARK: - A short line at the bottom of the window (a saved file, a failed download)

private struct MacToastView: View {
    @Binding var toast: MacToast?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        Group {
            if let toast {
                HStack(spacing: 10) {
                    Image(systemName: toast.symbol).foregroundStyle(toast.isError ? KitTheme.danger : KitTheme.success)
                    Text(toast.text).font(.callout).lineLimit(2)
                    if let file = toast.file {
                        Button("أظهر في Finder") { NSWorkspace.shared.activateFileViewerSelecting([file]) }
                            .buttonStyle(.link)
                    }
                    Button { self.toast = nil } label: { Image(systemName: "xmark").font(.caption.weight(.bold)) }
                        .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("إغلاق")
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                .background(.regularMaterial, in: Capsule())
                .overlay(Capsule().strokeBorder(KitTheme.separator.opacity(0.8), lineWidth: 0.5))
                .shadow(color: .black.opacity(0.16), radius: 14, y: 6)
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                .task(id: toast.id) {
                    try? await Task.sleep(nanoseconds: 5_000_000_000)
                    if self.toast?.id == toast.id { self.toast = nil }
                }
            }
        }
        .animation(KitMotion.animation(KitMotion.spring, reduce: reduceMotion), value: toast)
    }
}

// MARK: - Mac touches shared by the native screens

/// A plain button whose surface answers the pointer.
struct MacHoverButton<Label: View>: View {
    var action: () -> Void
    @ViewBuilder var label: Label
    @State private var hovering = false
    var body: some View {
        Button(action: action) {
            label
                .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(KitTheme.accent.opacity(hovering ? 0.10 : 0)))
        }
        .buttonStyle(KitPress())
        .onHover { hovering = $0 }
        .animation(.easeOut(duration: 0.12), value: hovering)
    }
}

/// A card that lifts a little under the pointer (nothing moves with Reduce Motion: only the edge lights).
struct MacHoverLift: ViewModifier {
    @State private var hovering = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    func body(content: Content) -> some View {
        content
            .overlay(RoundedRectangle(cornerRadius: KitTheme.Radius.m, style: .continuous)
                .strokeBorder(ShellBrand.gold.opacity(hovering ? 0.55 : 0), lineWidth: 1))
            .offset(y: hovering && !reduceMotion ? -1.5 : 0)
            .onHover { hovering = $0 }
            .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: hovering)
    }
}

extension View {
    func macHoverLift() -> some View { modifier(MacHoverLift()) }
}
