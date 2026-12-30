export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

async function call(path, body) {
  const response = await fetch(`/api/${path}`, body && {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  })
  const reply = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(response.status, reply.error)
  return reply
}

export const getDeck = () => call('deck')
export const getDetail = id => call(`cards/${id}/detail`)
export const act = (id, action, body = {}) => call(`cards/${id}/${action}`, body)

const decode = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const encode = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** Signs the challenge that stands for one answer. The first time, it creates the passkey. */
export async function confirm({ challenge, id }) {
  const common = { challenge: decode(challenge), timeout: 60_000 }
  const credential = id
    ? await navigator.credentials.get({
      publicKey: { ...common, allowCredentials: [{ type: 'public-key', id: decode(id) }], userVerification: 'required' },
    })
    : await navigator.credentials.create({
      publicKey: {
        ...common,
        rp: { name: 'Decklane' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Decklane', displayName: 'Decklane' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      },
    })
  const { response } = credential
  return call('passkey', {
    challenge, id: credential.id, clientData: encode(response.clientDataJSON),
    ...(id
      ? { authData: encode(response.authenticatorData), signature: encode(response.signature) }
      : { authData: encode(response.getAuthenticatorData()), key: encode(response.getPublicKey()) }),
  })
}
