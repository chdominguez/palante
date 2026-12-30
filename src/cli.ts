#!/usr/bin/env node
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { databasePath, inboxToken, loadConfig } from './config.ts'
import { Devices } from './devices.ts'
import { Engine } from './engine.ts'
import { commandExtractor, plainExtractor } from './extract.ts'
import { NAME } from './name.ts'
import { Orca } from './orca.ts'
import { print, qr } from './qr.ts'
import { createApp } from './server.ts'
import { SignIn } from './signin.ts'
import { Store } from './store.ts'
import { httpTranscriber } from './voice.ts'

const HELP = `palante serve
palante pair              a QR code and an address that connect one phone
palante devices           the phones that are connected
palante remove <id>       ends one
palante ask <question> [--option <label>]... [--risky <label>]... [--recommend <n>]
             [--why <text>] [--blocks <text>] [--title <text>] [--text <text>] [--pr <n>] [--no-wait]`

function serve() {
  const config = loadConfig()
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 })
  const store = new Store(databasePath(config.stateDir))
  const engine = new Engine(
    store,
    config.orca ? { orca: new Orca(config.orca.command) } : {},
    config.extractor ? commandExtractor(config.extractor, config.owner) : plainExtractor,
    { exclude: [], maxAgeDays: 7, ...config.orca, language: config.language, undoSeconds: config.undoSeconds, laterMinutes: config.laterMinutes },
  )
  const app = createApp({
    config, store, engine, token: inboxToken(config.stateDir), web: join(import.meta.dirname, '../web'),
    signIn: config.signIn && new SignIn(store, config.origin, config.logins, config.signIn),
    transcribe: config.transcriber ? httpTranscriber(config.transcriber, config.language) : undefined,
  })
  // Loopback only: the login header is trusted, so nothing but the local proxy may reach this port.
  app.listen(config.port, '127.0.0.1', () => console.log(`${NAME} on 127.0.0.1:${config.port}, open ${config.origin}`))
  engine.tick()
  const timer = setInterval(() => engine.tick(), 4000)
  const stop = () => { clearInterval(timer); engine.stop(); app.close(); app.closeAllConnections(); store.close(); process.exit(0) }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

/** Straight to the state on disk, which the server reads: the token for programs must not let phones in. */
function phones() {
  const config = loadConfig()
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 })
  return new Devices(new Store(databasePath(config.stateDir)), config.origin, config.logins)
}
function pair() {
  const { url, until } = phones().offer()
  console.log(`${print(qr(url))}\n\n${url}\n\nWorks once, until ${new Date(until).toTimeString().slice(0, 5)}`)
}
function list() {
  const day = (time: number) => new Date(time).toISOString().slice(0, 10)
  for (const d of phones().list()) console.log(`${d.id}  ${d.name}  connected ${day(d.since)}  seen ${day(d.seen)}`)
}
function remove(id = '') { if (!phones().remove(id)) throw new Error('No such device. See: palante devices') }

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
  const config = loadConfig()
  const call = async (path: string, body?: unknown) => {
    const response = await fetch(`http://127.0.0.1:${config.port}/api/questions${path}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { authorization: `Bearer ${inboxToken(config.stateDir)}`, 'content-type': 'application/json' },
    })
    const reply: any = await response.json()
    if (!response.ok) throw new Error(reply.error)
    return reply
  }
  const { id } = await call('', {
    question: positionals[0], why: values.why, blocks: values.blocks, title: values.title, text: values.text, path: process.cwd(),
    pr: Number(values.pr ?? 0), recommended: values.recommend === undefined ? -1 : Number(values.recommend) - 1,
    options: [...(values.option ?? []).map(label => ({ label })), ...(values.risky ?? []).map(label => ({ label, risky: true }))],
  })
  if (!values.wait) return console.log(id)
  for (;;) {
    const { state, answer } = await call(`/${id}`)
    if (state === 'answered') return console.log(answer)
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
}

const [command, ...args] = process.argv.slice(2)
try {
  if (command === 'serve') serve()
  else if (command === 'ask') await ask(args)
  else if (command === 'pair') pair()
  else if (command === 'devices') list()
  else if (command === 'remove') remove(args[0])
  else {
    console.log(HELP)
    process.exitCode = command === undefined || command === '--help' ? 0 : 1
  }
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
