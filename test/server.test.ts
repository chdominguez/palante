import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createApp } from '../src/server.ts'
import { setup } from './helpers.ts'

const origin = 'https://deck.example.com:8490'
const { store, host, engine } = setup()
const config = { origin, logins: ['Me@example.com'], undoSeconds: 0.05, language: 'en', port: 0, owner: '', laterMinutes: 1, stateDir: '' } as const
const app = createApp({ config: { ...config, logins: [...config.logins] }, store, engine, token: 'abc123', web: join(import.meta.dirname, '../web') })
await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve))
after(() => { engine.stop(); app.close() })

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

async function riskyCard(id: string) {
  host.say(id, 'Q: Ship it? | !Ship | Wait')
  await engine.tick()
  return engine.view().cards.find(c => c.session === id)!.id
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
  await riskyCard('leak')
  const { json } = await call('GET', '/api/deck', owner)
  for (const card of json.cards) for (const key of ['path', 'session', 'hash', 'text']) assert.ok(!(key in card), key)
})

test('a risky answer needs a passkey signature for that answer', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const sha = (data: Buffer | string) => createHash('sha256').update(data).digest()
  const credential = Buffer.from('credential-one')
  const b64 = (data: Buffer) => data.toString('base64url')
  const respond = (type: string, challenge: string, { flags = 5, at = origin, key = privateKey, rp = 'deck.example.com' } = {}) => {
    const clientData = Buffer.from(JSON.stringify({ type, challenge, origin: at }))
    const length = Buffer.alloc(2); length.writeUInt16BE(credential.length)
    const authData = Buffer.concat([sha(rp), Buffer.from([flags]), Buffer.alloc(4),
      ...(type === 'webauthn.create' ? [Buffer.alloc(16), length, credential] : [])])
    return {
      challenge, id: b64(credential), clientData: b64(clientData), authData: b64(authData),
      key: b64(publicKey.export({ format: 'der', type: 'spki' })),
      signature: b64(sign('sha256', Buffer.concat([authData, sha(clientData)]), key)),
    }
  }
  const send = (body: unknown) => call('POST', '/api/passkey', owner, body)
  const challengeFor = async (id: string) => (await call('POST', `/api/cards/${id}/answer`, owner, { option: 0 })).json.passkey

  const first = await riskyCard('one')
  let passkey = await challengeFor(first)
  assert.equal(passkey.id, null)
  assert.equal(host.sent.length, 0)
  assert.equal((await send(respond('webauthn.create', passkey.challenge))).json.state, 'answered')
  assert.equal(host.sent.length, 1)

  const second = await riskyCard('two')
  const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
  for (const bad of [{ flags: 1 }, { at: 'https://evil.example' }, { key: other }, { rp: 'evil.example' }]) {
    passkey = await challengeFor(second)
    assert.equal(passkey.id, b64(credential))
    assert.equal((await send(respond('webauthn.get', passkey.challenge, bad))).status, 403, JSON.stringify(Object.keys(bad)))
  }
  assert.equal((await send(respond('webauthn.get', 'made-up'))).status, 403)
  assert.equal(host.sent.length, 1)
  passkey = await challengeFor(second)
  const good = respond('webauthn.get', passkey.challenge)
  assert.equal((await send(good)).json.state, 'answered')
  assert.equal((await send(good)).status, 403, 'a challenge works once')
  assert.equal(host.sent.length, 2)
})
