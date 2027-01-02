import { host } from './host.js'

/** Builds an element. Text always goes in as text, never as HTML: it comes from agents. */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (classes.length) el.className = classes.join(' ')
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else if (value === true) el.setAttribute(key, '')
    else if (value !== false && value != null) el.setAttribute(key, value)
  }
  el.append(...children.flat().filter(c => c != null && c !== false && c !== ''))
  return el
}

const SVG = 'http://www.w3.org/2000/svg'
/** A QR code from its size and the path of its dark modules, with the light margin readers need. */
export function qr({ size, path }, label) {
  const svg = document.createElementNS(SVG, 'svg'), dark = document.createElementNS(SVG, 'path')
  svg.setAttribute('class', 'qr')
  svg.setAttribute('viewBox', `-4 -4 ${size + 8} ${size + 8}`)
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', label)
  dark.setAttribute('d', path)
  svg.append(dark)
  return svg
}

const icons = host.icons ?? new URL('icons.svg', import.meta.url).pathname
export function icon(name, label) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('class', 'i')
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label) } else svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS(SVG, 'use')
  use.setAttribute('href', `${icons}#${name}`)
  svg.append(use)
  return svg
}

/** `code`, **bold** and [links](…), as nodes. */
function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|!?\[[^\]]+\]\([^)\s]+\))/).map(part => {
    if (/^`.+`$/s.test(part)) return h('code', {}, part.slice(1, -1))
    if (/^\*\*.+\*\*$/s.test(part)) return h('b', {}, part.slice(2, -2))
    const link = part.match(/^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/)
    if (link) return h('a', { href: link[2], target: '_blank', rel: 'noreferrer' }, link[1])
    return part.replace(/^!?\[([^\]]+)\]\([^)]+\)$/, '$1')
  })
}

/** The part of Markdown that agents use in chat. */
export function prose(markdown) {
  const box = h('.prose')
  let list, code, table
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) { code = code ? undefined : box.appendChild(h('pre')); list = table = undefined; continue }
    if (code) { code.append(line + '\n'); continue }
    // Chat apps embed widgets as ::name{…} lines, which mean nothing here.
    if (/^\s*::[\w-]+\{.*\}\s*$/.test(line)) continue
    const item = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/)
    if (item) {
      list ??= box.appendChild(h(/^\s*\d/.test(line) ? 'ol' : 'ul'))
      list.append(h('li', {}, inline(item[1])))
      continue
    }
    if (!line.trim()) { table = undefined; continue }
    list = undefined
    if (/^\s*\|/.test(line)) {
      if (/^[\s|:-]+$/.test(line)) continue
      table ??= box.appendChild(h('table'))
      table.append(h('tr', {}, line.trim().replace(/^\||\|$/g, '').split('|').map(cell => h('td', {}, inline(cell.trim())))))
      continue
    }
    table = undefined
    const title = line.match(/^#{1,6}\s+(.*)/)
    box.append(title ? h('h4', {}, inline(title[1])) : h('p', {}, inline(line.replace(/^>\s?/, ''))))
  }
  return box
}
