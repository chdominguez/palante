import type { Engine } from './engine.ts'
import { run } from './run.ts'

/** What runs now on the machines. The command prints `{ machines: { id: null | {} }, jobs: [] }`: a machine that is null does not answer. */
export interface Work { command?: string[]; /** Names to show, by id. */ machines: Record<string, string>; /** The id of the machine the agents are on. */ here: string }
/** Times are in seconds since 1970, and `min` in minutes. */
interface Job { name: string; session: string; state: 'running' | 'waiting'; machine: string; started: number; min: number }

export interface Row {
  id: string
  /** The agent to open, or none for a job that is nobody's. */
  agent: string
  name: string
  machine: string
  said: string
  /** running: a job with its time. working: an agent with none. waiting: a job in the queue. */
  state: 'running' | 'working' | 'waiting'
  since: number
  /** When it should end, or 0. */
  until: number
}

const str = (value: unknown) => (typeof value === 'string' ? value : '')
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

export function toJobs(raw: any): { jobs: Job[]; away: string[] } {
  if (!Array.isArray(raw?.jobs)) throw new Error('the command of "work" has to print "jobs"')
  return {
    jobs: raw.jobs.filter((j: any) => j?.state === 'running' || j?.state === 'waiting').map((j: any): Job => ({
      name: str(j.name), session: str(j.session), state: j.state, machine: str(j.machine), started: num(j.started), min: num(j.min),
    })),
    away: Object.entries(raw.machines ?? {}).filter(([, m]) => m === null).map(([id]) => id),
  }
}

/** The last sentence of a message, without its marks nor its tables. All of it can come in one line, and cut anywhere. */
export function lastSentence(text: string) {
  // A table goes from its first bar on. A command in `code` has bars too, and stays.
  const noTables = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`|[ \t]*\|[^|\n]*\|.*|(?<=[.:!?*][ \t])\|.*/g, part => (part[0] === '`' ? part : ''))
  const plain = noTables.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[\s>#|-]+|[*`]/gm, '').trim()
  return [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(plain.split(/\n+/).at(-1)!)].map(s => s.segment.replace(/^#+\s/, '').trim()).filter(Boolean).at(-1)?.slice(0, 200) ?? ''
}

export class Now {
  #engine: Engine
  #work: Work
  #jobs: Job[] = []
  #away: string[] = []
  #failed = false
  #at = 0
  #reading?: Promise<void>
  constructor(engine: Engine, work: Partial<Work> = {}) {
    this.#engine = engine
    this.#work = { machines: {}, here: '', ...work }
  }

  /** Asks the command again, at most every few seconds. */
  look() {
    if (!this.#work.command || Date.now() - this.#at < 5000) return this.#reading ?? Promise.resolve()
    this.#at = Date.now()
    return this.#reading = run(this.#work.command).then(out => {
      const { jobs, away } = toJobs(JSON.parse(out))
      this.#jobs = jobs
      this.#away = away
      this.#failed = false
    }).catch(error => {
      console.error('work:', error.message)
      // Old times would look like the ones of now.
      this.#jobs = []
      this.#away = []
      this.#failed = true
    }).finally(() => { this.#reading = undefined })
  }

  #machine(id: string) { return id && (this.#work.machines[id] ?? id) }

  view() {
    const agents = new Map(this.#engine.agents().map(a => [a.id, a]))
    const seen = new Set<string>()
    const row = (job: Job): Row => {
      const agent = agents.get(job.session)
      return {
        id: `${job.state}:${job.session}:${job.name}:${job.started}`, agent: agent?.id ?? '', name: agent?.title || job.name, machine: this.#machine(job.machine), said: lastSentence(agent?.said ?? ''),
        state: job.state, since: Math.round(job.started * 1000), until: job.started && job.min ? Math.round((job.started + job.min * 60) * 1000) : 0,
      }
    }
    const running = this.#jobs.filter(j => j.state === 'running').map(row)
    const busy = new Set(running.map(r => r.agent))
    const working = [...agents.values()].filter(a => a.working && !busy.has(a.id)).map((a): Row => ({
      id: a.id, agent: a.id, name: a.title, machine: this.#machine(this.#work.here), said: lastSentence(a.said), state: 'working', since: a.working, until: 0,
    }))
    // In the order of the queue, and an agent only once.
    const waiting = this.#jobs.filter(j => j.state === 'waiting' && !(j.session && seen.has(j.session)) && seen.add(j.session)).map(row)
    return {
      rows: [...running.sort((a, b) => (a.until || Infinity) - (b.until || Infinity)), ...working.sort((a, b) => a.since - b.since), ...waiting],
      away: this.#away.map(id => this.#machine(id)), failed: this.#failed,
    }
  }
}
