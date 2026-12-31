import { randomUUID } from 'node:crypto'
import { Unsure, type Agent, type Place, type Repo, type Source } from './source.ts'
import type { Store } from './store.ts'

/** The request does not fit the state of things. */
export class Conflict extends Error {}

/** An agent the owner asked for. It is gone once undone, or a while after it is on. */
export interface Launch {
  id: string
  source: string
  repo: string
  /** Name of the repo, to show. */
  where: string
  task: string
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

const KEY = 'launch:', RECENT = 'repos'
/** How long an agent may take to show up, and how long one that is on stays in the deck. */
const PATIENCE = 60_000

export class Launches {
  #store: Store
  #sources: Record<string, Source>
  #undoSeconds: number
  #timers = new Set<NodeJS.Timeout>()
  #known?: { at: number; repos: Repo[] }

  constructor(store: Store, sources: Record<string, Source>, undoSeconds: number) {
    this.#store = store
    this.#sources = sources
    this.#undoSeconds = undoSeconds
    for (const launch of this.#all()) {
      if (launch.state === 'held') this.#releaseLater(launch)
      if (launch.state === 'starting') this.#save({ ...launch, state: 'failed', unsure: true, error: 'It was cut off while starting' })
    }
  }

  stop() { for (const timer of this.#timers) clearTimeout(timer) }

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

  /** Every repo with the last used ones named first. The id carries its source. */
  async repos(): Promise<{ repos: Repo[]; hidden: Repo[]; recent: string[] }> {
    const all = await this.#list()
    const [repos, hidden] = [false, true].map(put => all.filter(r => !!r.hidden === put).map(({ id, name }) => ({ id, name }))) as [Repo[], Repo[]]
    return { repos, hidden, recent: (this.#store.read<string[]>(RECENT) ?? []).filter(id => repos.some(r => r.id === id)) }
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
  async add(repo: unknown, task: unknown): Promise<Launch> {
    const text = typeof task === 'string' ? task.trim() : ''
    if (!text) throw new Conflict('Empty task')
    if (text.length > 20_000) throw new Conflict('The task is too long')
    const { repos, hidden, recent } = await this.repos()
    const found = [...repos, ...hidden].find(r => r.id === repo)
    if (!found) throw new Conflict('No such repo')
    this.#store.write(RECENT, [found.id, ...recent.filter(id => id !== found.id)].slice(0, 5))
    const cut = found.id.indexOf(':')
    return this.#hold({
      id: randomUUID(), source: found.id.slice(0, cut), repo: found.id.slice(cut + 1), where: found.name, task: text,
      state: 'held', releaseAt: 0, agent: '', branch: '', error: '', unsure: false, updatedAt: 0,
    })
  }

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
    const launch = this.#store.read<Launch>(KEY + id)
    if (launch?.state !== 'held' || launch.releaseAt > Date.now() + 5) return
    this.#save({ ...launch, state: 'starting' })
    try {
      const create = this.#sources[launch.source]?.create
      if (!create) throw new Error(`${launch.source} is no longer in the config`)
      const agent = await create.call(this.#sources[launch.source], launch.repo, launch.task, launch.resume)
      this.#save({ ...launch, agent, state: agent ? 'sent' : 'on', unsure: false, resume: undefined })
    } catch (error) {
      const unsure = error instanceof Unsure
      this.#save({ ...launch, state: 'failed', unsure, resume: unsure ? error.resume : undefined, error: (error as Error).message.slice(0, 300) })
    }
  }
}
