import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Devices } from '../src/devices.ts'
import { apple, placeOf, Pusher, type Note } from '../src/push.ts'
import { setup } from './helpers.ts'

function phones() {
  const { store, host, engine } = setup({ settleMs: 0 }), devices = new Devices(store, 'https://deck.example.com', ['me@example.com'])
  const sent: Note[] = []
  let says = { status: 200, reason: '' }
  const pusher = new Pusher(store, devices, async note => {
    if (!says.status) throw new Error('no network')
    sent.push(note)
    return says
  }, 100)
  const add = (push: string) => {
    const id = devices.find(devices.add('iPhone'))!.id
    devices.setPush(id, push)
    return id
  }
  const look = async () => {
    await engine.tick()
    sent.length = 0
    const { cards, later } = engine.view()
    await pusher.look(cards, later)
    return [...sent]
  }
  return { store, host, engine, devices, add, look, answer: (status: number, reason = '') => { says = { status, reason } } }
}
const body = (note?: Note) => note?.payload as any

test('a phone hears of each question once, and not of the ones it saw when it was connected', async () => {
  const { host, engine, add, look } = phones()
  host.say('old', 'Q: Was it here before? | Yes | No')
  add('a1')
  assert.deepEqual(await look(), [])
  host.say('api', 'Q: Red or blue? | *Red | Blue | !Delete both')
  const [note, ...more] = await look()
  assert.equal(more.length, 0)
  assert.equal(note!.token, 'a1')
  assert.equal(note!.type, 'alert')
  assert.deepEqual(body(note).aps.alert, { title: 'api', body: 'Red or blue?' })
  assert.equal(body(note).aps.badge, 2)
  assert.deepEqual(body(note).options, [{ label: 'Red', risky: false }, { label: 'Blue', risky: false }, { label: 'Delete both', risky: true }])
  assert.deepEqual(await look(), [])
  // The agent goes on for a while and asks the same.
  host.state('api', 'working')
  assert.deepEqual(await look(), [])
  host.state('api', 'done')
  assert.deepEqual(await look(), [])
  assert.equal(engine.view().cards.length, 2)
})

test('a question sounds as the app does, with a file that iOS can play', async () => {
  const { host, add, look } = phones()
  add('a1')
  await look()
  host.say('api', 'Q: Red or blue? | *Red | Blue')
  const wav = readFileSync(join(import.meta.dirname, '../apps/ios/App', body((await look())[0]).aps.sound))
  assert.equal(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 16), 'RIFFWAVEfmt ')
  assert.equal(wav.readUInt16LE(20), 1, 'linear PCM')
  assert.ok(wav.length / wav.readUInt32LE(28) < 30, 'iOS plays its own instead of a longer one')
})

test('what is answered elsewhere, or put off, leaves the phone, and comes back as new', async () => {
  const { store, host, engine, add, look } = phones()
  add('a1')
  await look()
  host.say('api', 'Q: Red or blue? | *Red | Blue')
  const [note] = await look()
  const id = engine.view().cards[0]!.id
  engine.later(id)
  const [gone] = await look()
  assert.equal(gone!.type, 'background')
  assert.deepEqual(gone!.payload, { aps: { 'content-available': 1 }, gone: [body(note).place], badge: 0 })
  engine.back(id)
  assert.equal((await look())[0]!.type, 'alert')
  engine.answer(id, { option: 0 })
  assert.deepEqual(await look(), [], 'it can still be undone')
  while (store.get(id)!.state !== 'answered') await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual((await look()).map(n => n.type), ['background'])
  assert.deepEqual(await look(), [])
})

test('without network it is told later, and a phone that is gone is left alone', async () => {
  const { host, devices, add, look, answer } = phones()
  const id = add('a1')
  await look()
  host.say('api', 'Q: Red or blue? | *Red | Blue')
  answer(0)
  assert.deepEqual(await look(), [])
  answer(200)
  assert.deepEqual(await look(), [], 'not again right away')
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal((await look()).length, 1)
  host.say('web', 'Q: Ship it? | Yes | No')
  answer(410, 'Unregistered')
  await look()
  assert.deepEqual(devices.pushed(), [])
  // The same phone, connected again, is one phone.
  devices.setPush(id, 'a1')
  add('a1')
  assert.equal(devices.pushed().length, 1)
})

test('Apple gets a signed note with its headers', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const key = join(mkdtempSync(join(tmpdir(), 'palante-push-')), 'push.p8')
  writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const got: any[] = [], server = createServer()
  server.on('stream', async (stream, headers) => {
    let text = ''
    for await (const part of stream) text += part
    got.push({ headers, payload: JSON.parse(text) })
    const bad = String(headers[':path']).endsWith('/dead')
    stream.respond({ ':status': bad ? 410 : 200 })
    stream.end(bad ? '{"reason":"Unregistered"}' : '')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const send = apple({ key, keyId: 'KEY1234567', teamId: 'TEAM123456', topic: 'com.example.deck' }, `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  assert.deepEqual(await send({ token: 'abc', type: 'alert', collapse: 'api', payload: { aps: {} } }), { status: 200, reason: '' })
  assert.deepEqual(await send({ token: 'dead', type: 'background', payload: { aps: {} } }), { status: 410, reason: 'Unregistered' })
  server.close()
  const [first, second] = got.map(g => g.headers)
  assert.deepEqual([first[':path'], first['apns-topic'], first['apns-push-type'], first['apns-priority'], first['apns-collapse-id']], ['/3/device/abc', 'com.example.deck', 'alert', '10', 'api'])
  assert.deepEqual([second['apns-push-type'], second['apns-priority']], ['background', '5'])
  assert.equal(first.authorization, second.authorization, 'not a new one for each note')
  const [head, claims, mark] = first.authorization.replace('bearer ', '').split('.')
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString()), { alg: 'ES256', kid: 'KEY1234567' })
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).iss, 'TEAM123456')
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(mark, 'base64url')))
  await assert.rejects(apple({ key, keyId: 'k', teamId: 't', topic: 'x' }, 'http://127.0.0.1:1')({ token: 'abc', type: 'alert', payload: {} }))
})

test('the whole way: a question reaches Apple, and its answer takes the notice back', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const key = join(mkdtempSync(join(tmpdir(), 'palante-push-')), 'push.p8')
  writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const got: { path: string; type: string; payload: any }[] = [], server = createServer()
  server.on('stream', async (stream, headers) => {
    let text = ''
    for await (const part of stream) text += part
    got.push({ path: String(headers[':path']), type: String(headers['apns-push-type']), payload: JSON.parse(text) })
    stream.respond({ ':status': 200 })
    stream.end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { store, host, engine, devices, add } = phones()
  const pusher = new Pusher(store, devices, apple({ key, keyId: 'KEY1234567', teamId: 'TEAM123456', topic: 'com.example.deck' }, `http://127.0.0.1:${(server.address() as AddressInfo).port}`))
  const look = async () => { await engine.tick(); const { cards, later } = engine.view(); await pusher.look(cards, later) }
  add('a1')
  await look()
  host.say('api', 'Q: Red or blue? | *Red | Blue')
  await look()
  await look()
  assert.deepEqual(got.map(g => [g.path, g.type]), [['/3/device/a1', 'alert']], 'once')
  assert.ok(JSON.stringify(got[0]!.payload).length < 4096)
  const card = got[0]!.payload.card
  engine.answer(card, { option: 1 })
  while (store.get(card)!.state !== 'answered') await new Promise(resolve => setTimeout(resolve, 20))
  await look()
  server.close()
  assert.deepEqual(got.slice(1).map(g => [g.type, g.payload.gone]), [['background', [got[0]!.payload.place]]])
  assert.equal(host.sent.at(-1)?.text.includes('Blue'), true, 'the agent got it')
})

test('a notice finds its card after the agent writes it again', async () => {
  const { host, engine, add, look } = phones()
  add('a1')
  await look()
  host.say('api', 'Q: Red or blue? | *Red | Blue')
  const [note] = await look(), before = engine.view().cards[0]!.id
  assert.equal(body(note).card, before)
  host.say('api', 'The colours are ready in both themes.\nQ: Red or blue? | *Red | Blue')
  assert.deepEqual(await look(), [], 'the same question is told once')
  const now = engine.view().cards[0]!
  assert.notEqual(now.id, before, 'it is another card')
  assert.equal(placeOf(now), body(note).place, 'in the same place')
})

test('when nobody gets notices the log says so, once', async t => {
  const said: string[] = []
  t.mock.method(console, 'error', (line: string) => { said.push(line) })
  const { host, add, look } = phones()
  await look()
  assert.equal(said.length, 0, 'there is nothing to tell')
  host.say('api', 'Q: Red or blue? | Red | Blue')
  await look(), await look()
  assert.equal(said.length, 1)
  assert.match(said[0]!, /^push: no phone/)
  add('a1')
  await look()
  assert.equal(said.length, 1)
})
