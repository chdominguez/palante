import AVKit
import CoreImage.CIFilterBuiltins
import ImageIO
import PDFKit
import SwiftUI
import WebKit

/// Opens a file of a card, from wherever it is named.
struct OpenFile {
    var run: (Attachment) -> Void = { _ in }
    func callAsFunction(_ file: Attachment) { run(file) }
}
/// Says whether the film or the sound of an open file is heard, and nothing when it is closed.
struct Hears {
    var run: (Bool?) -> Void = { _ in }
    func callAsFunction(_ loud: Bool?) { run(loud) }
}
extension EnvironmentValues {
    @Entry var openFile = OpenFile()
    @Entry var hears = Hears()
}

extension View {
    /// Lets what is inside open the files of a card.
    func opens(_ files: [Attachment], reading: @escaping (Attachment) async throws -> URL) -> some View { modifier(Opener(files: files, reading: reading)) }
}

/// A file that is in the phone already.
struct Opened: Identifiable { let id = UUID(); let file: Attachment; let url: URL }

private struct Opener: ViewModifier {
    let files: [Attachment]
    let reading: (Attachment) async throws -> URL
    @State private var loading: Task<Void, Never>?
    @State private var page: Opened?
    @State private var lost = false

    func body(content: Content) -> some View {
        content
            .environment(\.openFile, OpenFile(run: open))
            .environment(\.openURL, OpenURLAction { url in
                guard url.scheme == Attachment.scheme else { return .systemAction }
                if let file = files.first(where: { $0.link == url }) { open(file) }
                return .handled
            })
            .overlay { if loading != nil { ProgressView().controlSize(.large).padding(24).glassEffect(.regular, in: .rect(cornerRadius: 22)).accessibilityIdentifier("loading") } }
            .fullScreenCover(item: $page) { FileView(file: $0.file, url: $0.url) }
            .alert("Not opened", isPresented: $lost) {}
            .onDisappear { loading?.cancel() }
    }

    private func open(_ file: Attachment) {
        guard loading == nil else { return }
        loading = Task {
            do {
                page = Opened(file: file, url: try await reading(file))
            } catch is CancellationError {} catch { lost = true }
            loading = nil
        }
    }
}

/// The files of a card, each one tap away. On the card there is room for a few.
struct FileChips: View {
    let files: [Attachment]
    var most = Int.max
    var more: () -> Void = {}
    @Environment(\.openFile) private var open

    var body: some View {
        let shown = files.count > most ? files.prefix(most - 1) : files[...]
        VStack(alignment: .leading, spacing: 8) {
            ForEach(shown) { file in chip(file.icon, Text(file.name)) { open(file) }.accessibilityIdentifier("file-\(file.name)") }
            if shown.count < files.count { chip("ellipsis", Text("\(files.count - shown.count) more")) { more() } }
        }
    }
    private func chip(_ icon: String, _ text: Text, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: icon).foregroundStyle(.muted).accessibilityHidden(true)
                text.lineLimit(1).truncationMode(.middle)
            }
            .font(.callout).strong().foregroundStyle(.text)
            .padding(.horizontal, 14).frame(minHeight: 44).background(.raised, in: .rect(cornerRadius: 15)).contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

/// A whole screen for a file, with the way to share it.
struct FileView: View {
    let file: Attachment
    let url: URL
    @Environment(\.dismiss) private var dismiss
    private var text: String { (try? Data(contentsOf: url)).map { String(decoding: $0, as: UTF8.self) } ?? "" }

    var body: some View {
        NavigationStack {
            Group {
                switch file.kind {
                case "image": ZoomView(url: url, name: file.name).ignoresSafeArea()
                case "pdf": DocumentView(url: url).ignoresSafeArea(edges: .bottom)
                case "video", "audio": FilmView(url: url, loud: Film.loud(file.kind)).ignoresSafeArea(edges: .bottom)
                case "html": PageView(html: text).ignoresSafeArea(edges: .bottom)
                case "markdown": ScrollView { Prose(text).padding(20).textSelection(.enabled) }
                default: CodeView(text: text).ignoresSafeArea(edges: .bottom)
                }
            }
            .background(.ink)
            .navigationTitle(file.name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close", systemImage: "xmark") { dismiss() }.accessibilityIdentifier("close-file") }
                ToolbarItem(placement: .primaryAction) { ShareLink(item: url) }
            }
        }
        .tint(.text)
    }
}

/// A picture that two fingers make bigger, or two taps.
private struct ZoomView: UIViewRepresentable {
    let url: URL
    let name: String
    func makeUIView(context: Context) -> Zoomer {
        let view = Zoomer(), name = name, url = url
        view.picture.isAccessibilityElement = true
        view.picture.accessibilityTraits = .image
        view.picture.accessibilityLabel = name
        view.picture.accessibilityIdentifier = "zoom"
        // shortcut: a GIF stays still, until somebody misses it.
        Task { view.picture.image = try? await Pictures.small(url, side: 4096) }
        return view
    }
    func updateUIView(_ view: Zoomer, context: Context) {}

    final class Zoomer: UIScrollView, UIScrollViewDelegate {
        let picture = UIImageView()
        init() {
            super.init(frame: .zero)
            picture.contentMode = .scaleAspectFit
            picture.isUserInteractionEnabled = true
            addSubview(picture)
            maximumZoomScale = 8
            delegate = self
            contentInsetAdjustmentBehavior = .never
            showsHorizontalScrollIndicator = false
            showsVerticalScrollIndicator = false
            let twice = UITapGestureRecognizer(target: self, action: #selector(closer))
            twice.numberOfTapsRequired = 2
            addGestureRecognizer(twice)
        }
        required init?(coder: NSCoder) { nil }
        override func layoutSubviews() {
            super.layoutSubviews()
            guard zoomScale == 1, picture.frame.size != bounds.size else { return }
            picture.frame = CGRect(origin: .zero, size: bounds.size)
            contentSize = bounds.size
        }
        func viewForZooming(in view: UIScrollView) -> UIView? { picture }
        @objc private func closer(_ tap: UITapGestureRecognizer) {
            guard zoomScale == 1 else { return setZoomScale(1, animated: true) }
            let at = tap.location(in: picture), size = CGSize(width: bounds.width / 3, height: bounds.height / 3)
            zoom(to: CGRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }
    }
}

private struct DocumentView: UIViewRepresentable {
    let url: URL
    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.backgroundColor = .clear
        view.document = PDFDocument(url: url)
        view.autoScales = true
        return view
    }
    func updateUIView(_ view: PDFView, context: Context) {}
}

struct FilmView: View {
    let loud: Bool
    @State private var player: AVPlayer
    @State private var gone = false
    @Environment(\.hears) private var hears
    init(url: URL, loud: Bool) {
        self.loud = loud
        let player = AVPlayer(url: url)
        player.isMuted = !loud
        _player = State(initialValue: player)
    }
    var body: some View {
        VideoPlayer(player: player)
            .task {
                await Sound.film(loud)
                if !Task.isCancelled { player.play() }
            }
            // The player has a button of its own for the sound.
            .onReceive(player.publisher(for: \.isMuted)) { muted in
                Task {
                    // Before the microphone is shut, which then leaves the sound to the film.
                    await Sound.film(!muted)
                    if !gone { hears(!muted) }
                }
            }
            .onDisappear {
                gone = true
                player.pause()
                hears(nil)
            }
    }
}

/// UIKit's, because SwiftUI lays out all of a long text at once.
private struct CodeView: UIViewRepresentable {
    let text: String
    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isEditable = false
        view.font = UIFontMetrics(forTextStyle: .footnote).scaledFont(for: .monospacedSystemFont(ofSize: 13, weight: .regular))
        view.adjustsFontForContentSizeCategory = true
        view.textColor = UIColor(.body)
        view.backgroundColor = .clear
        view.textContainerInset = .init(top: 16, left: 14, bottom: 40, right: 14)
        view.text = text
        return view
    }
    func updateUIView(_ view: UITextView, context: Context) {}
}

private struct PageView: UIViewRepresentable {
    let html: String
    @Environment(\.self) private var look
    func makeCoordinator() -> Cage { Cage() }
    func makeUIView(context: Context) -> WKWebView { context.coordinator.show(html, look) }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// Shows a page that an agent made with nothing of the app within its reach: an origin of its own, no store, no address of the server and no way to another page.
final class Cage: NSObject, WKNavigationDelegate {
    private var loaded: CheckedContinuation<Void, Never>?
    private static let libraries = "https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://esm.sh"
    /// The same that the server sends to a browser.
    private static let policy = "default-src 'none'; script-src 'unsafe-inline' \(libraries); style-src 'unsafe-inline' \(libraries) https://fonts.googleapis.com; font-src data: \(libraries) https://fonts.gstatic.com; img-src data: blob:; base-uri 'none'; form-action 'none'"

    /// The policy has to come before anything else, and after the doctype, or the page is drawn with the old rules.
    static func caged(_ html: String, _ look: EnvironmentValues) -> String {
        let hex = { (color: Color) in let c = color.resolve(in: look); return String(format: "#%02x%02x%02x", Int(max(0, min(1, c.red)) * 255), Int(max(0, min(1, c.green)) * 255), Int(max(0, min(1, c.blue)) * 255)) }
        let tokens = [("background", Color.ink), ("foreground", .text), ("card", .card), ("card-foreground", .text), ("popover", .raised), ("popover-foreground", .text), ("primary", .text), ("primary-foreground", .ink), ("secondary", .raised), ("secondary-foreground", .text), ("muted", .raised), ("muted-foreground", .muted), ("accent", .raised), ("accent-foreground", .text), ("border", .line), ("input", .line), ("ring", .goText)]
            .map { "--\($0):\(hex($1))" }.joined(separator: ";")
        let head = "<meta http-equiv=\"Content-Security-Policy\" content=\"\(policy)\"><meta name=\"viewport\" content=\"width=device-width\"><style>:root{\(tokens);color-scheme:\(look.colorScheme == .dark ? "dark" : "light")}body{background:var(--background)}</style>"
        let start = html.prefixMatch(of: /(?i)\s*<!doctype[^>]*>/)?.range.upperBound ?? html.startIndex
        return "<!doctype html>\(head)\(html[start...])"
    }

    func show(_ html: String, _ look: EnvironmentValues, in frame: CGRect = .zero) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: frame, configuration: config)
        view.navigationDelegate = self
        view.isOpaque = false
        view.backgroundColor = .clear
        view.loadHTMLString(Self.caged(html, look), baseURL: nil)
        return view
    }
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.navigationType == .other && action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel
    }
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) { done() }
    func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { done() }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { done() }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { done() }
    private func done() { loaded?.resume(); loaded = nil }

    /// A picture of a page, as wide as the screen, or only of the part that one of its titles heads, as wide as fills it best. A page that is very long comes in pieces.
    /// On a busy phone the system can stop the processes that draw it: then once more, in a view of its own. `loaded` is for the tests.
    static func draw(_ html: String, part: String?, of all: [String], look: EnvironmentValues, room: CGSize, loaded: (WKWebView) throws -> Void = { _ in }) async throws -> (image: UIImage, rest: [Pictures.Sheet]) {
        do { return try await once(html, part: part, of: all, look: look, room: room, loaded: loaded) }
        catch let error as WKError where [.unknown, .webContentProcessTerminated].contains(error.code) {
            try Task.checkCancellation()
            return try await once(html, part: part, of: all, look: look, room: room, loaded: loaded)
        }
    }
    private static func once(_ html: String, part: String?, of all: [String], look: EnvironmentValues, room: CGSize, loaded: (WKWebView) throws -> Void) async throws -> (image: UIImage, rest: [Pictures.Sheet]) {
        let cage = Cage(), view = cage.show(html, look, in: CGRect(x: 0, y: 0, width: room.width, height: room.height))
        // The view does not hold it, and without it the page could go elsewhere.
        defer { withExtendedLifetime(cage) {} }
        await withCheckedContinuation { cage.loaded = $0 }
        try loaded(view)
        // Libraries and charts draw a little after it loads.
        try await Task.sleep(for: .milliseconds(350))
        // It runs apart from the scripts of the page.
        _ = try await view.callAsyncJavaScript(Self.alone, arguments: ["part": part ?? "", "all": all], in: nil, contentWorld: .defaultClient)
        var best = (fit: 0.0, width: room.width, box: CGRect.zero)
        // A whole page goes by at its size, with nothing out of reach at its side.
        if part == nil, let box = try await measure(view) { best = (1, max(room.width, box.maxX, box.width), box) }
        for width in part == nil ? [] : [room.width, room.width * 1.5, room.width * 2.2] {
            view.frame.size.width = width
            try await Task.sleep(for: .milliseconds(80))
            guard let box = try await measure(view) else { continue }
            let fit = min(room.width / box.width, room.height / box.height)
            // A little bigger is not worth smaller words.
            if fit > best.fit * 1.05 { best = (fit, width, box) }
        }
        // Drawing many thousands of points at once can stop the process that does it.
        let most = part == nil ? min(3000, best.width * room.height * 3 / room.width) : 6000
        if part == nil, best.box.height > most {
            // What waits to be in sight to show itself, shows itself.
            view.frame.size = CGSize(width: best.width, height: min(Self.longest, best.box.maxY))
            try await Task.sleep(for: .milliseconds(80))
        }
        view.frame.size = CGSize(width: best.width, height: max(room.height, min(best.box.maxY, best.box.minY + most) + 24))
        try await Task.sleep(for: .milliseconds(80))
        guard let box = try await measure(view) else { throw Trouble.failed }
        let config = WKSnapshotConfiguration()
        config.rect = box.insetBy(dx: -10, dy: -10).intersection(view.bounds)
        let all = box.insetBy(dx: -10, dy: -10).intersection(CGRect(x: 0, y: 0, width: view.bounds.width, height: Self.longest))
        let more = box.height > most
        if more { config.rect.size.height = min(config.rect.height, most) }
        // A long one has more points than can be told apart.
        if config.rect.height > room.height * 1.5, look.displayScale > 2 { config.snapshotWidth = NSNumber(value: config.rect.width * 2 / look.displayScale) }
        let first = try await view.takeSnapshot(configuration: config)
        guard more, part == nil else { return (first, []) }
        // The rest is drawn while the start is read, a piece after another, and waits on the disk.
        var rest: [Pictures.Sheet] = [], last: Task<URL?, Never>?, top = config.rect.maxY
        let folder = Pictures.folder.appending(path: UUID().uuidString)
        while top < all.maxY {
            let piece = WKSnapshotConfiguration(), before = last, n = rest.count
            piece.rect = CGRect(x: config.rect.minX, y: top, width: config.rect.width, height: min(all.maxY - top, config.rect.width * 2))
            piece.snapshotWidth = config.snapshotWidth
            let drawn = Task { () -> URL? in
                _ = await before?.value
                guard let image = try? await view.takeSnapshot(configuration: piece) else { return nil }
                return await Pictures.keep(image, at: folder.appending(path: "\(n).heic"))
            }
            rest.append(.init(size: piece.rect.size) { if let url = await drawn.value { await Pictures.ready(url) } else { nil } })
            (last, top) = (drawn, piece.rect.maxY)
        }
        // It stays until the last one.
        Task { _ = await last?.value; withExtendedLifetime(cage) {} }
        return (first, rest)
    }
    /// Some 40 screens of a phone.
    private static let longest: CGFloat = 30_000
    private static func measure(_ view: WKWebView) async throws -> CGRect? {
        guard let box = try await view.callAsyncJavaScript(Self.box, arguments: [:], in: nil, contentWorld: .defaultClient) as? [Double], box.count == 4, box[2] > 1, box[3] > 1 else { return nil }
        return CGRect(x: box[0], y: box[1], width: box[2], height: box[3])
    }

    /// Leaves on the page only what the title heads, without the title, which the screen has in its own words.
    private static let alone = """
    // Over the screen of the app, and not in a box of its colour. A page with a colour of its own keeps it.
    const probe = document.createElement('i')
    probe.style.background = 'var(--background)'
    document.body.append(probe)
    const plain = getComputedStyle(probe).backgroundColor
    probe.remove()
    for (const e of [document.documentElement, document.body]) if (getComputedStyle(e).backgroundColor === plain) e.style.setProperty('background', 'transparent', 'important')
    const tidy = t => t.replace(/\\s+/g, ' ').trim(), body = document.body
    const find = words => {
      const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), found = []
      while (walk.nextNode()) if (tidy(walk.currentNode.data) === words && !walk.currentNode.parentElement.closest('script,style')) found.push(walk.currentNode.parentElement)
      return found.find(e => e.closest('h1,h2,h3,h4,h5,h6'))?.closest('h1,h2,h3,h4,h5,h6') ?? found[0]
    }
    const head = part && find(part)
    if (!head) return
    const others = all.filter(x => x !== part).map(find).filter(Boolean)
    let box = head
    while (box !== body && !others.some(o => box.parentElement.contains(o))) box = box.parentElement
    if (box === head) {
      // Titles and what follows them, all side by side.
      const next = []
      for (let e = head.nextElementSibling; e && !others.some(o => e.contains(o)); e = e.nextElementSibling) next.push(e)
      box = document.createElement('div')
      head.before(box)
      box.append(...next)
    }
    for (let e = box; e !== body; e = e.parentElement) for (const s of e.parentElement.children) if (s !== e && !/^(STYLE|SCRIPT|LINK)$/.test(s.tagName)) s.style.setProperty('display', 'none', 'important')
    const top = head.closest('header')
    const title = top && box.contains(top) && top !== box && tidy(top.textContent).length < 300 ? top : head
    if (title !== box) title.style.setProperty('display', 'none', 'important')
    """
    /// Around what can be seen, and not the empty space at its side.
    private static let box = """
    let l = Infinity, t = Infinity, r = 0, b = 0
    for (const e of document.body.querySelectorAll('*')) {
      const s = getComputedStyle(e)
      if (s.visibility === 'hidden' || e.ownerSVGElement) continue
      const paint = !/^(rgba\\(.*, 0\\)|transparent)$/.test(s.backgroundColor) || s.backgroundImage !== 'none' || parseFloat(s.borderTopWidth) > 0 || /^(svg|canvas|img)$/i.test(e.tagName)
      const words = [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())
      if (!paint && !words) continue
      let q = e.getBoundingClientRect()
      if (!paint) { const all = document.createRange(); all.selectNodeContents(e); q = all.getBoundingClientRect() }
      if (!q.width || !q.height) continue
      let out = false
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflow !== 'visible') { out = true; break }
      if (out) continue
      l = Math.min(l, q.left); t = Math.min(t, q.top + scrollY); r = Math.max(r, q.right); b = Math.max(b, q.bottom + scrollY)
    }
    return r > l ? [l, t, r - l, b - t] : null
    """
}

/// The pictures of the feed, ready to be opened as files too. Each one is made once.
final class Pictures {
    struct Picture {
        let id = UUID()
        let image: UIImage, url: URL, behind: UIImage?
        /// What goes on under it.
        var rest: [Sheet] = []
        /// All of it, in the measure of the image.
        var size: CGSize { CGSize(width: image.size.width, height: rest.reduce(image.size.height) { $0 + image.size.width * $1.size.height / max(1, $1.size.width) }) }
    }
    /// A piece of something long, made when it is about to be seen.
    struct Sheet {
        let size: CGSize
        let load: () async -> UIImage?
    }
    /// The pages of a document, one at a time.
    private actor Pages {
        private let all: PDFDocument
        init?(_ url: URL) { if let all = PDFDocument(url: url), all.pageCount > 0 { self.all = all } else { return nil } }
        var sizes: [CGSize] {
            (0..<all.pageCount).compactMap { all.page(at: $0) }.map { page in
                let size = page.bounds(for: .cropBox).size
                return page.rotation % 180 == 0 ? size : CGSize(width: size.height, height: size.width)
            }
        }
        func draw(_ n: Int, _ size: CGSize, wide: CGFloat) async -> UIImage? {
            // Passed by while it waited for its turn.
            guard !Task.isCancelled else { return nil }
            let image = all.page(at: n)?.thumbnail(of: CGSize(width: wide, height: wide * size.height / max(1, size.width)), for: .cropBox)
            return image?.preparingForDisplay() ?? image
        }
    }
    @concurrent nonisolated static func keep(_ image: UIImage, at place: URL) async -> URL? {
        try? FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard let data = image.heicData() ?? image.pngData(), (try? data.write(to: place)) != nil else { return nil }
        return place
    }
    @concurrent nonisolated static func ready(_ url: URL) async -> UIImage? { UIImage(contentsOfFile: url.path())?.preparingForDisplay() }
    /// The pieces of long pages, only until the app starts again.
    nonisolated static let folder = URL.temporaryDirectory.appending(path: "pages")
    private let reading: (Post) async throws -> URL
    private var made: [String: Task<Picture, Error>] = [:]
    private var coming: [String: Task<URL, Error>] = [:]
    /// What is in the phone already.
    private var here: [String: URL] = [:]
    private var small: [String: UIImage] = [:]
    init(reading: @escaping (Post) async throws -> URL) { self.reading = reading }

    private func key(_ post: Post) -> String { "\(post.id)/\(post.v ?? "")" }
    /// Goes on when its screen is passed by, so that a long film is not fetched from the start each time.
    func url(_ post: Post) async throws -> URL {
        let key = key(post), task = coming[key] ?? Task { try await reading(post) }
        coming[key] = task
        defer { coming[key] = nil }
        let url = try await task.value
        here[key] = url
        return url
    }
    private func key(_ post: Post, _ look: EnvironmentValues) -> String { key(post) + (post.file?.kind == "html" ? "/\(look.colorScheme)" : "") }
    /// To make it again.
    func forget(_ post: Post, _ look: EnvironmentValues) { made[key(post, look)] = nil }
    /// `parts` are the titles that the page has for the others.
    func picture(_ post: Post, parts: [String] = [], look: EnvironmentValues, room: CGSize) async throws -> Picture {
        guard let file = post.file else { throw Trouble.closed }
        let key = key(post, look)
        // A long page takes some 30 MB.
        if made.count > 24 { made = [:] }
        let task = made[key] ?? Task {
            let url = try await self.url(post)
            switch file.kind {
            case "html":
                let (image, rest) = try await Cage.draw(String(decoding: Data(contentsOf: url), as: UTF8.self), part: post.shot?.mark, of: parts, look: look, room: room)
                let name = (post.shot?.mark ?? file.name).replacing("/", with: "-")
                let place = url.deletingLastPathComponent().appending(path: "\(name)-\(look.colorScheme == .dark ? "dark" : "light").png")
                if post.shot?.mark != nil { try image.pngData()?.write(to: place) }
                return Picture(image: image, url: place, behind: await Self.blurred(image, filling: room), rest: rest)
            case "pdf":
                guard let pages = Pages(url) else { throw Trouble.failed }
                let sizes = await pages.sizes, wide = room.width * look.displayScale
                guard let size = sizes.first, let image = await pages.draw(0, size, wide: wide) else { throw Trouble.failed }
                let rest = sizes.enumerated().dropFirst().map { n, size in Sheet(size: size) { await pages.draw(n, size, wide: wide) } }
                return Picture(image: image, url: url, behind: await Self.blurred(image, filling: room), rest: rest)
            default:
                let image = try await Self.small(url, side: max(room.width, room.height) * 1.5 * look.displayScale, wide: room.width * 2)
                return Picture(image: image, url: url, behind: await Self.blurred(image, filling: room))
            }
        }
        made[key] = task
        do { return try await task.value } catch { made[key] = nil; throw error }
    }
    /// A small one of what was seen. Pages and films only when they are here: for that alone they are too much.
    func thumb(_ post: Post, look: EnvironmentValues) async -> UIImage? {
        let key = key(post, look)
        if let known = small[key] { return known }
        let image: UIImage? = switch post.file?.kind {
        case "image": if let place = try? await url(post) { try? await Self.small(place, side: 420) } else { nil }
        case "html", "pdf": if let whole = try? await made[key]?.value.image { await whole.byPreparingThumbnail(ofSize: CGSize(width: 180, height: 180 * whole.size.height / max(1, whole.size.width))) } else { nil }
        case "video": if let place = here[self.key(post)] { await Self.frame(place) } else { nil }
        default: nil
        }
        if small.count > 200 { small = [:] }
        small[key] = image
        return image
    }
    private static func frame(_ url: URL) async -> UIImage? {
        let camera = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        camera.appliesPreferredTrackTransform = true
        camera.maximumSize = CGSize(width: 420, height: 420)
        return try? await UIImage(cgImage: camera.image(at: CMTime(seconds: 1, preferredTimescale: 600)).image)
    }
    /// What goes behind it, blurred once and not at every frame of a swipe. Small, as nothing in it is sharp.
    @concurrent nonisolated static func blurred(_ image: UIImage, filling room: CGSize) async -> UIImage? {
        guard let whole = image.cgImage, whole.width > 0, whole.height > 0 else { return nil }
        // An eighth of the points it takes on screen, where it goes a fifth bigger.
        let scale = max(room.width / CGFloat(whole.width), room.height / CGFloat(whole.height)) / 8
        let filter = CIFilter.gaussianBlur()
        filter.inputImage = CIImage(cgImage: whole).transformed(by: .init(scaleX: scale, y: scale), highQualityDownsample: true)
        filter.radius = 50 / 8 / 1.2
        let size = CGRect(x: 0, y: 0, width: CGFloat(whole.width) * scale, height: CGFloat(whole.height) * scale)
        return filter.outputImage.flatMap { CIContext().createCGImage($0, from: size) }.map { UIImage(cgImage: $0) }
    }
    /// Never the whole of a big photo in memory.
    /// One that is much higher than wide is at least that `wide`, or its words could not be read.
    @concurrent nonisolated static func small(_ url: URL, side: CGFloat, wide: CGFloat = 0) async throws -> UIImage {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { throw Trouble.failed }
        var side = side
        if wide > 0, let known = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any], let w = known[kCGImagePropertyPixelWidth] as? CGFloat, let h = known[kCGImagePropertyPixelHeight] as? CGFloat, w > 0 {
            side = max(side, min(12_000, wide * h / w))
        }
        let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side, kCGImageSourceShouldCacheImmediately: true] as CFDictionary
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { throw Trouble.failed }
        return UIImage(cgImage: image)
    }
}
