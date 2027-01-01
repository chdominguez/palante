import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { Clones, failed, originsOf, readAddress, same, type Address, type Clone } from './clone.ts'
import { withFiles, type Given } from './given.ts'
import { Programs, programOf, type Choice } from './programs.ts'
import { folderAt, lookAt, makeProject, slug, unlisted } from './projects.ts'
import { Conflict, Unsure, type Agent, type Place, type Repo, type Source } from './source.ts'
import type { Store } from './store.ts'

export { Conflict }

/** An agent the owner asked for. It is gone once undone, or a while after it is on. */
export interface Launch {
  id: string
  source: string
  repo: string
  /** A folder that becomes a repo of the source before the agent starts, and whether there is nothing in it yet. */
  folder?: { path: string; fresh: boolean }
  /** What to start it with, or whatever the source uses. */
  choice?: Choice
  /** Name of the repo, to show. */
  where: string
  task: string
  files?: Given[]
  /** held: can be undone. starting: its source is on it. sent: the agent has the task and was not seen yet. */
  state: 'held' | 'starting' | 'sent' | 'on' | 'failed'
  releaseAt: number
  agent: string
  branch: string
  error: string
  /** It failed without knowing whether the agent started. */
  unsure: boolean
  resume?: string
  updatedAt: number
}

/** Where a new project would go, or what is there. `id` goes as the repo of a new agent. */
export interface Found { state: 'new' | 'there' | 'listed' | 'taken' | 'missing' | 'invalid'; id?: string; name: string }

const KEY = 'launch:', RECENT = 'repos', NEW = 'new:', FOLDER = 'folder:'
/** How long an agent may take to show up, and how long one that is on stays in the deck. */
const PATIENCE = 60_000

/** The id that a folder had before it was a repo. */
export const placeId = ({ path, fresh }: { path: string; fresh: boolean }) => (fresh ? NEW + basename(path) : FOLDER + path)

export class Launches {
  programs: Programs
  clones: Clones
  #store: Store
  #sources: Record<string, Source>
  #undoSeconds: number
  #folder?: string
  #language: 'en' | 'es'
  #timers = new Set<NodeJS.Timeout>()
  #known?: { at: number; repos: Repo[] }

  constructor(store: Store, sources: Record<string, Source>, undoSeconds: number, projects?: string, language: 'en' | 'es' = 'en') {
    this.#store = store
    this.#sources = sources
    this.#undoSeconds = undoSeconds
    this.programs = new Programs(store, sources)
    this.#folder = projects
    this.clones = new Clones(store)
    this.#language = language
    for (const launch of this.#all()) {
      if (launch.state === 'held') this.#releaseLater(launch)
      if (launch.state === 'starting') this.#save({ ...launch, state: 'failed', unsure: !launch.folder, error: 'It was cut off while starting' }) // with its folder still pending, no agent was asked for
    }
  }

  stop() {
    for (const timer of this.#timers) clearTimeout(timer)
    this.clones.stop()
  }

  #all() { return this.#store.all<Launch>(KEY).map(([, launch]) => launch) }
  #save(launch: Launch) {
    launch.updatedAt = Date.now()
    this.#store.write(KEY + launch.id, launch)
    return launch
  }
  #find(id: string, ...states: Launch['state'][]) {
    const launch = this.#store.read<Launch>(KEY + id)
    if (!launch || !states.includes(launch.state)) throw new Conflict('Too late for that')
    return launch
  }

  view() { return this.#all().sort((a, b) => a.updatedAt - b.updatedAt) }
  get possible() { return Object.values(this.#sources).some(s => s.create && s.repos) }

  /** The source that takes new folders. */
  get #adder() { return Object.keys(this.#sources).find(name => this.#sources[name]!.create && this.#sources[name]!.addRepo) }
  /** Where new projects go, when there is one. */
  get #projects() { return this.#adder && this.#folder }

  /** Every repo with the last used ones named first. The id carries its source. */
  async repos(): Promise<{ repos: Repo[]; hidden: Repo[]; recent: string[]; folders?: Repo[] }> {
    const all = await this.#list()
    const [repos, hidden] = [false, true].map(put => all.filter(r => !!r.hidden === put).map(({ id, name }) => ({ id, name }))) as [Repo[], Repo[]]
    return { repos, hidden, recent: (this.#store.read<string[]>(RECENT) ?? []).filter(id => repos.some(r => r.id === id)) }
  }

  /** The repos that are on their way, or did not come. None at all when there is no folder for them. */
  get cloning() { return this.#projects ? this.clones.list() : undefined }

  /** The repos of the folder of projects that are not in the list. None at all when there is no such folder in the config. */
  async folders(): Promise<Repo[] | undefined> {
    if (!this.#projects) return
    const found = await unlisted(this.#projects, (await this.#list()).flatMap(r => r.path ?? []))
    return found.map(({ path, name }) => ({ id: FOLDER + path, name })).sort((a, b) => a.name.localeCompare(b.name))
  }

  /** What a name for a new project, or the path of a folder, would give. It changes nothing. */
  async find(written: unknown): Promise<Found> {
    if (!this.#projects) throw new Conflict('There is no folder for projects in the config')
    const text = typeof written === 'string' ? written.trim() : '', typed = /^[~/]/.test(text)
    const name = typed ? basename(text) : slug(text)
    if (!name) return { state: 'invalid', name }
    const at = typed ? text : join(this.#projects, name), path = await folderAt(at)
    if (!path && typed) return { state: 'missing', name }
    if (!path) return await lookAt(at) === 'free' ? { state: 'new', id: NEW + name, name } : { state: 'taken', name }
    const listed = await this.#at(path)
    if (listed) return { state: 'listed', id: listed.id, name: listed.name }
    const is = await lookAt(path)
    if (is === 'repo') return { state: 'there', id: FOLDER + path, name: basename(path) }
    return is === 'free' && !typed ? { state: 'new', id: NEW + name, name } : { state: 'taken', name }
  }
  /** Brings a repo from its address to the folder of projects and puts it in the list, unless it is there already. */
  async clone(written: unknown): Promise<Clone> {
    if (!this.#projects) throw new Conflict('There is no folder for projects in the config')
    const text = typeof written === 'string' ? written : '', address = readAddress(text)
    if (!address) return failed(/^\s*(?!https:|ssh:)[a-z][a-z\d+.-]*:\/\//i.test(text) ? 'scheme' : 'address')
    const have = await this.#cloned(address)
    if (have) return { ...failed('taken', address), state: 'done', error: undefined, percent: 100, name: have.name, repo: have.id }
    const path = join(this.#projects, address.name)
    if (await lookAt(path) !== 'free') return failed('taken', address)
    return this.clones.start(address, path, async path => {
      const adder = this.#adder!
      // Without its source it is still a folder that can be chosen.
      const id = await this.#sources[adder]!.addRepo!(path).catch(error => void console.error('clone:', error.message))
      this.#known = undefined
      if (!id) return FOLDER + path
      this.#used(`${adder}:${id}`)
      return `${adder}:${id}`
    })
  }
  async #cloned(address: Address): Promise<Repo | undefined> {
    const all = [...(await this.#list()).filter(r => r.path), ...(await this.folders())!.map(r => ({ ...r, path: r.id.slice(FOLDER.length) }))]
    const origins = await Promise.all(all.map(r => originsOf(r.path!)))
    return all.find((_, i) => origins[i]!.some(origin => same(origin, address)))
  }
  async #at(path: string) {
    for (const repo of await this.#list()) if (repo.path && await folderAt(repo.path) === path) return repo
  }

  /** The place that an id of `find` or of `folders` stands for, looked at again. */
  async #place(id: string): Promise<{ repo: string; where: string; folder?: Launch['folder'] }> {
    const fresh = id.startsWith(NEW), found = await this.find(fresh ? id.slice(NEW.length) : id.slice(FOLDER.length))
    if (found.id && found.state === 'listed') return { repo: found.id, where: found.name }
    if (found.id !== id || found.state !== (fresh ? 'new' : 'there')) throw new Conflict('That folder cannot be used')
    return { repo: `${this.#adder}:`, where: found.name, folder: { path: fresh ? join(this.#projects!, found.name) : id.slice(FOLDER.length), fresh } }
  }

  async #list() {
    if (this.#known && Date.now() - this.#known.at < 60_000) return this.#known.repos
    const names = Object.keys(this.#sources).filter(name => this.#sources[name]!.create && this.#sources[name]!.repos)
    const lists = await Promise.allSettled(names.map(async name => (await this.#sources[name]!.repos!()).map(r => ({ ...r, id: `${name}:${r.id}` }))))
    const failed = lists.find(l => l.status === 'rejected')
    if (failed) console.error('repos:', failed.reason.message)
    if (failed && lists.every(l => l.status === 'rejected')) throw failed.reason
    const repos = lists.flatMap(l => (l.status === 'fulfilled' ? l.value : [])).sort((a, b) => a.name.localeCompare(b.name))
    if (!failed) this.#known = { at: Date.now(), repos }
    return repos
  }

  /** It goes out when the undo window closes. */
  async add(repo: unknown, task: unknown, choice: Record<keyof Choice, unknown> | {} = {}, files: Given[] = []): Promise<Launch> {
    const text = typeof task === 'string' ? task.trim() : ''
    if (!text) throw new Conflict('Empty task')
    if (text.length > 20_000) throw new Conflict('The task is too long')
    const known = (await this.#list()).find(r => r.id === repo)
    const place = known ? { repo: known.id, where: known.name } : /^(new|folder):/.test(String(repo)) && await this.#place(repo as string)
    if (!place) throw new Conflict('No such repo')
    const cut = place.repo.indexOf(':'), source = place.repo.slice(0, cut)
    const taken = await this.programs.take(choice)
    if (taken && !taken.program.startsWith(`${source}:`)) throw new Conflict('No such model')
    if (!place.folder) this.#used(place.repo)
    return this.#hold({
      id: randomUUID(), source, repo: place.repo.slice(cut + 1), where: place.where, folder: place.folder, choice: taken, task: text, ...(files.length && { files }),
      state: 'held', releaseAt: 0, agent: '', branch: '', error: '', unsure: false, updatedAt: 0,
    })
  }

  #used(repo: string) { this.#store.write(RECENT, [repo, ...(this.#store.read<string[]>(RECENT) ?? []).filter(id => id !== repo)].slice(0, 5)) }

  /** Also puts away one that failed. */
  undo(id: string): Launch {
    const launch = this.#find(id, 'held', 'failed')
    this.#store.forget(KEY + id)
    return launch
  }

  /** The same task again. Refused when that could start a second agent. */
  retry(id: string): Launch {
    const launch = this.#find(id, 'failed')
    if (launch.unsure && !launch.resume) throw new Conflict('It may have started already')
    return this.#hold(launch)
  }

  /** What the source sees now: a launch is on when its agent is there. */
  seen(source: string, agents: Agent[], places: Map<string, Place>) {
    for (const launch of this.#all()) {
      const late = Date.now() - launch.updatedAt > PATIENCE
      if (launch.state === 'on' && late) this.#store.forget(KEY + launch.id)
      if (launch.state !== 'sent' || launch.source !== source) continue
      const agent = agents.find(a => a.id === launch.agent)
      if (agent) this.#save({ ...launch, state: 'on', branch: places.get(agent.worktree)?.branch ?? '' })
      else if (late) this.#save({ ...launch, state: 'failed', unsure: true, error: 'The agent did not show up' })
    }
  }

  #hold(launch: Launch) {
    const held = this.#save({ ...launch, state: 'held', error: '', releaseAt: Date.now() + this.#undoSeconds * 1000 })
    this.#releaseLater(held)
    return held
  }

  #releaseLater({ id, releaseAt }: Launch) {
    const timer = setTimeout(() => {
      this.#timers.delete(timer)
      this.#start(id).catch(error => console.error('launch:', error.message))
    }, Math.max(0, releaseAt - Date.now()))
    this.#timers.add(timer)
  }

  async #start(id: string) {
    let launch = this.#store.read<Launch>(KEY + id)
    if (launch?.state !== 'held' || launch.releaseAt > Date.now() + 5) return
    launch = this.#save({ ...launch, state: 'starting' })
    try {
      const source = this.#sources[launch.source]
      if (!source?.create) throw new Error(`${launch.source} is no longer in the config`)
      if (launch.folder) launch = await this.#prepare(launch, source)
      const { choice, resume, task, files } = launch
      const agent = await source.create(launch.repo, withFiles(task, files, this.#language), { ...(files && { name: task }), ...(choice && { ...choice, program: programOf(choice.program) }), ...(resume && { resume }) })
      this.#save({ ...launch, agent, state: agent ? 'sent' : 'on', unsure: false, resume: undefined })
    } catch (error) {
      const unsure = error instanceof Unsure
      this.#save({ ...launch, state: 'failed', unsure, resume: unsure ? error.resume : undefined, error: (error as Error).message.slice(0, 300) })
    }
  }

  /** Trying again goes on from where it was cut: nothing is made twice. */
  async #prepare(launch: Launch, source: Source) {
    const { path, fresh } = launch.folder!
    if (fresh) await makeProject(path)
    const repo = await source.addRepo!(path)
    this.#known = undefined
    this.#used(`${launch.source}:${repo}`)
    return this.#save({ ...launch, repo, folder: undefined })
  }
}
