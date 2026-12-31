import { Conflict, type Model, type Program, type Source } from './source.ts'
import type { Store } from './store.ts'

/** What to start a new agent with. No model is the one its program uses by itself. */
export interface Choice { program: string; model?: string; effort?: string }
/** A program as the lists show it: one that reaches several providers is there once for each, and then its `needsModel`, or it would run in any of them. */
interface Entry { id: string; name: string; needsModel?: true; models: (Omit<Model, 'group'> & { old?: true })[] }
interface Saved { at: number; models: Model[] }

const SAVED = 'models:', CHOSEN = 'chosen'
/** How old a list may be, and how long somebody waits for the first one. */
const FRESH = 600_000, WAIT = 3000

/** The family of a model and its version: "Name 4.1 Mini 1214 (free)" is a "name mini" 4.1. Bigger numbers are dates and sizes. */
function versionOf(name: string) {
  const family: string[] = [], version: number[] = []
  for (const word of name.toLowerCase().replace(/\(.*?\)/g, '').split(/[\s-]+/)) {
    const [, letter, numbers] = word.match(/^([a-z]?)(\d+(?:\.\d+)*)$/) ?? []
    if (!numbers) family.push(word)
    else if (Number.parseInt(numbers) < 100) { version.push(...numbers.split('.').map(Number)); if (letter !== 'v') family.push(letter!) }
  }
  return { family: family.filter(Boolean).join(' '), version }
}
/** Those that have a newer version in the same list go last, marked. */
export function newestFirst<T extends { name: string }>(models: T[]): (T & { old?: true })[] {
  const parts = models.map(m => versionOf(m.name))
  const newer = (a: number[], b: number[]) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
    return false
  }
  const old = parts.map(p => p.version.length > 0 && parts.some(o => o.family === p.family && newer(o.version, p.version)))
  return [...models.filter((_, i) => !old[i]), ...models.filter((_, i) => old[i]).map(m => ({ ...m, old: true as const }))]
}

/** The programs that can start an agent, and their models. */
export class Programs {
  #store: Store
  #sources: Record<string, Source>
  #asking = new Map<string, Promise<void>>()
  constructor(store: Store, sources: Record<string, Source>) {
    this.#store = store
    this.#sources = sources
  }

  #saved(key: string) { return this.#store.read<Saved>(SAVED + key) }

  /** Asks again, once at a time. A list that fails, or comes cut short, does not take the place of a good one. */
  #ask(source: string, program: string) {
    const key = `${source}:${program}`
    const asking = this.#asking.get(key) ?? this.#sources[source]!.models!(program).then(({ models, partial }) => {
      if (partial && models.length < (this.#saved(key)?.models.length ?? 1)) throw new Error('its list came cut short')
      this.#store.write(SAVED + key, { at: Date.now(), models })
    }).catch(error => console.error(`models of ${program}:`, error.message)).finally(() => { this.#asking.delete(key) })
    this.#asking.set(key, asking)
    return asking
  }

  /** `chosen` has the last choices, newest first, so that the box opens with the last one and the lists begin with them. */
  async list(): Promise<{ programs: Entry[]; chosen: Choice[] }> {
    const names = Object.keys(this.#sources).filter(name => this.#sources[name]!.programs)
    const all = (await Promise.all(names.map(async name => (await this.#sources[name]!.programs!()).map(p => ({ source: name, ...p }))))).flat()
    // A slow one is no reason to wait for it, unless nothing is known of it yet.
    const late = new Promise(resolve => setTimeout(resolve, WAIT).unref())
    await Promise.all(all.map(({ source, id }) => {
      const saved = this.#saved(`${source}:${id}`)
      const asked = saved && Date.now() - saved.at < FRESH || !this.#sources[source]!.models ? undefined : this.#ask(source, id)
      return saved ? undefined : asked && Promise.race([asked, late])
    }))
    const programs = all.flatMap(({ source, id, name }: Program & { source: string }) => {
      const models = this.#saved(`${source}:${id}`)?.models ?? [], groups = [...new Set(models.map(m => m.group ?? ''))]
      if (groups.length < 2) return [{ id: `${source}:${id}`, name, models: newestFirst(models.map(({ group, ...m }) => m)) }]
      return groups.map(group => ({ id: `${source}:${id}/${group}`, name: group || name, needsModel: true as const, models: newestFirst(models.filter(m => (m.group ?? '') === group).map(({ group, ...m }) => m)) }))
    })
    return { programs, chosen: this.#store.read<Choice[]>(CHOSEN) ?? [] }
  }

  /** The words for the source, once it is sure that they are in the lists. */
  async take({ program, model, effort }: { program?: unknown; model?: unknown; effort?: unknown }): Promise<Choice | undefined> {
    if (program === undefined) return
    const { programs, chosen } = await this.list()
    const found = programs.find(p => p.id === program), one = found?.models.find(m => m.id === model)
    if (!found || (found.needsModel && !model) || (model && !one) || (effort && !one?.efforts.includes(effort as string))) throw new Conflict('No such model')
    const choice: Choice = { program: found.id, ...(one && { model: one.id }), ...(effort ? { effort: effort as string } : {}) }
    this.#store.write(CHOSEN, [choice, ...chosen.filter(c => c.program !== choice.program || c.model !== choice.model)].slice(0, 12))
    return choice
  }
}
/** Its id in its source, without the provider. */
export const programOf = (id: string) => id.slice(id.indexOf(':') + 1).split('/')[0]!
