import AVFoundation
import SwiftUI

/// A film that goes on again and again, with its sound, until its screen is left.
final class Film {
    let player = AVQueuePlayer()
    let tall: Bool
    private let loop: AVPlayerLooper

    init(_ url: URL) async throws {
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .video).first else { throw Trouble.failed }
        let (size, turn) = try await track.load(.naturalSize, .preferredTransform)
        tall = Self.tall(CGRect(origin: .zero, size: size).applying(turn).size)
        loop = AVPlayerLooper(player: player, templateItem: AVPlayerItem(asset: asset))
    }

    /// Enough to fill the screen of a phone without losing what it shows.
    static func tall(_ size: CGSize) -> Bool { size.height >= size.width * 1.3 }

    func play() {
        // Heard also with the phone in silence, as it was asked to play.
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        player.play()
    }
    /// The next time it starts again.
    func rewind() {
        player.pause()
        player.seek(to: .zero)
    }

    /// Gives the sound back to what was playing before, unless the microphone has it now.
    @concurrent nonisolated static func quiet() async {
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
