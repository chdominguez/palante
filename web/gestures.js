const SLOP = 10
const AWAY = 96
const PUSH = 0.62
const PUSH_RISKY = 0.9

/**
 * One finger, one direction. Across a lane pushes it (right) or asks about it (left).
 * Up puts the card off, down goes back, both after `away` pixels.
 */
export function swipes(root, { lane, ask, up, down, tap, away = AWAY }) {
  let g

  const reset = () => {
    if (!g) return
    root.classList.remove('drag')
    root.style.removeProperty('--y')
    root.removeAttribute('data-to')
    g.lane?.classList.remove('push', 'pull', 'ready')
    g.lane?.style.removeProperty('--x')
    g = undefined
  }

  root.addEventListener('pointerdown', e => {
    if (g || !e.isPrimary || e.button || e.target.closest('a')) return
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
      const need = 'risky' in g.lane.dataset ? PUSH_RISKY : PUSH
      const share = dx / (g.width - 60)
      g.lane.classList.toggle('push', dx > 0)
      g.lane.classList.toggle('pull', dx < 0 && 'ask' in g.lane.dataset)
      g.lane.classList.toggle('ready', share > need || (dx < -AWAY && 'ask' in g.lane.dataset))
      g.lane.style.setProperty('--x', `${Math.min(Math.abs(dx), g.width - 60)}px`)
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
