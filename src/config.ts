import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface Config {
  /** Public address the browser uses. Requests for any other host are refused. */
  origin: string
  port: number
  /** Tailscale logins that may open the deck. */
  logins: string[]
  /** Name the agents use for you, so a question can say "you" instead. */
  owner: string
  language: 'en' | 'es'
  undoSeconds: number
  laterMinutes: number
  orca?: { command: string[]; exclude: string[]; maxAgeDays: number }
  /** Command that turns a message into a decision. {prompt} and {schema} are replaced; the message goes to stdin. */
  extractor?: string[]
  /** Address of a speech server with the OpenAI transcription endpoint. Without it there is no auto voice. */
  transcriber?: string
  stateDir: string
}

const home = (env: string, fallback: string) => join(process.env[env] || join(homedir(), fallback), 'decklane')
export const configPath = () => process.env.DECKLANE_CONFIG || join(home('XDG_CONFIG_HOME', '.config'), 'config.json')

export function loadConfig(path = configPath()): Config {
  if (!existsSync(path)) throw new Error(`No config at ${path}. Copy config.example.json there.`)
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof raw.origin !== 'string' || new URL(raw.origin).origin !== raw.origin) {
    throw new Error(`${path}: "origin" must be the address you open, like https://box.example.ts.net:8490`)
  }
  if (!Array.isArray(raw.logins) || !raw.logins.length) throw new Error(`${path}: "logins" must list who may open the deck`)
  return {
    origin: raw.origin,
    port: raw.port ?? 4180,
    logins: raw.logins,
    owner: raw.owner ?? '',
    language: raw.language === 'es' ? 'es' : 'en',
    undoSeconds: raw.undoSeconds ?? 5,
    laterMinutes: raw.laterMinutes ?? 60,
    orca: raw.orca && { command: ['orca'], exclude: [], maxAgeDays: 7, ...raw.orca },
    extractor: raw.extractor,
    transcriber: raw.transcriber && new URL(raw.transcriber).href,
    stateDir: raw.stateDir ?? home('XDG_STATE_HOME', '.local/state'),
  }
}

/** Token for programs on this machine that post questions. It cannot answer them. */
export function inboxToken(stateDir: string): string {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })
  const path = join(stateDir, 'inbox-token')
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  chmodSync(path, 0o600)
  return readFileSync(path, 'utf8').trim()
}
