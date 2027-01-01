import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { answerOnScreen, onScreen, type Pairing } from './orca-phone.ts'
import { run } from './run.ts'
import { Unsure, type Agent, type Entry, type Model, type Place, type Reply, type Repo, type Source, type Start } from './source.ts'

class Refused extends Error {
  reason: string
  resume?: string
  unsure: boolean
  models?: any[]
  unsupported: boolean
  constructor(what: string, error?: any) {
    const reason = error?.message ?? 'failed'
    super(`${what}: ${reason}`)
    this.reason = reason
    this.unsure = error?.data?.launchOutcome === 'unknown' || error?.code === 'agent_session_operation_unknown'
    this.resume = error?.data?.operationId
    this.models = error?.data?.models
    this.unsupported = error?.code === 'capability_unsupported'
  }
}

/** A name for the workspace: the first words of the task. */
export const nameOf = (task: string) =>
  task.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g)?.slice(0, 5).join('-').slice(0, 40).replace(/-$/, '') || 'task'

export class Orca implements Source {
  #command: string[]
  #agent?: string
  /** Set only when it is paired: without it, the questions on screen are answered in Orca. */
  answer?: Source['answer']
  #pairing?: Pairing
  constructor(command: string[], agent?: string, pairing?: Pairing) {
    this.#command = command
    this.#agent = agent
    this.#pairing = pairing
    if (pairing) this.answer = (id: string, question: string, replies: Reply[]) => answerOnScreen(pairing, id, question, replies)
  }

  async #call(args: string[], timeout?: number) {
    // A refusal is JSON on stdout too, with a failed exit.
    const out = await run([...this.#command, ...args, '--json'], { timeout }).catch(error => {
      if (error.stdout?.trimStart().startsWith('{')) return error.stdout as string
      throw error
    })
    const reply = JSON.parse(out)
    if (!reply.ok) throw new Refused(`orca ${args[0]} ${args[1]}`, reply.error)
    return reply.result
  }

  async agents() {
    const { agents } = await this.#call(['agent', 'list'])
    return agents.filter((a: any) => a.kind === 'chat' && a.orcaSessionId).map((a: any): Agent => ({
      id: a.orcaSessionId,
      title: a.workspace || a.title || '',
      repo: a.repo ?? '',
      worktree: a.worktreeId,
      state: a.state,
      updatedAt: a.updatedAt,
      said: a.lastAssistantMessage ?? '',
    }))
  }

  async places() {
    const { worktrees } = await this.#call(['worktree', 'ps'])
    return new Map<string, Place>(worktrees.map((w: any) => [w.worktreeId, {
      path: w.path ?? '',
      branch: (w.branch ?? '').replace('refs/heads/', ''),
      repo: w.repo ?? '',
      name: w.displayName ?? '',
      pr: w.linkedPR?.number ?? 0,
      agents: w.agents?.length ?? 0,
      children: w.childWorktreeIds?.length ?? 0,
      // The ones that no agent of the list runs in: a server or a long job.
      terminals: Math.max(0, (w.liveTerminalCount ?? 0) - (w.agents ?? []).filter((a: any) => !String(a.paneKey).startsWith('structured-agent-session')).length),
      // The checkout of the repo itself, a plain folder, or the home of a bot. Not what a bot started for the owner.
      fixed: w.workspaceKind !== 'git' || w.isMainWorktree !== false || !!w.defaultBranch || !!w.botHome,
    }]))
  }

  async read(id: string) {
    const { entries } = await this.#call(['agent', 'read', id, '--limit', '100']) as { entries: Entry[] }
    const at = entries.findLastIndex(e => e.kind === 'question' && e.pending)
    if (at < 0 || !this.#pairing) return entries
    const asked = await onScreen(this.#pairing, id).catch(error => void console.error('orca, as a phone:', error.message))
    if (!asked) return entries
    const [first, ...rest] = asked.steps
    const plain = !rest.length && !first!.several && !first!.fixed
    return entries.with(at, { ...entries[at]!, id: asked.id, text: first!.question, options: first!.options, ...(first!.subs && { subs: first!.subs }), ...(!plain && { steps: asked.steps }) })
  }
  /** Orca names it after the chat, in the folder of its settings. */
  folder(id: string) { return join(process.env.XDG_CONFIG_HOME || join(homedir(), process.platform === 'darwin' ? 'Library/Application Support' : '.config'), 'orca/chat-scratch', createHash('sha256').update(id).digest('hex').slice(0, 32)) }
  async send(id: string, text: string) { await this.#call(['agent', 'send', id, text]) }

  async repos(): Promise<Repo[]> {
    const { repos } = await this.#call(['repo', 'list'])
    const git = repos.filter((r: any) => r.kind === 'git')
    // Two with one name are told apart by the folder they are in.
    const twice = (r: any) => git.filter((other: any) => other.displayName === r.displayName).length > 1
    return git.map((r: any): Repo => ({ id: r.id, name: twice(r) ? `${r.displayName} (${basename(dirname(r.path))})` : r.displayName, hidden: !!r.hiddenAt, path: r.path }))
  }
  async addRepo(path: string) { return (await this.#call(['repo', 'add', '--path', path])).repo.id as string }

  /** The one of the config goes first, or else the one that Orca puts first. */
  async programs() {
    const { agents } = await this.#call(['agent', 'installed'])
    return agents.map((a: any) => ({ id: a.id as string, name: a.name as string })).sort((a: any, b: any) => Number(b.id === this.#agent) - Number(a.id === this.#agent))
  }
  async models(program: string) {
    let partial = false
    const { models } = await this.#call(['agent', 'models', '--agent', program], 60_000).catch(error => {
      // Out of patience with a slow one, Orca still says those that it knows.
      if (error instanceof Refused && error.models?.length) return partial = true, { models: error.models }
      // This one takes no model.
      if (error instanceof Refused && error.unsupported) return { models: [] }
      throw error
    })
    return {
      partial,
      // Another name for one that is in the list is left out.
      models: models.filter((m: any) => !m.resolvedModel || m.resolvedModel === m.id || !models.some((o: any) => o.id === m.resolvedModel)).map((m: any): Model => {
        const [group, name] = m.label?.match(/^(.+?) \/ (.+)$/)?.slice(1) ?? [undefined, m.label || m.id]
        return { id: m.id, name, ...(group && { group }), efforts: (m.efforts ?? []).map((e: any) => e.value).filter((e: string) => e !== 'default') }
      }),
    }
  }

  async create(repo: string, task: string, { program = this.#agent, model, effort, resume, name = task }: Start = {}) {
    program ??= (await this.programs())[0]?.id
    if (!program) throw new Error('Orca finds no program to run an agent')
    let launch: any
    try {
      const { launch: result } = await this.#call([
        'worktree', 'create', '--repo', `id:${repo}`, '--name', nameOf(name), '--no-parent',
        // As one argument: a task may start with dashes.
        '--agent', program, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), '--surface', 'chat', `--prompt=${task}`, ...(resume ? ['--retry-launch', resume] : []),
      ], 300_000)
      launch = result
    } catch (error) {
      // The owner reads this one.
      if (error instanceof Refused && !error.unsure) throw new Error(error.reason)
      throw new Unsure((error as Error).message, (error as Refused).resume)
    }
    // The list names a chat by its session, not by the handle.
    const { kind, sessionId } = launch?.outcome ?? {}, prompt = launch?.prompt?.outcome
    if (kind === 'structured' && prompt === 'not-delivered') await this.send(sessionId, task).catch(error => { throw new Unsure(error.message) })
    else if (prompt !== 'journaled' && prompt !== 'handed-to-terminal') throw new Unsure('orca worktree create: no word that the agent got the task')
    return kind === 'structured' ? sessionId as string : ''
  }

  /** Never forced: Orca refuses over anything that would be lost. The branch stays. */
  async close(worktree: string) {
    await this.#call(['worktree', 'rm', '--worktree', `id:${worktree}`], 120_000).catch(error => { throw error instanceof Refused ? new Error(error.reason) : error })
  }
}
