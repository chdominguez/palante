import UIKit

enum Haptics {
    private static let soft = UIImpactFeedbackGenerator(style: .soft)
    private static let rigid = UIImpactFeedbackGenerator(style: .rigid)
    private static let heavy = UIImpactFeedbackGenerator(style: .heavy)
    private static let notice = UINotificationFeedbackGenerator()

    static func prepare() { soft.prepare(); rigid.prepare() }
    /// One notch of a push: each one is firmer than the last.
    static func notch(_ step: Int, risky: Bool) {
        (risky ? rigid : soft).impactOccurred(intensity: 0.2 + 0.09 * CGFloat(step))
    }
    /// The point where letting go does it.
    static func ready(risky: Bool) { (risky ? heavy : rigid).impactOccurred(intensity: 1) }
    static func unready() { soft.impactOccurred(intensity: 0.5) }
    static func nudge() { soft.impactOccurred(intensity: 0.6) }
    static func done() { notice.notificationOccurred(.success) }
    static func failed() { notice.notificationOccurred(.error) }
}
