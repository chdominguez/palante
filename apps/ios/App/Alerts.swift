import BackgroundTasks
import UserNotifications

/// Notices of new cards without a push service: iOS wakes the app now and then, and it looks. The icon carries the count.
enum Alerts {
    static let task = "\(Bundle.main.bundleIdentifier!).refresh"
    /// `bool` also reads the NO of a launch argument, which is text.
    static var on: Bool { UserDefaults.standard.object(forKey: "alerts") == nil || UserDefaults.standard.bool(forKey: "alerts") }
    private static var seen: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: "seen") ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: "seen") }
    }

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
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        UNUserNotificationCenter.current().setBadgeCount(0)
    }

    static func schedule() {
        guard on else { return BGTaskScheduler.shared.cancelAllTaskRequests() }
        let request = BGAppRefreshTaskRequest(identifier: task)
        request.earliestBeginDate = .now + 10 * 60
        try? BGTaskScheduler.shared.submit(request)
    }

    static func look() async {
        schedule()
        guard on, let address = UserDefaults.standard.string(forKey: "server"), let origin = URL(string: address) else { return }
        let deck: Deck
        do { deck = try await Server(origin).deck() } catch {
            if error as? Trouble == .signIn { clear() }
            return
        }
        let center = UNUserNotificationCenter.current()
        for card in fresh(deck.cards, seen: seen) {
            let note = UNMutableNotificationContent()
            note.title = card.title
            note.body = card.question
            note.sound = .default
            try? await center.add(UNNotificationRequest(identifier: card.id, content: note, trigger: nil))
        }
        // Answered somewhere else.
        let open = Set(deck.cards.map(\.id))
        let old = await center.deliveredNotifications().map(\.request.identifier).filter { !open.contains($0) }
        center.removeDeliveredNotifications(withIdentifiers: old)
        seen = Set(deck.cards.map(key))
        try? await center.setBadgeCount(deck.cards.count)
    }
}
