import type { Context, Extraction } from '../src/extract.ts'
import { Engine, type EngineOptions } from '../src/engine.ts'
import type { Agent, Asked, Entry, Place, Reply, Source } from '../src/source.ts'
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

/** Lets a source start agents, in repos that are hidden when the name starts with a dot, except the ones `refuse` has a reason for. */
export function creates(host: FakeHost, repos: string[], refuse: (task: string) => Error | undefined = () => undefined, ms = 0) {
  const started: string[][] = []
  Object.assign(host, {
    repos: async () => repos.map(name => ({ id: name, name, hidden: name.startsWith('.') })),
    create: async (...args: string[]) => {
      started.push(args)
      await wait(ms)
      const reason = refuse(args[1]!)
      if (reason) throw reason
      const id = nameOf(args[1]!)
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
