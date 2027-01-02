import XCTest
import notify

/// The gestures with a real touch, on the sample deck. Nothing here reaches a server.
@MainActor final class DeckUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() async throws { continueAfterFailure = false }

    private func open(_ arguments: [String], in language: String = "en") {
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(\(language))", "-AppleLocale", language == "en" ? "en_US" : "es_ES"] + arguments
        app.launch()
    }
    private func openDeck(_ more: String...) {
        open(["-taught", "YES", "-server", "sample"] + more)
        question("Which colour for the button?")
    }

    private func any(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    private func lane(_ name: String) -> XCUIElement { any("lane-\(name)") }
    private func drag(_ element: XCUIElement, _ dx: CGFloat, _ dy: CGFloat, from: CGVector = .init(dx: 0.1, dy: 0.5), speed: XCUIGestureVelocity = 700, hold: Double? = nil) {
        // Held at the end, and longer where a risky lane asks for it. Without that it is a throw.
        // The distances are those of a phone. A longer lane, like the ones of an iPad, needs a longer push.
        let dx = dx * element.frame.width / 362
        let start = element.coordinate(withNormalizedOffset: from)
        start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: dx, dy: dy)), withVelocity: speed, thenHoldForDuration: hold ?? (dx == 0 ? 0.05 : dx < 300 ? 0.3 : 0.8))
    }
    private func says(_ id: String, _ text: String, _ line: UInt) {
        XCTAssert(app.staticTexts.matching(identifier: id).matching(NSPredicate(format: "label == %@", text)).firstMatch.waitForExistence(timeout: 12), text, line: line)
    }
    /// On screen, not only in the tree.
    private func question(_ text: String, line: UInt = #line) {
        let found = app.staticTexts.matching(identifier: "question").matching(NSPredicate(format: "label == %@", text)).firstMatch
        let seen = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: found)
        XCTAssertEqual(XCTWaiter.wait(for: [seen], timeout: 12), .completed, text, line: line)
    }
    private func lesson(_ text: String, line: UInt = #line) { says("lesson", text, line) }
    /// How light a part of the screen is, 0 to 1.
    private func light(_ part: CGRect) -> CGFloat {
        let all = XCUIScreen.main.screenshot().image.cgImage!, w = CGFloat(all.width), h = CGFloat(all.height)
        let small = CGContext(data: nil, width: 16, height: 16, bitsPerComponent: 8, bytesPerRow: 16, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
        small.interpolationQuality = .high
        small.draw(all.cropping(to: CGRect(x: part.minX * w, y: part.minY * h, width: part.width * w, height: part.height * h))!, in: CGRect(x: 0, y: 0, width: 16, height: 16))
        return UnsafeRawBufferPointer(start: small.data!, count: 256).reduce(0) { $0 + CGFloat($1) } / 256 / 255
    }
    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testPushAnswersAndUndoBringsItBack() {
        openDeck("-undo", "30")
        shot("card")
        drag(lane("Green"), 110, 0)
        question("Which colour for the button?")
        drag(lane("Green"), 260, 0)
        question("Merge #42 now?")
        shot("undo")
        app.buttons["undo"].tap()
        question("Which colour for the button?")
        shot("undone")
        drag(lane("Blue"), 260, 0)
        question("Merge #42 now?")
    }

    func testAShortThrowAnswersAndARiskyLaneIsNeverThrown() {
        openDeck()
        drag(lane("Green"), 110, 0, speed: 1800, hold: 0)
        question("Merge #42 now?")
        drag(lane("Merge #42"), 330, 0, speed: 2500, hold: 0)
        sleep(1)
        question("Merge #42 now?")
    }

    func testTheNoticeGoesAwayWithASwipeUp() {
        openDeck("-undo", "30")
        drag(lane("Green"), 260, 0)
        question("Merge #42 now?")
        drag(app.buttons["undo"], 0, -50, from: .init(dx: 0.5, dy: 0.5))
        // Long before it leaves by itself.
        XCTAssert(app.buttons["undo"].waitForNonExistence(timeout: 5))
        shot("undo-away")
        question("Merge #42 now?")
        app.buttons["settings"].tap()
        XCTAssert(app.buttons["tutorial"].waitForExistence(timeout: 5))
    }

    func testAScreenshotIsDroppedOnTheCard() {
        openDeck("-drag", "YES")
        let from = any("drag-me").coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
        from.press(forDuration: 1, thenDragTo: any("question").coordinate(withNormalizedOffset: .init(dx: 0.7, dy: 0.5)), withVelocity: 250, thenHoldForDuration: 0.5)
        XCTAssert(any("sent").waitForExistence(timeout: 12), "it is in the box")
        shot("attached")
        drag(any("send"), 230, 0)
        question("Merge #42 now?")
    }

    func testTheBoxOfANewAgentTakesFiles() {
        openDeck()
        any("new").tap()
        any("attach").tap()
        XCTAssert(app.buttons["Photos"].waitForExistence(timeout: 8))
        shot("attach")
        app.buttons["Photos"].tap()
        let photo = app.images.matching(NSPredicate(format: "label BEGINSWITH 'Photo'")).firstMatch
        XCTAssert(photo.waitForExistence(timeout: 20))
        photo.tap()
        app.buttons["Add"].firstMatch.tap()
        XCTAssert(any("sent").waitForExistence(timeout: 20))
        shot("new-attached")
    }

    func testUpPutsItOffAndDownBringsItBack() {
        openDeck()
        drag(lane("other"), 0, -260, from: .init(dx: 0.5, dy: 0.5))
        question("Merge #42 now?")
        shot("pull-request")
        drag(any("media"), 0, 260, from: .init(dx: 0.5, dy: 0.5))
        question("Which colour for the button?")
    }

    func testARiskyLaneNeedsTheWholePush() {
        openDeck()
        drag(lane("Blue"), 260, 0)
        question("Merge #42 now?")
        drag(lane("Merge #42"), 230, 0)
        question("Merge #42 now?")
        drag(lane("Merge #42"), 330, 0)
        // The end is under the last card all the time.
        XCTAssert(app.buttons["undo"].waitForExistence(timeout: 5))
        XCTAssert(app.staticTexts["all-clear"].waitForExistence(timeout: 5))
        shot("all-clear")
        drag(app.staticTexts["all-clear"], 0, 260, from: .init(dx: 0.5, dy: 0.5))
        question("Merge #42 now?")
    }

    func testAskingAndTheReply() {
        openDeck()
        drag(lane("Green"), -170, 0, from: .init(dx: 0.8, dy: 0.5))
        XCTAssert(any("words").waitForExistence(timeout: 5))
        any("words").typeText("Does it work in dark mode?")
        shot("ask")
        drag(any("send"), 260, 0)
        question("Merge #42 now?")
        drag(lane("Wait"), 260, 0)
        question("Which colour for the button?")
        XCTAssert(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'flaky link test'")).firstMatch.exists)
        shot("reply")
    }

    func testANewAgent() {
        openDeck("-fresh", "-undo", "15")
        any("new").tap()
        XCTAssert(any("task").waitForExistence(timeout: 5))
        any("task").typeText("Add a compact mode")
        app.buttons["create"].tap() // no repo was ever used, so it asks for one
        XCTAssert(app.buttons["all-web-shop"].waitForExistence(timeout: 5))
        shot("new-repos")
        XCTAssertFalse(app.buttons["all-old-shop"].exists)
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("shop")
        XCTAssert(app.buttons["all-old-shop"].waitForExistence(timeout: 5)) // hidden, so only by its name
        app.buttons["all-web-shop"].tap()
        XCTAssert(app.buttons["create"].waitForExistence(timeout: 5))
        app.buttons["choose-model"].tap()
        XCTAssert(app.buttons["old-Opus 5.5"].waitForExistence(timeout: 5))
        shot("new-models")
        app.buttons["program-OpenRouter"].tap()
        XCTAssert(app.buttons["all-Kimi K3"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["all-default"].exists)
        shot("new-models-router")
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("opus")
        XCTAssert(app.buttons["found-Opus 5.6"].waitForExistence(timeout: 5))
        app.buttons["found-Opus 5.6"].tap()
        XCTAssert(app.buttons["choose-effort"].waitForExistence(timeout: 5))
        app.buttons["choose-effort"].tap()
        XCTAssert(app.buttons["Very high"].waitForExistence(timeout: 5))
        app.buttons["Very high"].tap()
        shot("new")
        app.buttons["create"].tap()
        XCTAssert(app.buttons["undo"].waitForExistence(timeout: 5))
        shot("new-creating")
        app.buttons["undo"].tap()
        XCTAssert(any("task").waitForExistence(timeout: 5))
        XCTAssertEqual(any("task").value as? String, "Add a compact mode")
        app.buttons["create"].tap()
        XCTAssert(any("running").waitForExistence(timeout: 30))
        shot("new-running")
        question("Which colour for the button?")
    }

    func testANewProject() {
        openDeck("-fresh")
        any("new").tap()
        XCTAssert(any("task").waitForExistence(timeout: 5))
        any("task").typeText("Set up the shop")
        app.buttons["repo"].tap()
        XCTAssert(any("new-project").waitForExistence(timeout: 5))
        any("new-project").tap()
        XCTAssert(any("project-name").waitForExistence(timeout: 5))
        any("project-name").typeText("old site")
        app.buttons["project-go"].tap()
        XCTAssert(any("project-said").waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons["project-go"].label, "Use it")
        shot("new-project")
        any("project-name").typeText(" two\n")
        XCTAssert(app.buttons["create"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons["repo"].value as? String, "old-site-two")
        app.buttons["create"].tap()
        XCTAssert(any("running").waitForExistence(timeout: 15))
    }

    func testARepoFromItsAddress() {
        openDeck("-fresh", "-clone", "40")
        any("new").tap()
        XCTAssert(any("task").waitForExistence(timeout: 5))
        any("task").typeText("Add a compact mode")
        app.buttons["repo"].tap()
        XCTAssert(any("new-project").waitForExistence(timeout: 5))
        app.searchFields.firstMatch.tap()
        app.searchFields.firstMatch.typeText("https:shop")
        app.buttons["clone"].tap()
        XCTAssert(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Not the address of a repo'")).firstMatch.waitForExistence(timeout: 5))
        shot("clone-wrong")
        app.searchFields.buttons.firstMatch.tap() // clears it
        app.searchFields.firstMatch.typeText("https://git.example.com/acme/lost-shop")
        shot("clone-pasted")
        app.buttons["clone"].tap()
        XCTAssert(any("reason").waitForExistence(timeout: 40))
        shot("clone-failed")
        app.buttons["repo"].tap()
        XCTAssert(app.buttons["clone"].waitForExistence(timeout: 5), "its address is there to try again")
        app.buttons["Close"].firstMatch.tap()

        app.buttons["repo"].tap()
        XCTAssert(app.searchFields.firstMatch.waitForExistence(timeout: 5))
        app.searchFields.buttons.firstMatch.tap()
        any("new-project").tap()
        XCTAssert(any("project-name").waitForExistence(timeout: 5))
        any("project-name").tap() // on a slow Mac it does not get the focus by itself when it comes from the search
        any("project-name").typeText("git@git.example.com:acme/garden-shop.git\n")
        XCTAssert(app.buttons["cloning"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["create"].isEnabled)
        shot("clone-running")
        // It goes on with the box closed.
        app.buttons["close-new"].tap()
        XCTAssert(any("task").waitForNonExistence(timeout: 5))
        any("new").tap()
        let chosen = expectation(for: NSPredicate(format: "exists == true AND value == 'garden-shop'"), evaluatedWith: app.buttons["repo"])
        XCTAssertEqual(XCTWaiter.wait(for: [chosen], timeout: 90), .completed)
        shot("clone-chosen")
        app.buttons["create"].tap()
        XCTAssert(any("running").waitForExistence(timeout: 15))
    }

    func testANewAgentThatDoesNotStart() {
        openDeck("-fresh")
        any("new").tap()
        XCTAssert(any("task").waitForExistence(timeout: 5))
        any("task").typeText("Please fail")
        app.buttons["repo"].tap()
        XCTAssert(app.buttons["all-infrastructure-and-deployment-scripts"].waitForExistence(timeout: 5))
        app.buttons["all-infrastructure-and-deployment-scripts"].tap()
        XCTAssert(app.buttons["create"].waitForExistence(timeout: 5))
        app.buttons["create"].tap()
        XCTAssert(any("reason").waitForExistence(timeout: 20))
        XCTAssertEqual(any("task").value as? String, "Please fail")
        XCTAssertEqual(app.buttons["create"].label, "Retry")
        shot("new-failed")
        app.buttons["create"].tap()
        XCTAssert(any("running").waitForExistence(timeout: 15))
    }

    func testHoldingTheButtonDownOpensTheBoxListening() {
        openDeck("-fresh")
        any("new").press(forDuration: 1.2) // a busy Mac sees a shorter one as a tap
        XCTAssert(any("task").waitForExistence(timeout: 5))
        let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons.matching(NSPredicate(format: "label IN {'Allow', 'Permitir', 'OK'}")).firstMatch
        if allow.waitForExistence(timeout: 4) { allow.tap() }
        XCTAssert(any("dictate").waitForExistence(timeout: 5))
        shot("new-listening")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "listening: \(any("dictate").value ?? "")")
        app.buttons["close-new"].tap()
        XCTAssert(any("task").waitForNonExistence(timeout: 5))
        question("Which colour for the button?")
        XCTAssertFalse(app.buttons["undo"].exists)
    }

    func testANewAgentWithTheLargestTextAndInTheDark() {
        for (more, name) in [(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"], "new-largest"), (["-look", "dark"], "new-dark")] {
            open(["-fresh", "-taught", "YES", "-server", "sample"] + more, in: "es")
            XCTAssert(any("new").waitForExistence(timeout: 12))
            any("new").tap()
            XCTAssert(any("task").waitForExistence(timeout: 5))
            any("task").typeText("Haz un modo compacto para la lista y recuerda lo que se eligió la última vez, también después de cerrar la app, y añade una prueba para cada cosa que cambies")
            shot(name)
            // However long the task is, the way on stays over the keyboard and the way out on screen.
            XCTAssertLessThanOrEqual(app.buttons["create"].frame.maxY, app.keyboards.firstMatch.frame.minY)
            XCTAssert(app.buttons["create"].isHittable && app.buttons["repo"].isHittable && app.buttons["close-new"].isHittable)
            app.buttons["create"].tap()
            XCTAssert(app.buttons["all-api"].waitForExistence(timeout: 5))
            shot("\(name)-repos")
        }
    }

    func testOwnWords() {
        openDeck()
        lane("other").tap()
        XCTAssert(any("words").waitForExistence(timeout: 5))
        any("words").typeText("Purple")
        drag(any("send"), 260, 0)
        question("Merge #42 now?")
    }

    func testATapOpensTheDetailAndNeverAnswers() {
        openDeck()
        lane("Green").tap()
        question("Which colour for the button?")
        drag(lane("Blue"), 260, 0)
        question("Merge #42 now?")
        any("media").tap()
        XCTAssert(app.buttons["close"].waitForExistence(timeout: 5))
        XCTAssert(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'const code'")).firstMatch.waitForExistence(timeout: 5))
        shot("detail")
        app.buttons["close"].tap()
        question("Merge #42 now?")
    }

    func testTheTutorialIsLearntByDoingIt() {
        open(["-fresh"])
        XCTAssert(any("start").waitForExistence(timeout: 8))
        shot("welcome")
        drag(any("start"), 260, 0)
        lesson("Swipe the picture up")
        shot("lesson-next")
        turn("Green")
        turn("Blue")
        lesson("Swipe Green to the right")
        shot("lesson-push")
        // Only the gesture of the step does something.
        drag(lane("other"), 0, -260, from: .init(dx: 0.5, dy: 0.5))
        lesson("Swipe Green to the right")
        drag(lane("Green"), 250, 0)
        lesson("Tap Undo")
        app.buttons["undo"].tap()
        lesson("Swipe the card up")
        drag(lane("other"), 0, -260, from: .init(dx: 0.5, dy: 0.5))
        lesson("Swipe the card down")
        drag(any("media"), 0, 260, from: .init(dx: 0.5, dy: 0.5))
        lesson("Tap Auto voice and say “the second one”")
        any("voice").tap()
        lesson("Tap the card")
        any("media").tap()
        XCTAssert(app.buttons["close"].waitForExistence(timeout: 5))
        app.buttons["close"].tap()
        lesson("Swipe Merge #42 to the left")
        drag(lane("Merge #42"), -170, 0, from: .init(dx: 0.7, dy: 0.5))
        XCTAssert(any("send").waitForExistence(timeout: 5))
        shot("lesson-ask")
        drag(any("send"), 260, 0)
        lesson("Swipe Merge #42 all the way and hold")
        XCTAssert(lane("Merge #42").waitForExistence(timeout: 8))
        shot("lesson-risky")
        drag(lane("Merge #42"), 320, 0)
        XCTAssert(any("command").waitForExistence(timeout: 8))
        shot("connect")
    }

    // A picture of each lesson as somebody meets it: what to do, and which way, has to be on screen.
    func testEveryLessonShowsItsGesture() { lessons("light") }
    func testEveryLessonShowsItsGestureInTheDark() { lessons("dark", "-look", "dark") }
    func testEveryLessonShowsItsGestureInTheLargestText() { lessons("largest", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL") }

    private func lessons(_ name: String, _ more: String...) {
        open(["-fresh"] + more, in: "es")
        XCTAssert(any("start").waitForExistence(timeout: 8))
        drag(any("start"), 260, 0)
        let folded = name == "largest"
        for step in 1...9 {
            let bar = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Tutorial' AND value == %@", "\(step)/9")).firstMatch
            XCTAssert(bar.waitForExistence(timeout: 12), "\(name) \(step)")
            if step == 1 { seen("post-Verde") } else if !folded { question([2, 4, 6].contains(step) ? "¿De qué color el botón?" : "¿Fusiono la #42 ya?") }
            for part in 1...2 {
                Thread.sleep(forTimeInterval: part == 1 ? 1.6 : 0.8)
                shot("\(name)-\(step)-\(part)")
            }
            switch step {
            case 1:
                turn("Verde")
                turn("Azul")
            case 2: drag(near(lane("Verde")), 250, 0)
            case 3: app.buttons["undo"].tap()
            case 4: if folded { near(app.buttons["Ahora no"].firstMatch).tap() } else { drag(lane("other"), 0, -260, from: .init(dx: 0.5, dy: 0.5)) }
            case 5: if folded { near(app.buttons["Volver"].firstMatch).tap() } else { drag(any("media"), 0, 260, from: .init(dx: 0.5, dy: 0.5)) }
            case 6: any("voice").tap()
            case 7:
                folded ? near(app.buttons["Detalles"].firstMatch).tap() : any("media").tap()
                XCTAssert(app.buttons["close"].waitForExistence(timeout: 5))
                Thread.sleep(forTimeInterval: 2.5)
                shot("\(name)-7-close")
                app.buttons["close"].tap()
            case 8:
                drag(near(lane("Fusionar #42")), -170, 0, from: .init(dx: 0.7, dy: 0.5))
                XCTAssert(any("send").waitForExistence(timeout: 5))
                Thread.sleep(forTimeInterval: 1.5)
                shot("\(name)-8-send")
                drag(any("send"), 260, 0)
            default: drag(near(lane("Fusionar #42")), 320, 0)
            }
        }
        XCTAssert(any("command").waitForExistence(timeout: 8))
    }
    /// Scrolls to it, with text so large that the card does not fit.
    private func near(_ element: XCUIElement) -> XCUIElement {
        XCTAssert(element.waitForExistence(timeout: 8))
        for _ in 0..<6 where !element.isHittable { app.swipeUp(velocity: .slow) }
        return element
    }

    func testTheTutorialCanBeSkippedAndRepeated() {
        open(["-fresh", "-server", "sample", "-undo", "30"])
        XCTAssert(any("start").waitForExistence(timeout: 8))
        drag(any("start"), 260, 0)
        lesson("Swipe the picture up")
        app.buttons["skip"].tap()
        question("Which colour for the button?")
        // What was left out is shown on the deck, one gesture for each card.
        Thread.sleep(forTimeInterval: 1)
        shot("skipped-push")
        drag(lane("Green"), 260, 0)
        question("Merge #42 now?")
        Thread.sleep(forTimeInterval: 1)
        shot("skipped-undo")
        app.buttons["undo"].tap()
        question("Which colour for the button?")
        app.buttons["settings"].tap()
        XCTAssert(app.buttons["tutorial"].waitForExistence(timeout: 5))
        shot("settings")
        app.buttons["tutorial"].tap()
        lesson("Swipe the picture up")
        app.buttons["skip"].tap()
        XCTAssert(app.buttons["tutorial"].waitForExistence(timeout: 5))
    }

    private func typeAddress() {
        XCTAssert(app.buttons["other"].waitForExistence(timeout: 8))
        app.buttons["other"].tap()
        XCTAssert(any("address").waitForExistence(timeout: 5))
    }
    private func nobodyAnswers(line: UInt = #line) {
        let trouble = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Your computer is not answering'")).firstMatch
        XCTAssert(trouble.waitForExistence(timeout: 15), line: line)
    }

    func testAnAddressWithNobodyBehind() {
        open(["-fresh", "-taught", "YES"])
        typeAddress()
        any("address").typeText("nope\n")
        XCTAssert(any("trouble").waitForExistence(timeout: 5))
        any("address").tap()
        any("address").typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 30) + "http://localhost:9\n")
        nobodyAnswers()
        shot("nobody")
        app.buttons["other"].tap()
        XCTAssert(any("command").waitForExistence(timeout: 5))
    }

    func testTheStepsToConnect() {
        let largest = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        for (name, language, more) in [("light", "en", []), ("dark", "es", ["-look", "dark"]), ("largest", "es", largest)] {
            open(["-fresh", "-taught", "YES", "-camera", "YES"] + more, in: language)
            let scan = app.buttons["scan"], panel = any("panel")
            XCTAssert(scan.waitForExistence(timeout: 8) && scan.isHittable, name)
            shot("steps-\(name)")
            // What holds the button starts 12 points above it. It never covers the last step, and only the largest text has to scroll.
            let clear = { panel.exists && panel.frame.maxY <= scan.frame.minY - 12 }
            if name == "largest" { for _ in 0..<6 where !clear() { app.swipeUp() } }
            XCTAssert(clear(), name)
            shot("steps-\(name)-end")
        }
        for (name, more) in [("light", []), ("largest", largest)] {
            open(["-fresh", "-taught", "YES", "-camera", "YES"] + more)
            app.buttons["T3 Code"].tap()
            XCTAssert(any("command").label.hasSuffix("setup.js t3"))
            XCTAssertFalse(any("panel").exists)
            shot("steps-t3-\(name)")
        }
        for (name, language, more) in [("light", "en", []), ("largest", "es", largest)] {
            open(["-fresh", "-taught", "YES", "-camera", "YES"] + more, in: language)
            app.buttons[language == "es" ? "Otro" : "Other"].tap()
            XCTAssert(any("command").label.hasSuffix("setup.js"))
            XCTAssertFalse(any("panel").exists)
            shot("steps-other-\(name)")
        }
        open(["-fresh", "-taught", "YES", "-camera", "YES"])
        XCTAssert(app.buttons["copy"].waitForExistence(timeout: 8))
        app.buttons["copy"].tap()
        XCTAssert(app.buttons["Copied"].waitForExistence(timeout: 8))
        shot("copied")
        app.buttons["share"].tap()
        XCTAssert(app.otherElements["ActivityListView"].waitForExistence(timeout: 8))
    }

    func testAPastedAddressConnects() {
        UIPasteboard.general.string = "http://localhost:9"
        for look in ["dark", "light"] {
            open(["-fresh", "-taught", "YES", "-camera", "YES", "-look", look])
            typeAddress()
            XCTAssert(app.buttons["Paste"].waitForExistence(timeout: 8))
            shot("paste-\(look)")
        }
        app.buttons["Paste"].tap()
        nobodyAnswers()
    }

    func testTheLargestTextStillReachesEverything() {
        openDeck("-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL")
        shot("largest")
        let later = app.buttons["Not now"].firstMatch
        for _ in 0..<5 where !later.isHittable { app.swipeUp() }
        later.tap()
        question("Merge #42 now?")
    }

    func testAccessibilityAudit() throws {
        openDeck()
        // The colours are measured in PaletteTests: here, thin text on glass gives false alarms.
        try app.performAccessibilityAudit(for: [.hitRegion, .sufficientElementDescription, .trait]) { issue in
            // Text is not something to hit.
            issue.auditType == .hitRegion && issue.element?.elementType == .staticText
        }
    }

    func testInSpanishAndInTheDark() {
        open(["-taught", "YES", "-server", "sample", "-look", "dark"], in: "es")
        question("¿De qué color el botón?")
        shot("dark-card")
        any("media").tap()
        XCTAssert(app.buttons["close"].waitForExistence(timeout: 5))
        app.buttons["close"].tap()
        drag(lane("Verde"), 260, 0)
        question("¿Fusiono la #42 ya?")
        shot("dark-pull-request")
        any("media").tap()
        XCTAssert(app.buttons["close"].waitForExistence(timeout: 5))
        shot("dark-detail")
        app.buttons["close"].tap()
        // The way back covers the settings while it lasts.
        XCTAssert(app.buttons["undo"].waitForNonExistence(timeout: 8))
        app.buttons["settings"].tap()
        XCTAssert(app.buttons["tutorial"].waitForExistence(timeout: 5))
        shot("dark-settings")
        app.buttons["tutorial"].tap()
        XCTAssert(app.buttons["skip"].waitForExistence(timeout: 5))
        shot("dark-lesson")
    }

    func testFinishedWorkspaces() {
        for (more, name) in [(["-look", "dark"], "finished-dark"), (["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"], "finished-largest"), ([], "finished")] {
            open(["-taught", "YES", "-server", "finished", "-undo", "30"] + more)
            XCTAssert(any("lane-Close parser").waitForExistence(timeout: 12))
            XCTAssertFalse(any("lane-other").exists)
            shot(name)
        }
        app.buttons["kept"].tap()
        XCTAssert(app.staticTexts.matching(NSPredicate(format: "label CONTAINS '1 commit not pushed'")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["close"].tap()
        question("3 finished")
        drag(lane("Close all 3"), 230, 0)
        question("3 finished")
        drag(lane("Close all 3"), 330, 0)
        XCTAssert(app.staticTexts["all-clear"].waitForExistence(timeout: 5))
        app.buttons["undo"].tap()
        question("3 finished")
    }

    func testLooseEnds() {
        open(["-taught", "YES", "-server", "loose"])
        question("2 things left")
        XCTAssert(any("unfinished").exists)
        XCTAssert(app.staticTexts["Try the date filter on a tablet"].exists)
        shot("loose")
        drag(lane("Go on with it"), 260, 0)
        XCTAssert(app.staticTexts["all-clear"].waitForExistence(timeout: 5))
        for (more, name) in [(["-look", "dark"], "loose-dark"), (["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"], "loose-largest")] {
            open(["-taught", "YES", "-server", "loose"] + more, in: "es")
            XCTAssert(any("unfinished").waitForExistence(timeout: 12))
            shot(name)
        }
    }

    func testTheLongestCard() {
        open(["-taught", "YES", "-server", "long"])
        XCTAssert(lane("Wait").waitForExistence(timeout: 8))
        shot("long")
        drag(lane("Wait"), 260, 0)
        XCTAssert(app.staticTexts["all-clear"].waitForExistence(timeout: 5))
    }

    func testSeveralQuestionsOneAtATime() {
        open(["-fresh", "-taught", "YES", "-server", "steps", "-undo", "30"])
        question("Which format do I export?")
        shot("steps-one")
        drag(lane("CSV"), 260, 0)
        question("Which columns go in?")
        shot("steps-none")
        lane("Date").tap()
        lane("Total").tap()
        lane("other").tap()
        let words = any("words")
        XCTAssert(words.waitForExistence(timeout: 5))
        words.typeText("The notes")
        shot("steps-words")
        drag(any("send"), 260, 0)
        XCTAssert(any("words").waitForNonExistence(timeout: 5))
        shot("steps-several")
        app.buttons["previous"].tap()
        question("Which format do I export?")
        shot("steps-back")
        drag(lane("CSV"), 260, 0)
        question("Which columns go in?")
        drag(lane("next"), 260, 0)
        question("Where does the button go?")
        shot("steps-last")
        drag(lane("In the menu"), 260, 0)
        question("Which colour for the button?")
        app.buttons["undo"].tap()
        question("Where does the button go?")
        shot("steps-undone")
    }

    func testOptionsThatDoNotFitScroll() {
        for size in ["UICTContentSizeCategoryL", "UICTContentSizeCategoryAccessibilityXXXL"] {
            open(["-fresh", "-taught", "YES", "-server", "crowd", "-UIPreferredContentSizeCategoryName", size])
            let last = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'lane-Bank number 7'")).firstMatch
            XCTAssert(last.waitForExistence(timeout: 12))
            shot("crowd-\(size)")
            let first = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'lane-Bank number 1'")).firstMatch
            for _ in 0..<14 where !last.isHittable { first.exists && first.isHittable ? first.swipeUp() : app.swipeUp() }
            last.tap()
            shot("crowd-end-\(size)")
            drag(lane("next"), 260, 0)
            question("Delete the old files?")
            shot("crowd-risky-\(size)")
        }
    }

    func testWhatRunsNow() {
        for (server, language) in [("work", "en"), ("late", "es"), ("sample", "en")] {
            open(["-taught", "YES", "-server", server], in: language)
            XCTAssert(any("count").waitForExistence(timeout: 8))
            any("count").tap()
            XCTAssert(app.buttons["close"].waitForExistence(timeout: 5))
            if server == "sample" { XCTAssert(any("nobody").waitForExistence(timeout: 5)) } else {
                XCTAssert(app.buttons["row-filters"].waitForExistence(timeout: 5))
                shot("now-\(server)")
                app.buttons["row-filters"].tap()
                XCTAssert(app.staticTexts["Rendering the last scene."].firstMatch.waitForExistence(timeout: 5))
                shot("now-agent-\(server)")
            }
        }
        open(["-taught", "YES", "-server", "late", "-look", "dark", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        XCTAssert(any("count").waitForExistence(timeout: 8))
        any("count").tap()
        XCTAssert(app.buttons["row-filters"].waitForExistence(timeout: 5))
        shot("now-largest")
    }

    func testTheRecap() {
        for (name, server, language, more) in [("year", "sample", "es", []), ("few", "few", "en", []), ("largest", "sample", "en", ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])] {
            open(["-taught", "YES", "-server", server] + more, in: language)
            XCTAssert(app.buttons["settings"].waitForExistence(timeout: 8))
            app.buttons["settings"].tap()
            let row = app.buttons["recap-\(server == "few" ? "2027" : "2026")"]
            for _ in 0..<4 where !row.isHittable { app.swipeUp() }
            row.tap()
            XCTAssert(app.buttons["close"].waitForExistence(timeout: 5))
            // A year without a no has no page for it.
            for page in 1...(server == "few" ? 4 : 5) {
                if page > 1 { page == 3 ? app.swipeLeft() : app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).tap() }
                Thread.sleep(forTimeInterval: 2.2)
                shot("recap-\(name)-\(page)")
            }
            XCTAssert(app.buttons["share-recap"].isHittable)
            app.buttons["close"].tap()
            XCTAssert(row.waitForExistence(timeout: 5))
        }
    }

    func testWithoutAServer() {
        for (server, says) in [("offline", "Offline"), ("unreachable", "Server not answering")] {
            open(["-taught", "YES", "-server", server])
            XCTAssert(app.staticTexts[says].waitForExistence(timeout: 8))
            XCTAssert(app.buttons["Try again"].isHittable)
            shot(server)
        }
    }

    // Options with pictures

    private func swipe(_ dy: CGFloat, at y: CGFloat? = nil) {
        let start = app.windows.firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: y ?? (dy < 0 ? 0.6 : 0.4)))
        start.press(forDuration: 0.02, thenDragTo: start.withOffset(.init(dx: 0, dy: dy)), withVelocity: 900, thenHoldForDuration: 0)
    }
    /// To what is after it, or before it. One that is longer than the screen is read first.
    private func turn(_ title: String, _ dy: CGFloat = -260, line: UInt = #line) {
        seen("post-\(title)", line: line)
        for _ in 0..<40 where any("post-\(title)").exists && any("post-\(title)").isHittable { swipe(dy); sleep(1) }
        XCTAssertFalse(any("post-\(title)").exists && any("post-\(title)").isHittable, title, line: line)
    }
    private func seen(_ id: String, line: UInt = #line) {
        let there = expectation(for: NSPredicate(format: "exists == true AND hittable == true"), evaluatedWith: any(id))
        XCTAssertEqual(XCTWaiter.wait(for: [there], timeout: 15), .completed, id, line: line)
    }

    private func feed(_ name: String, _ more: String...) {
        open(["-taught", "YES", "-server", "feed"] + more)
        for (i, title) in ["The hill goes on top", "The lake, in the middle", "The whole letter"].enumerated() {
            seen("post-\(title)")
            sleep(2)
            shot("feed-\(name)-\(i + 1)")
            turn(title)
        }
        question("When do I send it?")
        sleep(1)
        shot("feed-\(name)-question")
    }
    func testTheFeed() {
        feed("light")
        XCTAssertFalse(any("post-The whole letter").isHittable, "the question has the screen for itself")
        // Down, and what it is about is there again, which opens to look closer.
        swipe(260)
        turn("The whole letter", 260)
        seen("post-The lake, in the middle")
        XCTAssertFalse(lane("Today").exists && lane("Today").isHittable)
        any("post-The lake, in the middle").tap()
        seen("zoom")
        let whole = any("zoom").frame.width
        any("zoom").doubleTap()
        sleep(1)
        XCTAssertGreaterThan(any("zoom").frame.width, whole * 2)
        any("close-file").tap()
        swipe(-260)
        turn("The whole letter")
        question("When do I send it?")
        lane("other").tap()
        XCTAssert(any("words").waitForExistence(timeout: 5))
        any("words").typeText("On Friday")
        sleep(1)
        shot("feed-words")
        drag(any("send"), 260, 0)
        // A film, until its question comes.
        seen("post-Ad of two seconds")
        film("Ad of two seconds", "Playing")
        XCTAssertFalse(any("settings").isHittable, "the title of a film is up there")
        shot("feed-film")
        any("post-Ad of two seconds").tap()
        film("Ad of two seconds", "Paused")
        seen("settings")
        any("post-Ad of two seconds").tap()
        film("Ad of two seconds", "Playing")
        swipe(-260)
        question("Publish the ad?")
        seen("settings")
        sleep(1)
        shot("feed-film-question")
        drag(lane("Publish it"), 330, 0)
        // Nothing to see with this one.
        question("Which colour for the button?")
        shot("feed-alone")
        swipe(-260)
        question("Which of these banks does the importer have to go on reading after the change, even if some of their files arrive late?")
        shot("feed-many")
        let low = app.windows.firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.2))
        low.press(forDuration: 0.02, thenDragTo: low.withOffset(.init(dx: 0, dy: -150)), withVelocity: 900, thenHoldForDuration: 0)
        for (i, title) in ["Search is almost five times faster", "Two words with an accent find nothing", "The plan for the index", "The filter by dates"].enumerated() {
            seen("post-\(title)")
            sleep(1)
            shot("feed-words-\(i + 1)")
            turn(title)
        }
        seen("all-clear")
        sleep(1)
        shot("feed-end")
        app.swipeUp()
        sleep(1)
        shot("feed-end-down")
        any("seen-The hill goes on top").tap()
        seen("post-The hill goes on top")
        swipe(-260)
        // It is where it was left, and from its top a swipe goes back.
        seen("seen-The hill goes on top")
        // It is there, out of sight, all the time.
        for _ in 0..<4 where !(any("post-The hill goes on top").exists && any("post-The hill goes on top").isHittable) { swipe(260); sleep(1) }
        seen("post-The hill goes on top")
    }
    private var before: [UInt8] = []
    private var during: [CGFloat] = []
    /// From where to where down the screen, 0 to 1: what is between the buttons and the words.
    private static let middle: ClosedRange<CGFloat> = 0.14...0.7
    private var part = middle
    /// That part, in 16 by 16 points of colour.
    private func colours() -> [UInt8] {
        let all = XCUIScreen.main.screenshot().image.cgImage!, w = CGFloat(all.width), h = CGFloat(all.height)
        let small = CGContext(data: nil, width: 16, height: 16, bitsPerComponent: 8, bytesPerRow: 64, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        small.interpolationQuality = .high
        small.draw(all.cropping(to: CGRect(x: 0, y: part.lowerBound * h, width: w, height: (part.upperBound - part.lowerBound) * h))!, in: CGRect(x: 0, y: 0, width: 16, height: 16))
        return Array(UnsafeRawBufferPointer(start: small.data!, count: 1024))
    }
    /// 0 to 1.
    private func changed() -> CGFloat { zip(before, colours()).reduce(0) { $0 + abs(CGFloat($1.0) - CGFloat($1.1)) } / 768 / 255 }
    @objc private func watch() {
        during.append(changed())
        shot("pinch-\(during.count)")
    }
    /// It goes back when the fingers let go, so it is looked at while they are down.
    private func pinch(_ id: String, in part: ClosedRange<CGFloat> = middle, moves: Bool = false, line: UInt = #line) {
        seen(id, line: line)
        sleep(1)
        self.part = part
        before = colours()
        during = []
        let timer = Timer.scheduledTimer(timeInterval: 0.4, target: self, selector: #selector(watch), userInfo: nil, repeats: true)
        any(id).pinch(withScale: 4, velocity: 1.5)
        timer.invalidate()
        sleep(1)
        XCTAssertGreaterThan(during.max() ?? 0, 0.02, "it gets bigger", line: line)
        if !moves { XCTAssertLessThan(changed(), 0.005, "and goes back", line: line) }
        XCTAssertFalse(any("close-file").exists, "it does not open", line: line)
        seen(id, line: line)
    }
    func testTwoFingersLookCloserInTheFeed() {
        continueAfterFailure = true
        open(["-taught", "YES", "-server", "feed"])
        pinch("post-The hill goes on top")
        swipe(-260)
        seen("post-The lake, in the middle")
        swipe(-260)
        // A long one that is on its way.
        seen("post-The whole letter")
        sleep(2)
        pinch("post-The whole letter", moves: true)
        XCTAssert(any("settings").isHittable, "what was over it is back")
        open(["-fresh", "-taught", "YES", "-server", "film", "-sound", "NO"])
        seen("post-Ad")
        film("Ad", "Playing")
        // All of it is one colour, and black under it until it gets there.
        pinch("post-Ad", in: 0.96...0.99)
        film("Ad", "Playing")
        any("post-Ad").tap()
        film("Ad", "Paused")
        pinch("post-Ad", in: 0.96...0.99)
        film("Ad", "Paused")
        // And coming back from its question.
        swipe(-260)
        seen("post-Cover")
        swipe(-260)
        question("Publish the ad?")
        swipe(260)
        pinch("post-Cover")
    }
    func testTheFeedInTheDark() { feed("dark", "-look", "dark") }
    func testTheFeedWithTheLargestText() {
        feed("largest", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL")
        XCTAssert(lane("Today").exists)
        near(app.buttons["Back"].firstMatch).tap()
        seen("post-The whole letter")
        shot("feed-largest-down")
    }
    func testLongWordsFitTheirScreen() {
        for (name, more) in [("largest", ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]), ("plain", [])] {
            open(["-taught", "YES", "-server", "words"] + more)
            question("Which colour for the button?")
            let titles = ["Every file is read again from its first line when only one of them comes in late", "Every file is read again"]
            // With the largest text the question is longer than the screen: a swipe reads on, and a button passes it by.
            swipe(-260)
            sleep(1)
            if app.buttons["Not now"].isHittable { app.buttons["Not now"].tap() }
            for (i, title) in titles.enumerated() {
                seen("post-\(title)")
                sleep(1)
                shot("words-\(name)-\(i + 1)")
                turn(title)
            }
        }
    }
    func testAFilmIsQuietWithTheSoundOff() {
        open(["-fresh", "-taught", "YES", "-server", "film", "-sound", "NO", "-ear", "YES"])
        seen("post-Ad")
        swipe(-260)
        seen("post-Cover")
        swipe(-260)
        question("Publish the ad?")
        any("voice").tap()
        listens()
        let deaf = XCTDarwinNotificationExpectation(notificationName: "deck.deaf")
        if !any("file-ad.mp4").exists { any("media").tap() }
        any("file-ad.mp4").tap()
        XCTAssert(any("close-file").waitForExistence(timeout: 8))
        sleep(2)
        app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.6)).tap() // brings up its controls
        XCTAssert(app.buttons["Mute/Unmute"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons["Mute/Unmute"].value as? String, "Muted")
        XCTAssertEqual(XCTWaiter.wait(for: [deaf], timeout: 1), .timedOut, "the microphone stays open")
        // A Mac without loudspeakers has its volume at zero, and there the button does nothing: a unit test goes on from here.
        any("close-file").tap()
        if any("close").waitForExistence(timeout: 2) { any("close").tap() }
        question("Publish the ad?")
        listens()
    }
    func testASoundIsHeardWithTheSoundOff() {
        open(["-fresh", "-taught", "YES", "-server", "song", "-sound", "NO", "-ear", "YES"])
        question("Which colour for the button?")
        any("voice").tap()
        listens()
        swipe(-260)
        seen("post-The spot for the radio")
        sleep(1)
        shot("sound-post")
        let shut = XCTDarwinNotificationExpectation(notificationName: "deck.deaf")
        any("post-The spot for the radio").tap()
        XCTAssert(any("close-file").waitForExistence(timeout: 8))
        XCTAssertEqual(XCTWaiter.wait(for: [shut], timeout: 5), .completed, "it is heard")
        sleep(2)
        let mute = app.buttons["Mute/Unmute"]
        if !mute.exists { app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.8)).tap() }
        XCTAssert(mute.waitForExistence(timeout: 5))
        XCTAssertNotEqual(mute.value as? String, "Muted")
        XCTAssertEqual(app.buttons["Play/Pause"].label, "Pause", "it plays")
        shot("sound-open")
        any("close-file").tap()
        seen("post-The spot for the radio")
        listens()
    }

    private func listens(line: UInt = #line) {
        let on = expectation(for: NSPredicate(format: "exists == true AND value == '1'"), evaluatedWith: any("voice"))
        XCTAssertEqual(XCTWaiter.wait(for: [on], timeout: 10), .completed, "listening", line: line)
    }
    /// Up to a film, with the microphone open from the start.
    private func aloud(_ more: String...) {
        open(["-fresh", "-taught", "YES", "-server", "feed", "-ear", "YES", "-heard", "1"] + more)
        seen("post-The hill goes on top")
        any("voice").tap()
        listens()
        for title in ["The hill goes on top", "The lake, in the middle", "The whole letter"] { turn(title) }
        question("When do I send it?")
        listens()
        drag(lane("Change a picture"), 260, 0)
        film("Ad of two seconds", "Playing")
    }
    func testAnAnswerByVoiceAfterAFilmWithoutSound() {
        aloud("-sound", "NO")
        listens()
        sleep(2)
        film("Ad of two seconds", "Playing")
        listens()
        swipe(-260)
        question("Publish the ad?")
        listens()
        shot("voice-film")
        notify_post("deck.speak")
        question("Which colour for the button?")
        listens()
    }
    func testTheMicrophoneWaitsForAFilmThatIsHeard() {
        aloud()
        sleep(1)
        // Its notice is where the button goes.
        XCTAssert(app.buttons["undo"].waitForNonExistence(timeout: 10))
        any("post-Ad of two seconds").tap()
        film("Ad of two seconds", "Paused")
        any("post-Ad of two seconds").tap()
        film("Ad of two seconds", "Playing")
        sleep(1)
        XCTAssertEqual(any("voice").value as? String, "0", "it would hear the film")
        swipe(-260)
        question("Publish the ad?")
        listens()
        notify_post("deck.speak")
        question("Which colour for the button?")
    }
    private func film(_ title: String, _ value: String, line: UInt = #line) {
        let now = expectation(for: NSPredicate(format: "value == %@", value), evaluatedWith: any("post-\(title)"))
        XCTAssertEqual(XCTWaiter.wait(for: [now], timeout: 10), .completed, value, line: line)
    }

    /// How much of the screen has each of the colours in the corners of a picture, when they are in their places.
    private func corners() -> [Int]? {
        let all = XCUIScreen.main.screenshot().image.cgImage!, w = all.width / 4, h = all.height / 4
        let small = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        small.interpolationQuality = .none
        small.draw(all, in: CGRect(x: 0, y: 0, width: w, height: h))
        let bytes = UnsafeRawBufferPointer(start: small.data!, count: w * h * 4)
        // Red, blue, yellow and magenta: how many points, and the sum of where they are.
        var count = [0, 0, 0, 0], x = count, y = count
        for i in 0..<w * h {
            let on = (bytes[i * 4] > 215, bytes[i * 4 + 1] > 215, bytes[i * 4 + 2] > 215), off = (bytes[i * 4] < 60, bytes[i * 4 + 1] < 60, bytes[i * 4 + 2] < 60)
            guard let n = on.0 && off.1 && off.2 ? 0 : off.0 && off.1 && on.2 ? 1 : on.0 && on.1 && off.2 ? 2 : on.0 && off.1 && on.2 ? 3 : nil else { continue }
            count[n] += 1; x[n] += i % w; y[n] += i / w
        }
        guard count.allSatisfy({ $0 > 20 }) else { return count[0] > 200 || count[1] > 200 ? count : nil }
        let at = (0..<4).map { (x[$0] / count[$0], y[$0] / count[$0]) }
        return at[0].0 < at[1].0 && at[2].0 < at[3].0 && at[0].1 < at[2].1 && at[1].1 < at[3].1 ? count : nil
    }
    /// All four corners, and as big one as the other: nothing of it is cut or covered.
    private func whole(_ title: String, line: UInt = #line) {
        seen("post-\(title)", line: line)
        for _ in 0..<15 {
            if let all = corners(), let least = all.min(), least > 20, Double(all.max()!) < Double(least) * 1.12 { return shot("whole-\(title)") }
            usleep(400_000)
        }
        shot("not-whole-\(title)")
        XCTFail("\(title): \(corners() ?? [])", line: line)
    }
    /// One swipe is not enough to leave it: it is read from one end to the other, and then the next one is for the feed.
    private func read(_ title: String, _ dy: CGFloat, ends: Bool, line: UInt = #line) {
        seen("post-\(title)", line: line)
        let all = dy < 0 ? [0, 1] : [1, 0]
        /// A strip of a colour at its start, and of another at its end.
        func strip(_ n: Int) -> Bool { corners()?[n] ?? 0 > 200 }
        if ends { for _ in 0..<30 where !strip(all[0]) { usleep(400_000) } }
        shot("read-\(title)-\(dy < 0 ? "down" : "up")-1")
        if ends { XCTAssert(strip(all[0]), "where it begins", line: line) }
        var times = 0
        while times < 40, any("post-\(title)").exists, any("post-\(title)").isHittable {
            if ends, strip(all[1]) { break }
            swipe(dy)
            times += 1
            sleep(1)
            if times == 1 { shot("read-\(title)-\(dy < 0 ? "down" : "up")-2") }
        }
        XCTAssertGreaterThan(times, 2, "it is longer than the screen", line: line)
        guard ends else { return }
        shot("read-\(title)-\(dy < 0 ? "down" : "up")-3")
        seen("post-\(title)", line: line)
        XCTAssert(strip(all[1]), "its other end", line: line)
        swipe(dy)
    }
    func testEverythingHasTheScreenForItself() {
        open(["-taught", "YES", "-server", "reel", "-undo", "30"])
        func film(_ line: UInt = #line) { self.film("Ad of two seconds", "Playing", line: line) }
        whole("The square one"); swipe(-260)
        film(); swipe(-260)
        read("The long page", -260, ends: true)
        read("The report", -260, ends: false)
        whole("The tall one"); swipe(-260)
        whole("The wide one"); swipe(-260)
        question("Which one goes on top?")
        sleep(1)
        shot("reel-question")
        // And back. What was read is at its end, where it was left.
        swipe(260); whole("The wide one")
        swipe(260); whole("The tall one")
        swipe(260); read("The report", 260, ends: false)
        read("The long page", 260, ends: true)
        film()
        swipe(260); whole("The square one")
        // A swipe that begins on the lane of an option goes on through the feed.
        for title in ["The square one", "Ad of two seconds", "The long page", "The report"] { turn(title) }
        for title in ["The tall one", "The wide one"] { seen("post-\(title)"); swipe(-260, at: 0.86) }
        question("Which one goes on top?")
        // A small one goes to its screen.
        any("mini-The square one").tap()
        seen("post-The square one")
        for title in ["The square one", "Ad of two seconds", "The long page", "The report"] { turn(title) }
        seen("post-The tall one")
        // Chosen from its picture, and the question is answered.
        drag(lane("The tall one"), 110, 0)
        seen("post-The tall one")
        drag(lane("The tall one"), 260, 0)
        question("Which colour for the button?")
        app.buttons["undo"].tap()
        question("Which one goes on top?")
        // Or asked about.
        swipe(260)
        seen("post-The wide one")
        drag(lane("The wide one"), -170, 0, from: .init(dx: 0.7, dy: 0.5))
        XCTAssert(any("words").waitForExistence(timeout: 5))
    }

    /// With a server from before the feed.
    func testThePicturesOfACardComeBeforeIt() {
        open(["-taught", "YES", "-server", "story"])
        for option in ["Side panel", "Top bar", "Bottom sheet"] {
            seen("post-\(option)")
            sleep(1)
            shot("story-\(option)")
            swipe(-260)
        }
        question("Where do the filters go?")
        sleep(1)
        shot("story-question")
        swipe(-260)
        question("Which colour for the button?")
        swipe(260)
        question("Where do the filters go?")
        drag(lane("Top bar"), 260, 0)
        question("Which colour for the button?")
    }
    func testALongPageIsReadAtItsSize() {
        open(["-taught", "YES", "-server", "letter"])
        seen("post-The letter")
        // The page is light and its words go over the dark, in their place from the start.
        for _ in 0..<20 where light(CGRect(x: 0.1, y: 0.3, width: 0.8, height: 0.3)) < 0.5 { sleep(1) }
        shot("letter")
        XCTAssertGreaterThan(light(CGRect(x: 0.1, y: 0.3, width: 0.8, height: 0.3)), 0.5, "the page is there")
        XCTAssertLessThan(light(CGRect(x: 0.1, y: 0.9, width: 0.8, height: 0.05)), 0.4, "and it does not push its words away")
        any("post-The letter").tap()
        XCTAssert(any("close-file").waitForExistence(timeout: 8))
        XCTAssert(app.webViews.staticTexts["The spring letter"].waitForExistence(timeout: 20))
        sleep(1)
        shot("letter-open")
        let last = app.webViews.staticTexts["Bread without kneading"], bottom = app.windows.firstMatch.frame.maxY
        for _ in 0..<6 where last.frame.maxY > bottom { app.webViews.firstMatch.swipeUp(); sleep(2) }
        XCTAssertLessThan(last.frame.maxY, bottom, "the rest of the page is out of reach")
        shot("letter-further")
        any("close-file").tap()
        turn("The letter")
        question("Send the letter?")
    }
    func testFilesOpenFromTheCard() {
        open(["-taught", "YES", "-server", "story"])
        for option in ["Side panel", "Top bar", "Bottom sheet"] { seen("post-\(option)"); swipe(-260) }
        for (name, kind) in [("Filter.swift", "code"), ("plan.md", "guide")] {
            question("Where do the filters go?")
            if !any("file-\(name)").exists { any("media").tap() }
            any("file-\(name)").tap()
            XCTAssert(app.navigationBars[name].waitForExistence(timeout: 10))
            sleep(1)
            shot("file-\(kind)")
            any("close-file").tap()
            if any("close").waitForExistence(timeout: 2) { any("close").tap() }
        }
    }
}
