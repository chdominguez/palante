/**
 * The rules that read short texts, like the name of an option or what somebody says out loud, know English and Spanish.
 * The words of any other language come from `words` in the settings: whole ones, or the start of one with a star, like "lösch*".
 */
export const LISTS = ['risky', 'no', 'yes', 'later', 'back', 'send', 'clear', 'ask', 'answer'] as const
export type List = typeof LISTS[number]
export type Words = Partial<Record<List, string[]>>

/** Without capitals, and without the accents of Latin letters, that speech and haste leave out. */
export const bare = (text: string) => text.normalize('NFD').replace(/(?<=[a-z])\p{M}+/giu, '').normalize('NFC').toLowerCase().trim()
/** These are written without spaces, so a word can be anywhere. */
const JOINED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const EDGE = '[\\p{L}\\p{M}\\p{N}]'

let known: Words = {}
const rules: Partial<Record<List, { any: RegExp; first: RegExp; all: RegExp }>> = {}
/** Once, when the server starts. */
export function learn(words: Words = {}) {
  known = words
  for (const list of LISTS) {
    delete rules[list]
    const each = (words[list] ?? []).map(bare).filter(w => w.replace('*', '')).map(w => {
      const text = w.replace(/\*$/, '').replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&').replace(/\s+/g, '\\s+')
      return JOINED.test(w) ? { text, before: '', joined: true } : { text: `${text}${w.endsWith('*') ? `${EDGE}*` : ''}(?!${EDGE})`, before: `(?<!${EDGE})`, joined: false }
    })
    if (!each.length) continue
    const or = (from: string[]) => from.join('|') || '(?!)'
    rules[list] = {
      any: new RegExp(or(each.map(w => w.before + w.text)), 'u'),
      first: new RegExp(`^(?:${or(each.map(w => w.text))})|${or(each.filter(w => w.joined).map(w => w.text))}`, 'u'),
      all: new RegExp(`^(?:${or(each.map(w => w.text))})$`, 'u'),
    }
  }
}
/** Whether a text has one of the words of a list, starts with one, or is one. */
export const has = (list: List, text: string) => !!rules[list]?.any.test(bare(text))
export const starts = (list: List, text: string) => !!rules[list]?.first.test(bare(text))
export const is = (list: List, text: string) => !!rules[list]?.all.test(bare(text))
/** What comes after the word that a text starts with. */
export function after(list: List, text: string) {
  const word = (known[list] ?? []).map(bare).filter(w => new RegExp(`^${w.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')}[\\s,:、，：]`, 'u').test(bare(text))).sort((a, b) => b.length - a.length)[0]
  return word && text.normalize('NFC').trim().slice(word.length).replace(/^[\s,:、，：]+/, '')
}
/** Those that somebody may say, for a speech server that takes likely words. */
export const spoken = () => (['later', 'back', 'send', 'clear', 'yes', 'no'] as const).flatMap(list => known[list] ?? []).filter(w => !w.endsWith('*')).map(w => `${w}. `).join('')
