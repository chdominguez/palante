import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const cli = join(import.meta.dirname, '../../src/cli.ts')

/** The server is a program of its own, and the command of the clone this folder is in does the work. */
async function palante(...args) {
  try {
    return (await run('node', [cli, ...args], { timeout: 20_000 })).stdout
  } catch (error) {
    throw new Error(error.stderr?.match(/Error: (.*)/)?.[1] ?? (error.stderr?.trim().split('\n')[0] || error.message))
  }
}
const status = async () => JSON.parse(await palante('status', '--json'))

export default function activate(orca) {
  orca.panels.handle('status', status)
  orca.panels.handle('start', async () => { await palante('start'); return status() })
  orca.panels.handle('pair', async () => JSON.parse(await palante('pair', '--json')))
}
