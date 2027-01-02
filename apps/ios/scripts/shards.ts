// Splits the tests of the app between several Macs: node shards.ts 2/4 prints what the second of four passes to xcodebuild.
// The first takes all that the others do not name, so a test that this misses still runs.
import { readFileSync, readdirSync } from 'node:fs'

const TESTS = new URL('../UITests/', import.meta.url)
// Seconds of each test on a small Mac. A test without a time counts as the one in the middle.
const TIMES: Record<string, number> = JSON.parse(readFileSync(new URL('times.json', import.meta.url), 'utf8'))
// The unit tests, all of them in the first. Two minutes there, and more on GitHub, where the simulator is a new one.
const UNIT = 150

export const named = () => readdirSync(TESTS).sort().flatMap(file => {
  const source = readFileSync(new URL(file, TESTS), 'utf8'), suite = source.match(/class (\w+): XCTestCase/)?.[1]
  return [...source.matchAll(/^ {4}func (test\w+)\(/gm)].map(([, test]) => `${suite}/${test}`)
// These skip themselves without a server or PERFORMANCE.
}).filter(test => !/^(Performance|Server)/.test(test))

export function split(tests: string[], count: number, times = TIMES) {
  const known = Object.values(times).sort((a, b) => a - b), middle = known[known.length >> 1] ?? 1
  const shards = Array.from({ length: count }, (_, i) => ({ seconds: i ? 0 : UNIT, tests: [] as string[] }))
  for (const [test, seconds] of tests.map(test => [test, times[test] ?? middle] as const).sort((a, b) => b[1] - a[1])) {
    const least = shards.reduce((a, b) => b.seconds < a.seconds ? b : a)
    least.seconds += seconds
    least.tests.push(test)
  }
  return shards
}

export function options(shard: number, count: number, tests = named()) {
  if (!(shard >= 1 && shard <= count)) throw new Error('shards: give a shard like 2/4')
  const shards = split(tests, count), others = shards.slice(1).flatMap(other => other.tests)
  if (shard > 1 && !shards[shard - 1].tests.length) throw new Error('shards: more shards than tests')
  return shard === 1 ? others.map(test => `-skip-testing:UITests/${test}`) : shards[shard - 1].tests.map(test => `-only-testing:UITests/${test}`)
}

if (import.meta.main) {
  const [shard, count] = (process.argv[2] ?? '').split('/').map(Number)
  console.log(options(shard, count).join('\n'))
}
