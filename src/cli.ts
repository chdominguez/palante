#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { configPath, databasePath, inboxToken, isLocal, loadConfig, type Config } from './config.ts'
import { Devices } from './devices.ts'
import { Engine } from './engine.ts'
import { commandExtractor, plainExtractor } from './extract.ts'
import { LIMITS } from './files.ts'
import { commandTeller } from './feed.ts'
import { commandChooser } from './screens.ts'
import { NAME } from './name.ts'
import { Orca } from './orca.ts'
import { loadPairing, readLink, savePairing } from './orca-phone.ts'
import { path, print, qr } from './qr.ts'
import { apple, Pusher } from './push.ts'
import { createApp } from './server.ts'
import { add, configure, HOSTS, installed, panel, publish, reach, service, type Host } from './setup.ts'
import { SignIn } from './signin.ts'
import { Store } from './store.ts'
import { T3 } from './t3.ts'
import { httpTranscriber } from './voice.ts'
import { learn } from './words.ts'

const HELP = `yolook setup [orca|t3]   from a new clone to a phone: settings, server, address and the page in Orca, or T3 Code
yolook serve
yolook start             the same, in the background
yolook service           prints the service that keeps it running, for systemd or for launchd on a Mac
yolook status [--json]   whether it is running, and the phones that are connected
yolook pair [--json]     a QR code and an address that connect one phone
yolook devices           the phones that are connected
yolook remove <id>       ends one
yolook answer-orca       reads a link of orca pair --mobile and answers from the deck what agents ask on screen
yolook answer-orca --off forgets it
yolook ask <question> [--option <label>]... [--risky <label>]... [--recommend <n>]
             [--why <text>] [--blocks <text>] [--title <text>] [--text <text>] [--pr <n>] [--no-wait]
yolook close <id> [--answer <text>]   takes away a card of yolook ask, or keeps what you answered somewhere else`

const settings = () => loadConfig(undefined, false)

const orcaPairing = (config: Config) => join(config.stateDir, 'orca-phone.json')
/** The link comes on stdin: as an argument, any program on the machine could read it. */
function answerOrca(off: boolean) {
  const path = orcaPairing(settings())
  if (off) {
    rmSync(path, { force: true })
    return console.log(`Off once ${NAME} starts again. In Orca, end it with: orca pair devices, orca pair revoke <id>`)
  }
  savePairing(path, readLink(readFileSync(0, 'utf8')))
  console.log(`On once ${NAME} starts again`)
}

function serve() {
  const config = loadConfig()
  Object.assign(LIMITS, config.limits)
  if (config.timeZone) process.env.TZ = config.timeZone
  learn(config.words)
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 })
  const store = new Store(databasePath(config.stateDir))
  const engine = new Engine(
    store,
    {
      ...(config.orca && { orca: new Orca(config.orca.command, config.orca.agent, existsSync(orcaPairing(config)) ? loadPairing(orcaPairing(config)) : undefined) }),
      ...(config.t3 && { t3: new T3({ ...config.t3, language: config.language }) }),
    },
    config.extractor ? commandExtractor(config.extractor, config.owner, config.modelSeconds) : plainExtractor,
    { exclude: [], maxAgeDays: 7, ...config.orca, language: config.language, settleMs: (config.quietSeconds ?? 8) * 1000, undoSeconds: config.undoSeconds, laterMinutes: config.laterMinutes, projects: config.projects, choose: config.screens ? commandChooser(config.screens, config.modelSeconds) : undefined, feed: { ...config.feed, tell: config.feed?.command ? commandTeller(config.feed.command, config.modelSeconds) : undefined } },
  )
  // The first lists of models take a while.
  engine.launches.programs.list().catch(error => console.error('programs:', error.message))
  const app = createApp({
    config, store, engine, token: inboxToken(config.stateDir), web: join(import.meta.dirname, '../web'),
    signIn: config.signIn && new SignIn(store, config.origin, config.logins, config.signIn),
    transcribe: config.transcriber ? httpTranscriber(config.transcriber, config.speech ?? config.language) : undefined,
  })
  app.on('error', (error: NodeJS.ErrnoException) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${config.port} is taken by another program` : error.message)
    process.exit(1)
  })
  // Loopback only: the login header is trusted, so nothing but the local proxy may reach this port.
  app.listen(config.port, '127.0.0.1', () => console.log(`${NAME} on 127.0.0.1:${config.port}, process ${process.pid}, open ${config.origin}`))
  engine.tick()
  const timer = setInterval(() => engine.tick(), (config.lookSeconds ?? 4) * 1000)
  if (config.push) {
    const pusher = new Pusher(store, new Devices(store, config.origin, config.logins), apple(config.push))
    setInterval(() => { const { cards, later } = engine.view(); void pusher.look(cards, later) }, 2000)
  }
  const stop = () => { clearInterval(timer); engine.stop(); app.close(); app.closeAllConnections(); store.close(); process.exit(0) }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

/** Whether what listens on the port is this server: only it knows the token. */
async function running(config: Config) {
  try {
    const response = await fetch(`http://127.0.0.1:${config.port}/api/questions/none`, {
      headers: { authorization: `Bearer ${inboxToken(config.stateDir)}` }, signal: AbortSignal.timeout(3000),
    })
    return ((await response.json()) as any).error === 'No such card'
  } catch { return false }
}

/** shortcut: it ends with the session or service it was started from. deploy/yolook.service keeps it up for good. */
async function start() {
  const config = settings()
  if (await running(config)) return console.log(`${NAME} is already running`)
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 })
  const log = join(config.stateDir, 'serve.log'), out = openSync(log, 'w', 0o600)
  const child = spawn(process.execPath, [import.meta.filename, 'serve'], { detached: true, stdio: ['ignore', out, out] })
  child.unref()
  for (let i = 0; i < 50 && child.exitCode === null; i++) {
    await new Promise(resolve => setTimeout(resolve, 200))
    if (await running(config)) return console.log(`${NAME} is running, open ${config.origin}`)
  }
  child.kill()
  throw new Error(readFileSync(log, 'utf8').trim().split('\n')[0] || `It did not start. See ${log}`)
}

/** Run again, it only does what is missing. */
async function setup(asked?: Host) {
  if (asked && !HOSTS.includes(asked)) throw new Error(HELP)
  const source = asked ?? await installed(), path = configPath()
  if (!existsSync(path)) await configure(path, source)
  else if ([source && add(path, source), await reach(path)].includes(true) && await running(settings())) console.log('Restart the server to take the new settings')
  // Without it the phone would connect to an empty deck.
  if (source === 't3') {
    const { t3, language } = settings(), server = new T3({ ...t3!, language })
    const answers = (tries: number): Promise<unknown> => server.agents().catch(async error => {
      // The first time it starts, T3 Code prepares its database for some seconds.
      if (tries && / 503 |OwnsDatabase/.test(error.message)) return sleep(3000).then(() => answers(tries - 1))
      throw new Error(`T3 Code did not answer: ${error.message.split('\n')[0]}\nOpen it, check that its t3 command works in this terminal (npx t3@latest install adds it), and run this again. For another port, see docs/t3-code.md`)
    })
    await answers(5)
  }
  if (!source && !settings().orca && !settings().t3) console.log('Neither Orca nor T3 Code is here. The deck has what your scripts ask with: yolook ask')
  await start()
  await publish(settings())
  const local = isLocal(settings().origin)
  if (local) console.log('Only this computer can open it. For your phone, install Tailscale from https://tailscale.com/download and run this again, or see Sign-in in docs/configuration.md')
  const shown = source === 'orca' && await panel(settings().orca!.command)
  if (local) return
  if (shown) return console.log('\nIn Orca, press "Connect a phone"')
  console.log('Scan this with the app\n')
  pair(false)
}

async function status(json: boolean) {
  const config = settings(), on = await running(config)
  if (json) return console.log(JSON.stringify({ running: on, origin: config.origin, devices: phones().list().map(({ id, name, since }) => ({ id, name, since })) }))
  console.log(on ? `${NAME} is running, open ${config.origin}` : `${NAME} is not running`)
  list()
}

/** Straight to the state on disk, which the server reads: the token for programs must not let phones in. */
function phones() {
  const config = settings()
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 })
  return new Devices(new Store(databasePath(config.stateDir)), config.origin, config.logins)
}
function pair(json: boolean) {
  const { url, until } = phones().offer(), code = qr(url)
  if (json) return console.log(JSON.stringify({ url, until, size: code.length, path: path(code) }))
  console.log(`${print(code)}\n\n${url}\n\nWorks once, until ${new Date(until).toTimeString().slice(0, 5)}`)
}
function list() {
  const day = (time: number) => new Date(time).toISOString().slice(0, 10)
  for (const d of phones().list()) console.log(`${d.id}  ${d.name}  connected ${day(d.since)}  seen ${day(d.seen)}`)
}
function remove(id = '') { if (!phones().remove(id)) throw new Error('No such device. See: yolook devices') }

/** What programs may do, with their token. */
async function questions(path: string, body?: unknown) {
  const config = settings()
  const response = await fetch(`http://127.0.0.1:${config.port}/api/questions${path}`, {
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: { authorization: `Bearer ${inboxToken(config.stateDir)}`, 'content-type': 'application/json' },
  })
  const reply: any = await response.json()
  if (!response.ok) throw new Error(reply.error)
  return reply
}

async function close(args: string[]) {
  const { values, positionals: [id, ...more] } = parseArgs({ args, allowPositionals: true, options: { answer: { type: 'string' } } })
  if (!id || more.length) throw new Error(HELP)
  await questions(`/${encodeURIComponent(id)}/close`, { answer: values.answer })
}

async function ask(args: string[]) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, allowNegative: true,
    options: {
      option: { type: 'string', multiple: true }, risky: { type: 'string', multiple: true }, recommend: { type: 'string' },
      why: { type: 'string' }, blocks: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' }, pr: { type: 'string' },
      wait: { type: 'boolean', default: true },
    },
  })
  if (positionals.length !== 1) throw new Error(HELP)
  const { id } = await questions('', {
    question: positionals[0], why: values.why, blocks: values.blocks, title: values.title, text: values.text, path: process.cwd(),
    pr: Number(values.pr ?? 0), recommended: values.recommend === undefined ? -1 : Number(values.recommend) - 1,
    options: [...(values.option ?? []).map(label => ({ label })), ...(values.risky ?? []).map(label => ({ label, risky: true }))],
  })
  if (!values.wait) return console.log(id)
  for (;;) {
    const { state, answer } = await questions(`/${id}`)
    if (state === 'answered') return console.log(answer)
    if (state === 'gone') throw new Error('Closed without an answer')
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
}

const [command, ...args] = process.argv.slice(2)
try {
  if (command === 'setup') await setup(args[0] as Host | undefined)
  else if (command === 'serve') serve()
  else if (command === 'ask') await ask(args)
  else if (command === 'close') await close(args)
  else if (command === 'start') await start()
  else if (command === 'service') console.log(service())
  else if (command === 'status') await status(args.includes('--json'))
  else if (command === 'pair') pair(args.includes('--json'))
  else if (command === 'devices') list()
  else if (command === 'answer-orca') answerOrca(args.includes('--off'))
  else if (command === 'remove') remove(args[0])
  else {
    console.log(HELP)
    process.exitCode = command === undefined || command === '--help' ? 0 : 1
  }
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
