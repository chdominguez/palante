import { host } from './host.js'

// Orca says its language along with the first answer, and the words of the page are chosen once.
let state = await ask('status')
host.lang = orca.locale ?? 'en'
document.documentElement.lang = host.lang
// The list is drawn again with each card, and icons of another file come a moment after their row: here they are in the page.
const sprite = new DOMParser().parseFromString(await (await fetch(new URL('icons.svg', import.meta.url))).text(), 'image/svg+xml').documentElement
sprite.style.display = 'none'
document.body.append(sprite)
host.icons = ''
const { h, icon, prose } = await import('./dom.js')
const { t, age } = await import('./strings.js')
const { swipes, wheels } = await import('./gestures.js')
const { getNow, getSaid, see } = await import('./api.js')

const stage = document.getElementById('stage'), rail = document.getElementById('rail')
const root = document.documentElement
root.style.setProperty('--hold', JSON.stringify(t.hold))
const wait = ms => new Promise(done => setTimeout(done, ms))

// The server, by way of the worker

/** Orca takes so many messages and no more: one too many waits for its turn. */
async function ask(what, input, timeoutMs) {
  for (;;) {
    try { return await orca.plugin.request(what, input, { timeoutMs }) } catch (error) {
      if (error.code === 'too_large' || error.code === 'invalid_params') return { status: 413 }
      if (error.code !== 'rate_limited') return what === 'status' ? { problem: error.message } : {}
      await new Promise(done => setTimeout(done, error.retryAfterMs ?? 1000))
    }
  }
}
/** What the worker gave, once there is a server to give it. */
async function reach(what, input, timeoutMs) {
  for (;;) {
    await opened
    const got = await ask(what, input, timeoutMs)
    if (got.closed) { shut(got.closed); continue }
    if (!got.status) throw new Error(t.offline)
    return got
  }
}
const MB = 20, PART = 45 << 10
host.call = async (path, body) => {
  // Orca refuses a message with something undefined in it, which JSON leaves out.
  const { status, text } = await reach('api', JSON.parse(JSON.stringify({ path, body })), 60_000)
  const reply = text ? JSON.parse(text) : status === 304 ? null : {}
  // What this page cannot do: hear, sign out, or send a file that would take minutes.
  if (path.startsWith('deck') && status === 200) Object.assign(reply, { voice: false, signOut: false, attachMB: Math.min(reply.attachMB, MB) })
  return { status, reply }
}
const base64 = blob => new Promise((done, failed) => {
  const reader = new FileReader()
  reader.onload = () => done(reader.result.slice(reader.result.indexOf(',') + 1))
  reader.onerror = () => failed(reader.error)
  reader.readAsDataURL(blob)
})
host.upload = async file => {
  const id = crypto.randomUUID()
  for (let at = 0; ; at += PART) {
    const last = at + PART >= file.size
    const { status, text } = await reach('upload', { id, name: file.name, data: at < file.size ? await base64(file.slice(at, at + PART)) : '', last })
    if (last || status >= 400) return { status, reply: text ? JSON.parse(text) : {} }
    // Room for the rest of what the page says meanwhile.
    await wait(110)
  }
}
const files = new Map()
/** A file of the server as an address of this page, which only pictures, films and words are made from. */
function file(path) {
  if (!files.has(path)) {
    const coming = (async () => {
      const pieces = []
      let type, have = 0, size = 1
      while (have < size) {
        const got = await reach('file', { path, start: have })
        if (!got.data) throw new Error(t.failed)
        const bytes = Uint8Array.from(atob(got.data), c => c.charCodeAt(0))
        ;({ type, size } = got)
        have += bytes.length
        pieces.push(bytes)
      }
      const blob = new Blob(pieces, { type: /^(image|video|audio)\/[\w.+-]+$/.test(type) ? type : 'text/plain' })
      return { blob, url: URL.createObjectURL(blob) }
    })()
    files.set(path, coming)
    coming.catch(() => files.delete(path))
    if (files.size > 60) {
      const [old, gone] = files.entries().next().value
      files.delete(old)
      gone.then(({ url }) => URL.revokeObjectURL(url), () => {})
    }
  }
  return files.get(path)
}
host.show = (img, path) => {
  img.classList.add('coming')
  file(path.replace('/api/', '')).then(({ url }) => { img.src = url }, () => img.replaceWith(h('span.lost', {}, icon('warning'), t.offline))).finally(() => img.classList.remove('coming'))
}

// No server: what there is to do about it, over the page

let opened = Promise.resolve(), open = () => {}, origin = state.origin ?? state.address
const gate = h('section.gate', { 'aria-live': 'polite' })
function shut(why) {
  state = why
  if (!gate.isConnected) {
    opened = new Promise(done => { open = done })
    document.body.append(gate)
    watch()
  }
  drawGate()
}
function take(now, press) {
  if (now.running) {
    origin = now.origin
    state = now
    gate.remove()
    return open()
  }
  // What somebody is writing stays, as long as it says the same.
  if (!press && JSON.stringify(now) === JSON.stringify(state)) return
  state = now
  drawGate()
}
/** It can be started somewhere else. */
async function watch() {
  for (;;) {
    await wait(10_000)
    if (!gate.isConnected) return
    const now = await ask('status')
    if (gate.isConnected && !gate.querySelector(':disabled')) take(now)
  }
}
function drawGate() {
  const { problem, insecure, address } = state
  const act = async (button, what, input) => { button.disabled = true; take(await ask(what, input), true) }
  const alert = (problem || insecure) && h('p', { role: 'alert' }, icon('warning'), h('span', {}, insecure ? t.insecure : problem))
  if (address !== undefined) {
    const field = h('input', { type: 'url', value: address, placeholder: 'https://', spellcheck: 'false', 'aria-label': t.address }), go = h('button.go', {}, t.connect)
    return gate.replaceChildren(h('h1', {}, t.address), alert || '', h('form', { novalidate: true, onsubmit: e => { e.preventDefault(); act(go, field.value.trim() ? 'address' : 'status', field.value.trim()) } }, h('.find', {}, field), go), address ? '' : h('a', { href: 'https://github.com/chdominguez/yolook#install' }, t.install))
  }
  const start = h('button.go', { onclick: () => { if (!problem) start.textContent = t.starting; act(start, problem ? 'status' : 'start') } }, problem ? t.again : t.start)
  gate.replaceChildren(problem ? alert : h('h1', {}, t.stopped), start)
}
if (!state.running) shut(state)

// The feed

const PICTURES = ['image', 'video', 'html', 'pdf']
const posts = new Map(), gone = new Set(), passed = []
let abouts = new Map(), line = [], strip = 0, now, drawn
let place = localStorage.place, writing = JSON.parse(localStorage.writing ?? 'null')
let app

/** What is to be seen, in the order of the server. What a question is about is beside it, and not before it. */
function learn(deck) {
  for (const post of deck.posts) posts.set(post.id, post)
  const items = deck.feed.items
  abouts = new Map(items.filter(i => i.card).map(i => [i.card, i.about.filter(id => posts.has(id))]))
  const beside = new Set([...abouts.values()].flat()), cards = new Set(deck.cards.map(c => c.id))
  line = items.flatMap(i => (i.card ? cards.has(i.card) ? [i.card] : [] : posts.has(i.post) && !beside.has(i.post) && !gone.has(i.post) ? [i.post] : []))
}
const cardOf = id => app.deck.cards.find(c => c.id === id)
const room = matchMedia('(min-width: 900px)')

function next() {
  const { current } = app
  if (cardOf(current)) {
    // What was beside it was seen with it, and does not come again alone.
    const about = abouts.get(current)?.filter(id => !gone.has(id)) ?? []
    for (const id of about) gone.add(id)
    if (about.length) see(about).catch(() => about.forEach(id => gone.delete(id)))
    return app.later()
  }
  const post = posts.get(current)
  if (!post || app.busy) return
  gone.add(current)
  passed.push({ id: current, steps: steps() })
  see([current]).catch(() => gone.delete(current))
  learn(app.deck)
  // It goes on from here, not from the top.
  const at = app.deck.feed.items.findIndex(i => i.post === current)
  const after = new Set(app.deck.feed.items.slice(at + 1).map(i => i.post ?? i.card))
  go(line.find(id => after.has(id)) ?? line[0])
}
const steps = () => app.taken.filter(s => s.until > Date.now()).length
function back() {
  const last = passed.at(-1)
  // What was answered since then comes first.
  if (!last || steps() > last.steps) return app.back()
  passed.pop()
  go(last.id)
}
function go(id) {
  strip = 0
  app.show(id)
}
/** What is only words is in what its agent said, which is here whole. A page that draws all the options is there once: they fit side by side. */
const beside = () => (abouts.get(app.current) ?? []).filter((id, i, all) => {
  const { file, figure } = posts.get(id)
  return file?.kind === 'html' ? all.findIndex(other => posts.get(other).file?.id === file.id) === i : file || figure
})
function turn(by) {
  const all = beside()
  if (!all[strip + by]) return
  strip += by
  const box = stage.querySelector('.about')
  box?.replaceWith(drawAbout(all))
}

const tint = by => `hsl(${[...by].reduce((n, c) => (Math.imul(n, 33) + c.charCodeAt(0)) >>> 0, 5381) % 360} 81% 74%)`
const badge = ({ by, agent }) => { const el = h('i.badge', { 'aria-hidden': 'true' }, agent.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase()); el.style.background = tint(by); return el }
const who = post => h('.who', {}, badge(post), h('b', {}, post.agent), h('time', {}, age(post.at)), post.again && icon('sparkle', t.updated))
const where = post => `/api/posts/${encodeURIComponent(post.id)}/files/${post.file.id}`

const WIDE = 960
/**
 * A page of an agent as a picture of itself. It is never part of this one: inside a picture nothing runs, and nothing loads from
 * outside. What it needs a script to draw is not there, and then there is no picture.
 */
async function still(html) {
  const page = new DOMParser().parseFromString(html, 'text/html')
  for (const el of page.querySelectorAll('script, noscript, iframe, object, embed, link, base, meta')) el.remove()
  const inside = new XMLSerializer().serializeToString(page.documentElement).replace(/[\0-\x08\v\f\x0e-\x1f]/g, '')
  const draw = async height => {
    const img = new Image()
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDE}" height="${height}"><foreignObject width="100%" height="100%">${inside}</foreignObject></svg>`)}`
    await img.decode()
    return img
  }
  // How long it is can only be seen: where a small one, drawn on a long sheet, stops changing.
  const LONG = 8000, LESS = 8, sheet = new OffscreenCanvas(WIDE / LESS, LONG / LESS).getContext('2d')
  sheet.drawImage(await draw(LONG), 0, 0, WIDE / LESS, LONG / LESS)
  const dots = new Uint32Array(sheet.getImageData(0, 0, WIDE / LESS, LONG / LESS).data.buffer), row = WIDE / LESS
  let last = LONG / LESS - 1
  while (last > 0 && dots.subarray(last * row, (last + 1) * row).every(dot => dot === dots.at(-1))) last--
  if (!last) throw new Error('Nothing to see')
  return draw(Math.min(LONG, (last + 4) * LESS))
}

/** What an agent made: a picture or a film as they are, and anything else by its name. */
function drawThing(post) {
  const href = where(post), { kind, name } = post.file
  if (kind === 'image') {
    const img = h('img', { alt: post.title || name })
    host.show(img, href)
    return h('a.thing', { href, 'data-kind': kind }, img)
  }
  if (kind === 'video') {
    const film = h('video', { controls: true, loop: true, playsinline: true, 'aria-label': post.title || name })
    film.muted = true
    film.autoplay = !matchMedia('(prefers-reduced-motion: reduce)').matches
    host.show(film, href)
    return h('.thing', {}, film)
  }
  const link = h('a.thing.page', { href, 'data-kind': kind }, icon('file-code'), h('b', {}, name), h('span', {}, t.open, icon('arrow-square-out')))
  if (kind === 'html') {
    file(`${href.replace('/api/', '')}?raw`).then(({ blob }) => blob.text()).then(still).then(img => {
      img.alt = name
      link.replaceWith(h('button.thing.still', { onclick: () => app.openSheet(async () => [h('img.large.long', { src: img.src, alt: name })]) }, img), h('a.out', { href, 'data-kind': kind }, name, icon('arrow-square-out')))
    }).catch(() => {})
  }
  return link
}
function drawAbout(all) {
  strip = Math.min(strip, all.length - 1)
  const post = posts.get(all[strip]), page = post.file?.kind === 'html'
  return h('.about', {},
    post.file ? drawThing(post) : h('.thing.words', {}, post.figure && h('strong', {}, post.figure), h('b', {}, post.title)),
    !page && (post.file && post.title || post.text) && h('.caption', {}, post.file && post.title && h('b', {}, post.title, post.shot?.star && icon('star-fill', t.recommended)), post.text && h('p', {}, post.text)),
    all.length > 1 && h('nav.turns', {}, h('button', { onclick: () => turn(-1), disabled: !strip, 'aria-label': t.earlier }, icon('caret-down')),
      h('span', {}, t.of(strip + 1, all.length)), h('button', { onclick: () => turn(1), disabled: strip === all.length - 1, 'aria-label': t.next }, icon('caret-down'))))
}

function drawPost(post) {
  const seen = post.file && PICTURES.includes(post.file.kind), paper = post.file && !seen && h('.paper.read')
  if (paper) paper.append(h('a', { href: where(post), 'data-kind': post.file.kind }, icon('file-code'), h('b', {}, post.file.name)))
  if (paper && post.file.kind !== 'audio') file(where(post).replace('/api/', '')).then(async ({ blob }) => {
    const words = await blob.slice(0, 20_000).text()
    paper.append(post.file.kind === 'markdown' ? prose(words) : h('pre', {}, words))
  }, () => {})
  const el = h(`article.card.post${seen ? '' : '.told'}`, {},
    seen && h('.media', {}, drawThing(post)),
    h('.body', {}, who(post),
      post.shot?.star && h('.pick', {}, icon('star-fill'), t.recommended),
      post.figure && h('strong', {}, post.figure), post.title && h('h1', {}, post.title), post.text && h('p', {}, post.text), paper),
    h('nav.keys', {}, h('button.later', { onclick: next }, t.next), h('button.back', { onclick: back }, t.back)))
  if (!seen) el.style.setProperty('--tint', tint(post.by))
  swipes(el, { lane() {}, ask() {}, up: next, down: back, tap() {} })
  return el
}

host.feed = {
  post: id => posts.get(id),
  draw: drawPost,
  back,
  turn(deck, current) {
    learn(deck)
    // Where it was left the last time.
    const left = writing?.id ?? place
    place = undefined
    if (left && (posts.has(left) || deck.cards.some(c => c.id === left))) current = left
    if (!deck.cards.some(c => c.id === current) && !posts.has(current)) { current = line[0]; strip = 0 }
    return current
  },
  /** What the card is about and what its agent said, all of it: there is room. */
  fill(media, card, coming) {
    const about = beside(), text = h('.read')
    media.append(...(about.length ? [drawAbout(about)] : []), text)
    coming.then(found => text.replaceChildren(...app.whole({ ...card, thread: card.thread.slice(0, -1), files: card.files?.filter(f => !about.some(id => posts.get(id).file?.id === f.id)) }, found).filter(Boolean)), () => {})
  },
  tap: () => room.matches,
  wrote(words) { words ? localStorage.writing = JSON.stringify(words) : localStorage.removeItem('writing') },
  drawn() {
    if (!app?.deck) return
    app.current ? localStorage.place = app.current : localStorage.removeItem('place')
    if (writing && app.current === writing.id && cardOf(writing.id) && !app.composer) {
      const { mode, option, text, files } = writing
      writing = undefined
      queueMicrotask(() => app.compose(mode, option, text, files))
    } else if (writing && !cardOf(writing.id)) { writing = undefined; localStorage.removeItem('writing') }
    for (const button of document.querySelectorAll('#top button[aria-label]')) button.title = button.getAttribute('aria-label') + (button.matches('.new') ? ' (N)' : '')
    drawRail()
  },
}

// Beside it: what comes, who is at work and what was seen

let looked = ''
function drawRail() {
  const { deck, current } = app
  // It can be newer than the card on screen, which stays while somebody answers it.
  learn(deck)
  // Who is at work changes with the deck, and a clock is enough for the rest.
  const key = `${deck.working}${deck.tag}${Math.floor(Date.now() / 30_000)}`
  if (key !== looked && room.matches) { looked = key; getNow().then(got => { now = got; drawRail() }, () => {}) }
  const seen = [...new Set([...passed.map(p => p.id).reverse(), ...deck.feed.seen])].filter(id => posts.has(id)).slice(0, 12)
  const fresh = JSON.stringify([line, current, seen, now, Math.floor(Date.now() / 60_000)])
  if (fresh === drawn) return
  drawn = fresh
  const at = rail.scrollTop, focused = rail.contains(document.activeElement) && document.activeElement.dataset.id
  const item = (id, ...inside) => h('button.item', { 'data-id': id, 'aria-current': String(id === current), onclick: e => { if (e.detail) e.currentTarget.blur(); if (!app.busy && !app.composer) go(id) } }, ...inside)
  const rows = line.map(id => {
    const card = cardOf(id), post = posts.get(id)
    return card ? item(id, h('i.badge.asks', { 'aria-hidden': 'true' }, icon(card.left?.length ? 'hourglass-medium' : card.finished === undefined ? 'chat-circle-dots-fill' : 'check')), h('span', {}, h('b', {}, card.question), h('small', {}, [card.title, age(card.since)].filter(Boolean).join(' · '))))
      : item(id, badge(post), h('span', {}, h('b', {}, post.title || post.file?.name || post.agent), h('small', {}, `${post.agent} · ${age(post.at)}`)))
  })
  rail.replaceChildren(h('nav', { 'aria-label': t.cards }, rows),
    ...(now?.rows.length ? [h('h2', {}, t.now), h('ul.now', {}, now.rows.map(app.drawRow))] : []),
    ...(seen.length ? [h('h2', {}, t.seen), h('nav', {}, seen.map(id => { const post = posts.get(id); return item(id, badge(post), h('span', {}, h('b', {}, post.title || post.agent))) }))] : []))
  rail.scrollTop = at
  if (focused) rail.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus()
}

// Hands on a computer

const free = e => !app.composer && !document.querySelector('dialog, .gate') && !e.target.closest?.('textarea, input, select')
const can = el => 'ask' in el.dataset && app.compose('ask', el.dataset.option)
wheels(stage, { lane: el => app.push(el), ask: can, up: () => next(), down: () => back(), ended: () => app.draw() })
// Nothing is drawn under a hand, and here there may be no other news for long.
for (const what of ['pointerup', 'pointercancel']) stage.addEventListener(what, () => app.draw())

let holding
/** A lane that is hard to undo fills while its key is down, and goes once it is full. */
function hold(el, key) {
  const from = performance.now(), width = el.offsetWidth - 60
  el.classList.add('push')
  const step = () => {
    const share = (performance.now() - from) / 900
    if (!holding || !el.isConnected) return
    el.style.setProperty('--x', `${Math.min(1, share) * width}px`)
    if (share >= 1) { letGo(); return app.push(el) }
    holding.frame = requestAnimationFrame(step)
  }
  holding = { el, key }
  step()
}
function letGo() {
  if (!holding) return
  cancelAnimationFrame(holding.frame)
  holding.el.classList.remove('push')
  holding.el.style.removeProperty('--x')
  holding = undefined
}
addEventListener('keyup', e => { if (e.key === holding?.key) letGo() })
addEventListener('blur', letGo)

document.addEventListener('keydown', e => {
  if (!app?.deck || !free(e) || e.altKey || holding) return
  const undo = e.key.toLowerCase() === 'z'
  if ((e.metaKey || e.ctrlKey) && !undo) return
  const lanes = [...stage.querySelectorAll('.lane:not([data-next])')], on = stage.querySelector('.lane[data-next]:not(:disabled)')
  const acts = {
    ArrowDown: next, ArrowUp: back, ArrowLeft: () => turn(-1), ArrowRight: () => turn(1),
    '?': () => cardOf(app.current)?.canAsk && app.compose('ask'),
    n: () => app.deck.canCreate && app.create(),
    Enter: !e.target.closest?.('button, a') && on && (() => app.push(on)),
    z: () => document.querySelector('.toast button')?.click(),
  }
  const lane = /^[1-9]$/.test(e.key) && lanes[e.key - 1]
  const act = lane ? () => ('risky' in lane.dataset && !('tick' in lane.dataset) ? hold(lane, e.key) : app.push(lane)) : acts[e.key.length === 1 ? e.key.toLowerCase() : e.key]
  if (!act) return
  e.preventDefault()
  if (!e.repeat) act()
})

/** A link would lead this page away. Pictures and words open here, and the rest in the browser. */
document.addEventListener('click', e => {
  const link = e.target.closest('a[href]')
  if (!link) return
  e.preventDefault()
  const path = link.getAttribute('href'), { kind } = link.dataset
  if (!path.startsWith('/api/')) return void (/^https:\/\//.test(path) && orca.shell?.openExternal(path))
  if (kind === 'image') return void app.openSheet(async () => [h('img.large', { src: (await file(path.replace('/api/', ''))).url, alt: '' })])
  if (kind === 'markdown' || kind === 'text') {
    return void app.openSheet(async () => { const words = await (await file(path.replace('/api/', ''))).blob.text(); return [kind === 'text' ? h('pre.large', {}, words) : prose(words)] })
  }
  if (origin) orca.shell?.openExternal(origin + path)
})

app = await import('./app.js')
focus()
if (/Mac/.test(navigator.platform)) document.body.classList.add('mac')
