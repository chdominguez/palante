import AVFAudio
import SwiftUI

/// Auto voice: always listening while the deck is on screen. A phrase belongs to the card that was there when it began.
@Observable final class Voice {
    private final class Phrase { let card: Card?; var asked = Date.now; var waiting = false; init(card: Card?) { self.card = card } }

    @ObservationIgnored private unowned let model: DeckModel
    private(set) var listening = false
    private(set) var level: CGFloat = 0
    /// What is being said now, on the card it is about.
    private(set) var live = ""
    @ObservationIgnored private var liveCard: String?
    @ObservationIgnored private var phrase: Phrase?
    @ObservationIgnored private var turn: Task<Void, Never>?
    @ObservationIgnored private var mic: Task<Void, Never>?
    @ObservationIgnored private var sleep: Task<Void, Never>?
    /// Stands in for the microphone in the tutorial.
    @ObservationIgnored var script: String?

    /// Kept between visits: it opens the microphone again the next time.
    static var wanted: Bool {
        get { UserDefaults.standard.bool(forKey: "voice") }
        set { UserDefaults.standard.set(newValue, forKey: "voice") }
    }

    init(model: DeckModel) { self.model = model }

    func said(on card: Card?) -> String { liveCard == card?.id ? live : "" }

    func toggle() {
        if let script { return play(script) }
        Voice.wanted = !listening
        listening ? hush() : hark()
    }

    /// Opens it if it was left open, but never asks for the microphone by itself.
    func resume() {
        if script == nil, Voice.wanted, model.deck?.voice == true, AVAudioApplication.shared.recordPermission == .granted { hark() }
    }

    func hark() {
        guard !listening else { return }
        listening = true
        mic = Task { [weak self] in
            guard await AVAudioApplication.requestRecordPermission() else { return self?.fail() ?? () }
            while !Task.isCancelled {
                guard let stream = try? Ear.listen() else { return self?.fail() ?? () }
                var phrases = Phrases()
                self?.stayAwake()
                for await frame in stream {
                    guard let self, !Task.isCancelled else { return }
                    hear(phrases.feed(frame), phrases)
                }
                // Something took the microphone. Try again while the deck is on screen.
                self?.phrase = nil
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    func hush() {
        mic?.cancel()
        mic = nil
        phrase = nil
        listening = false
        level = 0
        live = ""
        sleep?.cancel()
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func fail() {
        guard listening else { return }
        Voice.wanted = false
        hush()
        model.say(String(localized: "No microphone"))
    }

    /// Keeps the screen on, until nobody has spoken for a while.
    private func stayAwake() {
        UIApplication.shared.isIdleTimerDisabled = true
        sleep?.cancel()
        sleep = Task {
            try? await Task.sleep(for: .seconds(300))
            if !Task.isCancelled { UIApplication.shared.isIdleTimerDisabled = false }
        }
    }

    private func hear(_ event: Phrases.Event?, _ phrases: Phrases) {
        level = min(1, CGFloat(phrases.level) * 8)
        switch event {
        case .start:
            phrase = Phrase(card: model.shown)
            stayAwake()
        case .end:
            guard let said = phrase else { return }
            phrase = nil
            let words = Task { [service = model.service, pcm = phrases.pcm] in try await service.hear(pcm, card: said.card?.id) }
            // One after another: "send it" must not overtake the words it sends.
            turn = Task { [weak self, before = turn] in
                await before?.value
                guard let self else { return }
                do { await obey(try await words.value, on: said.card) } catch { model.say(String(localized: "Can't hear you")) }
                if phrase == nil { live = "" }
            }
        case nil:
            guard let said = phrase, !said.waiting, Date.now.timeIntervalSince(said.asked) > 0.7 else { return }
            // The words so far, to show them while they are said.
            said.waiting = true
            Task { [weak self, service = model.service, pcm = phrases.pcm] in
                let words = try? await service.words(pcm, card: said.card?.id)
                said.waiting = false
                said.asked = .now
                guard let self, said === phrase, let words else { return }
                liveCard = said.card?.id
                live = words
            }
        }
    }

    /// Does what a phrase says.
    func obey(_ heard: Heard, on card: Card?) async {
        while model.busy { try? await Task.sleep(for: .milliseconds(50)) }
        guard heard.do != .nothing else { return }
        let text = heard.text ?? ""
        if model.composer != nil {
            if heard.do == .send { return await model.submit() }
            let before = model.composer?.text ?? ""
            model.composer?.text = heard.do == .clear ? "" : "\(before) \(text)".trimmingCharacters(in: .whitespaces)
            return
        }
        if heard.do == .back { return await model.back() }
        // The card changed, or its lanes did, while the phrase was on its way.
        guard let card, let now = model.shown, now.id == card.id, now.options == card.options else { return }
        model.details = nil
        if heard.do == .later { return await model.later() }
        if heard.do == .clear { model.draft = nil }
        guard !card.picker else { return }
        switch heard.do {
        case .send where !model.words.isEmpty: await model.push(.other)
        case .ask where card.canAsk: await model.ask(text)
        case .reply:
            model.draft = .init(id: card.id, text: text, at: .now)
            await model.push(.other)
        case .answer:
            guard let option = heard.option else { return }
            await model.push(.option(option))
        case .draft, .ask:
            // A pause to think does not start again.
            let more = !model.words.isEmpty && Date.now.timeIntervalSince(model.draft?.at ?? .distantPast) < 8
            model.draft = .init(id: card.id, text: more ? "\(model.words) \(text)" : text, at: .now)
        default: break
        }
    }

    /// The tutorial says the phrase for you.
    private func play(_ script: String) {
        guard !listening, let card = model.shown else { return }
        listening = true
        liveCard = card.id
        Task {
            for end in script.indices {
                live = String(script[...end])
                level = .random(in: 0.3...1)
                try? await Task.sleep(for: .milliseconds(55))
            }
            level = 0
            try? await Task.sleep(for: .milliseconds(450))
            await obey(Heard(do: .answer, option: 1, text: script), on: card)
            live = ""
            listening = false
            model.did?(.voice)
        }
    }
}
