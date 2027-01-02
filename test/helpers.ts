import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import type { Context, Extraction } from '../src/extract.ts'
import { Engine, type EngineOptions } from '../src/engine.ts'
import type { Agent, Asked, Entry, Model, Place, Reply, Repo, Source, Start } from '../src/source.ts'
import { nameOf } from '../src/orca.ts'
import { Store } from '../src/store.ts'

/** A source in memory: chats are arrays, and sending appends the owner's message. */
export class FakeHost implements Source {
  chats = new Map<string, { agent: Agent; entries: Entry[] }>()
  sent: { id: string; text: string }[] = []
  broken = false
  place: Partial<Place> = {}

  say(id: string, text: string, state: Agent['state'] = 'done') {
    const chat = this.chats.get(id) ?? {
      agent: { id, title: id, repo: 'sample', worktree: `w-${id}`, state, updatedAt: 0 }, entries: [],
    }
    chat.entries.push({ kind: 'message', role: 'assistant', text })
    chat.agent = { ...chat.agent, state, updatedAt: Math.max(Date.now() - 60_000, chat.agent.updatedAt + 1) }
    this.chats.set(id, chat)
  }
  state(id: string, state: Agent['state']) { this.chats.get(id)!.agent.state = state }
  async agents() {
    if (this.broken) throw new Error('down')
    return [...this.chats.values()].map(c => ({ ...c.agent, said: c.entries.findLast(e => e.role === 'assistant')?.text }))
  }
  async places() {
    return new Map<string, Place>([...this.chats.keys()].map(id => [`w-${id}`, { path: '/tmp', branch: `fix/${id}`, repo: 'sample', name: id, pr: 0, agents: 1, ...this.place }]))
  }
  async read(id: string) { return [...this.chats.get(id)!.entries] }
  async send(id: string, text: string) {
    if (this.broken) throw new Error('down')
    this.sent.push({ id, text })
    const chat = this.chats.get(id)!
    chat.entries.push({ kind: 'message', role: 'user', text })
    chat.agent.state = 'working'
  }
}

/** Lets a source answer what its agents ask on screen, and returns the way to ask and the replies that arrived. */
export function answersOnScreen(host: FakeHost) {
  const got: Reply[][] = []
  Object.assign(host, {
    answer: async (id: string, _: string, replies: Reply[]) => {
      got.push(replies)
      host.chats.get(id)!.entries.pop()
      host.state(id, 'working')
    },
  })
  const ask = (id: string, text: string, steps: Asked[]) => {
    host.say(id, text, 'waiting')
    host.chats.get(id)!.entries.push({ kind: 'question', id: `q-${id}`, text: steps[0]!.question, options: steps[0]!.options, pending: true, steps })
  }
  return { ask, got }
}
export const EXPORT: Asked[] = [
  { question: 'Which format do I export?', options: ['CSV', 'Excel'] },
  { question: 'Which columns go in?', options: ['Date', 'Customer', 'Total'], several: true },
  { question: 'Where does the button go?', options: ['At the top', 'In the menu'] },
]

const models = (names: string, efforts: string[] = [], group?: string): Model[] => names.split(', ').map(name => ({ id: name.toLowerCase().replaceAll(' ', '-'), name, efforts, ...(group && { group }) }))
/** Lets a source that starts agents choose their program and model. */
export function thinks(host: FakeHost) {
  const lists: Record<string, Model[]> = {
    claude: models('Opus 5.6, Fable 5.2, Sonnet 5.6, Haiku 5.5, Opus 5.5, Sonnet 5.5, Fable 5.1, Haiku 4.5', ['low', 'medium', 'high', 'xhigh', 'max']),
    codex: models('GPT-6 Luna, GPT-5.6 Luna', ['low', 'high']),
    opencode: [...models('DeepSeek V4.1 Flash, Kimi K3, Qwen 4 Coder, Qwen 3 Coder, a-model-with-a-name-that-is-far-too-long-for-the-pill', ['none', 'high'], 'OpenRouter'), ...models('GLM 5.1', [], 'NanoGPT')],
    claw: [],
  }
  Object.assign(host, {
    programs: async () => [['claude', 'Claude'], ['codex', 'Codex'], ['opencode', 'OpenCode'], ['claw', 'OpenClaw']].map(([id, name]) => ({ id, name })),
    models: async (id: string) => ({ models: lists[id] }),
  })
}

/** Lets a source start agents, in repos that are hidden when the name starts with a dot, except the ones `refuse` has a reason for. */
export function creates(host: FakeHost, repos: string[], refuse: (task: string) => Error | undefined = () => undefined, ms = 0) {
  const started: [repo: string, task: string, start: Start][] = [], added: Repo[] = []
  Object.assign(host, {
    repos: async () => [...repos.map(name => ({ id: name, name, hidden: name.startsWith('.') })), ...added],
    addRepo: async (path: string) => {
      const name = basename(path)
      added.push({ id: name, name, path })
      return name
    },
    create: async (...args: [string, string, Start]) => {
      started.push(args)
      await wait(ms)
      const reason = refuse(args[1])
      if (reason) throw reason
      const id = nameOf(args[1])
      host.say(id, 'On it.', 'working')
      return id
    },
  })
  return started
}

/** Lets a source close workspaces, unless `refuse` has a reason. */
export function closes(host: FakeHost, refuse = () => '') {
  const closed: string[] = []
  Object.assign(host, {
    close: async (worktree: string) => {
      if (refuse()) throw new Error(refuse())
      closed.push(worktree)
      host.chats.delete(worktree.slice(2))
    },
  })
  return closed
}

/** Reads "Q: question | *option | !risky option" and "LEFT: thing | thing": enough to stand in for a model. */
export async function fakeExtract({ message, asked }: Context): Promise<Extraction> {
  const [question, ...labels] = (message.match(/Q: (.*)/)?.[1] ?? '').split(' | ')
  const options = labels.map(l => ({ label: l.replace(/^[*!]+/, ''), risky: l.includes('!') }))
  const left = message.match(/LEFT: (.*)/)?.[1]?.split(' | ') ?? []
  return {
    outcome: question ? 'asks' : left.length ? 'unfinished' : 'finished', left,
    decision: question ? {
      question, options, recommended: labels.findIndex(l => l.startsWith('*')), why: '', blocks: '', pr: Number(message.match(/PR (\d+)/)?.[1] ?? 0),
    } : null,
    reply: asked ? message.split('\n')[0]! : '',
  }
}

export function setup(options: Partial<EngineOptions> = {}, extract = fakeExtract) {
  const store = new Store(':memory:')
  const host = new FakeHost()
  const make = () => new Engine(store, { orca: host }, extract, {
    exclude: [], maxAgeDays: 7, language: 'en', undoSeconds: 0.05, laterMinutes: 60, settleMs: 0, inspect: async () => ({ gone: 'merged' }), ...options,
  })
  return { store, host, engine: make(), make }
}
export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** A made-up picture: a sky from one colour to another, with a sun and two hills. */
export function paint(width: number, height: number, [top, low, hill]: [number[], number[], number[]], sun = 0.3) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const far = y > height * (0.62 + 0.06 * Math.sin(x / width * 5)), near = y > height * (0.76 + 0.07 * Math.sin(x / width * 3 + 2))
    const light = Math.hypot(x - width * 0.68, y - height * sun) < width * 0.11, k = y / height
    const at = y * (width * 3 + 1) + 1 + x * 3
    for (let c = 0; c < 3; c++) rows[at + c] = near ? hill[c]! * 0.6 : far ? hill[c]! : light ? 250 : top[c]! + (low[c]! - top[c]!) * k
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** For a test of a computer without Tailscale: on a Mac that has the app, the setup finds it wherever PATH points. */
export const withoutTailscale = { skip: existsSync('/Applications/Tailscale.app') && 'Tailscale is installed here' }
