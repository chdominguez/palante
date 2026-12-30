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

export const signOut = () => call('signout', {})
export const getDevices = () => call('devices')
export const offerDevice = () => call('devices', {})
export const removeDevice = id => call(`devices/${id}/remove`, {})
export const getDeck = () => call('deck')
export const getDetail = id => call(`cards/${id}/detail`)
/** Sends a phrase and gets back its words and what they ask of the card. */
export async function transcribe(pcm, card = '', partial = false) {
  const response = await fetch(`/api/hear/${card}${partial ? '?partial' : ''}`, { method: 'POST', body: pcm, headers: { 'content-type': 'audio/l16' } })
  if (!response.ok) throw new ApiError(response.status, 'hear')
  return response.json()
}
export const act = (id, action, body = {}) => call(`cards/${id}/${action}`, body)
