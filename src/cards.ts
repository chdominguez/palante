import { createHash } from 'node:crypto'
import type { Named, Shot } from './files.ts'
import type { Given } from './given.ts'
import type { By } from './record.ts'
import type { Asked, Reply } from './source.ts'
import { bare, has, starts } from './words.ts'

/** `sub` explains it. The label alone is what is answered and recorded. `stops`: who wrote it says that it only waits or says no. */
export interface Option { label: string; risky: boolean; sub?: string; stops?: boolean }
/** One of several questions that are answered together. */
export interface Step { question: string; options: Option[]; several: boolean; fixed: boolean }
export interface Exchange { q: string; a?: string }
/** What a message leaves for the owner to decide. */
export interface Decision {
  question: string
  why: string
  options: Option[]
  recommended: number
  blocks: string
  /** What the agent left undone, when it asked nothing. */
  left?: string[]
  /** Pull request the decision is about, 0 for none. */
  pr: number
}

/**
 * open: in the queue. held: answered, can be undone. sending: on its way to the agent.
 * asked: waiting for the agent to reply. answered and gone are final.
 */
export type State = 'open' | 'held' | 'sending' | 'asked' | 'answered' | 'gone'

export interface Card extends Decision {
  id: string
  /** Agent chat that gets the answer. Empty when the asker polls for it. */
  session: string
  /** Which of the sources has that chat. Cards from before there were several have none. */
  source?: string
  /** Hash of the message the card came from. */
  hash: string
  /** Hash of the message that asked first: the card may be written again from later ones. */
  origin?: string
  title: string
  repo: string
  branch: string
  path: string
  since: number
  text: string
  state: State
  /** The agent asked with an on-screen picker, which only its own app can answer. */
  picker: boolean
  /** Id of the on-screen question the answer goes to, when its source can answer it. */
  pending?: string
  /** It asks to be let do something, so words instead of a yes are a no. */
  permission?: boolean
  /** The questions on screen, when a lane is not enough to answer them. */
  steps?: Step[]
  /** What the agent named. */
  files?: Named[]
  /** The screens that go between the question and its lanes. */
  screens?: Shot[]
  /** The same without the films, for the apps from before they had a screen. */
  shots?: Shot[]
  /** Which rules found them. */
  rules?: number
  replies?: Reply[]
  /** The agent is in a turn, so the question may be about to change. */
  busy: boolean
  laterUntil: number
  thread: Exchange[]
  answer: string
  /** What goes with the owner's own words. */
  given?: Given[]
  /** Which of the options that was, or -1 for the owner's own words. */
  choice?: number
  /** Where a held answer came from. */
  by?: By
  /** When a held answer goes out. */
  releaseAt: number
  error: '' | 'failed' | 'changed'
  /** How many workspaces are finished, on their card, which takes no words of your own. And how many more could not be closed. */
  finished?: number
  kept?: number
  updatedAt: number
}

const RISKY = /\b(roll.?back|revert\w*|reset\w*|terminat\w*|truncat\w*|shut.?down|overwrit\w*|refund\w*|transfer\w*|uninstall\w*|destroy\w*|purg\w*|erase|merg\w*|deploy\w*|releas\w*|publish\w*|ship|send|email|pay|buy|purchase|spend|charge|delet\w*|remov\w*|drop|wipe|revoke|sign|force.push|fusion\w*|mergea\w*|despl[ei]\w*|public(?!\b|ly\b)\w*|lanz\w*|env[ií]\w*|mand(?!arin)\w*|pag(?!in|es?\b)\w*|compr(?!es|eh|om)\w*|gast\w*|cobr\w*|borr\w*|elimin\w*|quit(?!e\b)\w*|firm\w*)\b/iu
/** An order in Spanish takes an accent when it says what of: "bórralo", "publícala". */
const ORDERED = /\b(mergea|fusion|despl[ei]|public|lanz|envi|mand|pag|compr|cobr|borr|elimin|quit|firm)\w*l[aeo]s?\b/u
const does = (label: string) => RISKY.test(label) || ORDERED.test(bare(label)) || has('risky', label)
/** The same actions, each in all its words. */
const ACTIONS = [
  /\b(merg|fusion)/iu, /\b(deploy|releas|publish|publi[cq]|ship|lanz|despl[ei]|producci|production)/iu, /\b(send|sent|e?mail|env[ií]|m[aá]nd[aeo])/iu,
  /\b(pay|paid|buy|purchas|spen[dt]|charg|pag(ar|o|ue|ad)|compr(a|e\b|o\b)|gast|cobr)/iu, /\b(delet|remov|drop\b|dropp|wip(e|ing)|borr|elimin|quit)/iu,
  /\b(sign(\b|ed|ing)|firm(a|e|o))/iu, /\brevo[kc]/iu, /\bforce.push/iu,
]
/** Whether a label does something that the words it comes from never mention. */
export const oversteps = (label: string, words: string) => !holdsBack(label) && ACTIONS.some(a => a.test(bare(label)) && !a.test(bare(words)))
/** Whether a label has to do with the words it comes from: the start of a word in common, or too little to compare. */
export function related(label: string, words: string) {
  const starts = (text: string) => (text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map(w => w.slice(0, 4))
  const known = new Set(starts(words)), own = starts(label)
  return own.length < 2 || own.some(w => known.has(w))
}
const REFUSES = /^((no|not|don['’]?t|do not|never|nunca)\b(?!\s+(wait|hold|hesitate|mind|need|esper|dud|hace falta))|(todav[ií]a no|a[uú]n no|ahora no|wait|hold|esp[eé]r\w*)\b)/iu
const STAYS = /^(keep|leave|skip|cancel\w*|dej\w*|mant[eé]n\w*)\b/iu
const AS_IS = /^(keep|leave|dej\w*|mant[eé]n\w*)( it| them)?( as (is|it is|they are)| como est[aá]n?| as[ií])?$/iu
/** Each part of a label has to hold back by itself: "Skip tests and deploy" does not. */
const everyPart = (label: string, test: (part: string) => boolean) =>
  label.split(/[,;:!?¡¿()[\]{}/+&|<>=→⇒…–—]+|\.(?=\s|$)|\s-\s|\b(?:and|then|but|y|pero|luego|entonces)\b/iu).map(part => part.trim()).filter(Boolean).every(test)

const waits = (refuses: (part: string) => boolean) => (label: string) => everyPart(label, part => refuses(part) || (STAYS.test(part) && (/^cancel/iu.test(part) || !does(part))))
const refuses = (part: string) => REFUSES.test(part) || starts('no', part)
/** An option that leaves things as they are: "Wait", "No fusionar", "Keep the old one". */
export const holdsBack = waits(refuses)
/** Only with words that are known here: where a label in another language goes on to something else cannot be told. */
const surelyWaits = waits(part => REFUSES.test(part))
/** One that says only that, so nobody has to have written it. "Skip the tests" is an order. */
export const saysNo = (label: string) => everyPart(label, part => refuses(part) || AS_IS.test(part))
/** Code has the last word on risk: a model or the settings may add the mark but never clear it. */
export const isRisky = (label: string, marked = false) => marked || (does(label) && !surelyWaits(label))
/** Whether an option leaves things as they are, by who wrote it or by its words. */
export const stops = (option: Pick<Option, 'label' | 'stops'>) => !!option.stops || holdsBack(option.label)

export const toSteps = (asked: Asked[]): Step[] => asked.map(({ question, options, several, fixed, subs = [] }) => ({
  question: clean(question, 1000), several: !!several, fixed: !!fixed,
  // All of them and in full, because they are answered by their place.
  options: options.map((o, i) => ({ label: clean(o, 1000), risky: isRisky(clean(o, 1000)), ...(subs[i] && { sub: clean(subs[i], 200) }) })),
}))

/** One valid reply for each question, or null. */
export function toReplies(steps: Step[], raw: unknown): Reply[] | null {
  if (!Array.isArray(raw) || raw.length !== steps.length) return null
  const replies = steps.map((step, i): Reply | null => {
    const options = [...new Set(Array.isArray(raw[i]?.options) ? raw[i].options as unknown[] : [])].filter((o): o is number => Number.isInteger(o) && !!step.options[o as number])
    const text = !step.fixed && typeof raw[i]?.text === 'string' ? raw[i].text.trim().slice(0, 4000) : ''
    const count = options.length + (text ? 1 : 0)
    return count && (step.several || count === 1) ? { options: options.sort((a, b) => a - b), ...(text && { text }), ...(text && raw[i].files?.length && { files: raw[i].files }) } : null
  })
  return replies.includes(null) ? null : replies as Reply[]
}

export const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

export const clean = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** An option as the card shows it. */
export const toLabel = (value: unknown) => clean(value, 60)

/** Whether the words are really in the text. A model may cut them with an ellipsis, but not make them up. */
export function copied(words: unknown, text: string) {
  const bare = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const parts = clean(words, 1000).split(/…|\.{3}|\[|\]/).map(bare).filter(Boolean), all = ` ${bare(text)} `
  return parts.length > 0 && parts.every(part => all.includes(` ${part} `))
}

/** Validates a decision that came from a model or over HTTP. Null when there is nothing to decide. */
export function toDecision(raw: any): Decision | null {
  let question = clean(raw?.question, 160)
  if (!question) return null
  if (question.startsWith('¿') && !question.includes('?')) question += '?'
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .map((o: any) => ({ label: toLabel(o?.label), risky: isRisky(toLabel(o?.label), o?.risky === true), ...(o?.stops === true && { stops: true }), ...(clean(o?.sub, 200) && { sub: clean(o.sub, 200) }) }))
    .filter((o: Option) => o.label)
    .slice(0, 4)
  const recommended = Number.isInteger(raw.recommended) && options[raw.recommended] ? raw.recommended : -1
  const pr = Number.isInteger(raw.pr) && raw.pr > 0 ? raw.pr : 0
  return { question, why: clean(raw.why, 120), options, recommended, blocks: clean(raw.blocks, 40), pr }
}

/** Order of the queue: questions before loose ends; then replies first, then what blocks work, then the oldest. */
export const byUrgency = (a: Card, b: Card) =>
  Number(!!a.left?.length) - Number(!!b.left?.length) ||
  Number(b.thread.length > 0) - Number(a.thread.length > 0) ||
  Number(!!b.blocks) - Number(!!a.blocks) ||
  a.since - b.since
