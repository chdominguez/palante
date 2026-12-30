import { createHash, randomBytes } from 'node:crypto'
import type { Store } from './store.ts'

export interface Client { id: string; secret: string }
export interface Provider {
  authorize: string
  token: string
  user: string
  scope: string
  /** Names this account may go by in `logins`. */
  names: (user: any) => string[]
}

export const PROVIDERS: Record<string, Provider> = {
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    user: 'https://api.github.com/user',
    scope: '',
    names: user => [user.login],
  },
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    user: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email',
    names: user => (user.email_verified === true ? [user.email] : []),
  },
}

const SESSION = '__Host-decklane'
const FLOW = '__Host-decklane-flow'
const YEAR = 365 * 86_400
const MINUTES = 600

const secret = () => randomBytes(32).toString('base64url')
const digest = (text: string) => createHash('sha256').update(text).digest('base64url')
const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`
const read = (header: string | undefined, name: string) =>
  header?.split(/;\s*/).find(part => part.startsWith(`${name}=`))?.slice(name.length + 1)

/** Signing in with an account elsewhere: authorization code with PKCE, then a session cookie of our own. */
export class SignIn {
  #store: Store
  #origin: string
  #logins: Set<string>
  #clients: Record<string, Client>
  #providers: Record<string, Provider>
  #flows = new Map<string, { name: string; verifier: string; until: number }>()

  constructor(store: Store, origin: string, logins: string[], clients: Record<string, Client>, providers = PROVIDERS) {
    this.#store = store
    this.#origin = origin
    this.#logins = new Set(logins.map(l => l.toLowerCase()))
    this.#clients = clients
    this.#providers = providers
  }

  get names() { return Object.keys(this.#clients) }

  /** Where to send the browser, and the cookie that ties the answer to it. */
  start(name: string) {
    if (!Object.hasOwn(this.#clients, name)) return null
    const now = Date.now()
    for (const [state, flow] of this.#flows) if (flow.until < now || this.#flows.size > 1000) this.#flows.delete(state)
    const state = secret(), verifier = secret()
    this.#flows.set(state, { name, verifier, until: now + MINUTES * 1000 })
    const { authorize, scope } = this.#providers[name]!
    const query = new URLSearchParams({
      client_id: this.#clients[name]!.id, redirect_uri: this.#back(name), response_type: 'code', state,
      code_challenge: digest(verifier), code_challenge_method: 'S256', ...(scope && { scope }),
    })
    return { location: `${authorize}?${query}`, cookie: cookie(FLOW, state, MINUTES) }
  }

  #back(name: string) { return `${this.#origin}/auth/${name}/callback` }

  /** Returns the session cookie, or null when this is not the owner. */
  async finish(name: string, query: URLSearchParams, header: string | undefined): Promise<string | null> {
    const state = query.get('state') ?? '', code = query.get('code')
    const flow = this.#flows.get(state)
    this.#flows.delete(state)
    if (!code || !flow || flow.name !== name || flow.until < Date.now() || read(header, FLOW) !== state) return null
    const { token, user, names } = this.#providers[name]!
    const { id, secret: password } = this.#clients[name]!
    const ask = async (url: string, init: RequestInit) => {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })
      if (!response.ok) throw new Error(`${name} sign-in answered ${response.status}`)
      return await response.json() as any
    }
    const { access_token } = await ask(token, {
      method: 'POST', headers: { accept: 'application/json' },
      body: new URLSearchParams({
        client_id: id, client_secret: password, code, redirect_uri: this.#back(name), grant_type: 'authorization_code', code_verifier: flow.verifier,
      }),
    })
    if (typeof access_token !== 'string') return null
    const account = await ask(user, { headers: { authorization: `Bearer ${access_token}`, accept: 'application/json', 'user-agent': 'decklane' } })
    const login = names(account).map(n => `${name}:${n}`.toLowerCase()).find(n => this.#logins.has(n))
    if (!login) return null
    const session = secret()
    this.#store.write(`session:${digest(session)}`, { login, until: Date.now() + YEAR * 1000 })
    return cookie(SESSION, session, YEAR)
  }

  /** Read on every request, so taking a login out of the config ends its sessions. */
  signedIn(header: string | undefined): boolean {
    const session = this.#store.read<{ login: string; until: number }>(this.#key(header))
    return !!session && session.until > Date.now() && this.#logins.has(session.login)
  }

  end(header: string | undefined) { this.#store.forget(this.#key(header)) }

  #key(header: string | undefined) { return `session:${digest(read(header, SESSION) ?? '')}` }
}
