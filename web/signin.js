import { h, icon } from './dom.js'
import { lang, t } from './strings.js'

document.documentElement.lang = lang
const box = document.getElementById('signin')
if (location.search === '?refused') box.append(h('.error', { role: 'alert' }, icon('warning'), t.forbidden))
const names = await fetch('/auth').then(r => r.json(), () => [])
const LABELS = { github: 'GitHub', google: 'Google' }
box.append(...names.map(name => h('a', { href: `/auth/${name}` }, icon(`${name}-logo`), t.signIn(LABELS[name]))))
