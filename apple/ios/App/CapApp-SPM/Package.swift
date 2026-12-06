// swift-tools-version: 5.9
import PackageDescription

// DO NOT MODIFY THIS FILE - managed by Capacitor CLI commands
let package = Package(
    name: "CapApp-SPM",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "CapApp-SPM",
            targets: ["CapApp-SPM"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "8.6.0"),
        .package(name: "CapacitorApp", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/app"),
        .package(name: "CapacitorBrowser", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/browser"),
        .package(name: "CapacitorHaptics", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/haptics"),
        .package(name: "CapacitorNetwork", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/network"),
        .package(name: "CapacitorPreferences", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/preferences"),
        .package(name: "CapacitorPushNotifications", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/push-notifications"),
        .package(name: "CapacitorShare", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/share"),
        .package(name: "CapacitorSplashScreen", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/splash-screen"),
        .package(name: "CapacitorStatusBar", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capacitor/status-bar"),
        .package(name: "CapgoCapacitorSocialLogin", path: "../../../../../../../../Users/prof.ahmadalfailakawi/Admin-New-2026/apple/node_modules/@capgo/capacitor-social-login")
    ],
    targets: [
        .target(
            name: "CapApp-SPM",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm"),
                .product(name: "CapacitorApp", package: "CapacitorApp"),
                .product(name: "CapacitorBrowser", package: "CapacitorBrowser"),
                .product(name: "CapacitorHaptics", package: "CapacitorHaptics"),
                .product(name: "CapacitorNetwork", package: "CapacitorNetwork"),
                .product(name: "CapacitorPreferences", package: "CapacitorPreferences"),
                .product(name: "CapacitorPushNotifications", package: "CapacitorPushNotifications"),
                .product(name: "CapacitorShare", package: "CapacitorShare"),
                .product(name: "CapacitorSplashScreen", package: "CapacitorSplashScreen"),
                .product(name: "CapacitorStatusBar", package: "CapacitorStatusBar"),
                .product(name: "CapgoCapacitorSocialLogin", package: "CapgoCapacitorSocialLogin")
            ]
        )
    ]
)
