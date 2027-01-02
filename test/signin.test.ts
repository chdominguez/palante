import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createApp } from '../src/server.ts'
import { Devices } from '../src/devices.ts'
import { PROVIDERS, SignIn } from '../src/signin.ts'
import { setup } from './helpers.ts'

let account: unknown = { login: 'Octocat', id: 1 }
let exchanged = new URLSearchParams()
const elsewhere = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (req.url === '/token') { exchanged = new URLSearchParams(body); return void res.end('{"access_token":"at"}') }
  res.end(JSON.stringify(req.headers.authorization === 'Bearer at' ? account : {}))
})
await new Promise<void>(resolve => elsewhere.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}`
const fake = (name: string) => ({ ...PROVIDERS[name]!, authorize: `${base}/authorize`, token: `${base}/token`, user: `${base}/user` })

const origin = 'https://deck.example.com'
const logins = ['github:octocat', 'google:me@example.com', 'me@example.com']
const { store, engine } = setup()
const make = (allowed: string[]) => new SignIn(store, origin, allowed, { github: { id: 'gh', secret: 's1' }, google: { id: 'go', secret: 's2' } }, { github: fake('github'), google: fake('google') })
const app = createApp({
  config: { origin, logins, undoSeconds: 1, language: 'en', port: 0, owner: '', laterMinutes: 1, stateDir: '' },
  store, engine, token: 'abc123', web: join(import.meta.dirname, '../web'), signIn: make(logins),
})
await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve))
after(() => { engine.stop(); app.close(); elsewhere.close() })

function call(path: string, headers: Record<string, string> = {}, method = 'GET', body: unknown = {}): Promise<{ status: number; text: string; location: string; cookie: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ port: (app.address() as AddressInfo).port, method, path, headers: { host: 'deck.example.com', ...headers } }, async res => {
      let text = ''
      for await (const chunk of res) text += chunk
      resolve({ status: res.statusCode!, text, location: res.headers.location ?? '', cookie: res.headers['set-cookie']?.[0] ?? '' })
    }).on('error', reject)
    req.end(method === 'POST' ? JSON.stringify(body) : undefined)
  })
}
async function trip(name: string, app = '') {
  const { location, cookie } = await call(`/auth/${name}${app && `?app=${app}`}`)
  const query = new URL(location).searchParams
  return { query, cookie: cookie.split(';')[0]!, back: `/auth/${name}/callback?code=c1&state=${query.get('state')}` }
}

test('without a session there is a sign-in page and no data', async () => {
  assert.match((await call('/')).text, /signin\.js/)
  assert.equal((await call('/api/deck')).status, 401)
  assert.equal((await call('/api/deck', { 'tailscale-user-login': 'me@example.com' })).status, 401, 'anyone can send that header here')
  assert.equal((await call('/api/deck', { cookie: '__Host-palante=' })).status, 401)
  assert.equal((await call('/', { host: 'evil.example' })).status, 421)
  assert.equal((await call('/auth')).text, '["github","google"]')
  for (const path of ['/auth/other', '/auth/constructor', '/auth/github/x']) assert.equal((await call(path)).status, 404, path)
})

test('the owner signs in once, and signing out ends it', async () => {
  const { query, cookie, back } = await trip('github')
  assert.equal(query.get('redirect_uri'), `${origin}/auth/github/callback`)
  const done = await call(back, { cookie })
  assert.equal(done.location, '/')
  assert.match(done.cookie, /^__Host-palante=[\w-]{43}; Path=\/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax$/, 'another name ends the sessions there are')
  assert.equal(createHash('sha256').update(exchanged.get('code_verifier')!).digest('base64url'), query.get('code_challenge'))
  const session = { cookie: done.cookie.split(';')[0]! }
  assert.match((await call('/', session)).text, /app\.js/)
  assert.equal((await call('/api/deck', session)).status, 200)
  const post = { ...session, 'content-type': 'application/json' }
  assert.equal((await call('/api/signout', post, 'POST')).status, 403, 'another site cannot act for the owner')
  assert.equal(make(['github:someone']).signedIn(session.cookie), '', 'a login taken out of the config')
  assert.equal((await call(back, { cookie })).location, '/?refused', 'an answer works once')
  assert.equal((await call('/api/signout', { ...post, origin }, 'POST')).status, 200)
  assert.equal((await call('/api/deck', session)).status, 401)
})

test('anyone else is refused', async () => {
  const enter = async (name: string, who: unknown, change: (t: Awaited<ReturnType<typeof trip>>) => { back: string; cookie: string } = t => t) => {
    account = who
    const { back, cookie } = change(await trip(name))
    return (await call(back, { cookie })).location
  }
  const me = { login: 'octocat', id: 1 }
  assert.equal(await enter('github', me), '/')
  assert.equal(await enter('github', { login: 'mallory', id: 2 }), '/?refused')
  assert.equal(await enter('github', {}), '/?refused')
  assert.equal(await enter('github', me, t => ({ ...t, cookie: '' })), '/?refused', 'an answer meant for another browser')
  assert.equal(await enter('github', me, t => ({ ...t, back: t.back.replace('github', 'google') })), '/?refused')
  assert.equal(await enter('google', { email: 'me@example.com', email_verified: true }), '/')
  assert.equal(await enter('google', { email: 'me@example.com', email_verified: false }), '/?refused')
})

test('the phone app trades a code for its own session, once and only with its secret', async () => {
  account = { login: 'octocat', id: 1 }
  const verifier = 'v'.repeat(43)
  const app = createHash('sha256').update(verifier).digest('base64url')
  const code = async () => {
    const { back, cookie } = await trip('github', app)
    const done = await call(back, { cookie })
    assert.equal(done.cookie, '', 'the browser gets no session')
    return done.location.match(/^agentdeck:\/\/signed-in\?code=([\w-]{43})$/)![1]
  }
  const redeem = (body: unknown) => call('/auth/app', { 'content-type': 'application/json' }, 'POST', body)
  const first = await code()
  assert.equal((await redeem({ code: first, verifier: 'x'.repeat(43) })).status, 401, 'someone else who saw the code')
  assert.equal((await redeem({ code: first, verifier })).status, 401, 'and it is spent')
  const second = await code()
  const { status, text } = await redeem({ code: second, verifier, name: 'iPhone' })
  assert.equal(status, 200)
  const authorization = `Device ${JSON.parse(text).token}`
  assert.equal((await call('/api/deck', { authorization })).status, 200)
  assert.equal(new Devices(store, origin, ['github:someone']).find(JSON.parse(text).token), null, 'a login taken out of the config')
  assert.equal((await redeem({ code: second, verifier })).status, 401)
  assert.equal((await redeem({})).status, 401)
  assert.equal((await call('/auth/github?app=short')).status, 404)
  account = { login: 'mallory', id: 2 }
  const { back, cookie: flow } = await trip('github', app)
  assert.equal((await call(back, { cookie: flow })).location, 'agentdeck://signed-in?refused')
})
