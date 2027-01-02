import Foundation
import Testing
@testable import Deck

/// App Store Connect takes no build without it.
@Suite struct PrivacyTests {
    @Test func theManifestSaysWhySettingsAreRead() throws {
        let place = try #require(Bundle.main.url(forResource: "PrivacyInfo", withExtension: "xcprivacy"))
        let manifest = try #require(try PropertyListSerialization.propertyList(from: Data(contentsOf: place), format: nil) as? [String: Any])
        let used = manifest["NSPrivacyAccessedAPITypes"] as? [[String: Any]] ?? []
        #expect(used.contains { $0["NSPrivacyAccessedAPIType"] as? String == "NSPrivacyAccessedAPICategoryUserDefaults" && $0["NSPrivacyAccessedAPITypeReasons"] as? [String] == ["CA92.1"] })
    }
}
