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
  assert.equal((await call('POST', '/api/push', phone, { token: '../x' })).status, 400)
  assert.equal((await call('POST', '/api/push', phone, { token: address })).status, 200)
  assert.deepEqual(pushed(), [address])
  assert.ok(!JSON.stringify((await call('GET', '/api/devices', owner)).json).includes(address), 'nobody else needs it')
  await call('POST', '/api/push', phone, { token: null })
  assert.deepEqual(pushed(), [])
})

test('a phone without a token gets its notices by the login of its owner', async () => {
  const devices = new Devices(store, origin, ['me@example.com']), list = () => store.all<any>('device:').map(([, d]) => d)
  const ask = (token: string | null, headers: Record<string, string> = owner, more = {}) => call('POST', '/api/push', headers, { token, ...more }).then(r => r.status)
  /** As if nobody had been connected or removed yet. */
  const fresh = () => { for (const group of ['device:', 'closed:']) for (const [key] of store.all(group)) store.forget(key) }
  const idle = () => { const [key, d] = store.all<any>('device:').find(([, d]) => !d.push)!; store.write(key, { ...d, seen: Date.now() - 3 * 3_600_000 }); return d.id }
  const [a, b, c] = ['a1', 'b2', 'c3'].map(x => x.repeat(32)) as [string, string, string]
  fresh()
  assert.equal((await call('GET', '/api/deck', owner)).json.push, true)

  // Only for its owner, and only from the deck itself.
  assert.equal(await ask(a, { ...owner, 'tailscale-user-login': 'other@example.com' }), 403)
  assert.equal(await ask(a, { ...owner, origin: 'https://evil.example' }), 403)
  assert.equal(await ask(a, { ...owner, host: 'evil.example' }), 421)
  assert.equal(await ask(a, { authorization: 'Bearer abc123' }), 403)
  assert.equal(await ask('../x'), 400)
  assert.deepEqual(devices.pushed(), [])

  // The phone that was just seen still has its token, so this is another one. Nobody gets in with what it left.
  const phone = as((await pair(await offer())).json.token)
  assert.equal(await ask(a, owner, { name: 'Tablet' }), 200)
  assert.equal(await ask(a), 200, 'each time the app opens')
  assert.deepEqual(list().map(d => `${d.name} ${d.push}`).sort(), [`Tablet ${a}`, 'iPhone undefined'])
  for (const left of [a, store.all('device:open-')[0]![0].slice(7)]) assert.equal((await call('GET', '/api/deck', as(left))).status, 401)

  // One that lost its token is the one it was, and does not show up twice.
  const old = idle()
  assert.equal(await ask(b), 200)
  assert.deepEqual(list().map(d => d.push).sort(), [a, b])
  assert.equal(devices.pushed().find(d => d.push === b)!.id, old)
  // It was another one after all: the owner of the entry comes with its token, and both are told.
  assert.equal(await ask(c, phone), 200)
  assert.deepEqual(devices.pushed().map(d => d.push).sort(), [a, b, c])
  assert.equal(devices.pushed().find(d => d.push === c)!.id, old)

  // Connected with a code, its address goes with the token, and nothing else was left of the entry.
  assert.equal(await ask(a, as((await pair(await offer())).json.token)), 200)
  assert.deepEqual(devices.pushed().map(d => d.push).sort(), [a, b, c])
  assert.ok(!list().some(d => d.name === 'Tablet'))

  // Off is off, and only for the ones that came this way.
  assert.equal(await ask(null), 200)
  assert.deepEqual(devices.pushed().map(d => d.push).sort(), [a, c])
  // What signs itself out may come back. Out of the config, out of the notices.
  await call('POST', '/api/signout', phone)
  assert.equal(await ask(c), 200)
  assert.ok(new Devices(store, origin, ['me@example.com']).pushed().some(d => d.push === c))
  assert.ok(!new Devices(store, origin, ['other@example.com']).pushed().some(d => d.push === c))
})

test('a phone that was removed does not come back to the notices by itself', async () => {
  const devices = new Devices(store, origin, ['me@example.com'])
  const ask = (token: string | null, headers: Record<string, string> = owner) => call('POST', '/api/push', headers, { token }).then(r => r.status)
  const fresh = () => { for (const group of ['device:', 'closed:']) for (const [key] of store.all(group)) store.forget(key) }
  const [address, other] = ['e5'.repeat(32), 'f6'.repeat(32)] as [string, string]
  const cases: [string, (phone: Record<string, string>) => Promise<unknown>][] = [
    ['with notices', phone => ask(address, phone)], ['that never had them', async () => {}],
    ['that turned them off', async phone => { await ask(address, phone); await ask(null, phone) }],
  ]
  for (const [which, before] of cases) {
    fresh()
    const phone = as((await pair(await offer())).json.token), { id } = devices.list()[0]!
    await before(phone)
    assert.equal(await ask(other), 200)
    await call('POST', `/api/devices/${id}/remove`, owner)
    assert.equal(await ask(address, phone), 401, which)
    assert.equal(await ask(address), 403, which)
    assert.deepEqual(devices.pushed().map(d => d.push), [other], which)
    assert.equal(await ask(other), 200, 'the others go on')
    // Connected again by its owner.
    assert.equal(await ask(address, as((await pair(await offer())).json.token)), 200, which)
    assert.equal(devices.pushed().length, 2, which)
  }
  fresh()
})

test('a phone that wants notices and has no address is told in the log, without secrets', async t => {
  const said: string[] = []
  t.mock.method(console, 'error', (line: string) => { said.push(line) })
  const phone = as((await pair(await offer())).json.token), address = 'd4'.repeat(32)
  await call('POST', '/api/push', phone, { token: address })
  await call('POST', '/api/push', phone, { token: null, why: 'no valid\n"aps-environment"' })
  assert.ok(new Devices(store, origin, ['me@example.com']).pushed().some(d => d.push === address), 'what it had stays')
  assert.equal(said.length, 1)
  assert.match(said[0]!, /^push: .+ gets no address from Apple: no valid"aps-environment"$/)
  assert.ok(!said.join().includes(address))
})
