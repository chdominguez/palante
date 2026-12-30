import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Store } from './store.ts'

export interface Device { id: string; name: string; login: string; since: number; seen: number }

const MINUTES = 5
export const secret = (bytes = 32) => randomBytes(bytes).toString('base64url')
export const digest = (text: string) => createHash('sha256').update(text).digest('base64url')

/**
 * Phones with the app. A code, shown as a QR, works once and for a few minutes; the app trades it for a token of its own.
 * Only digests are kept, so neither can be read back from here.
 */
export class Devices {
  #store: Store
  #origin: string
  #logins: Set<string>
  constructor(store: Store, origin: string, logins: string[]) {
    this.#store = store
    this.#origin = origin
    this.#logins = new Set(logins.map(l => l.toLowerCase()))
  }

  /** The code goes after the #, which browsers never send: opened in one, this is just the deck. */
  offer(login = '') {
    const now = Date.now(), code = secret(16), until = now + MINUTES * 60_000
    for (const [key, old] of this.#store.all<{ until: number }>('pair:')) if (old.until < now) this.#store.forget(key)
    this.#store.write(`pair:${digest(code)}`, { login, until })
    return { url: `${this.#origin}/#pair=${code}`, until }
  }

  /** The token of a new device, or null when the code is spent, old or made up. */
  redeem(code: unknown, name: unknown): string | null {
    if (typeof code !== 'string') return null
    const key = `pair:${digest(code)}`, found = this.#store.read<{ login: string; until: number }>(key)
    this.#store.forget(key)
    return found && found.until > Date.now() ? this.add(name, found.login) : null
  }

  add(name: unknown, login = ''): string {
    const token = secret(), now = Date.now()
    const label = typeof name === 'string' ? name.replace(/\p{C}/gu, '').trim().slice(0, 60) : ''
    this.#store.write(`device:${digest(token)}`, { id: randomUUID().slice(0, 8), name: label || 'Phone', login, since: now, seen: now } satisfies Device)
    return token
  }

  /** Read on every request, so removing a device, or its login from the config, takes effect at once. */
  find(token: string): Device | null {
    const key = `device:${digest(token)}`, device = this.#store.read<Device>(key)
    if (!device || (device.login && !this.#logins.has(device.login))) return null
    if (Date.now() - device.seen > 3_600_000) this.#store.write(key, { ...device, seen: Date.now() })
    return device
  }

  list(): Device[] { return this.#store.all<Device>('device:').map(([, d]) => d).sort((a, b) => b.since - a.since) }

  remove(id: string): boolean {
    const found = this.#store.all<Device>('device:').find(([, d]) => d.id === id)
    if (found) this.#store.forget(found[0])
    return !!found
  }
}
