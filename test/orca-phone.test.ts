import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { agree, answerOnScreen, boxKey, channel, keyPair, loadPairing, onScreen, readLink, savePairing } from '../src/orca-phone.ts'

const link = (offer: object) => `orca://pair?code=${Buffer.from(JSON.stringify(offer)).toString('base64url')}`
const offer = { v: 2, endpoint: 'ws://127.0.0.1:6799', deviceToken: 'made-up', publicKeyB64: Buffer.alloc(32, 7).toString('base64') }

test('the key of a shared point is the one of NaCl', () => {
  // From the tests of NaCl itself (tests/core1.c).
  const point = '4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742'
  assert.equal(boxKey(Buffer.from(point, 'hex')).toString('hex'), '1b27556473e985d462cd51197a9a46c76009549eac6474f206c4ee0844f68389')
})

test('only the link of a phone, and to this machine, is taken', () => {
  assert.deepEqual(readLink(` ${link(offer)}\n`), { endpoint: offer.endpoint, deviceToken: 'made-up', publicKeyB64: offer.publicKeyB64 })
  assert.throws(() => readLink(link({ ...offer, endpoint: 'ws://192.0.2.7:6799' })), /this machine/)
  assert.throws(() => readLink(link({ ...offer, scope: 'runtime' })), /--mobile/)
  for (const bad of ['', 'hello', 'orca://pair?code=x', link({ ...offer, publicKeyB64: 'short' })]) assert.throws(() => readLink(bad), /not a pairing link/)
})

test('the pairing is kept for its owner only', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'phone-')), 'state', 'orca-phone.json')
  savePairing(path, readLink(link(offer)))
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.equal(loadPairing(path).deviceToken, 'made-up')
  chmodSync(path, 0o644)
  assert.throws(() => loadPairing(path), /chmod 600/)
})

/** An Orca in memory, on the other end of the socket. It refuses what the real one does. */
function fakeOrca(item: any) {
  const keys = keyPair(), got: { method: string; params: any }[] = []
  const real = globalThis.WebSocket
  globalThis.WebSocket = class {
    onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void; onerror?: () => void
    #line?: ReturnType<typeof channel>
    #reads = false
    constructor() { setImmediate(() => this.onopen?.()) }
    close() {}
    #say(data: string) { setImmediate(() => this.onmessage?.({ data })) }
    #reply({ method, params }: { method: string; params: any }) {
      got.push({ method, params })
      if (method === 'runtime.clientCapabilities.update') { this.#reads = params.clientCapabilities.includes('agent-session.structured.v1'); return { ok: true, result: {} } }
      if (!this.#reads) return { ok: false, error: { message: 'structured_agent_session_unsupported' } }
      if (method === 'agentSession.history') return { ok: true, result: { page: { items: [item], fence: 'f1' } } }
      const good = /^\d{13}-[0-9a-f]{32}$/.test(params.envelope.clientOperationId) && params.envelope.expectedRuntimeFence === 'f1'
      return { ok: true, result: good ? { ok: true } : { ok: false, refusal: { code: 'agent_session_operation_invalid' } } }
    }
    send(data: string) {
      if (!this.#line) {
        const hello = JSON.parse(data)
        const ready = { type: 'e2ee_ready', v: 2, desktopPublicKeyB64: keys.publicKeyB64, clientNonceB64: hello.clientNonceB64, desktopNonceB64: Buffer.alloc(32, 9).toString('base64'), selection: { payloadKinds: ['text', 'binary'], cipher: 'aes-256-gcm' } }
        const { transcript, toOrca, toPhone, session } = agree(hello, ready, keys.privateKey, hello.clientPublicKeyB64)
        this.#line = channel(toPhone, toOrca, session, 1)
        this.#say(JSON.stringify(ready))
        return void (this.transcript = transcript)
      }
      const { id, ...said } = this.#line.open(data)
      if (said.type === 'e2ee_auth') return this.#say(this.#line.seal({ type: 'e2ee_authenticated', v: 2, transcriptHashB64: said.deviceToken === 'made-up' ? this.transcript : '' }))
      this.#say(this.#line.seal({ id, ...this.#reply(said) }))
    }
    transcript = ''
  } as any
  return { pairing: { endpoint: offer.endpoint, deviceToken: 'made-up', publicKeyB64: keys.publicKeyB64 }, got, end: () => { globalThis.WebSocket = real } }
}

test('it reads the open question, and answers only that one', async () => {
  const options = (...labels: string[]) => labels.map((label, i) => ({ id: `o${i}`, label }))
  const item = { itemId: 'i1', revision: 3, body: { kind: 'question', resolution: { state: 'pending' }, questions: [
    { id: 'q1', question: 'Which format?', options: options('CSV', 'Excel'), freeTextQuestionId: 'q1' }, { id: 'q2', question: 'Which columns?', options: options('Date', 'Total'), multiSelect: true },
  ] } }
  const { pairing, got, end } = fakeOrca(item)
  try {
    const asked = await onScreen(pairing, 's')
    assert.deepEqual(asked, { id: 'i1@3', steps: [
      { question: 'Which format?', options: ['CSV', 'Excel'], several: false, fixed: false }, { question: 'Which columns?', options: ['Date', 'Total'], several: true, fixed: true },
    ] })
    await answerOnScreen(pairing, 's', 'i1@3', [{ options: [], text: 'PDF' }, { options: [0, 1] }])
    assert.deepEqual(got.at(-1)!.params.answers, [{ questionId: 'q1', optionIds: [], other: 'PDF' }, { questionId: 'q2', optionIds: ['o0', 'o1'] }])
    assert.deepEqual([...new Set(got.map(g => g.method))], ['runtime.clientCapabilities.update', 'agentSession.history', 'agentSession.respondToQuestion'], 'nothing else is ever called')

    item.revision = 4
    const before = got.length
    await assert.rejects(answerOnScreen(pairing, 's', 'i1@3', [{ options: [0] }, { options: [0] }]), /changed/)
    assert.ok(!got.slice(before).some(g => g.method === 'agentSession.respondToQuestion'))
    await assert.rejects(onScreen({ ...pairing, deviceToken: 'revoked' }, 's'), /Pair again/)
    await assert.rejects(onScreen({ ...pairing, publicKeyB64: keyPair().publicKeyB64 }, 's'), /not the Orca/)
  } finally { end() }
})
