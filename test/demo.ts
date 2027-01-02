import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Devices } from '../src/devices.ts'
import { apple, Pusher, type PushConfig } from '../src/push.ts'
import { createApp } from '../src/server.ts'
import { SignIn, type Provider } from '../src/signin.ts'
import { httpTranscriber } from '../src/voice.ts'
import { answersOnScreen, closes, creates, EXPORT, fakeExtract, paint, setup, thinks } from './helpers.ts'

/**
 * A deck with made-up agents, to try a client without touching a real one: npm run demo
 * ORIGIN is the address the client opens. SIGN_IN=1 asks for an account and accepts anyone. TRANSCRIBER adds auto voice, and SAYS is what it hears whatever is said.
 * PUSH, a file with the `push` block of a config, sends notices to the phones that connect.
 * TLS, a folder with key.pem and cert.pem, serves ORIGIN over https too.
 */
const port = Number(process.env.PORT ?? 4190)
const origin = process.env.ORIGIN ?? `http://localhost:${port}`
const cues = new Map<string, string>()
const { store, host, engine } = setup({ feed: { everySeconds: 1 }, undoSeconds: 5, projects: mkdtempSync(join(tmpdir(), 'palante-demo-')), inspect: async (_, branch) => (branch.endsWith('invoices') ? { kept: 'unpushed', count: 1 } : { gone: branch.endsWith('questions') ? 'unchanged' : 'merged' }) }, context => fakeExtract({ ...context, message: `${context.message}\n${cues.get(context.message) ?? ''}` }))
// What fakeExtract reads stays off the screen.
const say = host.say.bind(host)
host.say = (id, text, state) => {
  const [shown = '', cue = ''] = text.split(/\n+(?=(?:Q|LEFT): )/)
  cues.set(shown, cue)
  say(id, shown, state)
}
// A task with "fail" does not start.
creates(host, ['api', 'blog', 'catalog', 'docs-site', 'infrastructure-and-deploy-scripts', 'mobile', 'notes', 'sample', 'web', 'web-shop', 'website-2024'],
  task => (task.includes('fail') ? new Error('The base branch is gone') : undefined), 2500)
thinks(host)
const send = host.send.bind(host)
host.send = async (id, text) => {
  await send(id, text)
  console.log(`to ${id}: ${text.split('\n')[0]}`)
  if (text.startsWith('About')) setTimeout(() => host.say(id, 'A flaky link test. It passes now.'), 2000)
}

const WORK = `const now = Date.now() / 1000, late = process.argv[1] === 'late'
console.log(JSON.stringify({ machines: { desk: {}, rack: {}, lap: late ? null : {} }, jobs: process.argv[1] === 'none' ? [] : [
  { name: 'build', session: 'mail', state: 'running', machine: 'rack', started: now - 900, min: 49 },
  { name: 'film', session: 'filters', state: 'running', machine: 'desk', started: now - 1200, min: late ? 12 : 32 },
  { name: 'tests', session: 'questions', state: 'waiting' }] }))`
const push = process.env.PUSH ? JSON.parse(readFileSync(process.env.PUSH, 'utf8')) as PushConfig : undefined
const provider: Provider = { authorize: `${origin}/demo/authorize`, token: `http://127.0.0.1:${port}/demo/token`, user: `http://127.0.0.1:${port}/demo/user`, scope: '', names: () => ['demo'] }
const app = createApp({
  config: {
    // Made-up machines: WORK=late goes over its time, and one of them does not answer.
    work: { command: ['node', '-e', WORK, process.env.WORK ?? ''], machines: { desk: 'Desktop', rack: 'Server', lap: 'Laptop' }, here: 'rack' },
    origin, port, logins: ['me@example.com', 'github:demo'], owner: '', language: 'en', undoSeconds: 5, laterMinutes: 60, stateDir: mkdtempSync(join(tmpdir(), 'palante-demo-state-')), push },
  store, engine, token: 'demo', web: join(import.meta.dirname, '../web'),
  transcribe: process.env.SAYS ? async () => process.env.SAYS! : process.env.TRANSCRIBER ? httpTranscriber(process.env.TRANSCRIBER, 'en') : undefined,
  signIn: process.env.SIGN_IN ? new SignIn(store, origin, ['github:demo'], { github: { id: 'demo', secret: 'demo' } }, { github: provider }) : undefined,
  pull: async () => ({
    number: 42, title: 'Parser: keep comments', url: 'https://github.com/example/sample/pull/42', files: 3, add: 58, del: 12,
    checks: [{ name: 'e2e', state: 'pending' }, { name: 'unit', state: 'ok' }],
    diff: [{ path: 'src/parser.ts', add: 2, del: 1, lines: [
      { kind: 'hunk', n: 0, text: '@@ -10,3 +10,4 @@ export function parse' }, { kind: 'same', n: 10, text: '  const tokens = scan(source)' },
      { kind: 'del', n: 11, text: '  return build(tokens)' }, { kind: 'add', n: 11, text: '  const comments = tokens.filter(isComment)' },
      { kind: 'add', n: 12, text: '  return build(tokens, comments)' },
    ] }],
  }),
})
const devices = new Devices(store, origin, ['me@example.com', 'github:demo'])
const [handle] = app.listeners('request') as ((...args: any[]) => void)[]
app.removeAllListeners('request')
/** What went out since the last time somebody asked. */
let traffic = { requests: 0, bytes: 0 }
const demo = (req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url!, origin)
  if (url.pathname === '/demo/traffic') {
    res.end(JSON.stringify(traffic))
    traffic = { requests: 0, bytes: 0 }
    return
  }
  const before = req.socket.bytesWritten
  traffic.requests++
  res.on('close', () => { traffic.bytes += req.socket.bytesWritten - before })
  // Stands in for the account server and for the proxy that adds the login.
  if (url.pathname === '/demo/authorize') {
    return res.writeHead(302, { location: `${url.searchParams.get('redirect_uri')}?code=demo&state=${url.searchParams.get('state')}` }).end()
  }
  if (url.pathname === '/demo/pair') return res.end(devices.offer().url)
  // As if they had left by themselves, or the phones of the next tests would need a code to get notices.
  if (url.pathname === '/demo/remove') return res.end(String(devices.list().filter(d => devices.remove(d.id, true)).length))
  // For the tests of the notices: an agent speaks, what it heard back, and an answer from another screen.
  const id = url.searchParams.get('id') ?? ''
  if (url.pathname === '/demo/push') return res.end(push ? `phones: ${devices.pushed().length}` : 'no')
  if (url.pathname === '/demo/say') return res.end(String(host.say(id, url.searchParams.get('text')!)))
  if (url.pathname === '/demo/heard') return res.end(host.sent.findLast(s => s.id === id)?.text ?? '')
  if (url.pathname === '/demo/answer') return res.end(engine.answer(engine.view().cards.find(c => c.session?.endsWith(id))!.id, { option: 0 }).id)
  if (url.pathname.startsWith('/demo/')) return res.end('{"access_token":"demo"}')
  if (url.pathname === '/api/push') console.log('a phone asks for notices')
  req.headers['tailscale-user-login'] = 'me@example.com'
  handle!(req, res)
}
app.on('request', demo)
const tls = process.env.TLS
if (tls) createServer({ key: readFileSync(join(tls, 'key.pem')), cert: readFileSync(join(tls, 'cert.pem')) }, demo).listen(Number(new URL(origin).port), '127.0.0.1')
app.listen(port, '127.0.0.1', () => console.log(`demo deck on 127.0.0.1:${port}, open ${origin}`))

host.say('parser', 'PR 42 is ready and the tests pass.\nQ: Merge the parser? | *!Merge #42 | Wait')
host.say('palette', 'The button works in both themes.\n\n- `Button.tsx` changed\n- Contrast is **5.2:1**\n\nQ: Red or blue? | *Red | Blue | Keep both')
host.say('docs', 'The first draft has no title yet.\n\nQ: What is the guide called?')
const drawn = mkdtempSync(join(tmpdir(), 'palante-demo-drawn-'))
Object.assign(host, { folder: () => drawn })
writeFileSync(join(drawn, 'filters.html'), `<!doctype html><style>main{display:flex;flex-wrap:wrap;gap:40px}.phone{width:240px;height:480px;border-radius:30px;background:#eef;border:1px solid #99a;overflow:hidden;position:relative}
.phone div{position:absolute;background:#2f6f5e}</style><main>${[['Side panel', '0 40% 0 0'], ['Top bar', '0 0 82% 0'], ['Bottom sheet', '55% 0 0 0']].map(([name, inset]) => `<section><h2>${name}</h2><div class="phone"><div style="inset:${inset}"></div></div></section>`).join('')}</main>`)
host.say('list', 'I drew three places for the filters.\n\n::orca-visual{file="filters.html" title="Filters"}\n\n- **Side panel:** it slides in from the left, and the list stays in view.\n- **Top bar:** always in sight, and it takes a row from the list.\n- **Bottom sheet:** one thumb is enough.\n\nQ: Where do the filters go? | Side panel | Top bar | *Bottom sheet')
const hills: Record<string, Parameters<typeof paint>> = {
  'dawn.png': [900, 1600, [[60, 90, 150], [250, 190, 150], [70, 90, 80]], 0.5], 'noon.png': [900, 1600, [[70, 150, 220], [200, 230, 240], [60, 130, 80]], 0.2], 'dusk.png': [900, 1600, [[60, 40, 90], [240, 120, 90], [60, 45, 70]], 0.55],
}
for (const [name, picture] of Object.entries(hills)) writeFileSync(join(drawn, name), paint(...picture))
writeFileSync(join(drawn, 'letter.html'), `<!doctype html><title>The spring letter</title><body style="margin:0;font:22px system-ui;background:#fbf8f2;color:#223"><h1 style="padding:24px">Three walks for spring</h1>${[['dawn', 'Start early, with the valley to yourself.'], ['noon', 'Eat at the top.'], ['dusk', 'Come back with the last light.']].map(([name, line]) => `<img alt="${name}" src="${name}.png" style="width:100%;height:420px;object-fit:cover"><p style="padding:8px 24px 24px">${line}</p>`).join('')}</body>`)
host.say('spring letter', 'The three pictures are ready.\n\n![The valley at dawn](dawn.png)\n![Noon, from the top](noon.png)\n![The way back](dusk.png)'.replaceAll('](', `](${drawn}/`), 'working')
setTimeout(() => host.say('spring letter', 'The letter has its pictures in place.\n\n::orca-visual{file="letter.html" title="The whole letter"}\n\nQ: When do I send it? | !Today | *!On Tuesday | Change a picture'), 4000)
host.say('search speed', 'Search takes 0.3 s. It took 1.4 s before, because it read the whole table each time.')
if (process.env.WORK !== 'none') answersOnScreen(host).ask('export', 'The table can be exported now. Three things are missing to finish it.', EXPORT)
if (process.env.WORK !== 'none') for (const [id, said] of [['mail', 'The tests pass. Now I build the package for both systems.'], ['filters', 'Rendering the last scene.'], ['questions', 'Waiting for a machine.'], ['links', 'Two links were broken. I look for the rest.']] as const) host.say(id, said, 'working')
host.say('search', 'The date filter works and the tests pass.\n\nI have not tried it on a tablet, and the guide still shows the old screen.\n\nLEFT: Try the date filter on a tablet | Update the guide with the new screen')
// Finished workspaces, and one that would lose work.
closes(host)
for (const id of ['header', 'search-index', 'invoices', 'api-questions']) host.say(id, 'Merged and live. Nothing is left.')
engine.tick()
setInterval(() => engine.tick(), 1000)
if (push) {
  const send = apple(push), pusher = new Pusher(store, devices, async note => {
    const said = await send(note)
    console.log(`notice, ${note.type}: ${said.status} ${said.reason}`)
    return said
  })
  setInterval(() => { const { cards, later } = engine.view(); void pusher.look(cards, later) }, 1000)
}
