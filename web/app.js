import { act, ApiError, cancelClone, cloneRepo, findProject, getClone, getDeck, getDetail, getDevices, getNow, getPrograms, getRepos, getSaid, launch, offerDevice, removeDevice, retryLaunch, signOut, transcribe, undoLaunch } from './api.js'
import { attachments, wordsOf } from './attach.js'
import { h, icon, prose, qr } from './dom.js'
import { listen } from './ear.js'
import { swipes } from './gestures.js'
import { host } from './host.js'
import { age, lang, long, percent, t } from './strings.js'

const stage = document.getElementById('stage')
const top = document.getElementById('top')
const toastBox = document.getElementById('toast')
document.documentElement.lang = lang

export let deck
export let trouble = ''
export let current        // id of the card on screen: it stays put while the queue moves behind it
let shown = ''     // what is drawn, to skip drawing it again
export let taken = []     // actions that can be taken back, oldest first
export let busy = false   // an action is on its way
export let composer
let draft          // words that were heard and wait to be sent: { id, text, at }
const details = new Map()

// Data

let lost = false   // the last look did not arrive

export async function refresh(after) {
  try {
    const fresh = await getDeck(after)
    lost = false
    // An action brought a newer one meanwhile.
    if (after && (busy || deck?.tag !== after)) return
    deck = fresh ?? deck
    trouble = deck.error && t.agents
  } catch (error) {
    lost = true
    if (error.status === 401 && !host.feed) return location.reload()
    trouble = error.status === 403 || error.status === 401 ? t.forbidden : t.offline
  }
  draw()
  drawLaunches()
  host.feed?.drawn()
}

const cardNow = () => deck?.cards.find(c => c.id === current)
/** The card that the lanes on screen answer: that one, or the one of the option that is looked at. */
const facing = () => deck?.cards.find(c => c.id === (host.feed?.choice(current)?.card.id ?? current))

function detail(card) {
  // What keeps a workspace from closing changes without the card.
  if (card.id.startsWith('finished')) return getDetail(card.id)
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

export function draw() {
  const waiting = deck ? deck.working + deck.launches.filter(l => l.state === 'held' || l.state === 'starting').length : 0
  top.replaceChildren(
    deck ? h('button.pill.count', { onclick: openNow }, icon('cards-three', t.cards), String(deck.cards.length),
      waiting > 0 && h('span.asked', {}, icon('hourglass-medium', t.atWork), String(waiting))) : '',
    trouble ? h('.pill.trouble', { role: 'status' }, icon('warning'), trouble) : '',
    deck?.canCreate ? newButton : '',
    deck?.voice ? voiceButton : '',
    deck ? phoneButton : '',
  )
  if (!deck || busy || composer || stage.querySelector('.drag')) return
  if (host.feed) current = host.feed.turn(deck, current)
  else if (!cardNow()) current = deck.cards[0]?.id
  const card = cardNow(), post = host.feed?.post(current)
  const key = JSON.stringify([post && facing()?.id, post ?? card ?? [deck.done, deck.later, deck.kept], card?.steps && progress(card)])
  if (key === shown) return
  shown = key
  host.feed?.drawn()
  const el = post ? host.feed.draw(post) : card ? drawCard(card) : drawEnd()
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
  el.classList.remove('tight', 'tighter', 'long')
  // What has to be chosen among several is never cut: it scrolls.
  for (const level of cardNow()?.steps ? ['tight', 'long'] : ['tight', 'tighter']) if (body.offsetTop + body.offsetHeight > el.offsetHeight) el.classList.add(level)
}

const meta = (name, text, cls = '') => text && h(`span${cls}`, {}, icon(name), h('span', {}, text))

/** Back to what was before, which in a feed can be something that asks nothing. */
const before = () => (host.feed ? host.feed.back() : back())

function drawCard(card) {
  const media = h('.media', { role: 'button', tabindex: 0, 'aria-label': t.details })
  const el = h('article.card', {},
    media,
    h('.body', {},
      card.left?.length && h('.half', {}, icon('hourglass-medium'), t.unfinished),
      card.title && h('.who', {}, card.title),
      !card.finished && h('.meta', {},
        meta('git-branch', [card.repo, card.branch].filter(Boolean).join('/'), '.mono'),
        meta('timer', age(card.since)),
        meta('lock-simple', card.blocks && t.blocks(card.blocks))),
      !card.steps && h('h1', {}, card.question),
      card.left?.length && h('ul.left', {}, card.left.map(x => h('li', {}, x))),
      card.steps ? '' : card.thread.length ? drawReply(card.thread.at(-1)) : !card.left?.length && h('p', {}, card.why),
      card.error && h('.error', {}, icon('warning'), t[card.error]),
      card.steps ? drawStep(card) : card.picker
        ? h('.screen', {}, icon('arrow-square-out'), t.screen)
        : h('.lanes', {},
          card.options.map((option, i) => lane(option.label, { option: i, risky: option.risky, star: i === card.recommended, ask: card.canAsk, sub: option.sub, picture: host.feed?.small(card, option.label) })),
          !card.finished && lane(t.other, { other: true, ask: card.canAsk })),
      card.finished && card.kept > 0 && h('button.kept', { onclick: e => { if (!e.detail) openDetail() } }, icon('lock-simple'), h('span', {}, t.kept(card.kept)), icon('caret-down')),
    ),
    h('.hint.up', {}, icon('clock'), t.later),
    h('.hint.down', {}, icon('arrow-u-up-left'), t.back),
    h('nav.keys', {},
      h('button.later', { onclick: later }, t.later),
      card.canAsk && h('button.ask', { onclick: () => compose('ask') }, t.ask),
      h('button.back', { onclick: before }, t.back)),
  )
  // Few enough workspaces have all of them in the lanes already.
  if (host.feed) host.feed.fill(media, card, detail(card))
  else if (!card.finished || card.finished > 3) detail(card).then(d => drawMedia(media, d), () => {})
  media.addEventListener('keydown', e => { if (e.key === 'Enter') openDetail() })
  el.addEventListener('click', e => {
    // Only the keyboard gets here with no detail: a finger has to push.
    if (e.detail) return
    const target = e.target.closest('.lane')
    if (target) push(target)
    else if (e.target.closest('.earlier')) turnTo(card, -1)
  })
  swipes(el, {
    lane: push,
    ask: target => 'other' in target.dataset && draftNow() ? ask(draftNow()) : compose('ask', target.dataset.option),
    up: later,
    down: () => (card.steps && progress(card).at ? turnTo(card, -1) : before()),
    tap: (target, laneEl) => {
      if (target.closest('.earlier')) return turnTo(card, -1)
      if (laneEl && 'tick' in laneEl.dataset) return push(laneEl)
      if (laneEl) return 'other' in laneEl.dataset ? compose('answer', undefined, draftNow()) : nudge(laneEl)
      if (!target.closest('nav') && !host.feed?.tap(target)) openDetail()
    },
  })
  return el
}

// Several questions at once

/** Answers not sent yet, by card. They stay on this device, so a card can be left half way. */
const drafts = JSON.parse(localStorage.steps ?? '{}')

/** Where a card is and what was answered so far, as long as it still asks the same. */
function progress(card) {
  const asks = JSON.stringify(card.steps)
  if (drafts[card.id]?.asks !== asks) {
    delete drafts[card.id]
    for (const old of Object.keys(drafts).slice(0, -20)) delete drafts[old]
    drafts[card.id] = { asks, at: 0, replies: card.steps.map(() => ({ options: [], text: '' })) }
  }
  return drafts[card.id]
}
const replyNow = card => { const { at, replies } = progress(card); return replies[at] }

function keep(card) {
  localStorage.steps = JSON.stringify(drafts)
  if (cardNow()?.id !== card.id) return
  const { at } = progress(card), list = stage.querySelector('.choices'), place = list?.dataset.at === String(at) && list.scrollTop
  shown = ''
  draw()
  // Marking one of a list that scrolls must not move it.
  if (place) stage.querySelector('.choices').scrollTop = place
}

function turnTo(card, by) {
  progress(card).at += by
  keep(card)
}

/** What the lane that goes on says. Own words are only kept where there is more to choose. */
function saysOn(card, words) {
  const { at } = progress(card), { options, text } = replyNow(card), { several } = card.steps[at]
  return words && several ? t.save : at === card.steps.length - 1 ? t.send : t.goOn(several ? options.length + (text ? 1 : 0) : 0)
}

function drawStep(card) {
  const { at } = progress(card), step = card.steps[at], { options, text } = replyNow(card), count = options.length + (text ? 1 : 0)
  return [
    card.steps.length > 1 && h('.steps', {},
      h('.bar', { 'aria-hidden': 'true' }, card.steps.map((_, i) => h('i', { class: i < at ? 'done' : i === at ? 'here' : '' }))),
      h('span', {}, t.of(at + 1, card.steps.length)),
      at > 0 && h('button.earlier', {}, icon('arrow-u-up-left'), t.earlier)),
    h('.choices', { 'data-at': at },
      h('h1', {}, step.question),
      h('.lanes', { role: step.several && 'group' },
        step.options.map((option, i) => lane(option.label, { option: i, risky: option.risky, chosen: options.includes(i), tick: step.several, picture: host.feed?.small(card, option.label) })),
        !step.fixed && lane(t.other, { other: true }))),
    step.several && h('.lanes.next', {}, lane(saysOn(card), { next: true, risky: options.some(i => step.options[i].risky), off: !count })),
  ]
}

function pushStep(card, el) {
  const { at, replies } = progress(card), step = card.steps[at], reply = replies[at]
  if ('tick' in el.dataset) {
    const option = Number(el.dataset.option)
    reply.options = reply.options.includes(option) ? reply.options.filter(o => o !== option) : [...reply.options, option]
    return keep(card)
  }
  if (el.disabled) return
  if ('other' in el.dataset) {
    if (!reply.text || step.several) return compose('answer', undefined, reply.text)
    reply.options = []
  } else if (!step.several) {
    reply.options = [Number(el.dataset.option)]
    reply.text = ''
    reply.files = undefined
  }
  if (at < replies.length - 1) return turnTo(card, 1)
  localStorage.steps = JSON.stringify(drafts)
  el.classList.add('sent')
  const said = replies.map((r, i) => [...r.options.toSorted((a, b) => a - b).map(o => card.steps[i].options[o].label), r.text].filter(Boolean).join(', ')).join(' · ')
  answer(card, { replies }, said)
}

/** Own words for the question on screen, or for the one they were said for. Where only one answer goes, they take the place of the option. */
function write(card, text, at = progress(card).at, files) {
  const now = progress(card), reply = now.replies[at], step = card.steps[at]
  // Said for a question that has its answer already.
  if (step.fixed || (at !== now.at && !step.several)) return
  reply.text = text
  reply.files = files ?? (text ? reply.files : undefined)
  if (!step.several && text) reply.options = []
  keep(card)
}

const drawReply = ({ q, a }) => h('.reply', {}, h('small', {}, q), h('b', {}, a ?? ''))

export function lane(label, { option, risky, star, other, ask, tick, chosen, next, off, sub, picture } = {}) {
  return h(`button.lane${chosen ? '.chosen' : ''}`, {
    type: 'button', 'data-option': option, 'data-risky': risky, 'data-other': other, 'data-ask': ask, 'data-tick': tick, 'data-next': next, disabled: off,
    ...(tick && { role: 'checkbox', 'aria-checked': String(!!chosen) }),
  },
    h('span.fill'),
    h('span.knob', {}, tick ? chosen && icon('check') : icon(other ? 'pencil-simple' : 'caret-double-right')),
    h('span.label', {}, label, sub && h('small', {}, sub)),
    risky && icon('warning', t.risky),
    chosen && !tick && h('span.star', {}, icon('check', t.chosen)),
    star && h('span.star', {}, icon('star-fill', t.recommended)),
    picture,
    ask && h('span.side', {}, icon('chat-circle-dots-fill')))
}

function nudge(el) {
  el.animate([{ transform: 'none' }, { transform: 'translateX(14px)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' })
}

const CHECKS = { ok: 'check', failed: 'x', pending: 'hourglass-medium' }

function drawPull(pull, all) {
  const checks = all ? pull.checks : pull.checks.slice(0, 3)
  return [
    h(all && pull.url ? 'a.pr' : '.pr', all && pull.url ? { href: pull.url, target: '_blank', rel: 'noreferrer' } : {},
      icon('git-pull-request'), h('b', {}, `#${pull.number}`), h('span', {}, pull.title), all && pull.url && icon('arrow-square-out')),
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
      deck.kept > 0 && h('li.later', {}, h('button', { onclick: () => openDetail({ id: 'finished', thread: [] }) }, icon('lock-simple'), h('span', {}, t.kept(deck.kept)))),
      deck.done.map(c => h('li', {}, icon('check'), h('span', {}, c.answer, c.title && h('small', {}, c.title))))),
    deck.signOut && h('button.out', { onclick: () => signOut().then(() => location.reload(), () => toast(t.offline)) }, t.signOut),
  )
  swipes(el, { lane() {}, ask() {}, up() {}, down: before, tap() {} })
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
    el?.classList.add('gone')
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
  let step
  // The step is there before the next card is, to go back from it at once.
  const ok = await perform(async () => {
    await act(card.id, 'answer', choice)
    host.feed?.left(card.id)
    taken.push(step = { id: card.id, action: 'undo', until: Date.now() + deck.undoSeconds * 1000 })
  }, 'translateX(100%)')
  if (ok) toast(label, () => back(step))
  return ok
}

export function push(el) {
  const card = facing()
  if (!card || busy) return
  if (card.steps) return pushStep(card, el)
  const own = 'other' in el.dataset
  if (own && !draftNow()) return compose('answer')
  el.classList.add('sent')
  if (own) return answer(card, { text: draft.text }, draft.text)
  const option = Number(el.dataset.option)
  answer(card, { option }, card.options[option].label)
}

export async function later() {
  const card = cardNow()
  if (!card) return
  await perform(async () => {
    await act(card.id, 'later')
    taken.push({ id: card.id, action: 'back', until: Infinity })
  }, 'translateY(-100%)')
}

const ask = (text, option, files) => perform(async () => {
  const { id } = facing()
  await act(id, 'ask', { text, option, files })
  host.feed?.left(id)
}, 'translateX(-100%)')

/** Takes back one step, or the newest one that still can be. Repeat to go further back. */
export async function back(step) {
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

export function show(id) {
  current = id
  shown = ''
  draw()
}

let toastTimer
function toast(text, undo) {
  clearTimeout(toastTimer)
  toastBox.replaceChildren(...(text ? [h('.toast', {}, h('span', {}, text), undo && h('button', { onclick: undo }, t.undo))] : []))
  if (!text) return
  // It is at the top of the screen: there is no room for a longer swipe.
  swipes(toastBox.firstElementChild, { lane() {}, ask() {}, up: () => toast(), down() {}, tap() {}, away: 20 })
  toastTimer = setTimeout(() => toastBox.replaceChildren(), undo ? deck.undoSeconds * 1000 : 3000)
}

// Your own words

export function compose(mode, option, text = '', given) {
  const card = facing()
  if (!card || composer) return
  const about = option === undefined ? undefined : card.options[option]?.label
  const input = h('textarea', { rows: 3, 'aria-label': mode === 'ask' ? t.ask : t.other, enterkeyhint: 'enter' }, text)
  const send = lane(card.steps ? saysOn(card, true) : t.send)
  const files = attachments(deck.attachMB, given ?? (card.steps && replyNow(card).files))
  // Where the page can go away at any moment, what is half written is kept.
  const store = () => host.feed?.wrote({ id: card.id, mode, option, text: input.value, files: files.sent })
  files.changed = store
  input.addEventListener('input', store)
  let waiting = false
  const close = () => { host.feed?.wrote(); composer?.remove(); composer = undefined; shown = ''; draw() }
  const submit = async () => {
    if (waiting) return
    waiting = true
    send.classList.add('sent')
    const mine = composer, given = await files.ready()
    waiting = false
    send.classList.remove('sent')
    if (!given || composer !== mine) return
    const text = wordsOf(input.value.trim(), given)
    if (card.steps) {
      write(card, text, undefined, given)
      close()
      const own = stage.querySelector('.lane[data-other]')
      return text && !card.steps[progress(card).at].several && own ? pushStep(card, own) : undefined
    }
    if (!text) return input.focus()
    input.blur()
    send.classList.add('sent')
    const done = mode === 'ask'
      ? await ask(text, about === undefined ? undefined : Number(option), given)
      : await answer(card, { text, files: given }, text)
    if (done) close()
    else send.classList.remove('sent')
  }
  composer = h('.composer', { role: 'dialog', tabindex: -1, 'aria-modal': 'true', 'aria-label': mode === 'ask' ? t.ask : t.other },
    h('.box', {},
      h('.head', {}, icon(mode === 'ask' ? 'chat-circle-dots' : 'pencil-simple'), h('span', {}, about ?? (card.steps ? card.steps[progress(card).at].question : card.question)),
        h('button.x', { onclick: close, 'aria-label': t.close }, icon('x'))),
      input, files.row, deck.attachMB ? h('.foot', {}, files.button, send) : send))
  composer.files = files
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
  store()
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
let repos          // { repos, hidden, recent, folders, clones }, from the last time they were asked for
let programs       // { programs, chosen }, the same
let waitingFiles   // the ones of the task that is not sent yet: they go on arriving with the box closed

/**
 * The task and its repo. What is written stays on this device until an agent has it. `failed` is one that did not
 * start: it is put away when the box closes, and its words stay.
 */
const plain = text => text.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
/** Anything that can only be the address of a repo. The server reads it. */
const addressed = text => /^[^\s~/]\S*[:/]/.test(text.trim())
const choiceOf = ({ program, model, effort }) => ({ program, model, effort })

export function create({ task, was, failed, listening } = {}) {
  if (composer) return
  const kept = task === undefined ? '' : localStorage.task ?? '', saved = JSON.parse(localStorage.taskFiles ?? '[]'), keptFiles = task === undefined ? [] : saved
  const wasOn = !!mic
  // A place that is not in the lists yet, and the model it had, come back with it.
  let chosen = was?.repo, byHand = !!was, sending = false, extra = was && { id: was.repo, name: was.where }
  let want = was?.program ? choiceOf(was) : undefined
  // The repo on its way, which is chosen once it is here, and the address of one that did not come.
  let cloning, address, picks = 0
  const input = h('textarea', { rows: 3, 'aria-label': t.task, placeholder: t.task, enterkeyhint: 'enter' }, task ?? localStorage.task ?? '')
  const live = h('p.live', { 'aria-hidden': 'true' })
  const place = h('button.repo', { type: 'button', onclick: () => pick() })
  const halt = h('button.x.halt', { type: 'button', 'aria-label': t.cancel, onclick: () => { cancelClone(cloning.id).catch(() => {}); cloning = undefined; drawFoot(); place.focus() } }, icon('x'))
  const notice = h('.error', { role: 'alert', hidden: true }, icon('warning'), h('span'))
  const brain = h('button.repo', { type: 'button', onclick: () => pickModel() })
  const effort = h('select', { 'aria-label': t.effort, onchange: () => { want = { ...want, effort: effort.value || undefined }; drawFoot() } })
  const strength = h('span'), force = h('label.repo.effort', {}, icon('gauge'), strength, icon('caret-down'), effort)
  const ear = h('button.ear', { type: 'button', 'aria-label': t.dictate, onclick: () => { input.blur(); if (!mic) return hark(); finish(); hush() } }, icon('microphone'))
  const go = h('button.go', { type: 'button', onclick: () => submit() })
  const box = h('.box')
  const files = task === undefined ? waitingFiles ?? attachments(deck.attachMB, saved) : attachments(deck.attachMB, was?.files)
  waitingFiles = task === undefined ? files : undefined
  files.changed = () => {
    if (composer?.files === files) { if (!failed) store(); return drawFoot() }
    // The box was closed before this one was there. The words may be others by now.
    if (waitingFiles === files) storeFiles(files.sent)
  }

  const store = () => {
    const words = [kept, input.value.trim()].filter(Boolean).join('\n\n')
    words ? localStorage.task = words : localStorage.removeItem('task')
    storeFiles([...keptFiles, ...files.sent])
  }
  const storeFiles = all => { all.length ? localStorage.taskFiles = JSON.stringify(all) : localStorage.removeItem('taskFiles') }
  const again = () => failed?.canRetry && input.value.trim() === failed.task && chosen === failed.repo && JSON.stringify(want ?? {}) === JSON.stringify(choiceOf(failed)) && JSON.stringify(files.sent) === JSON.stringify(failed.files ?? [])
  const known = () => [...repos?.repos ?? [], ...repos?.hidden ?? [], ...repos?.folders ?? [], ...extra ? [extra] : []].find(r => r.id === chosen)
  const name = () => known()?.name
  const program = () => programs?.programs.find(p => p.id === want?.program)
  const model = () => program()?.models.find(m => m.id === want?.model)
  const strong = value => t.efforts[value] ?? value
  const drawFoot = () => {
    place.replaceChildren(...cloning ? [h('span', {}, cloning.name)]
      : [icon(chosen?.startsWith('new:') ? 'folder-plus' : 'git-branch'), h('span', {}, name() ?? t.repo), icon('caret-down')])
    place.setAttribute('aria-label', cloning ? `${t.cloning(cloning.name)}, ${percent(cloning.percent)}` : [t.repo, name()].filter(Boolean).join(': '))
    place.style.setProperty('--done', `${cloning?.percent ?? 0}%`)
    place.classList.toggle('coming', !!cloning)
    halt.hidden = !cloning
    go.disabled = sending || !!cloning
    go.textContent = again() ? t.retry : t.create
    const efforts = model()?.efforts ?? []
    brain.hidden = !program()
    force.hidden = !efforts.length
    if (!program()) return
    brain.replaceChildren(icon('sparkle'), h('span', {}, model()?.name ?? program().name), icon('caret-down'))
    brain.setAttribute('aria-label', `${t.model}: ${[program().name, model()?.name].filter(Boolean).join(', ')}`)
    effort.replaceChildren(...['', ...efforts].map(value => h('option', { value }, value ? strong(value) : t.usual)))
    effort.value = want.effort ?? ''
    strength.textContent = want.effort ? strong(want.effort) : t.effort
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
    if (sending || cloning) return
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
      const mine = composer, given = await files.ready()
      if (composer !== mine) return
      if (!given) return sending = go.disabled = false
      const made = again() ? await retryLaunch(failed.id) : await launch(chosen, task, want, given)
      if (failed && made.id !== failed.id) undoLaunch(failed.id).catch(() => {})
      kept ? localStorage.task = kept : localStorage.removeItem('task')
      storeFiles(keptFiles)
      waitingFiles = undefined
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
      notice, input, live, files.row, h('.foot.how', {}, brain, force, deck.attachMB ? files.button : ''), h('.foot', {}, place, halt, deck.voice ? ear : '', go))
    drawFoot()
  }
  function pick() {
    const list = h('.repos')
    const search = h('input', { type: 'search', placeholder: t.search, 'aria-label': t.search, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: address })
    const row = r => h('button', { type: 'button', 'aria-pressed': String(r.id === chosen), onclick: () => settle(r) },
      h('span', {}, r.name), r.id === chosen && icon('check'))
    const fill = () => {
      if (!repos) return list.replaceChildren(h('p', {}, '…'))
      const like = list => list.filter(r => plain(r.name).includes(plain(search.value)))
      const found = like(plain(search.value) ? [...repos.repos, ...repos.hidden] : repos.repos), folders = like(repos.folders ?? [])
      const recent = search.value ? [] : repos.recent.map(id => repos.repos.find(r => r.id === id))
      list.replaceChildren(
        ...(repos.clones && addressed(search.value) ? [cloner(search)]
          : repos.folders ? [h('button.fresh', { type: 'button', onclick: () => nameProject(search.value) }, icon('folder-plus'), h('span', {}, t.newProject))] : []),
        ...(recent.length ? [h('h2', {}, t.recent), ...recent.map(row), h('h2', {}, t.all)] : []),
        ...found.map(row),
        ...(folders.length ? [h('h2', {}, t.folders), ...folders.map(row)] : []))
    }
    search.addEventListener('input', fill)
    search.addEventListener('keydown', e => { if (e.key === 'Enter') (list.querySelector('button:not(.fresh)') ?? list.querySelector('button'))?.click() })
    box.replaceChildren(finder(search, place), list)
    fill()
    if (!repos) load().then(() => { if (list.isConnected) fill() })
    // A finger wants the list, not the keyboard over it.
    if (!matchMedia('(pointer: coarse)').matches) search.focus()
  }
  const cloner = search => {
    const said = h('small', { role: 'status' })
    const button = h('button.fresh', { type: 'button', onclick: async () => {
      button.disabled = true
      said.textContent = await bring(search.value, button) ?? ''
      button.disabled = false
    } }, icon('download-simple'), h('span', {}, t.clone, said))
    return button
  }
  /** Back to the task while the repo comes, or the reason why it cannot. `from` is what asked, and is gone when somebody left it. */
  async function bring(url, from) {
    const before = picks, got = await cloneRepo(url).catch(() => {})
    // Another one was chosen meanwhile: this one only goes to the list.
    if (picks !== before) return
    if (!from.isConnected) return void (got?.id && follow(got))
    if (!got) return t.offline
    if (got.state === 'failed') return t.notCloned[got.error](got)
    if (got.state === 'done') return settle({ id: got.repo, name: got.name })
    write()
    follow(got)
    place.focus()
  }
  async function follow(clone) {
    cloning = clone
    address = undefined
    notice.hidden = true
    if (box.contains(place)) drawFoot()
    while (cloning?.id === clone.id && box.isConnected) {
      await new Promise(done => setTimeout(done, 700))
      // Without a connection it is asked again: the server goes on.
      const now = await getClone(clone.id).catch(error => (error.status === 404 ? { state: 'gone' } : cloning))
      if (cloning?.id !== clone.id || !box.isConnected) return
      cloning = now.state === 'running' ? now : undefined
      if (now.state === 'done') {
        extra = { id: chosen = now.repo, name: now.name }
        byHand = true
        load()
      }
      if (now.state === 'failed') tell(now)
      if (box.contains(place)) drawFoot()
    }
  }
  /** Said once: then it is put away, and its address waits in the search. */
  function tell(clone) {
    address = clone.url
    notice.lastChild.textContent = t.notCloned[clone.error](clone)
    notice.hidden = false
    cancelClone(clone.id).catch(() => {})
  }
  const finder = (search, from) =>
    h('.head', {}, h('label.find', {}, icon('magnifying-glass'), search), h('button.x', { onclick: () => { write(); from.focus() }, 'aria-label': t.close }, icon('x')))
  const settle = r => {
    picks++
    cloning = address = undefined
    notice.hidden = true
    chosen = r.id
    extra = r
    byHand = true
    write()
    place.focus()
  }

  function nameProject(written) {
    const input = h('input', { value: written, 'aria-label': t.nameOrPath, placeholder: t.nameOrPath, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' })
    const said = h('p', { role: 'status' }), use = h('button.go', {}, t.goAhead)
    let there
    input.addEventListener('input', () => { there = undefined; said.textContent = ''; use.textContent = t.goAhead })
    box.replaceChildren(h('.head', {}, icon('folder-plus'), h('span', {}, t.newProject), h('button.x', { onclick: () => pick(), 'aria-label': t.close }, icon('x'))),
      h('form.project', { onsubmit: async e => {
        e.preventDefault()
        if (there) return settle(there)
        if (!input.value.trim()) return input.focus()
        use.disabled = true
        if (repos.clones && addressed(input.value)) {
          said.textContent = await bring(input.value, said) ?? ''
          return use.disabled = false
        }
        const found = await findProject(input.value).catch(() => {})
        use.disabled = false
        if (!input.isConnected) return
        if (found?.state === 'new') return settle(found)
        if (!found) return said.textContent = t.offline
        if (found.id) { there = found; use.textContent = t.use }
        said.textContent = found.id ? t.there(found.name) : found.state === 'taken' ? t.taken(found.name) : t[found.state]
      } }, h('.find', {}, input), said, use))
    input.focus()
  }

  function pickModel() {
    let at = program()
    const list = h('.repos'), tabs = h('.tabs', { role: 'group' })
    const search = h('input', { type: 'search', placeholder: t.search, 'aria-label': t.search, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })
    const row = (p, m, small) => {
      const on = want.program === p.id && want.model === m?.id
      return h('button', { type: 'button', 'aria-pressed': String(on), onclick: () => {
        // With the effort that it had the last time.
        want = { program: p.id, model: m?.id, effort: programs.chosen.find(c => c.program === p.id && c.model === m?.id)?.effort }
        write()
        brain.focus()
      } }, h('span', {}, m?.name ?? t.usual, small && h('small', {}, p.name)), on && icon('check'))
    }
    const fill = () => {
      const words = search.value.split(/\s+/).map(plain).filter(Boolean)
      tabs.hidden = !!words.length
      tabs.replaceChildren(...programs.programs.map(p => h('button', { type: 'button', 'aria-pressed': String(p === at), onclick: () => { at = p; fill(); list.scrollTop = 0; tabs.querySelector('[aria-pressed=true]').focus() } }, p.name)))
      if (words.length) {
        const found = programs.programs.flatMap(p => p.models.filter(m => words.every(w => plain(`${p.name} ${m.name}`).includes(w))).map(m => row(p, m, true)))
        return list.replaceChildren(...(found.length ? found : [h('p', {}, t.none)]))
      }
      const now = at.models.filter(m => !m.old), old = at.models.filter(m => m.old)
      const recent = programs.chosen.filter(c => c.program === at.id).map(c => at.models.find(m => m.id === c.model)).filter(Boolean).slice(0, 4)
      list.replaceChildren(
        ...(at.needsModel ? [] : [row(at)]),
        ...(recent.length && at.models.length > 8 ? [h('h2', {}, t.recent), ...recent.map(m => row(at, m)), h('h2', {}, t.all)] : []),
        ...now.map(m => row(at, m)),
        ...(old.length ? [h('h2', {}, t.older), ...old.map(m => row(at, m))] : []))
    }
    search.addEventListener('input', fill)
    search.addEventListener('keydown', e => { if (e.key === 'Enter') list.querySelector('button')?.click() })
    box.replaceChildren(finder(search, brain), tabs, list)
    fill()
    tabs.querySelector('[aria-pressed=true]').scrollIntoView({ inline: 'center', block: 'nearest' })
    if (!matchMedia('(pointer: coarse)').matches) search.focus()
  }
  // Without the lists there is still the one that always starts.
  const loadPrograms = () => getPrograms().then(got => {
    programs = got
    if (!program()) want = got.chosen.find(c => got.programs.some(p => p.id === c.program)) ?? (got.programs[0] && { program: got.programs[0].id })
    if (box.contains(place)) drawFoot()
  }, () => {})
  const load = () => getRepos().then(got => {
    repos = got
    if (!known()) chosen = got.recent[0]
    // One that was left on its way when the box was closed.
    const left = !byHand && !cloning && got.clones?.at(-1)
    if (left) left.state === 'running' ? follow(left) : tell(left)
    if (!box.contains(place)) return
    drawFoot()
  }, () => toast(t.offline))

  composer = h('.composer', { role: 'dialog', tabindex: -1, 'aria-modal': 'true', 'aria-label': t.newAgent }, box)
  composer.addEventListener('keydown', e => {
    if (e.key === 'Escape') box.contains(input) ? close() : (write(), input.focus())
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  })
  input.addEventListener('input', () => { if (!failed) store(); drawFoot() })
  composer.task = true
  composer.files = files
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
  want ??= programs?.chosen[0]
  write()
  drawEar()
  document.body.append(composer)
  if (listening) { ear.focus(); hark() } else input.focus()
  load()
  loadPrograms()
}

async function undoCreate(id) {
  toast()
  try {
    const was = await undoLaunch(id)
    create({ task: was.task, was })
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
    return create({ task: failed.task, was: failed, failed })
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
const draftNow = () => (cardNow()?.steps ? replyNow(cardNow()).text : draft?.id === current ? draft.text : '')

function drawSaid() {
  voiceButton.setAttribute('aria-pressed', String(!!mic))
  composer?.drawEar?.()
  const el = stage.querySelector('.lane[data-other]')
  if (!el) return fitCard()
  const live = phrase?.card?.id === current ? phrase.text : ''
  const text = live || draftNow()
  el.classList.toggle('said', !!text)
  el.querySelector('.label').textContent = text || t.other
  el.querySelector('.knob').replaceChildren(icon(mic || (text && !cardNow().steps) ? 'microphone' : 'pencil-simple'))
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
    phrase = { card: composer?.task ? undefined : cardNow(), at: cardNow()?.steps && progress(cardNow()).at, box: composer?.task && composer, sound: phrases, text: '', asked: Date.now() }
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
  const { sound, card, at, box, text } = phrase
  phrase = undefined
  if (box) box.tail = text
  // A task is only written down, so the words that were on screen will do when the last answer does not come.
  const words = transcribe(sound.pcm, card?.id, box ? 'task' : '').catch(error => { if (box && text) return { text }; throw error })
  words.catch(() => {})
  // One after another: "send it" must not overtake the words it sends.
  turn = turn.then(() => words).then(heard => (box || composer?.task ? box === composer && composer.hear(heard) : obey(heard, card, at)), () => toast(t.deaf)).finally(drawSaid)
}

/** Does what a phrase says. It belongs to the card that was on screen when it began. */
async function obey(heard, card, at) {
  while (busy) await new Promise(resolve => setTimeout(resolve, 50))
  if (heard.do === 'nothing') return
  if (composer) return composer.hear(heard)
  if (heard.do === 'back') return back()
  if (!card || JSON.stringify(cardNow()?.options) !== JSON.stringify(card.options) || current !== card.id) return
  document.querySelector('dialog')?.close()
  const own = stage.querySelector('.lane[data-other]')
  if (heard.do === 'later') return later()
  // Aloud, only own words: a phrase cannot be told from a lane of another question.
  if (card.steps) return heard.do !== 'send' && write(card, heard.do === 'clear' ? '' : heard.text, at)
  if (heard.do === 'clear') draft = undefined
  if (!own && heard.do !== 'answer') return
  if (heard.do === 'send' && draftNow()) return push(own)
  if (heard.do === 'ask' && card.canAsk) return ask(heard.text)
  if (heard.do === 'reply') { own.classList.add('sent'); return answer(card, { text: heard.text }, heard.text) }
  if (heard.do === 'answer') {
    own?.classList.add('said')
    own?.querySelector('.label').replaceChildren(heard.text)
    const named = stage.querySelector(`.lane[data-option="${heard.option}"]`)
    return named && push(named)
  }
  if (heard.do !== 'draft' && heard.do !== 'ask') return
  // A pause to think does not start again.
  const more = draftNow() && Date.now() - draft.at < 8000
  draft = { id: card.id, text: more ? `${draft.text} ${heard.text}` : heard.text, at: Date.now() }
}

function openDetail(card = cardNow()) {
  if (card) openSheet(async () => {
    return whole(card, await detail(card))
  })
}
/** All there is to read of a card. */
export function whole(card, { text, pull }) {
  const files = (card.files ?? []).map(f => {
    const href = `/api/cards/${card.id}/files/${f.id}`, image = f.kind === 'image' && h('img', { alt: f.name, loading: 'lazy' })
    if (image) host.show(image, href)
    return h('a', { href, target: '_blank', rel: 'noreferrer', 'data-kind': f.kind }, image || [icon('file-code'), h('span', {}, f.name)])
  })
  return [...card.thread.map(drawReply), files.length ? h('.files', {}, files) : '', prose(text), ...(pull ? drawPull(pull, true) : [])]
}

/** A page over the deck, with what `read` brings. */
export async function openSheet(read) {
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
    box.replaceChildren(...await read())
  } catch {
    box.replaceChildren(h('p.error', {}, icon('warning'), t.offline))
  }
}

// What runs now

function openNow() {
  const list = h('ul.now')
  const sheet = h('dialog.sheet.low', { 'aria-label': t.now },
    h('button.x', { onclick: () => sheet.close(), 'aria-label': t.close }, icon('x')), h('h1', {}, t.now), list)
  let drawn
  const show = (...found) => {
    const rows = found.filter(Boolean)
    const html = rows.map(r => r.outerHTML).join('')
    // The same again would take the focus away.
    if (html !== drawn) list.replaceChildren(...rows)
    drawn = html
  }
  const look = () => getNow().then(({ rows, away, failed }) => show(
    ...away.map(name => h('li.away', {}, icon('warning'), t.away(name))), failed && h('li.away', {}, icon('warning'), t.noQueue),
    ...(rows.length ? rows.map(drawRow) : [h('li.nobody', {}, t.nobody)])),
  () => show(h('li.away', {}, icon('warning'), t.offline)))
  const timer = setInterval(look, 5000)
  sheet.addEventListener('close', () => { clearInterval(timer); sheet.remove() })
  // Outside of it, that is on the backdrop.
  sheet.addEventListener('click', e => { if (e.target === sheet && e.offsetY < 0) sheet.close() })
  let start
  sheet.addEventListener('pointerdown', e => { start = list.scrollTop ? undefined : e.clientY })
  sheet.addEventListener('pointerup', e => { if (e.clientY - start > 90) sheet.close() })
  document.body.append(sheet)
  sheet.showModal()
  look()
}

export function drawRow({ agent, name, machine, said, state, since, until }) {
  const left = until - Date.now(), timed = state === 'running' && until
  const [text, label] = state === 'waiting' ? [t.queued] : !timed ? [t.working(age(since))] : left > 0 ? [long(left), t.left(long(left))] : [`+${long(-left)}`, t.over(long(-left))]
  const gone = h('i')
  gone.style.width = `${Math.round(Math.min(1, (Date.now() - since) / (until - since)) * 100)}%`
  const open = () => openSheet(async () => [h('h1', {}, name), prose((await getSaid(agent)).text)])
  return h(`li${timed && left <= 0 ? '.late' : ''}`, {}, h(agent ? 'button' : 'div', agent ? { onclick: open } : {},
    h('b', {}, name), h('time', { 'aria-label': label }, text),
    machine && h('small', {}, machine), said && h('small', {}, said),
    timed && h('.gone', { 'aria-hidden': 'true' }, gone)))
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
  if (host.feed || composer || document.querySelector('dialog') || e.target.closest?.('textarea')) return
  if (e.key === 'ArrowUp') later()
  if (e.key === 'ArrowDown') back()
})

// Files let go or pasted anywhere on the page: with what is being written, with the card on screen, or for a new agent
function give(files) {
  if (!files.length || busy || document.querySelector('dialog')) return
  if (!composer && stage.querySelector('.lane[data-other]')) compose('answer', undefined, draftNow())
  else if (!composer && deck.canCreate) create()
  composer?.files.add(files)
}
const over = on => document.body.classList.toggle('over', on)
const carries = e => deck?.attachMB && e.dataTransfer?.types.includes('Files')
document.addEventListener('dragover', e => { if (carries(e)) { e.preventDefault(); over(true) } })
document.addEventListener('dragleave', e => { if (!e.relatedTarget) over(false) })
document.addEventListener('drop', e => { over(false); if (carries(e)) { e.preventDefault(); give([...e.dataTransfer.files]) } })
document.addEventListener('paste', e => {
  const from = e.clipboardData
  // Office programs add a picture of the text that is copied.
  if (!deck?.attachMB || !from?.files.length || (e.target.closest?.('textarea, input') && from.types.includes('text/html') && from.getData('text/plain'))) return
  e.preventDefault()
  give([...from.files])
})

// The keyboard covers the bottom of the page on iOS instead of shrinking it.
const view = window.visualViewport
const fit = () => document.documentElement.style.setProperty('--keyboard', `${Math.max(0, innerHeight - view.height - view.offsetTop)}px`)
view?.addEventListener('resize', fit)
view?.addEventListener('scroll', fit)

const pause = ms => new Promise(done => setTimeout(done, ms))
if (host.feed) {
  // The server answers when there is something new, so nobody asks again and again.
  (async () => {
    for (;;) {
      await refresh(deck?.tag)
      await pause(lost ? 3000 : 250)
    }
  })()
} else setInterval(() => { if (!document.hidden && !busy) refresh() }, 3000)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return hush()
  refresh()
  if (wanted()) hark()
})
if (!host.feed) refresh()
// Only where the browser will not ask again: a question on every visit would be worse than a tap.
if (wanted()) navigator.permissions?.query({ name: 'microphone' }).then(p => { if (p.state === 'granted') hark() }, () => {})
