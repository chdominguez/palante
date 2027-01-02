import SwiftUI

/// One finger over the whole card. UIKit's recognizer tells a cancelled touch from a finished one, which SwiftUI's does not.
struct CardPan: UIGestureRecognizerRepresentable {
    enum Phase { case began(vertical: Bool, at: CGPoint), moved(CGSize), ended(cancelled: Bool, speed: CGPoint = .zero, rested: Double = 0) }
    /// Up and down belong to a scroll: always, or where the finger landed.
    var sideways = false
    var scrolls: (_ at: CGPoint, _ down: Bool) -> Bool = { _, _ in false }
    /// Where a finger is on it, moving or not.
    var touched: (CGPoint?) -> Void = { _ in }
    let handle: (Phase) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Judge { Judge() }
    func makeUIGestureRecognizer(context: Context) -> Pan {
        let pan = Pan()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        context.coordinator.scrolls = { sideways || scrolls($0, $1) }
        pan.touched = touched
        pan.handle = handle
        return pan
    }
    func updateUIGestureRecognizer(_ pan: Pan, context: Context) {
        context.coordinator.scrolls = { sideways || scrolls($0, $1) }
        pan.touched = touched
        pan.handle = handle
    }

    func handleUIGestureRecognizerAction(_ pan: Pan, context: Context) {
        pan.tell()
    }

    /// Measures from where the finger landed. The system's own translation leaves out the first stretch of a quick push.
    final class Pan: UIPanGestureRecognizer {
        private(set) var start = CGPoint.zero
        var touched: (CGPoint?) -> Void = { _ in }
        var handle: (Phase) -> Void = { _ in }
        private var told = State.possible
        private var finished: (by: CGSize, speed: CGPoint, rested: Double)?
        /// When the finger last moved, and when it left: in the time of the touches, whatever the app was doing.
        private var moved = 0.0, left = 0.0
        /// How long it was still before it left.
        private var rested: Double { left - moved }
        /// In points a second. A finger that stopped before it left has none, and the system still tells the last one it had.
        private var speed: CGPoint { rested > 0.08 ? .zero : velocity(in: nil) }

        // The window's coordinates: SwiftUI's .global ones.
        private var by: CGSize { let now = location(in: nil); return CGSize(width: now.x - start.x, height: now.y - start.y) }

        func tell() {
            told = state
            switch state {
            case .began: begin(by)
            case .changed: handle(.moved(by))
            case .ended: handle(.ended(cancelled: false, speed: speed, rested: rested))
            case .cancelled, .failed: handle(.ended(cancelled: true))
            default: break
            }
        }
        private func begin(_ by: CGSize) {
            handle(.began(vertical: abs(by.height) >= abs(by.width), at: start))
            handle(.moved(by))
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            if numberOfTouches == 0, let touch = touches.first { start = touch.location(in: nil) }
            moved = event.timestamp
            super.touchesBegan(touches, with: event)
            touched(start)
        }
        override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
            moved = event.timestamp
            super.touchesMoved(touches, with: event)
        }
        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
            left = event.timestamp
            super.touchesEnded(touches, with: event)
            if state == .ended { finished = (by, speed, rested) }
        }
        override func reset() {
            super.reset()
            // Now and then SwiftUI passes on nothing of a whole swipe: it counts all the same.
            if let finished, told != .ended {
                if told == .possible { begin(finished.by) }
                handle(.ended(cancelled: false, speed: finished.speed, rested: finished.rested))
            }
            finished = nil
            told = .possible
            touched(nil)
        }
    }

    final class Judge: NSObject, UIGestureRecognizerDelegate {
        var scrolls: (CGPoint, Bool) -> Bool = { _, _ in false }
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? Pan else { return true }
            let speed = pan.velocity(in: pan.view)
            guard scrolls(pan.start, speed.y > 0) else { return true }
            return abs(speed.x) > abs(speed.y)
        }
        /// A scroll waits to hear that the finger is for it.
        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool { other.view is UIScrollView && other is UIPanGestureRecognizer }
    }
}

/// Two fingers that open over something. Nothing once one of them is lifted.
struct Pinch: UIGestureRecognizerRepresentable {
    struct Hold { let scale: CGFloat, start: CGPoint, now: CGPoint }
    let handle: (Hold?) -> Void

    final class Start { var at: CGPoint? }
    func makeCoordinator(converter: CoordinateSpaceConverter) -> Start { Start() }
    func makeUIGestureRecognizer(context: Context) -> UIPinchGestureRecognizer { UIPinchGestureRecognizer() }
    func handleUIGestureRecognizerAction(_ pinch: UIPinchGestureRecognizer, context: Context) {
        let now = context.converter.localLocation
        if pinch.state == .began { context.coordinator.at = now }
        // With one finger left, the middle of both jumps to it.
        guard pinch.state == .began || pinch.state == .changed, pinch.numberOfTouches > 1, let start = context.coordinator.at else {
            context.coordinator.at = nil
            return handle(nil)
        }
        handle(Hold(scale: pinch.scale, start: start, now: now))
    }
}
