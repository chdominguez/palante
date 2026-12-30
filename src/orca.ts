import { run } from './run.ts'
import type { Agent, Entry, Place, Source } from './source.ts'

export class Orca implements Source {
  #command: string[]
  constructor(command: string[]) { this.#command = command }

  async #call(...args: string[]) {
    const reply = JSON.parse(await run([...this.#command, ...args, '--json']))
    if (!reply.ok) throw new Error(`orca ${args[0]} ${args[1]}: ${reply.error?.message ?? 'failed'}`)
    return reply.result
  }

  async agents() {
    const { agents } = await this.#call('agent', 'list')
    return agents.filter((a: any) => a.kind === 'chat' && a.orcaSessionId).map((a: any): Agent => ({
      id: a.orcaSessionId,
      title: a.workspace || a.title || '',
      repo: a.repo ?? '',
      worktree: a.worktreeId,
      state: a.state,
      updatedAt: a.updatedAt,
    }))
  }

  async places() {
    const { worktrees } = await this.#call('worktree', 'ps')
    return new Map<string, Place>(worktrees.map((w: any) => [w.worktreeId, {
      path: w.path ?? '',
      branch: (w.branch ?? '').replace('refs/heads/', ''),
      repo: w.repo ?? '',
      name: w.displayName ?? '',
      pr: w.linkedPR?.number ?? 0,
    }]))
  }

  async read(id: string) { return (await this.#call('agent', 'read', id, '--limit', '100')).entries as Entry[] }
  async send(id: string, text: string) { await this.#call('agent', 'send', id, text) }
}
