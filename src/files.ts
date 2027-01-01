import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { saysNo } from './cards.ts'

export type Kind = 'image' | 'pdf' | 'video' | 'audio' | 'html' | 'markdown' | 'text'
/** A file that the agent of a card named. */
export interface Named {
  id: string; name: string; kind: Kind
  /** As the agent wrote it, to find it in its words. */
  at: string
  path: string
  /** The folder it may not leave. Empty for one that was named by its whole path, somewhere else. */
  root: string
}
/** What a screen of its own shows before the lanes: an option, or a picture or film about all of them. */
export interface Shot {
  file: string; label: string; sub?: string; star?: boolean
  /** The words that head its part of a page that draws several. */
  mark?: string
}
export interface Folders { workspace: string; /** Where the chat keeps what it draws. */ own?: string }

const TYPES: Record<string, [Kind, string]> = {
  '.png': ['image', 'image/png'], '.jpg': ['image', 'image/jpeg'], '.jpeg': ['image', 'image/jpeg'], '.gif': ['image', 'image/gif'], '.webp': ['image', 'image/webp'], '.heic': ['image', 'image/heic'],
  '.pdf': ['pdf', 'application/pdf'],
  '.mp4': ['video', 'video/mp4'], '.m4v': ['video', 'video/mp4'], '.mov': ['video', 'video/quicktime'],
  '.mp3': ['audio', 'audio/mpeg'], '.m4a': ['audio', 'audio/mp4'], '.wav': ['audio', 'audio/wav'],
  // A drawing can hold scripts too.
  '.html': ['html', 'text/html; charset=utf-8'], '.htm': ['html', 'text/html; charset=utf-8'], '.svg': ['html', 'image/svg+xml'],
  '.md': ['markdown', 'text/plain; charset=utf-8'], '.markdown': ['markdown', 'text/plain; charset=utf-8'],
  ...Object.fromEntries(('txt log csv tsv json jsonl yml yaml toml ini xml diff patch sql graphql proto sh bash zsh fish ps1 py rb php pl lua r js mjs cjs jsx ts mts cts tsx vue svelte astro css scss less ' +
    'c h cc cpp hpp m mm cs java kt kts swift go rs zig dart scala clj ex exs erl hs ml tf gradle strings xcstrings plist').split(' ').map(x => [`.${x}`, ['text', 'text/plain; charset=utf-8']])),
}
/** Goes up when more is found in the same words, so that the cards that are open get it too. */
export const RULES = 3
/** A page carries its pictures inside. */
const MAX_PAGE = 20 << 20
const MAX = 500 << 20, MAX_TEXT = 2 << 20, MAX_FILES = 24, MAX_SHOTS = 10

/** Names that keep secrets, wherever they are and whoever asks for them. */
const SECRET = /^id_(rsa|dsa|ecdsa|ed25519)|(^|[._-])(env|secrets?|credentials?|passwords?|passwd|tokens?|api[-_.]?keys?|private[-_.]?keys?|service[-_.]?accounts?|pairing)([._-]|$)|\.(tfstate|tfvars|keystore)\b/i
/** What starts with a dot is not for showing: settings, keys and the insides of git. */
const hidden = (part: string) => (part.startsWith('.') && part !== '.github') || SECRET.test(part)

/** Where a file really is, when it may be shown: links that lead out of its folder do not count. */
function check(path: string, root: string): string | null {
  try {
    const real = realpathSync(path)
    if (root) {
      const inside = relative(realpathSync(root), real)
      if (!inside || isAbsolute(inside) || inside.split(sep).some(part => part === '..' || hidden(part))) return null
    // On a Mac, /tmp and /var are links themselves.
    } else if (real.replace(/^\/private(?=\/(tmp|var)\/)/, '') !== path || real.split(sep).some(hidden)) return null
    const file = statSync(real), kind = TYPES[extname(real).toLowerCase()]?.[0]
    return kind && file.isFile() && file.size > 0 && file.size <= (kind === 'html' ? MAX_PAGE : kind === 'text' || kind === 'markdown' ? MAX_TEXT : MAX) ? real : null
  } catch { return null }
}

const kindOf = (path: string) => TYPES[extname(path).toLowerCase()]?.[0]

function locate(at: string, { workspace, own }: Folders, drawn: boolean): Named | null {
  let path = at.replace(/^file:\/\/(?=\/)/, '').replace(/^~(?=\/)/, homedir())
  // A drawing goes by its bare name.
  if (drawn) path = own && basename(path) === path ? join(own, path) : ''
  else if (!isAbsolute(path)) path = workspace && join(workspace, path)
  if (!path) return null
  const whole = isAbsolute(at.replace(/^(~|file:\/\/)(?=\/)/, '')), full = resolve(path)
  const root = [own, workspace].find(folder => folder && full.startsWith(resolve(folder) + sep)) ?? ''
  if (!root && !whole) return null
  const kind = kindOf(full)
  return kind && check(full, root) ? { id: createHash('sha256').update(full).digest('hex').slice(0, 16), name: basename(full), kind, at, path: full, root } : null
}

export interface Opened { fd: number; size: number; type: string; kind: Kind }
/** Opens it for reading, with everything checked again: it may have changed since it was named. Whoever gets it closes it. */
export function openNamed({ path, root }: Named): Opened | null {
  const real = check(path, root)
  if (!real) return null
  let fd
  try { fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW) } catch { return null }
  const [kind, type] = TYPES[extname(real).toLowerCase()]!
  const ok = fstatSync(fd).isFile() && !(/^(text|markdown|html)$/.test(kind) && /-----BEGIN [A-Z ]*PRIVATE KEY/.test(readFileSync(real, 'utf8')))
  if (ok) return { fd, size: fstatSync(fd).size, type, kind }
  closeSync(fd)
  return null
}

/** A page with the pictures that lie next to it put inside, because it is shown where no address of a file means anything. They keep to the folder of the page, as any other file. */
export function whole(html: string, { path, root }: Named): string {
  const folder = dirname(path)
  let left = MAX_PAGE
  const inside = (at: string) => {
    at = at.trim().replaceAll('&amp;', '&').replace(/[?#].*$/, '')
    if (!at || /^([a-z][a-z\d+.-]*:|\/)/i.test(at)) return ''
    try { at = decodeURIComponent(at) } catch {}
    const real = check(resolve(folder, at), root || folder), type = real ? TYPES[extname(real).toLowerCase()]![1] : ''
    if (!real || !type.startsWith('image/')) return ''
    try {
      if (statSync(real).size > left) return ''
      const data = readFileSync(real)
      left -= data.length
      return `data:${type};base64,${data.toString('base64')}`
    } catch { return '' }
  }
  return html
    .replace(/(<img\b[^>]*?\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi, (all, start, a, b, c) => { const data = inside(a ?? b ?? c); return data ? `${start}"${data}"` : all })
    .replace(/\burl\(\s*(["']?)([^"'()\s]+)\1\s*\)/gi, (all, _, at) => { const data = inside(at); return data ? `url(${data})` : all })
}

// What the agent wrote

const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const plain = (text: string) => text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim()
const SEPARATOR = /^[\s:.,;–—-]+/

/** How well some words name an option: 2 when they are the same, 1 when the option only puts a verb before them or they add something around its name, or 0. */
function names(words: string, label: string): number {
  const a = bare(words).replace(/^(?:(?:option|opcion|version|variant|variante) )?[a-z0-9] (?=\S)/, ''), b = bare(label)
  if (!a || !b) return 0
  if (a === b || bare(words) === b || bare(words) === b.replace(/^(option|opcion|version|variant|variante) /, '')) return 2
  const more = Math.abs(a.split(' ').length - b.split(' ').length)
  // "Use Redis" is Redis, but "Fix the tests first" and "Merge now" are not what a report says of tests and merges.
  return Math.min(a.length, b.length) > 2 && more <= 4 && (b.endsWith(` ${a}`) || a.endsWith(` ${b}`) || a.startsWith(`${b} `)) ? 1 : 0
}

/** The same for the title or the caption of a picture, which names nothing else: one only has to have the other inside. More when more of it is the same. */
function captions(words: string, label: string): number {
  const fit = names(words, label), a = bare(words), b = bare(label)
  if (fit === 2) return 1000
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return fit || (short.length > 2 && ` ${long} `.includes(` ${short} `) && long.split(' ').length - short.split(' ').length <= 4) ? short.length : 0
}

interface Part { lead: string; rest: string; first: number; last: number; /** In a list, a table or under a title, and not in running text. */ set: boolean }
/** The places of a message that start by naming something and go on to explain it. */
function partsOf(text: string): Part[] {
  const lines = text.split('\n'), parts: Part[] = []
  let code = false
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim()
    if (line.startsWith('```')) code = !code
    if (code || !line || /^::[\w-]+\{/.test(line)) continue
    let lead = '', rest = '', set = true
    const title = line.match(/^#{1,6}\s+(.*)/)
    if (line.startsWith('|')) [lead = '', rest = ''] = [line.split('|')[1], line.replace(/\|\s*$/, '').split('|').slice(2).map(x => x.trim()).filter(Boolean).join(' · ')]
    else if (title) {
      lead = title[1]!
      const next = lines.slice(i + 1).map(x => x.trim()).find(x => x && !/^(!\[|::)/.test(x)) ?? ''
      rest = /^(#|\||```|[-*•]\s|\d+[.)]\s)/.test(next) ? '' : next
    } else {
      const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)/), body = item?.[1] ?? line
      const strong = body.match(/^(?:\*\*|__)(.+?)(?:\*\*|__)(.*)$/), split = strong ?? body.match(/^(.{1,60}?)(?::\s| [–—-] )(.+)$/)
      set = !!item
      ;[lead, rest] = split ? [split[1]!, split[2]!] : [body, '']
    }
    parts.push({ lead: plain(lead).replace(/\([^)]*\)/g, '').replace(/[\s:.,;–—-]+$/, ''), rest: plain(rest).replace(/^\([^)]*\)/, '').replace(SEPARATOR, ''), first: i, last: lines.length, set })
  }
  // Each one goes on until the next of its kind.
  const named = parts.filter(p => p.set)
  for (const [i, part] of named.entries()) part.last = (named[i + 1]?.first ?? lines.length) - 1
  return parts
}

/** Cuts at the end of a sentence, or else of a word. */
function short(text: string, max = 180) {
  if (text.length > max) {
    const cut = text.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '))
    text = end > max / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`
  }
  return text.charAt(0).toUpperCase() + text.slice(1)
}

interface Mention { at: string; alt: string; text: number; line: number; drawn: boolean; /** Shown, and not only talked about. */ shown: boolean }
function mentions(texts: string[]): Mention[] {
  const found: Mention[] = []
  for (const [text, words] of texts.entries()) {
    let code = false
    for (const [line, raw] of words.split('\n').entries()) {
      if (raw.trim().startsWith('```')) code = !code
      if (code) continue
      const drawn = raw.match(/^\s*::orca-visual\{(.*)\}\s*$/)?.[1]
      if (drawn) {
        const get = (key: string) => drawn.match(new RegExp(`\\b${key}="([^"]*)"`))?.[1] ?? ''
        found.push({ at: get('file'), alt: get('title'), text, line, drawn: true, shown: true })
        continue
      }
      const add = (at: string, alt: string, shown: boolean) => { found.push({ at, alt, text, line, drawn: false, shown }) }
      // Many write a film as a link, because a picture of it shows nothing elsewhere.
      const left = raw
        .replace(/(!?)\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)/g, (_, image, alt, spaced, path) => {
          const at = (spaced ?? path) as string
          let decoded = at
          try { decoded = decodeURIComponent(at) } catch {}
          add(decoded, alt, !!image || kindOf(decoded) === 'video')
          return ' '
        })
        .replace(/`([^`]+)`/g, (_, path) => (add(path.replace(/:\d+(:\d+)?$/, ''), '', bare(raw) === bare(path)), ' '))
      for (const [path] of left.matchAll(/(?<![\w/:.@~-])(?:~\/|\.{1,2}\/|\/)?[\w.@+-]+(?:\/[\w.@+-]+)*\.\w{1,10}\b/g)) add(path, '', bare(raw) === bare(path))
    }
  }
  return found
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', mdash: '—', ndash: '–', middot: '·' }
/** The words of a page that stand alone, as titles do. */
const titles = (html: string) => [...html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '').matchAll(/>([^<>]{1,80})(?=<)/g)]
  .map(([, text]) => text!.replace(/&(?:#(\d+)|(\w+));/g, (all, code, name) => (code ? String.fromCodePoint(Math.min(Number(code), 0x10ffff)) : ENTITIES[name] ?? all)).replace(/\s+/g, ' ').trim()).filter(Boolean)

export interface Attached { files: Named[]; shots: Shot[]; /** What the agent says of each option, in their order. */ subs: string[]; /** Which of the texts had any of it. */ used: Set<number> }

/** What goes with a question, from all the agent said about it, oldest first. */
export function attach(texts: string[], options: { label: string; star?: boolean; /** What explains it so far. */ sub?: string }[], folders: Folders): Attached {
  const used = new Set<number>(), parts = texts.map(partsOf)
  // The newest words about it win, and a name of its own wins over one that only contains it.
  const about = options.map(({ label }) => {
    if (saysNo(label)) return undefined
    let best: { text: number; part: Part; fit: number } | undefined
    for (const [text, list] of parts.entries()) for (const part of list) {
      const fit = names(part.lead, label)
      if (fit && (fit === 2 || part.set) && part.rest.length > 7 && fit >= (best?.fit ?? 0)) best = { text, part, fit }
    }
    return best
  })
  const subs = about.map((a, i) => {
    const sub = options[i]!.sub ?? ''
    // A name that is only alike gives way to what is known, and counts when the same message has one for each option.
    if (!a || (a.fit < 2 && (sub || about.some((other, j) => j !== i && !saysNo(options[j]!.label) && (!other || other.part === a.part || other.text !== a.text))))) return sub
    used.add(a.text)
    return short(a.part.rest)
  })

  const files: Named[] = [], loose: Shot[] = [], own: Shot[][] = options.map(() => [])
  for (const { at, alt, text, line, drawn, shown } of mentions(texts)) {
    if (files.length === MAX_FILES) break
    const file = locate(at, folders, drawn)
    if (!file || files.some(f => f.id === file.id)) continue
    files.push(file)
    if (!/^(image|html|video)$/.test(file.kind)) continue
    const shot = (i: number, mark?: string): Shot => ({ file: file.id, label: options[i]!.label, ...(subs[i] && { sub: subs[i] }), ...(options[i]!.star && { star: true }), ...(mark && { mark }) })
    if (file.kind === 'html') {
      const all = titles(readFileSync(file.path, 'utf8'))
      const marks = options.map(({ label }) => {
        const fits = all.map(t => captions(t, label)), top = Math.max(0, ...fits)
        return top ? all[fits.indexOf(top)] : undefined
      })
      const found = marks.filter(Boolean)
      // The same title for two of them tells neither.
      if (found.length > 1 && new Set(found).size === found.length) {
        used.add(text)
        for (const [i, mark] of marks.entries()) if (mark) own[i]!.push(shot(i, mark))
        continue
      }
    }
    // By its caption, then by the part of the message it is in, then by its own name.
    const best = (fits: number[]) => { const top = Math.max(0, ...fits); return top && fits.filter(f => f === top).length === 1 ? fits.indexOf(top) : -1 }
    const inside = parts[text]!.filter(p => p.set && p.first <= line && line <= p.last).at(-1)
    const i = [
      () => best(options.map(o => captions(alt, o.label))),
      () => best(options.map(o => (inside ? names(inside.lead, o.label) : 0))),
      () => best(options.map(o => captions(file.name.replace(/\.\w+$/, ''), o.label))),
    ].reduce((found, look) => (found < 0 ? look() : found), -1)
    if (i >= 0) { used.add(text); own[i]!.push(shot(i)) }
    else if (shown) { used.add(text); loose.push({ file: file.id, label: bare(alt) === bare(file.name) ? '' : alt }) }
  }
  return { files, shots: [...loose, ...own.flat()].slice(0, MAX_SHOTS), subs, used }
}
