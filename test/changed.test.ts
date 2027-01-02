import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lines, touched } from '../apps/ios/scripts/changed.ts'

const source = `final class DeckUITests: XCTestCase {
    private func open() {
        app.launch()
    }
    /// A short one.
    func testShort() { open() }

    func testLong() {
        open()
        for _ in 0..<2 {
            tap()
        }
    }
}`

test('the interface tests of a change are the ones with a changed line', () => {
  assert.deepEqual(lines('@@ -3 +3 @@ a\n@@ -8,0 +9,2 @@\n@@ -20,2 +12,0 @@'), [3, 9, 10, 12])
  assert.deepEqual(touched(source, [6]), ['UITests/DeckUITests/testShort'])
  assert.deepEqual(touched(source, [11]), ['UITests/DeckUITests/testLong'])
  assert.deepEqual(touched(source, [6, 13]), ['UITests/DeckUITests/testShort', 'UITests/DeckUITests/testLong'])
  assert.deepEqual(touched(source, [3, 7]), [])
})
