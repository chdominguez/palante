import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Devices } from '../src/devices.ts'
import { qr } from '../src/qr.ts'
import { createApp } from '../src/server.ts'
import { setup } from './helpers.ts'

const origin = 'https://deck.example.com'
const { store, engine } = setup()
const app = createApp({
  config: { origin, logins: ['me@example.com'], undoSeconds: 1, language: 'en', port: 0, owner: '', laterMinutes: 1, stateDir: '',
    push: { key: '', keyId: '', teamId: '', topic: '' } },
  store, engine, token: 'abc123', web: join(import.meta.dirname, '../web'), patience: 600,
})
await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve))
after(() => { engine.stop(); app.close() })

const owner = { 'tailscale-user-login': 'me@example.com' }
async function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = request({
      port: (app.address() as AddressInfo).port, method, path, headers: { host: 'deck.example.com', origin, 'content-type': 'application/json', ...headers },
    }, async res => {
      let text = ''
      for await (const chunk of res) text += chunk
      resolve({ status: res.statusCode!, json: text && JSON.parse(text) })
    }).on('error', reject)
    req.end(method === 'POST' ? JSON.stringify(body ?? {}) : undefined)
  })
}
const offer = async () => {
  const { json } = await call('POST', '/api/devices', owner)
  return (json.url as string).match(/^https:\/\/deck\.example\.com\/#pair=([\w-]{22})$/)![1]!
}
const pair = (code: unknown, name: unknown = 'iPhone') => call('POST', '/api/pair', {}, { code, name })
const as = (token: string, more = {}) => ({ authorization: `Device ${token}`, ...more })

test('a code lets one phone in, once', async () => {
  const code = await offer()
  const { status, json: { token } } = await pair(code)
  assert.equal(status, 200)
  assert.match(token, /^[\w-]{43}$/)
  assert.equal((await pair(code)).status, 410, 'spent')
  assert.equal((await pair('x'.repeat(22))).status, 410, 'made up')
  assert.equal((await pair(undefined)).status, 410)
  const deck = await call('GET', '/api/deck', as(token))
  assert.equal(deck.status, 200)
  assert.equal(deck.json.signOut, true)
  assert.equal((await call('GET', '/api/deck', as(token, { host: 'evil.example' }))).status, 421)
  assert.equal((await call('GET', '/api/deck')).status, 403, 'no login and no token')
  const kept = JSON.stringify([...store.all('pair:'), ...store.all('device:')])
  assert.ok(!kept.includes(token) && !kept.includes(code), 'only digests are kept')
})

test('a code dies in minutes', async t => {
  const code = await offer()
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 5 * 60_000 + 1 })
  assert.equal((await pair(code)).status, 410)
})

test('a removed phone is out, even with a login that would open the deck', async () => {
  const { json: { token } } = await pair(await offer(), ' My\u0000 phone ')
  const [device] = (await call('GET', '/api/devices', owner)).json
  assert.equal(device.name, 'My phone')
  assert.equal(device.login, undefined)
  assert.equal((await call('POST', `/api/devices/${device.id}/remove`, owner)).status, 200)
  assert.equal((await call('POST', `/api/devices/${device.id}/remove`, owner)).status, 404)
  assert.equal((await call('GET', '/api/deck', as(token))).status, 401)
  assert.equal((await call('GET', '/api/deck', as(token, owner))).status, 401)
})

test('a phone cannot let others in, and neither can a program', async () => {
  const { json: { token } } = await pair(await offer())
  for (const headers of [as(token), { authorization: 'Bearer abc123' }]) {
    assert.equal((await call('POST', '/api/devices', headers)).status, 403)
    assert.equal((await call('GET', '/api/devices', headers)).status, 403)
  }
  assert.equal((await call('POST', '/api/devices', { ...owner, origin: 'https://evil.example' })).status, 403, 'another site')
  assert.equal((await call('POST', '/api/signout', as(token))).status, 200)
  assert.equal((await call('GET', '/api/deck', as(token))).status, 401, 'it signed itself out')
})

test('taking the login out of the config ends the phones it let in', async () => {
  const { json: { token } } = await pair(await offer())
  assert.ok(new Devices(store, origin, ['Me@example.com']).find(token))
  assert.equal(new Devices(store, origin, ['other@example.com']).find(token), null)
})

test('the QR code is the one other encoders make', () => {
  // Checked module by module against another encoder, and read back, in all nine sizes.
  const sum = (text: string) => createHash('sha256').update(qr(text).map(r => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16)
  assert.deepEqual([5, 30, 55, 110, 180].map(n => sum(`https://deck.example.com/#pair=${'aZ09-_xYq'.repeat(30)}`.slice(0, n))), ['c8ea1fc8dc95ba65', '26c66fd938c43abc', 'e64a7110ebddb080', 'fbd990b2a9ba54cf', '5bf53eac55b5c6cc'])
  assert.throws(() => qr('x'.repeat(181)))
})

test('a phone that has the deck waits for the next one', async () => {
  const phone = as((await pair(await offer())).json.token)
  const { json: first } = await call('GET', '/api/deck', phone)
  assert.equal((await call('GET', '/api/deck?after=another', phone)).json.tag, first.tag, 'at once when it has an old one')
  let began = Date.now()
  assert.equal((await call('GET', `/api/deck?after=${first.tag}`, phone)).status, 304)
  assert.ok(Date.now() - began >= 500)
  began = Date.now()
  const waiting = call('GET', `/api/deck?after=${first.tag}`, phone)
  await new Promise(resolve => setTimeout(resolve, 50))
  engine.post({ question: 'Which region?', options: ['Frankfurt', 'Paris'] })
  const { status, json } = await waiting
  assert.ok(status === 200 && json.tag !== first.tag && Date.now() - began < 500)
  assert.ok(json.cards.some((c: any) => c.question === 'Which region?'))
  // Taken out while it waits: it hears nothing more.
  const out = call('GET', `/api/deck?after=${json.tag}`, phone)
  await new Promise(resolve => setTimeout(resolve, 50))
  const id = store.all<{ id: string; since: number }>('device:').map(([, d]) => d).sort((a, b) => b.since - a.since)[0]!.id
  await call('POST', `/api/devices/${id}/remove`, owner)
  assert.equal((await out).status, 401)
})

test('a phone says where Apple finds it, and takes it back', async () => {
  const phone = as((await pair(await offer())).json.token), address = 'ab'.repeat(32), pushed = () => new Devices(store, origin, ['me@example.com']).pushed().map(d => d.push)
  assert.equal((await call('GET', '/api/deck', phone)).json.push, true)
  assert.equal((await call('GET', '/api/deck', owner)).json.push, false)
  assert.equal((await call('POST', '/api/push', owner, { token: address })).status, 404)
  assert.equal((await call('POST', '/api/push', phone, { token: '../x' })).status, 400)
  assert.equal((await call('POST', '/api/push', phone, { token: address })).status, 200)
  assert.deepEqual(pushed(), [address])
  assert.ok(!JSON.stringify((await call('GET', '/api/devices', owner)).json).includes(address), 'nobody else needs it')
  await call('POST', '/api/push', phone, { token: null })
  assert.deepEqual(pushed(), [])
})
