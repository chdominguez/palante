export interface Agent {
  id: string
  title: string
  repo: string
  worktree: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  updatedAt: number
}
export interface Place { path: string; branch: string; repo: string; name: string; pr: number }
export interface Entry {
  kind: string
  role?: string
  text?: string
  /** A question the agent has on screen and waits for. */
  pending?: boolean
  /** Set when `Source.answer` can answer that question, with the answers it takes. */
  id?: string
  options?: string[]
}

/** A program that runs agents. The deck reads their chats in it and answers there. */
export interface Source {
  agents(): Promise<Agent[]>
  places(): Promise<Map<string, Place>>
  read(agent: string): Promise<Entry[]>
  send(agent: string, text: string): Promise<void>
  /** Answers a question on screen by its id. Leave it out when only the program's own window can. */
  answer?(agent: string, question: string, answer: string): Promise<void>
}
