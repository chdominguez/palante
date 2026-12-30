import Foundation
import Security

/// The token this phone got from each server. It stays in the Keychain of this device, out of backups,
/// and can be read with the screen locked so that the app can look for new cards.
nonisolated enum Keys {
    private static func query(_ origin: URL) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "device-token", kSecAttrAccount: origin.absoluteString]
    }

    static func read(_ origin: URL) -> String? {
        var found: CFTypeRef?
        let asked = query(origin).merging([kSecReturnData: true]) { $1 }
        guard SecItemCopyMatching(asked as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func save(_ token: String, for origin: URL) throws {
        forget(origin)
        let item = query(origin).merging([kSecValueData: Data(token.utf8), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Trouble.failed }
    }

    static func forget(_ origin: URL) { SecItemDelete(query(origin) as CFDictionary) }
}
