import AVFAudio
#if DEBUG
import notify
#endif

/// Cuts sound into phrases by how loud it is against the room.
nonisolated struct Phrases {
    enum Event { case start, end }
    /// Samples in a frame: 32 ms at 16 kHz.
    static let frame = 512
    private static let before = 12   // frames kept from before a phrase, so its first sound is not lost
    private static let start = 4     // loud frames that start one
    private static let pause = 24    // quiet frames that end one
    private static let longest = 780

    private(set) var level: Float = 0
    private var floor: Float = 0.01
    private var frames: [[Float]] = []
    private var open = false
    private var loud = 0
    private var quiet = 0

    mutating func feed(_ frame: [Float]) -> Event? {
        level = (frame.reduce(0) { $0 + $1 * $1 } / Float(frame.count)).squareRoot()
        if !open {
            if quiet > 0 { frames = []; quiet = 0 }
            floor += (level - floor) * (level < floor ? 0.3 : 0.01)
            frames.append(frame)
            if frames.count > Self.before { frames.removeFirst() }
            loud = level > max(floor * 3, 0.004) ? loud + 1 : 0
            guard loud >= Self.start else { return nil }
            open = true
            return .start
        }
        frames.append(frame)
        quiet = level < max(floor * 2, 0.003) ? quiet + 1 : 0
        let long = frames.count >= Self.longest
        guard quiet >= Self.pause || long else { return nil }
        // Sound that never stops is the room, not a person.
        if long { floor = level }
        open = false
        loud = 0
        quiet = 1
        return .end
    }

    /// The phrase so far, or the one that just ended, as 16-bit samples.
    var pcm: Data {
        let samples = frames.joined().map { Int16(max(-1, min(1, $0)) * 32767).littleEndian }
        return samples.withUnsafeBytes { Data($0) }
    }
}

nonisolated enum Ear {
    struct Deaf: Error {}

    static var allowed: Bool {
        #if DEBUG
        if made { return true }
        #endif
        return AVAudioApplication.shared.recordPermission == .granted
    }
    static func ask() async -> Bool {
        #if DEBUG
        if made { return true }
        #endif
        return await AVAudioApplication.requestRecordPermission()
    }

    /// Opens the microphone and hands the sound over in frames. It closes when the stream is dropped, and the stream ends
    /// when a call or another app takes the microphone away.
    @Sound static func listen() throws -> AsyncStream<[Float]> {
        #if DEBUG
        if made { return try pretend() }
        #endif
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.playAndRecord, mode: .default, options: [.mixWithOthers, .allowBluetoothHFP, .defaultToSpeaker])
        // Without this, listening turns off the haptics of the push.
        try audio.setAllowHapticsAndSystemSoundsDuringRecording(true)
        try audio.setActive(true)

        let engine = AVAudioEngine()
        let input = engine.inputNode
        // Echo, noise and gain, like a call. Not every device has it.
        try? input.setVoiceProcessingEnabled(true)
        let from = input.outputFormat(forBus: 0)
        guard from.sampleRate > 0, from.channelCount > 0,
              let to = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: from, to: to) else { throw Deaf() }
        // Voice processing adds channels that are not speech.
        converter.channelMap = [0]

        let (stream, out) = AsyncStream.makeStream(of: [Float].self, bufferingPolicy: .bufferingNewest(400))
        let cut = Cutter(converter: converter, to: to, ratio: 16_000 / from.sampleRate, out: out)
        input.installTap(onBus: 0, bufferSize: 1024, format: from) { @Sendable buffer, _ in cut.take(buffer) }
        engine.prepare()
        do { try engine.start() } catch { input.removeTap(onBus: 0); throw error }

        let center = NotificationCenter.default
        let lost: [(Notification.Name, Any)] = [(AVAudioSession.interruptionNotification, audio), (.AVAudioEngineConfigurationChange, engine)]
        let held = Held(engine: engine, watchers: lost.map { name, object in center.addObserver(forName: name, object: object, queue: nil) { @Sendable _ in out.finish() } })
        out.onTermination = { @Sendable _ in held.close() }
        return stream
    }

    private final class Held: @unchecked Sendable {
        let engine: AVAudioEngine
        let watchers: [any NSObjectProtocol]
        init(engine: AVAudioEngine, watchers: [any NSObjectProtocol]) { self.engine = engine; self.watchers = watchers }
        func close() {
            // Not on the thread that told us: stopping the engine from its own notice can lock up.
            Task { @Sound [self] in
                watchers.forEach(NotificationCenter.default.removeObserver)
                engine.inputNode.removeTap(onBus: 0)
                engine.stop()
                let audio = AVAudioSession.sharedInstance()
                // A film may have the sound already.
                guard audio.category == .playAndRecord else { return }
                try? audio.setActive(false, options: .notifyOthersOnDeactivation)
                try? audio.setCategory(.ambient)
            }
        }
    }

    /// Only the audio thread touches it.
    private final class Cutter: @unchecked Sendable {
        let converter: AVAudioConverter, to: AVAudioFormat, ratio: Double, out: AsyncStream<[Float]>.Continuation
        var rest: [Float] = []
        init(converter: AVAudioConverter, to: AVAudioFormat, ratio: Double, out: AsyncStream<[Float]>.Continuation) {
            self.converter = converter; self.to = to; self.ratio = ratio; self.out = out
        }
        func take(_ buffer: AVAudioPCMBuffer) {
            guard let small = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32) else { return }
            var given = false
            converter.convert(to: small, error: nil) { _, status in
                status.pointee = given ? .noDataNow : .haveData
                defer { given = true }
                return given ? nil : buffer
            }
            guard let samples = small.floatChannelData?[0] else { return }
            rest += UnsafeBufferPointer(start: samples, count: Int(small.frameLength))
            while rest.count >= Phrases.frame {
                out.yield(Array(rest.prefix(Phrases.frame)))
                rest.removeFirst(Phrases.frame)
            }
        }
    }
}

#if DEBUG
nonisolated extension Ear {
    /// For the tests, with -ear YES: a quiet room where somebody speaks each time that a test posts "deck.speak". A Mac without a screen has no microphone.
    private static var made: Bool { UserDefaults.standard.bool(forKey: "ear") }

    @Sound private static func pretend() throws -> AsyncStream<[Float]> {
        try AVAudioSession.sharedInstance().setCategory(.playAndRecord, options: .mixWithOthers)
        let (stream, out) = AsyncStream.makeStream(of: [Float].self)
        let room = Task { @Sound in
            var token: Int32 = 0, asked: Int32 = 0, left = 0
            notify_register_check("deck.speak", &token)
            notify_check(token, &asked) // the first time it always says yes
            // Like the real one, it ends when something else takes the sound.
            while !Task.isCancelled, AVAudioSession.sharedInstance().category == .playAndRecord {
                notify_check(token, &asked)
                left = asked != 0 ? 40 : left - 1
                out.yield(Array(repeating: left > 0 ? 0.3 : 0.001, count: Phrases.frame))
                try? await Task.sleep(for: .milliseconds(32))
            }
            notify_cancel(token)
            notify_post("deck.deaf")
            out.finish()
        }
        out.onTermination = { @Sendable _ in room.cancel() }
        return stream
    }
}
#endif
