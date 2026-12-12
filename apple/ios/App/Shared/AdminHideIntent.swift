import AppIntents

// MARK: - Live Activity button: «إخفاء»
//
// Compiled into BOTH targets. A button on a Live Activity must run a `LiveActivityIntent`: the system performs it in the APP's
// process (also in the background, with the phone locked), never in the widget extension, so `AdminHideRouter` (set by the app
// at launch) is the app's own code. It hides this one event: the card goes, the server is told so it does not bring the same
// event back, and the third hidden event of a kind asks once whether to stop that kind. It changes nothing anywhere else:
// no order, no message, no payment. The parameters are a kind label and an opaque event id, never a name or a number.

enum AdminHideRouter {
    @MainActor static var hide: ((String, String) async -> Void)?
}

@available(iOS 17.0, *)
struct HideAdminCardIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "إخفاء"
    static let description = IntentDescription("يخفي بطاقة شاشة القفل لهذا الحدث فقط.")
    static let isDiscoverable = false

    @Parameter(title: "النوع") var moment: String
    @Parameter(title: "الحدث") var event: String

    init() {}
    init(moment: String, event: String) {
        self.moment = moment
        self.event = event
    }

    func perform() async throws -> some IntentResult {
        let moment = moment, event = event
        let hide = await MainActor.run { AdminHideRouter.hide }
        await hide?(moment, event)
        return .result()
    }
}
