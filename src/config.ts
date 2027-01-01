import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Limits } from './files.ts'
import type { Work } from './now.ts'
import type { PushConfig } from './push.ts'
import { PROVIDERS, type Client } from './signin.ts'

export interface Config {
  /** Public address the browser uses. Requests for any other host are refused. */
  origin: string
  port: number
  /** Who may open the deck: Tailscale logins, or `github:name` and `google:address` with `signIn`. */
  logins: string[]
  /** Accounts elsewhere to sign in with. When it is set, the Tailscale login no longer counts. */
  signIn?: Record<string, Client>
  /** Name the agents use for you, so a question can say "you" instead. */
  owner: string
  language: 'en' | 'es'
  undoSeconds: number
  laterMinutes: number
  orca?: { command: string[]; agent: string; exclude: string[]; maxAgeDays: number }
  /** T3 Code on this machine: its command, and the address of its server. */
  t3?: { command: string[]; url: string }
  /** Command that turns a message into a decision. {prompt} and {schema} are replaced; the message goes to stdin. */
  extractor?: string[]
  /** Command that chooses what a card shows before its options. Unless it says another, the same as `extractor` when that one takes its orders from here, in `{prompt}`. False leaves it to the rules. */
  screens?: string[] | false
  /** How long a model may take to answer one of those two. 120 unless it says another. */
  modelSeconds?: number
  /** What a card takes of the files an agent names: `LIMITS` in src/files.ts, where these do not say another. */
  limits?: Partial<Limits>
  /** Address of a speech server with the OpenAI transcription endpoint. Without it there is no auto voice. */
  transcriber?: string
  /** Where the times of the running work come from, see src/now.ts. */
  work?: Partial<Work>
  /** Folder where new projects go. Without it, only the repos that exist can be chosen. */
  projects?: string
  /** Notices that arrive at once, through Apple. Without it the app looks for new cards now and then. */
  push?: PushConfig
  stateDir: string
}

const NAMES = ['palante', 'decklane']
/** Where a file is, or would go. The project had another name once, and what was saved under it still counts. */
function home(env: string, fallback: string, file: (name: string) => string) {
  const places = NAMES.map(name => join(process.env[env] || join(homedir(), fallback), name, file(name)))
  return places.find(p => existsSync(p)) ?? places[0]!
}
export const configPath = () => process.env.PALANTE_CONFIG || process.env.DECKLANE_CONFIG || home('XDG_CONFIG_HOME', '.config', () => 'config.json')
export function databasePath(stateDir: string) {
  const places = NAMES.map(name => join(stateDir, `${name}.db`))
  return places.find(p => existsSync(p)) ?? places[0]!
}

/** Secrets come from the service manager, never from the config file. */
function clients(path: string, raw: unknown): Record<string, Client> {
  return Object.fromEntries(Object.entries(raw as Record<string, any>).map(([name, value]) => {
    if (!Object.hasOwn(PROVIDERS, name) || typeof value?.clientId !== 'string') throw new Error(`${path}: "signIn" takes github or google, each with a "clientId"`)
    const file = join(process.env.CREDENTIALS_DIRECTORY ?? '', `${name}-secret`)
    if (!process.env.CREDENTIALS_DIRECTORY || !existsSync(file)) throw new Error(`Sign-in with ${name} needs the systemd credential "${name}-secret"`)
    return [name, { id: value.clientId, secret: readFileSync(file, 'utf8').trim() }]
  }))
}

/** The key stays in a file of its own that nobody else can read. */
function pushing(path: string, raw: any): PushConfig {
  for (const name of ['key', 'keyId', 'teamId', 'topic']) if (typeof raw[name] !== 'string' || !raw[name]) throw new Error(`${path}: "push" needs "${name}"`)
  const key = raw.key.replace(/^~(?=\/|$)/, homedir())
  if (!existsSync(key)) throw new Error(`${path}: no key for "push" at ${key}`)
  if (statSync(key).mode & 0o077) throw new Error(`Others can read ${key}. Run: chmod 600 ${key}`)
  return { key, keyId: raw.keyId, teamId: raw.teamId, topic: raw.topic, sandbox: raw.sandbox === true }
}

/** Without `secrets` there is no sign-in either, for commands that serve nothing: only the service can read them. */
export function loadConfig(path = configPath(), secrets = true): Config {
  if (!existsSync(path)) throw new Error(`No config at ${path}. Run: node setup.js`)
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof raw.origin !== 'string' || new URL(raw.origin).origin !== raw.origin) {
    throw new Error(`${path}: "origin" must be the address you open, like https://box.example.ts.net:8490`)
  }
  if (!Array.isArray(raw.logins) || !raw.logins.length) throw new Error(`${path}: "logins" must list who may open the deck`)
  return {
    origin: raw.origin,
    port: raw.port ?? 4180,
    logins: raw.logins,
    signIn: secrets && raw.signIn ? clients(path, raw.signIn) : undefined,
    owner: raw.owner ?? '',
    language: raw.language === 'es' ? 'es' : 'en',
    undoSeconds: raw.undoSeconds ?? 5,
    laterMinutes: raw.laterMinutes ?? 60,
    orca: raw.orca && { command: ['orca'], agent: 'claude', exclude: [], maxAgeDays: 7, ...raw.orca },
    t3: raw.t3 && { command: ['t3'], url: 'http://127.0.0.1:3773', ...raw.t3 },
    extractor: raw.extractor,
    screens: raw.screens ?? (raw.extractor?.some((word: string) => word.includes('{prompt}')) ? raw.extractor : false),
    modelSeconds: raw.modelSeconds,
    limits: raw.limits,
    transcriber: raw.transcriber && new URL(raw.transcriber).href,
    work: raw.work,
    push: secrets && raw.push ? pushing(path, raw.push) : undefined,
    projects: raw.projects?.replace(/^~(?=\/|$)/, homedir()),
    stateDir: raw.stateDir ?? dirname(home('XDG_STATE_HOME', '.local/state', name => `${name}.db`)),
  }
}

/** Token for programs on this machine that post questions, and close them. It opens nothing else. */
export function inboxToken(stateDir: string): string {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  const path = join(stateDir, 'inbox-token')
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  chmodSync(path, 0o600)
  return readFileSync(path, 'utf8').trim()
}
