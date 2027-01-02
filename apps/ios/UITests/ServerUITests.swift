import XCTest
import notify

/// The app against a real server with made-up agents: scripts/mac.sh demo
@MainActor final class ServerUITests: XCTestCase {
    private var app: XCUIApplication!
    private let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws { continueAfterFailure = false }

    private func connect(_ name: String, code: Bool = false, alerts: Bool = false) async throws {
        guard var address = ProcessInfo.processInfo.environment[name] else { throw XCTSkip("no \(name)") }
        if code { address = try await ask(address, "pair") }
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-fresh", "-taught", "YES", "-ear", "YES"] + (alerts ? [] : ["-alerts", "NO"])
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
        start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: dx, dy: dy)), withVelocity: 700, thenHoldForDuration: dx == 0 ? 0.05 : dx < 300 ? 0.3 : 0.8)
    }
    private func swipe(_ dy: CGFloat) {
        let start = app.windows.firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: dy < 0 ? 0.6 : 0.3))
        start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: 0, dy: dy)), withVelocity: 900, thenHoldForDuration: 0)
    }
    /// Past what agents made, up to a question.
    private func reach(_ text: String, line: UInt = #line) {
        let found = app.staticTexts.matching(identifier: "question").matching(NSPredicate(format: "label == %@", text)).firstMatch
        for _ in 0..<12 {
            if found.waitForExistence(timeout: 2), found.isHittable { return }
            // Never past another question.
            if let other = app.staticTexts.matching(identifier: "question").allElementsBoundByIndex.first(where: \.isHittable) { return XCTFail("\(other.label) came before \(text)", line: line) }
            swipe(-260)
        }
        question(text, line: line)
    }
    private func question(_ text: String, line: UInt = #line) {
        let found = app.staticTexts.matching(identifier: "question").matching(NSPredicate(format: "label == %@", text)).firstMatch
        let seen = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: found)
        XCTAssertEqual(XCTWaiter.wait(for: [seen], timeout: 15), .completed, text, line: line)
    }

    func testTheWholeWayWithAServer() async throws {
        try await connect("DEMO", code: true)
        // Options with a picture each, drawn from a page of the server, and the question about them.
        for name in ["I drew three places for the filters", "Side panel", "Top bar", "Bottom sheet"] {
            XCTAssert(app.descendants(matching: .any)["post-\(name)"].firstMatch.waitForExistence(timeout: 15), name)
            swipe(-260)
        }
        reach("Where do the filters go?")
        XCTAssert(app.descendants(matching: .any)["post-Bottom sheet"].firstMatch.exists)
        // Answered by voice: "the second one" is what the server of the tests hears.
        let voice = app.descendants(matching: .any)["voice"].firstMatch
        voice.tap()
        let listens = expectation(for: NSPredicate(format: "value == '1'"), evaluatedWith: voice)
        XCTAssertEqual(XCTWaiter.wait(for: [listens], timeout: 10), .completed)
        sleep(1)
        notify_post("deck.speak")
        XCTAssert(app.buttons["undo"].waitForExistence(timeout: 10))
        // Its notice is where the button goes.
        XCTAssert(app.buttons["undo"].waitForNonExistence(timeout: 10))
        voice.tap()
        // The pictures of a letter.
        reach("When do I send it?")
        XCTAssert(app.descendants(matching: .any)["post-The whole letter"].firstMatch.exists)
        drag(lane("Today"), 330, 0)
        reach("Merge the parser?")
        var heard = ""
        for _ in 0..<10 where !heard.contains("Top bar") { sleep(1); heard = try await ask(ProcessInfo.processInfo.environment["DEMO"]!, "heard?id=list") }
        XCTAssert(heard.contains("Top bar"), "the agent got \(heard)")
        app.buttons["pull"].tap()
        XCTAssert(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'parser.ts'")).firstMatch.waitForExistence(timeout: 8))
        app.buttons["close"].tap()
        question("Merge the parser?")
        drag(lane("Wait"), 260, 0)
        app.buttons["undo"].tap()
        question("Merge the parser?")
        // Not now, and back.
        drag(lane("other"), 0, -260, from: .init(dx: 0.5, dy: 0.5))
        sleep(1)
        swipe(260)
        question("Merge the parser?")
        // Ask: it leaves, and comes back with the reply.
        drag(lane("Merge #42"), -170, 0, from: .init(dx: 0.7, dy: 0.5))
        let words = app.descendants(matching: .any)["words"].firstMatch
        XCTAssert(words.waitForExistence(timeout: 5))
        words.typeText("Why did e2e fail?")
        drag(app.descendants(matching: .any)["send"].firstMatch, 260, 0)
        reach("Red or blue?")
        // Once the reply is in, it goes before the rest, and that card after it.
        sleep(8)
        drag(lane("Blue"), 260, 0)
        XCTAssert(app.descendants(matching: .any)["post-A flaky link test"].firstMatch.waitForExistence(timeout: 8))
        reach("Merge the parser?")
        XCTAssert(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'flaky link test'")).firstMatch.waitForExistence(timeout: 8))
        drag(lane("Merge #42"), 330, 0)
        reach("What is the guide called?")
        lane("other").tap()
        XCTAssert(words.waitForExistence(timeout: 5))
        words.typeText("Field guide")
        drag(app.descendants(matching: .any)["send"].firstMatch, 260, 0)
        reach("2 things left")
        drag(lane("Go on with it"), 260, 0)
        // Finished work goes after everything.
        reach("4 finished")
        drag(lane("Close all 4"), 330, 0)
        XCTAssert(app.staticTexts["all-clear"].waitForExistence(timeout: 8))
    }

    func testACodeWorksOnceAndARemovedPhoneIsOut() async throws {
        try await connect("DEMO", code: true)
        XCTAssert(app.buttons["settings"].waitForExistence(timeout: 15))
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
        XCTAssert(app.descendants(matching: .any)["post-I drew three places for the filters"].firstMatch.waitForExistence(timeout: 20))
        // The session outlives the app.
        app.terminate()
        app.launchArguments.removeAll { $0 == "-fresh" }
        app.launch()
        XCTAssert(app.descendants(matching: .any)["post-I drew three places for the filters"].firstMatch.waitForExistence(timeout: 20))
        app.buttons["settings"].tap()
        app.buttons["Disconnect"].tap()
        XCTAssert(app.buttons["other"].waitForExistence(timeout: 10))
    }

    /// Until the server knows where to send them, and the app is closed.
    private func allow(_ demo: String) async throws {
        // A new simulator can take a minute to ask, and a tap while the question still comes in is lost. The button is in the language of the phone.
        let button = system.alerts.buttons.element(boundBy: 1)
        var phones = ""
        for _ in 0..<150 where phones != "phones: 1" {
            if button.exists { button.tap() }
            sleep(1)
            phones = try await ask(demo, "push")
        }
        XCTAssertEqual(phones, "phones: 1", "the server knows where to send them")
        sleep(3)
        XCUIDevice.shared.press(.home)
        // iOS shows no notice of the app in front, and it is that until it has closed.
        for _ in 0..<50 where app.state == .runningForeground { try await Task.sleep(for: .milliseconds(200)) }
        XCTAssertNotEqual(app.state, .runningForeground, "the app closes")
    }

    /// Without a token of its own: connected by the address alone, or signed anew so that it cannot read it.
    func testANoticeComesWithoutACode() async throws {
        guard let demo = ProcessInfo.processInfo.environment["DEMO"], try await ask(demo, "push") != "no" else { throw XCTSkip("no PUSH") }
        try await connect("DEMO", alerts: true)
        try await allow(demo)
        try await ask(demo, "say?id=sofa&text=" + "Both sofas fit.\n\nQ: Which sofa? | *Grey | Green".addingPercentEncoding(withAllowedCharacters: .alphanumerics)!)
        XCTAssert(system.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Which sofa?'")).firstMatch.waitForExistence(timeout: 30), "it arrives")
        try await ask(demo, "answer?id=sofa")
        // The next test has to give the address again.
        try await ask(demo, "remove")
    }

    /// With Apple in between: PUSH=<file> scripts/mac.sh demo, and PUSH_ENTITLEMENTS in Local.xcconfig.
    /// That a notice goes when its card is answered elsewhere needs a phone: a simulator never hands a quiet notice to its app.
    func testNoticesFromTheServer() async throws {
        guard let demo = ProcessInfo.processInfo.environment["DEMO"], try await ask(demo, "push") != "no" else { throw XCTSkip("no PUSH") }
        try await connect("DEMO", code: true, alerts: true)
        try await allow(demo)
        func say(_ agent: String, _ text: String) async throws { try await ask(demo, "say?id=\(agent)&text=\(text.addingPercentEncoding(withAllowedCharacters: .alphanumerics)!)") }
        func notice(_ text: String) -> XCUIElement { system.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch }
        func picture(_ name: String) { let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); shot.name = name; shot.lifetime = .keepAlways; add(shot) }

        // Answered from its button.
        try await say("lamp", "Both lamps fit.\n\nQ: Which lamp? | *Tall | Small")
        XCTAssert(notice("Which lamp?").waitForExistence(timeout: 30), "it arrives")
        picture("notice")
        notice("Which lamp?").press(forDuration: 1.5)
        let small = system.buttons["Small"].firstMatch
        XCTAssert(small.waitForExistence(timeout: 10), "a button for each option")
        picture("notice-buttons")
        small.tap()
        var heard = ""
        for _ in 0..<20 where !heard.contains("Small") { sleep(1); heard = try await ask(demo, "heard?id=lamp") }
        XCTAssert(heard.contains("Small"), "the agent got \(heard)")

        // Too late: somebody answered it meanwhile, and it says so.
        try await say("chair", "Both chairs fit.\n\nQ: Which chair? | *Oak | Pine")
        XCTAssert(notice("Which chair?").waitForExistence(timeout: 30))
        notice("Which chair?").press(forDuration: 1.5)
        let pine = system.buttons["Pine"].firstMatch
        XCTAssert(pine.waitForExistence(timeout: 10))
        try await ask(demo, "answer?id=chair")
        pine.tap()
        let late = system.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'No longer open' OR label CONTAINS %@", "Ya no está abierta")).firstMatch
        XCTAssert(late.waitForExistence(timeout: 20), "the answer did not get through")
        picture("notice-late")
        heard = try await ask(demo, "heard?id=chair")
        XCTAssertFalse(heard.contains("Pine"), heard)
        sleep(8)

        // A tap opens its card, also when the agent wrote it again.
        try await say("table", "Both tables fit.\n\nQ: Which table? | *Round | Square")
        XCTAssert(notice("Which table?").waitForExistence(timeout: 30))
        try await say("table", "Both tables fit, and the shop has them.\n\nQ: Which table? | *Round | Square")
        sleep(2)
        notice("Which table?").tap()
        question("Which table?")
        sleep(5)
        question("Which table?")
        picture("notice-opened")
        // The other tests find the deck as it was.
        try await ask(demo, "answer?id=table")
    }
}
