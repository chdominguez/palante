import { Buffer } from 'node:buffer'
import panel from './panel.mjs'

/** What fits in one message to the page, once it is text. */
const PIECE = 700 << 10, REPLY = 1_000_000, MAX = 20 << 20
const SYSTEM = { darwin: 'Macintosh', win32: 'Windows' }[process.platform] ?? 'Linux'

/** The page has no network: what it asks for goes from here, and only to the server of Palante. */
export default function activate(orca) {
  const answers = new Map()
  // Starting the server, its address and a code for a phone are the same as in the panel.
  panel({ settings: orca.settings, panels: { handle: (what, answer) => { answers.set(what, answer); orca.panels.handle(what, answer) } } })

  let mine   // where the server of this machine is, from the last time it was asked
  async function find() {
    const address = String(await orca.settings.get('address') || '')
    if (address || mine) return { origin: address || mine }
    const status = await answers.get('status')()
    if (status.running) mine = status.origin
    return mine ? { origin: mine } : { closed: status }
  }

  /** The reply of the server, or why there is none: `closed` when it is not running, nothing when it does not answer. */
  async function ask(path, signal, init = {}) {
    const { origin, closed } = await find()
    if (closed) return { closed }
    const url = URL.parse(`${origin}/api/${path}`)
    // Nothing that comes from the page chooses another place.
    if (url?.origin !== origin || !url.pathname.startsWith('/api/')) return { status: 400 }
    try {
      return { response: await fetch(url, { ...init, headers: { origin, 'user-agent': `Orca (${SYSTEM})`, ...init.headers }, redirect: 'error', signal }) }
    } catch {
      signal.throwIfAborted()
      mine = undefined
      const again = await find()
      return again.closed ? again : {}
    }
  }

  orca.panels.handle('api', async ({ path, body }, { signal }) => {
    const { response, ...none } = await ask(path, signal, body && { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    if (!response) return none
    const text = await response.text()
    return text.length > REPLY ? { status: 413, text: '{}' } : { status: response.status, text }
  })

  let held = {}   // the last file that came whole, to give the rest of it
  orca.panels.handle('file', async ({ path, start = 0 }, { signal }) => {
    if (!/^(cards|posts)\/[^/?#]+\/files\/\w+(\?raw)?$/.test(path)) return { status: 400 }
    if (held.path !== path || !start) {
      held = {}
      const { response, ...none } = await ask(path, signal, { headers: { range: `bytes=${start}-${start + PIECE - 1}` } })
      if (!response?.ok) return response ? { status: response.status } : none
      const type = response.headers.get('content-type') ?? '', size = Number(response.headers.get('content-range')?.split('/')[1] ?? response.headers.get('content-length'))
      if (size > MAX) {
        await response.body?.cancel()
        return { status: 413 }
      }
      const data = Buffer.from(await response.arrayBuffer())
      if (response.status === 206) return { status: 200, type, size, data: data.toString('base64') }
      held = { path, type, data }
    }
    return { status: 200, type: held.type, size: held.data.length, data: held.data.subarray(start, start + PIECE).toString('base64') }
  })

  const coming = new Map()   // files on their way from the page, in pieces
  orca.panels.handle('upload', async ({ id, name, data, last }, { signal }) => {
    for (const [other, { at }] of coming) if (Date.now() - at > 60_000) coming.delete(other)
    const file = coming.get(id) ?? { pieces: [], size: 0 }, piece = Buffer.from(data, 'base64')
    file.at = Date.now()
    file.pieces.push(piece)
    file.size += piece.length
    if (file.size > MAX) {
      coming.delete(id)
      return { status: 413 }
    }
    coming.set(id, file)
    if (!last) return { status: 200 }
    coming.delete(id)
    const { response, ...none } = await ask(`files?name=${encodeURIComponent(name)}`, signal, { method: 'POST', body: Buffer.concat(file.pieces), headers: { 'content-type': 'application/octet-stream' } })
    return response ? { status: response.status, text: await response.text() } : none
  })
}
