#!/usr/bin/env node
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { inboxToken, loadConfig } from './config.ts'
import { Engine } from './engine.ts'
import { commandExtractor, plainExtractor } from './extract.ts'
import { Orca } from './orca.ts'
import { createApp } from './server.ts'
import { SignIn } from './signin.ts'
import { Store } from './store.ts'
import { httpTranscriber } from './voice.ts'

const HELP = `decklane serve
decklane ask <question> [--option <label>]... [--risky <label>]... [--recommend <n>]
             [--why <text>] [--blocks <text>] [--title <text>] [--text <text>] [--pr <n>] [--no-wait]`

function serve() {
  const config = loadConfig()
  mkdirSync(config.stateDir, { recursive: true, mode: 0o700 })
  const store = new Store(join(config.stateDir, 'decklane.db'))
  const engine = new Engine(
    store,
    config.orca && new Orca(config.orca.command),
    config.extractor ? commandExtractor(config.extractor, config.owner) : plainExtractor,
    { exclude: [], maxAgeDays: 7, ...config.orca, language: config.language, undoSeconds: config.undoSeconds, laterMinutes: config.laterMinutes },
  )
  const app = createApp({
    config, store, engine, token: inboxToken(config.stateDir), web: join(import.meta.dirname, '../web'),
    signIn: config.signIn && new SignIn(store, config.origin, config.logins, config.signIn),
    transcribe: config.transcriber ? httpTranscriber(config.transcriber, config.language) : undefined,
  })
  // Loopback only: the login header is trusted, so nothing but the local proxy may reach this port.
  app.listen(config.port, '127.0.0.1', () => console.log(`decklane on 127.0.0.1:${config.port}, open ${config.origin}`))
  engine.tick()
  const timer = setInterval(() => engine.tick(), 4000)
  const stop = () => { clearInterval(timer); engine.stop(); app.close(); app.closeAllConnections(); store.close(); process.exit(0) }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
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
  else {
    console.log(HELP)
    process.exitCode = command === undefined || command === '--help' ? 0 : 1
  }
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
