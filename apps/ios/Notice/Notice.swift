import UserNotifications

/// Puts the buttons of its card on each notice of the server, before it is shown.
final class Dresser: UNNotificationServiceExtension {
    private var show: ((UNNotificationContent) -> Void)?
    private var note: UNNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler show: @escaping (UNNotificationContent) -> Void) {
        guard let note = request.content.mutableCopy() as? UNMutableNotificationContent else { return show(request.content) }
        self.show = show
        self.note = request.content
        nonisolated(unsafe) let (ready, mine, done) = (note, self, show)
        Task {
            await Choices.offer(on: ready)
            mine.show = nil
            done(ready)
        }
    }

    /// Late: as it came.
    override func serviceExtensionTimeWillExpire() {
        if let note { show?(note) }
    }
}
