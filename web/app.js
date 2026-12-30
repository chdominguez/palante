import { act, ApiError, getDeck, getDetail } from './api.js'
import { h, icon, prose } from './dom.js'
import { swipes } from './gestures.js'
import { age, lang, t } from './strings.js'

const stage = document.getElementById('stage')
const top = document.getElementById('top')
const toastBox = document.getElementById('toast')
document.documentElement.lang = lang

let deck
let trouble = ''
let current        // id of the card on screen: it stays put while the queue moves behind it
let shown = ''     // what is drawn, to skip drawing it again
let taken = []     // actions that can be taken back, oldest first
let busy = false   // an action is on its way
let composer
const details = new Map()

// Data

async function refresh() {
  try {
    deck = await getDeck()
    trouble = deck.error && t.agents
  } catch (error) {
    trouble = error.status === 403 ? t.forbidden : t.offline
  }
  draw()
}

const cardNow = () => deck?.cards.find(c => c.id === current)

function detail(card) {
  const key = `${card.id}:${card.thread.length}:${card.question}`
  if (!details.has(key)) {
    if (details.size > 40) details.clear()
    const request = getDetail(card.id)
    details.set(key, request)
    request.catch(() => details.delete(key))
  }
  return details.get(key)
}

// Drawing

function draw() {
  top.replaceChildren(
    deck ? h('.pill.count', {}, icon('cards-three', t.cards), String(deck.cards.length),
      deck.asked > 0 && h('span.asked', {}, icon('hourglass-medium', t.waiting), String(deck.asked))) : '',
    trouble ? h('.pill.trouble', { role: 'status' }, icon('warning'), trouble) : '',
  )
  if (!deck || busy || composer || stage.querySelector('.drag')) return
  if (!cardNow()) current = deck.cards[0]?.id
  const card = cardNow()
  const key = JSON.stringify(card ?? [deck.done, deck.later])
  if (key === shown) return
  shown = key
  const el = card ? drawCard(card) : drawEnd()
  stage.replaceChildren(el)
  // The lanes have to be on screen, so the text around them gives way first.
  const body = el.querySelector('.body')
  for (const level of ['tight', 'tighter']) if (body?.offsetTop + body?.offsetHeight > el.offsetHeight) el.classList.add(level)
  const next = deck.cards.find(c => c.id !== current)
  if (next) detail(next).catch(() => {})
}

const meta = (name, text, cls = '') => text && h(`span${cls}`, {}, icon(name), h('span', {}, text))

function drawCard(card) {
  const media = h('.media', { role: 'button', tabindex: 0, 'aria-label': t.details })
  const el = h('article.card', {},
    media,
    h('.body', {},
      h('.who', {}, card.title),
      h('.meta', {},
        meta('git-branch', [card.repo, card.branch].filter(Boolean).join('/'), '.mono'),
        meta('timer', age(card.since)),
        meta('lock-simple', card.blocks && t.blocks(card.blocks))),
      h('h1', {}, card.question),
      card.thread.length ? drawReply(card.thread.at(-1)) : h('p', {}, card.why),
      card.error && h('.error', {}, icon('warning'), t[card.error]),
      card.picker
        ? h('.screen', {}, icon('arrow-square-out'), t.screen)
        : h('.lanes', {},
          card.options.map((option, i) => lane(option.label, { option: i, risky: option.risky, star: i === card.recommended, ask: card.canAsk })),
          lane(t.other, { other: true, ask: card.canAsk })),
    ),
    h('.hint.up', {}, icon('clock'), t.later),
    h('.hint.down', {}, icon('arrow-u-up-left'), t.back),
    h('nav.keys', {},
      h('button', { onclick: later }, t.later),
      card.canAsk && h('button', { onclick: () => compose('ask') }, t.ask),
      h('button', { onclick: () => back() }, t.back)),
  )
  detail(card).then(d => drawMedia(media, d), () => {})
  media.addEventListener('keydown', e => { if (e.key === 'Enter') openDetail() })
  el.addEventListener('click', e => {
    // Only the keyboard gets here with no detail: a finger has to push.
    const target = e.target.closest('.lane')
    if (target && e.detail === 0) push(target)
  })
  swipes(el, {
    lane: push,
    ask: target => compose('ask', target.dataset.option),
    up: later,
    down: () => back(),
    tap: (target, laneEl) => {
      if (laneEl) return 'other' in laneEl.dataset ? compose('answer') : nudge(laneEl)
      if (!target.closest('nav')) openDetail()
    },
  })
  return el
}

const drawReply = ({ q, a }) => h('.reply', {}, h('small', {}, q), h('b', {}, a ?? ''))

function lane(label, { option, risky, star, other, ask } = {}) {
  return h('button.lane', { type: 'button', 'data-option': option, 'data-risky': risky, 'data-other': other, 'data-ask': ask },
    h('span.fill'),
    h('span.knob', {}, icon(other ? 'pencil-simple' : 'caret-double-right')),
    h('span.label', {}, label),
    risky && icon('warning', t.risky),
    star && h('span.star', {}, icon('star-fill', t.recommended)),
    ask && h('span.side', {}, icon('chat-circle-dots-fill')))
}

function nudge(el) {
  el.animate([{ transform: 'none' }, { transform: 'translateX(14px)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' })
}

const CHECKS = { ok: 'check', failed: 'x', pending: 'hourglass-medium' }

function drawPull(pull, all) {
  const checks = all ? pull.checks : pull.checks.slice(0, 3)
  return [
    h(all ? 'a.pr' : '.pr', all ? { href: pull.url, target: '_blank', rel: 'noreferrer' } : {},
      icon('git-pull-request'), h('b', {}, `#${pull.number}`), h('span', {}, pull.title), all && icon('arrow-square-out')),
    h('.sum', {}, t.files(pull.files), h('ins', {}, `+${pull.add}`), h('del', {}, `-${pull.del}`)),
    checks.map(c => h(`.check.${c.state}`, {}, icon(CHECKS[c.state]), c.name)),
    (all ? pull.diff : pull.diff.slice(0, 3)).map(file => [
      h('.file', {}, icon('file-code'), h('b', {}, file.path), h('ins', {}, `+${file.add}`), h('del', {}, `-${file.del}`)),
      h('.code', {}, (all ? file.lines : file.lines.slice(0, 40)).map(l => h(`.${l.kind}`, {}, h('i', {}, l.n || ''), h('span', {}, l.text)))),
    ]),
  ].flat(3)
}

function drawMedia(media, { text, pull }) {
  media.replaceChildren(...(pull ? drawPull(pull) : [prose(text)]))
}

function drawEnd() {
  const el = h('article.end', {},
    h('h1', {}, t.done),
    h('ul', {},
      deck.later.map(c => h('li.later', {}, h('button', { onclick: () => bring(c.id) }, icon('clock'), h('span', {}, c.question, h('small', {}, c.title))))),
      deck.done.map(c => h('li', {}, icon('check'), h('span', {}, c.answer, h('small', {}, c.title))))),
  )
  swipes(el, { lane() {}, ask() {}, up() {}, down: () => back(), tap() {} })
  return el
}

// Actions

/** Runs an action, animates the card away and shows the next one. */
async function perform(work, exit) {
  if (busy) return
  busy = true
  try {
    await work()
    const el = stage.firstElementChild
    if (exit && el && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await el.animate({ transform: exit, opacity: 0 }, { duration: 220, easing: 'ease-in', fill: 'forwards' }).finished
    }
    return true
  } catch (error) {
    toast(error instanceof ApiError ? (error.status === 409 ? t.closed : t.failed) : t.offline)
  } finally {
    busy = false
    shown = ''
    stage.querySelector('.sent')?.classList.remove('sent')
    await refresh()
  }
}

async function answer(card, choice, label) {
  const ok = await perform(() => act(card.id, 'answer', choice), 'translateX(100%)')
  if (ok) {
    const step = { id: card.id, action: 'undo', until: Date.now() + deck.undoSeconds * 1000 }
    taken.push(step)
    toast(label, () => back(step))
  }
  return ok
}

function push(el) {
  const card = cardNow()
  if (!card || busy) return
  if ('other' in el.dataset) return compose('answer')
  el.classList.add('sent')
  const option = Number(el.dataset.option)
  answer(card, { option }, card.options[option].label)
}

async function later() {
  const card = cardNow()
  if (!card) return
  if (await perform(() => act(card.id, 'later'), 'translateY(-100%)')) taken.push({ id: card.id, action: 'back', until: Infinity })
}

/** Takes back one step, or the newest one that still can be. Repeat to go further back. */
async function back(step) {
  if (busy) return
  taken = taken.filter(s => s.until > Date.now())
  step ??= taken.at(-1)
  if (!taken.includes(step)) return
  taken = taken.filter(s => s !== step)
  const { id, action } = step
  if (action === 'undo') toast()
  if (await perform(() => act(id, action))) show(id)
}

async function bring(id) { if (await perform(() => act(id, 'back'))) show(id) }

function show(id) {
  current = id
  shown = ''
  draw()
}

let toastTimer
function toast(text, undo) {
  clearTimeout(toastTimer)
  toastBox.replaceChildren(...(text ? [h('.toast', {}, h('span', {}, text), undo && h('button', { onclick: undo }, t.undo))] : []))
  if (text) toastTimer = setTimeout(() => toastBox.replaceChildren(), undo ? deck.undoSeconds * 1000 : 3000)
}

// Your own words

function compose(mode, option) {
  const card = cardNow()
  if (!card || composer) return
  const about = option === undefined ? undefined : card.options[option]?.label
  const input = h('textarea', { rows: 3, 'aria-label': mode === 'ask' ? t.ask : t.other, enterkeyhint: 'enter' })
  const send = lane(t.send)
  const close = () => { composer?.remove(); composer = undefined; shown = ''; draw() }
  const submit = async () => {
    const text = input.value.trim()
    if (!text) return input.focus()
    input.blur()
    send.classList.add('sent')
    const done = mode === 'ask'
      ? await perform(() => act(card.id, 'ask', { text, option: about === undefined ? undefined : Number(option) }), 'translateX(-100%)')
      : await answer(card, { text }, text)
    if (done) close()
    else send.classList.remove('sent')
  }
  composer = h('.composer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': mode === 'ask' ? t.ask : t.other },
    h('.box', {},
      h('.head', {}, icon(mode === 'ask' ? 'chat-circle-dots' : 'pencil-simple'), h('span', {}, about ?? card.question),
        h('button.x', { onclick: close, 'aria-label': t.close }, icon('x'))),
      input, send))
  composer.addEventListener('keydown', e => {
    if (e.key === 'Escape') close()
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  })
  send.addEventListener('click', e => { if (e.detail === 0) submit() })
  swipes(composer.firstElementChild, {
    lane: submit, ask() {}, up() {}, down: close,
    tap: target => { if (target.closest('.lane')) nudge(send) },
  })
  document.body.append(composer)
  input.focus()
}

async function openDetail() {
  const card = cardNow()
  if (!card) return
  const box = h('.scroll')
  const sheet = h('dialog.sheet', { 'aria-label': t.details },
    h('button.x', { onclick: () => sheet.close(), 'aria-label': t.close }, icon('x')), box)
  sheet.addEventListener('close', () => sheet.remove())
  let start
  box.addEventListener('pointerdown', e => { start = { x: e.clientX, y: e.clientY } })
  box.addEventListener('pointerup', e => { if (start && e.clientX - start.x > 90 && Math.abs(e.clientY - start.y) < 60) sheet.close() })
  document.body.append(sheet)
  sheet.showModal()
  try {
    const { text, pull } = await detail(card)
    box.replaceChildren(
      ...card.thread.map(drawReply), prose(text),
      ...(pull ? drawPull(pull, true) : []))
  } catch {
    box.replaceChildren(h('p.error', {}, icon('warning'), t.offline))
  }
}

document.addEventListener('keydown', e => {
  if (composer || document.querySelector('dialog') || e.target.closest?.('textarea')) return
  if (e.key === 'ArrowUp') later()
  if (e.key === 'ArrowDown') back()
})

// The keyboard covers the bottom of the page on iOS instead of shrinking it.
const view = window.visualViewport
const fit = () => document.documentElement.style.setProperty('--keyboard', `${Math.max(0, innerHeight - view.height - view.offsetTop)}px`)
view?.addEventListener('resize', fit)
view?.addEventListener('scroll', fit)

setInterval(() => { if (!document.hidden && !busy) refresh() }, 3000)
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })
refresh()
