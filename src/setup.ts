import { execFile, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { promisify } from 'node:util'
import { isLocal, type Config } from './config.ts'

/** The programs that run agents, as the config names them. */
export const HOSTS = ['orca', 't3'] as const
export type Host = typeof HOSTS[number]

const root = join(import.meta.dirname, '..')
const output = async (command: string, ...args: string[]) => (await promisify(execFile)(command, args, { timeout: 60_000, maxBuffer: 32 << 20 })).stdout

/** The program that is here, when nobody says which. Another program is called orca too, the screen reader of many Linux desktops: only this one speaks JSON. */
export async function installed(): Promise<Host | undefined> {
  const reply = await output('orca', 'agent', 'list', '--json').catch(error => String(error.stdout ?? ''))
  if (reply.trimStart().startsWith('{')) return 'orca'
  return output('t3', '--version').then(() => 't3' as const, () => undefined)
}

/** Undefined when it is not installed. On a Mac its command may live only inside the app, which a test puts somewhere else. */
async function tailscale() {
  for (const command of ['tailscale', process.env.YOLOOK_TAILSCALE_APP || '/Applications/Tailscale.app/Contents/MacOS/Tailscale']) {
    try {
      const status = JSON.parse(await output(command, 'status', '--json'))
      if (status.BackendState === 'Running') return { command, status }
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue }
    throw new Error('Tailscale is not on. Turn it on and run this again. For a deck without it, see Sign-in in docs/configuration.md')
  }
}
/** The ports `tailscale serve` has in use. */
const taken = async (command: string) => Object.keys(JSON.parse(await output(command, 'serve', 'status', '--json')).TCP ?? {}).map(Number)

const free = (port: number) => new Promise<boolean>(resolve => {
  const probe = createServer().on('error', () => resolve(false)).listen(port, '127.0.0.1', () => probe.close(() => resolve(true)))
})

/** The address of this computer in Tailscale, for whoever is signed in to it here. Undefined without Tailscale. */
async function address(path: string) {
  const found = await tailscale()
  if (!found) return
  const { command, status } = found, login = status.User?.[status.Self.UserID]?.LoginName
  // A computer with a tag belongs to nobody.
  if (!login?.includes('@')) throw new Error(`Tailscale does not say who you are here. Copy config.example.json to ${path} and edit it`)
  const used = await taken(command)
  let outside = 8490
  while (used.includes(outside)) outside++
  return { origin: `https://${status.Self.DNSName.replace(/\.$/, '')}:${outside}`, logins: [login] }
}

/** Writes the config of a new install. Without Tailscale, the deck is for this computer. */
export async function configure(path: string, source?: Host) {
  const { extractor } = JSON.parse(readFileSync(join(root, 'config.example.json'), 'utf8')), far = await address(path)
  let port = 4180
  while (!await free(port)) port++
  const config = {
    ...(far ?? { origin: `http://localhost:${port}` }),
    port,
    language: new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).language,
    ...(source && { [source]: {} }),
    // One that is not signed in reads nothing, and the deck would stay empty without a word.
    ...(await output(extractor[0], 'auth', 'status').then(() => ({ extractor }), () => ({}))),
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  console.log(`Settings are in ${path}`)
  if ('extractor' in config) console.log(`Claude picks out the questions of your agents, once each time one stops, and what to show of their work, about 5 times an hour for each one at work. That counts against your plan: "feed": { "command": false } there turns off the second, and removing "extractor" both`)
  else if (source) console.log('No model reads your agents yet, so only plain questions at the end of a message are found. To use one, see Extractor in docs/configuration.md')
}

/** Gives a deck that only this computer opened its address in Tailscale, once there is one. */
export async function reach(path: string) {
  const config = JSON.parse(readFileSync(path, 'utf8')), far = isLocal(config.origin) && !config.signIn && await address(path)
  if (!far) return false
  writeFileSync(path, JSON.stringify({ ...config, ...far }, null, 2) + '\n')
  return true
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
  const found = await tailscale()
  if (!found) throw new Error(`${origin} needs Tailscale. Install it from https://tailscale.com/download and run this again`)
  const { command } = found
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

/** Its id before the project had its name. Orca keeps the address of the deck under the id, and deletes it with the plugin. */
const OLD = 'local.palante'
/** The same page from a catalog, which comes alone and cannot start the server. */
const LISTED = 'chdominguez.yolook'
function keepAddress() {
  const data = process.env.ORCA_USER_DATA_PATH || join(process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'orca')
  const [from, to] = [OLD, 'local.yolook'].map(key => join(data, 'plugins-data', key, 'settings.json')) as [string, string]
  if (existsSync(from) && !existsSync(to)) cpSync(from, to)
}

/** Adds the deck to Orca and shows it. False when it is not there to press. */
export async function panel(command: string[]) {
  // The page needs Orca 1.4.330. An older one refuses it, and gets the panel with the code for a phone. Both have the same key, so only one stays.
  const [page, side] = [join(root, 'web'), join(root, 'apps/orca')]
  keepAddress()
  await plugin(command, 'dev', 'unload', side)
  let load = ['dev', 'load', page], reply = await plugin(command, ...load)
  if (!reply.ok && reply.error?.code !== 'approval_required') {
    await plugin(command, 'dev', 'unload', page)
    load = ['dev', 'load', side]
    reply = await plugin(command, ...load)
  }
  if (reply.error?.code === 'approval_required' && process.stdin.isTTY) {
    const { grants, approvalFingerprint } = reply.error.data
    console.log(`\nYolook in Orca:\n${[grants.executionDescription, ...grants.capabilities.map((c: any) => c.description)].map(line => `- ${line}`).join('\n')}`)
    const ask = createInterface({ input: process.stdin, output: process.stdout }), said = await ask.question('Add it? [Y/n] ')
    ask.close()
    if (/^n/i.test(said.trim())) return false
    reply = await plugin(command, ...load, '--approve', approvalFingerprint)
  }
  if (reply.ok) {
    // Only now, so that there is always one: a folder loaded from another clone, and a copy.
    for (const remove of [['dev', 'unload', OLD], ['uninstall', OLD], ['uninstall', LISTED]]) await plugin(command, ...remove)
    reply = await plugin(command, 'open', reply.result.pluginKey)
  }
  if (!reply.ok) console.log(`\nNot in Orca: ${reply.error?.message.split('\n')[0]}`)
  return Boolean(reply.ok)
}

/** What keeps the server on, for the service manager of this system: with the clone, the Node and the programs that are found here now. */
export function service(system: string = process.platform) {
  const cli = join(root, 'src/cli.ts'), paths = process.env.PATH ?? ''
  if (system === 'darwin') {
    const text = (value: string) => `<string>${value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</string>`
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key>${text('yolook')}
  <key>ProgramArguments</key><array>${[process.execPath, cli, 'serve'].map(text).join('')}</array>
  <key>EnvironmentVariables</key><dict><key>PATH</key>${text(paths)}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>Umask</key><integer>63</integer>
</dict></plist>`
  }
  const text = (value: string) => `"${value.replaceAll('%', '%%').replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
  return readFileSync(join(root, 'deploy/yolook.service'), 'utf8').trim()
    .replace(/^#.*\n/gm, '')
    .replace(/^ExecStart=.*/m, () => `ExecStart=${[process.execPath, cli].map(text).join(' ')} serve`)
    .replace(/^Environment=PATH=.*/m, () => `Environment=${text(`PATH=${paths}`)}`)
}
