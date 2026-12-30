import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import playwright from 'playwright'
import activate from '../apps/orca/worker.mjs'
import { NAME } from '../src/name.ts'
import { createApp } from '../src/server.ts'
import { setup } from '../test/helpers.ts'

const root = join(import.meta.dirname, '..'), folder = mkdtempSync(join(tmpdir(), 'palante-'))
const browser = await playwright[(process.env.BROWSER ?? 'chromium') as 'chromium' | 'webkit'].launch()
after(async () => {
  const pid = readFileSync(join(folder, 'state/serve.log'), 'utf8').match(/process (\d+)/)?.[1]
  if (pid) process.kill(Number(pid))
  await browser.close()
  rmSync(folder, { recursive: true, maxRetries: 3 })
})

/** Orca, as far as the plugin sees it. */
async function open() {
  const settings: Record<string, string> = { address: '' }
  const handlers = new Map<string, (input?: unknown) => Promise<any>>()
  activate({
    settings: { get: async (key: string) => settings[key], set: async (key: string, value: string) => { settings[key] = value } },
    panels: { handle: (name: string, fn: () => Promise<any>) => handlers.set(name, fn) },
  })
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, locale: 'en' })
  page.setDefaultTimeout(10_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.exposeFunction('toWorker', (name: string, input: unknown) => handlers.get(name)!(input))
  await page.addInitScript(`globalThis.orca = { locale: 'en', plugin: { request: (name, input) => toWorker(name, input) } }`)
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `orca-${name}.png`) }) }
  await page.goto(`file://${root}/apps/orca/panel.html`)
  return { page, shot, errors }
}

test('the panel of the Orca plugin starts the server and connects a phone', async () => {
  assert.equal(JSON.parse(readFileSync(join(root, 'apps/orca/orca-plugin.json'), 'utf8')).name, NAME)
  const port = await new Promise<number>(resolve => {
    const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => resolve(port)) })
  })
  const origin = `http://localhost:${port}`
  process.env.PALANTE_CONFIG = join(folder, 'config.json')
  const configure = () => writeFileSync(process.env.PALANTE_CONFIG!, JSON.stringify({ origin, port, logins: ['me@example.com'], stateDir: join(folder, 'state') }))

  const { page, shot, errors } = await open()
  await page.getByRole('alert').filter({ hasText: 'No config at' }).waitFor()
  configure()
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByText('is not running').waitFor()
  await shot('stopped')
  const other = createServer(socket => socket.destroy()).listen(port, '127.0.0.1')
  await page.getByRole('button', { name: 'Start' }).click()
  await page.getByRole('alert').filter({ hasText: `Port ${port} is taken` }).waitFor()
  await new Promise(resolve => other.close(resolve))
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.getByRole('button', { name: 'Start' }).click()

  await page.getByRole('button', { name: 'Connect a phone' }).click()
  await page.getByRole('img', { name: 'QR code' }).waitFor()
  await shot('code')
  const address = await page.locator('code').innerText()
  const [at, code] = address.split('/#pair=')
  assert.equal(at, origin)
  const reply = await fetch(`${origin}/api/pair`, { method: 'POST', body: JSON.stringify({ code, name: 'Test phone' }), headers: { 'content-type': 'application/json' } })
  assert.equal(reply.status, 200)
  await page.getByRole('status').filter({ hasText: 'Phone connected' }).waitFor()
  await page.getByText('Test phone').waitFor()
  assert.equal(await page.locator('svg').count(), 0, 'a used code goes away')
  await shot('connected')
  assert.deepEqual(errors, [])
})

test('the panel reaches a server on another machine by its address', async t => {
  const { store, engine } = setup()
  let app: Server, up = true
  // As Tailscale does it: the login comes from the proxy.
  const proxy = createHttpServer((req, res) => {
    if (!up) return void req.destroy()
    req.headers['tailscale-user-login'] = 'me@example.com'
    app.emit('request', req, res)
  })
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => { proxy.close(); proxy.closeAllConnections(); engine.stop() })
  const { port } = proxy.address() as { port: number }, origin = `http://localhost:${port}`
  app = createApp({
    config: { origin, port, logins: ['me@example.com'], owner: '', language: 'en', undoSeconds: 5, laterMinutes: 60, stateDir: '' },
    store, engine, token: 'program', web: join(root, 'web'),
  })

  process.env.PALANTE_CONFIG = join(folder, 'none.json')
  const { page, shot, errors } = await open()
  const field = page.getByRole('textbox', { name: 'Palante address' })
  await field.fill('http://deck.example.com')
  await field.press('Enter')
  await page.getByRole('alert').filter({ hasText: 'https://' }).waitFor()
  await shot('address')
  up = false
  await field.fill(`${origin}/#pair=old`)
  await field.press('Enter')
  await page.getByRole('alert').filter({ hasText: 'no answer' }).waitFor()
  assert.equal(await field.inputValue(), origin)
  up = true
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: 'Connect a phone' }).click()
  await page.getByRole('img', { name: 'QR code' }).waitFor()
  const code = (await page.locator('code').innerText()).split('/#pair=')[1]
  assert.equal((await fetch(`${origin}/api/pair`, { method: 'POST', body: JSON.stringify({ code, name: 'Test phone' }), headers: { 'content-type': 'application/json' } })).status, 200)
  await page.getByRole('status').filter({ hasText: 'Phone connected' }).waitFor()
  await page.getByText('Test phone').waitFor()
  assert.deepEqual(errors, [])
})
