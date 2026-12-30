import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, join } from 'node:path'
import type { Card } from './cards.ts'
import type { Config } from './config.ts'
import { Conflict, type Engine } from './engine.ts'
import { Challenges, checkNew, checkSigned, type Passkey } from './passkey.ts'
import { readPull, type Pull } from './pull.ts'
import type { Store } from './store.ts'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
}
const HEADERS = {
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}

/** The client is a closed list of files read at start, so no request can reach another path. */
function loadFiles(root: string) {
  const files = new Map<string, { type: string; body: Buffer; etag: string }>()
  for (const entry of readdirSync(root, { recursive: true }) as string[]) {
    const type = TYPES[extname(entry)]
    if (!type) continue
    const body = readFileSync(join(root, entry))
    files.set(`/${entry}`, { type, body, etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"` })
  }
  files.set('/', files.get('/index.html')!)
  return files
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

async function readBody(req: IncomingMessage): Promise<any> {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send JSON')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > 128 << 10) throw new HttpError(413, 'Too large')
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    if (body && typeof body === 'object') return body
  } catch {}
  throw new HttpError(400, 'Bad JSON')
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** What the browser needs. The message goes with the details, and paths and hashes stay here. */
const publicCard = ({ hash, path, text, session, ...card }: Card) => ({ ...card, canAsk: !!session && !card.picker })

export interface Deps {
  config: Config; store: Store; engine: Engine; token: string; web: string
  pull?: (path: string, number: number) => Promise<Pull>
}

export function createApp({ config, store, engine, token, web, pull = readPull }: Deps): Server {
  const files = loadFiles(web)
  const host = new URL(config.origin).host
  const logins = new Set(config.logins.map(l => l.toLowerCase()))
  const challenges = new Challenges<{ id: string; choice: { option?: unknown; text?: unknown }; register: boolean }>()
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

  /** Programs hold a token and can only post questions. People come through Tailscale, which sets the login header. */
  function identify(req: IncomingMessage): 'program' | 'owner' {
    const bearer = req.headers.authorization?.match(/^Bearer (\w+)$/)?.[1]
    if (bearer) {
      if (same(bearer, token)) return 'program'
      throw new HttpError(401, 'Bad token')
    }
    // A page that points its own name at this address would carry its own host.
    if (req.headers.host !== host) throw new HttpError(421, 'Wrong host')
    const login = req.headers['tailscale-user-login']
    if (typeof login !== 'string' || !logins.has(login.toLowerCase())) throw new HttpError(403, 'Not allowed')
    if (req.method !== 'GET' && req.headers.origin !== config.origin) throw new HttpError(403, 'Wrong origin')
    return 'owner'
  }

  const find = (id: string) => store.get(id) ?? (() => { throw new HttpError(404, 'No such card') })()

  async function api(req: IncomingMessage, path: string, who: 'program' | 'owner'): Promise<unknown> {
    const [, , group, id = '', action = ''] = path.split('/')
    const route = `${req.method} ${group}${id && '/:id'}${action && `/${action}`}`

    if (route === 'POST questions') return { id: engine.post(await readBody(req)).id }
    if (route === 'GET questions/:id') {
      const card = find(id)
      if (card.session) throw new HttpError(404, 'No such card')
      return { state: card.state, answer: card.state === 'answered' ? card.answer : null }
    }
    if (who !== 'owner') throw new HttpError(403, 'Not allowed')

    if (route === 'GET deck') {
      const { cards, later, done, ...rest } = engine.view()
      return {
        ...rest, cards: cards.map(publicCard), later: later.map(publicCard),
        done: done.map(c => ({ id: c.id, answer: c.answer, title: c.title })),
        undoSeconds: config.undoSeconds,
      }
    }
    if (route === 'GET cards/:id/detail') {
      const card = find(id)
      return { text: card.text, pull: await pullOf(card) }
    }

    if (route === 'POST passkey') {
      const body = await readBody(req)
      const passkey = store.read<Passkey>('passkey')
      let approved
      try {
        approved = challenges.take(body.challenge)
        if (approved.register) {
          // Only the first one enrols itself. `decklane passkey reset` makes room for another.
          if (passkey) throw new Error('There is a passkey already')
          store.write('passkey', checkNew(body, body.challenge, config.origin))
        } else {
          if (!passkey) throw new Error('There is no passkey')
          checkSigned(body, body.challenge, config.origin, passkey)
        }
      } catch (error) {
        throw new HttpError(403, (error as Error).message)
      }
      const { id: cardId, choice } = approved
      return publicCard(await engine.answer(cardId, choice, true))
    }

    if (req.method !== 'POST' || group !== 'cards' || !id) throw new HttpError(404, 'Not found')
    const body = await readBody(req)
    switch (action) {
      case 'answer': {
        const choice = { option: body.option, text: body.text }
        if (!engine.resolve(id, choice).risky) return publicCard(await engine.answer(id, choice, false))
        const passkey = store.read<Passkey>('passkey')
        return { passkey: { challenge: challenges.create({ id, choice, register: !passkey }), id: passkey?.id ?? null } }
      }
      case 'ask': return publicCard(await engine.ask(id, body.text, body.option))
      case 'undo': return publicCard(engine.undo(id))
      case 'later': return publicCard(engine.later(id))
      case 'back': return publicCard(engine.back(id))
    }
    throw new HttpError(404, 'Not found')
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    const who = identify(req)
    if (path.startsWith('/api/')) {
      const body = JSON.stringify(await api(req, path, who))
      res.writeHead(200, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body)
      return
    }
    const file = files.get(path)
    if (!file || req.method !== 'GET') throw new HttpError(404, 'Not found')
    const headers = { ...HEADERS, 'content-type': file.type, etag: file.etag, 'cache-control': 'no-cache' }
    if (req.headers['if-none-match'] === file.etag) res.writeHead(304, headers).end()
    else res.writeHead(200, headers).end(file.body)
  }

  return createServer((req, res) => {
    handle(req, res).catch(error => {
      const status = error instanceof HttpError ? error.status : error instanceof Conflict ? 409 : 500
      if (status === 500) console.error(`${req.method} ${req.url?.split('/')[2] ?? ''}:`, error.message)
      if (res.headersSent) return res.end()
      res.writeHead(status, { ...HEADERS, 'content-type': 'application/json' })
        .end(JSON.stringify({ error: status === 500 ? 'Something failed' : error.message }))
    })
  })
}
