import CoreGraphics

/// How far a finger has to go. The numbers are the ones of the web client.
nonisolated enum Reach {
    /// Points of a swipe that is not a push.
    static let away: CGFloat = 96
    /// Room the knob takes at the end of its lane.
    static let knob: CGFloat = 60

    /// Part of the lane a push needs. A risky one needs nearly all of it.
    static func need(risky: Bool) -> CGFloat { risky ? 0.9 : 0.62 }
    static func share(_ x: CGFloat, width: CGFloat) -> CGFloat { width > knob ? x / (width - knob) : 0 }
    static func pushed(_ x: CGFloat, width: CGFloat, risky: Bool) -> Bool { share(x, width: width) > need(risky: risky) }
    static func pulled(_ x: CGFloat) -> Bool { x < -away }

    /// Steps the hand feels on the way, 0 to 8. The last one is the answer.
    static func notch(_ x: CGFloat, width: CGFloat, risky: Bool) -> Int {
        if pushed(x, width: width, risky: risky) { return 8 }
        return min(7, max(0, Int(share(x, width: width) / need(risky: risky) * 8)))
    }
}

nonisolated enum LaneID: Hashable, Sendable { case option(Int), other, next }
nonisolated enum Way: Equatable, Sendable { case right, left, up }
