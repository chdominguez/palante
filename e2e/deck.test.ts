import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import playwright, { type Browser, type BrowserContext, type Page } from 'playwright'
import { createApp } from '../src/server.ts'
import type { Pull } from '../src/pull.ts'
import { setup } from '../test/helpers.ts'

const name = (process.env.BROWSER ?? 'chromium') as 'chromium' | 'webkit'
const SHOTS = process.env.SHOTS
const pull: Pull = {
  number: 42, title: 'Parser: keep comments', url: 'https://github.com/example/sample/pull/42', files: 3, add: 58, del: 12,
  checks: [{ name: 'unit', state: 'ok' }, { name: 'e2e', state: 'pending' }],
  diff: [{ path: 'src/parser.ts', add: 2, del: 1, lines: [
    { kind: 'hunk', n: 0, text: '@@ -10,3 +10,4 @@ export function parse' }, { kind: 'same', n: 10, text: '  const tokens = scan(source)' },
    { kind: 'del', n: 11, text: '  return build(tokens)' }, { kind: 'add', n: 11, text: '  const comments = tokens.filter(isComment)' },
    { kind: 'add', n: 12, text: '  return build(tokens, comments)' },
  ] }],
}

let browser: Browser, context: BrowserContext, page: Page
let world: ReturnType<typeof setup>, app: ReturnType<typeof createApp>, origin: string

const freePort = () => new Promise<number>(resolve => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

before(async () => { browser = await playwright[name].launch() })
after(async () => { await browser.close(); world.engine.stop(); app.close() })
beforeEach(async () => {
  await context?.close()
  world?.engine.stop()
  app?.close()
  const port = await freePort()
  origin = `http://localhost:${port}`
  world = setup({ undoSeconds: 3 })
  app = createApp({
    config: { origin, port, logins: ['me@example.com'], owner: '', language: 'en', undoSeconds: 3, laterMinutes: 60, stateDir: '' },
    store: world.store, engine: world.engine, token: 'x', web: join(import.meta.dirname, '../web'), pull: async () => pull,
  })
  await new Promise<void>(resolve => app.listen(port, '127.0.0.1', resolve))
  context = await browser.newContext({ ...playwright.devices['iPhone 15'], locale: 'en-US', extraHTTPHeaders: { 'tailscale-user-login': 'me@example.com' } })
  page = await context.newPage()
  page.on('pageerror', error => { throw error })
})

async function open(...chats: [string, string][]) {
  for (const [id, text] of chats) { world.host.say(id, text); await world.engine.tick() }
  await page.goto(origin)
  await page.waitForSelector('.card, .end')
}
/** Drags with the finger from the middle-left of an element. */
async function drag(selector: string, dx: number, dy: number, release = true) {
  const box = (await page.locator(selector).first().boundingBox())!
  const x = dx < 0 ? box.x + box.width - 40 : box.x + 30, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8)
  if (release) await page.mouse.up()
}
const shot = async (file: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: join(SHOTS, `${file}.png`) }) } }
const title = (text: string) => page.locator('h1', { hasText: text }).waitFor({ timeout: 5000 })
const sent = async (count: number) => {
  for (let i = 0; i < 50 && world.host.sent.length < count; i++) await page.waitForTimeout(100)
  assert.equal(world.host.sent.length, count)
  return world.host.sent.at(-1)!.text
}

const COLOUR: [string, string] = ['palette', 'The button works in both themes.\n\n- `Button.tsx` changed\n\n::chart{file="a.html"}\n\nQ: Red or blue? | *Red | Blue']
const MERGE: [string, string] = ['parser', 'PR 42 is ready and the tests pass.\nQ: Merge the parser? | !Merge #42 | Wait']

test('pushing a lane answers, and undo brings the card back', async () => {
  await open(COLOUR, MERGE)
  await title('Red or blue?')
  await page.getByText('Button.tsx').waitFor()
  assert.equal(await page.getByText('::chart').count(), 0)
  await shot('card')
  await drag('.lane', 120, 0)
  await page.waitForTimeout(200)
  await title('Red or blue?')
  assert.equal(world.engine.view().cards.length, 2, 'half a push is not an answer')
  await drag('.lane', 230, 0, false)
  await shot('push')
  await page.mouse.up()
  await title('Merge the parser?')
  await shot('undo')
  await page.getByRole('button', { name: 'Undo' }).click()
  await title('Red or blue?')
  await drag('.lane:nth-child(2)', 330, 0)
  await title('Merge the parser?')
  assert.equal(await sent(1), 'Answer to "Red or blue?": Blue')
})

test('up puts a card off and down brings it back', async () => {
  await open(COLOUR, MERGE)
  await drag('.body', 0, -160, false)
  await shot('later')
  await page.mouse.up()
  await title('Merge the parser?')
  assert.equal(world.engine.view().later.length, 1)
  await drag('.media', 0, 180)
  await title('Red or blue?')
  assert.equal(world.engine.view().later.length, 0)
})

test('every answer in the window can be taken back, not just the newest', async () => {
  await open(MERGE, COLOUR, ['name', 'Q: Call it Deck? | Yes | No'])
  await drag('.lane', 340, 0)
  await title('Red or blue?')
  await drag('.lane', 330, 0)
  await title('Call it Deck?')
  await drag('.media', 0, 180)
  await title('Red or blue?')
  await drag('.media', 0, 180)
  await title('Merge the parser?')
  await page.waitForTimeout(3300)
  assert.equal(world.host.sent.length, 0)
})

test('the undo button takes back its own answer after another card was put off', async () => {
  await open(MERGE, COLOUR, ['name', 'Q: Call it Deck? | Yes | No'])
  await drag('.lane', 340, 0)
  await title('Red or blue?')
  await drag('.body', 0, -160)
  await title('Call it Deck?')
  await page.getByRole('button', { name: 'Undo' }).click()
  await title('Merge the parser?')
  await page.waitForTimeout(3300)
  assert.equal(world.host.sent.length, 0)
  assert.equal(world.engine.view().later.length, 1)
})

test('asking sends the card away and it returns with the reply', async () => {
  await open(MERGE)
  await drag('.lane', -150, 0, false)
  await shot('ask')
  await page.mouse.up()
  await page.getByRole('dialog', { name: 'Ask' }).getByRole('textbox').fill('Why did CI fail twice?')
  await shot('ask-text')
  await drag('.composer .lane', 330, 0)
  await title('All clear')
  assert.match(await sent(1), /\(Merge #42\): Why did CI fail twice\?/)
  world.host.say('parser', 'A flaky link test. It passes now.')
  await world.engine.tick()
  await title('Merge the parser?')
  await page.getByText('A flaky link test. It passes now.').first().waitFor()
  await shot('reply')
})

test('your own words, typed', async () => {
  await open(COLOUR)
  await drag('.lane[data-other]', 330, 0)
  await page.getByRole('textbox').fill('Green, like the logo')
  await shot('other')
  await drag('.composer .lane', 330, 0)
  await title('All clear')
  assert.equal(await sent(1), 'Answer to "Red or blue?": Green, like the logo')
  await page.waitForTimeout(3300)
  await shot('end')
})

test('tapping opens the code and never answers', async () => {
  await open(MERGE)
  await page.getByText('src/parser.ts').waitFor()
  await shot('pull')
  await page.locator('.lane').first().click()
  await page.waitForTimeout(300)
  assert.equal(world.engine.view().cards.length, 1)
  await page.locator('.media').click()
  await page.getByRole('dialog').getByText('return build(tokens, comments)').waitFor()
  await shot('detail')
  await page.getByRole('button', { name: 'Close' }).click()
  await title('Merge the parser?')
})

test('a risky lane needs the whole push and nothing else', async () => {
  await open(MERGE)
  await drag('.lane', 240, 0)
  await page.waitForTimeout(300)
  assert.equal(world.engine.view().cards.length, 1)
  await drag('.lane', 340, 0)
  await title('All clear')
  await page.getByRole('button', { name: 'Undo' }).waitFor()
  assert.equal(await sent(1), 'Answer to "Merge the parser?": Merge #42')
})

test('a real finger moves the lane instead of scrolling', { skip: name !== 'chromium' }, async () => {
  await open(COLOUR)
  const cdp = await context.newCDPSession(page)
  const box = (await page.locator('.lane').first().boundingBox())!
  const point = (dx: number) => [{ x: box.x + 30 + dx, y: box.y + 28 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) })
  for (let dx = 20; dx <= 300; dx += 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(dx) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await title('All clear')
  assert.equal(await sent(1), 'Answer to "Red or blue?": Red')
})
