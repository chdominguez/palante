import SwiftUI

/// The gestures, learnt by doing them on sample cards. Each step lets through only its own.
@Observable final class Lesson {
    enum Step: Int, CaseIterable { case push, undo, later, back, voice, details, ask, risky }
    enum Hint: Hashable { case push(LaneID, far: Bool), pull(LaneID), media, tap(Spot), up, down, none }

    private(set) var step: Step? = .push
    let model: DeckModel
    @ObservationIgnored var finished: () -> Void = {}

    init() {
        // The undo waits for you here.
        model = DeckModel(SampleDeck(undoSeconds: 600))
        model.voice.script = String(localized: "The second one", table: "Sample")
        model.prompt = String(localized: "Why did e2e fail before?", table: "Sample")
        model.gate = { [weak self] in self?.lets($0) ?? true }
        model.did = { [weak self] in self?.did($0) }
    }

    private var expected: Move? {
        switch step {
        case .push: .answer
        case .undo: .undo
        case .later: .later
        case .back: .back
        case .voice: .voice
        case .details: .details
        case .ask: .ask
        case .risky: .risky
        case nil: nil
        }
    }

    private func lets(_ move: Move) -> Bool { move == expected || (step == .voice && move == .answer && model.voice.listening) }

    private func did(_ move: Move) {
        guard let step, move == expected else { return }
        withAnimation(.smooth) { self.step = Step(rawValue: step.rawValue + 1) }
        guard self.step == nil else { return }
        Task {
            try? await Task.sleep(for: .seconds(1.4))
            finished()
        }
    }

    var title: LocalizedStringKey {
        switch step {
        case .push: "Push to answer"
        case .undo: "Take it back"
        case .later: "Up: not now"
        case .back: "Down: back"
        case .voice: "Or say it"
        case .details: "Tap to see it all"
        case .ask: "Pull to ask"
        case .risky: "Marked: all the way"
        case nil: "That's it"
        }
    }

    var hint: Hint {
        switch step {
        case .push: .push(.option(0), far: false)
        case .undo: .tap(.undo)
        case .later: .up
        case .back: .down
        case .voice: .tap(.voice)
        case .details: .media
        case .ask: .pull(.option(0))
        case .risky: .push(.option(0), far: true)
        case nil: .none
        }
    }
}

struct TutorialView: View {
    let end: () -> Void
    @State private var lesson = Lesson()

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                HStack(spacing: 5) {
                    ForEach(Lesson.Step.allCases, id: \.self) { step in
                        Capsule().fill(step.rawValue < (lesson.step?.rawValue ?? 99) ? Color.go : step == lesson.step ? .text : .knob).frame(height: 5)
                    }
                }
                .accessibilityElement()
                .accessibilityLabel("Tutorial")
                .accessibilityValue(Text(verbatim: "\(min(8, (lesson.step?.rawValue ?? 7) + 1))/8"))
                Button("Skip", action: end).strong().foregroundStyle(.muted).frame(minHeight: 44).accessibilityIdentifier("skip")
            }
            .padding(.horizontal, 24)
            Text(lesson.title)
                .font(.largeTitle).fontWeight(.semibold).tracking(-0.8).foregroundStyle(.text)
                .lineLimit(1).minimumScaleFactor(0.6)
                .id(lesson.step)
                .transition(.push(from: .trailing))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 24).padding(.top, 6).padding(.bottom, 16)
                .accessibilityAddTraits([.isHeader, .updatesFrequently])
                .accessibilityIdentifier("lesson")
            DeckView(model: lesson.model, lesson: lesson)
                .clipShape(.rect(cornerRadius: 38))
                .overlay { RoundedRectangle(cornerRadius: 38).strokeBorder(.line) }
                .padding(.horizontal, 10).padding(.bottom, 6)
        }
        .frame(maxWidth: 600)
        .frame(maxWidth: .infinity)
        .background(.card)
        .onAppear { lesson.finished = end }
        .onChange(of: lesson.step) { AccessibilityNotification.ScreenChanged().post() }
    }
}

/// A finger that shows the gesture until yours takes over.
struct Ghost: View {
    let hint: Lesson.Hint
    let model: DeckModel
    let spots: Spots
    @Environment(\.accessibilityReduceMotion) private var calm

    private enum Phase: CaseIterable { case away, touch, move, lift }

    var body: some View {
        if let path, !model.holding, !model.busy, model.composer == nil, model.details == nil, !model.voice.listening {
            if calm {
                finger.position(path.start).overlay { if path.move != .zero { arrow(path.move).position(x: path.start.x + path.move.width * 0.5, y: path.start.y + path.move.height * 0.5) } }
            } else {
                PhaseAnimator(Phase.allCases) { phase in
                    let gone = phase == .move || phase == .lift
                    finger
                        .scaleEffect(phase == .away || phase == .lift ? 1.35 : 1)
                        .opacity(phase == .away || phase == .lift ? 0 : 1)
                        .position(x: path.start.x + (gone ? path.move.width : 0), y: path.start.y + (gone ? path.move.height : 0))
                } animation: { phase in
                    switch phase {
                    case .away: .linear(duration: 0.5)
                    case .touch: .easeOut(duration: 0.3)
                    case .move: path.move == .zero ? .linear(duration: 0.35) : .smooth(duration: 0.85)
                    case .lift: .easeIn(duration: 0.25)
                    }
                }
                .id(hint)
            }
        }
    }

    private var finger: some View {
        Circle().fill(.text.opacity(0.28)).overlay { Circle().strokeBorder(.text, lineWidth: 3) }.frame(width: 50, height: 50)
            .shadow(color: .black.opacity(0.3), radius: 8).allowsHitTesting(false).accessibilityHidden(true)
    }
    private func arrow(_ by: CGSize) -> some View {
        Image(systemName: by.width > 0 ? "arrow.right" : by.width < 0 ? "arrow.left" : by.height < 0 ? "arrow.up" : "arrow.down")
            .font(.title).fontWeight(.semibold).foregroundStyle(.text).allowsHitTesting(false).accessibilityHidden(true)
    }

    private var path: (start: CGPoint, move: CGSize)? {
        let card = model.shown?.id ?? ""
        return switch hint {
        case .media: spots.frames[.media(card: card)].map { (CGPoint(x: $0.midX, y: $0.midY), .zero) }
        case .push(let lane, let far): spots.frames[.lane(lane, card: card)].map { (CGPoint(x: $0.minX + 29, y: $0.midY), CGSize(width: ($0.width - Reach.knob) * (far ? 1 : 0.75), height: 0)) }
        case .pull(let lane): spots.frames[.lane(lane, card: card)].map { (CGPoint(x: $0.maxX - 60, y: $0.midY), CGSize(width: -150, height: 0)) }
        case .tap(let spot): spots.frames[spot].map { (CGPoint(x: $0.midX, y: $0.midY), .zero) }
        case .up: (CGPoint(x: model.size.width / 2, y: model.size.height * 0.62), CGSize(width: 0, height: -190))
        case .down: (CGPoint(x: model.size.width / 2, y: model.size.height * 0.3), CGSize(width: 0, height: 190))
        case .none: nil
        }
    }
}
