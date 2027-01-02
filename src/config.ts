import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { Limits } from './files.ts'
import type { FeedOptions } from './feed.ts'
import type { GivenLimits } from './given.ts'
import type { Work } from './now.ts'
import type { PushConfig } from './push.ts'
import { PROVIDERS, type Client } from './signin.ts'
import { LISTS, type Words } from './words.ts'

export interface Config {
  /** Public address the browser uses. Requests for any other host are refused. */
  origin: string
  port: number
  /** Who may open the deck: Tailscale logins, or `github:name` and `google:address` with `signIn`. None is needed for a deck that only this computer opens. */
  logins: string[]
  /** Accounts elsewhere to sign in with. When it is set, the Tailscale login no longer counts. */
  signIn?: Record<string, Client>
  /** Name the agents use for you, so a question can say "you" instead. */
  owner: string
  /** Of the words that go to the agents. */
  language: 'en' | 'es'
  /** What the owner speaks, for the speech server: the same, or a language those words are not in yet. */
  speech?: string
  /** What short texts mean in other languages than English and Spanish, see src/words.ts. */
  words?: Words
  undoSeconds: number
  laterMinutes: number
  orca?: { command: string[]; agent?: string; exclude: string[]; maxAgeDays: number }
  /** T3 Code on this machine: its command, and the address of its server. */
  t3?: { command: string[]; url: string }
  /** Command that turns a message into a decision. {prompt} and {schema} are replaced; the message goes to stdin. */
  extractor?: string[]
  /** Command that chooses what a card shows before its options. Unless it says another, the same as `extractor` when that one takes its orders from here, in `{prompt}`. False leaves it to the rules. */
  screens?: string[] | false
  /** What agents make while they work, see src/feed.ts. Its `command` tells it, unless it says another the same as `screens` would, and false leaves it to the rules. */
  feed?: Partial<Omit<FeedOptions, 'tell'>> & { command?: string[] | false }
  /** How long a model may take to answer one of those two. 120 unless it says another. */
  modelSeconds?: number
  /** How often the agents are looked at, and how long one has to be quiet before its last message is read. 4 and 8 unless they say others. */
  lookSeconds?: number
  quietSeconds?: number
  /** Where the day starts for what was done today. The one of the computer, unless it says another: a server is often in UTC. */
  timeZone?: string
  /** What a card takes of the files an agent names, and an agent of yours: `LIMITS` in src/files.ts and `Givens` in src/given.ts, where these do not say another. */
  limits?: Partial<Limits & GivenLimits>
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

const NAMES = ['yolook', 'palante', 'decklane']
/** Where a file is, or would go. The project had other names once, and what was saved under them still counts. */
function home(env: string, fallback: string, file: (name: string) => string) {
  const places = NAMES.map(name => join(process.env[env] || join(homedir(), fallback), name, file(name)))
  return places.find(p => existsSync(p)) ?? places[0]!
}
export const configPath = () => process.env.YOLOOK_CONFIG || process.env.PALANTE_CONFIG || process.env.DECKLANE_CONFIG || home('XDG_CONFIG_HOME', '.config', () => 'config.json')
export function databasePath(stateDir: string) {
  const places = NAMES.map(name => join(stateDir, `${name}.db`))
  return places.find(p => existsSync(p)) ?? places[0]!
}

const whole = (path: string) => path.replace(/^~(?=\/|$)/, homedir())
function mine(path: string) {
  if (statSync(path).mode & 0o077) throw new Error(`Others can read ${path}. Run: chmod 600 ${path}`)
  return path
}

/** Secrets come from a file of their own or from systemd, never from the config file. */
function clients(path: string, raw: Record<string, any>): Record<string, Client> {
  return Object.fromEntries(Object.entries(raw).map(([name, value]) => {
    if (!Object.hasOwn(PROVIDERS, name) || typeof value?.clientId !== 'string') throw new Error(`${path}: "signIn" takes github or google, each with a "clientId"`)
    const file = value.secretFile ? whole(value.secretFile) : join(process.env.CREDENTIALS_DIRECTORY ?? '', `${name}-secret`)
    if (!(value.secretFile || process.env.CREDENTIALS_DIRECTORY) || !existsSync(file)) throw new Error(`Sign-in with ${name} needs its secret: the file that "secretFile" names, or the systemd credential "${name}-secret"`)
    return [name, { id: value.clientId, secret: readFileSync(value.secretFile ? mine(file) : file, 'utf8').trim() }]
  }))
}

/** The key stays in a file of its own that nobody else can read. */
function pushing(path: string, raw: any): PushConfig {
  for (const name of ['key', 'keyId', 'teamId', 'topic']) if (typeof raw[name] !== 'string' || !raw[name]) throw new Error(`${path}: "push" needs "${name}"`)
  const key = whole(raw.key)
  if (!existsSync(key)) throw new Error(`${path}: no key for "push" at ${key}`)
  return { key: mine(key), keyId: raw.keyId, teamId: raw.teamId, topic: raw.topic, sandbox: raw.sandbox === true }
}

type Check = [(value: any) => boolean, string]
const between = (min: number, max = Infinity, round = false): Check =>
  [v => typeof v === 'number' && v >= min && v <= max && (!round || Number.isInteger(v)), `has to be a ${round ? 'whole ' : ''}number ${max === Infinity ? `from ${min} up` : `from ${min} to ${max}`}`]
const words = (min: number): Check => [v => Array.isArray(v) && v.length >= min && v.every(x => typeof x === 'string'), 'has to be a list of texts, like ["one", "two"]']
const text: Check = [v => typeof v === 'string', 'has to be a text'], group: Check = [v => typeof v === 'object' && !Array.isArray(v), 'has to be a group of settings, like {}']
const address: Check = [v => typeof v === 'string' && /^https?:$/.test(URL.parse(v)?.protocol ?? ''), 'has to be an address, like http://127.0.0.1:4182']
const folder: Check = [v => typeof v === 'string' && isAbsolute(whole(v)), 'has to be a whole path, like ~/Projects']
/** What every setting takes. One that is not here is nobody's, and is told. */
const SETTINGS: Record<string, Check> = {
  origin: [v => typeof v === 'string' && URL.parse(v)?.origin === v, 'must be the address you open, like https://box.example.ts.net:8490'],
  port: between(1, 65_535, true), logins: words(1), signIn: group, owner: text,
  language: [v => { try { return Intl.getCanonicalLocales(v).length === 1 } catch { return false } }, 'has to be the code of a language, like en or es'],
  words: group, ...Object.fromEntries(LISTS.map(list => [`words.${list}`, words(1)])),
  undoSeconds: between(0, 600), laterMinutes: between(0),
  orca: group, 'orca.command': words(1), 'orca.agent': text, 'orca.exclude': words(0), 'orca.maxAgeDays': between(0),
  t3: group, 't3.command': words(1), 't3.url': address,
  extractor: words(1), screens: [v => v === false || words(1)[0](v), 'has to be a list of texts, or false'], modelSeconds: between(1, 3600),
  limits: group, 'limits.fileMB': between(0), 'limits.textMB': between(0), 'limits.pageMB': between(0), 'limits.files': between(0, 1000, true), 'limits.screens': between(0, 100, true),
  'limits.attachMB': between(0), 'limits.attachDays': between(1),
  'limits.changedFiles': between(0, 1000, true), 'limits.changedLines': between(0, 100_000, true), 'limits.done': between(0, 200, true),
  lookSeconds: between(1, 3600), quietSeconds: between(0, 600), timeZone: [v => { try { return !!Intl.DateTimeFormat('en', { timeZone: v }) } catch { return false } }, 'has to be a time zone, like Europe/Paris'],
  feed: group, 'feed.command': [v => v === false || words(1)[0](v), 'has to be a list of texts, or false'],
  'feed.everySeconds': between(0), 'feed.wordsMinutes': between(0), 'feed.days': between(0), 'feed.changed': [v => typeof v === 'boolean', 'has to be true or false'], 'feed.perFolder': between(0, 1000, true), 'feed.ageHours': between(1), 'feed.seen': between(0, 1000, true),
  transcriber: address, projects: folder, stateDir: folder, push: group,
  work: group, 'work.command': words(1), 'work.machines': group, 'work.here': text,
}
/** The settings that nobody reads, which are often one with a slip in its name. */
function check(path: string, raw: any): string[] {
  for (const [name, [fits, says]] of Object.entries(SETTINGS)) {
    const value = name.split('.').reduce((at, key) => at?.[key], raw)
    if (value !== undefined && value !== null && !fits(value)) throw new Error(`${path}: "${name}" ${says}`)
  }
  const names = Object.keys(SETTINGS), groups = ['orca', 't3', 'work', 'limits', 'words', 'feed']
  return [...Object.keys(raw), ...groups.flatMap(g => Object.keys(raw[g] ?? {}).map(key => `${g}.${key}`))].filter(name => !names.includes(name))
}

/** A deck at this address is only for who sits at this computer: nobody else can come to it. */
export const isLocal = (origin: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)

/** Without `secrets` there is no sign-in either, for commands that serve nothing: only the service can read them. */
export function loadConfig(path = configPath(), secrets = true): Config {
  if (!existsSync(path)) throw new Error(`No config at ${path}. Run: node setup.js`)
  let raw
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch (error) { throw new Error(`${path} is not valid JSON: ${(error as Error).message}`) }
  const unknown = check(path, raw)
  if (!raw.origin) throw new Error(`${path}: "origin" ${SETTINGS.origin![1]}`)
  if (!raw.logins && !isLocal(raw.origin)) throw new Error(`${path}: "logins" must list who may open the deck`)
  const speech = new Intl.Locale(raw.language ?? 'en').language
  if (secrets) {
    if (unknown.length) console.error(`${path}: nothing reads ${unknown.map(name => `"${name}"`).join(', ')}`)
    if (!['en', 'es'].includes(speech)) console.error(`Your agents get English, there is no "${speech}" yet.${raw.words ? '' : ' For what your options and your voice say, see Other languages in docs/configuration.md'}`)
  }
  // One that has its orders written in it does only what it was made for.
  const asked = raw.extractor?.some((word: string) => word.includes('{prompt}')) ? raw.extractor : false
  return {
    origin: raw.origin,
    port: raw.port ?? 4180,
    logins: raw.logins ?? [],
    signIn: secrets && raw.signIn ? clients(path, raw.signIn) : undefined,
    owner: raw.owner ?? '',
    language: speech === 'es' ? 'es' : 'en',
    speech,
    words: raw.words,
    undoSeconds: raw.undoSeconds ?? 5,
    laterMinutes: raw.laterMinutes ?? 60,
    orca: raw.orca && { command: ['orca'], exclude: [], maxAgeDays: 7, ...raw.orca },
    t3: raw.t3 && { command: ['t3'], url: 'http://127.0.0.1:3773', ...raw.t3 },
    extractor: raw.extractor,
    screens: raw.screens ?? asked,
    feed: { ...raw.feed, command: raw.feed?.command ?? asked },
    modelSeconds: raw.modelSeconds,
    lookSeconds: raw.lookSeconds,
    quietSeconds: raw.quietSeconds,
    timeZone: raw.timeZone,
    limits: raw.limits,
    transcriber: raw.transcriber && new URL(raw.transcriber).href,
    work: raw.work,
    push: secrets && raw.push ? pushing(path, raw.push) : undefined,
    projects: raw.projects && whole(raw.projects),
    stateDir: raw.stateDir ? whole(raw.stateDir) : dirname(home('XDG_STATE_HOME', '.local/state', name => `${name}.db`)),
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
