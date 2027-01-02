import SwiftUI

/// The gestures, learnt by doing them on sample cards. Each step lets through only its own.
@Observable final class Lesson {
    nonisolated enum Step: Int, CaseIterable {
        // In the order they are learnt. The numbers are kept on the phone.
        case next = 8, push = 0, undo, later, back, voice, details, ask, risky
        var at: Int { Self.allCases.firstIndex(of: self)! }
        var move: Move {
            switch self {
            case .next: .next
            case .push: .answer
            case .undo: .undo
            case .later: .later
            case .back: .back
            case .voice: .voice
            case .details: .details
            case .ask: .ask
            case .risky: .risky
            }
        }
    }

    private(set) var step: Step? = .next
    /// The step before this one has just been done.
    private(set) var praising = false
    /// Gestures that were not the one of the step, or fell short.
    private(set) var misses = 0
    let model: DeckModel
    let spots = Spots()
    @ObservationIgnored var finished: () -> Void = {}
    @ObservationIgnored private var praise: Task<Void, Never>?

    init() {
        // The undo waits for you here.
        let deck = SampleDeck(undoSeconds: 600)
        deck.posts = SampleDeck.buttons
        model = DeckModel(deck)
        model.voice.script = Self.phrase
        model.prompt = String(localized: "Why did e2e fail before?", table: "Sample")
        model.gate = { [weak self] in self?.lets($0) ?? true }
        model.did = { [weak self] in self?.did($0) }
        model.missed = { [weak self] in
            Haptics.nudge()
            self?.misses += 1
        }
    }
    private static let phrase = String(localized: "The second one", table: "Sample")

    private func lets(_ move: Move) -> Bool { move == step?.move || (step == .voice && move == .answer && model.voice.listening) }

    private func did(_ move: Move) {
        // All the pictures, until their question.
        guard let step, move == step.move, move != .next || model.shown != nil else { return }
        // The others already felt it when their card left.
        if [.next, .undo, .back, .details].contains(move) { Haptics.done() }
        if move == .voice { model.forget() }
        self.step = Step.allCases.dropFirst(step.at + 1).first
        praising = true
        praise?.cancel()
        praise = Task {
            try? await Task.sleep(for: .seconds(self.step == nil ? 1.4 : 0.9))
            if Task.isCancelled { return }
            if self.step == nil { return finished() }
            praising = false
            while model.shown == nil, !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(300))
                await model.refresh()
            }
        }
    }

    nonisolated struct Heading: Hashable { var title: String; var gain: String?; var spoken: String?; var done = false }
    /// How far it has got, and what to do now.
    nonisolated struct Page: Equatable { var step: Step?; var heading: Heading }
    var page: Page { .init(step: step, heading: heading) }

    private var heading: Heading {
        guard let step else { return .init(title: String(localized: "That's it"), done: true) }
        if praising { return .init(title: String(localized: "Done"), done: true) }
        if model.composer != nil {
            let send = String(localized: "Send")
            return .init(title: String(localized: "Swipe \(send) to the right"), spoken: String(localized: "Double-tap \(send)"))
        }
        if step == .risky, model.shown == nil { return .init(title: String(localized: "The agent is answering")) }
        return heading(step, folded: model.shown.map { spots.scrolling.contains($0.id) } ?? false)
    }

    /// What to do, what for, and how with VoiceOver.
    func heading(_ step: Step, folded: Bool = false) -> Heading {
        let green = SampleDeck.colour.options[0].label, merge = SampleDeck.merge.options[0].label
        let (later, back, details) = (String(localized: "Not now"), String(localized: "Back"), String(localized: "Details"))
        switch step {
        case .next: return .init(title: String(localized: "Swipe the picture up"), gain: String(localized: "The question comes last"), spoken: action(String(localized: "Next")))
        case .push: return .init(title: String(localized: "Swipe \(green) to the right"), gain: String(localized: "That's your answer"), spoken: String(localized: "Double-tap \(green)"))
        case .undo: return .init(title: tap(String(localized: "Undo")))
        case .later: return .init(title: folded ? tap(later) : String(localized: "Swipe the card up"), gain: String(localized: "Leaves it for later"), spoken: action(later))
        case .back: return .init(title: folded ? tap(back) : String(localized: "Swipe the card down"), gain: String(localized: "Brings back the one you left"), spoken: action(back))
        case .voice: return .init(title: String(localized: "Tap \(String(localized: "Auto voice")) and say “\(Self.phrase.lowercased())”"), gain: String(localized: "Answers by voice"))
        case .details: return .init(title: folded ? tap(details) : String(localized: "Tap the card"), gain: String(localized: "Opens the whole message"))
        case .ask: return .init(title: String(localized: "Swipe \(merge) to the left"), gain: String(localized: "Asks the agent before you decide"), spoken: action(String(localized: "Ask")))
        case .risky: return .init(title: String(localized: "Swipe \(merge) all the way and hold"), gain: String(localized: "Confirms what is hard to undo"), spoken: String(localized: "Double-tap \(merge)"))
        }
    }
    private func tap(_ button: String) -> String { String(localized: "Tap \(button)") }
    private func action(_ name: String) -> String { String(localized: "Use the action \(name)") }
}

struct TutorialView: View {
    let end: () -> Void
    @State private var lesson: Lesson
    /// The lesson as it was after its last change. See Scene.
    @State private var page: Lesson.Page
    @AppStorage("taught") private var taught = false

    init(end: @escaping () -> Void) {
        self.end = end
        let lesson = Lesson()
        _lesson = State(initialValue: lesson)
        _page = State(initialValue: lesson.page)
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                HStack(spacing: 5) {
                    ForEach(Lesson.Step.allCases, id: \.self) { step in
                        Capsule().fill(step.at < (page.step?.at ?? 99) ? Color.go : step == page.step ? .text : .knob).frame(height: 5)
                    }
                }
                .accessibilityElement()
                .accessibilityLabel("Tutorial")
                .accessibilityValue(Text(verbatim: "\((page.step?.at ?? Lesson.Step.allCases.count - 1) + 1)/\(Lesson.Step.allCases.count)"))
                Button("Skip", action: leave).strong().foregroundStyle(.muted).frame(minHeight: 44).accessibilityIdentifier("skip")
            }
            .padding(.horizontal, 24)
            ZStack(alignment: .topLeading) {
                // Room for the longest one, so that the deck stays put from step to step.
                ForEach(Lesson.Step.allCases, id: \.self) { words(lesson.heading($0)).hidden() }
                words(page.heading)
                    .id(page.heading)
                    .transition(.push(from: .trailing))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(page.heading.title)
                    .accessibilityValue([page.heading.gain, page.heading.spoken].compactMap(\.self).joined(separator: ". "))
                    .accessibilityAddTraits([.isHeader, .updatesFrequently, .isStaticText])
                    .accessibilityIdentifier("lesson")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 24).padding(.top, 6).padding(.bottom, 14)
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            DeckView(model: lesson.model, lesson: lesson, spots: lesson.spots)
                .clipShape(.rect(cornerRadius: 38))
                .overlay { RoundedRectangle(cornerRadius: 38).strokeBorder(.line) }
                .padding(.horizontal, 10).padding(.bottom, 6)
        }
        .frame(maxWidth: 600)
        .frame(maxWidth: .infinity)
        .background(.card)
        .onAppear { lesson.finished = leave }
        .task { for await now in Observations({ lesson.page }) where now != page { withAnimation(.smooth) { page = now } } }
        .onChange(of: page.heading.done) {
            if page.heading.done { AccessibilityNotification.Announcement(page.heading.title).post() } else { AccessibilityNotification.ScreenChanged().post() }
        }
    }

    private func words(_ heading: Lesson.Heading) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 10) {
                if heading.done { Image(systemName: "checkmark.circle.fill") }
                Text(heading.title).tracking(-0.5).lineLimit(2).minimumScaleFactor(0.75).fixedSize(horizontal: false, vertical: true)
            }
            .font(.title).fontWeight(.semibold).foregroundStyle(heading.done ? .goText : .text)
            if let gain = heading.gain { Text(gain).font(.body).foregroundStyle(.muted) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func leave() {
        Skipped.leave(at: lesson.step, first: !taught)
        end()
    }
}
