import XCTest

/// The app against a real server with made-up agents: scripts/mac.sh demo
@MainActor final class ServerUITests: XCTestCase {
    private var app: XCUIApplication!
    private let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws { continueAfterFailure = false }

    private func connect(_ name: String, code: Bool = false) async throws {
        guard var address = ProcessInfo.processInfo.environment[name] else { throw XCTSkip("no \(name)") }
        if code { address = try await ask(address, "pair") }
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-fresh", "-taught", "YES", "-alerts", "NO"]
        app.launch()
        type(address)
    }
    private func type(_ address: String) {
        XCTAssert(app.buttons["other"].waitForExistence(timeout: 8))
        app.buttons["other"].tap()
        let field = app.descendants(matching: .any)["address"].firstMatch
        XCTAssert(field.waitForExistence(timeout: 8))
        field.typeText(address + "\n")
    }
    @discardableResult private func ask(_ address: String, _ what: String) async throws -> String {
        String(decoding: try await URLSession.shared.data(from: URL(string: "\(address)/demo/\(what)")!).0, as: UTF8.self)
    }
    private func lane(_ name: String) -> XCUIElement { app.descendants(matching: .any)["lane-\(name)"].firstMatch }
    private func drag(_ element: XCUIElement, _ dx: CGFloat, _ dy: CGFloat, from: CGVector = .init(dx: 0.1, dy: 0.5)) {
        // The distances are those of a phone. A lane of an iPad is longer, and so is its push.
        let dx = dx * max(1, element.frame.width / 362)
        let start = element.coordinate(withNormalizedOffset: from)
        start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: dx, dy: dy)), withVelocity: 700, thenHoldForDuration: 0.05)
    }
    private func swipeUp() {
        let start = app.windows.firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.6))
        start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: 0, dy: -260)), withVelocity: 900, thenHoldForDuration: 0)
    }
    private func question(_ text: String, line: UInt = #line) {
        let found = app.staticTexts.matching(identifier: "question").matching(NSPredicate(format: "label == %@", text)).firstMatch
        let seen = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: found)
        XCTAssertEqual(XCTWaiter.wait(for: [seen], timeout: 15), .completed, text, line: line)
    }

    func testTheWholeWayWithAServer() async throws {
        try await connect("DEMO", code: true)
        question("Merge the parser?")
        app.descendants(matching: .any)["media"].firstMatch.tap()
        XCTAssert(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'parser.ts'")).firstMatch.waitForExistence(timeout: 8))
        app.buttons["close"].tap()
        question("Merge the parser?")
        drag(lane("Wait"), 260, 0)
        question("Red or blue?")
        app.buttons["undo"].tap()
        question("Merge the parser?")
        // Not now, and back.
        drag(lane("other"), 0, -260, from: .init(dx: 0.5, dy: 0.5))
        question("Red or blue?")
        drag(app.descendants(matching: .any)["media"].firstMatch, 0, 260, from: .init(dx: 0.5, dy: 0.5))
        question("Merge the parser?")
        // Ask: it leaves, and comes back with the reply.
        drag(lane("Merge #42"), -170, 0, from: .init(dx: 0.7, dy: 0.5))
        let words = app.descendants(matching: .any)["words"].firstMatch
        XCTAssert(words.waitForExistence(timeout: 5))
        words.typeText("Why did e2e fail?")
        drag(app.descendants(matching: .any)["send"].firstMatch, 260, 0)
        question("Red or blue?")
        // Once the reply is in, that card goes before the rest.
        let back = expectation(for: NSPredicate(format: "value == '6'"), evaluatedWith: app.descendants(matching: .any)["count"].firstMatch)
        XCTAssertEqual(XCTWaiter.wait(for: [back], timeout: 15), .completed)
        drag(lane("Blue"), 260, 0)
        question("Merge the parser?")
        XCTAssert(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'flaky link test'")).firstMatch.waitForExistence(timeout: 8))
        drag(lane("Merge #42"), 330, 0)
        question("What is the guide called?")
        lane("other").tap()
        XCTAssert(words.waitForExistence(timeout: 5))
        words.typeText("Field guide")
        drag(app.descendants(matching: .any)["send"].firstMatch, 260, 0)
        // Options with a picture each, drawn from a file of the server.
        XCTAssert(app.descendants(matching: .any)["post-Side panel"].firstMatch.waitForExistence(timeout: 15))
        for name in ["Side panel", "Top bar", "Bottom sheet"] {
            swipeUp()
            XCTAssert(app.descendants(matching: .any)["shot-\(name)"].firstMatch.waitForExistence(timeout: 15), name)
        }
        swipeUp()
        question("Where do the filters go?")
        drag(lane("Top bar"), 260, 0)
        // Loose ends go last.
        question("2 things left")
        drag(lane("Go on with it"), 260, 0)
        // Finished work goes after everything.
        question("3 finished")
        drag(lane("Close all 3"), 330, 0)
        XCTAssert(app.staticTexts["all-clear"].waitForExistence(timeout: 8))
    }

    func testACodeWorksOnceAndARemovedPhoneIsOut() async throws {
        try await connect("DEMO", code: true)
        XCTAssert(app.staticTexts["question"].firstMatch.waitForExistence(timeout: 15) || app.staticTexts["all-clear"].exists)
        // It is the phone's own token that opens now, and not the login of the proxy.
        try await ask(ProcessInfo.processInfo.environment["DEMO"]!, "remove")
        XCTAssert(app.staticTexts["Signed out"].waitForExistence(timeout: 10))
        app.terminate()
        app.launch()
        type("http://localhost:4190/#pair=notacodeatallnotacode")
        XCTAssert(app.staticTexts["Code expired. Get a new one"].waitForExistence(timeout: 10))
    }

    func testSigningIn() async throws {
        try await connect("DEMO_SIGN_IN")
        let github = app.buttons["with-github"]
        XCTAssert(github.waitForExistence(timeout: 10))
        github.tap()
        // In the language of the phone, not of the app.
        let go = system.buttons.matching(NSPredicate(format: "label IN {'Continue', 'Continuar'}")).firstMatch
        XCTAssert(go.waitForExistence(timeout: 20))
        go.tap()
        question("Merge the parser?")
        // The session outlives the app.
        app.terminate()
        app.launchArguments.removeAll { $0 == "-fresh" }
        app.launch()
        question("Merge the parser?")
        app.buttons["settings"].tap()
        app.buttons["Disconnect"].tap()
        XCTAssert(app.buttons["other"].waitForExistence(timeout: 10))
    }
}
