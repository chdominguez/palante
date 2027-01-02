import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

/** Runs all.sh in a repo with two interface tests, whose Mac does what the case says. */
function all(t: TestContext, mac: string, { parts = '1', change = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'macs-')), repo = join(folder, 'repo'), scripts = join(repo, 'apps/ios/scripts')
  t.after(() => rmSync(folder, { recursive: true }))
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args])
  mkdirSync(join(repo, 'apps/ios/UITests'), { recursive: true })
  cpSync('apps/ios/scripts', scripts, { recursive: true })
  writeFileSync(join(repo, 'name.xcconfig'), '')
  writeFileSync(join(repo, 'apps/ios/UITests/DeckUITests.swift'), 'class DeckUITests: XCTestCase {\n    func testOne() {\n    }\n    func testTwo() {\n    }\n}\n')
  writeFileSync(join(scripts, 'mac.sh'), `#!/usr/bin/env bash\necho "$@" >> ${folder}/asked\n${mac}\n`, { mode: 0o755 })
  writeFileSync(join(folder, 'gh'), `#!/usr/bin/env bash\necho "$*" >> ${folder}/said\n`, { mode: 0o755 })
  execFileSync('git', ['init', '-q', repo])
  git('remote', 'add', 'origin', 'https://example.com/someone/yolook.git')
  git('add', '.')
  git('commit', '-qm', 'one')
  if (change) writeFileSync(join(repo, 'name.xcconfig'), 'x')
  const { status, stdout, stderr } = spawnSync(join(scripts, 'all.sh'), { encoding: 'utf8', env: { ...process.env, PATH: `${folder}:${process.env.PATH}`, XDG_CONFIG_HOME: folder, MAC_PARTS: parts } })
  const read = (name: string) => { try { return readFileSync(join(folder, name), 'utf8') } catch { return '' } }
  return { status, out: stdout + stderr, asked: read('asked'), states: [...read('said').matchAll(/state=(\w+)/g)].map(([, state]) => state), said: read('said') }
}

test('the tests of the app on Macs of your own leave their result with the commit', t => {
  const green = all(t, 'echo "mac: 30 tests passed after 5 s"')
  assert.equal(green.status, 0, green.out)
  assert.deepEqual(green.states, ['pending', 'success'])
  assert.match(green.said, /statuses\/[0-9a-f]{40} .*context=iOS on own Macs/)
  assert.match(green.out, /all: GREEN, 30 tests/)
  const twice = all(t, 'echo "mac: 29 tests passed after 5 s"; echo "mac: failed once, runs again: x"; echo "mac: 1 tests passed the second time after 9 s"')
  assert.match(twice.said, /30 tests passed, some the second time/)
})

test('a red one, one that ran nothing and one with changes without a commit are not green', t => {
  assert.deepEqual(all(t, 'echo "mac: 29 tests passed after 5 s"; exit 65').states, ['pending', 'failure'])
  assert.deepEqual(all(t, 'echo "mac: 0 tests passed after 5 s"').states, ['pending', 'failure'])
  const changed = all(t, 'true', { change: true })
  assert.equal(changed.status, 1)
  assert.deepEqual(changed.states, [], 'nothing is said of a commit that was not tested')
})

test('in two parts, one that fails is enough for red', t => {
  const { status, asked, states } = all(t, 'echo "mac: 30 tests passed after 5 s"; [[ "$*" != *-only-testing* ]]', { parts: '2' })
  assert.equal(status, 1)
  assert.match(asked, /-only-testing:UITests/)
  assert.match(asked, /-skip-testing:UITests/)
  assert.deepEqual(states, ['pending', 'failure'])
})
