import SwiftUI

/// A lane by itself, outside a card.
struct SendLane: View {
    let label: String
    let id: String
    var pointed = false
    var missed: () -> Void = {}
    let action: () async -> Void
    @State private var hand = Hand()
    @State private var held = false
    @State private var busy = false
    @State private var sent = false
    @State private var nudges = 0
    @State private var width: CGFloat = 340
    @Environment(\.accessibilityReduceMotion) private var calm

    var body: some View {
        LaneView(label: label, look: .send) { .init(push: hand.push, swell: hand.swell, held: held, ready: hand.ready, sent: sent, nudges: nudges) }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .contentShape(.rect)
            .onTapGesture { nudges += 1; Haptics.nudge() }
            .pointed(pointed && hand.push == 0 && !busy)
            .gesture(CardPan(sideways: true, touched: { held = $0 != nil && !busy; if held { Haptics.prepare() } }, handle: pan))
            .onChange(of: calm, initial: true) { hand.calm = calm }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label).accessibilityAddTraits(.isButton).accessibilityAction { go() }
            .accessibilityIdentifier(id)
    }

    private func pan(_ phase: CardPan.Phase) {
        guard !busy else { return }
        switch phase {
        case .began: hand.began()
        case .moved(let by): hand.moved(by.width, width: width, risky: false, pulls: false)
        case .ended(let cancelled, let speed, _):
            if hand.ended(cancelled: cancelled, speed: speed) { return go(speed.x) }
            hand.rest(speed.x)
            if !cancelled { missed() }
        }
    }
    private func go(_ speed: CGFloat = 0) {
        guard !busy else { return }
        busy = true
        let time = hand.launch(speed, over: width)
        Task {
            if time > 0 { try? await Task.sleep(for: .seconds(time), tolerance: .zero) }
            sent = true
            Haptics.land()
            await action()
            (sent, busy) = (false, false)
            hand.rest()
        }
    }
}
