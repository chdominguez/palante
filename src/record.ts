import { saysNo, type Card, type Option } from './cards.ts'
import { starts } from './words.ts'

/** What the owner did with a card. The first four are decisions. `back` takes a `later` back. */
export type Kind = 'accept' | 'deny' | 'choose' | 'reply' | 'ask' | 'later' | 'back'
export const DECISIONS: Kind[] = ['accept', 'deny', 'choose', 'reply']
/** From where, and whether it was a lane, typed or said. */
export interface By { client?: 'app' | 'web'; device?: string; how?: 'lane' | 'text' | 'voice' }

/** One line of the record. What nobody knows is left out. */
export interface Act extends By {
  /** When the owner did it, not when it went out. */
  at: number
  kind: Kind
  /** When the agent asked. */
  since?: number
  type: 'question' | 'steps' | 'permission' | 'left' | 'finished'
  card: string
  session?: string
  source: string
  agent: string
  repo: string
  branch?: string
  pr?: number
  question: string
  options: string[]
  recommended: number
  /** Which of the options, or -1 for own words. */
  choice: number
  risky?: boolean
  answer: string
  /** How many times the owner had asked back before. */
  asks: number
  /** Read from the cards that were there before the record: `at` is when the card last changed. */
  recovered?: true
}

const YES = /^(sí|yes|ok|okay|vale|adelante|go ahead|allow|permit\w*|aprob\w*|aprueb\w*|approv\w*|acept\w*|accept\w*)(?!\p{L})/iu
const REJECTS = /^(cancel|reject|declin|deny|deneg|denieg|rechaz)/iu
const QUESTION = /\?\s*$|^[¿\s]*((y|pero|and|but)\s+)?(por qu[eé]|qué|cómo|cuál(es)?|cuándo|dónde|cuánt[oa]s?|quién(es)?|why|what|how|which|where|who)(?!\p{L})/iu
/** Without its accents, only what cannot be an order: "que lo haga" and "como quieras" are. */
const BARE = /^((y|pero)\s+)?(que (significa|es|son|pasa|paso|ha|han|hace|hay|hiciste|diferencia)|como (es|va|funciona|lleg\w+)|cual(es)? (es|son)|donde esta|cuanto (cuesta|tarda|falta|queda))(?!\p{L})|(^|\s)(pa|para) que (sirve|es)\s*$/iu
const LEAVES = /^(keep|leave|dej|mant)/iu

/** The first words of a label tell: "Wait, I will look at it". */
const start = (label: string) => label.normalize('NFD').replace(/\p{M}/gu, '').split(/[,;:.(]|\s(?:y|o|and|or)\s/iu)[0]!.trim()
const denies = (label: string) => saysNo(start(label)) || REJECTS.test(start(label))
const agrees = (words: string) => YES.test(words) || starts('yes', words)

/** Accepting is to go ahead as proposed: with a yes, with what the agent recommends, or with the only lane that does not stop. */
export function laneKind(lanes: (string | Pick<Option, 'label' | 'stops'>)[], choice: number, recommended = -1): Kind {
  const options = lanes.map(l => (typeof l === 'string' ? l : l.label)), told = new Set(lanes.flatMap(l => (typeof l !== 'string' && l.stops ? [l.label] : [])))
  // Leaving it as it is only stops something when no other lane does: next to a "Wait", it is one of the ways to go.
  const no = (label: string) => told.has(label) || denies(label)
  const outright = options.some(o => no(o) && !LEAVES.test(start(o)))
  const stops = (label: string) => no(label) && !(outright && LEAVES.test(start(label)))
  if (stops(options[choice]!)) return 'deny'
  return agrees(options[choice]!) || choice === recommended || options.filter(o => !stops(o)).length === 1 ? 'accept' : 'choose'
}

export function kindOf({ steps, replies, options, choice = -1, recommended, permission, answer }: Card): Kind {
  if (steps) {
    const [only, ...more] = replies ?? []
    if (only && !more.length && !only.text && only.options.length === 1) return laneKind(steps[0]!.options, only.options[0]!)
    return replies?.some(r => r.options.length) ? 'choose' : 'reply'
  }
  if (choice >= 0) return laneKind(options, choice, recommended)
  // There, words are a no with its reason.
  if (permission) return 'deny'
  return QUESTION.test(answer) || BARE.test(answer) ? 'ask' : agrees(answer) ? 'accept' : denies(answer) ? 'deny' : 'reply'
}

export function toAct(card: Card, kind: Kind, at: number, by: By = {}): Act {
  const { choice = -1 } = card
  return {
    at, kind, since: card.since,
    type: card.finished ? 'finished' : card.permission ? 'permission' : card.steps ? 'steps' : card.left?.length ? 'left' : 'question',
    card: card.id, session: card.session || undefined, source: card.finished || card.session ? card.source ?? 'orca' : 'program',
    agent: card.title, repo: card.repo, branch: card.branch || undefined, pr: card.pr || undefined,
    question: card.question, options: (card.steps?.length === 1 ? card.steps[0]!.options : card.options).map(o => o.label), recommended: card.recommended,
    choice, risky: card.options[choice]?.risky, answer: card.answer, asks: card.thread.length, ...by,
  }
}

/** What the cards from before the record still tell. A card keeps only how it ended, so what was undone or put off and taken back is not here. */
export function recover(cards: Card[], laterMinutes: number): Act[] {
  const acts: Act[] = [], known = new Set<string>()
  const once = (...key: unknown[]) => !known.has(key.join('\n')) && !!known.add(key.join('\n'))
  for (const card of [...cards].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const who = card.session || card.id
    const add = (kind: Kind, at: number, rest: Partial<Act>) => acts.push({ ...toAct(card, kind, at), recovered: true, ...rest })
    // A card that is written again takes these with it.
    card.thread.forEach(({ q }, i) => { if (once('ask', who, card.since, i, q)) add('ask', card.updatedAt, { choice: -1, risky: undefined, answer: q, asks: i }) })
    if (card.laterUntil && once('later', who, card.laterUntil)) add('later', card.laterUntil - laterMinutes * 60_000, { choice: -1, risky: undefined, answer: '' })
    if (card.state !== 'answered') continue
    if (!card.question) {
      // A workspace that was closed. Its card says no more.
      add('accept', card.updatedAt, { type: 'finished', source: 'unknown', since: undefined })
      continue
    }
    // The first ones did not keep which lane it was, but the answer is its label.
    const choice = card.choice ?? card.options.findIndex(o => o.label === card.answer)
    const full = { ...card, choice }
    acts.push({ ...toAct(full, kindOf(full), card.updatedAt), recovered: true })
  }
  return acts
}

/** `period` is a year or a month, like 2026 or 2026-12, as the clocks of `zone` tell it. */
export function totals(acts: Act[], period: string, zone: string) {
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' })
  // Like 2026-12-31 18
  const times = new Map(acts.map(a => [a, clock.format(a.at)]))
  const here = acts.filter(a => times.get(a)!.startsWith(period))
  // One that comes back at once was a slip.
  const slip = (a: Act) => here.some(b => b.kind === 'back' && b.card === a.card && b.at >= a.at && b.at - a.at < 60_000)
  const count = (kind: Kind) => here.filter(a => a.kind === kind).length
  const [accepted, denied, chosen, replied] = [count('accept'), count('deny'), count('choose'), count('reply')]
  const decisions = here.filter(a => DECISIONS.includes(a.kind)), offered = decisions.filter(a => a.recommended >= 0)
  /** The part of the time that most of them share, the first one when several do. */
  const most = (from: number, to: number, among = decisions) => {
    const counts = new Map<string, number>()
    for (const a of among) { const key = times.get(a)!.slice(from, to); counts.set(key, (counts.get(key) ?? 0) + 1) }
    const [at, count] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0])
    return { at, decisions: count }
  }
  const month = most(0, 7), inMonth = (a: Act) => times.get(a)!.startsWith(month.at)
  // The last one, and better one that the agent did not expect.
  const noes = decisions.filter(a => a.kind === 'deny' && a.question), no = noes.findLast(a => a.recommended >= 0 && a.choice !== a.recommended) ?? noes.at(-1)
  return {
    period, zone, decisions: accepted + denied + chosen + replied, accepted, denied, chosen, replied, asked: count('ask'),
    later: here.filter(a => a.kind === 'later' && !slip(a)).length,
    recommended: { offered: offered.length, taken: offered.filter(a => a.choice === a.recommended).length },
    recovered: here.filter(a => a.recovered).length,
    ...(decisions.length && {
      /** Every decision, in order. Those of the best month are together, from `from`. */
      flock: decisions.map(a => a.kind),
      month: { ...month, from: decisions.findIndex(inMonth) }, day: most(0, 10, decisions.filter(inMonth)), hour: Number(most(11, 13).at),
      no: no && { at: no.at, repo: no.repo, question: no.question, answer: no.answer },
    }),
  }
}
