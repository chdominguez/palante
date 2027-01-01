import { createHash, randomUUID } from 'node:crypto'
import { byUrgency, hash, stops, toDecision, toLabel, toReplies, toSteps, type Card, type Decision, type Option } from './cards.ts'
import { Closings, isFinished, type Inspect } from './closing.ts'
import { arrange, attach, LIMITS, RULES, type Attached, type Folders } from './files.ts'
import { Feed, type FeedOptions } from './feed.ts'
import type { Chooser } from './screens.ts'
import { withFiles, type Given } from './given.ts'
import type { Extraction, Extractor } from './extract.ts'
import { Conflict, Launches } from './launch.ts'
import { kindOf, recover, toAct, type By } from './record.ts'
import type { Agent, Entry, Place, Reply, Source } from './source.ts'
import type { Store } from './store.ts'

export interface EngineOptions {
  exclude: string[]
  maxAgeDays: number
  language: 'en' | 'es'
  undoSeconds: number
  laterMinutes: number
  /** Folder where new projects go. */
  projects?: string
  /** A chat must be quiet this long before it is read: agents often start again at once. */
  settleMs?: number
  /** Chooses what each card shows. Without it, or when it fails, the rules do. */
  choose?: Chooser
  feed?: Partial<FeedOptions>
  /** Stands in for git in the tests. */
  inspect?: Inspect
}

export { Conflict }

const SAY = {
  en: {
    answer: (q: string, a: string) => `Answer to "${q}": ${a}`,
    ask: (q: string, about: string, text: string) =>
      `About "${q}"${about && ` (${about})`}: ${text}\n\nJust answer this. The decision is still open, so don't act on it yet.`,
    left: (n: number) => (n === 1 ? '1 thing left' : `${n} things left`), goOn: 'Go on with it', leave: 'Leave it',
    more: (left: string) => `Go on with what you left:\n${left}`,
    about: (left: string, text: string) => `About what you left:\n${left}\n\n${text}`,
  },
  es: {
    answer: (q: string, a: string) => `Respuesta a «${q}»: ${a}`,
    ask: (q: string, about: string, text: string) =>
      `Sobre «${q}»${about && ` (${about})`}: ${text}\n\nContesta solo a esto. La decisión sigue abierta: no hagas nada todavía.`,
    left: (n: number) => (n === 1 ? 'Queda 1 cosa' : `Quedan ${n} cosas`), goOn: 'Sigue con esto', leave: 'Déjalo así',
    more: (left: string) => `Sigue con lo que has dejado:\n${left}`,
    about: (left: string, text: string) => `Sobre lo que has dejado:\n${left}\n\n${text}`,
  },
}

const sourceOf = (card: Card) => card.source ?? 'orca'
const lastIndex = (entries: Entry[], role: string) => entries.findLastIndex(e => e.kind === 'message' && e.role === role && e.text)
/** A message is told by what it answers too: two that say "Go on?" are not the same question. */
const turn = (entries: Entry[], at: number) => {
  const prompt = entries.slice(0, Math.max(0, at)).findLast(e => e.role === 'user' && e.text)?.text
  return hash(entries[at]?.text ?? '') + (prompt ? `:${hash(prompt)}` : '')
}
/** A long turn pushes what it answers out of what can be read: then the message alone has to do. A new prompt is always a new turn. */
const sameTurn = (now: string, before = '') => now === before || (!now.includes(':') && now === before.split(':')[0])
/** The lanes of a card with loose ends. Leaving it says nothing to the agent. */
const GO_ON = 0, LEAVE = 1
const bulleted = (left: string[]) => left.map(x => `- ${x}`).join('\n')
const pendingQuestion = (entries: Entry[]) => entries.findLast(e => e.kind === 'question' && e.pending && e.text)

/** The questions on screen, when they do not fit in the lanes of one card. */
const stepsOf = ({ steps, text, options = [], subs }: Entry) =>
  steps ? toSteps(steps) : options.length > 4 ? toSteps([{ question: text!, options, subs }]) : undefined

export class Engine {
  error = ''
  launches: Launches
  closings: Closings
  feed: Feed
  #store: Store
  #sources: Record<string, Source>
  #extract: Extractor
  #options: EngineOptions
  #ticking = false
  #timers = new Set<NodeJS.Timeout>()
  /** Chats whose last read failed, and when to try again. Keeps a broken extractor from running on every tick. */
  #retryAt = new Map<string, { until: number; updatedAt: number }>()
  /** The agents of each source, from the last visit. `working` is when that turn was first seen, or 0. */
  #listed = new Map<string, { id: string; title: string; said: string; working: number }[]>()

  constructor(store: Store, sources: Record<string, Source>, extract: Extractor, options: EngineOptions) {
    this.#store = store
    this.#sources = sources
    this.#extract = extract
    this.#options = options
    this.launches = new Launches(store, sources, options.undoSeconds, options.projects, options.language)
    this.closings = new Closings(store, sources, options)
    this.feed = new Feed(store, options.feed)
    // Once: what was answered before there was a record.
    if (!store.read('recovered')) store.together(() => {
      for (const act of recover(store.cards(), options.laterMinutes)) store.record(act)
      store.write('recovered', Date.now())
    })
    for (const old of store.live()) {
      // One that a program posted has no chat to be read again from.
      const card = old.session || old.rules === RULES ? old : store.save({ ...old, ...this.#with(old, [old.text], { workspace: old.path }) })
      if (card.state === 'held') this.#releaseLater(card)
      // The process died mid-send. The next tick reads the chat and finds out whether it arrived.
      if (card.state === 'sending') store.save({ ...card, state: 'open', error: 'failed' })
    }
  }

  stop() {
    this.launches.stop()
    this.closings.stop()
    for (const timer of this.#timers) clearTimeout(timer)
  }

  view() {
    const now = Date.now()
    const live = this.#store.live()
    const open = live.filter(c => c.state === 'open' && !c.busy)
    open.sort(byUrgency)
    // Always the last one.
    const finished = this.closings.card()
    if (finished) open.push(finished)
    return {
      cards: open.filter(c => c.laterUntil <= now),
      later: open.filter(c => c.laterUntil > now),
      kept: this.closings.kept,
      asked: live.filter(c => c.state === 'asked').length + this.closings.busy,
      done: this.#store.answeredSince(new Date().setHours(0, 0, 0, 0)).slice(0, LIMITS.done),
      error: this.error,
    }
  }

  // Sources

  /** Reads the agents once. Safe to call on a timer: overlapping calls are dropped. */
  async tick() {
    if (this.#ticking) return
    this.#ticking = true
    // One that is down must not hide the agents of the others.
    const down = await Promise.all(Object.keys(this.#sources).map(name => this.#visit(name).then(() => false, error => {
      console.error(`${name}:`, error.message)
      return true
    })))
    this.error = down.includes(true) ? 'agents' : ''
    this.#ticking = false
  }

  async #visit(source: string) {
    const [agents, places] = await Promise.all([this.#sources[source]!.agents(), this.#sources[source]!.places()])
    this.launches.seen(source, agents, places)
    // It starts models of its own, and no question waits for them.
    void this.feed.look(source, this.#sources[source]!, agents.filter(a => !this.#excluded(a) && a.updatedAt > Date.now() - this.#options.maxAgeDays * 86_400_000), places, this.#options.settleMs ?? 8000, agents)
    this.#listed.set(source, agents.filter(a => !this.#excluded(a)).map(a => ({
      id: a.id, title: places.get(a.worktree)?.name || a.title, said: a.said ?? '', working: this.#turn(a),
    })))
    const live = new Map(this.#store.live().filter(c => c.session && sourceOf(c) === source).map(c => [c.session, c]))
    const recent = Date.now() - this.#options.maxAgeDays * 86_400_000
    const queue = agents.filter(a => live.has(a.id) || (a.updatedAt > recent && !this.#excluded(a)))
    // A few at a time: each one may start a model.
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let agent; (agent = queue.shift());) await this.#follow(source, agent, places.get(agent.worktree), live.get(agent.id))
    }))
    await this.closings.look(source, agents, places)
    const known = new Set(agents.map(a => a.id))
    for (const card of live.values()) {
      if (known.has(card.session)) continue
      const current = this.#store.get(card.id)!
      if (current.state === 'open' || current.state === 'asked') this.#store.save({ ...current, state: 'gone' })
    }
  }

  /** How long an agent has been at it is not in the lists, so it is kept here, also between restarts. */
  #turn({ id, state }: Agent) {
    const key = `turn:${id}`, began = this.#store.read<number>(key)
    if (state !== 'working') {
      if (began) this.#store.forget(key)
      return 0
    }
    if (began) return began
    const now = Date.now()
    this.#store.write(key, now)
    return now
  }

  agents() { return [...this.#listed.values()].flat() }

  /** The last message of an agent that is listed. */
  async said(id: string) {
    const source = [...this.#listed].find(([, agents]) => agents.some(a => a.id === id))?.[0]
    if (!source) throw new Conflict('This agent is gone')
    const entries = await this.#sources[source]!.read(id)
    return entries[lastIndex(entries, 'assistant')]?.text ?? ''
  }

  #excluded(agent: Agent) {
    return this.#options.exclude.some(x => x === agent.id || x.toLowerCase() === agent.title.toLowerCase())
  }

  async #follow(source: string, agent: Agent, place: Place | undefined, listed: Card | undefined) {
    // It waited for its turn, and the owner may have acted meanwhile.
    const card = listed && this.#store.get(listed.id)
    if (card?.state === 'answered' || card?.state === 'gone') return
    if (agent.state === 'working') {
      if (card?.state === 'open' && !card.busy) this.#store.save({ ...card, busy: true })
      return
    }
    if (card?.state === 'held' || card?.state === 'sending') return
    const seen = this.#store.read<{ at: number; hash: string; outcome?: string }>(`seen:${agent.id}`)
    if (seen?.at === agent.updatedAt && !card?.busy && card?.state !== 'asked' && (!card || card.rules === RULES)) return
    if (Date.now() - agent.updatedAt < (this.#options.settleMs ?? 8000)) return
    const retry = this.#retryAt.get(agent.id)
    if (retry && retry.until > Date.now() && retry.updatedAt === agent.updatedAt) return
    try {
      await this.#readChat(source, agent, place, card, seen)
      this.#retryAt.delete(agent.id)
    } catch (error) {
      this.#retryAt.set(agent.id, { until: Date.now() + 300_000, updatedAt: agent.updatedAt })
      const current = card && this.#store.get(card.id)
      if (current?.state === 'open' && current.busy) this.#store.save({ ...current, busy: false })
      console.error('reading an agent:', (error as Error).message)
    }
  }

  async #readChat(source: string, agent: Agent, place: Place | undefined, listed: Card | undefined, seen?: { hash: string; outcome?: string }) {
    const entries = await this.#sources[source]!.read(agent.id)
    const card = listed && this.#store.get(listed.id)
    if (card?.state !== listed?.state) return
    const at = lastIndex(entries, 'assistant')
    const picker = pendingQuestion(entries)
    const message = entries[at]?.text ?? ''
    if (!message && !picker) {
      if (card?.busy) this.#store.save({ ...card, busy: false })
      return
    }
    const answerable = !!picker?.id && !!this.#sources[source]!.answer
    const key = picker ? hash(`${picker.id ?? ''}${picker.text}`) : turn(entries, at)
    const asked = card?.state === 'asked' ? card.thread.at(-1)!.q : undefined
    if (card && asked) {
      const question = entries.findLastIndex(e => e.role === 'user' && e.text?.includes(asked))
      // The question may still be queued behind another turn, but not for ever.
      if (question < 0 || Math.max(at, picker ? entries.lastIndexOf(picker) : -1) < question) {
        if (Date.now() - card.updatedAt > 600_000) this.#store.save({ ...card, state: 'open', error: 'failed', thread: card.thread.slice(0, -1) })
        return
      }
    } else if (sameTurn(key, seen?.hash)) {
      // A task that came after it and got no answer is not finished.
      const more = entries.slice(at + 1).some(e => e.role === 'user' && e.text)
      this.#store.write(`seen:${agent.id}`, { ...seen, at: agent.updatedAt, hash: key, ...(more && { outcome: undefined }) })
      // A card from before these rules gets what they find without being asked again.
      const old = card?.rules !== RULES
      if (!card || !(card.busy || old)) return
      const fresh = old ? await this.#attached(source, card, entries, place) : {}
      if (!this.#moved(card)) this.#store.save({ ...this.#store.get(card.id)!, busy: false, ...fresh })
      return
    }

    const { decision: asks, same, reply, left, outcome }: Extraction = picker
      ? { decision: toDecision({ question: picker.text, options: picker.options?.map((label, i) => ({ label, sub: picker.subs?.[i], risky: picker.risky?.includes(label) })) }), reply: '' }
      : await this.#extract({
        message, asked,
        prompt: entries.slice(0, at).findLast(e => e.role === 'user' && e.text)?.text,
        // All that was said since it asked: the answer may have come by another way, and the last message be about something else.
        since: card && entries.slice(Math.max(0, entries.findLastIndex(e => e.kind === 'message' && hash(e.text ?? '') === (card.origin ?? card.hash))), at).filter(e => e.kind === 'message' && e.text).map(e => `${e.role}: ${e.text!.slice(-4000)}`),
        // A question that left the screen was answered there.
        open: card && !card.left?.length && !card.picker && !card.pending ? { question: card.question, options: card.options.map(o => o.label) } : undefined,
      }).catch(error => {
        // There is something newer, and nobody to read it: better the old question, which still cannot approve it, than none. A reply is there to read as it came.
        const now = card && this.#store.get(card.id)
        if (now && now.state === card.state) this.#store.save({ ...now, state: 'open', busy: false, error: 'changed', ...(asked && { laterUntil: 0, thread: now.thread.with(-1, { q: asked, a: message.slice(0, 220) }) }) })
        throw error
      })

    // Loose ends in the reply do not take the place of a question that is still open.
    const found = asks ?? (asked && !card?.left?.length ? null : this.#looseEnds(left))
    // The owner may have acted while the model was thinking.
    const current = card && this.#store.get(card.id)
    if (card && this.#moved(card)) return

    // With no words for it, a decision that is still open keeps its own, marks and all.
    const own = current && (same || asked)
      ? { question: current.question, why: current.why, options: current.options, recommended: current.recommended, blocks: current.blocks, pr: current.pr, left: current.left } : null
    // A mark that an option had is not lost because the model forgets it the second time.
    const old = current?.options ?? [], marked = !!same && old.some(o => o.risky)
    for (const o of found?.options ?? []) o.risky ||= old.find(x => x.label === o.label)?.risky ?? (marked && !stops(o))
    const decision = found ?? own
    let next: Card | undefined
    if (decision) {
      const kept = same || asked || (current?.question === decision.question && String(current.left ?? '') === String(decision.left ?? ''))
      const now: Card = {
        ...(current ?? this.#blank()),
        // Always another card: an answer to the old one, from a screen that has not heard yet, must not count for this one.
        id: randomUUID(), state: 'open', answer: '', choice: undefined,
        ...decision, left: decision.left, origin: current && (same || !found) ? current.origin ?? current.hash : hash(message),
        ...(kept ? {} : { thread: [], laterUntil: 0, error: current?.error === 'changed' ? 'changed' as const : '' as const, since: agent.updatedAt }),
        ...(current && asked ? { thread: current.thread.with(-1, { q: asked, a: reply || (at > entries.findLastIndex(e => e.role === 'user' && e.text?.includes(asked)) ? message.slice(0, 220) : undefined) }), laterUntil: 0, error: '' as const } : {}),
        source, session: agent.id, hash: key, text: message || picker?.text || '', busy: false,
        picker: !!picker && !answerable, pending: answerable ? picker?.id : undefined, steps: answerable ? stepsOf(picker!) : undefined, replies: undefined, permission: picker?.permission, by: undefined,
        title: place?.name || agent.title, repo: place?.repo || agent.repo, branch: place?.branch ?? '', path: place?.path ?? '',
      }
      next = { ...now, ...await this.#attached(source, now, entries, place) }
      if (current && this.#moved(current)) return
    }
    this.#store.write(`seen:${agent.id}`, { at: agent.updatedAt, hash: key, outcome })
    if (next) this.#store.save(next)
    if (current) this.#store.save({ ...current, state: 'gone' })
  }

  /** The files, pictures and explanations of a card, from all that was said since the agent asked, or since it got its task. */
  /** The owner acted on it while somebody was thinking. */
  #moved(card: Card) {
    const now = this.#store.get(card.id)!
    return now.state !== card.state || now.thread.length !== card.thread.length
  }

  async #attached(source: string, card: Card, entries: Entry[], place?: Place): Promise<Partial<Card>> {
    const said = (e: Entry) => e.kind === 'message' && e.role === 'assistant' && !!e.text
    const task = entries.slice(0, lastIndex(entries, 'assistant')).findLastIndex(e => e.role === 'user' && e.text) + 1
    const origin = entries.findIndex(e => said(e) && hash(e.text!) === (card.origin ?? card.hash))
    const texts = entries.slice(origin < 0 ? task : Math.min(origin, task)).filter(said).map(e => e.text!)
    return this.#chosen(card, texts, { workspace: place?.path ?? card.path, own: this.#sources[source]?.folder?.(card.session) })
  }
  #lanes(card: Card) {
    const all = card.left?.length ? [] : card.steps ? card.steps.flatMap(s => s.options) : card.options
    return all.map((o, i) => ({ label: o.label, sub: o.sub, stops: o.stops, star: !card.steps && i === card.recommended }))
  }
  /** The same, with the screens that the model picks from what was found. */
  async #chosen(card: Card, texts: string[], folders: Folders): Promise<Partial<Card>> {
    const options = this.#lanes(card), found = attach(texts, options, folders), { choose } = this.#options
    if (!choose || !found.things.length) return this.#with(card, texts, folders, found)
    try {
      const picks = await choose({ question: [card.question, ...(card.steps?.slice(1).map(s => s.question) ?? [])].join('\n'), options: options.map(o => o.label), message: texts.join('\n\n'), things: found.things })
      return this.#with(card, texts, folders, { ...found, ...arrange(found, picks, options) })
    } catch (error) {
      console.error('choosing the screens:', (error as Error).message)
      return this.#with(card, texts, folders, found)
    }
  }
  #with(card: Card, texts: string[], folders: Folders, { files, shots: screens, subs, used }: Attached = attach(texts, this.#lanes(card), folders)): Partial<Card> {
    const explain = (list: Option[], from = 0) => list.map((o, i) => (subs[from + i] ? { ...o, sub: subs[from + i] } : o))
    const films = new Set(files.filter(f => f.kind === 'video').map(f => f.id))
    let from = 0
    return {
      files, screens, shots: screens.filter(s => !films.has(s.file)), rules: RULES,
      ...(!card.left?.length && { options: explain(card.options), steps: card.steps?.map(s => ({ ...s, options: explain(s.options, (from += s.options.length) - s.options.length) })) }),
      // The last message may only remind of the one that explains it.
      text: texts.filter((_, i) => used.has(i) || i === texts.length - 1).join('\n\n') || card.text,
    }
  }

  /** What an agent left undone, with its two ways out. */
  #looseEnds(left?: string[]): Decision | null {
    if (!left?.length) return null
    const say = SAY[this.#options.language]
    return {
      question: say.left(left.length), why: left.join(' · ').slice(0, 200), options: [{ label: say.goOn, risky: false }, { label: say.leave, risky: false }],
      recommended: GO_ON, blocks: '', pr: 0, left,
    }
  }

  #blank(): Card {
    return {
      id: randomUUID(), session: '', hash: '', title: '', repo: '', branch: '', path: '', since: Date.now(), text: '', picker: false,
      question: '', why: '', options: [], recommended: -1, blocks: '', pr: 0,
      state: 'open', busy: false, laterUntil: 0, thread: [], answer: '', releaseAt: 0, error: '', updatedAt: 0,
    }
  }

  /** A question posted by a program. Its answer is polled, or sent to `session` when given. */
  post(raw: any): Card {
    const decision = toDecision(raw)
    if (!decision) throw new Conflict('question is required')
    const str = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')
    const card: Card = {
      ...this.#blank(), ...decision, session: '',
      title: str(raw.title, 80), repo: str(raw.repo, 80), branch: str(raw.branch, 120), path: str(raw.path, 500), text: str(raw.text, 40_000),
    }
    const saved = this.#store.save({ ...card, ...this.#with(card, [card.text], { workspace: card.path }) })
    // Who posts it does not wait for the model, and it is there meanwhile as the rules show it.
    if (this.#options.choose && saved.files?.length) void this.#chosen(card, [card.text], { workspace: card.path }).then(more => {
      const now = this.#store.get(card.id)
      if (now?.state === 'open') this.#store.save({ ...now, ...more })
    })
    return saved
  }

  /** The program that posted a card takes it away. With an answer, it is one that the owner gave somewhere else. */
  close(id: string, answer?: unknown): Card {
    if (this.#store.get(id)?.session) throw new Conflict('Only a card that a program posted can be closed')
    const card = this.#open(id)
    if (answer === undefined) return this.#store.save({ ...card, state: 'gone' })
    const text = typeof answer === 'string' ? answer.trim().slice(0, 4000) : ''
    if (!text) throw new Conflict('Empty answer')
    const closed: Card = { ...card, state: 'answered', error: '', answer: text, choice: card.options.findIndex(o => o.label === toLabel(text)) }
    // The script says that it is the answer, so words like "what you said" are no question back.
    const kind = kindOf(closed)
    this.#store.together(() => {
      this.#store.save(closed)
      this.#store.record(toAct(closed, kind === 'ask' ? 'reply' : kind, Date.now()))
    })
    return closed
  }

  // Owner

  find(id: string): Card | undefined {
    if (!isFinished(id)) return this.#store.get(id)
    const card = this.closings.card()
    return card?.id === id ? card : id === 'finished' ? { ...this.#blank(), text: this.closings.text() } : undefined
  }

  #open(id: string): Card {
    const card = this.#store.get(id)
    if (card?.state !== 'open') throw new Conflict('This card is no longer open')
    return card
  }

  /** Answers with a lane or with free text. It goes out when the undo window closes. */
  answer(id: string, choice: { option?: unknown; text?: unknown; replies?: unknown; files?: Given[] }, by?: By): Card {
    if (isFinished(id)) return this.closings.answer(id, choice.option, by)
    const card: Card = { ...this.#open(id), by, given: undefined }
    if (card.picker) throw new Conflict('This question can only be answered on screen')
    if (card.steps) {
      const replies = toReplies(card.steps, choice.replies)
      if (!replies) throw new Conflict('Each question needs its answer')
      const answer = replies.map((r, i) => [...r.options.map(o => card.steps![i]!.options[o]!.label), ...(r.text ? [r.text] : [])].join(', ')).join(' · ').slice(0, 4000)
      return this.#hold({ ...card, replies, answer })
    }
    const option = Number.isInteger(choice.option) ? card.options[choice.option as number] : undefined
    const answer = option?.label ?? (typeof choice.text === 'string' ? choice.text.trim().slice(0, 4000) : '')
    if (!answer) throw new Conflict('Empty answer')
    return this.#hold({ ...card, answer, choice: option ? choice.option as number : -1, ...(!option && choice.files?.length && { given: choice.files }) })
  }

  #hold(card: Card): Card {
    const held = this.#store.save({ ...card, state: 'held', error: '', releaseAt: Date.now() + this.#options.undoSeconds * 1000 })
    this.#releaseLater(held)
    this.feed.settled(held)
    return held
  }

  undo(id: string): Card {
    if (isFinished(id)) return this.closings.undo(id)
    const card = this.#store.get(id)
    if (card?.state !== 'held') throw new Conflict('Already sent')
    return this.#store.save({ ...card, state: 'open', answer: '', releaseAt: 0 })
  }

  later(id: string, by?: By): Card {
    const until = Date.now() + this.#options.laterMinutes * 60_000
    const card = isFinished(id) ? this.closings.later(id, until) : this.#store.save({ ...this.#open(id), laterUntil: until })
    this.#store.record(toAct({ ...card, answer: '', choice: -1 }, 'later', Date.now(), by))
    return card
  }
  back(id: string, by?: By): Card {
    const card = this.#back(id)
    this.#store.record(toAct({ ...card, answer: '', choice: -1 }, 'back', Date.now(), by))
    return card
  }
  #back(id: string): Card {
    if (isFinished(id)) return this.closings.later(id, 0)
    const card = this.#store.get(id)
    // Written again while it was put off. One that a program closed has no chat to find it by.
    const now = card?.state === 'gone' && card.session ? this.#store.live().find(c => c.session === card.session && c.state === 'open')?.id : undefined
    return this.#store.save({ ...this.#open(now ?? id), laterUntil: 0 })
  }

  async ask(id: string, question: unknown, option: unknown, by?: By, files?: Given[]): Promise<Card> {
    const card = this.#open(id), at = Date.now()
    const text = typeof question === 'string' ? question.trim().slice(0, 4000) : ''
    if (!text) throw new Conflict('Empty question')
    const source = this.#sources[sourceOf(card)]
    if (!card.session || !source || card.picker || card.pending) throw new Conflict('This asker cannot be asked back')
    const about = Number.isInteger(option) ? card.options[option as number]?.label ?? '' : ''
    this.#store.save({ ...card, state: 'sending', error: '' })
    try {
      await source.send(card.session, SAY[this.#options.language].ask(card.left?.join('; ') || card.question, about, withFiles(text, files, this.#options.language)))
    } catch (error) {
      this.#store.save({ ...card, state: 'open', error: 'failed' })
      throw error
    }
    const asked: Card = { ...card, state: 'asked', error: '', thread: [...card.thread, { q: text }] }
    this.#store.together(() => {
      this.#store.save(asked)
      this.#store.record(toAct({ ...card, answer: text, choice: -1 }, 'ask', at, by))
    })
    return asked
  }

  /** The card leaves out options without words, and the source counts them all. */
  #reply({ choice = -1, answer, given }: Card, options: string[]): Reply {
    const place = options.flatMap((o, i) => (toLabel(o) ? [i] : []))[choice]
    return place === undefined ? { options: [], text: answer, files: given } : { options: [place] }
  }

  #releaseLater(card: Card) {
    const timer = setTimeout(() => {
      this.#timers.delete(timer)
      this.#deliver(card.id).catch(error => console.error('delivery:', error.message))
    }, Math.max(0, card.releaseAt - Date.now()))
    this.#timers.add(timer)
  }

  async #deliver(id: string) {
    const card = this.#store.get(id)
    // Undone, or undone and answered again: that answer has its own timer.
    if (card?.state !== 'held' || card.releaseAt > Date.now() + 5) return
    this.#store.save({ ...card, state: 'sending' })
    if (card.session && !(card.left?.length && card.choice === LEAVE)) {
      try {
        const source = this.#sources[sourceOf(card)]
        if (!source) throw new Error(`${sourceOf(card)} is no longer in the config`)
        const entries = await source.read(card.session)
        const question = pendingQuestion(entries)
        const same = card.pending ? question?.id === card.pending
          : !question && sameTurn(turn(entries, lastIndex(entries, 'assistant')), card.hash)
        if (!same) {
          // The agent has said something else since: an old yes must not approve a new question.
          this.#store.forget(`seen:${card.session}`)
          this.#retryAt.delete(card.session)
          // The next tick writes the new one. Until then the old one stays in sight, and it still cannot approve anything.
          this.#store.save({ ...card, state: 'open', error: 'changed' })
          return
        }
        const { language } = this.#options
        if (card.pending) {
          const replies = card.replies ?? [this.#reply(card, question?.options ?? [])]
          await source.answer!(card.session, card.pending, replies.map(({ files, ...r }) => (r.text ? { ...r, text: withFiles(r.text, files, language) } : r)))
        } else {
          const say = SAY[language], left = bulleted(card.left ?? []), answer = withFiles(card.answer, card.given, language)
          await source.send(card.session, !left ? say.answer(card.question, answer) : card.choice === GO_ON ? say.more(left) : say.about(left, answer))
        }
        // So that the same message does not ask again while the agent takes its time to start.
        if (!card.pending) this.#store.write(`seen:${card.session}`, { at: 0, hash: card.hash })
      } catch (error) {
        this.#store.save({ ...card, state: 'open', error: 'failed' })
        throw error
      }
    }
    // The owner wants nothing else from it, so its workspace may be offered for closing.
    const seen = card.left?.length && card.choice === LEAVE && this.#store.read<object>(`seen:${card.session}`)
    if (seen) this.#store.write(`seen:${card.session}`, { ...seen, outcome: 'finished' })
    this.#store.together(() => {
      this.#store.save({ ...card, state: 'answered', releaseAt: 0 })
      this.#store.record(toAct(card, kindOf(card), card.releaseAt - this.#options.undoSeconds * 1000, card.by))
    })
  }
}

