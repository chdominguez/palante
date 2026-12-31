import { randomUUID } from 'node:crypto'
import { run } from './run.ts'
import type { Agent, Entry, Place, Source } from './source.ts'

/** The only version of its interface this was tried against. The server refuses any other. */
const PROTOCOL = '2'
/** What a card shows of a question. A longer command is approved where all of it can be read. */
const VISIBLE = 140
const ALLOW = { en: ['Allow', 'Don\'t allow'], es: ['Permitir', 'No permitir'] }

export interface T3Options { command: string[]; url: string; language: 'en' | 'es' }

/** T3 Code, through the interface its own apps use. */
export class T3 implements Source {
  #options: T3Options
  /** Lives in memory and for a day. The `t3` command gives another to whoever owns this computer. */
  #token?: Promise<string>
  constructor(options: T3Options) { this.#options = options }

  #session() {
    // Only these two: the default ones also open terminals and files.
    const issue = ['auth', 'session', 'issue', '--scope', 'orchestration:read', '--scope', 'orchestration:operate', '--ttl', '1d', '--label', 'palante', '--token-only']
    this.#token ??= run([...this.#options.command, ...issue]).then(out => out.trim(), error => { this.#token = undefined; throw error })
    return this.#token
  }

  async #call(path: string, method = 'GET', again = true): Promise<any> {
    const response = await fetch(`${this.#options.url}${path}`, {
      method, signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${await this.#session()}`, 'x-t3-orchestration-protocol': PROTOCOL },
    })
    if (response.status === 401 && again) {
      this.#token = undefined
      return this.#call(path, method, false)
    }
    if (!response.ok) throw new Error(`T3 Code answered ${response.status} to ${path.split('/').slice(0, 4).join('/')}`)
    return response.json()
  }

  /** Changes go through its socket, one request each, in the JSON of Effect RPC. */
  async #dispatch(command: Record<string, unknown>) {
    const { ticket } = await this.#call('/api/auth/websocket-ticket', 'POST')
    const socket = new WebSocket(`${this.#options.url.replace(/^http/, 'ws')}/ws?orchestrationProtocol=${PROTOCOL}&wsTicket=${encodeURIComponent(ticket)}`)
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('T3 Code did not answer')), 20_000)
        const end = (error?: Error) => { clearTimeout(timer); error ? reject(error) : resolve() }
        socket.onopen = () => socket.send(JSON.stringify({
          _tag: 'Request', id: '1', tag: 'orchestration.dispatchCommand', payload: { commandId: randomUUID(), ...command }, headers: [],
        }))
        socket.onmessage = ({ data }) => {
          for (const reply of [JSON.parse(String(data))].flat()) {
            if (reply._tag === 'Exit') end(reply.exit._tag === 'Success' ? undefined : new Error('T3 Code refused the answer'))
            else if (reply._tag === 'Defect' || reply._tag === 'ClientProtocolError') end(new Error('T3 Code did not understand the answer'))
          }
        }
        socket.onerror = socket.onclose = () => end(new Error('T3 Code closed the connection'))
      })
    } finally { socket.close() }
  }

  /** The threads of the owner, without those that agents start for themselves. */
  async #threads(): Promise<{ thread: any; project: any }[]> {
    const { projects, threads } = await this.#call('/api/orchestration/shell')
    const folders = new Map<string, any>(projects.map((p: any) => [p.id, p]))
    return threads.filter((t: any) => !t.lineage?.parentThreadId && !t.archivedAt && !t.settledAt && !t.deletedAt)
      .map((thread: any) => ({ thread, project: folders.get(thread.projectId) }))
  }

  async agents() {
    return (await this.#threads()).map(({ thread, project }): Agent => ({
      id: thread.id,
      title: thread.title,
      repo: project?.title ?? '',
      worktree: thread.id,
      state: thread.pendingRuntimeRequest ? 'waiting' : ['idle', 'completed', 'failed', 'cancelled', 'interrupted', 'rolled_back'].includes(thread.status) ? 'done' : 'working',
      updatedAt: Date.parse(thread.updatedAt),
    }))
  }

  async places() {
    return new Map<string, Place>((await this.#threads()).map(({ thread, project }) => [thread.id, {
      path: thread.worktreePath ?? project?.workspaceRoot ?? '',
      branch: thread.branch ?? '',
      repo: project?.title ?? '',
      name: thread.title,
      pr: thread.pullRequests.at(-1)?.number ?? 0,
    }]))
  }

  async #items(id: string): Promise<any[]> {
    return (await this.#call(`/api/orchestration/threads/${encodeURIComponent(id)}`)).projection.turnItems
  }

  async read(id: string) {
    return (await this.#items(id)).flatMap((item): Entry[] => {
      const pending = item.status === 'waiting'
      switch (item.type) {
        case 'user_message': return [{ kind: 'message', role: 'user', text: item.text }]
        case 'assistant_message': return [{ kind: 'message', role: 'assistant', text: item.text }]
        case 'user_input_request': {
          const [question, ...more] = item.questions
          // Several go together, and a secret or a link is not for a card.
          const simple = !more.length && !question.multiSelect && !item.userOnly
          return [{
            kind: 'question', pending, text: item.questions.map((q: any) => q.question).join('\n'),
            options: simple ? question.options.map((o: any) => o.label) : [], id: simple ? item.requestId : undefined,
          }]
        }
        case 'approval_request': {
          const what = item.prompt ?? item.reason ?? '', [allow, deny] = ALLOW[this.#options.language] as [string, string]
          return [{
            kind: 'question', pending, text: `${allow}? ${what || item.requestKind}`, options: [allow, deny], risky: [allow],
            id: what && what.length <= VISIBLE && !what.includes('\n') ? item.requestId : undefined,
          }]
        }
        default: return []
      }
    })
  }

  async send(id: string, text: string) {
    await this.#dispatch({
      type: 'message.dispatch', threadId: id, messageId: randomUUID(), text, attachments: [], createdBy: 'user', creationSource: 'web',
      deliveryIntent: 'auto', dispatchMode: { type: 'start_immediately' },
    })
  }

  async answer(id: string, request: string, answer: string) {
    const item = (await this.#items(id)).find(i => i.requestId === request)
    if (!item) throw new Error('T3 Code has no such question')
    const [allow, deny] = ALLOW[this.#options.language]
    await this.#dispatch({
      type: 'runtime-request.respond', threadId: id, requestId: request,
      ...(item.type === 'user_input_request' ? { answers: { [item.questions[0].id]: answer } }
        : answer === allow ? { decision: 'accept' }
        // Words instead of a yes are a no with its reason.
        : { decision: 'decline', ...(answer === deny ? {} : { feedback: answer }) }),
    })
  }
}
