import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { git, remotesOf } from './git.ts'
import { lookAt, makeProject } from './projects.ts'
import { run } from './run.ts'
import type { Store } from './store.ts'

/** Where a repo is, without what opens it: that goes in `login`, which is never stored nor shown. */
export interface Address { url: string; host: string; name: string; login?: { user: string; password: string } }

// An underscore: hosts of the ssh config have them.
const HOST = /^[a-z\d]([\w.-]*[a-z\d])?$/i, USER = /^\w[\w.-]*$/
/** Their repos are always an owner and a name. Elsewhere there can be groups inside groups. */
const PAIRS = /^(github\.com|bitbucket\.org|codeberg\.org)$/
/** What comes after the repo in the address of a page: the first ones with something behind, or they could be a repo in a group. */
const PAGE = /^(tree|blob|src|raw|commit|pull|wiki)$/, TAB = /^(commits|branches|tags|releases|issues|pulls|merge_requests|actions)$/

/** The repo that an address means, as git or a browser writes it, or `owner/name` of GitHub. Only https and ssh. */
export function readAddress(written: string): Address | undefined {
  let text = written.trim()
  // Also what is written as %0a: git would read it as a line of its own. Cs: half a character.
  if (text.length > 2000 || /[\s\\\p{Cc}\p{Cs}]|%[01]/iu.test(text)) return
  const short = text.match(/^([^@:/]+)@([^@:/]+):(?!\/\/)(.+)$/)
  if (short) {
    const [, user, host, path] = short as unknown as [string, string, string, string]
    // As it was written: in this form the path counts from the home of that user.
    return USER.test(user) && HOST.test(host) ? named({ url: `${user}@${host}:${path}`, host }, path.split('/')) : undefined
  }
  if (!/^[a-z][a-z\d+.-]*:/i.test(text)) {
    if (/^[a-z\d][a-z\d-]*\/[\w.-]+\/?$/i.test(text)) text = `github.com/${text}`
    if (!/^[a-z\d-]+(\.[a-z\d-]+)+\//i.test(text)) return
    text = `https://${text}`
  }
  if (!URL.canParse(text)) return
  const url = new URL(text), ssh = url.protocol === 'ssh:', host = url.hostname.toLowerCase().replace(/^www\.(?=(github\.com|bitbucket\.org|codeberg\.org)$)/, '')
  if (!ssh && url.protocol !== 'https:' || !HOST.test(host)) return
  const at = `${host}${url.port && `:${url.port}`}`
  let parts = url.pathname.split('/').filter(Boolean), user, password
  try { [user, password] = [url.username, url.password].map(decodeURIComponent) as [string, string] } catch { return }
  if (ssh) return user && !USER.test(user) ? undefined : named({ url: `ssh://${user && `${user}@`}${at}/${parts.join('/')}`, host }, parts)
  // Bitbucket on a server of its own has one address to read and another to clone.
  if (parts[0] === 'projects' && parts[2] === 'repos' && parts[3]) parts = ['scm', parts[1]!, `${parts[3]}.git`]
  const pairs = PAIRS.test(host) || parts[0]?.startsWith('~')
  const end = [parts.indexOf('-'), parts.findIndex(p => /.\.git$/.test(p)) + 1, pairs ? 2 : parts.findIndex((p, i) => i > 1 && (TAB.test(p) || i < parts.length - 1 && PAGE.test(p)))].filter(i => i > 0)
  parts = parts.slice(0, Math.min(...end, parts.length))
  if (pairs && parts.length < 2) return
  // A name alone is who you are, which the server knows already, unless it is a token: hosts take that as the password of any name.
  const token = !password && (user.length >= 40 || /^(gh[a-z]_|github_pat_|glpat-)/.test(user))
  const login = token ? { user: 'oauth2', password: user } : password ? { user, password } : undefined
  return named({ url: `https://${at}/${parts.join('/')}`, host, ...(login && { login }) }, parts)
}
/** Its folder is one plain word, so it cannot leave the one it goes in. */
function named(address: Omit<Address, 'name'>, parts: string[]): Address | undefined {
  let name = (parts.filter(Boolean).at(-1) ?? '').replace(/\.git$/, '')
  try { name = decodeURIComponent(name) } catch { /* A % of its own. */ }
  // 80: a folder can have 255 bytes.
  name = name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80)
  return name ? { ...address, name } : undefined
}

/** These do not tell capitals apart. Another host may. */
const LOOSE = /^(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/
function pieces({ url, host }: Address) {
  const [, scheme, user = '', port = '', colon, rest = ''] = url.match(/^(?:(https|ssh):\/\/)?(?:([^@/]*)@)?[^:/]+(?::(\d+)(?=\/))?(:)?(.*)$/)!
  // The other forms come out of URL with the letters that are not ASCII already written like this.
  const path = (colon ? encodeURI(rest) : rest).replace(/^\/+|\/+$/g, '').replace(/\.git$/, '')
  return { ssh: scheme !== 'https', user, port, whole: !colon || rest.startsWith('/'), path: LOOSE.test(host) ? path.toLowerCase() : path }
}
/** Whether two addresses are of one repo, by https or ssh. In doubt they are not: an agent would work in another repo. */
export function same(one: Address, other: Address) {
  const a = pieces(one), b = pieces(other)
  if (one.host.toLowerCase() !== other.host.toLowerCase() || a.path !== b.path) return false
  // Where everybody comes in as "git", a path means the same in every form. For anybody else it can count from their home.
  const git = [a, b].every(x => !x.ssh || x.user === 'git')
  if (a.ssh !== b.ssh) return git
  return a.port === b.port && a.user === b.user && (git || a.whole === b.whole)
}

/** The https address of one by ssh, where both are known to go together. */
const byHttps = ({ url, host }: Address) =>
  (LOOSE.test(host) && !url.startsWith('https:') ? readAddress(url.replace(/^(ssh:\/\/[^/]+\/|[^:]+:\/?)/, `https://${host}/`)) : undefined)

/** Where a folder was cloned from: `origin`, or any of its remotes when none has that name. Next to an `origin`, another one can be what it is a fork of. */
export async function originsOf(path: string) {
  const names = await remotesOf(path).catch(() => [])
  const urls = await Promise.all((names[0] === 'origin' ? ['origin'] : names).map(name => git(path, 'config', '--get', `remote.${name}.url`).catch(() => '')))
  // One that came by http is not brought again by another way.
  return urls.flatMap(url => readAddress(url.replace(/^http:/i, 'https:')) ?? [])
}

/** address: it is not one. scheme: it is, and neither https nor ssh. taken: another thing has its name. missing: not there, or not for us. host: an ssh host nobody has trusted. cut: the server stopped halfway. */
export type Failure = 'address' | 'scheme' | 'taken' | 'missing' | 'denied' | 'offline' | 'full' | 'host' | 'cut' | 'failed'
export interface Clone {
  id: string; url: string; host: string; name: string
  state: 'running' | 'done' | 'failed'
  percent: number
  error?: Failure
  /** What goes as the repo of a new agent, once it is done. */
  repo?: string
}
/** dirty: its hidden folder could not be taken away, and the next start tries again. */
interface Saved extends Clone { path: string; at: number; dirty?: boolean }
interface Job { saved: Saved; address: Address; cancelled: boolean; kill?: () => void; ended: Promise<void> }

class Failed extends Error {
  why: Failure
  constructor(why: Failure) { super(why); this.why = why }
}

/** What git says, in English. Many hosts say that a private repo is not there. */
const REASONS: [Failure, RegExp][] = [
  ['full', /no space left|quota exceeded/i],
  ['host', /host key verification failed/i],
  ['denied', /permission denied|authentication failed|access denied|returned error: 40[13]/i],
  ['missing', /not found|could not read (username|password)|does not exist|not appear to be a git|is this a git repository|returned error: 404/i],
  ['offline', /could not resolve|failed to connect|couldn't connect|connection (refused|reset|closed|timed out)|timed out|unreachable|no route|unable to access|early eof|hung up|rpc failed/i],
]
/** Each step of git goes from 0 to 100. Most of the wait is the first. */
const STEPS: [RegExp, number, number][] = [[/Receiving objects: +(\d+)%/g, 0, 85], [/Resolving deltas: +(\d+)%/g, 85, 10], [/Updating files: +(\d+)%/g, 95, 5]]
/** With no word from git for this long, nobody is at the other end. */
const SILENCE = 10 * 60_000

const KEY = 'clone:', DAY = 86_400_000
const tempOf = ({ path, id }: Saved) => join(dirname(path), `.clone-${id}`)
const clear = (saved: Saved) => rm(tempOf(saved), { recursive: true, force: true, maxRetries: 5 })

/**
 * Repos on their way to the folder of projects. Each one is made in a hidden folder next to its place and moved there
 * when it is whole. While that folder can exist its record says "running", so the next start knows what to take away.
 */
export class Clones {
  #store: Store
  #jobs = new Map<string, Job>()
  #stopped = false

  constructor(store: Store) {
    this.#store = store
    for (const [, saved] of store.all<Saved>(KEY)) {
      if (saved.state === 'running' || saved.dirty) {
        const now: Saved = saved.state === 'running' ? { ...saved, state: 'failed', error: 'cut' } : saved
        clear(saved).then(() => this.#save({ ...now, dirty: undefined }), error => {
          console.error('clone:', error.code)
          this.#save({ ...now, dirty: true })
        })
      } else if (Date.now() - saved.at > DAY) store.forget(KEY + saved.id)
    }
  }

  stop() {
    this.#stopped = true
    for (const job of this.#jobs.values()) job.kill?.()
  }

  #save(saved: Saved) { if (!this.#stopped) this.#store.write(KEY + saved.id, { ...saved, at: Date.now() }) }

  find(id: string): Clone | undefined {
    const saved = this.#jobs.get(id)?.saved ?? this.#store.read<Saved>(KEY + id)
    return saved && (saved.state !== 'done' || saved.repo) ? view(saved) : undefined
  }
  /** One that left something behind is only hidden. */
  #forget(saved: Saved) { saved.dirty ? this.#save({ ...saved, state: 'done' }) : this.#store.forget(KEY + saved.id) }
  /** Those that go on, and those that failed and nobody has put away. Newest last. */
  list(): Clone[] {
    return this.#store.all<Saved>(KEY).map(([, saved]) => this.#jobs.get(saved.id)?.saved ?? saved)
      .filter(s => s.state !== 'done').sort((a, b) => a.at - b.at).map(view)
  }

  /** `add` gets the folder once it is whole, and gives what goes as the repo of a new agent. */
  start(address: Address, path: string, add: (path: string) => Promise<string>): Clone {
    for (const { saved, address: other } of this.#jobs.values()) {
      if (same(address, other)) return view(saved)
      if (saved.path.toLowerCase() === path.toLowerCase()) return failed('taken', address)
    }
    // Another try takes the place of the one that failed.
    for (const [, old] of this.#store.all<Saved>(KEY)) if (old.state === 'failed' && old.url === address.url) this.#forget(old)
    const { url, host, name } = address
    const saved: Saved = { id: randomUUID(), url, host, name, state: 'running', percent: 0, path, at: Date.now() }
    this.#save(saved)
    const job: Job = { saved, address, cancelled: false, ended: Promise.resolve() }
    this.#jobs.set(saved.id, job)
    job.ended = this.#run(job, add)
    return view(saved)
  }

  /** Stops one, or puts away one that failed. */
  async cancel(id: string) {
    const job = this.#jobs.get(id)
    if (job) {
      job.cancelled = true
      job.kill?.()
      await job.ended
    }
    const saved = this.#store.read<Saved>(KEY + id)
    if (saved?.state === 'failed') this.#forget(saved)
  }

  async #run(job: Job, add: (path: string) => Promise<string>) {
    const { saved } = job, temp = tempOf(saved)
    try {
      await mkdir(dirname(temp), { recursive: true })
      await this.#git(job, job.address, temp).catch(async error => {
        // The server may have its credentials only for https.
        const other = ['denied', 'missing', 'host'].includes(error.why) && byHttps(job.address)
        if (!other) throw error
        await clear(saved)
        // Not let in there either, what counts is what the address that was asked for said.
        await this.#git(job, other, temp).catch(again => { throw ['denied', 'missing'].includes(again.why) ? error : again })
      })
      // A repo with nothing in it yet gets the first commit that a workspace starts from.
      if (!(await run(['git', '-C', temp, 'for-each-ref', '--count=1'])).trim()) await makeProject(temp)
      if (await lookAt(temp) !== 'repo') throw new Failed('failed')
      if (job.cancelled) throw new Failed('failed')
      await rename(temp, saved.path).catch(() => { throw new Failed('taken') })
      saved.repo = await add(saved.path)
      Object.assign(saved, { state: 'done', percent: 100 })
    } catch (error) {
      await clear(saved).catch(() => { saved.dirty = true })
      const full = (error as NodeJS.ErrnoException).code === 'ENOSPC'
      Object.assign(saved, { state: 'failed', error: error instanceof Failed ? error.why : full ? 'full' : 'failed' })
      if (!job.cancelled && !this.#stopped) console.error('clone:', saved.error)
    }
    this.#jobs.delete(saved.id)
    if (this.#stopped) return
    if (job.cancelled && saved.state === 'failed') this.#forget(saved)
    else this.#save(saved)
  }

  async #git(job: Job, { url, login }: Address, temp: string) {
    if (job.cancelled || this.#stopped) throw new Failed('failed')
    return new Promise<void>((resolve, reject) => {
      const child = spawn('git', [
        '-c', 'core.hooksPath=/dev/null',
        // Alone, as any other helper would be told to keep it, and only for its host: a redirect can lead to another.
        ...(login ? ['-c', 'credential.helper=', '-c', `credential.${new URL(url).origin}.helper=!f() { test "$1" = get && printf "username=%s\\npassword=%s\\n" "$CLONE_USER" "$CLONE_PASSWORD"; }; f`] : []),
        'clone', '--progress', '--no-recurse-submodules', '--', url, temp,
      ], {
        stdio: ['ignore', 'ignore', 'pipe'],
        // A group of its own, to end it with all it starts, and with no terminal where ssh could ask for a password.
        detached: true,
        env: {
          ...process.env, ...(login && { CLONE_USER: login.user, CLONE_PASSWORD: login.password }),
          LC_ALL: 'C', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never',
        },
      })
      const kill = job.kill = () => { try { process.kill(-child.pid!, 'SIGKILL') } catch {} }
      let tail = '', silent = false
      const quiet = () => { silent = true; kill() }
      let timer = setTimeout(quiet, SILENCE)
      child.stderr.setEncoding('utf8').on('data', (text: string) => {
        clearTimeout(timer)
        timer = setTimeout(quiet, SILENCE)
        tail = (tail + text).slice(-4000)
        for (const [step, from, size] of STEPS) for (const [, percent] of tail.matchAll(step)) job.saved.percent = Math.max(job.saved.percent, from + Math.floor(Number(percent) * size / 100))
      })
      const end = (code: number | null) => {
        clearTimeout(timer)
        child.stderr.destroy()
        job.kill = undefined
        if (code === 0) return resolve()
        reject(new Failed(silent ? 'offline' : REASONS.find(([, words]) => words.test(tail))?.[0] ?? 'failed'))
      }
      child.on('error', () => end(null))
      child.on('close', end)
      // An ssh connection that is kept for later can hold the pipe open long after git is done.
      child.on('exit', code => setTimeout(end, 500, code))
    })
  }
}

const view = ({ id, url, host, name, state, percent, error, repo }: Clone): Clone => ({ id, url, host, name, state, percent, ...(error && { error }), ...(repo && { repo }) })
/** One that never started. */
export const failed = (error: Failure, { url = '', host = '', name = '' }: Partial<Address> = {}): Clone => ({ id: '', url, host, name, state: 'failed', percent: 0, error })
