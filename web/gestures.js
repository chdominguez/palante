const SLOP = 10
const AWAY = 96
const PUSH = 0.62
const PUSH_RISKY = 0.9

/** Draws a lane that has gone `dx` to the side. */
function across(g, dx) {
  const need = 'risky' in g.lane.dataset ? PUSH_RISKY : PUSH
  const asks = 'ask' in g.lane.dataset
  g.lane.classList.toggle('push', dx > 0)
  g.lane.classList.toggle('pull', dx < 0 && asks)
  g.lane.classList.toggle('ready', dx / (g.width - 60) > need || (dx < -AWAY && asks))
  g.lane.style.setProperty('--x', `${Math.min(Math.abs(dx), g.width - 60)}px`)
}
function rest(root, g) {
  root.classList.remove('drag')
  root.style.removeProperty('--y')
  root.removeAttribute('data-to')
  g.lane?.classList.remove('push', 'pull', 'ready')
  g.lane?.style.removeProperty('--x')
}

/**
 * One finger, one direction. Across a lane pushes it (right) or asks about it (left).
 * Up puts the card off, down goes back, both after `away` pixels.
 */
export function swipes(root, { lane, ask, up, down, tap, away = AWAY }) {
  let g

  const reset = () => {
    if (!g) return
    rest(root, g)
    g = undefined
  }

  root.addEventListener('pointerdown', e => {
    if (g || !e.isPrimary || e.button || e.target.closest('a, .read')) return
    const el = e.target.closest('.lane')
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, lane: el, width: el?.offsetWidth ?? 0, target: e.target }
  })

  root.addEventListener('pointermove', e => {
    if (g?.id !== e.pointerId) return
    const dx = e.clientX - g.x
    const dy = e.clientY - g.y
    if (!g.axis) {
      if (Math.hypot(dx, dy) < SLOP) return
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      root.setPointerCapture(e.pointerId)
      root.classList.add('drag')
    }
    if (g.axis === 'y') {
      root.style.setProperty('--y', `${dy}px`)
      root.dataset.to = dy < -away ? 'up' : dy > away ? 'down' : ''
    } else if (g.lane) {
      across(g, dx)
    }
  })

  root.addEventListener('pointerup', e => {
    if (g?.id !== e.pointerId) return
    const { axis, lane: el, target } = g
    const to = root.dataset.to
    const ready = el?.classList.contains('ready')
    const pushed = el?.classList.contains('push')
    reset()
    if (!axis) return tap(target, el)
    if (axis === 'y') return to === 'up' ? up() : to === 'down' ? down() : undefined
    if (ready) return pushed ? lane(el) : ask(el)
  })
  root.addEventListener('pointercancel', e => { if (g?.id === e.pointerId) reset() })
}

const IDLE = 140
/** Whether something under the pointer still has where to scroll to. */
function scrolls(el, root, dy) {
  for (; el && el !== root; el = el.parentElement) {
    if (el.scrollHeight - el.clientHeight < 2 || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue
    if (dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true
  }
}
/**
 * The same with two fingers on a trackpad, or the wheel of a mouse. Nobody says when the fingers leave, and the page goes on by itself
 * after them: it acts on the way, once, and what comes until there is a pause counts for nothing. A risky lane takes twice the way.
 * `root` has the card inside, and stays when that one goes.
 */
export function wheels(root, { lane, ask, up, down, ended }) {
  let g, timer, last = 0, spent = false
  const end = () => { if (g?.card) rest(g.card, g); g = undefined; ended() }
  const act = what => { rest(g.card, g); g.axis = 'done'; spent = true; what() }
  root.addEventListener('wheel', e => {
    if (e.ctrlKey) return
    clearTimeout(timer)
    timer = setTimeout(end, IDLE)
    // When it happened, not when it got here: a page that was busy for a moment gets them late, and they are still the same push.
    const same = e.timeStamp - last < IDLE
    last = e.timeStamp
    if (!g) {
      const el = e.target.closest('.lane:not(:disabled)')
      g = { x: 0, y: 0, lane: el, width: el?.offsetWidth ?? 0, card: root.firstElementChild }
      // One that is on its way out is not there to be moved.
      if (g.card?.classList.contains('gone') || (same && spent)) g.axis = 'done'
      spent = g.axis === 'done'
    }
    if (!g.card || g.axis === 'scroll') return
    if (!g.axis && Math.abs(e.deltaY) >= Math.abs(e.deltaX) && scrolls(e.target, root, e.deltaY)) return void (g.axis = 'scroll')
    e.preventDefault()
    if (g.axis === 'done') return
    g.x -= e.deltaX
    g.y -= e.deltaY
    if (!g.axis) {
      if (Math.hypot(g.x, g.y) < SLOP) return
      g.axis = Math.abs(g.x) > Math.abs(g.y) ? 'x' : 'y'
      g.card.classList.add('drag')
    }
    if (g.axis === 'y') {
      g.card.style.setProperty('--y', `${g.y / 3}px`)
      if (Math.abs(g.y) > 2 * AWAY) act(g.y < 0 ? up : down)
    } else if (g.lane) {
      const el = g.lane
      across(g, 'risky' in el.dataset ? g.x / 2 : g.x)
      if (el.classList.contains('ready')) act(() => (g.x > 0 ? lane(el) : ask(el)))
    }
  }, { passive: false })
}
