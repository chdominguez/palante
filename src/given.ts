import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

/** A file that the owner gives to an agent, which reads it on this machine. */
export interface Given { id: string; name: string; path: string }

/** How large a file may be, and how long it stays. */
export interface GivenLimits { attachMB: number; attachDays: number }

/** A file that is not here, or not any more. The card it was for is still open. */
export class Missing extends Error {}

/** The path goes among the words for the agent, so the name has nothing that breaks a line or a path. */
function safe(name: string) {
  const clean = name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-')
    // With nothing left before its ending, that still says what it is.
    .replace(/^[.-]*-(?=\.[^.-]+$)/, 'file').replace(/^[.-]+/, '') || 'file'
  return clean.length > 60 ? clean.slice(0, 50) + extname(clean).slice(0, 10) : clean
}

/** Each file has a folder of its own, named by its id. */
export class Givens {
  #folder: string
  #keep: number
  readonly maxMB: number
  constructor(stateDir: string, { attachMB = 100, attachDays = 30 }: Partial<GivenLimits> = {}) {
    this.maxMB = attachMB
    this.#keep = attachDays * 86_400_000
    this.#folder = join(stateDir, 'given')
    this.#sweep()
    setInterval(() => this.#sweep(), 86_400_000).unref()
  }

  /** Written as it arrives, so its size takes no memory. What breaks off leaves nothing. */
  async add(name: string, bytes: AsyncIterable<Buffer>): Promise<Given> {
    const id = randomUUID(), folder = join(this.#folder, id), path = join(folder, safe(name))
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    try {
      await writeFile(path, bytes, { mode: 0o600 })
      if (!statSync(path).size) throw new Missing('Empty file')
    } catch (error) {
      rmSync(folder, { recursive: true, force: true })
      throw error
    }
    return { id, name: safe(name), path }
  }

  /** Those that a client names, by their ids and never by a path. */
  find(files: unknown): Given[] {
    if (files === undefined) return []
    if (!Array.isArray(files)) throw new Missing('Files go in a list')
    return files.map(file => {
      const id = file?.id, folder = typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) && join(this.#folder, id)
      const name = folder && existsSync(folder) && readdirSync(folder)[0]
      if (!name) throw new Missing('No such file')
      return { id, name, path: join(folder, name) }
    })
  }

  #sweep() {
    if (!existsSync(this.#folder)) return
    for (const id of readdirSync(this.#folder)) {
      const folder = join(this.#folder, id)
      if (Date.now() - statSync(folder).mtimeMs > this.#keep) rmSync(folder, { recursive: true, force: true })
    }
  }
}

/** The words for an agent, with where the files are. */
export const withFiles = (text: string, files: Given[] | undefined, language: 'en' | 'es') =>
  files?.length ? `${text}\n\n${language === 'es' ? 'Archivos adjuntos' : 'Attached files'}:\n${files.map(f => `- ${f.path}`).join('\n')}` : text
