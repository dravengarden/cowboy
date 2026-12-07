import AppKit

enum CowboyOpener {
    private static let desktopBundleIdentifiers = [
        "top.thundersparrow.matrix",
        "top.thundersparrow.cowboy",
    ]

    static func open(controllerURL: URL?) {
        guard let applicationURL = desktopBundleIdentifiers.compactMap({
            NSWorkspace.shared.urlForApplication(withBundleIdentifier: $0)
        }).first else {
            if let controllerURL {
                NSWorkspace.shared.open(controllerURL)
            }
            return
        }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        NSWorkspace.shared.openApplication(
            at: applicationURL,
            configuration: configuration
        ) { _, error in
            if error != nil, let controllerURL {
                NSWorkspace.shared.open(controllerURL)
            }
        }
    }
}
