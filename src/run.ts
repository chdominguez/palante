import { execFile } from 'node:child_process'

export interface RunOptions { input?: string; cwd?: string; timeout?: number }

/** Runs a program without a shell and returns its stdout. */
export function run(command: string[], { input, cwd, timeout = 30_000 }: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command[0]!, command.slice(1), { cwd, timeout, maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout)
      // The arguments can hold private text, so the error names only the program.
      reject(Object.assign(new Error(`${command[0]} failed: ${(stderr || stdout || String(error.code ?? error.signal)).trim().slice(0, 300)}`), { stdout }))
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(input ?? '')
  })
}
