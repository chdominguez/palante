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
