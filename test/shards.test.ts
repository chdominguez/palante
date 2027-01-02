import assert from 'node:assert/strict'
import { test } from 'node:test'
import { named, options, split } from '../apps/ios/scripts/shards.ts'

test('every interface test runs on one Mac, and what nobody names on the first', () => {
  const tests = named()
  assert.ok(tests.length > 40 && new Set(tests).size === tests.length)
  const others = [2, 3, 4].flatMap(shard => options(shard, 4)).map(option => option.replace('-only-testing:UITests/', ''))
  assert.equal(new Set(others).size, others.length)
  assert.deepEqual(options(1, 4).map(option => option.replace('-skip-testing:UITests/', '')).sort(), others.sort())
  assert.ok(others.every(name => tests.includes(name)) && others.length < tests.length)
  assert.deepEqual(options(1, 1), [])
  assert.throws(() => options(5, 4))
  assert.throws(() => options(NaN, NaN))
})

test('the Macs end at about the same time, also with a test that has no time yet', () => {
  const times = split([...named(), 'DeckUITests/testNew'], 4).map(shard => shard.seconds)
  assert.ok(Math.max(...times) - Math.min(...times) < 60, String(times))
})
