import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createSite } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import playwright, { type Browser, type BrowserContext, type Page } from 'playwright'
import { createApp } from '../src/server.ts'
import { SignIn } from '../src/signin.ts'
import type { Pull } from '../src/pull.ts'
import { answersOnScreen, closes, creates, EXPORT, setup, thinks } from '../test/helpers.ts'
import { sshTo } from '../test/ssh.ts'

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

/** What the browser's fake microphone hears: a quiet room with a hum of 0.6 s every 2.5 s. `saying` is what it means. */
const folder = mkdtempSync(join(tmpdir(), 'yolook-'))
const sound = join(folder, 'mic.wav')
let saying = '', hearing = 0
{
  const rate = 48_000, size = rate * 2.5, data = Buffer.alloc(44 + size * 2)
  data.write('RIFF', 0); data.writeUInt32LE(36 + size * 2, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28)
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(size * 2, 40)
  for (let i = rate; i < rate * 1.6; i++) {
    const at = i / rate
    data.writeInt16LE(9000 * Math.sin(1100 * at) * (0.6 + 0.4 * Math.sin(30 * at)) + 5000 * Math.sin(3300 * at), 44 + i * 2)
  }
  writeFileSync(sound, data)
}

let browser: Browser, context: BrowserContext, page: Page
let world: ReturnType<typeof setup>, app: ReturnType<typeof createApp>, origin: string

const freePort = () => new Promise<number>(resolve => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
})

before(async () => { browser = await playwright[name].launch(name === 'chromium' ? {
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${sound}`],
} : {}) })
after(async () => { await browser.close(); world.engine.stop(); app.close(); rmSync(folder, { recursive: true }) })
const start = async (accounts = false, work?: string, projects?: string) => {
  await context?.close()
  world?.engine.stop()
  app?.close()
  saying = ''
  hearing = 0
  world = setup({ undoSeconds: 3, projects })
  await serve(accounts, work)
}
const serve = async (accounts = false, work?: string) => {
  const port = await freePort()
  origin = `http://localhost:${port}`
  app = createApp({
    config: { origin, port, logins: ['me@example.com'], owner: '', language: 'en', undoSeconds: 3, laterMinutes: 60, stateDir: folder, limits: { attachMB: 1 },
      work: work === undefined ? undefined : { command: ['node', '-e', `console.log(${JSON.stringify(work)})`], machines: { desk: 'Desktop', rack: 'Server', lap: 'Laptop' }, here: 'rack' } },
    store: world.store, engine: world.engine, token: 'x', web: join(import.meta.dirname, '../web'), pull: async () => pull, transcribe: async () => { await new Promise(done => setTimeout(done, hearing)); return saying },
    signIn: accounts ? new SignIn(world.store, origin, ['github:me'], { github: { id: 'x', secret: 'x' }, google: { id: 'x', secret: 'x' } }) : undefined,
  })
  // Stands in for the proxy. Playwright's own extra headers miss the audio worklet.
  app.prependListener('request', req => { req.headers['tailscale-user-login'] = 'me@example.com' })
  await new Promise<void>(resolve => app.listen(port, '127.0.0.1', resolve))
  await context?.close()
  context = await browser.newContext({ ...playwright.devices['iPhone 15'], locale: 'en-US' })
  page = await context.newPage()
  page.on('pageerror', error => { throw error })
}
beforeEach(() => start())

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

test('a card that its program closes leaves the screen of who is looking at it', async () => {
  const { id } = world.engine.post({ question: 'Which region?', blocks: 'the release', options: [{ label: 'Frankfurt' }, { label: 'Paris' }] })
  await open(COLOUR)
  await title('Which region?')
  world.engine.close(id, 'Paris')
  await title('Red or blue?')
  assert.equal(await page.locator('h1', { hasText: 'Which region?' }).count(), 0)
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

test('the notice goes away with a swipe up, and the answer can still be taken back', async () => {
  await open(MERGE, COLOUR)
  await drag('.lane', 340, 0)
  await title('Red or blue?')
  const undo = page.getByRole('button', { name: 'Undo' })
  await drag('.toast', 0, -12)
  assert.equal(await undo.count(), 1, 'a short one leaves it')
  await drag('.toast button', 0, -34)
  assert.equal(await undo.count(), 0)
  await title('Red or blue?')
  await drag('.media', 0, 180)
  await title('Merge the parser?')
  await page.waitForTimeout(3300)
  assert.equal(world.host.sent.length, 0)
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

test('files go with the words: picked, dropped on the card or pasted', async () => {
  const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  /** What a browser does when a file is let go or pasted there. */
  const hand = (event: 'drop' | 'paste', selector: string, name: string) => page.evaluate(([event, selector, name, pixel]) => {
    const files = new DataTransfer()
    files.items.add(new File([Uint8Array.from(atob(pixel!), c => c.charCodeAt(0))], name!, { type: 'image/png' }))
    const on = { bubbles: true, cancelable: true }
    document.querySelector(selector!)!.dispatchEvent(event === 'drop' ? new DragEvent(event, { ...on, dataTransfer: files }) : new ClipboardEvent(event!, { ...on, clipboardData: files }))
  }, [event, selector, name, PIXEL])
  const ready = (count: number) => page.waitForFunction(n => document.querySelectorAll('.one[aria-busy=false]').length === n, count)
  const given = (text: string) => text.split('\n').filter(l => l.startsWith('- ')).map(l => [l.slice(2).split('/').at(-1), existsSync(l.slice(2))])

  const started = creates(world.host, REPOS)
  await open(COLOUR)
  await hand('drop', '.card', 'Screen shot.png')
  await ready(1)
  await page.locator('.one img').waitFor()
  await hand('paste', 'textarea', 'pasted.png')
  await page.locator('.composer input[type=file]').setInputFiles({ name: 'a-document-with-a-very-long-name-that-does-not-fit.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') })
  await ready(3)
  await shot('files')
  await page.getByRole('button', { name: 'Remove pasted.png' }).click()
  // With no words the files are the answer.
  await drag('.composer .lane', 300, 0)
  await title('All clear')
  const text = await sent(1)
  assert.match(text!, /^Answer to "Red or blue\?": Screen-shot\.png, a-document/)
  assert.deepEqual(given(text!), [['Screen-shot.png', true], ['a-document-with-a-very-long-name-that-does-not-fit.pdf', true]])

  // With no card on screen it is for a new agent, and it is still there after the box is closed.
  await hand('drop', '.end', 'broken.png')
  await ready(1)
  await page.keyboard.press('Escape')
  await plus().click()
  await ready(1)
  await task().fill('Fix this')
  await go().click()
  await page.getByRole('button', { name: 'web-shop' }).click()
  // One over the limit does not even leave.
  let sends = 0
  page.on('request', request => { if (request.url().includes('/api/files')) sends++ })
  await page.locator('.box input[type=file]').setInputFiles({ name: 'long.mov', mimeType: 'video/quicktime', buffer: Buffer.alloc(2 ** 20 + 1) })
  await page.locator('.one.wrong', { hasText: 'Too large' }).waitFor()
  await page.getByRole('button', { name: 'Remove long.mov' }).click()
  assert.equal(sends, 0)
  // What does not arrive is not left behind in silence.
  await page.route('**/api/files*', route => route.fulfill({ status: 413, body: '{}' }))
  await hand('drop', '.box', 'film.png')
  await page.locator('.one.wrong', { hasText: 'Too large' }).waitFor()
  await go().click()
  await page.locator('.one.wrong').waitFor()
  await shot('create-files')
  await page.getByRole('button', { name: 'Remove film.png' }).click()
  await go().click()
  await page.getByText('Creating').waitFor()
  await page.waitForTimeout(3300)
  assert.match(started[0]![1], /^Fix this\n\nAttached files:\n- /)
  assert.deepEqual(given(started[0]![1]), [['broken.png', true]])
  await plus().click()
  assert.equal(await page.locator('.one').count(), 0)

  // One that arrives with the box closed is there the next time, and leaves the newer words alone.
  let arrive = () => {}
  const late = new Promise<void>(resolve => { arrive = resolve })
  await page.unroute('**/api/files*')
  await page.route('**/api/files*', async route => { await late; await route.continue() })
  await task().fill('First')
  await hand('drop', '.box', 'late.png')
  await page.keyboard.press('Escape')
  await plus().click()
  await task().fill('Second')
  arrive()
  await ready(1)
  await page.reload()
  await plus().click()
  assert.equal(await task().inputValue(), 'Second')
  await page.locator('.one', { hasText: 'late.png' }).waitFor()
  // The picture that comes with copied cells is not what was copied.
  const taken = await page.evaluate(() => {
    const cells = new DataTransfer()
    cells.items.add(new File(['x'], 'image.png', { type: 'image/png' }))
    cells.setData('text/plain', 'a\tb')
    cells.setData('text/html', '<table></table>')
    return !document.querySelector('textarea')!.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: cells }))
  })
  assert.equal(taken, false)
})

test('several questions: one at a time, back keeps what was chosen, and they go together', async () => {
  const { ask, got } = answersOnScreen(world.host)
  ask('export', 'The table can be exported now.', EXPORT)
  await world.engine.tick()
  await open()
  await title('Which format do I export?')
  await shot('steps-1')
  await drag('.lane', 330, 0)

  await title('Which columns go in?')
  const go = page.locator('.next .lane')
  assert.ok(await go.isDisabled(), 'nothing is chosen yet')
  await shot('steps-2-empty')
  await page.getByRole('checkbox', { name: 'Total' }).click()
  await page.getByRole('checkbox', { name: 'Date' }).click()
  await page.getByRole('checkbox', { name: 'Customer' }).click()
  await page.getByRole('checkbox', { name: 'Customer' }).click()
  await page.locator('.lane[data-other]').click()
  await page.getByRole('textbox').fill('And the VAT')
  await drag('.composer .lane', 330, 0)
  await page.getByText('Go on with 3').waitFor()
  assert.deepEqual(await page.locator('.bar i').evaluateAll(all => all.map(i => i.clientHeight)), [4, 4, 4])
  await shot('steps-2')

  // Back and forth, and the page closed half way: everything is where it was.
  await page.getByRole('button', { name: 'Previous' }).click()
  await title('Which format do I export?')
  assert.equal(await page.locator('.lane.chosen').textContent(), 'CSV')
  await shot('steps-back')
  await drag('.lane:has-text("Excel")', 330, 0)
  await title('Which columns go in?')
  await page.reload()
  await title('Which columns go in?')
  assert.deepEqual(await page.locator('.lane.chosen').allTextContents(), ['Date', 'Total'])
  await page.getByText('And the VAT').waitFor()
  await drag('.next .lane', 330, 0)

  await title('Where does the button go?')
  await page.locator('.lane[data-other]').click()
  await page.getByRole('textbox').fill('Next to the title')
  await shot('steps-3-other')
  assert.equal(got.length, 0)
  await drag('.composer .lane', 330, 0)
  await title('All clear')
  await page.getByText('Excel · Date, Total, And the VAT · Next to the title').first().waitFor()
  await shot('steps-sent')

  await page.getByRole('button', { name: 'Undo' }).click()
  await title('Where does the button go?')
  await page.getByText('Next to the title').waitFor()
  await page.waitForTimeout(3300)
  assert.equal(got.length, 0, 'undone in time')
  await drag('.lane', 330, 0)
  await title('All clear')
  for (let i = 0; i < 50 && !got.length; i++) await page.waitForTimeout(100)
  assert.deepEqual(got, [[{ options: [1] }, { options: [0, 2], text: 'And the VAT' }, { options: [0] }]])
})

test('options that do not fit scroll, and none is cut', async () => {
  const long = (n: number) => `Option ${n}: move every invoice of that customer to the new folder, keep the old links working and tell nobody until it is checked`
  answersOnScreen(world.host).ask('folders', 'There are many ways.', [{ question: 'What do I do with the invoices that have no customer and no date?', options: [1, 2, 3, 4, 5, 6].map(long), several: true }])
  await world.engine.tick()
  await open()
  await title('What do I do')
  const last = page.getByRole('checkbox', { name: 'Option 6' })
  assert.ok(await page.locator('.choices').evaluate(el => el.scrollHeight > el.clientHeight + 50))
  await shot('steps-long')
  await last.scrollIntoViewIfNeeded()
  await last.click()
  assert.ok(await last.isChecked() && await page.locator('.choices').evaluate(el => el.scrollTop > 100), 'marking one leaves the list where it was')
  assert.ok(await last.evaluate(el => { const label = el.querySelector<HTMLElement>('.label')!; return label.scrollWidth <= label.clientWidth && label.scrollHeight <= el.clientHeight }))
  await shot('steps-long-end')
  const next = (await page.locator('.next .lane').boundingBox())!, size = page.viewportSize()!
  assert.ok(next.y + next.height <= size.height, 'the way on is always on screen')
})

test('the count opens what runs now: who ends first is on top, and a row opens its agent', async () => {
  const now = Date.now() / 1000
  await start(false, JSON.stringify({ machines: { desk: {}, rack: {}, lap: null }, jobs: [
    { name: 'build', session: 'a-very-long-name-for-an-agent-that-builds-packages', state: 'running', machine: 'rack', started: now - 900, min: 49 },
    { name: 'film', session: 'filters', state: 'running', machine: 'desk', started: now - 1200, min: 12 },
    { name: 'tests', session: 'questions', state: 'waiting' },
  ] }))
  world.host.say('a-very-long-name-for-an-agent-that-builds-packages', 'The tests pass. Now I build the package for both systems, and then I ask you which one goes first.', 'working')
  world.host.say('filters', 'Rendering the last scene.', 'working')
  world.host.say('links', 'Two links were broken.', 'working')
  world.host.say('questions', 'Waiting for a machine.')
  await world.engine.tick()
  await open()
  await page.locator('.count').click()
  const sheet = page.getByRole('dialog', { name: 'Now' })
  await sheet.getByText('Laptop not answering').waitFor()
  assert.deepEqual(await sheet.locator('b').allTextContents(), ['filters', 'a-very-long-name-for-an-agent-that-builds-packages', 'links', 'questions'])
  assert.deepEqual(await sheet.locator('time').allTextContents(), ['+8 min', '34 min', '1 min working', 'in the queue'])
  assert.equal(await sheet.locator('li').count(), 5, 'one machine away and four rows')
  assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth))
  await shot('now')
  await sheet.getByRole('button', { name: 'filters' }).click()
  await page.getByRole('dialog', { name: 'Details' }).getByText('Rendering the last scene.').waitFor()
  await shot('now-agent')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
})

test('with nobody at work it says so', async () => {
  await start(false, '{"jobs":[]}')
  await open()
  await page.locator('.count').click()
  await page.getByText('Nobody working').waitFor()
  assert.equal(await page.locator('.now li').count(), 1)
  await shot('now-nobody')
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

test('a long message goes around the button that closes it', async () => {
  await open(['parser', 'The parser keeps the comments now, the tests pass and there is one thing left to decide before it goes in.\n\nQ: Merge it? | Merge | Wait'])
  await page.locator('.media').click()
  const button = (await page.getByRole('button', { name: 'Close' }).boundingBox())!
  const lines = await page.getByRole('dialog').locator('.scroll').evaluate(scroll => {
    const text = document.createRange()
    text.selectNode([...scroll.querySelectorAll('*')].find(el => !el.children.length && el.textContent!.startsWith('The parser'))!.firstChild!)
    return [...text.getClientRects()].map(({ right, top }) => ({ right, top }))
  })
  assert.ok(lines.length > 1)
  assert.deepEqual(lines.filter(line => line.right > button.x && line.top < button.y + button.height), [])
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

const voice = { skip: name !== 'chromium' && 'only Chromium has a fake microphone' }
const pill = () => page.getByRole('button', { name: 'Auto voice' })

test('auto voice hears a lane, undoes it and puts a card off', voice, async () => {
  await open(COLOUR, MERGE)
  await pill().click()
  saying = 'The second one, blue.'
  await title('Merge the parser?')
  await shot('voice-answer')
  saying = 'Undo'
  await title('Red or blue?')
  saying = 'Not now'
  await title('Merge the parser?')
  saying = ''
  await page.waitForTimeout(3300)
  assert.equal(world.host.sent.length, 0)
  assert.equal(world.engine.view().later.length, 1)
})

test('what matches no lane waits on the card until it is sent', voice, async () => {
  await open(MERGE)
  await pill().click()
  saying = 'Yes'
  await page.locator('.said', { hasText: 'Yes' }).waitFor()
  saying = ''
  await page.waitForTimeout(3000)
  assert.equal(world.engine.view().cards.length, 1, 'a bare yes does not merge')
  saying = 'when the docs are done'
  await page.locator('.said', { hasText: 'when the docs are done' }).waitFor()
  await page.waitForTimeout(1200) // the end of that phrase, before the next one
  await shot('voice-draft')
  saying = 'Send it'
  await title('All clear')
  assert.match(await sent(1), /^Answer to "Merge the parser\?": .*when the docs are done$/)
})

test('a question said aloud goes to the agent', voice, async () => {
  await open(MERGE)
  await pill().click()
  saying = 'Ask why CI failed twice'
  await title('All clear')
  assert.match(await sent(1), /why CI failed twice/)
})

test('auto voice starts again on the next visit and stops when it is switched off', voice, async () => {
  await context.grantPermissions(['microphone'], { origin })
  await open(COLOUR)
  await pill().click()
  await page.locator('.voice[aria-pressed=true]').waitFor()
  await page.reload()
  await page.locator('.voice[aria-pressed=true]').waitFor()
  await pill().click()
  await page.reload()
  await title('Red or blue?')
  await page.locator('.voice[aria-pressed=false]').waitFor()
  saying = 'blue'
  await page.waitForTimeout(3000)
  assert.equal(world.engine.view().cards.length, 1)
})

test('what an agent left undone is a card of its own kind, after the questions', async () => {
  await open(['filters', 'The filter works.\n\nLEFT: Try the date filter on a tablet | Update the guide with the new screen, also in Spanish'], COLOUR)
  await title('Red or blue?')
  await drag('.lane', 330, 0)
  await title('2 things left')
  await page.getByText('Unfinished').waitFor()
  assert.equal(await page.locator('.left li').count(), 2)
  await page.waitForTimeout(3300)
  await shot('loose')
  await drag('.lane', 330, 0)
  await title('All clear')
  await sent(2)
  assert.match(world.host.sent[1]!.text, /^Go on with what you left:\n- Try the date filter on a tablet\n- Update/)
})

test('finished workspaces are the last card: one by one or all at once, with undo', async () => {
  world.engine.stop()
  world = setup({ undoSeconds: 3, inspect: async (_, branch) => (branch.endsWith('invoices') ? { kept: 'unpushed', count: 1 } : { gone: 'merged' }) })
  const closed = closes(world.host)
  app.close()
  await serve()
  for (const id of ['header', 'invoices', 'search']) world.host.say(id, 'Merged and live.')
  await open(COLOUR)
  await title('Red or blue?')
  await drag('.lane', 330, 0)
  await title('2 finished')
  assert.equal(await page.locator('.lane').count(), 3, 'no lane for your own words')
  await page.waitForTimeout(3300)
  await shot('finished')
  await page.getByRole('button', { name: '1 not closed' }).click()
  await page.getByText('1 commit not pushed').waitFor()
  await shot('finished-kept')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await drag('.lane:nth-child(3)', 230, 0)
  await page.waitForTimeout(300)
  await title('2 finished')
  await drag('.lane:nth-child(3)', 340, 0)
  await title('All clear')
  await page.getByRole('button', { name: 'Undo' }).click()
  await title('2 finished')
  await page.waitForTimeout(3300)
  assert.deepEqual(closed, [])
  await drag('.lane:nth-child(1)', 340, 0)
  await title('1 finished')
  await page.waitForTimeout(3300)
  assert.deepEqual(closed, ['w-header'])
  await drag('.lane:nth-child(1)', 340, 0)
  await title('All clear')
  await page.waitForTimeout(3300)
  assert.deepEqual(closed, ['w-header', 'w-search'])
  await page.getByRole('button', { name: '1 not closed' }).click()
  await page.getByText('1 commit not pushed').waitFor()
})

// New agents

const plus = () => page.getByRole('button', { name: 'New agent' })
const go = (name = 'Create') => page.getByRole('button', { name, exact: true })
const task = () => page.getByRole('textbox', { name: 'Task' })
/** The next look at the source finds the agent. */
const runs = async () => {
  while (!world.engine.launches.view().some(l => l.state === 'sent')) await page.waitForTimeout(100)
  await world.engine.tick()
  await page.getByText('is running').waitFor({ timeout: 9000 })
}
const REPOS = ['api', 'web', 'web-shop', 'an-extremely-long-repository-name-that-does-not-fit']

test('a new agent: the task, its repo, undo with the words back, and the notice that it runs', async () => {
  const started = creates(world.host, REPOS)
  await open(COLOUR)
  await plus().click()
  await task().fill('Add a compact mode')
  await go().click() // no repo was ever used, so it asks for one
  await page.getByRole('searchbox').fill('websh')
  await shot('create-repos')
  await page.getByRole('button', { name: 'web-shop' }).click()
  await shot('create')
  await go().click()
  await page.getByText('Creating').waitFor()
  await shot('creating')
  await page.getByRole('button', { name: 'Undo' }).click()
  assert.equal(await task().inputValue(), 'Add a compact mode')
  await page.waitForTimeout(3300)
  assert.equal(started.length, 0, 'undone means never started')
  await go().click()
  await runs()
  await shot('created')
  assert.deepEqual(started.map(s => s.slice(0, 2)), [['web-shop', 'Add a compact mode']])
  await title('Red or blue?')
  await plus().click()
  assert.equal(await task().inputValue(), '')
  await page.getByRole('button', { name: 'Repo: web-shop' }).waitFor()
})

test('a hidden repo shows up only when its name is written', async () => {
  const started = creates(world.host, ['web', '.old-shop'])
  await open(COLOUR)
  await plus().click()
  await task().fill('Add a compact mode')
  await go().click()
  await page.getByRole('button', { name: 'web' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '.old-shop' }).count(), 0)
  await page.getByRole('searchbox').fill('shop')
  await page.getByRole('button', { name: '.old-shop' }).click()
  await page.getByRole('button', { name: 'Repo: .old-shop' }).waitFor()
  await go().click()
  await runs()
  assert.deepEqual(started.map(s => s[0]), ['.old-shop'])
})

test('a new agent takes the model that was chosen, and the next one opens with it', async () => {
  const started = creates(world.host, REPOS)
  thinks(world.host)
  await open(COLOUR)
  await plus().click()
  await task().fill('Add a compact mode')
  await page.getByRole('button', { name: 'Model: Claude' }).click()
  await page.getByRole('heading', { name: 'Older' }).waitFor()
  assert.deepEqual((await page.locator('.repos button').allTextContents()).slice(0, 6), ['Default', 'Opus 5.6', 'Fable 5.2', 'Sonnet 5.6', 'Haiku 5.5', 'Opus 5.5'])
  await shot('create-models')
  await page.getByRole('button', { name: 'OpenRouter' }).click()
  await page.getByRole('button', { name: 'a-model' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Default' }).count(), 0, 'it could run with the other provider')
  await shot('create-models-router')
  await page.getByRole('button', { name: 'a-model' }).click()
  await shot('create-model-long')
  await page.getByRole('button', { name: /^Model: OpenRouter, a-model/ }).click()
  await page.getByRole('searchbox').fill('router deep')
  await shot('create-models-search')
  await page.getByRole('button', { name: 'DeepSeek V4.1 Flash OpenRouter' }).click()
  await page.getByLabel('Effort').selectOption('High')
  await go().click()
  await page.getByRole('button', { name: 'api' }).click()
  await shot('create-model')
  await go().click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('button', { name: 'Model: OpenRouter, DeepSeek V4.1 Flash' }).waitFor()
  assert.equal(await page.getByLabel('Effort').inputValue(), 'high')
  await go().click()
  await runs()
  assert.deepEqual(started, [['api', 'Add a compact mode', { program: 'opencode', model: 'deepseek-v4.1-flash', effort: 'high' }]])
  await page.reload()
  await plus().click()
  await page.getByRole('button', { name: 'Model: OpenRouter, DeepSeek V4.1 Flash' }).waitFor()
})

test('a new project gets its agent, and a folder that is there is offered', async () => {
  const projects = join(folder, 'projects')
  for (const name of ['old-site', 'papers']) mkdirSync(join(projects, name), { recursive: true })
  execFileSync('git', ['-C', join(projects, 'old-site'), 'init', '-q'])
  execFileSync('git', ['-C', join(projects, 'old-site'), '-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'One'])
  writeFileSync(join(projects, 'papers', 'a.txt'), 'a')
  await start(false, undefined, projects)
  const started = creates(world.host, REPOS), name = page.getByRole('textbox', { name: 'Name or path' }), use = page.getByRole('button', { name: 'Continue' })
  await open(COLOUR)
  await plus().click()
  await task().fill('Set up the shop')
  await go().click()
  await page.getByRole('heading', { name: 'Not added' }).waitFor()
  await shot('create-places')
  await page.getByRole('button', { name: 'New project' }).click()
  await name.fill('papers')
  await use.click()
  await page.getByText('papers is there, without git').waitFor()
  await name.fill('old site')
  await use.click()
  await page.getByText('old-site already exists').waitFor()
  await shot('create-there')
  await page.getByRole('button', { name: 'Use it' }).click()
  await page.getByRole('button', { name: 'Repo: old-site' }).click()
  await page.getByRole('button', { name: 'New project' }).click()
  await name.fill('Corner Shop')
  await shot('create-project')
  await name.press('Enter')
  await page.getByRole('button', { name: 'Repo: corner-shop' }).waitFor()
  await go().click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('button', { name: 'Repo: corner-shop' }).waitFor()
  assert.equal(existsSync(join(projects, 'corner-shop')), false, 'nothing is made before its time')
  await go().click()
  await runs()
  assert.deepEqual(started.map(s => s[0]), ['corner-shop'])
  assert.equal(existsSync(join(projects, 'corner-shop', '.git')), true)
  await title('Red or blue?')
  await plus().click()
  await page.getByRole('button', { name: 'Repo: corner-shop' }).waitFor()
})

test('the address of a repo clones it where projects go, and it is chosen once it is there', async () => {
  const projects = join(folder, 'cloned'), ssh = sshTo(folder, join(folder, 'hosts')), place = (name: string) => page.getByRole('button', { name, exact: true })
  for (const name of ['acme/garden-shop', 'acme/tools']) await ssh.make(name)
  await start(false, undefined, projects)
  const search = page.getByRole('searchbox', { name: 'Search' }), clone = page.getByRole('button', { name: 'Clone' })
  const started = creates(world.host, REPOS)
  await open(COLOUR)
  await plus().click()
  await task().fill('Add a compact mode')
  await place('Repo').click()
  await search.fill('https:example')
  await clone.click()
  await page.getByText('Not the address of a repo').waitFor()
  await shot('clone-wrong')

  ssh.wait(30)
  await search.fill('git@git.example.com:acme/garden-shop.git')
  await shot('clone-pasted')
  await search.press('Enter')
  await place('Cloning garden-shop, 0%').waitFor()
  assert.equal(await go().isDisabled(), true)
  const { clones } = world.engine.launches, find = clones.find.bind(clones)
  clones.find = id => ({ ...find(id)!, percent: 42 })
  await place('Cloning garden-shop, 42%').waitFor()
  await shot('clone-running')
  clones.find = find
  // The box closed, it goes on, and the next one takes it up.
  await page.getByRole('button', { name: 'Close' }).click()
  await page.reload()
  await plus().click()
  await place('Cloning garden-shop, 0%').waitFor()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await place('Repo').waitFor()
  while (readdirSync(projects).length) await page.waitForTimeout(50)

  ssh.wait(0)
  ssh.say('ERROR: Repository not found.')
  await place('Repo').click()
  await page.getByRole('button', { name: 'New project' }).click()
  await page.getByRole('textbox', { name: 'Name or path' }).fill('git@git.example.com:acme/garden-shop.git')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByText("garden-shop doesn't exist or is private").waitFor()
  await shot('clone-failed')
  ssh.say('')
  await place('Repo').click()
  assert.equal(await search.inputValue(), 'git@git.example.com:acme/garden-shop.git', 'ready to try again')
  await clone.click()
  await place('Repo: garden-shop').waitFor()
  await shot('clone-chosen')
  assert.equal(await page.getByRole('alert').isVisible(), false)

  await place('Repo: garden-shop').click()
  await search.fill('https://git.example.com/acme/garden-shop/tree/main')
  await clone.click()
  await place('Repo: garden-shop').waitFor()
  assert.deepEqual(readdirSync(projects), ['garden-shop'], 'not twice')
  await go().click()
  await runs()
  assert.deepEqual(started.map(s => s[0]), ['garden-shop'])
})

test('an agent that does not start opens the box again with its words and the reason', async () => {
  let gone = true
  const started = creates(world.host, REPOS, () => (gone ? new Error('The base branch is gone') : undefined))
  await open(COLOUR)
  await plus().click()
  await task().fill('Add a compact mode')
  await go().click()
  await page.getByRole('button', { name: 'api' }).click()
  await go().click()
  await page.getByText('Didn\'t start: The base branch is gone').waitFor({ timeout: 9000 })
  assert.equal(await task().inputValue(), 'Add a compact mode')
  await shot('create-failed')
  gone = false
  await go('Retry').click()
  await runs()
  assert.equal(started.length, 2)
  assert.equal(world.engine.launches.view().length, 1)
})

test('a closed box keeps its words, also the ones of an agent that did not start', async () => {
  creates(world.host, REPOS, () => new Error('No'))
  await open(COLOUR)
  await plus().click()
  await task().fill('Half a thought')
  await page.keyboard.press('Escape')
  await page.reload()
  await plus().click()
  assert.equal(await task().inputValue(), 'Half a thought')
  await go().click()
  await page.getByRole('button', { name: 'api' }).click()
  await go().click()
  await go('Retry').waitFor({ timeout: 9000 })
  await page.getByRole('button', { name: 'Close' }).click()
  await plus().click()
  assert.equal(await task().inputValue(), 'Half a thought')
  assert.equal(world.engine.launches.view().length, 0)
})

test('held down it opens listening, proposes the repo that was named and creates nothing', voice, async () => {
  const started = creates(world.host, ['api', 'web', '.web-shop']) // a hidden one is proposed too
  hearing = 400
  await open(COLOUR)
  const box = (await plus().boundingBox())!
  saying = 'In web shop, undo the blue button'
  await page.mouse.move(box.x + 20, box.y + 20)
  await page.mouse.down()
  await page.waitForTimeout(600)
  await page.mouse.up()
  await page.locator('.ear[aria-pressed=true]').waitFor()
  await page.locator('.live', { hasText: 'web shop' }).waitFor()
  // Stopped in the middle of the phrase: its words are not lost.
  await page.getByRole('button', { name: 'Dictate' }).click()
  await page.locator('.ear[aria-pressed=false]').waitFor()
  await page.getByRole('button', { name: 'Repo: .web-shop' }).waitFor()
  assert.match(await task().inputValue(), /^In web shop, undo the blue button/)
  await shot('create-voice')
  assert.equal(world.engine.launches.view().length, 0)
  assert.equal(started.length, 0)
  await page.getByRole('button', { name: 'Close' }).click()
  await page.locator('.voice[aria-pressed=false]').waitFor()
  assert.equal(world.engine.view().cards.length, 1, 'what is dictated for a new agent never answers a card')
})

test('without a session the page offers the accounts to sign in with', async () => {
  await start(true)
  await page.goto(`${origin}/?refused`)
  await page.getByText('Not allowed').waitFor()
  assert.equal(await page.getByRole('link', { name: 'Continue with Google' }).getAttribute('href'), '/auth/google')
  await page.getByRole('link', { name: 'Continue with GitHub' }).waitFor()
  await shot('signin')
})

test('a phone is connected with a code and removed', async () => {
  await open(COLOUR)
  await page.getByRole('button', { name: 'Connect a phone' }).click()
  await page.getByRole('img', { name: 'QR code' }).waitFor()
  const address = await page.locator('.address code').innerText()
  assert.match(address, /^http:\/\/localhost:\d+\/#pair=[\w-]{22}$/)
  for (const part of ['.qr', '.address']) {
    const box = (await page.locator(part).boundingBox())!
    assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize()!.width, `${part} fits`)
  }
  await shot('phones')
  const reply = await fetch(`${origin}/api/pair`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: address.split('=')[1], name: 'iPhone' }),
  })
  assert.equal(reply.status, 200)
  await page.getByText('Connected').waitFor()
  await page.getByText('iPhone').waitFor()
  await shot('phone-connected')
  await page.getByRole('button', { name: 'Remove' }).click()
  await page.getByText('iPhone').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'New code' }).click()
  await page.getByRole('img', { name: 'QR code' }).waitFor()
  await page.getByRole('button', { name: 'Close' }).click()
  await title('Red or blue?')
})

test('the files of a card open from its details, and a page that an agent made reaches nothing of the deck', async () => {
  const work = mkdtempSync(join(tmpdir(), 'yolook-e2e-files-'))
  const visits: string[] = [], port = await freePort(), site = createSite((req, res) => { visits.push(req.url!); res.end('hello') }).listen(port, '127.0.0.1').unref()
  writeFileSync(join(work, 'page.html'), `<!doctype html><title>Mine</title><p id="out"></p><script>
    const out = document.getElementById('out'), say = x => { out.textContent += x + ' ' }
    try { say('store ' + localStorage.length) } catch { say('no-store') }
    let cookie = ''
    try { cookie = document.cookie } catch {} // One browser throws and another gives none.
    say(cookie ? 'cookie ' + cookie : 'no-cookie')
    say(origin)
    fetch(document.baseURI.replace(/\\/api.*/, '') + '/api/deck').then(() => say('deck'), () => say('no-deck')).then(() => setTimeout(() => {
      const away = 'http://127.0.0.1:${port}/'
      for (const go of [() => { top.location = away + 'top' }, () => open(away + 'popup'), () => { new Image().src = away + 'image' }, () => { location.href = away + 'self' }]) try { go() } catch {}
    }, 1500))
  </script>`)
  writeFileSync(join(work, 'red.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'))
  world.host.place = { path: work }
  await open(['a', '- Red: it is loud\n\n![Red](red.png) and page.html\n\nQ: Which one? | Red | Blue'])
  await context.addCookies([{ name: 'bait', value: '1', url: origin }])
  assert.match(await page.evaluate(() => document.cookie), /bait=1/, 'the deck itself reads it')
  await page.getByText('It is loud').first().waitFor()
  await page.locator('.media').click()
  await page.waitForFunction(() => (document.querySelector('.files img') as HTMLImageElement)?.naturalWidth === 1)
  const [opened] = await Promise.all([context.waitForEvent('page'), page.locator('.files a', { hasText: 'page.html' }).click()])
  const frame = opened.frameLocator('iframe')
  await frame.getByText('no-deck').waitFor({ timeout: 8000 })
  assert.equal((await frame.locator('#out').textContent())!.trim(), 'no-store no-cookie null no-deck')
  await opened.waitForTimeout(2500)
  assert.deepEqual([visits, opened.url().startsWith(origin)], [[], true], 'it cannot go anywhere')
  await context.clearCookies({ name: 'bait' })
  site.close()
  rmSync(work, { recursive: true })
})
