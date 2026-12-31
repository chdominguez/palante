import assert from 'node:assert/strict'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { NAME } from '../src/name.ts'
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
