import SwiftUI

/// The finger on a lane: where it has the knob, what it feels, and whether letting go does it.
@Observable final class Hand {
    /// Points the knob is from its place. Right is an answer, left a question.
    private(set) var push: CGFloat = 0
    private(set) var ready = false
    /// How fast it goes, -1 to 1: what is soft gives with it.
    private(set) var swell: CGFloat = 0
    /// How much of its moment at the end a risky one has been held, 0 to 1.
    private(set) var hold: CGFloat = 0
    /// A risky one went a good way and came back.
    @ObservationIgnored private(set) var unsent = false
    @ObservationIgnored var calm = false
    @ObservationIgnored private var finger: CGFloat = 0
    /// What the finger moved before it was known to be a push. The knob makes up for it on the way, and does not jump.
    @ObservationIgnored private var slip: CGFloat?
    @ObservationIgnored private var width: CGFloat = 0
    @ObservationIgnored private var risky = false
    @ObservationIgnored private var notch = 0
    @ObservationIgnored private var last = 0.0
    /// A finger that stops says nothing.
    @ObservationIgnored private var still: Task<Void, Never>?
    /// A risky lane has to be held at its end for a moment.
    @ObservationIgnored private var seat: Task<Void, Never>?
    static let wait = 0.16

    func began() {
        slip = nil
        notch = 0
        finger = 0
        (ready, hold, unsent) = (false, 0, false)
        last = CACurrentMediaTime()
        Haptics.grab()
    }

    func moved(_ x: CGFloat, width: CGFloat, risky: Bool, pulls: Bool) {
        (self.width, self.risky) = (width, risky)
        let before = finger
        finger = min(max(x, pulls ? -(width - Reach.knob) : 0), width - Reach.knob)
        bulge(finger - before)
        let slip = slip ?? min(20, max(-20, finger))
        self.slip = slip
        let knob = Reach.held(finger, width: width, risky: risky) - slip * max(0, 1 - abs(finger - slip) / 30)
        push = finger > 0 ? max(0, knob) : min(0, knob)
        let now = Reach.notch(finger, width: width, risky: risky)
        if now > notch, now < 12 { Haptics.notch(now, risky: risky) }
        notch = now
        // What was ready goes on so for a little way back, or it would tremble at the point.
        let there = Reach.pushed(finger + (ready && finger > 0 ? Reach.slack : 0), width: width, risky: risky)
        if there, risky, !ready { return sit() }
        if seat != nil { rise() }
        turn(there || (pulls && Reach.pulled(finger)))
    }
    private func bulge(_ by: CGFloat) {
        guard !calm else { return }
        let now = CACurrentMediaTime(), speed = by / max(0.004, now - last)
        last = now
        swell += (min(1, max(-1, speed / 1400)) - swell) * 0.3
        still?.cancel()
        still = Task {
            try? await Task.sleep(for: .milliseconds(50))
            if !Task.isCancelled { withAnimation(.spring(duration: 0.3, bounce: 0.5)) { swell = 0 } }
        }
    }
    private func sit() {
        guard seat == nil else { return }
        Haptics.seat(Self.wait)
        withAnimation(.linear(duration: Self.wait)) { hold = 1 }
        seat = Task {
            try? await Task.sleep(for: .seconds(Self.wait), tolerance: .zero)
            if !Task.isCancelled { turn(true) }
        }
    }
    /// It is caught, or the finger left its end too soon.
    private func rise() {
        seat?.cancel()
        seat = nil
        guard !ready else { return }
        Haptics.rise()
        open()
    }
    private func open() { if hold > 0 { withAnimation(.easeOut(duration: 0.12)) { hold = 0 } } }
    private func turn(_ now: Bool) {
        guard now != ready else { return }
        ready = now
        if !now { open() }
        now ? Haptics.ready(risky: risky) : Haptics.unready()
    }

    /// Whether what it did counts.
    func ended(cancelled: Bool, speed: CGPoint, rested: Double = 0) -> Bool {
        // When the app stalls, the finger can be up before its wait is over here.
        if !cancelled, seat != nil, rested >= Self.wait { turn(true) }
        let went = goes(cancelled, speed)
        if seat != nil, !ready { Haptics.rise() }
        seat?.cancel()
        seat = nil
        still?.cancel()
        unsent = !went && risky && finger > Reach.away
        if unsent { Haptics.unsent() }
        return went
    }
    private func goes(_ cancelled: Bool, _ speed: CGPoint) -> Bool {
        guard !cancelled else { return false }
        // Thrown back at the last moment. And a risky one that was still going was not held: when the app stalls, its wait runs out by itself.
        if ready, finger > 0, speed.x < -600 || (risky && speed.x > 300) { return false }
        return ready || Reach.thrown(finger, speed: speed, width: width, risky: risky)
    }

    /// What it takes the blow to come to its full, on screen and in the hand. It starts that much before the knob gets there.
    static let blow = 0.04

    /// To its end, as fast as the finger had it. Says when the blow starts. Without a finger, over a lane as wide as it is told.
    func launch(_ speed: CGFloat = 0, over wide: CGFloat) -> Double {
        let way = (push > 0 ? width : wide) - Reach.knob, left = way - push
        // A risky one was already caught at its end.
        guard !calm, left > 4, !(risky && ready) else { (push, ready, swell) = (way, true, 0); return 0 }
        let time = min(0.15, max(0.08, left / max(speed, 1))), slope = min(1, max(0.4, speed * time / left))
        withAnimation(.timingCurve(0.33, 0.33 * slope, 0.7, 0.62, duration: time)) { (push, ready, swell) = (way, true, 0) }
        return time - Self.blow
    }

    func rest(_ speed: CGFloat = 0) {
        let back = push == 0 ? 0 : min(12, max(-3, -speed / push))
        withAnimation(calm ? nil : .interpolatingSpring(duration: 0.34, bounce: 0.3, initialVelocity: back)) { (push, ready, swell, hold) = (0, false, 0, 0) }
    }
    /// Without a way back: the lane is gone.
    func clear() { (push, ready, swell, hold) = (0, false, 0, 0) }
}
