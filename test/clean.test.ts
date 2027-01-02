import assert from 'node:assert/strict'
import { execFile, type ExecFileException } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { NO_TAILSCALE } from './helpers.ts'

// A computer that has Node and nothing else: no Orca, T3 Code, Tailscale, GitHub, model nor settings, in another language and far away.
const root = join(import.meta.dirname, '..'), home = realpathSync(mkdtempSync(join(tmpdir(), 'yolook clean ')))
const bin = join(home, 'bin'), file = join(home, '.config/yolook/config.json'), log = join(home, '.local/state/yolook/serve.log')
mkdirSync(bin)
symlinkSync(process.execPath, join(bin, 'node'))
const put = (name: string, script: string) => writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
// The screen reader of Linux desktops has the same name.
put('orca', 'echo "usage: orca [-h] [-v]" >&2; exit 2')

const env = { HOME: home, PATH: bin, LANG: 'fr_FR.UTF-8', LC_ALL: 'fr_FR.UTF-8', TZ: 'Pacific/Auckland', ...NO_TAILSCALE }
const run = (...args: string[]) => start(env, ...args)
const start = (env: NodeJS.ProcessEnv, ...args: string[]) => new Promise<{ code: unknown; out: string }>(resolve => {
  execFile(join(bin, 'node'), args, { env, cwd: home, timeout: 40_000 }, (error: ExecFileException | null, stdout, stderr) => resolve({ code: error ? error.code ?? error.signal : 0, out: stdout + stderr }))
})
const yolook = (...args: string[]) => run(join(root, 'src/cli.ts'), ...args)
const config = () => JSON.parse(readFileSync(file, 'utf8'))
function stop(file = log) { try { process.kill(Number(readFileSync(file, 'utf8').match(/process (\d+)/)![1])) } catch {} }
after(() => { stop(); rmSync(home, { recursive: true, maxRetries: 5, retryDelay: 200 }) })

/** As a browser at this computer does it: it says where it goes, and no proxy says who it is. */
const call = (method: string, path: string, body?: unknown, more: Record<string, string> = {}) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  const { port, origin } = config()
  request({ host: '127.0.0.1', port, method, path, headers: { host: `localhost:${port}`, origin, 'content-type': 'application/json', ...more } }, async res => {
    let text = ''
    for await (const part of res) text += part
    resolve({ status: res.statusCode!, text })
  }).on('error', reject).end(body ? JSON.stringify(body) : undefined)
})

test('from a clone to an answer with nothing but Node', async () => {
  const first = await run(join(root, 'setup.js'))
  assert.equal(first.code, 0, first.out)
  assert.match(first.out, /yolook ask/)
  assert.match(first.out, /Only this computer/)
  assert.deepEqual(Object.keys(config()), ['origin', 'port', 'language'])
  assert.equal(config().language, 'fr')

  assert.match((await call('GET', '/')).text, /<title>/)
  const answer = yolook('ask', 'Quelle région ?', '--option', 'Francfort', '--option', 'Paris')
  let cards: any[] = []
  for (let i = 0; i < 50 && !cards.length; i++) {
    await new Promise(resolve => setTimeout(resolve, 200))
    const deck = JSON.parse((await call('GET', '/api/deck')).text)
    assert.equal(deck.error, '', 'nothing that is not here is missed')
    cards = deck.cards
  }
  assert.equal((await call('POST', `/api/cards/${cards[0].id}/answer`, { option: 1 })).status, 200)
  assert.deepEqual(await answer, { code: 0, out: 'Paris\n' })

  assert.equal((await call('GET', '/api/deck', undefined, { 'x-forwarded-for': '203.0.113.7' })).status, 403, 'somebody that a proxy brings')
  assert.equal((await call('GET', '/api/deck', undefined, { host: 'deck.example.com' })).status, 421)
  assert.equal((await call('POST', `/api/cards/${cards[0].id}/undo`, {}, { origin: 'https://evil.example' })).status, 403)
})

test('the settings reach the server that runs', async () => {
  const before = config(), deck = async () => JSON.parse((await call('GET', '/api/deck')).text)
  const zone = async () => JSON.parse((await call('GET', `/api/recap?period=${new Date().getFullYear()}`)).text).zone
  assert.equal((await deck()).done.length, 1)
  assert.equal(await zone(), env.TZ)
  stop()
  writeFileSync(file, JSON.stringify({ ...before, timeZone: 'America/Lima', limits: { done: 0 }, lookSeconds: 1, quietSeconds: 1 }))
  assert.equal((await run(join(root, 'setup.js'))).code, 0)
  assert.deepEqual((await deck()).done, [])
  assert.equal(await zone(), 'America/Lima')
  stop()
  writeFileSync(file, JSON.stringify(before))
  await run(join(root, 'setup.js'))
})

// Beside the other server, and not in a file of its own: two that start at once may choose the same port.
test('Orca gets the page without Tailscale too', async () => {
  const other = join(home, 'with orca'), programs = join(other, 'bin')
  mkdirSync(programs, { recursive: true })
  writeFileSync(join(programs, 'orca'), `#!/bin/sh
echo "$*" >> "$HOME/calls"
echo '{"ok":true,"result":{"pluginKey":"local.yolook","agents":[],"worktrees":[],"repos":[]}}'`, { mode: 0o755 })
  const { code, out } = await start({ ...env, HOME: other, PATH: programs }, join(root, 'setup.js'), 'orca')
  stop(join(other, '.local/state/yolook/serve.log'))
  assert.equal(code, 0, out)
  assert.match(out, /Only this computer can open it/)
  assert.doesNotMatch(out, /phone"|Scan this/)
  assert.match(readFileSync(join(other, 'calls'), 'utf8'), /^plugin open local\.yolook/m)
})

test('the same clone goes on to a phone once Tailscale is there', async () => {
  const status = { BackendState: 'Running', Self: { DNSName: 'box.example.ts.net.', UserID: 7 }, User: { 7: { LoginName: 'sam@example.com' } } }
  put('tailscale', `case "$*" in "status --json") echo '${JSON.stringify(status)}' ;; "serve status --json") echo '{}' ;; esac`)
  const { port } = config(), again = await run(join(root, 'setup.js'))
  assert.match(again.out, /Restart the server/)
  assert.match(again.out, /https:\/\/box\.example\.ts\.net:8490\/#pair=/)
  assert.deepEqual(config(), { origin: 'https://box.example.ts.net:8490', port, language: 'fr', logins: ['sam@example.com'] })
})

test('the service has the clone, the Node and the programs of this computer', async () => {
  const { out } = await yolook('service')
  for (const part of [join(root, 'src/cli.ts'), process.execPath]) assert.ok(out.includes(part), part)
  assert.ok(out.includes(`PATH=${bin}`) || out.includes(`<string>${bin}</string>`))
})
