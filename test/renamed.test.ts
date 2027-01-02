import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { promisify } from 'node:util'
import { Devices } from '../src/devices.ts'
import { Store } from '../src/store.ts'

// An install from when the project was called Palante: its clone is updated, and nothing else is touched.
const root = join(import.meta.dirname, '..'), home = realpathSync(mkdtempSync(join(tmpdir(), 'yolook-renamed-')))
const config = join(home, '.config/palante'), state = join(home, '.local/state/palante')
const env = { HOME: home, PATH: process.env.PATH }
after(() => rmSync(home, { recursive: true, maxRetries: 5, retryDelay: 200 }))

test('an install with the old name keeps its phones, their notices and its tokens', async () => {
  const port = await new Promise<number>(resolve => {
    const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => resolve(port)) })
  })
  const origin = 'https://deck.example.com'
  for (const folder of [config, state]) mkdirSync(folder, { recursive: true, mode: 0o700 })
  writeFileSync(join(config, 'config.json'), JSON.stringify({ origin, port, logins: ['me@example.com'] }), { mode: 0o600 })
  writeFileSync(join(state, 'inbox-token'), 'a'.repeat(64), { mode: 0o600 })
  const store = new Store(join(state, 'palante.db')), devices = new Devices(store, origin, ['me@example.com'])
  const token = devices.add('Old phone'), { id } = devices.find(token)!
  devices.setPush(id, 'ab'.repeat(32))
  store.close()

  const server = spawn(process.execPath, [join(root, 'src/cli.ts'), 'serve'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    await new Promise<void>((resolve, reject) => { server.stdout.once('data', () => resolve()); server.once('exit', code => reject(new Error(`it ended with ${code}`))) })
    const get = (path: string, authorization: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
      request({ host: '127.0.0.1', port, path: `/api/${path}`, headers: { host: 'deck.example.com', authorization } }, async res => {
        let text = ''
        for await (const part of res) text += part
        resolve({ status: res.statusCode!, text })
      }).on('error', reject).end()
    })
    assert.equal((await get('deck', `Device ${token}`)).status, 200)
    assert.equal((await get('deck', 'Device another')).status, 401)
    assert.match((await get('questions/none', `Bearer ${'a'.repeat(64)}`)).text, /No such card/)
  } finally {
    server.kill()
    await new Promise(resolve => server.exitCode === null ? server.once('exit', resolve) : resolve(0))
  }
  const again = new Store(join(state, 'palante.db'))
  assert.equal(new Devices(again, origin, ['me@example.com']).find(token)?.push, 'ab'.repeat(32))
  again.close()
  for (const path of ['.config/yolook', '.local/state/yolook']) assert.equal(existsSync(join(home, path)), false, path)
})

test('the old command is still there', async () => {
  const { bin } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(bin.palante, bin.yolook)
  const { stdout } = await promisify(execFile)(process.execPath, [join(root, bin.palante), 'devices'], { env })
  assert.match(stdout, /Old phone/)
})

test('Orca keeps the address of the deck under the id of the plugin, so it stays', () => {
  for (const folder of ['web', 'apps/orca']) assert.equal(JSON.parse(readFileSync(join(root, folder, 'orca-plugin.json'), 'utf8')).id, 'palante')
})

test('the settings of the Mac that builds the app are found in either folder', () => {
  // Without a command it stops before it goes to any Mac, and says what it had read.
  const says = (folder: string) => {
    mkdirSync(folder, { recursive: true })
    try { execFileSync(join(root, 'apps/ios/scripts/mac.sh'), { env: { PATH: process.env.PATH, HOME: home }, stdio: 'pipe', encoding: 'utf8' }) } catch (error) { return String((error as any).stderr) }
    return ''
  }
  assert.match(says(config), /set MAC_HOST .*yolook\/mac\.conf/)
  writeFileSync(join(config, 'mac.conf'), 'MAC_HOST=old-mac\n')
  assert.match(says(config), /test, demo, perf or ipa/)
})
