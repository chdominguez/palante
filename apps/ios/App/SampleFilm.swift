#if DEBUG
import UIKit

extension Card {
    /// A film and a photo as tall as a phone, for the tests.
    static let film = Card(
        id: "film", title: "summer-ad", repo: "sample", branch: "ad", question: "Publish the ad?",
        options: [.init(label: "Publish it", risky: true, sub: "It goes out today."), .init(label: "Not yet")],
        recommended: 0, files: [.init(id: "ad", name: "ad.mp4", kind: "video", at: "ad.mp4"), .init(id: "cover", name: "cover.png", kind: "image", at: "cover.png")],
        shots: [.init(file: "cover", label: "Cover")],
        screens: [.init(file: "ad", label: "Ad", sub: "Two seconds, with sound."), .init(file: "cover", label: "Cover")])
}

extension Card {
    /// A question about all that was made for it.
    static let spring = Card(
        id: "letter", title: "spring-letter", repo: "sample", branch: "letter", question: "When do I send it?",
        options: [.init(label: "Today", risky: true), .init(label: "On Tuesday", risky: true), .init(label: "Change a picture")], recommended: 1)
}
extension Card {
    /// A photo, a film and a page, and then two options with a picture each.
    static let reel = Card(
        id: "reel", title: "cover", repo: "sample", branch: "cover", question: "Which one goes on top?",
        options: [.init(label: "The tall one", sub: "It fills a phone."), .init(label: "The wide one", sub: "It leaves room for the words, and it is the same on a computer."), .init(label: "Neither")], recommended: 1)
}
extension Post {
    static let reel: [Post] = [("square", "The square one", "image"), ("ad", "Ad of two seconds", "video"), ("scroll", "The long page", "html"), ("report", "The report", "markdown"), ("tall", "The tall one", "image"), ("wide", "The wide one", "image")].enumerated().map { n, one in
        let file = Attachment(id: one.0, name: "\(one.0).\(["image": "png", "video": "mp4", "markdown": "md"][one.2] ?? "html")", kind: one.2)
        return Post(id: one.0, by: "reel", agent: "cover", repo: "sample", at: Date.now.timeIntervalSince1970 * 1000, batch: "reel", title: one.1, file: file, shot: Shot(file: file.id, label: one.1), v: "1")
    }
    /// One of each kind.
    static let samples: [Post] = {
        let now = Date.now.timeIntervalSince1970 * 1000
        func file(_ id: String, _ name: String, _ kind: String) -> Attachment { Attachment(id: id, name: name, kind: kind, at: name) }
        func post(_ id: String, _ by: String, _ agent: String, _ minutes: Double, _ title: String, _ text: String = "", figure: String = "", again: Bool = false, file: Attachment? = nil) -> Post {
            Post(id: id, by: by, agent: agent, repo: "sample", at: now - minutes * 60_000, batch: by, title: title, text: text, figure: figure, again: again, file: file, shot: file.map { Shot(file: $0.id, label: title) }, v: "1")
        }
        return [
            post("hill", "letter", "spring-letter", 9, "The hill goes on top", file: file("hill", "hill.png", "image")),
            post("lake", "letter", "spring-letter", 9, "The lake, in the middle", again: true, file: file("lake", "lake.png", "image")),
            post("mail", "letter", "spring-letter", 8, "The whole letter", "As it looks on a phone", file: file("mail", "letter.html", "html")),
            post("ad", "film", "summer-ad", 6, "Ad of two seconds", file: file("ad", "ad.mp4", "video")),
            post("fast", "search", "search", 5, "Search is almost five times faster", "It was 1.4 s with the same words", figure: "0.3 s"),
            post("rule", "search", "search", 5, "Two words with an accent find nothing", "It happens since the last change of the index"),
            post("plan", "search", "search", 4, "The plan for the index", file: file("plan", "plan.md", "markdown")),
            post("code", "search", "search", 4, "The filter by dates", file: file("code", "Filter.swift", "text")),
        ]
    }()
    static let song = Post(
        id: "song", by: "radio", agent: "radio-spot", repo: "sample", at: Date.now.timeIntervalSince1970 * 1000, batch: "radio", title: "The spot for the radio", text: "", figure: "", again: false,
        file: Attachment(id: "song", name: "spot.wav", kind: "audio", at: "spot.wav"), shot: nil, v: "1")
    /// As many words as the server sends at most, alone and over a file.
    static let long: [Post] = ["Every file is read again from its first line when only one of them comes in late", "Every file is read again"].enumerated().map { n, title in
        Post(
            id: "long-\(n)", by: "import", agent: "payments-importer", repo: "sample", at: Date.now.timeIntervalSince1970 * 1000, batch: "import", title: title,
            text: "The importer reads every file again from its first line when one of them arrives late, so nothing is lost, but it takes twice as long, and the bank that sends the most of them makes the others wait.",
            figure: n == 0 ? "" : "14 min", again: false, file: n == 0 ? nil : Attachment(id: "plan", name: "plan.md", kind: "markdown", at: "plan.md"), shot: nil, v: "1")
    }
}

extension SampleDeck {
    /// A landscape in flat colours.
    private static func view(_ size: CGSize, _ sky: UIColor, _ land: UIColor, peak: CGFloat) -> Data {
        UIGraphicsImageRenderer(size: size).pngData { page in
            sky.setFill()
            page.fill(CGRect(origin: .zero, size: size))
            UIColor.white.withAlphaComponent(0.9).setFill()
            page.cgContext.fillEllipse(in: CGRect(x: size.width * 0.66, y: size.height * 0.12, width: size.width * 0.16, height: size.width * 0.16))
            for (n, shade) in [0.55, 0.8, 1].enumerated() {
                land.withAlphaComponent(shade).setFill()
                let base = size.height * (peak + 0.16 * CGFloat(n)), path = UIBezierPath()
                path.move(to: CGPoint(x: 0, y: size.height))
                for x in stride(from: 0, through: size.width, by: 4) { path.addLine(to: CGPoint(x: x, y: base + sin(x / size.width * 7 + CGFloat(n) * 2) * size.height * 0.06)) }
                path.addLine(to: CGPoint(x: size.width, y: size.height))
                path.fill()
            }
        }
    }
    /// With a colour in each corner, to see that nothing of it is cut.
    private static func marked(_ size: CGSize, _ tint: UIColor) -> Data {
        UIGraphicsImageRenderer(size: size).pngData { page in
            tint.setFill()
            page.fill(CGRect(origin: .zero, size: size))
            let side = min(size.width, size.height) * 0.14
            for (n, colour) in [UIColor.red, .blue, .yellow, .magenta].enumerated() {
                colour.setFill()
                page.fill(CGRect(x: n % 2 == 0 ? 0 : size.width - side, y: n < 2 ? 0 : size.height - side, width: side, height: side))
            }
        }
    }
    static func media(_ id: String) -> Data? {
        switch id {
        case "square": marked(CGSize(width: 900, height: 900), .systemTeal)
        case "tall": marked(CGSize(width: 590, height: 1278), .systemMint)
        case "wide": marked(CGSize(width: 1600, height: 900), .systemIndigo)
        case "hill": view(CGSize(width: 540, height: 960), .systemTeal, .systemGreen, peak: 0.4)
        case "lake": view(CGSize(width: 960, height: 640), .systemIndigo, .systemBlue, peak: 0.5)
        // Half a minute of a low tone: a WAV of a byte each time, 8,000 times a second.
        case "song":
            [Data("RIFF".utf8), bytes(240_036), Data("WAVEfmt ".utf8), bytes(16), bytes(1 | 1 << 16), bytes(8000), bytes(8000), bytes(1 | 8 << 16), Data("data".utf8), bytes(240_000), tone].reduce(Data(), +)
        // Two seconds of a white box that comes and goes, and a low tone.
        case "ad": Data(base64Encoded: adFilm, options: .ignoreUnknownCharacters)
        case "cover":
            UIGraphicsImageRenderer(size: CGSize(width: 270, height: 480)).pngData { page in
                UIColor.systemOrange.setFill()
                page.fill(CGRect(x: 0, y: 0, width: 270, height: 480))
                UIColor.white.setFill()
                page.cgContext.fillEllipse(in: CGRect(x: 75, y: 150, width: 120, height: 120))
            }
        default: nil
        }
    }
    private static var tone: Data { Data((0..<240_000).map { (n: Int) -> UInt8 in UInt8(128 + 20 * sin(Double(n) * 2 * Double.pi * 220 / 8000)) }) }
    private static func bytes(_ number: UInt32) -> Data { withUnsafeBytes(of: number.littleEndian) { Data($0) } }
    private static let adFilm = """
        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
        """
}
#endif
