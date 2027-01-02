import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, afterEach, beforeEach, test as run } from 'node:test'
import playwright, { type BrowserContext, type Page } from 'playwright'
import { plainTeller, type Teller } from '../src/feed.ts'
import { createApp } from '../src/server.ts'
import { paint, setup } from '../test/helpers.ts'
import activate from '../web/worker.mjs'

// Orca draws its pages with Chromium, and nothing else opens this one.
const test = (name: string, fn: () => Promise<void>) => run(name, { skip: process.env.BROWSER === 'webkit' }, fn)
const web = join(import.meta.dirname, '../web'), folder = realpathSync(mkdtempSync(join(tmpdir(), 'yolook-')))
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
/** What Orca lets a page do. */
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

const browser = await playwright.chromium.launch()
after(async () => { await browser.close(); rmSync(folder, { recursive: true }) })

type Handler = (input: any, call: { panel: string; signal: AbortSignal }) => Promise<any>
let world: ReturnType<typeof setup>, server: Server, origin: string, up: boolean, asked: string[], open: number
let context: BrowserContext, page: Page, settings: Record<string, string>, handlers: Map<string, Handler>, outside: string[], opened: string[], closing: AbortController
let errors: string[], tell: Teller

const worker = (address: string, start = activate) => {
  settings = { address }
  handlers = new Map()
  start({
    settings: { get: async (key: string) => settings[key], set: async (key: string, value: string) => { settings[key] = value } },
    panels: { handle: (name: string, answer: Handler) => handlers.set(name, answer) },
  })
}
const call = (name: string, input?: unknown, signal = new AbortController().signal) => handlers.get(name)!(input, { panel: 'deck', signal })

beforeEach(async () => {
  tell = plainTeller
  world = setup({ feed: { everySeconds: 0, wordsMinutes: 0, tell: news => tell(news) }, undoSeconds: 2 })
  Object.assign(world.host, { folder: () => folder })
  ;[up, asked, open, outside, opened, errors] = [true, [], 0, [], [], []]
  let app: Server
  // As Tailscale does it: the login comes from the proxy.
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (!up) return void req.destroy()
    asked.push(req.url!)
    open++
    res.on('close', () => open--)
    req.headers['tailscale-user-login'] = 'me@example.com'
    app.emit('request', req, res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  origin = `http://localhost:${port}`
  app = createApp({
    config: { origin, port, logins: ['me@example.com'], owner: '', language: 'en', undoSeconds: 2, laterMinutes: 60, stateDir: folder },
    store: world.store, engine: world.engine, token: 'program', web,
  })
  worker(origin)
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  // Nothing but the folder of the plugin is there for the page.
  await context.route('**/*', route => {
    const { host, pathname } = new URL(route.request().url())
    if (host !== 'plugin.test') { outside.push(route.request().url()); return route.abort() }
    try {
      return route.fulfill({ body: readFileSync(join(web, pathname)), headers: { 'content-security-policy': CSP, 'content-type': TYPES[extname(pathname)] ?? 'text/plain' } })
    } catch { return route.fulfill({ status: 404 }) }
  })
  await context.exposeFunction('toWorker', async (name: string, input: unknown) => {
    assert.ok(JSON.stringify(input ?? null).length < 64 << 10, 'Orca takes no more in one message')
    return call(name, input, closing.signal).catch(error => { if (!closing.signal.aborted) throw error })
  })
  await context.exposeFunction('toBrowser', (url: string) => { opened.push(url) })
  // Like the real one, it takes nothing that is undefined.
  await context.addInitScript(`const whole = it => it !== undefined && (Object(it) !== it || Object.values(it).every(whole))
    globalThis.orca = { locale: 'en', plugin: { request: async (name, input) => { if (input !== undefined && !whole(input)) throw Object.assign(new Error('input: Invalid input'), { code: 'invalid_params' }); return toWorker(name, input) } }, shell: { openExternal: url => toBrowser(url) } }`)
})
afterEach(async () => {
  closing?.abort()
  await context.close()
  world.engine.stop()
  server.close()
  server.closeAllConnections()
  assert.deepEqual(errors, [])
  assert.deepEqual(outside, [], 'the page asks nobody else for anything')
})

const say = async (...chats: [string, string][]) => {
  // The newest goes first, and what comes in the same instant has no order.
  for (const [id, text] of chats.toReversed()) { world.host.say(id, text); await world.engine.tick(); await world.engine.feed.idle(); await new Promise(resolve => setTimeout(resolve, 5)) }
  await world.engine.tick()
  await world.engine.feed.idle()
}
/** Opens the page, as Orca does each time that somebody goes to it. */
async function enter() {
  closing = new AbortController()
  page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('https://plugin.test/orca.html')
}
async function leave() {
  closing.abort()
  await page.close()
}
const title = (text: string) => page.locator('#stage h1', { hasText: text }).waitFor().catch(async error => { throw new Error(`"${text}" does not come, and there is: ${await page.locator('#stage').innerText()}`, { cause: error }) })
const shot = async (name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: join(process.env.SHOTS, `orca-page-${name}.png`) }) } }
const until = async (ready: () => unknown, what: string) => {
  for (let i = 0; i < 80; i++) { if (ready()) return; await new Promise(resolve => setTimeout(resolve, 100)) }
  assert.fail(what)
}
const heard = async (text: string) => { await until(() => world.host.sent.length, 'the agent hears it'); assert.equal(world.host.sent.at(-1)!.text, text) }

const COLOUR: [string, string] = ['palette', 'The button works in both themes.\nQ: Red or blue? | *Red | Blue']
const MERGE: [string, string] = ['parser', 'The tests pass.\nQ: Merge the parser? | !Merge #42 | Wait']

test('a key answers, and another one takes it back', async () => {
  await say(COLOUR, MERGE)
  await enter()
  await title('Red or blue?')
  // An icon is there along with its row, and not a moment later.
  assert.ok(await page.evaluate(() => {
    const again = document.querySelector('.item svg')!.cloneNode(true) as SVGSVGElement
    document.querySelector('.item')!.append(again)
    const { width } = again.getBBox()
    again.remove()
    return width > 0
  }))
  await shot('question')
  await page.keyboard.press('2')
  await title('Merge the parser?')
  await page.keyboard.press('z')
  await title('Red or blue?')
  assert.equal(world.host.sent.length, 0)
  await page.keyboard.press('1')
  await title('Merge the parser?')
  await heard('Answer to "Red or blue?": Red')
})

test('the key of what is hard to undo has to be held', async () => {
  await say(MERGE)
  await enter()
  await title('Merge the parser?')
  await page.keyboard.press('1')
  await page.keyboard.down('1')
  await page.waitForTimeout(400)
  await shot('hold')
  await page.keyboard.up('1')
  await page.waitForTimeout(1000)
  await title('Merge the parser?')
  assert.equal(world.engine.view().cards.length, 1, 'half the time is not an answer')
  await page.keyboard.down('1')
  await until(() => !world.engine.view().cards.length, 'it goes')
  await page.keyboard.up('1')
  await heard('Answer to "Merge the parser?": Merge #42')
})

test('two fingers on the trackpad push a lane and change the card, once each time', async () => {
  await say(COLOUR, MERGE, ['name', 'Q: Call it Deck? | Yes | No'])
  await enter()
  await title('Red or blue?')
  const swipe = async (selector: string, x: number, y: number) => {
    await page.locator(selector).first().hover()
    await Promise.all(Array.from({ length: 24 }, () => page.mouse.wheel(x, y)))
    await page.waitForTimeout(250)
  }
  await swipe('#stage .keys', 0, 30)
  await title('Merge the parser?')
  assert.equal(world.engine.view().later.length, 1, 'what the fingers leave going moves nothing else')
  await swipe('#stage .keys', 0, -30)
  await title('Red or blue?')
  await page.locator('.lane').first().hover()
  for (let i = 0; i < 4; i++) await page.mouse.wheel(-120, 0)
  // The fingers go on while the card leaves, and the next one comes all the same.
  await page.waitForTimeout(160)
  const going = (async () => { for (let i = 0; i < 24; i++) { await page.mouse.wheel(-20, 0); await page.waitForTimeout(50) } })()
  await page.locator('#stage h1', { hasText: 'Merge the parser?' }).waitFor({ timeout: 900 })
  await going
  await heard('Answer to "Red or blue?": Red')
})

test('a picture is seen here, and a page of an agent is only a picture of itself', async () => {
  writeFileSync(join(folder, 'dawn.png'), paint(90, 60, [[60, 90, 150], [250, 190, 150], [70, 90, 80]]))
  writeFileSync(join(folder, 'page.html'), `<!doctype html><h1 style="color:red">Drawn</h1><script>globalThis.owned = 1</script><img src="https://outside.test/a.png" onerror="globalThis.owned = 2"><iframe src="https://outside.test/"></iframe><style>@import "https://outside.test/a.css"; body { background: url(https://outside.test/b.png) }</style>`)
  await say(['one', `Here it is.\n\n![The valley](${folder}/dawn.png)`], ['two', `I drew it. <img src=x onerror="globalThis.owned = 3">\n\n::orca-visual{file="page.html" title="Places"}\n\nQ: Where <b>to</b>? | Here | There`])
  await enter()
  await page.locator('.item', { hasText: 'Where <b>to</b>?' }).click()
  await title('Where <b>to</b>?')
  await page.getByText('<img src=x').first().waitFor()
  await shot('asked')
  // It has the screen for itself, right before its question.
  await page.keyboard.press('ArrowUp')
  await page.locator('.still img').waitFor()
  await shot('drawn')
  assert.equal(await page.locator('iframe').count(), 0)
  // As large as the window, and back.
  await page.locator('.still').click()
  await page.locator('dialog img.large').waitFor()
  assert.deepEqual(await page.locator('dialog').evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight]), [1280, 800])
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => (globalThis as any).owned), undefined)
  await page.locator('a.out').click()
  await until(() => opened.length, 'the whole page opens in the browser')
  assert.ok(opened[0]!.startsWith(`${origin}/api/`))
  await page.locator('.item', { hasText: 'The valley' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('#stage img')].some(img => (img as HTMLImageElement).naturalWidth === 90))
  await page.locator('a.thing').click()
  await page.locator('dialog img.large').waitFor()
})

test('each picture has the screen for itself, its question comes last, and it can be answered from either', async () => {
  const sizes = { 'whole.png': [90, 60], 'compact.png': [60, 130], 'tall.png': [200, 60] } as const
  for (const [name, [w, h]] of Object.entries(sizes)) writeFileSync(join(folder, name), paint(w, h, [[60, 90, 150], [250, 190, 150], [70, 90, 80]]))
  await say(['header', `Here they are.\n\n![The page](${folder}/whole.png)\n\n- **Compact:** one row\n- **Tall:** always in sight\n\n![Compact](${folder}/compact.png)\n![Tall](${folder}/tall.png)\n\nQ: Which header? | *Compact | Tall`])
  await enter()
  /** What is on screen: the size of its picture, which is whole, and its lanes. */
  const there = async (name: keyof typeof sizes, lanes: string[]) => {
    await page.waitForFunction(width => (document.querySelector('#stage .thing img') as HTMLImageElement)?.naturalWidth === width, sizes[name][0]).catch(async cause => { throw new Error(`${name} does not come, and there is: ${await page.locator('#stage').innerText()}`, { cause }) })
    await page.waitForTimeout(350)
    const [img, media] = await page.evaluate(() => ['.thing img', '.media'].map(one => { const { x, y, right, bottom } = document.querySelector(`#stage ${one}`)!.getBoundingClientRect(); return { x, y, right, bottom } }))
    assert.ok(img!.x >= media!.x && img!.y >= media!.y && img!.right <= media!.right && img!.bottom <= media!.bottom, `${name} is whole`)
    assert.deepEqual(await page.locator('#stage .lane .label').allInnerTexts(), lanes)
  }
  await title('Here they are')
  await page.keyboard.press('ArrowDown')
  const order = [['whole.png', []], ['compact.png', ['Compact']], ['tall.png', ['Tall']]] as const
  for (const [name, lanes] of order) {
    await there(name, [...lanes])
    await shot(name.replace('.png', ''))
    await page.keyboard.press('ArrowDown')
  }
  await title('Which header?')
  assert.equal(await page.locator('#stage .lane .small').count(), 2)
  assert.equal(await page.locator('#stage .smalls .small').count(), 1, 'the one of no option is over the words')
  await shot('which')
  for (const [name, lanes] of order.toReversed()) { await page.keyboard.press('ArrowUp'); await there(name, [...lanes]) }
  for (const [name, lanes] of order) { await there(name, [...lanes]); await page.keyboard.press('ArrowDown') }
  await title('Which header?')
  // From a small one to it, and on again.
  await page.locator('#stage .smalls button').click()
  await there('whole.png', [])
  await page.keyboard.press('ArrowDown')
  await there('compact.png', ['Compact'])
  await page.keyboard.press('1')
  await page.locator('.end').waitFor()
  await page.keyboard.press('z')
  await title('Which header?')
  await page.keyboard.press('ArrowUp')
  await there('tall.png', ['Tall'])
  await page.keyboard.press('1')
  await heard('Answer to "Which header?": Tall')
})

test('a report is read to its end, and then the next one comes', async () => {
  writeFileSync(join(folder, 'report.md'), `# The report\n\n${'A line of the report that says something.\n\n'.repeat(900)}The very last line.\n`)
  tell = async () => [{ id: 1, title: 'A week in one page', text: '', figure: '', worth: 2, replaces: 0 }]
  await say(['week', `It is written.\n\n[The report](${folder}/report.md)\n\nQ: Send it? | Send | Wait`])
  await enter()
  await title('A week in one page')
  await page.locator('.paper', { hasText: 'The very last line.' }).waitFor()
  await shot('report')
  const body = page.locator('#stage .body')
  await body.hover()
  // While there is more of it, the wheel is for reading.
  for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(200) }
  assert.ok(await body.evaluate(el => el.scrollTop) > 600)
  await body.evaluate(el => { el.scrollTop = el.scrollHeight })
  await page.waitForTimeout(200)
  await page.mouse.wheel(0, 400)
  await title('Send it?')
})

test('a file goes with the answer, in pieces', async () => {
  await say(COLOUR)
  await enter()
  await title('Red or blue?')
  await page.keyboard.press('3')
  // The dark around it does not take the keys away.
  await page.mouse.click(10, 700)
  await page.keyboard.press('Escape')
  await page.locator('.composer').waitFor({ state: 'detached' })
  await page.keyboard.press('3')
  await page.locator('.composer textarea').fill('Like this')
  const bytes = Buffer.from(Array.from({ length: 150_000 }, (_, i) => (i * 7) % 251))
  await page.locator('.composer input[type=file]').setInputFiles({ name: 'sketch.bin', mimeType: 'application/octet-stream', buffer: bytes })
  await page.locator('.composer .one').waitFor()
  await until(() => asked.some(url => url.startsWith('/api/files')), 'it gets there')
  await page.locator('.composer .lane:not(:disabled)').waitFor()
  await page.keyboard.press('Control+Enter')
  await until(() => world.host.sent.length, 'the agent hears it')
  const { text } = world.host.sent[0]!, path = text.match(/\/\S*sketch\.bin/)?.[0]
  assert.match(text, /Like this/)
  assert.ok(path && readFileSync(path).equals(bytes), 'it is the same file')
})

test('a phone connects from the page', async () => {
  await say(COLOUR)
  await enter()
  await page.getByRole('button', { name: 'Connect a phone' }).click()
  await page.getByRole('img', { name: 'QR code' }).waitFor()
  await shot('code')
  const { url } = JSON.parse((await call('api', { path: 'devices', body: {} })).text)
  assert.equal((await fetch(`${origin}/api/pair`, { method: 'POST', body: JSON.stringify({ code: url.split('#pair=')[1], name: 'Test phone' }), headers: { 'content-type': 'application/json' } })).status, 200)
  await page.getByRole('status').filter({ hasText: 'Connected' }).waitFor()
  await page.getByText('Test phone').waitFor()
})

test('who comes back finds the page as it was, with the words that were not sent', async () => {
  await say(COLOUR, MERGE)
  await enter()
  await page.locator('.item', { hasText: 'Merge the parser?' }).click()
  await title('Merge the parser?')
  await leave()
  await enter()
  await title('Merge the parser?')
  await page.keyboard.press('3')
  await page.locator('.composer textarea').fill('Not before Mon')
  await leave()
  await enter()
  assert.equal(await page.locator('.composer textarea').inputValue(), 'Not before Mon')
  await title('Merge the parser?')
  await page.keyboard.press('Control+Enter')
  await heard('Answer to "Merge the parser?": Not before Mon')
  await leave()
  await enter()
  await title('Red or blue?')
  assert.equal(await page.locator('.composer').count(), 0, 'what was sent does not come back')
})

test('news come without asking again and again, and a page that is closed leaves nothing open', async () => {
  await say(COLOUR)
  await enter()
  await title('Red or blue?')
  await page.waitForTimeout(1500)
  const before = asked.length
  await page.waitForTimeout(2500)
  assert.ok(asked.length - before <= 1, `${asked.length - before} requests with nothing new`)
  assert.equal(open, 1)
  await say(MERGE)
  await page.locator('.item', { hasText: 'Merge the parser?' }).waitFor()
  await leave()
  await until(() => !open, 'the request that was waiting is cut')
  const last = asked.length
  await new Promise(resolve => setTimeout(resolve, 1000))
  assert.equal(asked.length, last)
})

test('a server that goes says so, and the page goes on when it is back', async () => {
  up = false
  await enter()
  await page.getByRole('alert').filter({ hasText: 'no answer' }).waitFor()
  await shot('offline')
  up = true
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.locator('.end').waitFor()
  await shot('clear')
  up = false
  server.closeAllConnections()
  await page.locator('.trouble').waitFor()
  up = true
  await say(COLOUR)
  await title('Red or blue?')
  await page.locator('.trouble').waitFor({ state: 'detached' })
})

test('the folder of the page alone asks where the server is, and says how to get one', async () => {
  const alone = join(folder, 'alone')
  cpSync(web, alone, { recursive: true })
  worker('', (await import(pathToFileURL(join(alone, 'worker.mjs')).href)).default)
  await enter()
  const link = page.getByRole('link', { name: 'Install the server' })
  await link.click()
  await until(() => opened.length, 'the browser opens')
  assert.match(opened[0]!, /yolook#install$/)
  await shot('alone')
  await say(COLOUR)
  await page.getByRole('textbox', { name: 'Yolook address' }).fill(origin)
  await page.getByRole('button', { name: 'Connect' }).click()
  await title('Red or blue?')
  assert.equal(await link.count(), 0)
})

test('a narrow window has one column', async () => {
  await say(COLOUR)
  await enter()
  await page.setViewportSize({ width: 480, height: 760 })
  await title('Red or blue?')
  assert.equal(await page.locator('#rail').isVisible(), false)
  const [media, body] = [await page.locator('.media').boundingBox(), await page.locator('.body').boundingBox()]
  assert.ok(media!.y + media!.height <= body!.y + 1)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 480)
  await shot('narrow')
})

run('the worker only reaches the server of its settings, and only what a page needs', async () => {
  const other = createServer((_, res) => { outside.push('reached'); res.end('{}') })
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve))
  const { port } = other.address() as AddressInfo
  for (const path of ['../index.html', '../../etc/passwd', '..%2f..', `/../../../x`]) {
    const { status } = await call('api', { path })
    assert.ok(status >= 400, `${path}: ${status}`)
  }
  for (const path of ['deck', '../deck', `//localhost:${port}/x`, 'cards/a/files/../../../deck', 'posts/a/files/1?raw&x']) assert.deepEqual(await call('file', { path }), { status: 400 })
  // One that sends it somewhere else is not followed.
  const away = createServer((_, res) => res.writeHead(302, { location: `http://localhost:${port}/api/deck` }).end())
  await new Promise<void>(resolve => away.listen(0, '127.0.0.1', resolve))
  worker(`http://localhost:${(away.address() as AddressInfo).port}`)
  assert.deepEqual(await call('api', { path: 'deck' }), {})
  away.close()
  other.close()
})
