import { createHash, timingSafeEqual } from 'node:crypto'
import { closeSync, createReadStream, readFileSync, readdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join } from 'node:path'
import type { Card } from './cards.ts'
import { isLocal, type Config } from './config.ts'
import { clean, Devices } from './devices.ts'
import { placeOf } from './push.ts'
import { Conflict, type Engine } from './engine.ts'
import type { Post } from './feed.ts'
import { openInside, openNamed, whole, type Named } from './files.ts'
import { Givens, Missing, withFiles } from './given.ts'
import { placeId, type Launch } from './launch.ts'
import { NAME } from './name.ts'
import { Now } from './now.ts'
import { readPull, type Pull } from './pull.ts'
import { path as draw, qr } from './qr.ts'
import { totals, type By } from './record.ts'
import type { SignIn } from './signin.ts'
import type { Store } from './store.ts'
import { hear, repoIn, type Heard, type Transcriber } from './voice.ts'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
}
/** What a proxy says of whoever it brings. */
const PROXY = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'via']
const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

/** A page that an agent made runs in an origin of its own, with no session, and takes only libraries and fonts from outside. It goes in a frame, which cannot be led to another place: a page alone in its tab could. */
const LIBRARIES = 'https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://esm.sh'
const ISOLATED = `sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' ${LIBRARIES}; style-src 'unsafe-inline' ${LIBRARIES} https://fonts.googleapis.com; font-src data: ${LIBRARIES} https://fonts.gstatic.com; img-src data: blob:; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
const framed = (html: string) => Buffer.from(`<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}iframe{display:block;border:0;width:100%;height:100dvh}</style><iframe sandbox="allow-scripts" srcdoc="${html.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"></iframe>`)

/** The client is a closed list of files read at start, so no request can reach another path. */
function loadFiles(root: string) {
  const files = new Map<string, { type: string; body: Buffer; etag: string }>()
  for (const entry of readdirSync(root, { recursive: true }) as string[]) {
    const type = TYPES[extname(entry)]
    if (!type) continue
    const file = readFileSync(join(root, entry))
    const body = /\.(html|webmanifest)$/.test(entry) ? Buffer.from(file.toString('utf8').replaceAll('{name}', NAME)) : file
    files.set(`/${entry}`, { type, body, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"` })
  }
  files.set('/', files.get('/index.html')!)
  return files
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function* read(req: IncomingMessage, type: string, max: number): AsyncGenerator<Buffer> {
  if (!req.headers['content-type']?.startsWith(type)) throw new HttpError(415, `Send ${type}`)
  // Refused before it is read, the answer arrives: cut in the middle, the connection would go with it.
  if (Number(req.headers['content-length']) > max) throw new HttpError(413, 'Too large')
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > max) throw new HttpError(413, 'Too large')
    yield chunk
  }
}
const readBytes = async (req: IncomingMessage, type: string, max: number) => Buffer.concat(await Array.fromAsync(read(req, type, max)))

async function readBody(req: IncomingMessage): Promise<any> {
  const text = (await readBytes(req, 'application/json', 128 << 10)).toString('utf8')
  try {
    const body = JSON.parse(text || '{}')
    if (body && typeof body === 'object') return body
  } catch {}
  throw new HttpError(400, 'Bad JSON')
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** What the browser needs. The message goes with the details, and paths and hashes stay here. */
const publicCard = ({ origin, hash, path, text, session, source, pending, choice, replies, by, permission, rules, files, given, ...card }: Card) => ({
  ...card, notice: placeOf({ id: card.id, session }), files: files?.map(({ path, root, inside, ...file }) => file), canAsk: !!session && !card.picker && !pending,
  // An app from before there were steps takes it for one that is answered elsewhere.
  picker: card.picker || !!card.steps,
})

/** The app tells agents apart by `by`, and asks again for a file when its `v` is another. */
const publicPost = ({ id, session, agent, repo, at, batch, title, text, figure, worth, file, shot, stamp, again, seenAt }: Post) => ({
  id, by: createHash('sha256').update(session).digest('hex').slice(0, 12), agent, repo, at, batch, title, text, figure, worth, again, seen: seenAt > 0,
  ...(file && { file: { id: file.id, name: file.name, kind: file.kind, at: file.at }, shot, v: stamp }),
})

const publicLaunch = ({ id, where, task, state, releaseAt, branch, error, unsure, resume, source, repo, folder, choice, files }: Launch) =>
  ({ id, where, task, files: files?.map(({ id, name }) => ({ id, name })), state, releaseAt, branch, error, repo: folder ? placeId(folder) : `${source}:${repo}`, ...choice, unsure, canRetry: state === 'failed' && (!unsure || !!resume) })

export interface Deps {
  config: Config; store: Store; engine: Engine; token: string; web: string
  pull?: (path: string, number: number) => Promise<Pull>
  transcribe?: Transcriber
  signIn?: SignIn
  /** How long a deck without news is waited for. An app waits a little more before it takes the server for gone. */
  patience?: number
}

export function createApp({ config, store, engine, token, web, pull = readPull, transcribe, signIn, patience = 25_000 }: Deps): Server {
  const files = loadFiles(web)
  const host = new URL(config.origin).host
  const logins = new Set(config.logins.map(l => l.toLowerCase()))
  const devices = new Devices(store, config.origin, config.logins)
  const now = new Now(engine, config.work)
  const givens = new Givens(config.stateDir, config.limits)
  const pulls = new Map<string, { at: number; pull: Promise<Pull | null> }>()

  const pullOf = (card: Card) => {
    if (!card.pr || !card.path) return null
    const key = `${card.path}#${card.pr}`
    const cached = pulls.get(key)
    if (cached && Date.now() - cached.at < 60_000) return cached.pull
    const request = pull(card.path, card.pr).catch(error => (console.error('pull request:', error.message), null))
    if (pulls.size > 50) pulls.clear()
    pulls.set(key, { at: Date.now(), pull: request })
    return request
  }

  /** What was heard over each card. Clients send the words or the lane and not that they were said, so it is told here, also for old ones. */
  const said = new Map<string, (Heard & { text: string; at: number })[]>()
  function how(id: string, action: string, body: any): By['how'] {
    const typed = [body.text, ...(Array.isArray(body.replies) ? body.replies.map((r: any) => r?.text) : [])].filter(t => typeof t === 'string' && t)
    const voice = said.get(id)?.some(h => Date.now() - h.at < 600_000 && h.text && typed.some(t => t.includes(h.text))
      || Date.now() - h.at < 15_000 && (h.do === 'answer' ? action === 'answer' && h.option === body.option : h.do === action))
    said.delete(id)
    return voice ? 'voice' : typed.length ? 'text' : 'lane'
  }

  /** A page that points its own name at this address would carry its own host. */
  function checkHost(req: IncomingMessage) {
    if (req.headers.host !== host) throw new HttpError(421, 'Wrong host')
  }

  /**
   * Programs hold a token and can only post questions and close them. People sign in, or come through Tailscale, which sets the login header.
   * A phone with the app holds a token of its own, and is judged by it alone: once removed, no header lets it in.
   */
  function identify(req: IncomingMessage): { who: 'program' | 'owner' | 'device'; login?: string; device?: string; name?: string } {
    const bearer = req.headers.authorization?.match(/^Bearer (\w+)$/)?.[1]
    if (bearer) {
      if (same(bearer, token)) return { who: 'program' }
      throw new HttpError(401, 'Bad token')
    }
    checkHost(req)
    const device = req.headers.authorization === undefined ? undefined : devices.find(req.headers.authorization.replace(/^Device /, ''))
    if (device === null) throw new HttpError(401, 'Sign in')
    let login = ''
    if (!device && signIn) {
      login = signIn.signedIn(req.headers.cookie)
      if (!login) throw new HttpError(401, 'Sign in')
    } else if (!device) {
      login = String(req.headers['tailscale-user-login'] ?? '').toLowerCase()
      // At localhost there is nobody to ask who comes: it is somebody at this computer, unless a proxy brought them.
      const here = !login && isLocal(config.origin) && !PROXY.some(name => req.headers[name])
      if (!here && !logins.has(login)) throw new HttpError(403, 'Not allowed')
    }
    if (req.method !== 'GET' && req.headers.origin !== config.origin) throw new HttpError(403, 'Wrong origin')
    return device ? { who: 'device', device: device.id, name: device.name } : { who: 'owner', login }
  }

  function look(who: string, feed: boolean) {
    const { cards, later, done, ...rest } = engine.view()
    // The deck does not wait for the machines: the next look has them.
    void now.look()
    const { posts, ...order } = feed ? engine.feed.view(cards) : { posts: [] }
    const deck = {
      ...rest, ...(feed && { feed: order, posts: posts.map(publicPost) }), cards: cards.map(publicCard), later: later.map(publicCard),
      done: done.map(c => ({ id: c.id, answer: c.answer, title: c.title })),
      working: now.view().rows.length,
      launches: engine.launches.view().map(publicLaunch), canCreate: engine.launches.possible, attachMB: givens.maxMB, recaps: store.years(),
      undoSeconds: config.undoSeconds, voice: !!transcribe, signOut: !!signIn || who === 'device', push: !!config.push,
    }
    return { ...deck, tag: createHash('sha256').update(JSON.stringify(deck)).digest('base64url').slice(0, 16) }
  }

  /** At once, or, for who says which one it has, when there is another. Null when there was none for a while. */
  async function deck(who: string, query: URLSearchParams, req: IncomingMessage) {
    const after = query.get('after'), feed = query.has('feed')
    for (const until = Date.now() + patience; ;) {
      // A phone that is removed meanwhile hears nothing more.
      identify(req)
      const { version } = store, at = Date.now(), now = look(who, feed)
      if (now.tag !== after) return now
      // What goes by the clock, and not by a change, is seen every few seconds.
      while (store.version === version && Date.now() - at < 4000) {
        if (Date.now() >= until || req.socket.destroyed) return null
        await new Promise(resolve => setTimeout(resolve, 250))
      }
    }
  }

  const find = (id: string) => engine.find(id) ?? (() => { throw new HttpError(404, 'No such card') })()

  async function api(req: IncomingMessage, path: string): Promise<unknown> {
    const [, , group, id = '', action = ''] = path.split('/')
    const route = `${req.method} ${group}${id && '/:id'}${action && `/${action}`}`
    if (route === 'POST pair') {
      // Nobody yet: the code is what opens.
      checkHost(req)
      const { code, name } = await readBody(req)
      const token = devices.redeem(code, name)
      if (!token) throw new HttpError(410, 'Code expired')
      return { token }
    }
    const { who, login, device, name } = identify(req)

    if (route === 'POST questions') return { id: engine.post(await readBody(req)).id }
    if (route === 'POST questions/:id/close') {
      const { answer } = await readBody(req)
      if (!store.get(id)) throw new HttpError(404, 'No such card')
      return { state: engine.close(id, answer).state }
    }
    if (route === 'GET questions/:id') {
      // Only what programs post: finished workspaces are for the owner.
      const card = store.get(id)
      if (!card) throw new HttpError(404, 'No such card')
      if (card.session) throw new HttpError(404, 'No such card')
      return { state: card.state, answer: card.state === 'answered' ? withFiles(card.answer, card.given, config.language) : null }
    }
    if (who === 'program') throw new HttpError(403, 'Not allowed')

    if (route === 'GET deck') return deck(who, new URL(req.url!, config.origin).searchParams, req)
    if (route === 'POST seen') {
      const { posts } = await readBody(req)
      if (!Array.isArray(posts) || posts.length > 200) throw new HttpError(400, 'Send the posts')
      engine.feed.see(posts)
      return {}
    }
    // The address of a phone at Apple, or none when it wants no notices.
    if (route === 'POST push') {
      const { token, name: called, why } = await readBody(req)
      if (!config.push) throw new HttpError(404, 'No notices')
      if (token !== null && !/^[0-9a-f]{64,400}$/i.test(token)) throw new HttpError(400, 'Bad address')
      const phone = name ?? (clean(called) || 'A phone')
      // It wants them and cannot have them: what it had stays.
      if (token === null && why) {
        console.error(`push: ${phone} gets no address from Apple: ${clean(why, 200)}`)
        return {}
      }
      if (device) devices.setPush(device, token ?? undefined)
      else if (!devices.setOpenPush(login ?? '', token ?? undefined, called)) {
        console.error(`push: ${phone} asks for notices without a token of its own, and a phone was removed before. Connect it with a code to let it`)
        throw new HttpError(403, 'Connect it with a code')
      }
      return {}
    }
    if (route === 'GET cards/:id/detail') {
      const card = find(id)
      return { text: card.text, pull: await pullOf(card) }
    }

    if (route === 'GET now') {
      await now.look()
      return now.view()
    }
    if (route === 'GET now/:id') return { text: await engine.said(id), pull: null }

    if (route === 'POST hear' || route === 'POST hear/:id') {
      if (!transcribe) throw new HttpError(404, 'No transcriber')
      const card = id ? find(id) : undefined
      const sound = await readBytes(req, 'audio/l16', 1 << 20)
      // While a phrase is still being said, only its words so far are wanted.
      if (req.url!.endsWith('?partial')) return { text: await transcribe(sound) }
      // Words for a new agent: nothing in them is a command.
      if (req.url!.endsWith('?task')) {
        const text = await transcribe(sound)
        return { text, repo: repoIn(text, await engine.launches.repos().then(r => [...r.repos, ...r.hidden], () => [])) }
      }
      const heard = await hear(sound, transcribe, config.language, card?.options, card?.recommended)
      if (card) {
        if (said.size > 50) said.clear()
        said.set(id, [...said.get(id) ?? [], { ...heard, text: heard.text.trim(), at: Date.now() }])
      }
      return heard
    }

    // It goes to no agent yet: the words it is for name it.
    if (route === 'POST files') {
      const sent = new URL(req.url!, config.origin).searchParams.get('name') ?? ''
      const { id, name } = await givens.add(sent, read(req, 'application/octet-stream', givens.maxMB * 2 ** 20))
      return { id, name }
    }

    if (route === 'GET repos') return { ...await engine.launches.repos(), folders: await engine.launches.folders(), clones: engine.launches.cloning }
    if (route === 'GET programs') return engine.launches.programs.list()
    // Only looks: the folder is made when the agent starts.
    if (route === 'POST projects') return engine.launches.find((await readBody(req)).name)
    // It goes on by itself, and whoever asked comes back to see how far it is.
    if (route === 'POST clones') return engine.launches.clone((await readBody(req)).url)
    if (route === 'GET clones/:id') return engine.launches.clones.find(id) ?? (() => { throw new HttpError(404, 'No such clone') })()
    if (route === 'POST clones/:id/cancel') {
      await engine.launches.clones.cancel(id)
      return {}
    }
    if (route === 'POST launches') {
      const { repo, task, files, ...choice } = await readBody(req)
      return publicLaunch(await engine.launches.add(repo, task, choice, givens.find(files)))
    }
    if (route === 'POST launches/:id/undo') return publicLaunch(engine.launches.undo(id))
    if (route === 'POST launches/:id/retry') return publicLaunch(engine.launches.retry(id))

    if (route === 'GET recap') {
      const query = new URL(req.url!, config.origin).searchParams
      const zone = query.get('zone') || Intl.DateTimeFormat().resolvedOptions().timeZone
      let today
      try { today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format() } catch { throw new HttpError(400, 'No such zone') }
      const period = query.get('period') || today.slice(0, 4), start = /^\d{4}(-\d{2})?$/.test(period) ? Date.parse(period) : NaN
      if (Number.isNaN(start)) throw new HttpError(400, 'A period is a year or a month, like 2026 or 2026-12')
      // A day more at each end: no clock is further from this one.
      return totals(store.acts(start - 86_400_000, start + (period.length > 4 ? 32 : 367) * 86_400_000), period, zone)
    }

    if (route === 'POST signout') {
      if (device) devices.remove(device, true)
      else signIn?.end(req.headers.cookie)
      return {}
    }

    if (group === 'devices') {
      // A phone cannot let others in, or it would outlive its own removal.
      if (who !== 'owner') throw new HttpError(403, 'Not allowed')
      if (route === 'GET devices') return devices.list().map(({ login, push, ...rest }) => rest)
      if (route === 'POST devices') {
        const offer = devices.offer(login), code = qr(offer.url)
        return { ...offer, size: code.length, path: draw(code) }
      }
      if (route === 'POST devices/:id/remove' && devices.remove(id)) return {}
      throw new HttpError(404, 'Not found')
    }

    if (req.method !== 'POST' || group !== 'cards' || !id) throw new HttpError(404, 'Not found')
    const body = await readBody(req), files = givens.find(body.files)
    const by: By = {
      client: device ? 'app' : 'web', how: how(id, action, body),
      device: name ?? ['iPhone', 'iPad', 'Android', 'Macintosh', 'Windows', 'Linux'].find(x => req.headers['user-agent']?.includes(x)),
    }
    switch (action) {
      case 'answer': return publicCard(engine.answer(id, { option: body.option, text: body.text, files, replies: Array.isArray(body.replies) ? body.replies.map((r: any) => ({ ...r, files: givens.find(r?.files) })) : undefined }, by))
      case 'ask': return publicCard(await engine.ask(id, body.text, body.option, by, files))
      case 'undo': return publicCard(engine.undo(id))
      case 'later': return publicCard(engine.later(id, by))
      case 'back': return publicCard(engine.back(id, by))
    }
    throw new HttpError(404, 'Not found')
  }

  /** A file goes by its number on the card, so no request can name a path. */
  function sendFile(req: IncomingMessage, res: ServerResponse, files: Named[] | undefined, id: string, raw: boolean) {
    const named = files?.find(f => f.id === id), held = named?.inside ? openInside(named) : null, file = named && !named.inside ? openNamed(named) : null
    if (!named) throw new HttpError(404, 'No such file')
    const headers = {
      ...HEADERS, 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin',
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(named.name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}`,
    }
    const page = (html: string) => {
      // The app asks for it raw and has a cage of its own. A browser would only show its code.
      const [type, body] = raw ? ['text/plain; charset=utf-8', Buffer.from(html)] : ['text/html; charset=utf-8', framed(html)]
      res.writeHead(200, { ...headers, 'content-security-policy': ISOLATED, 'content-type': type, 'content-length': body.length }).end(body)
    }
    if (held) return named.kind === 'html' ? page(held.data.toString('utf8')) : void res.writeHead(200, { ...headers, 'content-type': held.type, 'content-length': held.data.length }).end(held.data)
    if (!file) throw new HttpError(404, 'No such file')
    if (file.kind === 'html') {
      const html = readFileSync(file.fd, 'utf8')
      closeSync(file.fd)
      return page(whole(html, named))
    }
    // Players ask for a video in pieces.
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/), start = Number(range?.[1] ?? 0), end = Math.min(Number(range?.[2] || Infinity), file.size - 1)
    const piece = !!range && start <= end
    res.writeHead(piece ? 206 : 200, {
      ...headers, 'content-type': file.type,
      'accept-ranges': 'bytes', 'content-length': piece ? end - start + 1 : file.size, ...(piece && { 'content-range': `bytes ${start}-${end}/${file.size}` }),
    })
    const stream = createReadStream('', { fd: file.fd, start: piece ? start : 0, end }).on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  }

  /** The way in: a list of providers, a trip to one of them and the way back. */
  async function auth(req: IncomingMessage, res: ServerResponse, url: URL, signIn: SignIn) {
    const [, , name = '', back, ...rest] = url.pathname.split('/')
    if (req.method === 'POST' && name === 'app' && back === undefined) {
      const { code, verifier, name: device } = await readBody(req)
      const login = signIn.redeem(code, verifier)
      if (!login) throw new HttpError(401, 'Sign in')
      return void res.writeHead(200, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ token: devices.add(device, login) }))
    }
    if (req.method !== 'GET' || rest.length) throw new HttpError(404, 'Not found')
    if (!name) return void res.writeHead(200, { ...HEADERS, 'content-type': 'application/json' }).end(JSON.stringify(signIn.names))
    const next = back === 'callback' ? await signIn.finish(name, url.searchParams, req.headers.cookie)
      : back === undefined ? signIn.start(name, url.searchParams.get('app') ?? '') : null
    if (!next) throw new HttpError(404, 'Not found')
    res.writeHead(302, { ...HEADERS, location: next.location, 'cache-control': 'no-store', ...(next.cookie && { 'set-cookie': next.cookie }) }).end()
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let path = url.pathname
    const file = req.method === 'GET' && path.match(/^\/api\/(cards|posts)\/([^/]+)\/files\/(\w+)$/)
    if (file) {
      if (identify(req).who === 'program') throw new HttpError(403, 'Not allowed')
      const [, group, id, number] = file as unknown as string[], post = group === 'posts' ? engine.feed.find(id!)?.file : undefined
      return sendFile(req, res, group === 'posts' ? post && [post] : find(id!).files, number!, url.searchParams.has('raw'))
    }
    if (path.startsWith('/api/')) {
      const found = await api(req, path)
      if (found === null) return void res.writeHead(304, { ...HEADERS, 'cache-control': 'no-store' }).end()
      const body = JSON.stringify(found)
      res.writeHead(200, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body)
      return
    }
    if (signIn) {
      // The client is public code. Only the page that starts it needs a session.
      checkHost(req)
      if (path === '/auth' || path.startsWith('/auth/')) return auth(req, res, url, signIn)
      if ((path === '/' || path === '/index.html') && !signIn.signedIn(req.headers.cookie)) path = '/signin.html'
    } else identify(req)
    const page = files.get(path)
    if (!page || req.method !== 'GET') throw new HttpError(404, 'Not found')
    const headers = { ...HEADERS, 'content-type': page.type, etag: page.etag, 'cache-control': 'no-cache' }
    if (req.headers['if-none-match'] === page.etag) res.writeHead(304, headers).end()
    else res.writeHead(200, headers).end(page.body)
  }

  // Five minutes, what Node gives a request, are few for a large file on a slow phone.
  return createServer({ requestTimeout: 3_600_000 }, (req, res) => {
    handle(req, res).catch(error => {
      const status = error instanceof HttpError ? error.status : error instanceof Conflict ? 409 : error instanceof Missing ? 400 : 500
      if (status === 500) console.error(`${req.method} ${req.url?.split(/[/?]/)[2] ?? ''}:`, error.message)
      if (res.headersSent) return res.end()
      const words = JSON.stringify({ error: status === 500 ? 'Something failed' : error.message })
      res.writeHead(status, { ...HEADERS, 'content-type': 'application/json', 'content-length': Buffer.byteLength(words) })
      if (req.complete || req.destroyed) return res.end(words)
      // Who is still sending can lose the answer if the connection closes now: it waits a little for them to stop.
      res.write(words)
      const close = () => { clearTimeout(late); res.end() }, late = setTimeout(close, 5000)
      req.once('end', close).once('close', close).resume()
    })
  })
}
