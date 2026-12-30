import { createHash, randomUUID } from 'node:crypto'
import { byUrgency, isRisky, toDecision, type Card } from './cards.ts'
import type { Extraction, Extractor } from './extract.ts'
import type { Agent, AgentHost, Entry, Place } from './orca.ts'
import type { Store } from './store.ts'

export interface EngineOptions {
  exclude: string[]
  maxAgeDays: number
  language: 'en' | 'es'
  undoSeconds: number
  laterMinutes: number
  /** A chat must be quiet this long before it is read: agents often start again at once. */
  settleMs?: number
}

/** The request does not fit the state of the card. */
export class Conflict extends Error {}

const SAY = {
  en: {
    answer: (q: string, a: string) => `Answer to "${q}": ${a}`,
    ask: (q: string, about: string, text: string) =>
      `About "${q}"${about && ` (${about})`}: ${text}\n\nJust answer this. The decision is still open, so don't act on it yet.`,
  },
  es: {
    answer: (q: string, a: string) => `Respuesta a «${q}»: ${a}`,
    ask: (q: string, about: string, text: string) =>
      `Sobre «${q}»${about && ` (${about})`}: ${text}\n\nContesta solo a esto. La decisión sigue abierta: no hagas nada todavía.`,
  },
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const lastIndex = (entries: Entry[], role: string) => entries.findLastIndex(e => e.kind === 'message' && e.role === role && e.text)
const pendingQuestion = (entries: Entry[]) => entries.findLast(e => e.kind === 'question' && e.pending)?.text

export class Engine {
  error = ''
  #store: Store
  #host: AgentHost | undefined
  #extract: Extractor
  #options: EngineOptions
  #ticking = false
  #timers = new Set<NodeJS.Timeout>()
  /** Chats whose last read failed, and when to try again. Keeps a broken extractor from running on every tick. */
  #retryAt = new Map<string, number>()

  constructor(store: Store, host: AgentHost | undefined, extract: Extractor, options: EngineOptions) {
    this.#store = store
    this.#host = host
    this.#extract = extract
    this.#options = options
    for (const card of store.live()) {
      if (card.state === 'held') this.#releaseLater(card)
      // The process died mid-send. The next tick reads the chat and finds out whether it arrived.
      if (card.state === 'sending') store.save({ ...card, state: 'open', error: 'failed' })
    }
  }

  stop() { for (const timer of this.#timers) clearTimeout(timer) }

  view() {
    const now = Date.now()
    const live = this.#store.live()
    const open = live.filter(c => c.state === 'open' && !c.busy)
    return {
      cards: open.filter(c => c.laterUntil <= now).sort(byUrgency),
      later: open.filter(c => c.laterUntil > now),
      asked: live.filter(c => c.state === 'asked').length,
      done: this.#store.answeredSince(new Date().setHours(0, 0, 0, 0)).slice(0, 12),
      error: this.error,
    }
  }

  // Sources

  /** Reads the agents once. Safe to call on a timer: overlapping calls are dropped. */
  async tick() {
    if (this.#ticking || !this.#host) return
    this.#ticking = true
    try {
      const [agents, places] = await Promise.all([this.#host.agents(), this.#host.places()])
      const live = new Map(this.#store.live().filter(c => c.session).map(c => [c.session, c]))
      const recent = Date.now() - this.#options.maxAgeDays * 86_400_000
      const queue = agents.filter(a => live.has(a.id) || (a.updatedAt > recent && !this.#excluded(a)))
      // A few at a time: each one may start a model.
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let agent; (agent = queue.shift());) await this.#follow(agent, places.get(agent.worktree), live.get(agent.id))
      }))
      const known = new Set(agents.map(a => a.id))
      for (const card of live.values()) {
        if (known.has(card.session)) continue
        const current = this.#store.get(card.id)!
        if (current.state === 'open' || current.state === 'asked') this.#store.save({ ...current, state: 'gone' })
      }
      this.error = ''
    } catch (error) {
      this.error = 'agents'
      console.error('tick:', (error as Error).message)
    } finally {
      this.#ticking = false
    }
  }

  #excluded(agent: Agent) {
    return this.#options.exclude.some(x => x === agent.id || x.toLowerCase() === agent.title.toLowerCase())
  }

  async #follow(agent: Agent, place: Place | undefined, card: Card | undefined) {
    if (agent.state === 'working') {
      if (card?.state === 'open' && !card.busy) this.#store.save({ ...card, busy: true })
      return
    }
    if (card?.state === 'held' || card?.state === 'sending') return
    const seen = this.#store.read<{ at: number; hash: string }>(`seen:${agent.id}`)
    if (seen?.at === agent.updatedAt && !card?.busy && card?.state !== 'asked') return
    if (Date.now() - agent.updatedAt < (this.#options.settleMs ?? 8000)) return
    if ((this.#retryAt.get(agent.id) ?? 0) > Date.now()) return
    try {
      await this.#readChat(agent, place, card, seen?.hash)
      this.#retryAt.delete(agent.id)
    } catch (error) {
      this.#retryAt.set(agent.id, Date.now() + 300_000)
      console.error('reading an agent:', (error as Error).message)
    }
  }

  async #readChat(agent: Agent, place: Place | undefined, card: Card | undefined, seenHash: string | undefined) {
    const entries = await this.#host!.read(agent.id)
    const at = lastIndex(entries, 'assistant')
    const picker = pendingQuestion(entries)
    const message = entries[at]?.text ?? ''
    if (!message && !picker) return
    const key = hash(picker ?? message)
    const asked = card?.state === 'asked' ? card.thread.at(-1)!.q : undefined
    if (card && asked) {
      const question = entries.findLastIndex(e => e.role === 'user' && e.text?.includes(asked))
      // The question may still be queued behind another turn, but not for ever.
      if (question < 0 || at < question) {
        if (Date.now() - card.updatedAt > 600_000) this.#store.save({ ...card, state: 'open', error: 'failed', thread: card.thread.slice(0, -1) })
        return
      }
    } else if (key === seenHash) {
      this.#store.write(`seen:${agent.id}`, { at: agent.updatedAt, hash: key })
      if (card?.busy) this.#store.save({ ...card, busy: false })
      return
    }

    const { decision: found, same, reply }: Extraction = picker
      ? { decision: toDecision({ question: picker }), reply: '' }
      : await this.#extract({
        message, asked,
        prompt: entries.slice(0, at).findLast(e => e.role === 'user' && e.text)?.text,
        open: card && { question: card.question, options: card.options.map(o => o.label) },
      })

    // The card keeps its own words: the same decision must not change its options under the owner's finger.
    const decision = same && card ? { ...card } : found

    // The owner may have acted while the model was thinking.
    const current = card && this.#store.get(card.id)
    if (current && (current.state !== card.state || current.thread.length !== card.thread.length)) return
    this.#store.write(`seen:${agent.id}`, { at: agent.updatedAt, hash: key })

    if (card && asked) {
      const thread = card.thread.with(-1, { q: asked, a: reply || message.slice(0, 220) })
      this.#store.save({ ...card, ...decision, thread, hash: key, text: message, state: 'open', busy: false, laterUntil: 0, error: '' })
    } else if (decision) {
      const kept = card?.question === decision.question
      this.#store.save({
        ...(card ?? this.#blank()),
        ...decision,
        ...(kept ? {} : { thread: [], laterUntil: 0, error: '' as const, since: agent.updatedAt }),
        session: agent.id, hash: key, text: picker && !message ? picker : message, picker: !!picker, busy: false,
        title: place?.name || agent.title, repo: place?.repo || agent.repo, branch: place?.branch ?? '', path: place?.path ?? '',
      })
    } else if (card) {
      this.#store.save({ ...card, state: 'gone' })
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
    return this.#store.save({
      ...this.#blank(), ...decision, session: '',
      title: str(raw.title, 80), repo: str(raw.repo, 80), branch: str(raw.branch, 120), path: str(raw.path, 500), text: str(raw.text, 40_000),
    })
  }

  // Owner

  #open(id: string): Card {
    const card = this.#store.get(id)
    if (card?.state !== 'open') throw new Conflict('This card is no longer open')
    return card
  }

  /** Turns a lane or free text into the answer, and says whether it needs a passkey. */
  resolve(id: string, choice: { option?: unknown; text?: unknown }): { text: string; risky: boolean } {
    const card = this.#open(id)
    if (card.picker) throw new Conflict('This question can only be answered on screen')
    const option = Number.isInteger(choice.option) ? card.options[choice.option as number] : undefined
    if (option) return { text: option.label, risky: option.risky }
    const text = typeof choice.text === 'string' ? choice.text.trim().slice(0, 4000) : ''
    if (!text) throw new Conflict('Empty answer')
    return { text, risky: isRisky(text) }
  }

  /** `approved` means a passkey signed this exact answer. */
  async answer(id: string, choice: { option?: unknown; text?: unknown }, approved: boolean): Promise<Card> {
    const { text, risky } = this.resolve(id, choice)
    if (risky && !approved) throw new Conflict('This answer needs a passkey')
    const card = this.#store.save({
      ...this.#open(id), state: 'held', answer: text, error: '', releaseAt: Date.now() + (risky ? 0 : this.#options.undoSeconds * 1000),
    })
    if (risky) await this.#deliver(id)
    else this.#releaseLater(card)
    return this.#store.get(id)!
  }

  undo(id: string): Card {
    const card = this.#store.get(id)
    if (card?.state !== 'held') throw new Conflict('Already sent')
    return this.#store.save({ ...card, state: 'open', answer: '', releaseAt: 0 })
  }

  later(id: string): Card {
    return this.#store.save({ ...this.#open(id), laterUntil: Date.now() + this.#options.laterMinutes * 60_000 })
  }
  back(id: string): Card { return this.#store.save({ ...this.#open(id), laterUntil: 0 }) }

  async ask(id: string, question: unknown, option: unknown): Promise<Card> {
    const card = this.#open(id)
    const text = typeof question === 'string' ? question.trim().slice(0, 4000) : ''
    if (!text) throw new Conflict('Empty question')
    if (!card.session || !this.#host || card.picker) throw new Conflict('This asker cannot be asked back')
    const about = Number.isInteger(option) ? card.options[option as number]?.label ?? '' : ''
    this.#store.save({ ...card, state: 'sending', error: '' })
    try {
      await this.#host.send(card.session, SAY[this.#options.language].ask(card.question, about, text))
    } catch (error) {
      this.#store.save({ ...card, state: 'open', error: 'failed' })
      throw error
    }
    return this.#store.save({ ...card, state: 'asked', error: '', thread: [...card.thread, { q: text }] })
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
    if (card.session) {
      try {
        const entries = await this.#host!.read(card.session)
        if (hash(entries[lastIndex(entries, 'assistant')]?.text ?? '') !== card.hash) {
          // The agent has said something else since: an old yes must not approve a new question.
          this.#store.forget(`seen:${card.session}`)
          this.#store.save({ ...card, state: 'open', error: 'changed' })
          return
        }
        await this.#host!.send(card.session, SAY[this.#options.language].answer(card.question, card.answer))
      } catch (error) {
        this.#store.save({ ...card, state: 'open', error: 'failed' })
        throw error
      }
    }
    this.#store.save({ ...card, state: 'answered', releaseAt: 0 })
  }
}

