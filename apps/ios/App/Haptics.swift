import CoreHaptics
import UIKit

enum Haptics {
    private static let soft = UIImpactFeedbackGenerator(style: .soft)
    private static let notice = UINotificationFeedbackGenerator()
    /// For a lane, whose blows have a body and not only a strength. It stops by itself when nobody pushes.
    private static let engine: CHHapticEngine? = {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics, let engine = try? CHHapticEngine() else { return nil }
        engine.playsHapticsOnly = true
        engine.isAutoShutdownEnabled = true
        return engine
    }()

    /// Awake by the time the finger starts to push.
    static func prepare() { engine?.start(completionHandler: nil) }

    private static func blow(_ strength: Float, _ sharp: Float, at time: Double = 0, lasts: Double = 0) -> CHHapticEvent {
        CHHapticEvent(eventType: lasts > 0 ? .hapticContinuous : .hapticTransient, parameters: [
            .init(parameterID: .hapticIntensity, value: strength), .init(parameterID: .hapticSharpness, value: sharp),
        ] + (lasts > 0 ? [.init(parameterID: .decayTime, value: Float(lasts)), .init(parameterID: .sustained, value: 0)] : []), relativeTime: time, duration: lasts)
    }
    @discardableResult private static func play(_ events: CHHapticEvent...) -> CHHapticPatternPlayer? {
        guard let engine, let pattern = try? CHHapticPattern(events: events, parameters: []), let player = try? engine.makePlayer(with: pattern) else { return nil }
        try? player.start(atTime: CHHapticTimeImmediate)
        return player
    }

    static func grab() { play(blow(0.35, 0.5)) }
    /// The teeth of the rail: each one is firmer than the last, and on a risky one they are blunt and heavy.
    static func notch(_ step: Int, risky: Bool) {
        let way = Float(step) / 12
        play(risky ? blow(0.3 + 0.35 * way, 0.1) : blow(0.16 + 0.3 * way, 0.35 + 0.35 * way))
    }
    /// A risky knob at its end, which still has to be held: it grows until the latch.
    static func seat(_ time: Double) {
        holding = play(blow(0.6, 0.05), CHHapticEvent(eventType: .hapticContinuous, parameters: [
            .init(parameterID: .hapticIntensity, value: 0.7), .init(parameterID: .hapticSharpness, value: 0.2), .init(parameterID: .attackTime, value: Float(time)),
        ], relativeTime: 0.02, duration: time - 0.02))
    }
    private static var holding: CHHapticPatternPlayer?
    /// It left its end before its time.
    static func rise() { try? holding?.stop(atTime: CHHapticTimeImmediate); holding = nil }
    /// A risky one that comes back: two dull ones, like a head that says no.
    static func unsent() { play(blow(0.7, 0.05, at: 0.03), blow(0.5, 0.05, at: 0.15)) }
    /// The point where letting go does it: a latch, in two parts.
    static func ready(risky: Bool) { play(blow(1, risky ? 0.6 : 0.9), blow(risky ? 0.9 : 0.5, 0.25, at: 0.045)) }
    static func unready() { play(blow(0.45, 0.2)) }
    /// The knob against the end of its lane.
    static func land() { play(blow(1, 0.45, at: Hand.blow), blow(0.55, 0.15, at: Hand.blow + 0.01, lasts: 0.16)) }

    static func nudge() { soft.impactOccurred(intensity: 0.6) }
    static func done() { notice.notificationOccurred(.success) }
    static func failed() { notice.notificationOccurred(.error) }
}
