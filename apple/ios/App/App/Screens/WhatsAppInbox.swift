import Foundation
import Combine

// MARK: - دعم واتساب: how many conversations need a person (REST /api/whatsapp/conversations)
//
// The inbox itself is the page («دعم واتساب» has no native screen: AdminLogic.nativeDestinations).
// Only the count is read here, for the Mac Dock badge and the queue (AdminCompanion.updateInbox).

@MainActor
final class WhatsAppData: ObservableObject {
    static let shared = WhatsAppData()
    let list = KitResource<WAConversations>()
    private var native: AdminNative { AdminNative.shared }

    func loadList(force: Bool = false) async {
        await list.load(key: "wa-conversations", store: native.store, force: force) { [native] in
            try await native.api.get("/api/whatsapp/conversations", query: ["limit": "100"])
        }
        if let all = list.value?.conversations { AdminCompanion.shared.updateInbox(needsSupport: WALogic.needsSupportCount(all), onCard: WALogic.cardSupportCount(all)) }
    }
}
