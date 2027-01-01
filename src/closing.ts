import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clean, type Card } from './cards.ts'
import { git as gitIn, mainsOf } from './git.ts'
import { Conflict } from './launch.ts'
import { toAct, type Act, type By } from './record.ts'
import { run } from './run.ts'
import type { Agent, Place, Source } from './source.ts'
import type { Store } from './store.ts'

/** Why a workspace can go, or what would be lost with it. */
export type Verdict = { gone: 'merged' | 'unchanged' } | { kept: 'dirty' | 'ignored' | 'unpushed' | 'unmerged' | 'children' | 'terminals' | 'unknown'; count: number }
export type Inspect = (path: string, branch: string) => Promise<Verdict>

const SAY = {
  en: {
    finished: (n: number) => `${n} finished`, close: (name: string) => `Close ${name}`, all: (n: number) => `Close all ${n}`, not: 'Not closed',
    merged: 'Branch merged', unchanged: 'No changes', failed: (why: string) => `Not closed: ${why}`, unknown: () => 'Could not be checked',
    dirty: (n: number) => (n === 1 ? '1 unsaved change' : `${n} unsaved changes`), ignored: (n: number) => (n === 1 ? '1 file git ignores' : `${n} files git ignores`), unpushed: (n: number) => (n === 1 ? '1 commit not pushed' : `${n} commits not pushed`),
    unmerged: (n: number) => (n === 1 ? '1 commit not merged' : `${n} commits not merged`), children: (n: number) => (n === 1 ? '1 workspace inside' : `${n} workspaces inside`), terminals: (n: number) => (n === 1 ? '1 terminal open' : `${n} terminals open`),
  },
  es: {
    finished: (n: number) => (n === 1 ? '1 terminado' : `${n} terminados`), close: (name: string) => `Cerrar ${name}`, all: (n: number) => `Cerrar los ${n}`, not: 'Sin cerrar',
    merged: 'Rama fusionada', unchanged: 'Sin cambios', failed: (why: string) => `No se ha cerrado: ${why}`, unknown: () => 'No se ha podido comprobar',
    dirty: (n: number) => (n === 1 ? '1 cambio sin guardar' : `${n} cambios sin guardar`), ignored: (n: number) => (n === 1 ? '1 archivo que git ignora' : `${n} archivos que git ignora`), unpushed: (n: number) => (n === 1 ? '1 commit sin subir' : `${n} commits sin subir`),
    unmerged: (n: number) => (n === 1 ? '1 commit sin fusionar' : `${n} commits sin fusionar`), children: (n: number) => (n === 1 ? '1 workspace dentro' : `${n} workspaces dentro`), terminals: (n: number) => (n === 1 ? '1 terminal abierta' : `${n} terminales abiertas`),
  },
}

const merged = new Map<string, { at: number; yes: boolean }>()
/** Whether GitHub merged exactly this commit. When the main branch has changed the same lines since, a squash leaves no other trace of it. */
async function wasMerged(path: string, branch: string, head: string) {
  const known = merged.get(head)
  if (known && (known.yes || Date.now() - known.at < 300_000)) return known.yes
  const yes = !!branch && await run(['gh', 'pr', 'list', '--head', branch, '--state', 'merged', '--json', 'headRefOid'], { cwd: path })
    .then(out => JSON.parse(out).some((pull: any) => pull.headRefOid === head), () => false)
  merged.set(head, { at: Date.now(), yes })
  return yes
}

/** What tools write again by themselves. */
const REMADE = ['node_modules', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.next', '.turbo', '.cache', '.expo', 'dist', 'build', 'target', 'DerivedData', 'coverage',
  '*.tsbuildinfo', '*.pyc', 'next-env.d.ts', '.DS_Store']

/** How many ignored files would go with the workspace: the ones that no tool makes again and that the main one does not have too. */
async function onlyHere(path: string, git: (...args: string[]) => Promise<string>) {
  const files = (await git('ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', '.',
    ...REMADE.flatMap(name => [`:(exclude,glob)**/${name}`, `:(exclude,glob)**/${name}/**`]))).split('\0').filter(Boolean)
  const main = (await git('worktree', 'list', '--porcelain', '-z')).split('\0')[0]!.replace(/^worktree /, '')
  let count = 0
  for (const file of files) {
    const mine = join(path, file), other = join(main, file)
    const [a, b] = await Promise.all([mine, other].map(f => lstat(f).catch(() => undefined)))
    // A link keeps nothing itself.
    if (a?.isSymbolicLink()) continue
    if (!a || !b?.isFile() || a.size !== b.size || !(await readFile(mine)).equals(await readFile(other))) count++
  }
  return count
}

/** What git knows about a workspace. It only reads, and what it cannot find out counts against closing. */
export const inspect: Inspect = async (path, branch) => {
  const git = (...args: string[]) => gitIn(path, ...args)
  // Git would answer for the folder this runs in.
  if (!path) return { kept: 'unknown', count: 0 }
  try {
    const changes = await git('status', '--porcelain', '--untracked-files=all')
    if (changes) return { kept: 'dirty', count: changes.split('\n').length }
    // Changes that git was told not to look at.
    const unseen = (await git('ls-files', '-v')).split('\n').filter(line => /^[a-zS] /.test(line)).map(line => lstat(join(path, line.slice(2))).then(() => 1, () => 0))
    const hidden = (await Promise.all(unseen)).filter(Boolean).length
    if (hidden) return { kept: 'dirty', count: hidden }
    const head = await git('rev-parse', 'HEAD')
    const mains = await mainsOf(path)
    if (!mains.length) return { kept: 'unknown', count: 0 }
    for (const main of mains) {
      const inside = await git('merge-base', '--is-ancestor', head, main).then(() => true, () => false)
      // Merging it would change nothing: a squash brought all of it, on any server.
      if (!inside && await git('merge-tree', '--write-tree', main, head).catch(() => '') !== await git('rev-parse', `${main}^{tree}`)) continue
      const count = await onlyHere(path, git)
      return count ? { kept: 'ignored', count } : { gone: inside && (await git('rev-list', '--first-parent', main)).split('\n').includes(head) ? 'unchanged' : 'merged' }
    }
    if (await wasMerged(path, branch, head)) {
      const count = await onlyHere(path, git)
      return count ? { kept: 'ignored', count } : { gone: 'merged' }
    }
    const unpushed = Number(await git('rev-list', '--count', 'HEAD', '--not', '--remotes'))
    return unpushed ? { kept: 'unpushed', count: unpushed } : { kept: 'unmerged', count: Number(await git('rev-list', '--count', 'HEAD', '--not', ...mains)) }
  } catch { return { kept: 'unknown', count: 0 } }
}

interface Finished { id: string; source: string; worktree: string; place: Place; at: number; verdict: Verdict }
/** held: can be undone. closing: its source is on it. */
interface Closing { id: string; source: string; worktree: string; name: string; card: string; state: 'held' | 'closing'; releaseAt: number; /** The push that asked for it, which may be for several. */ act?: Act }

const KEY = 'closing:', LATER = 'finished:later'
/** The card of finished work. Its id changes with its lanes, so a push never lands on another workspace. */
const CARD = 'finished'
export const isFinished = (id: string) => id === CARD || id.startsWith(`${CARD}-`)
const LANES = 3
const FRESH = 30_000

export interface ClosingOptions { language: 'en' | 'es'; undoSeconds: number; laterMinutes: number; inspect?: Inspect }

/** Workspaces whose agents finished everything, and closing them. The model only says that an agent is done: the rest is checked here. */
export class Closings {
  #store: Store
  #sources: Record<string, Source>
  #options: ClosingOptions
  #found = new Map<string, Finished>()
  #checked = new Map<string, { at: number; key: string; verdict: Verdict }>()
  #failed = new Map<string, string>()
  #timers = new Set<NodeJS.Timeout>()

  constructor(store: Store, sources: Record<string, Source>, options: ClosingOptions) {
    this.#store = store
    this.#sources = sources
    this.#options = options
    for (const closing of this.#all()) {
      if (closing.state === 'held') this.#releaseLater(closing.card, closing.releaseAt)
      // Nobody knows how that ended. If the workspace is still there, it is offered again.
      else store.forget(KEY + closing.id)
    }
  }

  stop() { for (const timer of this.#timers) clearTimeout(timer) }
  #all() { return this.#store.all<Closing>(KEY).map(([, closing]) => closing) }
  get busy() { return this.#all().filter(c => c.state === 'closing').length }

  /** Looks for finished workspaces among what the source sees now. */
  async look(source: string, agents: Agent[], places: Map<string, Place>) {
    if (!this.#sources[source]!.close) return
    const found = new Map<string, Finished>()
    const queue = [...places]
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let next; (next = queue.shift());) {
        const one = await this.#check(source, next[0], agents, next[1])
        if (one) found.set(one.id, one)
      }
    }))
    for (const [id, one] of this.#found) if (one.source === source && !found.has(id)) this.#found.delete(id)
    for (const [id, one] of found) this.#found.set(id, one)
  }

  /** Nothing when it has work, questions or loose ends, which have cards of their own. */
  async #check(source: string, worktree: string, agents: Agent[], place: Place, again = false): Promise<Finished | undefined> {
    const here = agents.filter(a => a.worktree === worktree)
    // An agent of the workspace that is not in the list may be doing anything.
    if (place.fixed || !here.length || here.length !== place.agents) return
    const live = new Set(this.#store.live().map(c => c.session))
    const done = here.every(a => {
      const seen = this.#store.read<{ at: number; outcome?: string }>(`seen:${a.id}`)
      return a.state === 'done' && !live.has(a.id) && seen?.at === a.updatedAt && seen.outcome === 'finished'
    })
    if (!done) return
    const id = `${source}:${worktree}`, key = here.map(a => a.updatedAt).join(), at = Math.max(...here.map(a => a.updatedAt))
    if (place.children) return { id, source, worktree, place, at, verdict: { kept: 'children', count: place.children } }
    if (place.terminals) return { id, source, worktree, place, at, verdict: { kept: 'terminals', count: place.terminals } }
    const known = this.#checked.get(id)
    if (!again && known?.key === key && Date.now() - known.at < FRESH) return { id, source, worktree, place, at, verdict: known.verdict }
    const verdict = await (this.#options.inspect ?? inspect)(place.path, place.branch)
    this.#checked.set(id, { at: Date.now(), key, verdict })
    return { id, source, worktree, place, at, verdict }
  }

  #split() {
    const leaving = new Set(this.#all().map(c => c.id))
    const all = [...this.#found.values()].filter(f => !leaving.has(f.id)).sort((a, b) => a.place.name.localeCompare(b.place.name) || a.id.localeCompare(b.id))
    return { ready: all.filter(f => 'gone' in f.verdict), kept: all.filter(f => 'kept' in f.verdict) }
  }
  get kept() { return this.#split().kept.length }

  /** The last card of the deck: a lane for each workspace that can be closed, and one for all of them. */
  card(): Card | undefined {
    const { ready, kept } = this.#split()
    if (!ready.length) return
    const say = SAY[this.#options.language]
    const options = ready.slice(0, LANES).map(f => ({ label: clean(say.close(f.place.name), 60), risky: true, sub: this.#why(f) }))
    if (ready.length > 1) options.push({ label: say.all(ready.length), risky: true, sub: '' })
    const id = createHash('sha256').update(ready.map(f => f.id).join('\n')).digest('hex').slice(0, 16)
    return {
      ...this.#blank(), id: `${CARD}-${id}`, source: ready[0]!.source, question: say.finished(ready.length), options, since: Math.max(...ready.map(f => f.at)), finished: ready.length, kept: kept.length, text: this.text(),
      laterUntil: this.#store.read<number>(LATER) ?? 0,
    }
  }

  #why({ id, verdict }: Finished) {
    const say = SAY[this.#options.language], failed = this.#failed.get(id)
    return failed ? say.failed(failed) : 'gone' in verdict ? say[verdict.gone] : say[verdict.kept](verdict.count)
  }

  /** Everything that is finished, with the reason of each one. */
  text() {
    const { ready, kept } = this.#split()
    const line = (f: Finished) => `- **${f.place.name}** \`${f.place.repo}/${f.place.branch}\`: ${this.#why(f)}`
    const say = SAY[this.#options.language], part = (title: string, some: Finished[]) => (some.length ? [`### ${title}\n${some.map(line).join('\n')}`] : [])
    return [...part(say.not, kept), ...part(say.finished(ready.length), ready)].join('\n\n')
  }

  #blank(): Card {
    return {
      id: randomUUID(), session: '', hash: '', title: '', repo: '', branch: '', path: '', since: Date.now(), text: '', picker: false,
      question: '', why: '', options: [], recommended: -1, blocks: '', pr: 0,
      state: 'open', busy: false, laterUntil: 0, thread: [], answer: '', releaseAt: 0, error: '', updatedAt: 0,
    }
  }

  answer(id: string, option: unknown, by?: By): Card {
    const card = this.card(), { ready } = this.#split()
    if (card?.id !== id) throw new Conflict('Other workspaces are finished now')
    const label = Number.isInteger(option) ? card.options[option as number]?.label : undefined
    if (!label) throw new Conflict('No such workspace')
    const all = ready.length > 1 && option === card.options.length - 1
    const releaseAt = Date.now() + this.#options.undoSeconds * 1000
    const act = toAct({ ...card, answer: label, choice: option as number }, 'accept', Date.now(), by)
    for (const f of all ? ready : [ready[option as number]!]) {
      this.#failed.delete(f.id)
      this.#store.write(KEY + f.id, { id: f.id, source: f.source, worktree: f.worktree, name: f.place.name, card: id, state: 'held', releaseAt, act } satisfies Closing)
    }
    this.#releaseLater(id, releaseAt)
    return { ...card, state: 'held', answer: label, releaseAt }
  }

  undo(id: string): Card {
    const held = this.#all().filter(c => c.card === id && c.state === 'held')
    if (!held.length) throw new Conflict('Already closed')
    for (const { id } of held) this.#store.forget(KEY + id)
    return this.card() ?? { ...this.#blank(), id }
  }

  later(id: string, until: number): Card {
    const card = this.card()
    if (card?.id !== id) throw new Conflict('Other workspaces are finished now')
    this.#store.write(LATER, until)
    return { ...card, laterUntil: until }
  }

  #releaseLater(card: string, releaseAt: number) {
    const timer = setTimeout(() => {
      this.#timers.delete(timer)
      this.#release(card).catch(error => console.error('closing:', error.message))
    }, Math.max(0, releaseAt - Date.now()))
    this.#timers.add(timer)
  }

  async #release(card: string) {
    const held = this.#all().filter(c => c.card === card && c.state === 'held' && c.releaseAt <= Date.now() + 5)
    for (const closing of held) this.#store.write(KEY + closing.id, { ...closing, state: 'closing' })
    let act = held[0]?.act
    for (const closing of held) {
      try {
        const source = this.#sources[closing.source]
        if (!source?.close) throw new Error(`${closing.source} is no longer in the config`)
        // Everything may have changed since it was offered, so all of it is looked at again.
        const [agents, places] = await Promise.all([source.agents(), source.places()])
        const place = places.get(closing.worktree)
        const now = place && await this.#check(closing.source, closing.worktree, agents, place, true)
        // Git takes a while, and somebody may have started an agent there meanwhile.
        const still = now && 'gone' in now.verdict && (await source.agents()).filter(a => a.worktree === closing.worktree)
        if (still && (still.length !== place!.agents || still.some(a => a.state !== 'done' || a.updatedAt > now.at))) this.#found.delete(closing.id)
        else if (now && 'gone' in now.verdict) {
          await source.close(closing.worktree)
          this.#found.delete(closing.id)
          this.#store.together(() => {
            this.#store.save({ ...this.#blank(), title: closing.name, state: 'answered', answer: SAY[this.#options.language].close(closing.name) })
            if (act) this.#store.record(act)
          })
          // One push, however many it closes.
          act = undefined
        } else if (now) this.#found.set(closing.id, now)
        else this.#found.delete(closing.id)
      } catch (error) {
        this.#failed.set(closing.id, clean((error as Error).message, 200))
      } finally {
        this.#store.forget(KEY + closing.id)
      }
    }
  }
}
