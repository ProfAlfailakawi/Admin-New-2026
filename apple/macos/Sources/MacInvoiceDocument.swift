import SwiftUI
import AppKit
import PDFKit

// MARK: - The Mac's print and export of an invoice document
//
// The page itself (A4, whole rows, fixed paper colours) is shared with iOS: ios/App/App/Screens/InvoiceDocument.swift.

enum MacInvoiceFiles {
    static func clean() { InvoiceDocument.clean() }

    @MainActor
    static func file(for record: AdminRecord) -> URL? { InvoiceDocument.file(for: record) }

    @MainActor
    static func print(_ record: AdminRecord) {
        guard let data = InvoiceDocument.data(for: record), let doc = PDFDocument(data: data) else { failed(); return }
        let info = (NSPrintInfo.shared.copy() as? NSPrintInfo) ?? NSPrintInfo.shared
        info.topMargin = 0; info.bottomMargin = 0; info.leftMargin = 0; info.rightMargin = 0
        info.horizontalPagination = .fit; info.verticalPagination = .fit
        guard let op = doc.printOperation(for: info, scalingMode: .pageScaleToFit, autoRotate: false) else { failed(); return }
        op.jobTitle = record.id
        if let window = NSApp.keyWindow ?? NSApp.mainWindow { op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil) }
        else { op.run() }
    }

    @MainActor
    static func export(_ record: AdminRecord) {
        guard let data = InvoiceDocument.data(for: record) else { failed(); return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = InvoicePaging.fileName(for: record.id, isOrder: record.isOrder)
        panel.directoryURL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
        panel.canCreateDirectories = true
        panel.title = "تصدير PDF"
        panel.prompt = "تصدير"
        let finish: (NSApplication.ModalResponse) -> Void = { answer in
            guard answer == .OK, let url = panel.url else { return }
            do {
                try data.write(to: url, options: .atomic)
                ShellModel.shared.bridge.say("حُفظ «\(url.lastPathComponent)»", symbol: "doc.richtext.fill", file: url)
            } catch { failed() }
        }
        if let window = NSApp.keyWindow ?? NSApp.mainWindow { panel.beginSheetModal(for: window, completionHandler: finish) }
        else { finish(panel.runModal()) }
    }

    @MainActor
    private static func failed() {
        ShellModel.shared.bridge.say("تعذّر تجهيز المستند.", symbol: "exclamationmark.triangle.fill", isError: true)
    }
}

/// The record the menu bar's Print / Export / Quick Look act on (the one open in the window).
@MainActor
final class MacDocumentFocus: ObservableObject {
    static let shared = MacDocumentFocus()
    @Published var record: AdminRecord?
    /// Which screen put it there («invoices» / «orders»), so a screen leaving only clears its own.
    var owner: String?
    /// Set to show the Quick Look panel.
    @Published var preview: URL?

    func quickLook() {
        guard let record else { return }
        if let url = MacInvoiceFiles.file(for: record) { preview = url }
    }
}

