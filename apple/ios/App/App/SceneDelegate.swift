import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        // SwiftUI shell (tab bar / sidebar) around the single Capacitor web view.
        #if DEBUG
        // Debug-only comparison switch: launch with `-NativeShellOff YES` to see the previous root.
        window?.rootViewController = UserDefaults.standard.bool(forKey: "NativeShellOff")
            ? MainViewController() : ShellHostingController()
        #else
        window?.rootViewController = ShellHostingController()
        #endif
        window?.makeKeyAndVisible()
        // Face ID / passcode lock: off unless turned on in Settings; a cold start locks when it is on.
        AppLock.shared.sceneConnected(windowScene)

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        // Launched from a Home Screen quick action, an alturathadmin:// link, a Spotlight result or a universal link (see ShellModel, AdminCompanion).
        if let item = connectionOptions.shortcutItem { _ = ShellModel.handle(shortcut: item) }
        for url in connectionOptions.urlContexts { _ = AdminCompanion.shared.handle(url: url.url) }
        for activity in connectionOptions.userActivities { _ = AdminCompanion.shared.handle(activity: activity) || ShellModel.handle(activity: activity) }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        // alturathadmin://open/<screen> (widgets) is the shell's own; every other URL goes on as before.
        let others = URLContexts.filter { !AdminCompanion.shared.handle(url: $0.url) }
        if !others.isEmpty { SceneDelegateProxy.shared.scene(scene, openURLContexts: others) }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        if AdminCompanion.shared.handle(activity: userActivity) || ShellModel.handle(activity: userActivity) { return }
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    // App lock: the content is covered while away, and the time away decides whether it asks (AppLock).
    func sceneDidEnterBackground(_ scene: UIScene) {
        if let s = scene as? UIWindowScene { AppLock.shared.sceneDidEnterBackground(s) }
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        if let s = scene as? UIWindowScene { AppLock.shared.sceneWillEnterForeground(s) }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        if let s = scene as? UIWindowScene { AppLock.shared.sceneDidBecomeActive(s) }
    }

    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(ShellModel.handle(shortcut: shortcutItem))
    }
}
