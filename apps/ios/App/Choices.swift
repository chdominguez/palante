import UserNotifications

/// What a notice says of its card, to find it again.
nonisolated struct Notice: Equatable, Sendable {
    var id: String, place: String?, question = "", options: [String] = []

    init(id: String, place: String? = nil, question: String = "", options: [String] = []) { self.id = id; self.place = place; self.question = question; self.options = options }
    init?(_ content: UNNotificationContent) {
        guard let card = content.userInfo["card"] as? String else { return nil }
        self.init(id: card, place: content.userInfo["place"] as? String, question: content.body, options: (content.userInfo["options"] as? [[String: Any]] ?? []).map { $0["label"] as? String ?? "" })
    }
}

/// The buttons of a notice: what its card offers. In the app, and in the extension that gets the notices of the server.
nonisolated enum Choices {
    static let open = "open", write = "write", option = "option-"

    /// A category has to be known before its notice is shown, and each card has buttons of its own.
    static func offer(on note: UNMutableNotificationContent) async {
        guard let card = note.userInfo["card"] as? String else { return }
        var actions = (note.userInfo["options"] as? [[String: Any]] ?? []).prefix(4).enumerated().compactMap { i, one -> UNNotificationAction? in
            guard let label = one["label"] as? String else { return nil }
            // What is risky takes the whole push of its lane.
            if one["risky"] as? Bool == true { return UNNotificationAction(identifier: open, title: label, options: [.foreground, .destructive]) }
            return UNNotificationAction(identifier: "\(option)\(i)", title: label, options: .authenticationRequired)
        }
        if note.userInfo["write"] as? Bool == true, actions.count < 4 {
            actions.append(UNTextInputNotificationAction(identifier: write, title: String(localized: "Something else"), options: .authenticationRequired, textInputButtonTitle: String(localized: "Send"), textInputPlaceholder: ""))
        }
        guard !actions.isEmpty else { return }
        let center = UNUserNotificationCenter.current(), id = "card-\(card)"
        // The ones whose notice is gone go too.
        let used = Set(await center.deliveredNotifications().map(\.request.content.categoryIdentifier))
        let kept = await center.notificationCategories().filter { used.contains($0.identifier) && $0.identifier != id }
        center.setNotificationCategories(kept.union([UNNotificationCategory(identifier: id, actions: actions, intentIdentifiers: [])]))
        // Read back, or the notice can be faster.
        _ = await center.notificationCategories()
        note.categoryIdentifier = id
    }
}
