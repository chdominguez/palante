import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { configPath, databasePath, loadConfig } from '../src/config.ts'

const root = mkdtempSync(join(tmpdir(), 'yolook-'))
after(() => rmSync(root, { recursive: true }))
const put = (path: string, text = '') => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text) }

test('what was saved under an old name still counts', () => {
  for (const name of ['YOLOOK_CONFIG', 'PALANTE_CONFIG', 'DECKLANE_CONFIG']) delete process.env[name]
  process.env.XDG_CONFIG_HOME = join(root, 'config')
  process.env.XDG_STATE_HOME = join(root, 'state')
  const config = JSON.stringify({ origin: 'https://deck.example.com:8490', logins: ['me@example.com'] })
  const used = () => [configPath(), databasePath(loadConfig().stateDir)]
  assert.equal(configPath(), join(root, 'config/yolook/config.json'), 'a new install')

  let newer = 'yolook'
  for (const name of ['decklane', 'palante', 'yolook']) {
    // Another file in a newer folder does not hide the old config.
    put('config/yolook/other.conf')
    put(`config/${name}/config.json`, config)
    assert.deepEqual(used(), [join(root, `config/${name}/config.json`), join(root, `state/${newer}/${newer}.db`)], name)
    put(`state/${name}/${name}.db`)
    assert.deepEqual(used(), [join(root, `config/${name}/config.json`), join(root, `state/${name}/${name}.db`)], name)
    newer = name
  }

  put('mine/palante.db')
  assert.equal(databasePath(join(root, 'mine')), join(root, 'mine/palante.db'), 'a folder of your own')
  for (const name of ['DECKLANE_CONFIG', 'PALANTE_CONFIG', 'YOLOOK_CONFIG']) {
    process.env[name] = join(root, name)
    assert.equal(configPath(), join(root, name))
  }
  for (const name of ['YOLOOK_CONFIG', 'PALANTE_CONFIG', 'DECKLANE_CONFIG']) delete process.env[name]
})

test('a config with sign-in does not serve without its secrets', () => {
  delete process.env.CREDENTIALS_DIRECTORY
  put('sign-in.json', JSON.stringify({ origin: 'https://deck.example.com', logins: ['github:me'], signIn: { github: { clientId: 'x' } } }))
  assert.throws(() => loadConfig(join(root, 'sign-in.json')), /github-secret/)
  assert.deepEqual(loadConfig(join(root, 'sign-in.json'), false).logins, ['github:me'])
})

test('the key for notices is a file that only its owner reads', () => {
  const folder = mkdtempSync(join(tmpdir(), 'yolook-push-')), path = join(folder, 'config.json'), key = join(folder, 'push.p8')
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

test('a setting that cannot be is told with its name, and one that nobody reads too', t => {
  const path = join(root, 'check.json'), load = (more: object) => { put('check.json', JSON.stringify({ origin: 'https://deck.example.com', logins: ['me@example.com'], ...more })); return loadConfig(path) }
  for (const [name, value] of Object.entries({
    origin: 'deck.example.com', port: '4180', logins: [], language: 'not a language', undoSeconds: '5', laterMinutes: -1, orca: true, t3: 'yes',
    extractor: 'claude -p', transcriber: 'here', projects: 'work', stateDir: 'state', work: [],
  })) assert.throws(() => load({ [name]: value }), new RegExp(`"${name}"`), name)
  for (const [name, orca] of Object.entries({ command: 'orca', exclude: 'one', maxAgeDays: '7' })) assert.throws(() => load({ orca: { [name]: orca } }), new RegExp(`"orca.${name}"`), name)
  assert.throws(() => load({ t3: { url: 'here' } }), /"t3.url"/)
  assert.throws(() => load({ limits: { files: '24' } }), /"limits.files"/)
  assert.throws(() => load({ limits: { attachMB: '20' } }), /"limits.attachMB"/)
  assert.throws(() => load({ limits: { attachDays: 0 } }), /"limits.attachDays"/)
  assert.throws(() => load({ screens: true }), /"screens"/)
  assert.throws(() => load({ timeZone: 'Middle/Earth' }), /"timeZone"/)
  assert.throws(() => load({ lookSeconds: 0 }), /"lookSeconds"/)
  for (const [name, feed] of Object.entries({ command: true, everySeconds: '60', days: -1, changed: 'yes', perFolder: 1.5 })) assert.throws(() => load({ feed: { [name]: feed } }), new RegExp(`"feed.${name}"`), name)
  put('broken.json', '{')
  assert.throws(() => loadConfig(join(root, 'broken.json')), /not valid JSON/)

  const told: string[] = []
  t.mock.method(console, 'error', (text: string) => told.push(text))
  load({ undoSecond: 9, orca: { maxAge: 7 } })
  assert.match(told.join(), /"undoSecond", "orca.maxAge"/)
})

test('nothing of the example is needed: another language, other folders, no programs', t => {
  t.mock.method(console, 'error', () => {})
  put('other.json', JSON.stringify({ origin: 'http://localhost:5000', port: 5000, language: 'pt-BR', undoSeconds: 0, laterMinutes: 1, stateDir: '~/elsewhere', projects: '~/trabalho', orca: { command: ['/opt/orca/bin/orca', '--quiet'] } }))
  const { language, speech, stateDir, projects, orca, logins, t3, extractor } = loadConfig(join(root, 'other.json'))
  assert.deepEqual({ language, speech, logins, t3, extractor, orca }, { language: 'en', speech: 'pt', logins: [], t3: undefined, extractor: undefined, orca: { command: ['/opt/orca/bin/orca', '--quiet'], exclude: [], maxAgeDays: 7 } })
  assert.deepEqual([stateDir, projects], [join(homedir(), 'elsewhere'), join(homedir(), 'trabalho')])
})

test('the secret of a sign-in can be a file, where there is no systemd', () => {
  put('client', 'hidden\n')
  const path = join(root, 'sign-in-file.json')
  put('sign-in-file.json', JSON.stringify({ origin: 'https://deck.example.com', logins: ['github:me'], signIn: { github: { clientId: 'x', secretFile: join(root, 'client') } } }))
  chmodSync(join(root, 'client'), 0o644)
  assert.throws(() => loadConfig(path), /chmod 600/)
  chmodSync(join(root, 'client'), 0o600)
  assert.deepEqual(loadConfig(path).signIn, { github: { id: 'x', secret: 'hidden' } })
})

test('the model of the feed is the one of the questions when that one takes orders, unless the settings say another', () => {
  const of = (more: object) => { put('feed.json', JSON.stringify({ origin: 'https://deck.example.com', logins: ['me@example.com'], ...more })); return loadConfig(join(root, 'feed.json')).feed }
  assert.deepEqual(of({ extractor: ['model', '{prompt}'] })?.command, ['model', '{prompt}'])
  assert.equal(of({ extractor: ['my-script'] })?.command, false)
  assert.deepEqual(of({ extractor: ['model', '{prompt}'], feed: { command: false, days: 9 } }), { command: false, days: 9 })
})
