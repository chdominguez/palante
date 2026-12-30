import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import playwright from 'playwright'
import activate from '../apps/orca/worker.mjs'
import { NAME } from '../src/name.ts'

const root = join(import.meta.dirname, '..'), folder = mkdtempSync(join(tmpdir(), 'palante-'))
const browser = await playwright[(process.env.BROWSER ?? 'chromium') as 'chromium' | 'webkit'].launch()
after(async () => {
  const pid = readFileSync(join(folder, 'state/serve.log'), 'utf8').match(/process (\d+)/)?.[1]
  if (pid) process.kill(Number(pid))
  await browser.close()
  rmSync(folder, { recursive: true, maxRetries: 3 })
})

test('the panel of the Orca plugin starts the server and connects a phone', async () => {
  assert.equal(JSON.parse(readFileSync(join(root, 'apps/orca/orca-plugin.json'), 'utf8')).name, NAME)
  const port = await new Promise<number>(resolve => {
    const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => resolve(port)) })
  })
  const origin = `http://localhost:${port}`
  process.env.PALANTE_CONFIG = join(folder, 'config.json')
  const configure = () => writeFileSync(process.env.PALANTE_CONFIG!, JSON.stringify({ origin, port, logins: ['me@example.com'], stateDir: join(folder, 'state') }))

  // Orca, as far as the plugin sees it.
  const handlers = new Map<string, () => Promise<any>>()
  activate({ panels: { handle: (name: string, fn: () => Promise<any>) => handlers.set(name, fn) } })
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, locale: 'en' })
  page.setDefaultTimeout(10_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.exposeFunction('toWorker', (name: string) => handlers.get(name)!().then(
    value => ({ value }),
    error => ({ error: error.message })))
  await page.addInitScript(`globalThis.orca = {
    locale: 'en',
    plugin: { request: name => toWorker(name).then(({ value, error }) => { if (error) throw new Error(error); return value }) },
  }`)
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `orca-${name}.png`) }) }

  await page.goto(`file://${root}/apps/orca/panel.html`)
  await page.getByRole('alert').filter({ hasText: 'No config at' }).waitFor()
  await shot('problem')
  configure()
  await page.getByRole('button', { name: 'Try again' }).click()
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
