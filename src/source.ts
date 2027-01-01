import type { Given } from './given.ts'

export interface Agent {
  id: string
  title: string
  repo: string
  worktree: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  updatedAt: number
  /** The last it said, when the list has it. */
  said?: string
}
export interface Place {
  path: string; branch: string; repo: string; name: string; pr: number
  /** For `close`. How many agents it has, how many workspaces hang from it, how many terminals of its own are open, and whether it has to stay whatever happens. */
  agents?: number; children?: number; terminals?: number; fixed?: boolean
}
export interface Entry {
  kind: string
  role?: string
  text?: string
  /** A question the agent has on screen and waits for. */
  pending?: boolean
  /** Set when `Source.answer` can answer that question, with the answers it takes. */
  id?: string
  options?: string[]
  /** What explains each of `options`, in their order. */
  subs?: string[]
  /** All it asks, when it is more than one question, takes several options or takes no other words. */
  steps?: Asked[]
  /** It asks to be let do something. Words instead of a yes are a no. */
  permission?: boolean
  /** Those of `options` that need the whole push, besides the ones their words give away. */
  risky?: string[]
}
export interface Asked { question: string; options: string[]; subs?: string[]; /** Takes more than one option. */ several?: boolean; /** Takes only its options. */ fixed?: boolean }
/** The descriptions of some options, when any of them has one. */
export const subsOf = (options: any[]) => (options.some(o => o.description) ? { subs: options.map(o => String(o.description ?? '')) } : {})
/** The answer to one question: which of its options, by their place, and own words. */
export interface Reply { options: number[]; text?: string; /** They go with the words, which then say where they are. */ files?: Given[] }

/** Where a new agent can work. The id means something only to its source. One that was put away is only found by its name. */
export interface Repo { id: string; name: string; hidden?: boolean; /** Its folder, when it is on this machine. */ path?: string }
/** A program that agents run in, and what it can think with. `group` is who serves a model, when there are several. */
export interface Program { id: string; name: string }
export interface Model { id: string; name: string; group?: string; efforts: string[] }
/** How to start an agent, besides where and with what task. `resume` comes from the `Unsure` of an earlier try. */
export interface Start { program?: string; model?: string; effort?: string; resume?: string; /** The task alone, to name the workspace after it, when the words for the agent have more. */ name?: string }

/** The request does not fit the state of things. */
export class Conflict extends Error {}
/** Nobody knows whether the agent started, so starting it again could make two. `resume` asks the source about that same try. */
export class Unsure extends Error {
  resume?: string
  constructor(message: string, resume?: string) { super(message); this.resume = resume }
}

/** A program that runs agents. The deck reads their chats in it and answers there. */
export interface Source {
  agents(): Promise<Agent[]>
  places(): Promise<Map<string, Place>>
  read(agent: string): Promise<Entry[]>
  send(agent: string, text: string): Promise<void>
  /** The folder of this machine where a chat keeps what it draws. */
  folder?(agent: string): string
  /** Answers what is on screen by its id, with one reply for each question. Leave it out when only the program's own window can. */
  answer?(agent: string, question: string, replies: Reply[]): Promise<void>
  /** With `create`, where it can start an agent. Leave both out when it cannot. */
  repos?(): Promise<Repo[]>
  /**
   * Starts an agent in a new workspace. It resolves once the agent has the task, with the agent's id,
   * or with none when `agents` will never list it.
   */
  create?(repo: string, task: string, start?: Start): Promise<string>
  /** What `create` can start. Leave both out when there is nothing to choose. */
  programs?(): Promise<Program[]>
  /** `partial` when it was cut short. */
  models?(program: string): Promise<{ models: Model[]; partial?: boolean }>
  /** Puts a folder of this machine in `repos`, and gives its id. The same one twice is not an error. */
  addRepo?(path: string): Promise<string>
  /** Closes a workspace. It must refuse rather than lose work. */
  close?(worktree: string): Promise<void>
}
