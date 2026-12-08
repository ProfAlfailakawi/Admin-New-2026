// swift-tools-version:5.9
// Unit tests for the native screens' logic (cookies, JSON, cache, session, invoices/orders, WhatsApp models).
// The sources are symlinks to the app's own files, so the tests run the code that ships.
// Run: cd apple/NativeTests && swift test
import PackageDescription

let package = Package(
    name: "NativeCore",
    platforms: [.macOS(.v13), .iOS(.v16)],
    targets: [
        .target(name: "NativeKit", path: "Sources/NativeKit"),
        .target(name: "AdminLogic", path: "Sources/AdminLogic"),
        // The Mac app's own decisions (navigation list, Google sign-in requests, invoice paging): apple/macos/Sources/Logic.
        .target(name: "MacLogic", path: "Sources/MacLogic"),
        .testTarget(name: "NativeCoreTests", dependencies: ["NativeKit", "AdminLogic", "MacLogic"], path: "Tests/NativeCoreTests"),
    ]
)
