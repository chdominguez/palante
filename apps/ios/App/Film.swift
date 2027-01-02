import AVFoundation
import SwiftUI

/// A film that goes on again and again, with its sound, until its screen is left.
final class Film {
    let player = AVQueuePlayer()
    let size: CGSize
    private let loop: AVPlayerLooper
    private var wanted = false
    /// As the switch in Settings says. Who opens a file that is only sound wants to hear it.
    static func loud(_ kind: String = "video") -> Bool { kind == "audio" || UserDefaults.standard.object(forKey: "sound") == nil || UserDefaults.standard.bool(forKey: "sound") }

    init(_ url: URL) async throws {
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .video).first else { throw Trouble.failed }
        let (size, turn) = try await track.load(.naturalSize, .preferredTransform)
        let seen = CGRect(origin: .zero, size: size).applying(turn).size
        self.size = CGSize(width: abs(seen.width), height: abs(seen.height))
        loop = AVPlayerLooper(player: player, templateItem: AVPlayerItem(asset: asset))
    }

    /// What a tall picture leaves free under it, from side to side of the screen: nothing when it can cover it all losing 2 % of a side at most.
    /// Nil for one that has to be seen some other way: it is not tall, it does not fit, or it leaves less than the words need.
    nonisolated static func under(_ size: CGSize, on screen: CGSize, least: CGFloat) -> CGFloat? {
        guard size.width > 0, screen.height > 0 else { return nil }
        let high = screen.width * size.height / size.width
        if min(high / screen.height, screen.height / high) >= 0.96 { return 0 }
        return size.height >= size.width * 1.3 && screen.height - high >= least ? screen.height - high : nil
    }

    func play() {
        wanted = true
        let loud = Self.loud()
        player.isMuted = !loud
        Task {
            await Sound.film(loud)
            if wanted { player.play() }
        }
    }
    func pause() {
        wanted = false
        player.pause()
    }
    /// The next time it starts again.
    func rewind() {
        pause()
        player.seek(to: .zero)
    }
}

/// The sound of the phone, which films and the microphone take in turns. Each change can take a good part of a second:
/// one at a time, and never on the main thread, where the finger would wait for it.
@globalActor actor Sound {
    static let shared = Sound()

    /// Heard also with the phone in silence, as it was asked to play. One without sound leaves alone what was playing before, and the microphone.
    @Sound static func film(_ loud: Bool) {
        let audio = AVAudioSession.sharedInstance()
        if loud || audio.category != .playAndRecord { try? audio.setCategory(loud ? .playback : .ambient) }
    }
    /// The microphone is shut. The session goes on: ending it would stop a film that plays without sound.
    @Sound static func unhear() {
        let audio = AVAudioSession.sharedInstance()
        if audio.category == .playAndRecord { try? audio.setCategory(.ambient) }
    }
    /// Gives the sound back to what was playing before, unless the microphone has it now.
    @Sound static func quiet() {
        let audio = AVAudioSession.sharedInstance()
        if audio.category == .playback { try? audio.setActive(false, options: .notifyOthersOnDeactivation) }
    }
}

struct Screening: UIViewRepresentable {
    let player: AVPlayer
    let fills: Bool
    func makeUIView(context: Context) -> Canvas { Canvas() }
    func updateUIView(_ view: Canvas, context: Context) {
        view.film.player = player
        view.film.videoGravity = fills ? .resizeAspectFill : .resizeAspect
    }

    final class Canvas: UIView {
        override static var layerClass: AnyClass { AVPlayerLayer.self }
        var film: AVPlayerLayer { layer as! AVPlayerLayer }
    }
}

/// The clock in white over a dark picture. SwiftUI only does it by making the whole app dark, and the window on top is the one that decides.
final class WhiteClock: UIViewController {
    private static var window: UIWindow?
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    static func show(_ on: Bool) {
        guard on else { return window = nil }
        guard window == nil, let scene = UIApplication.shared.connectedScenes.lazy.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState != .unattached }) else { return }
        let over = UIWindow(windowScene: scene)
        over.rootViewController = WhiteClock()
        over.windowLevel = .normal + 1
        over.backgroundColor = .clear
        over.isUserInteractionEnabled = false
        over.isHidden = false
        window = over
    }
}
