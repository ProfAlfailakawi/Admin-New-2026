import AppIntents

// MARK: - Live Activity button: «استلمت المحادثة»
//
// Compiled into BOTH targets; the system runs `perform()` in the app's process, even in the background. It asks for the
// device to be unlocked, then the server (which checks that this phone belongs to the manager) hands them the WhatsApp
// conversation that has waited longest. No message is sent to anyone and nothing is spoken.

enum AdminClaimRouter {
    @MainActor static var claim: (() async -> Void)?
}

@available(iOS 17.0, *)
struct ClaimAdminConversationIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "استلمت المحادثة"
    static let description = IntentDescription("يستلم أقدم محادثة واتساب تحتاج موظفًا.")
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    func perform() async throws -> some IntentResult {
        let claim = await MainActor.run { AdminClaimRouter.claim }
        await claim?()
        return .result()
    }
}
