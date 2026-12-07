import Foundation

public protocol InstallerPersistence: AnyObject {
    func loadSettings() -> InstallerSettings
    func saveSettings(_ settings: InstallerSettings)
    func loadHistory() -> [ActivityRecord]
    func saveHistory(_ history: [ActivityRecord])
    func loadPendingInstall() -> PendingInstall?
    func savePendingInstall(_ pending: PendingInstall?)
}

public final class UserDefaultsInstallerPersistence: InstallerPersistence, @unchecked Sendable {
    public static let legacyDomainName = "xyz.stormbird.cowboy.manager"

    private enum Key {
        static let settings = "installer.settings.v1"
        static let history = "installer.history.v1"
        static let pending = "installer.pending.v1"
        static let legacyMigrationCompleted = "installer.legacyMigrationCompleted.v1"
    }

    private static let migratableKeys = [
        Key.settings,
        Key.history,
        Key.pending,
    ]

    private let defaults: UserDefaults
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(
        defaults: UserDefaults = .standard,
        legacyDefaults: UserDefaults? = nil
    ) {
        self.defaults = defaults
        let resolvedLegacy: UserDefaults?
        if let legacyDefaults {
            resolvedLegacy = legacyDefaults
        } else if defaults === UserDefaults.standard,
                  Bundle.main.bundleIdentifier != Self.legacyDomainName
        {
            resolvedLegacy = UserDefaults(suiteName: Self.legacyDomainName)
        } else {
            resolvedLegacy = nil
        }
        if let resolvedLegacy {
            Self.migrateLegacyDefaultsIfNeeded(from: resolvedLegacy, to: defaults)
        }
    }

    /// One-time migration from the legacy `xyz.stormbird.cowboy.manager`
    /// `UserDefaults` domain to the Matrix Manager domain. Existing keys in the
    /// target domain are never overwritten, and the migration runs at most once.
    public static func migrateLegacyDefaultsIfNeeded(
        from legacy: UserDefaults,
        to target: UserDefaults
    ) {
        guard legacy !== target else { return }
        guard !target.bool(forKey: Key.legacyMigrationCompleted) else { return }
        for key in migratableKeys {
            if target.object(forKey: key) == nil, let data = legacy.data(forKey: key) {
                target.set(data, forKey: key)
            }
        }
        target.set(true, forKey: Key.legacyMigrationCompleted)
    }

    public func loadSettings() -> InstallerSettings {
        decode(InstallerSettings.self, forKey: Key.settings) ?? InstallerSettings()
    }

    public func saveSettings(_ settings: InstallerSettings) {
        encode(settings, forKey: Key.settings)
    }

    public func loadHistory() -> [ActivityRecord] {
        decode([ActivityRecord].self, forKey: Key.history) ?? []
    }

    public func saveHistory(_ history: [ActivityRecord]) {
        encode(history, forKey: Key.history)
    }

    public func loadPendingInstall() -> PendingInstall? {
        decode(PendingInstall.self, forKey: Key.pending)
    }

    public func savePendingInstall(_ pending: PendingInstall?) {
        guard let pending else {
            defaults.removeObject(forKey: Key.pending)
            return
        }
        encode(pending, forKey: Key.pending)
    }

    private func encode<T: Encodable>(_ value: T, forKey key: String) {
        if let data = try? encoder.encode(value) {
            defaults.set(data, forKey: key)
        }
    }

    private func decode<T: Decodable>(_ type: T.Type, forKey key: String) -> T? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? decoder.decode(type, from: data)
    }
}
