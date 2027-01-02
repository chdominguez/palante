import BackgroundTasks
import UIKit
import UserNotifications

/// Notices of new cards. The server sends them when it has a key for Apple's push service and the app is signed for it.
/// Without that, iOS wakes the app now and then, and it looks. The icon carries the count.
enum Alerts {
    static let task = "\(Bundle.main.bundleIdentifier!).refresh"
    /// The server names the same file.
    static let sound = UNNotificationSoundName("notice.wav")
    /// `bool` also reads the NO of a launch argument, which is text.
    static var on: Bool { UserDefaults.standard.object(forKey: "alerts") == nil || UserDefaults.standard.bool(forKey: "alerts") }
    private static var seen: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: "seen") ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: "seen") }
    }
    /// The server knows where to find this phone, so what is new is not for the app to tell.
    private static var pushed: Bool {
        get { UserDefaults.standard.bool(forKey: "pushed") }
        set { UserDefaults.standard.set(newValue, forKey: "pushed") }
    }
    private static var server: Server? { UserDefaults.standard.string(forKey: "server").flatMap(URL.init(string:)).map { Server($0) } }

    /// A card is new again when it comes back with a reply.
    static func key(_ card: Card) -> String { "\(card.id):\(card.thread.count)" }
    static func fresh(_ cards: [Card], seen: Set<String>) -> [Card] {
        // Finished work can wait until somebody looks.
        cards.filter { !seen.contains(key($0)) && $0.finished == nil }
    }

    static func ask() async -> Bool { (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false }

    /// What is on screen needs no notice.
    static func saw(_ deck: Deck) {
        seen = Set(deck.cards.map(key))
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        UNUserNotificationCenter.current().setBadgeCount(on ? deck.cards.count : 0)
    }

    /// Not connected any more: nothing of that deck stays on the phone.
    static func clear() {
        seen = []
        pushed = false
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        UNUserNotificationCenter.current().setBadgeCount(0)
    }

    // From the server

    /// Apple gives the address of the phone, which can change. Without the permission in the signature it gives none, and all stays as it was.
    static func register(_ deck: Deck) {
        if deck.push == true, on { UIApplication.shared.registerForRemoteNotifications() } else if pushed { Task { await found(nil) } }
    }
    static func found(_ address: String?) async {
        pushed = (try? await server?.notices(at: address, name: UIDevice.current.name)) != nil && address != nil
    }
    static func missed(_ error: Error) async {
        // Signed without the permission: the app looks by itself.
        if (error as NSError).code == 3000 { pushed = false }
        await tell("no address from Apple, \(error.localizedDescription)")
    }
    /// The log of the server says it, or nobody would know why no notice comes.
    static func tell(_ why: String) async { try? await server?.notices(at: nil, name: UIDevice.current.name, why: why) }

    /// Answered somewhere else.
    static func drop(_ places: [String], left: Int) async {
        let center = UNUserNotificationCenter.current()
        let old = await center.deliveredNotifications().map(\.request).filter { ($0.content.userInfo["place"] as? String).map(places.contains) == true }.map(\.identifier)
        center.removeDeliveredNotifications(withIdentifiers: old)
        try? await center.setBadgeCount(left)
    }

    /// From the buttons of a notice.
    static func answer(_ notice: Notice, _ action: Action, title: String) async {
        guard let server else { return }
        var trouble: Error?
        do {
            // The card may be another one by now. It gets the answer only when it still asks the same.
            guard let now = try await notice.answer(action, in: server.deck()) else { throw Trouble.closed }
            try await server.act(now.card, now.action)
        } catch { trouble = error }
        await look()
        // After the look, which takes away the notices of closed cards.
        guard let trouble else { return }
        let note = UNMutableNotificationContent()
        note.title = title
        note.body = Say.trouble(trouble)
        note.userInfo = ["card": notice.id, "place": notice.place ?? ""]
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: notice.id, content: note, trigger: nil))
    }

    // From the app

    static func schedule() {
        guard on else { return BGTaskScheduler.shared.cancelAllTaskRequests() }
        let request = BGAppRefreshTaskRequest(identifier: task)
        request.earliestBeginDate = .now + 10 * 60
        try? BGTaskScheduler.shared.submit(request)
    }

    static func note(_ card: Card) -> UNMutableNotificationContent {
        let note = UNMutableNotificationContent(), plain = !card.picker && card.steps == nil
        note.title = card.title
        note.body = card.question
        note.sound = UNNotificationSound(named: sound)
        note.threadIdentifier = "cards"
        note.userInfo = ["card": card.id, "place": card.notice ?? "", "write": plain, "options": plain ? card.options.map { ["label": $0.label, "risky": $0.risky] as [String: Any] } : []]
        return note
    }

    static func look() async {
        schedule()
        guard on, let server else { return }
        let deck: Deck
        do { deck = try await server.deck() } catch {
            if error as? Trouble == .signIn { clear() }
            return
        }
        let center = UNUserNotificationCenter.current()
        if !pushed {
            for card in fresh(deck.cards, seen: seen) {
                let note = note(card)
                await Choices.offer(on: note)
                try? await center.add(UNNotificationRequest(identifier: card.id, content: note, trigger: nil))
            }
        }
        // Answered somewhere else. The server takes back its own too, but iOS may hold that for long.
        let old = await center.deliveredNotifications().map(\.request).filter { Notice($0.content)?.card(in: deck) == nil }.map(\.identifier)
        center.removeDeliveredNotifications(withIdentifiers: old)
        seen = Set(deck.cards.map(key))
        try? await center.setBadgeCount(deck.cards.count)
    }
}

extension Notice {
    func card(in deck: Deck) -> Card? { deck.cards.first { $0.id == id } ?? deck.cards.first { $0.notice != nil && $0.notice == place } }

    /// The same answer for the card as it is now, or nil when it asks something else.
    func answer(_ action: Action, in deck: Deck) -> (card: String, action: Action)? {
        guard let now = card(in: deck), now.question == question, !now.picker, now.steps == nil else { return nil }
        guard case .answer(let i) = action else { return (now.id, action) }
        guard options.indices.contains(i), let at = now.options.firstIndex(where: { $0.label == options[i] }), !now.options[at].risky else { return nil }
        return (now.id, .answer(option: at))
    }
}

/// What iOS tells the app of its notices.
@Observable final class Notices: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /// The one that was tapped.
    var tapped: Notice?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Task { await Alerts.found(token.map { String(format: "%02x", $0) }.joined()) }
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { await Alerts.missed(error) }
    }
    func application(_ application: UIApplication, didReceiveRemoteNotification info: [AnyHashable: Any]) async -> UIBackgroundFetchResult {
        guard let gone = info["gone"] as? [String] else { return .noData }
        await Alerts.drop(gone, left: info["badge"] as? Int ?? 0)
        return .newData
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let content = response.notification.request.content, title = content.title, chosen = response.actionIdentifier
        let notice = Notice(content), text = (response as? UNTextInputNotificationResponse)?.userText
        nonisolated(unsafe) let done = done
        Task { @MainActor in
            if let notice { await take(notice, chosen, text, title) }
            done()
        }
    }
    private func take(_ notice: Notice, _ chosen: String, _ text: String?, _ title: String) async {
        if chosen == UNNotificationDefaultActionIdentifier || chosen == Choices.open { tapped = notice }
        else if let text { await Alerts.answer(notice, .reply(text), title: title) }
        else if chosen.hasPrefix(Choices.option), let option = Int(chosen.dropFirst(Choices.option.count)) { await Alerts.answer(notice, .answer(option: option), title: title) }
    }
}
