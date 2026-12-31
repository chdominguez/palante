import { basename, dirname } from 'node:path'
import { answerOnScreen, onScreen, type Pairing } from './orca-phone.ts'
import { run } from './run.ts'
import { Unsure, type Agent, type Entry, type Place, type Reply, type Repo, type Source } from './source.ts'

class Refused extends Error {
  reason: string
  resume?: string
  unsure: boolean
  constructor(what: string, error?: any) {
    const reason = error?.message ?? 'failed'
    super(`${what}: ${reason}`)
    this.reason = reason
    this.unsure = error?.data?.launchOutcome === 'unknown' || error?.code === 'agent_session_operation_unknown'
    this.resume = error?.data?.operationId
  }
}

/** A name for the workspace: the first words of the task. */
export const nameOf = (task: string) =>
  task.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g)?.slice(0, 5).join('-').slice(0, 40).replace(/-$/, '') || 'task'

export class Orca implements Source {
  #command: string[]
  #agent: string
  /** Set only when it is paired: without it, the questions on screen are answered in Orca. */
  answer?: Source['answer']
  #pairing?: Pairing
  constructor(command: string[], agent = 'claude', pairing?: Pairing) {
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
    return entries.with(at, { ...entries[at]!, id: asked.id, text: first!.question, options: first!.options, ...(!plain && { steps: asked.steps }) })
  }
  async send(id: string, text: string) { await this.#call(['agent', 'send', id, text]) }

  async repos(): Promise<Repo[]> {
    const { repos } = await this.#call(['repo', 'list'])
    const git = repos.filter((r: any) => r.kind === 'git')
    // Two with one name are told apart by the folder they are in.
    const twice = (r: any) => git.filter((other: any) => other.displayName === r.displayName).length > 1
    return git.map((r: any): Repo => ({ id: r.id, name: twice(r) ? `${r.displayName} (${basename(dirname(r.path))})` : r.displayName, hidden: !!r.hiddenAt }))
  }

  async create(repo: string, task: string, resume?: string) {
    let launch: any
    try {
      const { launch: result } = await this.#call([
        'worktree', 'create', '--repo', `id:${repo}`, '--name', nameOf(task), '--no-parent',
        // As one argument: a task may start with dashes.
        '--agent', this.#agent, '--surface', 'chat', `--prompt=${task}`, ...(resume ? ['--retry-launch', resume] : []),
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
