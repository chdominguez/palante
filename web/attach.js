import { ApiError, upload } from './api.js'
import { h, icon } from './dom.js'
import { t } from './strings.js'

/**
 * The files that go with some words: a button, and the row of those that were added. Each one goes to the server at once.
 * One over `maxMB` stays here. `start` are some that are there already. Who has them sets `changed` to hear of each change.
 */
export function attachments(maxMB, start = []) {
  let all = start.map(sent => ({ name: sent.name, sent }))
  const row = h('.given', { hidden: true })
  const input = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { add([...input.files]); input.value = '' } })
  const button = h('button.clip', { type: 'button', 'aria-label': t.attach, onclick: () => input.click() }, icon('paperclip'))

  const draw = () => {
    row.hidden = !all.length
    row.replaceChildren(...all.map(one => h(`.one${one.wrong ? '.wrong' : ''}`, { 'aria-busy': String(!one.sent && !one.wrong) },
      one.wrong ? icon('warning') : one.image ?? icon('file-code'), h('span', {}, one.wrong ?? one.name),
      h('button', { type: 'button', 'aria-label': t.takeOff(one.name), onclick: () => { all = all.filter(x => x !== one); draw(); mine.changed() } }, icon('x')))))
  }
  const send = one => {
    if (one.file.size > maxMB * 2 ** 20) return one.wrong = t.tooLarge
    one.wrong = undefined
    one.coming = upload(one.file).then(sent => { one.sent = sent }, error => {
      one.wrong = error.status === 413 ? t.tooLarge : error instanceof ApiError ? t.failed : t.offline
    }).then(() => { draw(); mine.changed() })
  }
  const add = files => {
    for (const file of files) {
      const one = { name: file.name, file }
      if (file.type.startsWith('image/')) {
        one.image = h('img', { src: URL.createObjectURL(file), alt: '', onload: e => URL.revokeObjectURL(e.target.src), onerror: () => { one.image = undefined; draw() } })
      }
      all.push(one)
      send(one)
    }
    draw()
  }
  const mine = {
    changed() {}, row, button: h('span.clips', {}, button, input), add,
    get sent() { return all.flatMap(one => one.sent ?? []) },
    /** All of them once they are there, or nothing when one did not arrive. That one is sent again the next time. */
    async ready() {
      for (const one of all) if (one.wrong) send(one)
      draw()
      await Promise.all(all.map(one => one.coming))
      return all.every(one => one.sent) ? mine.sent : undefined
    },
  }
  draw()
  return mine
}
/** What the words are when there are only files. */
export const wordsOf = (text, files) => text || files.map(f => f.name).join(', ')
