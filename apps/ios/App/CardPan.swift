import SwiftUI

/// One finger over the whole card. UIKit's recognizer tells a cancelled touch from a finished one, which SwiftUI's does not.
struct CardPan: UIGestureRecognizerRepresentable {
    enum Phase { case began(vertical: Bool, at: CGPoint), moved(CGSize), ended(cancelled: Bool, speed: CGFloat = 0) }
    /// Up and down belong to a scroll: always, or where the finger landed.
    var sideways = false
    var scrolls: (CGPoint) -> Bool = { _ in false }
    /// A finger is on it, moving or not.
    var touched: (Bool) -> Void = { _ in }
    let handle: (Phase) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Judge { Judge() }
    func makeUIGestureRecognizer(context: Context) -> Pan {
        let pan = Pan()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        context.coordinator.scrolls = { sideways || scrolls($0) }
        pan.touched = touched
        return pan
    }
    func updateUIGestureRecognizer(_ pan: Pan, context: Context) {
        context.coordinator.scrolls = { sideways || scrolls($0) }
        pan.touched = touched
    }

    func handleUIGestureRecognizerAction(_ pan: Pan, context: Context) {
        // The window's coordinates: SwiftUI's .global ones.
        let now = pan.location(in: nil), by = CGPoint(x: now.x - pan.start.x, y: now.y - pan.start.y)
        switch pan.state {
        case .began:
            handle(.began(vertical: abs(by.y) >= abs(by.x), at: pan.start))
            handle(.moved(CGSize(width: by.x, height: by.y)))
        case .changed: handle(.moved(CGSize(width: by.x, height: by.y)))
        // Up and down, in points a second.
        case .ended: handle(.ended(cancelled: false, speed: pan.velocity(in: nil).y))
        case .cancelled, .failed: handle(.ended(cancelled: true))
        default: break
        }
    }

    /// Measures from where the finger landed. The system's own translation leaves out the first stretch of a quick push.
    final class Pan: UIPanGestureRecognizer {
        private(set) var start = CGPoint.zero
        var touched: (Bool) -> Void = { _ in }
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            if numberOfTouches == 0, let touch = touches.first { start = touch.location(in: nil) }
            super.touchesBegan(touches, with: event)
            touched(true)
        }
        override func reset() {
            super.reset()
            touched(false)
        }
    }

    final class Judge: NSObject, UIGestureRecognizerDelegate {
        var scrolls: (CGPoint) -> Bool = { _ in false }
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? Pan, scrolls(pan.start) else { return true }
            let speed = pan.velocity(in: pan.view)
            return abs(speed.x) > abs(speed.y)
        }
    }
}
