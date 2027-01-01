import { execFile, spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { promisify } from 'node:util'
import type { Config } from './config.ts'

/** The programs that run agents, as the config names them. */
export const HOSTS = ['orca', 't3'] as const
export type Host = typeof HOSTS[number]

const root = join(import.meta.dirname, '..')
const output = async (command: string, ...args: string[]) => (await promisify(execFile)(command, args, { timeout: 60_000, maxBuffer: 32 << 20 })).stdout

/** On a Mac its command may live only inside the app. */
async function tailscale() {
  for (const command of ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']) {
    try {
      const status = JSON.parse(await output(command, 'status', '--json'))
      if (status.BackendState === 'Running') return { command, status }
      break
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break }
  }
  throw new Error('Tailscale is not on. Install it from https://tailscale.com/download, turn it on and run this again. For a deck without it, see Sign-in in docs/configuration.md')
}
/** The ports `tailscale serve` has in use. */
const taken = async (command: string) => Object.keys(JSON.parse(await output(command, 'serve', 'status', '--json')).TCP ?? {}).map(Number)

const free = (port: number) => new Promise<boolean>(resolve => {
  const probe = createServer().on('error', () => resolve(false)).listen(port, '127.0.0.1', () => probe.close(() => resolve(true)))
})

/** Writes the config of a new install: the address of this computer in Tailscale, for whoever is signed in to it here. */
export async function configure(path: string, source: Host) {
  const { command, status } = await tailscale(), login = status.User?.[status.Self.UserID]?.LoginName
  // A computer with a tag belongs to nobody.
  if (!login?.includes('@')) throw new Error(`Tailscale does not say who you are here. Copy config.example.json to ${path} and edit it`)
  const { extractor } = JSON.parse(readFileSync(join(root, 'config.example.json'), 'utf8')), used = await taken(command)
  let outside = 8490, port = 4180
  while (used.includes(outside)) outside++
  while (!await free(port)) port++
  const config = {
    origin: `https://${status.Self.DNSName.replace(/\.$/, '')}:${outside}`,
    port,
    logins: [login],
    language: Intl.DateTimeFormat().resolvedOptions().locale.startsWith('es') ? 'es' : 'en',
    [source]: {},
    ...(await output(extractor[0], '--version').then(() => ({ extractor }), () => ({}))),
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  console.log(`Settings are in ${path}`)
  if ('extractor' in config) console.log(`Claude picks out the questions of your agents, and that counts against your plan. To turn it off, remove "extractor" there`)
}

/** Another program next to the one that is there. */
export function add(path: string, source: Host) {
  const config = JSON.parse(readFileSync(path, 'utf8'))
  if (config[source]) return false
  writeFileSync(path, JSON.stringify({ ...config, [source]: {} }, null, 2) + '\n')
  return true
}

/** In view, because Tailscale may answer with a page to open first. */
const show = (command: string, ...args: string[]) => new Promise<boolean>(resolve => {
  spawn(command, args, { stdio: 'inherit' }).on('error', () => resolve(false)).on('exit', code => resolve(code === 0))
})

/** Puts the server on its address, for the devices in your Tailscale and nobody else. */
export async function publish({ origin, port, signIn }: Pick<Config, 'origin' | 'port' | 'signIn'>) {
  const { protocol, hostname, port: outside } = new URL(origin)
  if (signIn || protocol !== 'https:' || !hostname.endsWith('.ts.net')) return
  const { command } = await tailscale()
  if ((await taken(command)).includes(Number(outside || 443))) return
  const args = ['serve', '--bg', '--https', outside || '443', `http://127.0.0.1:${port}`]
  if (await show(command, ...args)) return
  // On Linux only root may, unless you were made its operator.
  if (process.platform === 'linux') {
    console.log(`\nsudo ${[command, ...args].join(' ')}`)
    if (await show('sudo', command, ...args)) return
  }
  throw new Error('Tailscale did not take the address. Run this again once it does')
}

async function plugin([command, ...first]: string[], ...args: string[]) {
  const reply = await output(command!, ...first, 'plugin', ...args, '--json').catch(error => error.stdout || '')
  try { return JSON.parse(reply) } catch { return { ok: false, error: { message: 'Orca is not open, or this is not one of its terminals' } } }
}

/** Adds the panel to Orca and shows it. False when it is not there to press. */
export async function panel(command: string[]) {
  const load = ['dev', 'load', join(root, 'apps/orca')]
  let reply = await plugin(command, ...load)
  if (reply.error?.code === 'approval_required' && process.stdin.isTTY) {
    const { grants, approvalFingerprint } = reply.error.data
    console.log(`\nThe panel for Orca:\n${[grants.executionDescription, ...grants.capabilities.map((c: any) => c.description)].map(line => `- ${line}`).join('\n')}`)
    const ask = createInterface({ input: process.stdin, output: process.stdout }), said = await ask.question('Add it? [Y/n] ')
    ask.close()
    if (/^n/i.test(said.trim())) return false
    reply = await plugin(command, ...load, '--approve', approvalFingerprint)
  }
  if (reply.ok) reply = await plugin(command, 'open', reply.result.pluginKey)
  if (!reply.ok) console.log(`\nNo panel in Orca: ${reply.error?.message.split('\n')[0]}`)
  return Boolean(reply.ok)
}
