import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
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
  /** The hash of a picture that is inside the page at that path, and is no file of its own. */
  inside?: string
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
export const RULES = 4
/** How big a file may be, and how many files and screens a card may have. A page is bigger than a text, as it can carry its pictures inside. */
export interface Limits { fileMB: number; textMB: number; pageMB: number; files: number; screens: number; /** How much of a pull request there is to read, and how many of today's answers are listed. */ changedFiles: number; changedLines: number; done: number }
/** These, unless the settings say others. */
export const LIMITS: Limits = { fileMB: 500, textMB: 2, pageMB: 20, files: 24, screens: 10, changedFiles: 60, changedLines: 400, done: 12 }
const MB = 1 << 20

/** Names that keep secrets, wherever they are and whoever asks for them. */
const SECRET = /^id_(rsa|dsa|ecdsa|ed25519)|(^|[._-])(env|secrets?|credentials?|passwords?|passwd|tokens?|api[-_.]?keys?|private[-_.]?keys?|service[-_.]?accounts?|pairing)([._-]|$)|\.(tfstate|tfvars|keystore)\b/i
/** On a Mac, /tmp and /var are links into /private, and programs give either name. */
const known = (path: string) => path.replace(/^\/private(?=\/(tmp|var)\/)/, '')
/** What starts with a dot is not for showing: settings, keys and the insides of git. */
const hidden = (part: string) => (part.startsWith('.') && part !== '.github') || SECRET.test(part)

/** Where a file really is, when it may be shown: links that lead out of its folder do not count. */
function check(path: string, root: string): string | null {
  try {
    const real = realpathSync(path)
    if (root) {
      const inside = relative(realpathSync(root), real)
      if (!inside || isAbsolute(inside) || inside.split(sep).some(part => part === '..' || hidden(part))) return null
    } else if (known(real) !== known(path) || real.split(sep).some(hidden)) return null
    const file = statSync(real), kind = TYPES[extname(real).toLowerCase()]?.[0]
    return kind && file.isFile() && file.size > 0 && file.size <= MB * (kind === 'html' ? LIMITS.pageMB : kind === 'text' || kind === 'markdown' ? LIMITS.textMB : LIMITS.fileMB) ? real : null
  } catch { return null }
}

const idOf = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 16)
export const kindOf = (path: string) => TYPES[extname(path).toLowerCase()]?.[0]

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
  return kind && check(full, root) ? { id: idOf(full), name: basename(full), kind, at, path: full, root } : null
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

/** A picture that a page names, by a path from its own folder or a whole one, with the checks of any other file. */
function near(page: Named, src: string): Named | null {
  let at = src.trim().replaceAll('&amp;', '&').replace(/[?#].*$/, '').replace(/^file:\/\/(?=\/)/, '')
  if (!at || /^([a-z][a-z\d+.-]*:|\/\/)/i.test(at)) return null
  try { at = decodeURIComponent(at) } catch {}
  const full = resolve(dirname(page.path), at), [kind, type] = TYPES[extname(full).toLowerCase()] ?? []
  const root = isAbsolute(at) && !(page.root && full.startsWith(resolve(page.root) + sep)) ? '' : page.root || dirname(page.path)
  return kind && type!.startsWith('image/') && check(full, root) ? { id: idOf(full), name: basename(full), kind, at: src, path: full, root } : null
}

/** What an address with the picture in it holds. */
function held(src: string): { type: string; data: Buffer } | null {
  const [, type, base64, body] = src.trim().match(/^data:(image\/[\w.+-]+)(?:;(?!base64)[^;,]*)*(;base64)?,([\s\S]*)$/i) ?? []
  if (!body) return null
  try { return { type: type!.toLowerCase(), data: base64 ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body)) } } catch { return null }
}

/** The width and the height that the first bytes of a picture tell. */
export function sizeOf(data: Buffer): [number, number] | null {
  try {
    if (data.readUInt32BE(0) === 0x89504e47) return [data.readUInt32BE(16), data.readUInt32BE(20)]
    if (data.toString('latin1', 0, 3) === 'GIF') return [data.readUInt16LE(6), data.readUInt16LE(8)]
    if (data.toString('latin1', 8, 12) === 'WEBP') {
      const kind = data.toString('latin1', 12, 16)
      if (kind === 'VP8X') return [1 + data.readUIntLE(24, 3), 1 + data.readUIntLE(27, 3)]
      if (kind === 'VP8L') return [1 + (data.readUInt32LE(21) & 0x3fff), 1 + ((data.readUInt32LE(21) >> 14) & 0x3fff)]
      return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff]
    }
    if (data.readUInt16BE(0) === 0xffd8) for (let at = 2; data[at] === 0xff; at += 2 + data.readUInt16BE(at + 2)) {
      const mark = data[at + 1]!
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)]
    }
  } catch {}
  return null
}
function start(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW), data = Buffer.alloc(256 << 10)
  try { return data.subarray(0, readSync(fd, data, 0, data.length, 0)) } finally { closeSync(fd) }
}

const attribute = (tag: string, name: string) => { const [, a, b, c] = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i')) ?? []; return a ?? b ?? c ?? '' }

/** The pictures inside a page, each to be seen by itself, without the dots that only count who reads it. */
function picturesOf(page: Named, html: string): { file: Named; caption: string; size: [number, number] | null }[] {
  const found: { file: Named; caption: string; size: [number, number] | null }[] = []
  for (const [tag] of html.matchAll(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const src = attribute(tag, 'src'), data = held(src), caption = unescaped(attribute(tag, 'alt') || attribute(tag, 'title'))
    const svg = data?.type === 'image/svg+xml', inside = data ? createHash('sha256').update(data.data).digest('hex').slice(0, 16) : ''
    const file: Named | null = data
      ? { id: inside, name: `${caption.replace(/[\\/]/g, '-').slice(0, 60) || 'picture'}.${svg ? 'svg' : data.type.slice(6).replace('jpeg', 'jpg')}`, kind: svg ? 'html' : 'image', at: `${page.at}#${inside}`, path: page.path, root: page.root, inside }
      : near(page, src)
    if (!file || found.some(f => f.file.id === file.id)) continue
    let size: [number, number] | null = null
    try { size = sizeOf(data?.data ?? start(file.path)) } catch {}
    const wide = size?.[0] ?? (Number.parseInt(attribute(tag, 'width')) || Infinity), high = size?.[1] ?? (Number.parseInt(attribute(tag, 'height')) || Infinity)
    if (Math.min(wide, high) < 2) continue
    found.push({ file, caption, size })
  }
  return found
}

/** A picture that is inside a page, found again in it: the page may have changed since. */
export function openInside(file: Named): { type: string; data: Buffer } | null {
  const page = openNamed(file)
  if (!page) return null
  const html = readFileSync(page.fd, 'utf8')
  closeSync(page.fd)
  for (const [tag] of html.matchAll(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const data = held(attribute(tag, 'src'))
    if (data && createHash('sha256').update(data.data).digest('hex').slice(0, 16) === file.inside) return data
  }
  return null
}

/** A page with the pictures that it names put inside, because it is shown where no address of a file means anything. */
export function whole(html: string, page: Named): string {
  let left = LIMITS.pageMB * MB
  const inside = (src: string) => {
    const file = near(page, src)
    try {
      if (!file || statSync(file.path).size > left) return ''
      const data = readFileSync(file.path)
      left -= data.length
      return `data:${TYPES[extname(file.path).toLowerCase()]![1]};base64,${data.toString('base64')}`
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

/** Without what only numbers it: "Option A:", "Opção 2.", "案A". Any word can come before the letter, and then a mark tells it from a word of one letter. */
const numbered = (text: string) => text.replace(/^(?:(?:\p{L}+\s+)?(?:\p{Lu}|\p{N})\s*[:.)–—-]|\p{Lo}+[A-Z\p{N}](?![A-Z\p{N}])\s*[:.)–—-]?)\s*(?=\S)/u, '')
/** The letter or the digit alone of "Option A", or nothing. */
const number = (text: string) => bare(text).match(/^(?:\p{L}+ |\p{Lo}+)([a-z\p{N}])$/u)?.[1]

/** How well some words name an option: 2 when they are the same, 1 when the option only puts a verb before them or they add something around its name, or 0. */
function names(words: string, label: string): number {
  const a = bare(numbered(words)).replace(/^(?:(?:option|opcion|version|variant|variante) )?[a-z0-9] (?=\S)/, ''), b = bare(label)
  if (!a || !b) return 0
  if (a === b || bare(words) === b || bare(words) === number(label) || bare(words) === b.replace(/^(option|opcion|version|variant|variante) /, '')) return 2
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
      for (const [path] of left.matchAll(/(?<![\p{L}\p{M}\p{N}_/:.@~-])(?:~\/|\.{1,2}\/|\/)?[\p{L}\p{M}\p{N}_.@+-]+(?:\/[\p{L}\p{M}\p{N}_.@+-]+)*\.\w{1,10}\b/gu)) {
        add(path, '', bare(raw) === bare(path))
        // Japanese has no space before the name, and Arabic may join a word to it: it can start at or after each of those letters. Only what is there counts.
        const first = path.indexOf('/') < 0 ? path.length : path.indexOf('/')
        for (let i = first; i > Math.max(0, first - 60); i--) if (/(?!\p{Script=Latin})\p{L}/u.test(path.slice(i - 1, i + 1))) add(path.slice(i), '', false)
      }
    }
  }
  return found
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', mdash: '—', ndash: '–', middot: '·' }
const unescaped = (text: string) => text.replace(/&(?:#(\d+)|(\w+));/g, (all, code, name) => (code ? String.fromCodePoint(Math.min(Number(code), 0x10ffff)) : ENTITIES[name] ?? all)).replace(/\s+/g, ' ').trim()
const written = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '')
/** The words of a page that stand alone, as titles do. */
const titles = (html: string) => [...written(html).matchAll(/>([^<>]{1,80})(?=<)/g)].map(([, text]) => unescaped(text!)).filter(Boolean)
const headings = (html: string) => [...new Set([...written(html).matchAll(/<h([1-4])\b[^>]*>([^<>]{1,80})<\/h\1>/gi)].map(([, , text]) => unescaped(text!)).filter(Boolean))].slice(0, 12)

/** Something that can have a screen, as it is told to who chooses. */
export interface Thing {
  file: Named; caption: string
  /** The agent put it in sight, and did not only name it. */
  shown: boolean
  /** Which of the texts has it. */
  text: number
  size: [number, number] | null
  /** Of a page: its title, the titles of its parts, how many words it has. And of a picture inside one, which page that is. */
  title?: string; parts?: string[]; words?: number; page?: Named
}
export interface Attached { files: Named[]; /** What the rules show. */ shots: Shot[]; things: Thing[]; /** What the agent says of each option, in their order. */ subs: string[]; /** Which of the texts had any of it. */ used: Set<number> }

/** What goes with a question, from all the agent said about it, oldest first. */
export function attach(texts: string[], options: { label: string; star?: boolean; stops?: boolean; /** What explains it so far. */ sub?: string }[], folders: Folders, /** More files, by their whole path, that nobody named. */ unnamed: string[] = []): Attached {
  const used = new Set<number>(), parts = texts.map(partsOf)
  // The newest words about it win, and a name of its own wins over one that only contains it.
  const no = options.map(o => o.stops ?? saysNo(o.label))
  const about = options.map(({ label }, i) => {
    if (no[i]) return undefined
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
    if (!a || (a.fit < 2 && (sub || about.some((other, j) => j !== i && !no[j] && (!other || other.part === a.part || other.text !== a.text))))) return sub
    used.add(a.text)
    return short(a.part.rest)
  })

  const files: Named[] = [], things: Thing[] = [], loose: Shot[] = [], own: Shot[][] = options.map(() => [])
  const all = new Map<string, Mention & { file: Named }>()
  for (const mention of [...mentions(texts), ...unnamed.map((at): Mention => ({ at, alt: '', text: -1, line: 0, drawn: false, shown: false }))]) {
    const file = locate(mention.at, folders, mention.drawn)
    if (file && !all.has(file.id)) all.set(file.id, { ...mention, file })
  }
  // When they are too many, what can be looked at stays before the rest, and the newest before the oldest.
  const sight = ({ file }: { file: Named }) => /^(image|html|video)$/.test(file.kind)
  const kept = new Set([...all.values()].sort((a, b) => Number(sight(b)) - Number(sight(a)) || b.text - a.text).slice(0, LIMITS.files))
  for (const mention of all.values()) {
    if (!kept.has(mention)) continue
    const { file, alt, text, line, shown } = mention
    files.push(file)
    if (!sight(mention)) continue
    const thing: Thing = { file, caption: bare(alt) === bare(file.name) ? '' : alt, shown, text, size: null }
    things.push(thing)
    if (file.kind === 'image') try { thing.size = sizeOf(start(file.path)) } catch {}
    const shot = (i: number, mark?: string): Shot => ({ file: file.id, label: options[i]!.label, ...(subs[i] && { sub: subs[i] }), ...(options[i]!.star && { star: true }), ...(mark && { mark }) })
    if (file.kind === 'html') {
      const html = readFileSync(file.path, 'utf8'), all = titles(html)
      thing.title = unescaped(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? '')
      thing.words = bare(written(html).replace(/<[^>]*>/g, ' ')).split(' ').length
      thing.parts = headings(html)
      for (const inside of picturesOf(file, html)) if (!things.some(t => t.file.id === inside.file.id)) things.push({ ...inside, shown, text, page: file })
      const marks = options.map(({ label }) => {
        const fits = all.map(t => captions(t, label)), top = Math.max(0, ...fits)
        return top ? all[fits.indexOf(top)] : undefined
      })
      const found = marks.filter(x => x !== undefined)
      thing.parts = [...new Set([...found, ...thing.parts])]
      // The same title for two of them tells neither.
      if (found.length > 1 && new Set(found).size === found.length) {
        used.add(text)
        for (const [i, mark] of marks.entries()) if (mark) own[i]!.push(shot(i, mark))
        continue
      }
    }
    // By its caption, then by the part of the message it is in, then by its own name.
    const best = (fits: number[]) => { const top = Math.max(0, ...fits); return top && fits.filter(f => f === top).length === 1 ? fits.indexOf(top) : -1 }
    const inside = parts[text]?.filter(p => p.set && p.first <= line && line <= p.last).at(-1)
    const i = [
      () => best(options.map(o => captions(alt, o.label))),
      () => best(options.map(o => (inside ? names(inside.lead, o.label) : 0))),
      () => best(options.map(o => captions(file.name.replace(/\.\w+$/, ''), o.label))),
    ].reduce((found, look) => (found < 0 ? look() : found), -1)
    if (i >= 0) { used.add(text); own[i]!.push(shot(i)) }
    else if (shown) { used.add(text); loose.push({ file: file.id, label: bare(alt) === bare(file.name) ? '' : alt }) }
  }
  return { files, shots: [...loose, ...own.flat()].slice(0, LIMITS.screens), things: things.length > LIMITS.files ? [...things.filter(t => !t.page), ...things.filter(t => t.page)].slice(0, LIMITS.files) : things, subs, used }
}

/** One screen, by the number of its thing from 1. */
export interface Choice { id: number; option?: number; part?: string }

/** The screens that somebody else chose, in their order. Only from what was found: a number that is not there counts for nothing. */
export function arrange({ files, things, subs, used }: Attached, picks: Choice[], options: { label: string; star?: boolean }[]): Pick<Attached, 'files' | 'shots' | 'used'> {
  const shots: Shot[] = [], all = [...files], from = new Set(used)
  for (const { id, option = -1, part } of picks) {
    const thing = things[id - 1], own = options[option]
    if (!thing) continue
    // One part alone cannot be told from the rest of its page.
    const mark = part && thing.parts?.includes(part) && new Set(picks.filter(p => p.id === id && p.part && thing.parts!.includes(p.part)).map(p => p.part)).size > 1 ? part : undefined
    if (shots.length >= LIMITS.screens || shots.some(s => s.file === thing.file.id && (!s.mark || !mark || s.mark === mark))) continue
    shots.push({ file: thing.file.id, label: own?.label ?? mark ?? thing.caption, ...(own && subs[option] && { sub: subs[option] }), ...(own?.star && { star: true }), ...(mark && { mark }) })
    if (!all.some(f => f.id === thing.file.id)) all.push(thing.file)
    from.add(thing.text)
  }
  return { files: all, shots, used: from }
}
