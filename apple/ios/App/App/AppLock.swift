import UIKit
import SwiftUI
import LocalAuthentication

/// قفل التطبيق (Face ID / Touch ID ورمز الجهاز احتياطيًا) لأن اللوحة تعرض بيانات مالية.
///
/// - Off by default: it is turned on in the iOS Settings app (Settings.bundle «قفل التطبيق», AppLockPolicy keys),
///   so the App Review demo and anyone who never turns it on see no change.
/// - When on: the app locks on a cold start and after it has been in the background for the chosen time
///   («القفل بعد»: فورًا، دقيقة، 5 دقائق، 15 دقيقة). While it is away its content is covered, so the app
///   switcher's snapshot shows no figures.
/// - `.deviceOwnerAuthentication`: biometrics first, then the device passcode, so the owner is never shut out.
///   A device without a passcode is never locked (AppLockPolicy.shouldLock). Nothing leaves the device.
/// - Same shape as haris-one's AppLock (cover on background, time away decides, one prompt per return),
///   driven natively here instead of by the page.
@MainActor
final class AppLock: ObservableObject {
    static let shared = AppLock()

    enum Phase { case open, covered, locked }
    @Published private(set) var phase: Phase = .open
    @Published private(set) var failed = false

    private var backgroundedAt: Date?
    private var started = false
    private var prompted = false
    private var authenticating = false
    private var cover: UIWindow?

    private var defaults: UserDefaults { .standard }
    var enabled: Bool { defaults.bool(forKey: AppLockPolicy.enabledKey) }
    private var delay: TimeInterval { AppLockPolicy.delay(defaults.object(forKey: AppLockPolicy.delayKey)) }
    private var canAuthenticate: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) }

    /// The way this device opens the app, read when it locks: «Face ID», «Touch ID», «Optic ID» or the passcode.
    @Published private(set) var method: (name: String, symbol: String) = ("رمز الجهاز", "lock.open")

    private func readMethod() {
        let c = LAContext()
        _ = c.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
        switch c.biometryType {
        case .faceID: method = ("Face ID", "faceid")
        case .touchID: method = ("Touch ID", "touchid")
        default:
            if #available(iOS 17.0, *), c.biometryType == .opticID { method = ("Optic ID", "opticid") }
            else { method = ("رمز الجهاز", "lock.open") }
        }
    }

    // MARK: Scene lifecycle (SceneDelegate)

    /// First scene of this run: a cold start locks when the lock is on.
    func sceneConnected(_ scene: UIWindowScene) {
        guard !started else { return }
        started = true
        decide(scene, backgroundedAt: nil)
    }

    func sceneDidEnterBackground(_ scene: UIWindowScene) {
        backgroundedAt = backgroundedAt ?? Date()
        prompted = false
        guard enabled else { return }
        if phase == .open { phase = .covered }
        show(in: scene)
    }

    func sceneWillEnterForeground(_ scene: UIWindowScene) {
        let since = backgroundedAt
        backgroundedAt = nil
        if phase == .locked { show(in: scene); return }
        decide(scene, backgroundedAt: since ?? Date())
    }

    func sceneDidBecomeActive(_ scene: UIWindowScene) {
        // Ask once per return; after a cancel the «افتح» button stays.
        guard phase == .locked, !prompted else { return }
        prompted = true
        unlock()
    }

    // MARK: Unlock

    func unlock() {
        guard phase == .locked, !authenticating else { return }
        let context = LAContext()
        context.localizedCancelTitle = "إلغاء"
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // The passcode was removed while the app was locked: open rather than shut the owner out.
            open()
            return
        }
        authenticating = true
        failed = false
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "افتح إدارة التراث") { ok, err in
            Task { @MainActor in
                let me = AppLock.shared
                me.authenticating = false
                if ok { me.open(); return }
                switch (err as? LAError)?.code {
                case .passcodeNotSet: me.open()
                case .userCancel, .appCancel, .systemCancel, .userFallback: break
                default: me.failed = true
                }
            }
        }
    }

    // MARK: Cover window

    private func decide(_ scene: UIWindowScene, backgroundedAt since: Date?) {
        if AppLockPolicy.shouldLock(enabled: enabled, canAuthenticate: canAuthenticate, backgroundedAt: since, now: Date(), delay: delay) {
            phase = .locked
            prompted = false
            readMethod()
            show(in: scene)
        } else {
            open()
        }
    }

    private func open() {
        phase = .open
        failed = false
        guard let w = cover else { return }
        cover = nil
        let main = w.windowScene?.windows.first { $0 !== w && !$0.isHidden }
        if UIAccessibility.isReduceMotionEnabled {
            w.isHidden = true
            main?.makeKey()
        } else {
            UIView.animate(withDuration: 0.18, animations: { w.alpha = 0 }, completion: { _ in
                w.isHidden = true
                main?.makeKey()
            })
        }
    }

    private func show(in scene: UIWindowScene) {
        if let w = cover, w.windowScene === scene {
            w.alpha = 1
            w.isHidden = false
            if phase == .locked { w.makeKey() }
            return
        }
        let w = UIWindow(windowScene: scene)
        w.windowLevel = .alert + 1
        let host = UIHostingController(rootView: AppLockView(lock: self))
        host.view.backgroundColor = UIColor(named: "ShellBackground") ?? .systemBackground
        w.rootViewController = host
        w.overrideUserInterfaceStyle = scene.windows.first?.overrideUserInterfaceStyle ?? .unspecified
        w.isHidden = false
        if phase == .locked { w.makeKey() }
        cover = w
    }
}

/// What the cover shows: the app's name and, when locked, how to open it. No figures, no page behind it.
struct AppLockView: View {
    @ObservedObject var lock: AppLock

    var body: some View {
        ZStack {
            Color("ShellBackground").ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "lock.fill")
                    .font(.system(size: 40, weight: .regular))
                    .foregroundStyle(Color("ShellAccent"))
                    .accessibilityHidden(true)
                Text("إدارة التراث")
                    .font(.title2.weight(.bold))
                if lock.phase == .locked {
                    Text(lock.failed ? "لم يتم التحقق. حاول مرة أخرى." : "التطبيق مقفل لحماية البيانات المالية.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Button {
                        lock.unlock()
                    } label: {
                        Label("افتح بـ \(lock.method.name)", systemImage: lock.method.symbol)
                            .font(.body.weight(.semibold))
                            .frame(minWidth: 200, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Color("ShellAccent"))
                }
            }
            .padding(32)
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
    }
}
