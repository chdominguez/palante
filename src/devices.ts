import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Store } from './store.ts'

export interface Device { id: string; name: string; login: string; since: number; seen: number; /** Where Apple finds it, when it takes notices. */ push?: string; /** That address came with the login of its owner, and not with the token of the phone. */ open?: true }

const MINUTES = 5
/** A phone that never had a token, or lost it. No digest is this short, so nobody gets in with it. */
const OPEN = 'device:open-'
export const secret = (bytes = 32) => randomBytes(bytes).toString('base64url')
export const digest = (text: string) => createHash('sha256').update(text).digest('base64url')
export const clean = (name: unknown, most = 60) => (typeof name === 'string' ? name.replace(/\p{C}/gu, '').trim().slice(0, most) : '')
/** Set once its owner removes a phone. */
const closed = (login: string) => `closed:${login}`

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
    this.#store.write(`device:${digest(token)}`, { id: randomUUID().slice(0, 8), name: clean(name) || 'Phone', login, since: now, seen: now } satisfies Device)
    return token
  }

  /** Read on every request, so removing a device, or its login from the config, takes effect at once. */
  find(token: string): Device | null {
    const key = `device:${digest(token)}`, device = this.#store.read<Device>(key)
    if (!device || (device.login && !this.#logins.has(device.login))) return null
    if (Date.now() - device.seen > 3_600_000) this.#store.write(key, { ...device, seen: Date.now() })
    return device
  }

  /** Undefined when it does not want notices any more. */
  setPush(id: string, push: string | undefined) {
    for (const [key, d] of this.#store.all<Device>('device:')) {
      // A phone that was connected again keeps its address, and would be told twice.
      if (d.id !== id && push && d.push === push) this.#silence(key, d)
      if (d.id === id && !push) this.#silence(key, d)
      else if (d.id === id && (d.push !== push || d.open)) {
        // Another phone had taken this entry for the one it was: it gets its own.
        if (d.open && d.push !== push) {
          const other = { ...d, id: randomUUID().slice(0, 8), name: 'Phone' }, told = this.#store.read(`told:${id}`)
          this.#store.write(OPEN + randomUUID(), other)
          if (told) this.#store.write(`told:${other.id}`, told)
        }
        this.#store.write(key, { ...d, push, open: undefined })
      }
    }
  }
  #silence(key: string, d: Device) {
    if (key.startsWith(OPEN)) this.#store.forget(key)
    else if (d.push) this.#store.write(key, { ...d, push: undefined, open: undefined })
    this.#store.forget(`told:${d.id}`)
  }

  /**
   * The same for a phone that comes with the login of its owner: it was connected by its address alone, or cannot read its token any more.
   * It may see every card already, so this opens nothing. False for an address that is not known once a phone was removed: nobody can tell
   * whether it is that one, which does not come back by itself. It has to be connected with a code.
   */
  setOpenPush(login: string, push: string | undefined, name?: unknown): boolean {
    const mine = this.#store.all<Device>('device:').filter(([, d]) => !d.login || d.login === login)
    if (!push) {
      // shortcut: it does not say which one it is, so all of this login that came without a token go quiet, and come back when they are opened. Send the old address if people have several.
      for (const [key, d] of mine) if (d.open) this.#silence(key, d)
      return true
    }
    if (mine.some(([, d]) => d.push === push)) return true
    if (this.#store.read(closed(login)) || this.#store.read(closed(''))) return false
    // The one it was before it lost its token, when there is no doubt: it has no notices, and a phone that still has its token was seen within the hour that it was used.
    const label = clean(name), now = Date.now()
    const before = mine.filter(([, d]) => !d.push && now - d.seen > 2 * 3_600_000 && (!label || d.name === label))
    const [key, d] = before.length === 1 ? before[0]! : [OPEN + randomUUID(), { id: randomUUID().slice(0, 8), name: label || 'Phone', login, since: now, seen: now }]
    this.setPush('', push)
    this.#store.write(key, { ...d, push, open: true } satisfies Device)
    return true
  }
  /** Only the ones that may still open the deck. */
  pushed(): { id: string; push: string }[] {
    return this.list().flatMap(({ id, push, login }) => (push && (!login || this.#logins.has(login)) ? [{ id, push }] : []))
  }

  list(): Device[] { return this.#store.all<Device>('device:').map(([, d]) => d).sort((a, b) => b.since - a.since) }

  /** Unless it leaves by itself, no phone of that login gets notices any more without a code. */
  remove(id: string, itself = false): boolean {
    const found = this.#store.all<Device>('device:').find(([, d]) => d.id === id)
    if (found) this.#store.forget(found[0])
    if (found && !itself) this.#store.write(closed(found[1].login), Date.now())
    this.#store.forget(`told:${id}`)
    return !!found
  }
}
