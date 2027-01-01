import { createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { subsOf, type Asked, type Reply } from './source.ts'

/**
 * Orca lets only a person answer the questions an agent shows on screen, and knows one by a paired phone.
 * This is that phone, and it speaks as little as it can: it reads a chat's open question and answers it.
 */
export interface Pairing { endpoint: string; deviceToken: string; publicKeyB64: string }

const LOCAL = /^(localhost|127(\.\d+){3}|\[::1\])$/

/** The link that `orca pair --mobile` prints. */
export function readLink(link: string): Pairing {
  let offer: any
  try { offer = JSON.parse(Buffer.from(new URL(link.trim()).searchParams.get('code') ?? '', 'base64url').toString()) } catch { throw new Error('That is not a pairing link of Orca') }
  const { endpoint, deviceToken, publicKeyB64, scope } = offer ?? {}
  if (typeof endpoint !== 'string' || typeof deviceToken !== 'string' || typeof publicKeyB64 !== 'string' || Buffer.from(publicKeyB64, 'base64').length !== 32) {
    throw new Error('That is not a pairing link of Orca')
  }
  if (scope && scope !== 'mobile') throw new Error('That link is for another Orca. Make one with: orca pair --mobile')
  if (!LOCAL.test(new URL(endpoint).hostname)) throw new Error('The link must point to this machine. Make one with: orca pair --mobile --address 127.0.0.1')
  return { endpoint, deviceToken, publicKeyB64 }
}

export function savePairing(path: string, pairing: Pairing) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, JSON.stringify(pairing), { mode: 0o600 })
  chmodSync(path, 0o600)
}

export function loadPairing(path: string): Pairing {
  if (statSync(path).mode & 0o077) throw new Error(`${path} can be read by others. Run: chmod 600 ${path}`)
  return JSON.parse(readFileSync(path, 'utf8'))
}

const sha256 = (...parts: Uint8Array[]) => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest()
const uint32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }

/** The step of NaCl's `box` that turns a shared point into a key (HSalsa20 with an empty nonce). Node has X25519 but not this. */
export function boxKey(point: Uint8Array) {
  const sigma = Buffer.from('expand 32-byte k'), key = Buffer.from(point), x = new Uint32Array(16)
  for (let i = 0; i < 4; i++) {
    x[i * 5] = sigma.readUInt32LE(i * 4)
    x[i + 1] = key.readUInt32LE(i * 4)
    x[i + 11] = key.readUInt32LE(i * 4 + 16)
  }
  const mix = (a: number, b: number, c: number, d: number) => {
    const turn = (to: number, p: number, q: number, by: number) => { const sum = (x[p]! + x[q]!) >>> 0; x[to]! ^= (sum << by) | (sum >>> (32 - by)) }
    turn(b, a, d, 7); turn(c, b, a, 9); turn(d, c, b, 13); turn(a, d, c, 18)
  }
  for (let round = 0; round < 10; round++) {
    mix(0, 4, 8, 12); mix(5, 9, 13, 1); mix(10, 14, 2, 6); mix(15, 3, 7, 11)
    mix(0, 1, 2, 3); mix(5, 6, 7, 4); mix(10, 11, 8, 9); mix(15, 12, 13, 14)
  }
  const out = Buffer.alloc(32)
  for (const [i, at] of [0, 5, 10, 15, 6, 7, 8, 9].entries()) out.writeUInt32LE(x[at]!, i * 4)
  return out
}

const RAW = Buffer.from('302a300506032b656e032100', 'hex')
const CONTEXT = { protocol: 'orca-mobile-e2ee', initiator: 'mobile', responder: 'desktop', transport: 'direct' }
const TIMEOUT = 15_000

const secret = (mine: KeyObject, theirs: Buffer) =>
  boxKey(diffieHellman({ privateKey: mine, publicKey: createPublicKey({ key: Buffer.concat([RAW, theirs]), format: 'der', type: 'spki' }) }))
export function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519')
  return { privateKey, publicKeyB64: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64') }
}

/** Keys that both ends reach from what they said to each other: whoever changes a word of it ends with others. */
export function agree(hello: any, ready: any, privateKey: KeyObject, theirKeyB64: string) {
  const text = (value: string) => Buffer.from(value), raw = (value: string) => Buffer.from(value, 'base64')
  const list = (values: string[]) => Buffer.concat([uint32(values.length), ...values.flatMap(v => [uint32(text(v).length), text(v)])])
  const context = (side: string): [string, Buffer][] => [
    ...Object.entries(CONTEXT).map(([name, value]): [string, Buffer] => [`${side}.context.${name}`, text(value)]), [`${side}.context.relay-host-id`, text('')],
  ]
  const fields: [string, Buffer][] = [
    ['domain', text('orca-mobile-e2ee/v2/transcript')],
    ['mobile-to-desktop.type', text(hello.type)], ['mobile-to-desktop.version', uint32(2)],
    ['mobile-to-desktop.client-public-key', raw(hello.clientPublicKeyB64)], ['mobile-to-desktop.client-nonce', raw(hello.clientNonceB64)],
    ['mobile-to-desktop.capabilities.framing', Buffer.concat([uint32(1), uint32(2)])],
    ['mobile-to-desktop.capabilities.payload-kinds', list(hello.capabilities.payloadKinds)],
    ['mobile-to-desktop.capabilities.ciphers', list(hello.capabilities.ciphers)],
    ...context('mobile-to-desktop'),
    ['desktop-to-mobile.type', text(ready.type)], ['desktop-to-mobile.version', uint32(2)],
    ['desktop-to-mobile.desktop-public-key', raw(ready.desktopPublicKeyB64)],
    ['desktop-to-mobile.client-nonce-echo', raw(ready.clientNonceB64)], ['desktop-to-mobile.desktop-nonce', raw(ready.desktopNonceB64)],
    ['desktop-to-mobile.selection.framing', uint32(2)], ['desktop-to-mobile.selection.payload-kinds', list(ready.selection.payloadKinds)],
    ['desktop-to-mobile.selection.cipher', text(ready.selection.cipher)],
    ...context('desktop-to-mobile'),
  ]
  const transcript = sha256(...fields.flatMap(([name, value]) => [uint32(name.length), text(name), uint32(value.length), value]))
  const salt = sha256(text('orca-mobile-e2ee/v2/salt\0'), raw(hello.clientNonceB64), raw(ready.desktopNonceB64))
  const keys = Buffer.from(hkdfSync('sha256', secret(privateKey, raw(theirKeyB64)), salt, Buffer.concat([text('orca-mobile-e2ee/v2/session\0'), transcript]), 96))
  return { transcript: transcript.toString('base64'), toOrca: keys.subarray(0, 32), toPhone: keys.subarray(32, 64), session: keys.subarray(64) }
}

/** Seals each frame with its number, so none can be repeated or reordered. `side` is 0 for the phone and 1 for Orca. */
export function channel(out: Buffer, into: Buffer, session: Buffer, side = 0) {
  let sent = 0n, received = 0n
  const count = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(n); return b }
  const head = (direction: number, n: bigint) => ({
    iv: Buffer.concat([session.subarray(0, 2), Buffer.from([2, direction << 1]), count(n)]),
    aad: Buffer.concat([session, Buffer.from([direction, 0]), count(n)]),
  })
  return {
    seal(value: unknown) {
      const { iv, aad } = head(side, sent++), cipher = createCipheriv('aes-256-gcm', out, iv).setAAD(aad)
      const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
    },
    open(frame: string) {
      const bytes = Buffer.from(frame, 'base64'), { iv, aad } = head(1 - side, received)
      if (!bytes.subarray(0, 12).equals(iv)) throw new Error('A frame is out of order')
      const decipher = createDecipheriv('aes-256-gcm', into, iv).setAAD(aad).setAuthTag(bytes.subarray(12, 28))
      const body = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()
      received++
      return JSON.parse(body)
    },
  }
}

/** One connection for a few calls, closed at the end. */
async function connected<T>({ endpoint, deviceToken, publicKeyB64 }: Pairing, use: (call: (method: string, params: unknown) => Promise<any>) => Promise<T>): Promise<T> {
  const socket = new WebSocket(endpoint), queue: string[] = []
  let wake = () => {}, failure: Error | undefined
  const fail = (message: string) => { failure ??= new Error(message); wake() }
  socket.onmessage = e => { if (typeof e.data === 'string') { queue.push(e.data); wake() } }
  socket.onerror = () => fail('Orca cannot be reached')
  socket.onclose = () => fail('Orca closed the connection')
  const timer = setTimeout(() => fail('Orca does not answer'), TIMEOUT)
  const next = async () => {
    while (!queue.length) {
      if (failure) throw failure
      await new Promise<void>(resolve => { wake = resolve })
    }
    return queue.shift()!
  }
  try {
    await new Promise<void>(resolve => { wake = resolve; socket.onopen = () => resolve() })
    if (failure) throw failure
    const mine = keyPair()
    const hello = {
      type: 'e2ee_hello', v: 2, clientPublicKeyB64: mine.publicKeyB64, clientNonceB64: randomBytes(32).toString('base64'),
      capabilities: { framing: [2], payloadKinds: ['text', 'binary'], ciphers: ['aes-256-gcm'] }, context: CONTEXT,
    }
    socket.send(JSON.stringify(hello))
    const ready = JSON.parse(await next())
    if (ready.type !== 'e2ee_ready' || ready.v !== 2 || ready.clientNonceB64 !== hello.clientNonceB64 || ready.selection?.cipher !== 'aes-256-gcm') {
      throw new Error('This Orca does not speak the same protocol')
    }
    if (ready.desktopPublicKeyB64 !== publicKeyB64) throw new Error('This is not the Orca it was paired with')
    const { transcript, toOrca, toPhone, session } = agree(hello, ready, mine.privateKey, publicKeyB64), { seal, open } = channel(toOrca, toPhone, session)
    socket.send(seal({ type: 'e2ee_auth', v: 2, transcriptHashB64: transcript, deviceToken }))
    const reply = open(await next())
    if (reply.type !== 'e2ee_authenticated' || reply.transcriptHashB64 !== transcript) throw new Error('Orca no longer accepts this pairing. Pair again')
    const call = async (method: string, params: unknown) => {
      const id = randomUUID()
      socket.send(seal({ id, method, params }))
      for (;;) {
        const answer = open(await next())
        if (answer.id !== id) continue
        if (!answer.ok) throw new Error(`${method}: ${answer.error?.message ?? 'refused'}`)
        return answer.result
      }
    }
    // Orca hides its chats from a phone that does not say it can read them.
    await call('runtime.clientCapabilities.update', { clientCapabilities: ['agent-session.structured.v1'] })
    return await use(call)
  } finally {
    clearTimeout(timer)
    socket.onclose = null
    socket.close()
  }
}

export interface OnScreen { id: string; steps: Asked[] }

const canonical = (value: any): string =>
  Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  : JSON.stringify(value ?? null)

async function find(call: (method: string, params: unknown) => Promise<any>, session: string) {
  const { page, fence } = await call('agentSession.history', { sessionId: session, direction: 'tail', limit: 100 })
  const item = page.items.findLast((i: any) => i.body?.kind === 'question' && i.body.resolution?.state === 'pending')
  if (!item) return null
  const { questions, question, options, freeTextQuestionId } = item.body
  const list: any[] = questions ?? [{ id: freeTextQuestionId ?? 'q1', question, options, freeTextQuestionId }]
  return {
    item, list, fence: page.fence ?? fence ?? null,
    // Orca counts the changes of a question, so this names the very words that were on screen.
    id: `${item.itemId}@${item.revision}`,
    steps: list.map((q): Asked => ({ question: q.question, options: q.options.map((o: any) => o.label), ...subsOf(q.options), several: !!q.multiSelect, fixed: !q.freeTextQuestionId })),
  }
}

/** What a chat has on screen, or null. */
export const onScreen = (pairing: Pairing, session: string) => connected(pairing, async (call): Promise<OnScreen | null> => {
  const now = await find(call, session)
  return now && { id: now.id, steps: now.steps }
})

/** Answers it, only if it is still the same. */
export const answerOnScreen = (pairing: Pairing, session: string, id: string, replies: Reply[]) => connected(pairing, async call => {
  const now = await find(call, session)
  if (now?.id !== id) throw new Error('The question has changed')
  const fields = {
    itemId: now.item.itemId, expectedRevision: now.item.revision,
    answers: now.list.map((q, i) => ({ questionId: q.id, optionIds: (replies[i]?.options ?? []).map(o => q.options[o].id), ...(replies[i]?.text && { other: replies[i].text }) })),
  }
  const payloadFingerprint = createHash('sha256').update(canonical({ method: 'agentSession.respondTo:question', sessionId: session, fields })).digest('hex')
  const reply = await call('agentSession.respondToQuestion', {
    envelope: { sessionId: session, clientOperationId: `${Date.now()}-${randomUUID().replaceAll('-', '')}`, expectedRuntimeFence: now.fence, payloadFingerprint }, ...fields,
  })
  if (!reply.ok) throw new Error(`Orca refused the answer: ${reply.refusal?.message ?? reply.refusal?.code ?? 'no reason'}`)
})
