import { host } from './host.js'

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

const said = ({ status, reply }) => {
  if (status >= 400) throw new ApiError(status, reply.error)
  return reply
}
const call = async (path, body) => said(await host.call(path, body))

export const signOut = () => call('signout', {})
export const getDevices = () => call('devices')
export const offerDevice = () => call('devices', {})
export const removeDevice = id => call(`devices/${id}/remove`, {})
/** With a feed it brings that too. `after` names the deck that is here, and then it waits for another and gives nothing when there is none. */
export const getDeck = after => call(`deck${host.feed ? `?feed${after ? `&after=${after}` : ''}` : ''}`)
export const see = posts => call('seen', { posts })
export const getNow = () => call('now')
/** The last message of an agent. */
export const getSaid = id => call(`now/${id}`)
export const getDetail = id => call(`cards/${id}/detail`)
/** Sends a phrase and gets back its words and what they ask of the card, or the repo they name when it is a `task`. */
export async function transcribe(pcm, card = '', as = '') {
  const response = await fetch(`/api/hear/${card}${as && `?${as}`}`, { method: 'POST', body: pcm, headers: { 'content-type': 'audio/l16' } })
  if (!response.ok) throw new ApiError(response.status, 'hear')
  return response.json()
}
export const getRepos = () => call('repos')
export const getPrograms = () => call('programs')
/** What a name for a project, or the path of a folder, would give. Nothing is made yet. */
export const findProject = name => call('projects', { name })
/** Brings the repo of an address. It comes back at once, and `getClone` says how far it is. */
export const cloneRepo = url => call('clones', { url })
export const getClone = id => call(`clones/${id}`)
/** Also puts away one that failed. */
export const cancelClone = id => call(`clones/${id}/cancel`, {})
export const launch = (repo, task, choice, files) => call('launches', { repo, task, files, ...choice })
/** Sends a file, to name it later with the words it goes with. */
export const upload = async file => said(await host.upload(file))
export const undoLaunch = id => call(`launches/${id}/undo`, {})
export const retryLaunch = id => call(`launches/${id}/retry`, {})
export const act = (id, action, body = {}) => call(`cards/${id}/${action}`, body)
