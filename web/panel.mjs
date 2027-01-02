import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
// Orca installs a folder alone, so the one of the page, `web`, has this same file as `panel.mjs`.
const cli = ['../src/cli.ts', '../../src/cli.ts'].map(path => join(import.meta.dirname, path)).find(existsSync)

/** The server is a program of its own, and the command of the clone this folder is in does the work. */
async function palante(...args) {
  try {
    return (await run('node', [cli, ...args], { timeout: 20_000 })).stdout
  } catch (error) {
    if (error.stderr?.includes('ERR_UNKNOWN_FILE_EXTENSION')) throw new Error('Palante needs Node 24')
    throw new Error(error.stderr?.match(/Error(?: \[\w+\])?: (.*)/)?.[1] ?? (error.stderr?.trim().split('\n')[0] || error.message))
  }
}
const here = {
  status: async () => JSON.parse(await palante('status', '--json')),
  start: async () => { await palante('start'); return here.status() },
  pair: async () => JSON.parse(await palante('pair', '--json')),
}

/** On another machine it answers whoever may open the deck, which Tailscale tells it. */
const there = origin => {
  async function devices(method) {
    const response = await fetch(`${origin}/api/devices`, { method, headers: { origin }, redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null)
    const reply = await response?.json().catch(() => null)
    if (!response?.ok || !reply) throw new Error(`${new URL(origin).host}: ${reply?.error ?? 'no answer'}`)
    return reply
  }
  return { status: async () => ({ running: true, origin, devices: await devices('GET') }), pair: () => devices('POST') }
}

export default function activate(orca) {
  const address = async () => String(await orca.settings.get('address') || '')
  /** A problem goes as data: Orca keeps only the message of an error. `address` is there when another one may solve it. */
  const answer = what => async () => {
    const origin = await address()
    try {
      if (!origin && !cli) return { address: '' }
      return await (origin ? there(origin) : here)[what]()
    } catch (error) {
      return { problem: error.message, ...(origin || error.message.startsWith('No config') ? { address: origin } : {}) }
    }
  }
  for (const what of ['status', 'start', 'pair']) orca.panels.handle(what, answer(what))
  orca.panels.handle('address', async text => {
    // An address copied with its path is fine, one without https is not: the code would travel in the open.
    const url = URL.parse(/^\w+:\/\//.test(text) ? text : `https://${text}`)
    if (!url || (url.protocol !== 'https:' && url.hostname !== 'localhost')) return { insecure: true, address: text }
    await orca.settings.set('address', url.origin)
    return answer('status')()
  })
}
