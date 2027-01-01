import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The files that go with some words. Each one goes to the server as soon as it is here.
@Observable final class Enclosures {
    struct Item: Identifiable {
        let id = UUID()
        var name: String
        var image: UIImage?
        var sent: Sent?
        /// Why it did not arrive.
        var wrong: String?
    }
    private(set) var items: [Item]
    @ObservationIgnored private var coming: [UUID: Task<Void, Never>] = [:]
    @ObservationIgnored private var places: [UUID: () async throws -> URL] = [:]
    @ObservationIgnored private let upload: (URL) async throws -> Sent
    @ObservationIgnored var changed: () -> Void = {}

    init(_ start: [Sent] = [], upload: @escaping (URL) async throws -> Sent) {
        items = start.map { Item(name: $0.name, sent: $0) }
        self.upload = upload
    }

    var sent: [Sent] { items.compactMap(\.sent) }

    /// What a finger lets go here, like the picture of a screenshot that was just taken.
    static let dropped: [UTType] = [.content, .archive]
    func add(_ providers: [NSItemProvider]) {
        for provider in providers {
            // One that other programs can open goes before the private ones of the system.
            guard let type = provider.registeredTypeIdentifiers.first(where: { UTType($0).map { type in type.preferredFilenameExtension != nil && Self.dropped.contains { type.conforms(to: $0) } } ?? false }) else { continue }
            // Asked for at once: what was dropped can only be read if it is claimed before the drop ends.
            let (copies, copy) = AsyncThrowingStream.makeStream(of: URL.self)
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
                // It is lent only until this returns.
                guard let url else { return copy.finish(throwing: error ?? Trouble.failed) }
                do { copy.yield(try Local.copy(url)); copy.finish() } catch { copy.finish(throwing: error) }
            }
            add(provider.suggestedName ?? "") {
                for try await url in copies { return url }
                throw Trouble.failed
            }
        }
    }
    func add(_ photos: [PhotosPickerItem]) {
        for photo in photos {
            add("") {
                guard let local = try await photo.loadTransferable(type: Local.self) else { throw Trouble.failed }
                return local.url
            }
        }
    }
    func add(_ urls: [URL]) {
        for url in urls {
            add(url.lastPathComponent) {
                let open = url.startAccessingSecurityScopedResource()
                defer { if open { url.stopAccessingSecurityScopedResource() } }
                return try await Local.copying(url)
            }
        }
    }

    private func add(_ name: String, _ bring: @escaping () async throws -> URL) {
        let item = Item(name: name)
        items.append(item)
        places[item.id] = bring
        send(item.id)
    }
    private func send(_ id: UUID) {
        change(id) { $0.wrong = nil }
        coming[id] = Task {
            do {
                guard let bring = places[id] else { return }
                let url = try await Local.readable(bring())
                places[id] = { url }
                change(id) { $0.name = url.lastPathComponent }
                if let image = try? await Pictures.small(url, side: 132) { change(id) { $0.image = image } }
                let sent = try await upload(url)
                change(id) { $0.sent = sent }
                try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
                places[id] = nil
            } catch { change(id) { $0.wrong = Say.trouble(error) } }
            changed()
        }
    }
    private func change(_ id: UUID, _ how: (inout Item) -> Void) {
        if let i = items.firstIndex(where: { $0.id == id }) { how(&items[i]) }
    }
    func remove(_ id: UUID) {
        items.removeAll { $0.id == id }
        coming[id]?.cancel()
        (coming[id], places[id]) = (nil, nil)
        changed()
    }

    /// All of them once they are there, or nil when one did not arrive. That one is sent again the next time.
    func ready() async -> [Sent]? {
        for item in items where item.wrong != nil { send(item.id) }
        for item in items { await coming[item.id]?.value }
        return items.allSatisfy { $0.sent != nil } ? sent : nil
    }
}

/// A copy in the phone of something that another app lends for a moment.
nonisolated struct Local: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .image) { Local(url: try copy($0.file)) }
        FileRepresentation(importedContentType: .movie) { Local(url: try copy($0.file)) }
    }
    /// Only until the app starts again.
    static let folder = URL.temporaryDirectory.appending(path: "given")
    private static func place(_ name: String) throws -> URL {
        let folder = folder.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appending(path: name)
    }
    static func copy(_ url: URL) throws -> URL {
        let new = try place(url.lastPathComponent)
        try FileManager.default.copyItem(at: url, to: new)
        return new
    }
    @concurrent static func copying(_ url: URL) async throws -> URL { try copy(url) }
    /// Agents cannot see the format that the camera uses.
    @concurrent static func readable(_ url: URL) async throws -> URL {
        guard let type = UTType(filenameExtension: url.pathExtension), type.conforms(to: .heic) || type.conforms(to: .heif) else { return url }
        let new = url.deletingPathExtension().appendingPathExtension("jpg")
        guard let data = try await Pictures.small(url, side: 4096).jpegData(compressionQuality: 0.9) else { throw Trouble.failed }
        try data.write(to: new)
        try FileManager.default.removeItem(at: url)
        return new
    }
}

/// The way to the photos and the files of the phone.
struct ClipButton: View {
    let files: Enclosures
    var side: CGFloat = 52
    @State private var photos = false
    @State private var documents = false
    @State private var picked: [PhotosPickerItem] = []

    var body: some View {
        Menu {
            Button("Photos", systemImage: "photo.on.rectangle") { photos = true }
            Button("Files", systemImage: "folder") { documents = true }
        } label: {
            Image(systemName: "paperclip").font(.title3.weight(.semibold)).foregroundStyle(.text).frame(width: side, height: side).background(.knob, in: .circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Attach").accessibilityIdentifier("attach")
        .photosPicker(isPresented: $photos, selection: $picked, matching: .any(of: [.images, .videos]), preferredItemEncoding: .compatible)
        .onChange(of: picked) {
            guard !picked.isEmpty else { return }
            files.add(picked)
            picked = []
        }
        .fileImporter(isPresented: $documents, allowedContentTypes: [.data], allowsMultipleSelection: true) { if let urls = try? $0.get() { files.add(urls) } }
    }
}

struct EnclosureRow: View {
    let files: Enclosures
    var body: some View {
        if !files.items.isEmpty {
            ScrollView(.horizontal) { HStack(spacing: 8) { ForEach(files.items) { chip($0) } }.padding(.horizontal, 16) }
                .scrollIndicators(.hidden).padding(.horizontal, -16)
        }
    }

    private func chip(_ item: Enclosures.Item) -> some View {
        HStack(spacing: 0) {
            HStack(spacing: 8) {
                if let wrong = item.wrong {
                    Image(systemName: "exclamationmark.triangle.fill").padding(.leading, 12)
                    Text(wrong).lineLimit(1)
                } else {
                    if let image = item.image { Image(uiImage: image).resizable().scaledToFill().frame(width: 44, height: 44).clipped() }
                    else { Image(systemName: "doc.text").foregroundStyle(.muted).padding(.leading, 12) }
                    Text(item.name).lineLimit(1).truncationMode(.middle)
                }
            }
            .frame(maxWidth: 190).fixedSize(horizontal: true, vertical: false)
            .foregroundStyle(item.wrong == nil ? .text : .caution).opacity(item.sent == nil && item.wrong == nil ? 0.5 : 1)
            .accessibilityElement(children: .ignore).accessibilityLabel([item.name, item.wrong].compactMap(\.self).joined(separator: ", "))
            .accessibilityIdentifier(item.sent == nil ? "sending" : "sent")
            Button { files.remove(item.id) } label: { Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(.muted).frame(width: 44, height: 44).contentShape(.rect) }
                .buttonStyle(.plain).accessibilityLabel("Remove \(item.name)").accessibilityIdentifier("take-off")
        }
        .font(.callout).strong().frame(height: 44).background(.knob, in: .rect(cornerRadius: 14)).clipShape(.rect(cornerRadius: 14))
    }
}

extension View {
    /// Takes the files that are let go over it, and shows where they would go.
    func takes(_ on: Bool = true, corner: CGFloat = 0, _ take: @escaping ([NSItemProvider]) -> Bool) -> some View { modifier(Taker(on: on, corner: corner, take: take)) }
}
private struct Taker: ViewModifier {
    let on: Bool
    let corner: CGFloat
    let take: ([NSItemProvider]) -> Bool
    @State private var over = false
    func body(content: Content) -> some View {
        content
            .onDrop(of: on ? Enclosures.dropped : [], isTargeted: $over, perform: take)
            .overlay { if over { RoundedRectangle(cornerRadius: corner).strokeBorder(.go, lineWidth: 4).ignoresSafeArea().allowsHitTesting(false) } }
    }
}
