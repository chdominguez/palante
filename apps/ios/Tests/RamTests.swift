import SwiftUI
import Testing
@testable import Deck

/// Every scene ends as it begins, fits in its frame and is there from the first moment.
@MainActor @Suite struct RamTests {
    @Test(arguments: RamScene.allCases) func theLoopCloses(_ scene: RamScene) throws {
        let first = try picture(scene, 0)
        #expect(first.contains { $0 != 0 })
        #expect(change(first, try picture(scene, scene.length - 0.001)) < 0.5)
        // It does move in between.
        #expect(change(first, try picture(scene, scene.still + 0.45)) > 0.5 || scene == .clear)
    }

    @Test(arguments: RamScene.allCases) func nothingIsCut(_ scene: RamScene) throws {
        for time in stride(from: 0, to: scene.length, by: 0.1) {
            let pixels = try picture(scene, time)
            for i in 0..<side.height { #expect(pixels[i * side.width * 4 + 3] < 40 && pixels[(i + 1) * side.width * 4 - 1] < 40, "\(scene) at \(time)") }
            for i in 0..<side.width { #expect(pixels[i * 4 + 3] < 40, "\(scene) at \(time)") }
        }
    }

    private let side = (width: 240, height: 200)

    private func picture(_ scene: RamScene, _ time: Double) throws -> [UInt8] {
        let image = try #require(ImageRenderer(content: Canvas { scene.draw(time, in: $0, size: $1) }.frame(width: 240, height: 200)).cgImage)
        var pixels = [UInt8](repeating: 0, count: side.width * side.height * 4)
        let context = CGContext(data: &pixels, width: side.width, height: side.height, bitsPerComponent: 8, bytesPerRow: side.width * 4,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        try #require(context).draw(image, in: CGRect(x: 0, y: 0, width: side.width, height: side.height))
        return pixels
    }
    private func change(_ a: [UInt8], _ b: [UInt8]) -> Double { Double(zip(a, b).reduce(0) { $0 + abs(Int($1.0) - Int($1.1)) }) / Double(a.count) }
}
