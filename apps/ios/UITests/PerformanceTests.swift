import XCTest

/// What the app costs: scripts/mac.sh perf. Too slow for every change, so nothing runs without PERFORMANCE.
/// A simulator says nothing of battery or of real frames a second. CPU time, memory and requests can be compared between two builds made the same way.
@MainActor final class PerformanceTests: XCTestCase {
    private var app: XCUIApplication!
    private let options = { let options = XCTMeasureOptions(); options.iterationCount = 3; return options }()

    override func setUp() async throws {
        continueAfterFailure = false
        try XCTSkipUnless(ProcessInfo.processInfo.environment["PERFORMANCE"] != nil, "no PERFORMANCE")
    }

    private func open(_ server: String) {
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-taught", "YES", "-alerts", "NO", "-server", server]
        app.launch()
    }
    private func any(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    private func seen(_ id: String, line: UInt = #line) { XCTAssert(any(id).waitForExistence(timeout: 20), id, line: line) }
    private func swipe(_ dy: CGFloat) {
        let start = app.windows.firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: dy < 0 ? 0.6 : 0.4))
        start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: 0, dy: dy)), withVelocity: 900, thenHoldForDuration: 0)
    }
    /// The CPU time of the app in ten seconds with nobody touching it.
    private func rest() {
        // After a start SwiftUI works for a while in a thread of its own, once, whatever is on screen.
        sleep(30)
        measure(metrics: [XCTCPUMetric(application: app)], options: options) { sleep(10) }
    }

    func testRestOnACard() { open("sample"); seen("media"); rest() }
    func testRestOnACardWhileAgentsWork() { open("work"); seen("media"); rest() }
    func testRestOnAPicture() { open("story"); seen("post-Side panel"); rest() }
    func testRestOnAFilm() { open("film"); seen("post-Ad"); rest() }
    func testRestBesideAFilm() { open("film"); seen("post-Ad"); swipe(-260); seen("post-Cover"); rest() }
    func testRestAtTheEnd() {
        open("sample")
        for lane in ["lane-Blue", "lane-Wait"] {
            seen(lane)
            let start = any(lane).coordinate(withNormalizedOffset: .init(dx: 0.1, dy: 0.5))
            start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: 290, dy: 0)), withVelocity: 700, thenHoldForDuration: 0.05)
        }
        seen("all-clear")
        sleep(5)
        rest()
    }
    func testRestInTheBackground() { leave("sample") }
    func testRestInTheBackgroundWhileAgentsWork() { leave("work") }
    private func leave(_ server: String) {
        open(server)
        seen("media")
        XCUIDevice.shared.press(.home)
        rest()
    }

    private func turning(_ server: String, _ first: String, _ pages: Int) {
        open(server)
        seen(first)
        sleep(4)
        measure(metrics: [XCTHitchMetric(application: app), XCTCPUMetric(application: app), XCTMemoryMetric(application: app)], options: options) {
            for _ in 0..<pages { swipe(-260) }
            for _ in 0..<pages { swipe(260) }
        }
    }
    func testTurningPictures() { turning("story", "post-Side panel", 2) }
    /// A long report, down and up again.
    func testReadingAReport() {
        open("reel")
        for title in ["The square one", "Ad of two seconds", "The long page"] { for _ in 0..<20 where any("post-\(title)").exists && any("post-\(title)").isHittable { swipe(-260); sleep(1) } }
        seen("post-The report")
        sleep(4)
        measure(metrics: [XCTHitchMetric(application: app), XCTCPUMetric(application: app), XCTMemoryMetric(application: app)], options: options) {
            for _ in 0..<4 { swipe(-260) }
            for _ in 0..<4 { swipe(260) }
        }
    }
    func testTurningFilms() { turning("film", "post-Ad", 1) }

    func testLaunch() {
        open("sample")
        measure(metrics: [XCTApplicationLaunchMetric(waitUntilResponsive: true)], options: options) { open("sample") }
    }

    /// Against the server of scripts/mac.sh perf, with nothing new to say.
    func testTraffic() async throws {
        guard let address = ProcessInfo.processInfo.environment["DEMO"] else { throw XCTSkip("no DEMO") }
        func ask(_ what: String) async throws -> String { String(decoding: try await URLSession.shared.data(from: URL(string: "\(address)/demo/\(what)")!).0, as: UTF8.self) }
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-fresh", "-taught", "YES", "-alerts", "NO"]
        app.launch()
        XCTAssert(app.buttons["other"].waitForExistence(timeout: 8))
        app.buttons["other"].tap()
        seen("address")
        any("address").typeText(try await ask("pair") + "\n")
        seen("post-I drew three places for the filters")
        sleep(5)
        _ = try await ask("traffic")
        sleep(60)
        print("traffic in a minute on a card:", try await ask("traffic"))
        XCUIDevice.shared.press(.home)
        sleep(5)
        _ = try await ask("traffic")
        sleep(30)
        print("traffic in half a minute in the background:", try await ask("traffic"))
    }
}
