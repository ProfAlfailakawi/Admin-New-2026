import SwiftUI

// MARK: - الإعدادات (⌘,)

struct MacSettingsView: View {
    @ObservedObject private var shell = ShellModel.shared
    @ObservedObject private var native = AdminNative.shared
    @State private var confirmErase = false
    @Binding var showsMenuBar: Bool
    @State private var erasing = false

    private var version: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        return b.isEmpty ? v : "\(v) (\(b))"
    }

    var body: some View {
        Form {
            Section {
                Picker("المظهر", selection: Binding(get: { shell.theme }, set: { shell.setTheme($0) })) {
                    ForEach(KitThemeMode.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
            } header: {
                Text("المظهر")
            } footer: {
                Text("«تلقائي» يتبع مظهر الجهاز. الاختيار نفسه يُطبَّق على الموقع داخل النافذة.")
            }

            Section {
                Toggle("أظهر «ما ينتظر» في شريط القوائم", isOn: $showsMenuBar)
            } footer: {
                Text("عدد طلبات الموقع التي تنتظر الدفع ومحادثات واتساب التي تحتاج رداً، بلا أسماء ولا مبالغ.")
            }

            Section("الحساب") {
                if shell.signedIn {
                    LabeledContent("الحساب", value: native.account?.email.isEmpty == false ? native.account!.email : "—")
                    LabeledContent("الصلاحية", value: native.role?.title ?? "—")
                    Button("الحساب وإعدادات الموقع…") { shell.choose(ShellModel.accountID) }
                } else {
                    Text("لم يُسجَّل الدخول بعد. استخدم زر «الدخول بحساب Google» في النافذة.")
                        .foregroundStyle(.secondary)
                }
            }

            Section {
                Button(role: .destructive) { confirmErase = true } label: {
                    if erasing { ProgressView().controlSize(.small) } else { Text("امسح بيانات الموقع من هذا الجهاز…") }
                }
                .disabled(erasing)
            } header: {
                Text("البيانات على هذا الجهاز")
            } footer: {
                Text("يمسح جلسة الدخول وما خزّنه الموقع والنسخة المحفوظة للعرض دون اتصال. بياناتك في السحابة لا تتأثر.")
            }

            Section("حول") {
                LabeledContent("التطبيق", value: ShellBrand.name)
                LabeledContent("الإصدار", value: version)
                LabeledContent("الموقع", value: AdminConfig.baseURL.host ?? "")
            }
        }
        .formStyle(.grouped)
        .frame(width: 480)
        .fixedSize(horizontal: false, vertical: true)
        .confirmationDialog("تمسح بيانات الموقع من هذا الجهاز؟", isPresented: $confirmErase, titleVisibility: .visible) {
            Button("امسح وسجّل الخروج", role: .destructive) {
                erasing = true
                Task {
                    await native.session.signOutLocally()
                    await shell.bridge.eraseWebsiteData()
                    erasing = false
                }
            }
            Button("تراجع", role: .cancel) {}
        } message: {
            Text("ستحتاج إلى تسجيل الدخول مرة أخرى. لا يمكن التراجع عن المسح.")
        }
        .onChange(of: showsMenuBar) { value in
            UserDefaults.standard.set(value, forKey: "menuBarQueue")
        }
    }
}

extension KitSession {
    /// Nothing of the person stays in the native cache (the page's own sign-out is the page's).
    func signOutLocally() async {
        setIdentity(nil)
        store.eraseAll()
        UserDefaults.standard.removeObject(forKey: "alturath.native.account")
    }
}
