import Foundation

extension GlanceSource where Reading == AdminGlance {
    /// The app and its widgets open the same drawer of the shared keychain group.
    static var admin: GlanceSource<AdminGlance> {
        GlanceSource(vault: GlanceVault(service: AdminShared.service, accessGroup: AdminShared.accessGroup),
                     baseURL: URL(string: "https://admin.alturathkw.shop")!, path: "/api/widget")
    }
}
