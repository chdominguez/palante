import CoreGraphics

/// How far a finger has to go. The distances are the ones of the web client.
nonisolated enum Reach {
    /// Points of a swipe that is not a push.
    static let away: CGFloat = 96
    /// How far the end is pulled up for a new agent.
    static let drop: CGFloat = 130
    /// Room the knob takes at the end of its lane.
    static let knob: CGFloat = 60
    /// How far back the finger has to go before a lane that was ready lets it go.
    static let slack: CGFloat = 18

    /// Part of the lane a push needs. A risky one needs nearly all of it.
    static func need(risky: Bool) -> CGFloat { risky ? 0.9 : 0.62 }
    static func share(_ x: CGFloat, width: CGFloat) -> CGFloat { width > knob ? x / (width - knob) : 0 }
    static func pushed(_ x: CGFloat, width: CGFloat, risky: Bool) -> Bool { share(x, width: width) > need(risky: risky) }
    static func pulled(_ x: CGFloat) -> Bool { x < -away }

    /// A short, quick push counts when it would have got there by itself. Never on a risky lane, nor from a mere touch.
    static func thrown(_ x: CGFloat, speed: CGPoint, width: CGFloat, risky: Bool) -> Bool {
        !risky && x > 40 && speed.x > 600 && speed.x > abs(speed.y) * 1.5 && pushed(x + speed.x * 0.12, width: width, risky: false)
    }

    /// Steps the hand feels on the way, 0 to 12, closer together as the point comes near. The last one is the answer.
    static func notch(_ x: CGFloat, width: CGFloat, risky: Bool) -> Int {
        if pushed(x, width: width, risky: risky) { return 12 }
        let way = min(1, max(0, share(x, width: width) / need(risky: risky)))
        return min(11, Int(pow(way, 1.5) * 12))
    }

    /// Where the knob is for a finger that has not got there: it falls behind, as against a spring. A risky one is heavy all the way.
    static func held(_ x: CGFloat, width: CGFloat, risky: Bool) -> CGFloat {
        guard x > 0, width > knob else { return x }
        let point = need(risky: risky) * (width - knob), way = min(1, x / point)
        return x - (risky ? 30 * way * way : 16 * pow(way, 5))
    }
}

nonisolated enum LaneID: Hashable, Sendable { case option(Int), other, next }
