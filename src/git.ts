import { run } from './run.ts'

export const git = async (path: string, ...args: string[]) => (await run(['git', '--no-optional-locks', '-C', path, ...args])).trim()

/** The usual one goes first. */
export const remotesOf = async (path: string) => (await git(path, 'remote')).split('\n').filter(Boolean).sort((a, b) => Number(b === 'origin') - Number(a === 'origin'))

/**
 * Where the work of a repo ends up: the main branch of each remote, or the one here when none has it.
 * A remote may not say which one it is. Then it is the `init.defaultBranch` of git, which a repo can set for itself, or a usual name.
 */
export async function mainsOf(path: string) {
  const names = [...new Set([await git(path, 'config', 'init.defaultBranch').catch(() => ''), 'main', 'master', 'trunk', 'develop'])].filter(Boolean)
  const first = async (refs: string[]) => {
    for (const ref of refs) { const found = await git(path, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).catch(() => ''); if (found) return [found] }
    return []
  }
  const far = (await Promise.all((await remotesOf(path)).map(remote => first(['HEAD', ...names].map(name => `refs/remotes/${remote}/${name}`))))).flat()
  return far.length ? far : first(names.map(name => `refs/heads/${name}`))
}
