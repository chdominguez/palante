import { createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { connect } from 'node:http2'
import type { Card } from './cards.ts'
import type { Devices } from './devices.ts'
import type { Store } from './store.ts'

/** Apple's push service with a key of your own: the .p8 file, and the bundle identifier of the app as `topic`. */
export interface PushConfig { key: string; keyId: string; teamId: string; topic: string; sandbox?: boolean }
export interface Note { token: string; type: 'alert' | 'background'; collapse?: string; payload: object }
/** What Apple says to one note. It throws when Apple cannot be reached. */
export type Sender = (note: Note) => Promise<{ status: number; reason: string }>

const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const MINUTES = 60_000

export function apple({ key, keyId, teamId, topic, sandbox }: PushConfig, url = `https://api.${sandbox ? 'sandbox.' : ''}push.apple.com`): Sender {
  const secret: KeyObject = createPrivateKey(readFileSync(key))
  let pass = { text: '', at: 0 }
  // Apple wants a new one at least every hour, and not more than every 20 minutes.
  const bearer = () => {
    if (Date.now() - pass.at > 40 * MINUTES) {
      const text = `${base64({ alg: 'ES256', kid: keyId })}.${base64({ iss: teamId, iat: Math.floor(Date.now() / 1000) })}`
      pass = { text: `${text}.${sign('sha256', Buffer.from(text), { key: secret, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`, at: Date.now() }
    }
    return pass.text
  }
  return ({ token, type, collapse, payload }) => new Promise((resolve, reject) => {
    // shortcut: a connection for each note, enough for the few a person gets; keep one open if that ever changes.
    const session = connect(url), end = (done: () => void) => { session.close(); done() }
    session.on('error', reject)
    const request = session.request({
      ':method': 'POST', ':path': `/3/device/${token}`, authorization: `bearer ${bearer()}`, 'apns-topic': topic, 'apns-push-type': type,
      'apns-priority': type === 'alert' ? '10' : '5', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 86_400), ...(collapse && { 'apns-collapse-id': collapse }),
    })
    let status = 0, body = ''
    request.setEncoding('utf8').setTimeout(10_000, () => { session.destroy(); reject(new Error('Apple did not answer')) })
    request.on('response', headers => { status = Number(headers[':status']) })
    request.on('data', part => { body += part })
    request.on('error', error => end(() => reject(error)))
    request.on('end', () => end(() => {
      let reason = ''
      try { reason = JSON.parse(body).reason ?? '' } catch {}
      resolve({ status, reason })
    }))
    request.end(JSON.stringify(payload))
  })
}

/** A file inside the app. A phone whose app does not have it plays the one of iOS. */
const SOUND = 'notice.wav'

/** The same question keeps its key when its card is written again, and gets another one with each reply. */
const keyOf = (card: Card) => `${card.session || card.id}:${card.since}:${card.thread.length}`
/** The notices of an agent take each other's place, and find its card again after it is written anew. Apple takes 64 bytes. */
export const placeOf = (card: Pick<Card, 'id' | 'session'>) => (card.session || card.id).slice(-64)

export function noteOf(card: Card, badge: number): Omit<Note, 'token'> {
  const canWrite = !card.picker && !card.steps
  return {
    type: 'alert', collapse: placeOf(card),
    payload: {
      aps: { alert: { title: card.title, body: card.question }, sound: SOUND, badge, 'thread-id': 'cards', category: 'card', 'mutable-content': 1 },
      card: card.id, place: placeOf(card), write: canWrite,
      options: canWrite ? card.options.map(({ label, risky }) => ({ label, risky })) : [],
    },
  }
}

/** Tells each phone what is new, and takes back what was answered somewhere else. */
export class Pusher {
  #store: Store
  #devices: Devices
  #send: Sender
  #busy = false
  #alone = false
  #pause: number
  /** When to try again with a phone whose last note did not go out. */
  #retryAt = new Map<string, number>()
  constructor(store: Store, devices: Devices, send: Sender, pause = 30_000) {
    this.#pause = pause
    this.#store = store
    this.#devices = devices
    this.#send = send
  }

  /** Safe to call at any time: overlapping calls are dropped, and the next one sees the same. */
  async look(cards: Card[], later: Card[]) {
    if (this.#busy) return
    this.#busy = true
    try {
      // Finished work can wait until somebody looks.
      const open = cards.filter(c => c.finished === undefined)
      const phones = this.#devices.pushed()
      if (open.length && !phones.length && !this.#alone) console.error('push: no phone has given its address, so nobody gets notices. It gives it when the app opens with its alerts on')
      this.#alone = !phones.length && (this.#alone || open.length > 0)
      await Promise.all(phones.map(device => this.#tell(device, open, later, cards.length)))
    } finally { this.#busy = false }
  }

  async #tell({ id, push }: { id: string; push: string }, open: Card[], later: Card[], badge: number) {
    if ((this.#retryAt.get(id) ?? 0) > Date.now()) return
    const key = `told:${id}`, told = this.#store.read<Record<string, string>>(key)
    const now = Object.fromEntries(open.map(c => [keyOf(c), placeOf(c)]))
    // Just connected: what there is was on its screen.
    if (!told) return this.#store.write(key, now)
    const next = { ...told }, off = new Set(later.map(keyOf))
    const live = new Set(this.#store.live().map(keyOf))
    try {
      for (const card of open.filter(c => !(keyOf(c) in told))) {
        if (!await this.#deliver(id, { token: push, ...noteOf(card, badge) })) return
        next[keyOf(card)] = placeOf(card)
      }
      // An agent that is busy hides its card for a while, and that is not an answer.
      const gone = Object.keys(told).filter(k => !(k in now) && (off.has(k) || !live.has(k)))
      const places = [...new Set(gone.map(k => told[k]!))].filter(p => !Object.values(now).includes(p))
      if (places.length && !await this.#deliver(id, { token: push, type: 'background', payload: { aps: { 'content-available': 1 }, gone: places, badge } })) return
      for (const k of gone) delete next[k]
    } catch (error) {
      // What did not go out is new again the next time. A wrong key would fail for ever, and Apple shuts out who insists.
      this.#retryAt.set(id, Date.now() + this.#pause)
      console.error('push:', (error as Error).message)
    }
    if (JSON.stringify(next) !== JSON.stringify(told)) this.#store.write(key, next)
  }

  /** False when the phone is not there any more. */
  async #deliver(id: string, note: Note) {
    const { status, reason } = await this.#send(note)
    if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered') {
      this.#devices.setPush(id, undefined)
      return false
    }
    if (status !== 200) throw new Error(`Apple said ${status} ${reason}`)
    return true
  }
}
