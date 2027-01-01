import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { configPath, databasePath, loadConfig } from '../src/config.ts'

const root = mkdtempSync(join(tmpdir(), 'palante-'))
after(() => rmSync(root, { recursive: true }))
const put = (path: string, text = '') => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text) }

test('what was saved under the old name still counts', () => {
  delete process.env.PALANTE_CONFIG
  delete process.env.DECKLANE_CONFIG
  process.env.XDG_CONFIG_HOME = join(root, 'config')
  process.env.XDG_STATE_HOME = join(root, 'state')
  const config = JSON.stringify({ origin: 'https://deck.example.com:8490', logins: ['me@example.com'] })
  assert.equal(configPath(), join(root, 'config/palante/config.json'), 'a new install')

  put('config/decklane/config.json', config)
  // Another file in the new folder does not hide the old config.
  put('config/palante/other.conf')
  assert.equal(configPath(), join(root, 'config/decklane/config.json'))
  assert.equal(loadConfig().stateDir, join(root, 'state/palante'))
  put('state/decklane/decklane.db')
  assert.equal(loadConfig().stateDir, join(root, 'state/decklane'))
  assert.equal(databasePath(loadConfig().stateDir), join(root, 'state/decklane/decklane.db'))

  put('config/palante/config.json', config)
  put('state/palante/palante.db')
  assert.equal(configPath(), join(root, 'config/palante/config.json'))
  assert.equal(databasePath(loadConfig().stateDir), join(root, 'state/palante/palante.db'))
})

test('a config with sign-in does not serve without its secrets', () => {
  delete process.env.CREDENTIALS_DIRECTORY
  put('sign-in.json', JSON.stringify({ origin: 'https://deck.example.com', logins: ['github:me'], signIn: { github: { clientId: 'x' } } }))
  assert.throws(() => loadConfig(join(root, 'sign-in.json')), /github-secret/)
  assert.deepEqual(loadConfig(join(root, 'sign-in.json'), false).logins, ['github:me'])
})

test('the key for notices is a file that only its owner reads', () => {
  const folder = mkdtempSync(join(tmpdir(), 'palante-push-')), path = join(folder, 'config.json'), key = join(folder, 'push.p8')
  const save = (push: unknown) => writeFileSync(path, JSON.stringify({ origin: 'https://deck.example.com', logins: ['me@example.com'], push }))
  save(undefined)
  assert.equal(loadConfig(path).push, undefined)
  save({ key })
  assert.throws(() => loadConfig(path), /"push" needs "keyId"/)
  const push = { key, keyId: 'KEY1234567', teamId: 'TEAM123456', topic: 'com.example.deck' }
  save(push)
  assert.throws(() => loadConfig(path), /no key/)
  writeFileSync(key, 'x', { mode: 0o644 })
  assert.throws(() => loadConfig(path), /chmod 600/)
  chmodSync(key, 0o600)
  assert.deepEqual(loadConfig(path).push, { ...push, sandbox: false })
  assert.equal(loadConfig(path, false).push, undefined)
})

test('the command that finds the questions also chooses the screens, when it takes its orders from here', () => {
  const load = (more: object) => { put('screens.json', JSON.stringify({ origin: 'https://deck.example.com:8490', logins: ['me@example.com'], ...more })); return loadConfig(join(root, 'screens.json')).screens }
  assert.deepEqual(load({ extractor: ['any', '--system', '{prompt}'] }), ['any', '--system', '{prompt}'])
  assert.equal(load({ extractor: ['my-own-program'] }), false, 'one with a prompt of its own knows nothing of screens')
  assert.deepEqual(load({ extractor: ['my-own-program'], screens: ['other'] }), ['other'])
  assert.equal(load({ extractor: ['any', '{prompt}'], screens: false }), false)
})
