import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto'

/** Checks WebAuthn answers. One passkey, always with user verification (Face ID, Touch ID or PIN). */

export interface Passkey { id: string; key: string }
export interface ClientResponse {
  id?: unknown; clientData?: unknown; authData?: unknown; signature?: unknown; key?: unknown
}

const bytes = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('Bad passkey data')
  return Buffer.from(value, 'base64url')
}
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest()

function check(response: ClientResponse, type: string, challenge: string, origin: string) {
  const clientData = bytes(response.clientData)
  const authData = bytes(response.authData)
  const client = JSON.parse(clientData.toString('utf8'))
  if (client.type !== type || client.challenge !== challenge || client.origin !== origin || client.crossOrigin === true) {
    throw new Error('The passkey signed something else')
  }
  if (authData.length < 37 || !timingSafeEqual(authData.subarray(0, 32), sha256(new URL(origin).hostname))) {
    throw new Error('The passkey belongs to another site')
  }
  // Bit 0: user present. Bit 2: user verified.
  if ((authData[32]! & 0b101) !== 0b101) throw new Error('The passkey did not verify the user')
  return { clientData, authData }
}

export function checkNew(response: ClientResponse, challenge: string, origin: string): Passkey {
  const { authData } = check(response, 'webauthn.create', challenge, origin)
  const id = bytes(response.id)
  // The credential id also sits in the authenticator data, after the AAGUID and a two-byte length.
  if (!id.length || !authData.subarray(55, 55 + authData.readUInt16BE(53)).equals(id)) throw new Error('Bad passkey data')
  const key = bytes(response.key)
  if (createPublicKey({ key, format: 'der', type: 'spki' }).asymmetricKeyType !== 'ec') throw new Error('Unsupported passkey')
  return { id: id.toString('base64url'), key: key.toString('base64url') }
}

export function checkSigned(response: ClientResponse, challenge: string, origin: string, passkey: Passkey) {
  const { clientData, authData } = check(response, 'webauthn.get', challenge, origin)
  const key = createPublicKey({ key: Buffer.from(passkey.key, 'base64url'), format: 'der', type: 'spki' })
  if (response.id !== passkey.id || !verify('sha256', Buffer.concat([authData, sha256(clientData)]), key, bytes(response.signature))) {
    throw new Error('The passkey signature is wrong')
  }
}

/** Challenges that each stand for one answer. They work once and expire. */
export class Challenges<T> {
  #open = new Map<string, { value: T; expires: number }>()
  create(value: T, ttl = 120_000) {
    for (const [key, entry] of this.#open) if (entry.expires < Date.now()) this.#open.delete(key)
    const challenge = randomBytes(32).toString('base64url')
    this.#open.set(challenge, { value, expires: Date.now() + ttl })
    return challenge
  }
  take(challenge: unknown): T {
    const entry = typeof challenge === 'string' ? this.#open.get(challenge) : undefined
    if (!entry || entry.expires < Date.now()) throw new Error('The request expired')
    this.#open.delete(challenge as string)
    return entry.value
  }
}
