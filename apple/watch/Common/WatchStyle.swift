import SwiftUI

// MARK: - The admin app's identity on the watch
//
// The shell's own tokens (`AdminPalette` in apple/ios/App/Shared/AdminShared.swift, the widgets and the Live Activity: DESIGN.md): the
// deep green ground, the mint and the amber. The wrist keeps a black ground; the colours are for a touch only. No logo is drawn.

enum AdminWatchStyle {
    /// The shell's mint (text on dark).
    static let mint = Color(red: 0.373, green: 0.749, blue: 0.525)
    /// The shell's amber.
    static let amber = Color(red: 0.91, green: 0.69, blue: 0.29)
    /// The shell's deep green, for a card's fill.
    static let deep = Color(red: 0.059, green: 0.239, blue: 0.122)
    /// DESIGN.md's danger on dark (#f0a39d), the colour of an alert.
    static let danger = Color(red: 0.941, green: 0.639, blue: 0.616)

    static let theme = WatchKitTheme(accent: mint, highlight: amber, card: deep.opacity(0.7))

    static func color(_ tone: AdminWristFace.Tone) -> Color {
        switch tone {
        case .calm: return theme.accent
        case .near: return theme.near
        case .call: return theme.late
        }
    }
}

/// The widget kinds, shared by the app (which reloads them) and the widget extension (which draws them).
enum AdminWatchKinds {
    static let face = "AdminWatchFace"
    static let stack = "AdminWatchStack"
}

extension View {
    func watchLanguage(_ text: AdminWatchText) -> some View { watchLanguage(arabic: text.arabic) }
}
