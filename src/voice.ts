import { isRisky, stops, type Option } from './cards.ts'
import { after, is, spoken } from './words.ts'

/** What a phrase asks for. A draft matched nothing: it is shown, and goes out only when the owner says or pushes so. */
export type Heard =
  | { do: 'answer'; option: number }
  | { do: 'reply' | 'ask' | 'draft'; text: string }
  | { do: 'later' | 'back' | 'send' | 'clear' | 'nothing' }

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const set = (words: string) => new Set(words.split(' '))

const COMMANDS: [Heard['do'] & ('later' | 'back' | 'send' | 'clear'), RegExp][] = [
  ['later', /^((por )?ahora no|luego|despues|mas tarde|(la )?siguiente|not now|later|next|skip( it)?)$/],
  ['back', /^(vuelve|volver|atras|deshacer|deshaz(lo)?|undo( it| that)?|(go )?back)$/],
  ['send', /^(envia(r|lo|la)?|manda(r|lo|la)?|send( it| that)?)$/],
  ['clear', /^(borra(r|lo)?|limpia(r)?|clear( it| that)?)$/],
]
const ASK = /^[\s¿¡]*(preg[uú]nta(?:le|les)|ask(?: (?:it|him|her|them))?)[\s,:]+(?=\S+\s+\S)/iu
const REPLY = /^[\s¿¡]*(otra cosa|contesta(?:r|le)?|responde(?:r|le)?|something else|reply|answer)[\s,:]+(?=\S)/iu
const yes = (word: string) => YES.has(word) || is('yes', word)
const no = (word: string) => NO.has(word) || is('no', word)
const YES = set('si vale ok okay dale venga claro adelante hazlo perfecto yes yeah yep sure')
const NO = set('no nope dont not')
const FILLER = set('a al el la los las lo le de del un una y e o en con que por para favor pues eh mejor quiero opcion respuesta the an of to and or in with for on please option go i want it that')
const ORDINALS = [set('primera primero uno 1 first one'), set('segunda segundo dos 2 second two'), set('tercera tercero tres 3 third three'), set('cuarta cuarto cuatro 4 fourth four')]

/** Same word give or take its ending: speech says "fusiónalo" where the lane says "Fusionar". */
function alike(a: string, b: string) {
  if (a === b) return true
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return same >= 4 && same >= Math.min(a.length, b.length) * 0.5 && Math.abs(a.length - b.length) <= 4
}

/** Spelling as it sounds in Spanish, where a recognizer mostly slips: "vale" and "bale" are one word. */
const sound = (text: string) => text
  .replace(/(?<!c)h/g, '').replace(/v/g, 'b').replace(/z|c(?=[ei])/g, 's').replace(/ll/g, 'y')
  .replace(/qu(?=[ei])|k/g, 'c').replace(/g(?=[ei])/g, 'j').replace(/(.)\1/g, '$1').replaceAll(' ', '')

/** One slip in a short word, two in a long one. */
function sounds(a: string, b: string) {
  a = sound(a)
  b = sound(b)
  const size = Math.min(a.length, b.length)
  const allowed = size < 4 ? 0 : size < 7 ? 1 : 2
  if (Math.abs(a.length - b.length) > allowed) return false
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]! <= allowed
}
const SPOKEN: [string, Heard & { do: 'later' | 'back' | 'send' | 'clear' }][] = [
  ['ahora no', { do: 'later' }], ['luego', { do: 'later' }], ['despues', { do: 'later' }], ['mas tarde', { do: 'later' }], ['siguiente', { do: 'later' }], ['not now', { do: 'later' }],
  ['volver', { do: 'back' }], ['vuelve', { do: 'back' }], ['deshacer', { do: 'back' }], ['deshazlo', { do: 'back' }],
  ['envialo', { do: 'send' }], ['enviar', { do: 'send' }], ['mandalo', { do: 'send' }], ['send it', { do: 'send' }],
  ['borralo', { do: 'clear' }],
]

/**
 * Matches a phrase to the card with plain rules, so the same words always do the same thing.
 * A risky lane has to be named by what it does: "yes", "one" and "now" are said in any room.
 */
export function understand(said: string, options: Option[], recommended = -1): Heard {
  const heard = match(said, options, recommended)
  if (heard.do !== 'answer' || !options[heard.option]!.risky) return heard
  const label = plain(options[heard.option]!.label).split(' ')
  const verbs = label.filter(w => isRisky(w))
  // A lane the model marked may have no such verb. Then any longer word of its own will do.
  const own = verbs.length ? verbs : label.filter(w => w.length >= 4 && !yes(w) && !no(w) && ![FILLER, ...ORDINALS].some(common => common.has(w)))
  const named = plain(said).split(' ').some(w => own.some(o => alike(w, o)))
  return named ? heard : { do: 'draft', text: said.trim() }
}

/** Most of the phrase has to be about one lane: people nearby also talk. */
function match(said: string, options: Option[], recommended: number): Heard {
  const text = said.trim()
  const words = plain(text).split(' ').filter(Boolean)
  if (!words.length) return { do: 'nothing' }
  const phrase = words.join(' ')
  const labels = options.map(o => plain(o.label))
  const exact = labels.indexOf(phrase)
  if (exact >= 0) return { do: 'answer', option: exact }
  for (const [action, pattern] of COMMANDS) if (pattern.test(phrase) || is(action, phrase)) return { do: action }
  for (const [action, pattern] of [['ask', ASK], ['reply', REPLY]] as const) {
    const start = text.match(pattern), rest = start ? text.slice(start[0].length) : after(action === 'ask' ? 'ask' : 'answer', text)
    if (rest) return { do: action, text: rest }
  }

  const draft: Heard = { do: 'draft', text }
  const refuses = words.some(no)
  // In "the second one", the last word is no number.
  const content = words.filter((w, i) => !FILLER.has(w) && !yes(w) && !no(w) && !(w === 'one' && ORDINALS.some(same => same.has(words[i - 1]!))))
  if (!content.length) {
    // A bare yes or no. It picks a lane only when one lane can be meant, and never one that is hard to take back.
    const fits = options.flatMap((o, i) => (stops(o) === refuses ? [i] : []))
    const option = !refuses && fits.includes(recommended) ? recommended : fits.length === 1 ? fits[0]! : -1
    return option < 0 || options[option]!.risky ? draft : { do: 'answer', option }
  }
  const pick = (fits: (a: string, b: string) => boolean) => {
    const scores = labels.map((label, i) => {
      const own = label.split(' ').filter(w => !FILLER.has(w))
      // "Close the two" may mean the lane that says 2 and not the second one.
      return content.filter(w => own.some(o => fits(w, o) || ORDINALS.some(same => same.has(w) && same.has(o) && /\d/.test(o))) || ORDINALS[i]?.has(w)).length
    })
    const best = Math.max(0, ...scores)
    const option = scores.indexOf(best)
    if (!best || best < content.length * 0.6 || scores.lastIndexOf(best) !== option) return -1
    return refuses && !stops(options[option]!) ? -1 : option
  }
  const clear = pick(alike)
  if (clear >= 0) return { do: 'answer', option: clear }
  const command = SPOKEN.find(([words]) => sounds(phrase, words))
  if (command) return command[1]
  // Close is not enough for a lane that is hard to take back: "funciona" is not "fusiona".
  const close = pick((a, b) => alike(a, b) || sounds(a, b))
  return close < 0 || options[close]!.risky ? draft : { do: 'answer', option: close }
}

const INTO = set('en para in for on')
/**
 * The repo a task says it is for: "in web shop, fix…" or "en el repo web". Only a name right after such a word counts,
 * the longest one wins, and two different ones leave the choice to the owner.
 */
export function repoIn(said: string, repos: { id: string; name: string }[]): string | undefined {
  const words = plain(said).split(' ')
  const named = new Set<string>()
  words.forEach((word, i) => {
    if (!INTO.has(word)) return
    const at = i + 1 + (words.slice(i + 1).join(' ').match(/^((el|the) )?(repo|repositorio|proyecto|project) /)?.[0].trim().split(' ').length ?? 0)
    // Speech splits names its own way: "paper crane" for "papercrane".
    for (let size = 5; size; size--) {
      const name = words.slice(at, at + size).join('')
      const fits = at + size <= words.length ? repos.filter(r => plain(r.name).replaceAll(' ', '') === name) : []
      if (!fits.length) continue
      for (const { id } of fits) named.add(id)
      break
    }
  })
  return named.size === 1 ? [...named][0] : undefined
}

/** 16 kHz mono PCM as a WAV file. */
function wav(pcm: Buffer) {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([head, pcm])
}

/** `hint` is a list of likely words, for a second and slower listen. */
export type Transcriber = (pcm: Buffer, hint?: string) => Promise<string>

const HINT = {
  en: 'Not now. Undo. Back. Send it. Clear it. The first one. The second one. The third one. Yes. No.',
  es: 'Ahora no. Luego. Deshacer. Volver. Envíalo. Bórralo. La primera. La segunda. La tercera. Sí. No. Vale.',
}
const SHORT = 3 * 32_000 // bytes: 3 s, pauses included

/**
 * Words and meaning of a phrase. Recognizers fail most on phrases of one or two words, so a short one that fits
 * nothing, or is just a yes, is heard again with the words it could be. That second try never sets off a risky lane.
 */
export async function hear(pcm: Buffer, transcribe: Transcriber, language: 'en' | 'es', options: Option[] = [], recommended = -1) {
  const text = await transcribe(pcm)
  const first = { text, ...understand(text, options, recommended) }
  const bare = plain(text).split(' ').every(w => yes(w) || no(w))
  // No words at all is noise. With a hint, a recognizer finds words in noise too.
  if (!text || pcm.length > SHORT || (first.do !== 'draft' && !bare)) return first
  const again = await transcribe(pcm, `${options.map(o => `${o.label}. `).join('')}${spoken() || HINT[language]}`)
  const second = { text: again, ...understand(again, options, recommended) }
  if (second.do === 'draft' || second.do === 'nothing') return { text, do: 'draft' as const }
  if (second.do === 'answer' && options[second.option]!.risky) return { text, do: 'draft' as const }
  return second
}

/** Any server with the OpenAI transcription endpoint. The sound is never stored here. */
export const httpTranscriber = (url: string, language: string): Transcriber => async (pcm, hint) => {
  const form = new FormData()
  form.set('file', new Blob([wav(pcm)], { type: 'audio/wav' }), 'speech.wav')
  form.set('model', 'whisper-1')
  form.set('language', language)
  if (hint) form.set('prompt', hint)
  const response = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`transcriber answered ${response.status}`)
  const { text } = await response.json() as { text?: unknown }
  return typeof text === 'string' ? text.trim().slice(0, 4000) : ''
}
