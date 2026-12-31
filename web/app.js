import { act, ApiError, getDeck, getDetail, getDevices, getRepos, launch, offerDevice, removeDevice, retryLaunch, signOut, transcribe, undoLaunch } from './api.js'
import { h, icon, prose, qr } from './dom.js'
import { listen } from './ear.js'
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
let draft          // words that were heard and wait to be sent: { id, text, at }
const details = new Map()

// Data

async function refresh() {
  try {
    deck = await getDeck()
    trouble = deck.error && t.agents
  } catch (error) {
    if (error.status === 401) return location.reload()
    trouble = error.status === 403 ? t.forbidden : t.offline
  }
  draw()
  drawLaunches()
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
  const waiting = deck ? deck.asked + deck.launches.filter(l => l.state !== 'on' && l.state !== 'failed').length : 0
  top.replaceChildren(
    deck ? h('.pill.count', {}, icon('cards-three', t.cards), String(deck.cards.length),
      waiting > 0 && h('span.asked', {}, icon('hourglass-medium', t.waiting), String(waiting))) : '',
    trouble ? h('.pill.trouble', { role: 'status' }, icon('warning'), trouble) : '',
    deck?.canCreate ? newButton : '',
    deck?.voice ? voiceButton : '',
    deck ? phoneButton : '',
  )
  if (!deck || busy || composer || stage.querySelector('.drag')) return
  if (!cardNow()) current = deck.cards[0]?.id
  const card = cardNow()
  const key = JSON.stringify(card ?? [deck.done, deck.later])
  if (key === shown) return
  shown = key
  const el = card ? drawCard(card) : drawEnd()
  stage.replaceChildren(el)
  drawSaid()
  const next = deck.cards.find(c => c.id !== current)
  if (next) detail(next).catch(() => {})
}

/** The lanes have to be on screen, so the text around them gives way first. */
function fitCard() {
  const el = stage.firstElementChild
  const body = el?.querySelector('.body')
  if (!body) return
  el.classList.remove('tight', 'tighter')
  for (const level of ['tight', 'tighter']) if (body.offsetTop + body.offsetHeight > el.offsetHeight) el.classList.add(level)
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
    ask: target => 'other' in target.dataset && draftNow() ? ask(draftNow()) : compose('ask', target.dataset.option),
    up: later,
    down: () => back(),
    tap: (target, laneEl) => {
      if (laneEl) return 'other' in laneEl.dataset ? compose('answer', undefined, draftNow()) : nudge(laneEl)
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
    deck.signOut && h('button.out', { onclick: () => signOut().then(() => location.reload(), () => toast(t.offline)) }, t.signOut),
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
  const own = 'other' in el.dataset
  if (own && !draftNow()) return compose('answer')
  el.classList.add('sent')
  if (own) return answer(card, { text: draft.text }, draft.text)
  const option = Number(el.dataset.option)
  answer(card, { option }, card.options[option].label)
}

async function later() {
  const card = cardNow()
  if (!card) return
  if (await perform(() => act(card.id, 'later'), 'translateY(-100%)')) taken.push({ id: card.id, action: 'back', until: Infinity })
}

const ask = (text, option) => perform(() => act(current, 'ask', { text, option }), 'translateX(-100%)')

/** Takes back one step, or the newest one that still can be. Repeat to go further back. */
async function back(step) {
  if (busy) return
  taken = taken.filter(s => s.until > Date.now())
  step ??= taken.at(-1)
  if (!taken.includes(step)) return
  taken = taken.filter(s => s !== step)
  if (step.launch) return undoCreate(step.launch)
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

function compose(mode, option, text = '') {
  const card = cardNow()
  if (!card || composer) return
  const about = option === undefined ? undefined : card.options[option]?.label
  const input = h('textarea', { rows: 3, 'aria-label': mode === 'ask' ? t.ask : t.other, enterkeyhint: 'enter' }, text)
  const send = lane(t.send)
  const close = () => { composer?.remove(); composer = undefined; shown = ''; draw() }
  const submit = async () => {
    const text = input.value.trim()
    if (!text) return input.focus()
    input.blur()
    send.classList.add('sent')
    const done = mode === 'ask'
      ? await ask(text, about === undefined ? undefined : Number(option))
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
  composer.hear = heard => {
    if (heard.do === 'send') return submit()
    input.value = heard.do === 'clear' ? '' : `${input.value} ${heard.text}`.trim()
  }
  send.addEventListener('click', e => { if (e.detail === 0) submit() })
  swipes(composer.firstElementChild, {
    lane: submit, ask() {}, up() {}, down: close,
    tap: target => { if (target.closest('.lane')) nudge(send) },
  })
  document.body.append(composer)
  input.focus()
}

// New agents

const newButton = h('button.pill.new', { onclick: () => { held ? held = false : create() }, 'aria-label': t.newAgent }, icon('plus'))
let held = false   // the button was held down, which opens the box listening
{
  let timer
  newButton.addEventListener('pointerdown', () => {
    held = false
    if (deck.voice) timer = setTimeout(() => { held = true; create({ listening: true }) }, 400)
  })
  for (const end of ['pointerup', 'pointercancel', 'pointerleave']) newButton.addEventListener(end, () => clearTimeout(timer))
  newButton.addEventListener('contextmenu', e => e.preventDefault())
}
let repos          // { repos, hidden, recent }, from the last time they were asked for

/**
 * The task and its repo. What is written stays on this device until an agent has it. `failed` is one that did not
 * start: it is put away when the box closes, and its words stay.
 */
function create({ task, repo, failed, listening } = {}) {
  if (composer) return
  const kept = task === undefined ? '' : localStorage.task ?? ''
  const wasOn = !!mic
  let chosen = repo, byHand = !!repo, sending = false
  const input = h('textarea', { rows: 3, 'aria-label': t.task, placeholder: t.task, enterkeyhint: 'enter' }, task ?? localStorage.task ?? '')
  const live = h('p.live', { 'aria-hidden': 'true' })
  const place = h('button.repo', { type: 'button', onclick: () => pick() })
  const ear = h('button.ear', { type: 'button', 'aria-label': t.dictate, onclick: () => { input.blur(); if (!mic) return hark(); finish(); hush() } }, icon('microphone'))
  const go = h('button.go', { type: 'button', onclick: () => submit() })
  const box = h('.box')

  const store = () => {
    const words = [kept, input.value.trim()].filter(Boolean).join('\n\n')
    words ? localStorage.task = words : localStorage.removeItem('task')
  }
  const again = () => failed?.canRetry && input.value.trim() === failed.task && chosen === failed.repo
  const known = () => [...repos?.repos ?? [], ...repos?.hidden ?? []].find(r => r.id === chosen)
  const name = () => known()?.name ?? failed?.where
  const drawFoot = () => {
    place.replaceChildren(icon('git-branch'), h('span', {}, name() ?? t.repo), icon('caret-down'))
    place.setAttribute('aria-label', [t.repo, name()].filter(Boolean).join(': '))
    go.textContent = again() ? t.retry : t.create
  }
  const drawEar = () => {
    ear.setAttribute('aria-pressed', String(!!mic))
    ear.replaceChildren(icon(mic ? 'waveform' : 'microphone'))
    live.textContent = (phrase?.box === composer && phrase.text) || composer.tail || ''
  }
  const close = () => {
    if (failed) { store(); undoLaunch(failed.id).catch(() => {}) }
    leave()
  }
  const leave = () => {
    composer.remove()
    composer = undefined
    if (!mic !== !wasOn) wasOn ? hark() : hush()
    shown = ''
    draw()
  }
  async function submit() {
    if (sending) return
    sending = go.disabled = true
    try {
      // The last words may still be on their way.
      finish()
      await turn
      const task = input.value.trim()
      if (!composer || !task || !chosen) {
        sending = go.disabled = false
        return !composer ? undefined : task ? pick() : input.focus()
      }
      const made = again() ? await retryLaunch(failed.id) : await launch(chosen, task)
      if (failed && made.id !== failed.id) undoLaunch(failed.id).catch(() => {})
      kept ? localStorage.task = kept : localStorage.removeItem('task')
      leave()
      const step = { launch: made.id, until: Date.now() + deck.undoSeconds * 1000 }
      taken.push(step)
      toast(t.creating, () => back(step))
      refresh()
    } catch (error) {
      sending = go.disabled = false
      toast(error instanceof ApiError ? t.failed : t.offline)
    }
  }
  const write = () => {
    box.replaceChildren(
      h('.head', {}, icon('plus'), h('span', {}, t.newAgent), h('button.x', { onclick: close, 'aria-label': t.close }, icon('x'))),
      ...(failed ? [h('.error', { role: 'alert' }, icon('warning'), h('span', {}, failed.unsure ? t.maybe : t.notStarted(failed.error)))] : []),
      input, live, h('.foot', {}, place, deck.voice ? ear : '', go))
    drawFoot()
  }
  function pick() {
    const list = h('.repos')
    const search = h('input', { type: 'search', placeholder: t.search, 'aria-label': t.search, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })
    const plain = text => text.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
    const row = r => h('button', { type: 'button', 'aria-pressed': String(r.id === chosen), onclick: () => { chosen = r.id; byHand = true; write(); place.focus() } },
      h('span', {}, r.name), r.id === chosen && icon('check'))
    const fill = () => {
      if (!repos) return list.replaceChildren(h('p', {}, '…'))
      const found = (plain(search.value) ? [...repos.repos, ...repos.hidden] : repos.repos).filter(r => plain(r.name).includes(plain(search.value)))
      const recent = search.value ? [] : repos.recent.map(id => repos.repos.find(r => r.id === id))
      list.replaceChildren(
        ...(recent.length ? [h('h2', {}, t.recent), ...recent.map(row), h('h2', {}, t.all)] : []),
        ...found.map(row))
    }
    search.addEventListener('input', fill)
    search.addEventListener('keydown', e => { if (e.key === 'Enter') list.querySelector('button')?.click() })
    box.replaceChildren(
      h('.head', {}, h('label.find', {}, icon('magnifying-glass'), search), h('button.x', { onclick: () => { write(); place.focus() }, 'aria-label': t.close }, icon('x'))),
      list)
    fill()
    if (!repos) load().then(() => { if (list.isConnected) fill() })
    // A finger wants the list, not the keyboard over it.
    if (!matchMedia('(pointer: coarse)').matches) search.focus()
  }
  const load = () => getRepos().then(got => {
    repos = got
    if (!known()) chosen = got.recent[0]
    if (!box.contains(place)) return
    drawFoot()
  }, () => toast(t.offline))

  composer = h('.composer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': t.newAgent }, box)
  composer.addEventListener('keydown', e => {
    if (e.key === 'Escape') box.contains(input) ? close() : write()
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  })
  input.addEventListener('input', () => { if (!failed) store(); drawFoot() })
  composer.task = true
  composer.drawEar = drawEar
  composer.hear = ({ text, repo: named }) => {
    composer.tail = ''
    input.value = `${input.value} ${text}`.trim()
    if (!failed) store()
    if (named && !byHand && named !== chosen) {
      chosen = named
      place.animate?.([{ boxShadow: 'inset 0 0 0 2px var(--accent)' }, { boxShadow: 'inset 0 0 0 2px transparent' }], { duration: 1600, easing: 'ease-in' })
    }
    drawFoot()
  }
  if (!failed && task !== undefined) store()
  chosen ??= repos?.recent[0]
  write()
  drawEar()
  document.body.append(composer)
  if (listening) { ear.focus(); hark() } else input.focus()
  load()
}

async function undoCreate(id) {
  toast()
  try {
    const { task, repo } = await undoLaunch(id)
    create({ task, repo })
  } catch (error) { toast(error instanceof ApiError ? t.late : t.offline) }
  refresh()
}

const told = new Set()
/** Says that a new agent is running, or opens the box again for one that is not. */
function drawLaunches() {
  if (!deck || busy || composer || toastBox.querySelector('button') || document.querySelector('dialog')) return
  const failed = deck.launches.find(l => l.state === 'failed' && !told.has(l.id + l.releaseAt))
  if (failed) {
    told.add(failed.id + failed.releaseAt)
    return create({ task: failed.task, repo: failed.repo, failed })
  }
  const on = deck.launches.find(l => l.state === 'on' && !told.has(l.id))
  if (!on) return
  told.add(on.id)
  toast(h('span.running', {}, icon('check'), h('b', {}, on.branch.split('/').pop() || on.where), ` ${t.running}`))
}

// Auto voice: always listening while the deck is on screen

const voiceButton = h('button.pill.voice', { 'aria-pressed': 'false', 'aria-label': t.voice, onclick: () => { wanted(!mic); mic ? hush() : hark() } }, icon('waveform'), h('span', {}, t.voice))
let mic            // closes the microphone; undefined when it is off
let phrase         // what is being said now: { card, text }
let turn = Promise.resolve()
let lock, unlock   // keeps the screen on, until nobody has spoken for a while

const wanted = on => on === undefined ? localStorage.voice === 'on' : on ? localStorage.voice = 'on' : localStorage.removeItem('voice')
const draftNow = () => (draft?.id === current ? draft.text : '')

function drawSaid() {
  voiceButton.setAttribute('aria-pressed', String(!!mic))
  composer?.drawEar?.()
  const el = stage.querySelector('.lane[data-other]')
  if (!el) return fitCard()
  const live = phrase?.card?.id === current ? phrase.text : ''
  const text = live || draftNow()
  el.classList.toggle('said', !!text)
  el.querySelector('.label').textContent = text || t.other
  el.querySelector('.knob').replaceChildren(icon(mic || text ? 'microphone' : 'pencil-simple'))
  fitCard()
}

async function hark() {
  if (mic) return
  let close
  let gone = false
  mic = () => { gone = true; close?.() }
  const mine = mic
  drawSaid()
  try {
    close = await listen(onSound, () => { hush(); if (!document.hidden) hark() })
    if (gone) close()
    else stayAwake()
  } catch {
    if (mic === mine) { wanted(false); hush(); toast(t.noMic) }
  }
}

function hush() {
  mic?.()
  mic = phrase = undefined
  document.documentElement.style.removeProperty('--level')
  clearTimeout(unlock)
  lock?.then(l => l?.release())
  lock = undefined
  drawSaid()
}

function stayAwake() {
  lock ??= navigator.wakeLock?.request('screen').catch(() => {})
  clearTimeout(unlock)
  unlock = setTimeout(() => { lock?.then(l => l?.release()); lock = undefined }, 300_000)
}

function onSound(event, phrases) {
  document.documentElement.style.setProperty('--level', Math.min(1, phrases.level * 8).toFixed(2))
  if (event === 'start') {
    phrase = { card: composer?.task ? undefined : cardNow(), box: composer?.task && composer, sound: phrases, text: '', asked: Date.now() }
    stayAwake()
  } else if (event === 'end') {
    finish()
  } else if (phrase && !phrase.waiting && Date.now() - phrase.asked > 700) {
    // The words so far, to show them while they are said.
    const said = phrase
    said.waiting = true
    transcribe(phrases.pcm, said.card?.id, 'partial').then(({ text }) => { said.text = text }, () => {}).finally(() => {
      said.waiting = false
      said.asked = Date.now()
      if (said === phrase) drawSaid()
    })
  }
}

/** The phrase is over: its words go where it began. */
function finish() {
  if (!phrase) return
  const { sound, card, box, text } = phrase
  phrase = undefined
  if (box) box.tail = text
  // A task is only written down, so the words that were on screen will do when the last answer does not come.
  const words = transcribe(sound.pcm, card?.id, box ? 'task' : '').catch(error => { if (box && text) return { text }; throw error })
  words.catch(() => {})
  // One after another: "send it" must not overtake the words it sends.
  turn = turn.then(() => words).then(heard => (box || composer?.task ? box === composer && composer.hear(heard) : obey(heard, card)), () => toast(t.deaf)).finally(drawSaid)
}

/** Does what a phrase says. It belongs to the card that was on screen when it began. */
async function obey(heard, card) {
  while (busy) await new Promise(resolve => setTimeout(resolve, 50))
  if (heard.do === 'nothing') return
  if (composer) return composer.hear(heard)
  if (heard.do === 'back') return back()
  if (!card || JSON.stringify(cardNow()?.options) !== JSON.stringify(card.options) || current !== card.id) return
  document.querySelector('dialog')?.close()
  const own = stage.querySelector('.lane[data-other]')
  if (heard.do === 'later') return later()
  if (heard.do === 'clear') draft = undefined
  if (!own) return
  if (heard.do === 'send' && draftNow()) return push(own)
  if (heard.do === 'ask' && card.canAsk) return ask(heard.text)
  if (heard.do === 'reply') { own.classList.add('sent'); return answer(card, { text: heard.text }, heard.text) }
  if (heard.do === 'answer') {
    own.classList.add('said')
    own.querySelector('.label').textContent = heard.text
    return push(stage.querySelector(`.lane[data-option="${heard.option}"]`))
  }
  if (heard.do !== 'draft' && heard.do !== 'ask') return
  // A pause to think does not start again.
  const more = draftNow() && Date.now() - draft.at < 8000
  draft = { id: card.id, text: more ? `${draft.text} ${heard.text}` : heard.text, at: Date.now() }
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

// Phones with the app

const phoneButton = h('button.pill.phone', { onclick: openPhones, 'aria-label': t.phones }, icon('device-mobile'))

/** A code that works once and for a few minutes, and the phones that are in. */
function openPhones() {
  const code = h('.offer'), list = h('ul.devices')
  const sheet = h('dialog.sheet', { 'aria-label': t.phones },
    h('button.x', { onclick: () => sheet.close(), 'aria-label': t.close }, icon('x')),
    h('.scroll', {}, h('h1', {}, t.phones), code, list))
  let known, until = 0
  const wrong = error => code.replaceChildren(h('p.error', {}, icon('warning'), error.status === 403 ? t.forbidden : t.offline), again())
  const again = () => h('button.fresh', { onclick: offer }, t.fresh)
  async function offer() {
    try {
      const { url, ...drawn } = await offerDevice()
      until = drawn.until
      const copy = h('button', { onclick: () => navigator.clipboard.writeText(url).then(() => { copy.lastChild.textContent = t.copied }, () => {}) }, icon('copy'), h('span', {}, t.copy))
      code.replaceChildren(qr(drawn, t.qr), h('.address', {}, h('code', {}, url), copy))
    } catch (error) { wrong(error) }
  }
  async function look() {
    if (until && Date.now() > until) { until = 0; code.replaceChildren(again()) }
    const devices = await getDevices().catch(() => null)
    if (!devices) return
    const fresh = known && devices.find(d => !known.has(d.id))
    known = new Set(devices.map(d => d.id))
    if (fresh) { until = 0; code.replaceChildren(h('.in', { role: 'status' }, icon('check'), t.connected), again()) }
    list.replaceChildren(...devices.map(d => h('li', {}, icon('device-mobile'), h('span', {}, d.name, h('small', {}, age(d.since))),
      h('button', { onclick: () => removeDevice(d.id).then(look, () => toast(t.failed)) }, t.remove))))
  }
  const timer = setInterval(look, 2000)
  sheet.addEventListener('close', () => { clearInterval(timer); sheet.remove() })
  document.body.append(sheet)
  sheet.showModal()
  offer()
  look()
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
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return hush()
  refresh()
  if (wanted()) hark()
})
refresh()
// Only where the browser will not ask again: a question on every visit would be worse than a tap.
if (wanted()) navigator.permissions?.query({ name: 'microphone' }).then(p => { if (p.state === 'granted') hark() }, () => {})
