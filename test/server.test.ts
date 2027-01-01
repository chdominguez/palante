import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { request } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { promisify } from 'node:util'
import { Givens } from '../src/given.ts'
import { NAME } from '../src/name.ts'
import { createApp } from '../src/server.ts'
import { setup } from './helpers.ts'

const origin = 'https://deck.example.com:8490'
const { store, host, engine } = setup()
const config = { origin, logins: ['Me@example.com'], undoSeconds: 0.05, language: 'en', port: 0, owner: '', laterMinutes: 1, stateDir: mkdtempSync(join(tmpdir(), 'palante-state-')) } as const
let heard = ''
const app = createApp({ config: { ...config, logins: [...config.logins] }, store, engine, token: 'abc123', web: join(import.meta.dirname, '../web'), transcribe: async () => heard })
await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve))
after(() => { engine.stop(); app.close(); rmSync(config.stateDir, { recursive: true }) })

const owner = { host: 'deck.example.com:8490', 'tailscale-user-login': 'me@example.com', origin, 'content-type': 'application/json' }
function call(method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = request({ port: (app.address() as AddressInfo).port, method, path, headers }, async res => {
      let text = ''
      for await (const chunk of res) text += chunk
      let json; try { json = JSON.parse(text) } catch {}
      resolve({ status: res.statusCode!, json })
    }).on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

test('only the owner opens the deck', async () => {
  const status = async (headers: Record<string, string>, method = 'GET', path = '/api/deck') => (await call(method, path, headers, method === 'POST' ? {} : undefined)).status
  assert.equal(await status(owner), 200)
  assert.equal(await status({ host: owner.host }), 403, 'no login')
  assert.equal(await status({ ...owner, 'tailscale-user-login': 'other@example.com' }), 403)
  assert.equal(await status({ ...owner, host: 'evil.example' }), 421, 'rebinding')
  assert.equal(await status({ ...owner, origin: 'https://evil.example' }, 'POST', '/api/cards/x/later'), 403, 'another site')
  assert.equal(await status({ ...owner, 'content-type': 'text/plain' }, 'POST', '/api/cards/x/later'), 415)
  assert.equal(await status({ ...owner }, 'GET', '/../package.json'), 404)
  assert.equal(await status({ ...owner }, 'GET', '/'), 200)
  assert.equal((await call('GET', '/app.webmanifest', owner)).json.name, NAME)
})

test('a program can post a question and read its answer, nothing else', async () => {
  const program = { authorization: 'Bearer abc123', 'content-type': 'application/json' }
  assert.equal((await call('POST', '/api/questions', { ...program, authorization: 'Bearer abc124' }, { question: 'x?' })).status, 401)
  const { json: { id } } = await call('POST', '/api/questions', program, { question: 'Tabs?', options: [{ label: 'Tabs' }] })
  assert.equal((await call('GET', '/api/deck', program)).status, 403)
  assert.equal((await call('POST', `/api/cards/${id}/answer`, program, { option: 0 })).status, 403)
  assert.deepEqual((await call('GET', `/api/questions/${id}`, program)).json, { state: 'open', answer: null })
  await call('POST', `/api/cards/${id}/answer`, owner, { option: 0 })
  await new Promise(resolve => setTimeout(resolve, 90))
  assert.deepEqual((await call('GET', `/api/questions/${id}`, program)).json, { state: 'answered', answer: 'Tabs' })
})

test('the deck does not leak paths or sessions', async () => {
  host.say('leak', 'Q: Ship it? | !Ship | Wait')
  await engine.tick()
  const { json } = await call('GET', '/api/deck', owner)
  for (const card of json.cards) for (const key of ['path', 'session', 'hash', 'text']) assert.ok(!(key in card), key)
})

test('the owner starts agents, a program does not', async () => {
  assert.equal((await call('GET', '/api/deck', owner)).json.canCreate, false)
  Object.assign(host, { repos: async () => [{ id: 'r1', name: 'web' }], create: async () => 'new' })
  const program = { authorization: 'Bearer abc123', 'content-type': 'application/json' }
  assert.equal((await call('GET', '/api/repos', program)).status, 403)
  assert.equal((await call('POST', '/api/launches', program, { repo: 'orca:r1', task: 'Hi' })).status, 403)
  for (const [method, path] of [['GET', '/api/programs'], ['POST', '/api/projects']] as const) assert.equal((await call(method, path, program, method === 'POST' ? { name: 'x' } : undefined)).status, 403)
  assert.equal((await call('POST', '/api/launches', { ...owner, origin: 'https://evil.example' }, { repo: 'orca:r1', task: 'Hi' })).status, 403)
  assert.deepEqual((await call('GET', '/api/repos', owner)).json, { repos: [{ id: 'orca:r1', name: 'web' }], hidden: [], recent: [] })
  assert.equal((await call('POST', '/api/launches', owner, { repo: 'orca:r9', task: 'Hi' })).status, 409)
  const { json } = await call('POST', '/api/launches', owner, { repo: 'orca:r1', task: 'Hi' })
  assert.deepEqual([json.state, json.where, 'agent' in json], ['held', 'web', false])
  assert.deepEqual((await call('GET', '/api/deck', owner)).json.launches.map((l: any) => l.id), [json.id])
  assert.equal((await call('POST', `/api/launches/${json.id}/undo`, owner, {})).json.task, 'Hi')
  assert.deepEqual((await call('GET', '/api/deck', owner)).json.launches, [])
})

test('the record knows the device and what was said, and only the owner reads it', async () => {
  const answer = async (question: string, body: object, headers = {}, said = '') => {
    const { id } = engine.post({ question, options: [{ label: 'Tabs' }, { label: 'Spaces' }] })
    heard = said
    if (said) assert.equal((await call('POST', `/api/hear/${id}`, { ...owner, 'content-type': 'audio/l16' }, 'sound')).status, 200)
    await call('POST', `/api/cards/${id}/answer`, { ...owner, ...headers }, body)
    await new Promise(resolve => setTimeout(resolve, 90))
    const { client, device, how, source } = store.acts(0, Infinity).find(a => a.card === id)!
    return [client, device, how, source]
  }
  assert.deepEqual(await answer('A?', { option: 0 }, { 'user-agent': 'Mozilla/5.0 (Linux; Android 16)' }), ['web', 'Android', 'lane', 'program'])
  assert.deepEqual(await answer('B?', { option: 1 }, {}, 'spaces'), ['web', undefined, 'voice', 'program'])
  assert.deepEqual(await answer('C?', { option: 0 }, {}, 'spaces'), ['web', undefined, 'lane', 'program'], 'another lane than the one that was said')
  assert.deepEqual(await answer('D?', { text: 'Neither of them works here' }), ['web', undefined, 'text', 'program'])
  assert.deepEqual(await answer('E?', { text: 'So neither of them works here' }, {}, 'neither of them works here'), ['web', undefined, 'voice', 'program'])

  const recap = (query: string, headers: Record<string, string> = owner) => call('GET', `/api/recap${query}`, headers)
  const year = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format().slice(0, 4)
  const { json } = await recap('?zone=Asia/Tokyo')
  assert.deepEqual([json.period, json.zone, json.replied], [year, 'Asia/Tokyo', 2])
  assert.equal((await recap('?period=2001-02')).json.decisions, 0)
  assert.deepEqual((await call('GET', '/api/deck', owner)).json.recaps, store.years())
  assert.match(store.years().join(), /^20\d\d$/)
  for (const bad of ['?period=2026-13', '?period=soon', '?zone=Nowhere']) assert.equal((await recap(bad)).status, 400, bad)
  assert.equal((await recap('', { authorization: 'Bearer abc123' })).status, 403)
})

test('the files of a card open for the owner alone, by their number, and a page in an origin of its own', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'palante-serve-')))
  after(() => rmSync(folder, { recursive: true, force: true }))
  mkdirSync(join(folder, 'docs'))
  writeFileSync(join(folder, 'docs/plan.html'), '<h1>Plan</h1>')
  writeFileSync(join(folder, 'film.mp4'), '0123456789')
  const program = { authorization: 'Bearer abc123', 'content-type': 'application/json' }
  const { json: { id } } = await call('POST', '/api/questions', program, { question: 'Like this?', text: 'See docs/plan.html and film.mp4', path: folder })
  const card = (await call('GET', '/api/deck', owner)).json.cards.find((c: any) => c.id === id)
  assert.deepEqual(card.files.map((f: any) => Object.keys(f).sort()), [['at', 'id', 'kind', 'name'], ['at', 'id', 'kind', 'name']])
  const [page, film] = card.files.map((f: any) => `/api/cards/${id}/files/${f.id}`)
  const get = (path: string, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}${path}`, { headers })
  const status = async (path: string, headers: Record<string, string>) => (await call('GET', path, headers)).status
  assert.deepEqual([await status(page, owner), await status(page, program), await status(page, { host: owner.host }), (await get(page)).status], [200, 403, 403, 421])
  assert.deepEqual([await status(`/api/cards/${id}/files/0000`, owner), await status(`/api/cards/${id}/files/..%2f..%2fetc`, owner), await status(`/api/cards/other/files/${card.files[0].id}`, owner)], [404, 404, 404])

  const raw = (path: string, headers = {}) => new Promise<{ status: number; headers: any; body: string }>((resolve, reject) => {
    request({ port: (app.address() as AddressInfo).port, path, headers: { ...owner, ...headers } }, async res => {
      let body = ''
      for await (const chunk of res) body += chunk
      resolve({ status: res.statusCode!, headers: res.headers, body })
    }).on('error', reject).end()
  })
  const html = await raw(page)
  assert.match(html.body, /<iframe sandbox="allow-scripts" srcdoc="<h1>Plan<\/h1>"><\/iframe>$/)
  const code = await raw(`${page}?raw`)
  assert.deepEqual([code.body, code.headers['content-type']], ['<h1>Plan</h1>', 'text/plain; charset=utf-8'])
  assert.match(html.headers['content-security-policy'], /^sandbox allow-scripts; default-src 'none'/)
  assert.doesNotMatch(html.headers['content-security-policy'], /allow-same-origin|connect-src/)
  const piece = await raw(film, { range: 'bytes=2-4' })
  assert.deepEqual([piece.status, piece.body, piece.headers['content-range']], [206, '234', 'bytes 2-4/10'])
  assert.equal((await raw(film, { range: 'bytes=99-' })).status, 200)
})

test('a program closes the cards that programs posted, and only while they are open', async () => {
  const program = { authorization: 'Bearer abc123', 'content-type': 'application/json' }
  const post = () => engine.post({ question: 'Which region?', options: [{ label: 'Frankfurt' }, { label: 'Paris' }], recommended: 1 }).id
  const close = (id: string, body: object = {}, headers: Record<string, string> = program) => call('POST', `/api/questions/${id}/close`, headers, body)
  const inDeck = async (id: string) => { const { cards, later } = (await call('GET', '/api/deck', owner)).json; return [...cards, ...later].some(c => c.id === id) }
  const acts = (id: string) => store.acts(0, Infinity).filter(a => a.card === id).map(a => [a.kind, a.answer, a.choice, a.source])

  const gone = post()
  assert.ok(await inDeck(gone))
  assert.equal((await close(gone, {}, { ...program, authorization: 'Bearer abc124' })).status, 401)
  assert.equal((await close(gone, {}, { ...owner, origin: 'https://evil.example' })).status, 403)
  assert.deepEqual((await close(gone)).json, { state: 'gone' })
  assert.equal(await inDeck(gone), false)
  assert.deepEqual(acts(gone), [], 'nobody decided anything')
  assert.deepEqual((await call('GET', `/api/questions/${gone}`, program)).json, { state: 'gone', answer: null })

  const told = post(), own = post(), vague = post()
  assert.deepEqual((await close(told, { answer: ' Paris ' })).json, { state: 'answered' })
  await close(own, { answer: 'Both of them' })
  await close(vague, { answer: 'What you recommended' })
  assert.equal(await inDeck(told), false)
  assert.deepEqual([told, own, vague].flatMap(acts), [['accept', 'Paris', 1, 'program'], ['reply', 'Both of them', -1, 'program'], ['reply', 'What you recommended', -1, 'program']])
  assert.deepEqual((await call('GET', `/api/questions/${told}`, program)).json, { state: 'answered', answer: 'Paris' })

  const open = post(), later = post(), held = post()
  for (const answer of ['', '  ', null, 1]) assert.deepEqual(await close(open, { answer }), { status: 409, json: { error: 'Empty answer' } })
  engine.later(later)
  await close(later)
  assert.equal((await call('POST', `/api/cards/${later}/back`, owner, {})).status, 409, 'and no other card comes back for it')
  await call('POST', `/api/cards/${held}/answer`, owner, { option: 0 })
  for (const id of [gone, told, held]) assert.deepEqual(await close(id, { answer: 'Paris' }), { status: 409, json: { error: 'This card is no longer open' } })
  assert.ok(await inDeck(open))
  assert.equal((await close('none')).status, 404)
  host.say('agent', 'Q: Ship this one? | Ship | Wait')
  await engine.tick()
  const agents = engine.view().cards.find(c => c.question === 'Ship this one?')!
  assert.deepEqual(await close(agents.id), { status: 409, json: { error: 'Only a card that a program posted can be closed' } })
  assert.ok(await inDeck(agents.id))
  await close(open)
})

test('palante close, and palante ask that stops waiting', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'palante-cli-')), path = join(folder, 'config.json')
  after(() => rmSync(folder, { recursive: true, force: true }))
  writeFileSync(path, JSON.stringify({ origin, logins: ['me@example.com'], port: (app.address() as AddressInfo).port, stateDir: folder }))
  writeFileSync(join(folder, 'inbox-token'), 'abc123')
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), ...args], { env: { ...process.env, PALANTE_CONFIG: path } })
  const id = (await run('ask', 'Which cloud?', '--option', 'One', '--no-wait')).stdout.trim()
  await run('close', id, '--answer', 'The other one')
  assert.deepEqual([store.get(id)!.state, store.get(id)!.answer], ['answered', 'The other one'])
  await assert.rejects(run('close', id), { code: 1, stderr: 'This card is no longer open\n' })
  await assert.rejects(run('close'), { code: 1 })

  const waiting = run('ask', 'Still there?')
  let card
  while (!(card = engine.view().cards.find(c => c.question === 'Still there?'))) await new Promise(resolve => setTimeout(resolve, 50))
  await run('close', card.id)
  await assert.rejects(waiting, { code: 1, stderr: 'Closed without an answer\n' })
})

test('a file goes up once and its path goes to the agent with the words, never to the browser', async () => {
  const send = (name: string, text: string, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    // One promises more than it sends: no other call may follow on its connection.
    request({ agent: false, port: (app.address() as AddressInfo).port, method: 'POST', path: `/api/files?name=${encodeURIComponent(name)}`, headers: { ...owner, 'content-type': 'application/octet-stream', ...headers } }, async res => {
      let all = ''
      for await (const chunk of res) all += chunk
      resolve({ status: res.statusCode!, json: JSON.parse(all) })
    }).on('error', reject).end(text)
  })
  assert.equal((await send('a.png', 'x', { authorization: 'Bearer abc123' })).status, 403, 'not for programs')
  assert.equal((await send('a.png', 'x', { origin: 'https://evil.example' })).status, 403)
  assert.equal((await send('a.png', '')).status, 400)
  const { json: file } = await send('../../.ssh/Screen\nshot 1.png', 'pixels')
  assert.deepEqual(file, { id: file.id, name: 'ssh-Screen-shot-1.png' })
  for (const [name, kept] of [['🙂.png', 'file.png'], ['🙂.🙂.png', 'file.png'], ['🙂', 'file'], ['.notes', 'notes'], ['हिन्दी रिपोर्ट.pdf', 'हिन्दी-रिपोर्ट.pdf'], ['รูปที่ ๑.jpg', 'รูปที่-๑.jpg']] as const) assert.equal((await send(name, 'x')).json.name, kept.normalize('NFC'))
  const path = join(config.stateDir, 'given', file.id, file.name)
  assert.equal(readFileSync(path, 'utf8'), 'pixels')
  assert.equal(statSync(path).mode & 0o077, 0, 'nobody else reads it')

  const ask = async (id: string) => {
    host.say(id, 'Q: Which one? | This | That')
    await engine.tick()
    return engine.view().cards.find(c => c.session === id)!.id
  }
  const words = `Like this\n\nAttached files:\n- ${path}`
  const card = await ask('given')
  for (const files of [[{ id: '../inbox-token' }], [{ id: '0'.repeat(36) }], [null], 'x']) assert.equal((await call('POST', `/api/cards/${card}/answer`, owner, { text: 'x', files })).status, 400)
  const { json: held } = await call('POST', `/api/cards/${card}/answer`, owner, { text: 'Like this', files: [file] })
  assert.ok(!JSON.stringify(held).includes(config.stateDir))
  await new Promise(resolve => setTimeout(resolve, 90))
  assert.equal(host.sent.at(-1)!.text, `Answer to "Which one?": ${words}`)
  assert.equal((await call('POST', `/api/cards/${await ask('asked')}/ask`, owner, { text: 'Like this', files: [file] })).status, 200)
  assert.ok(host.sent.at(-1)!.text.includes(words))

  // A question that a script asked gets it too.
  const { id } = engine.post({ question: 'Logo?' })
  await call('POST', `/api/cards/${id}/answer`, owner, { text: 'Like this', files: [file] })
  await new Promise(resolve => setTimeout(resolve, 90))
  assert.equal((await call('GET', `/api/questions/${id}`, { authorization: 'Bearer abc123' })).json.answer, words)

  const started: unknown[] = []
  Object.assign(host, { create: async (...args: unknown[]) => { started.push(args); return 'new' } })
  const { json: launch } = await call('POST', '/api/launches', owner, { repo: 'orca:r1', task: 'Like this', files: [file] })
  assert.deepEqual(launch.files, [file])
  await new Promise(resolve => setTimeout(resolve, 90))
  assert.deepEqual(started, [['r1', words, { name: 'Like this' }]], 'the workspace is named after the task alone')

  assert.equal((await call('GET', '/api/deck', owner)).json.attachMB, 100)
  assert.equal((await send('film.mov', 'x'.repeat(1 << 20), { 'content-length': String(100 * 2 ** 20 + 1) }).catch(error => ({ status: error.code }))).status, 413)
  // The connection stays while the rest is on its way, or the answer can get lost.
  const late = connect((app.address() as AddressInfo).port, '127.0.0.1'), events: string[] = []
  late.on('data', data => events.push(String(data).slice(9, 12))).on('end', () => events.push('end')).on('error', (error: NodeJS.ErrnoException) => events.push(error.code!))
  late.write(`POST /api/files?name=film.mov HTTP/1.1\r\n${Object.entries({ ...owner, 'content-type': 'application/octet-stream', connection: 'close', 'content-length': 2 ** 30 }).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`)
  for (let i = 0; i < 10; i++) { late.write(Buffer.alloc(1 << 16)); await new Promise(resolve => setTimeout(resolve, 20)) }
  late.destroy()
  assert.deepEqual(events, ['413'])

  // Old ones go by themselves.
  const age = (days: number) => utimesSync(join(config.stateDir, 'given', file.id), 0, Date.now() / 1000 - days * 86_400)
  age(3)
  new Givens(config.stateDir)
  assert.ok(existsSync(path))
  new Givens(config.stateDir, { attachDays: 2 })
  assert.ok(!existsSync(path))
})

test('the size of a file is up to the config, and what does not arrive whole leaves nothing', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'palante-given-')), left = () => readdirSync(join(stateDir, 'given'), { recursive: true })
  const small = createApp({ config: { ...config, logins: [...config.logins], stateDir, limits: { attachMB: 1 } }, store, engine, token: 'abc123', web: join(import.meta.dirname, '../web') })
  await new Promise<void>(resolve => small.listen(0, '127.0.0.1', resolve))
  const send = (size: number, cut = false) => new Promise<number>(resolve => {
    const req = request({ port: (small.address() as AddressInfo).port, method: 'POST', path: '/api/files?name=a.bin', headers: { ...owner, 'content-type': 'application/octet-stream' } }, res => { res.resume(); resolve(res.statusCode!) }).on('error', () => resolve(0))
    // Without its length, as it is only known at the end.
    req.write(Buffer.alloc(size))
    cut ? setTimeout(() => req.destroy(), 100) : req.end()
  })
  const gone = async () => { for (let i = 0; left().length && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 20)); return !left().length }
  try {
    assert.notEqual(await send(2 ** 20 + 1), 200)
    assert.ok(await gone())
    assert.equal(await send(2 ** 19, true), 0)
    assert.ok(await gone())
    assert.equal(await send(2 ** 20), 200)
    assert.equal(left().length, 2, 'its folder and the file')
  } finally { small.close(); rmSync(stateDir, { recursive: true }) }
})

test('the feed goes with the deck for who asks for it, without paths, and keeps what was seen', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'palante-server-feed-')))
  after(() => rmSync(folder, { recursive: true, force: true }))
  writeFileSync(join(folder, 'hill.png'), 'a hill')
  const place = host.place
  host.place = { path: folder }
  host.say('walk', 'The walk is drawn.\n\n![The hill](hill.png)')
  await engine.tick()
  await engine.feed.idle()
  host.place = place
  assert.equal((await call('GET', '/api/deck', owner)).json.feed, undefined, 'an app from before gets what it knows')
  const { json } = await call('GET', '/api/deck?feed', owner)
  const post = json.posts.find((p: any) => p.title === 'The hill')
  assert.ok(json.feed.items.some((i: any) => i.post === post.id))
  assert.deepEqual([post.seen, post.agent, post.file.kind, 'path' in post.file, 'session' in post], [false, 'walk', 'image', false, false])
  assert.equal((await call('GET', `/api/posts/${post.id}/files/${post.file.id}`, owner)).status, 200)
  assert.equal((await call('GET', `/api/posts/${post.id}/files/other`, owner)).status, 404)
  assert.equal((await call('GET', `/api/posts/${post.id}/files/${post.file.id}`, { authorization: 'Bearer abc123' })).status, 403, 'not for programs')
  assert.equal((await call('POST', '/api/seen', owner, { posts: [post.id, 'none', 7] })).status, 200)
  assert.equal((await call('POST', '/api/seen', owner, {})).status, 400)
  const now = (await call('GET', '/api/deck?feed', owner)).json
  assert.deepEqual([now.feed.items.some((i: any) => i.post === post.id), now.feed.seen.includes(post.id)], [false, true])
})
