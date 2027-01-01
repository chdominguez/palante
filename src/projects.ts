import { mkdir, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, normalize } from 'node:path'
import { run } from './run.ts'

/** Where a project goes, from what somebody wrote. It is one plain word, so it cannot leave the folder it goes in. */
export const slug = (name: string) =>
  name.normalize('NFD').replace(/(?<=[a-z])\p{M}+/giu, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}._]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60)

const git = async (path: string, ...args: string[]) => (await run(['git', '-C', path, ...args])).trim()
const isFolder = (path: string) => stat(path).then(s => s.isDirectory(), () => false)

/** free: nothing there, or an empty folder. repo: agents can work in it. plain: there is something, and no commit to start from. */
export async function lookAt(path: string): Promise<'free' | 'repo' | 'plain'> {
  if (!await stat(path).catch(() => undefined)) return 'free'
  if (!await isFolder(path)) return 'plain'
  // Its own repo, and not one that it is inside of or a workspace of another.
  if (await isFolder(join(path, '.git'))) return git(path, 'rev-parse', '--verify', '--quiet', 'HEAD').then(() => 'repo' as const, () => 'plain' as const)
  return (await readdir(path)).length ? 'plain' : 'free'
}

/** The folder that a path means, or none. */
export async function folderAt(written: string) {
  const path = normalize(written.replace(/^~(?=\/|$)/, homedir())).replace(/(?<=.)\/+$/, '')
  return isAbsolute(path) && await isFolder(path) ? realpath(path) : undefined
}

/** A folder with git and a first commit, which a workspace needs to start from. Called again, it goes on from where it was cut. */
export async function makeProject(path: string) {
  await mkdir(path, { recursive: true })
  if (!await isFolder(join(path, '.git'))) await git(path, 'init', '--quiet', `--initial-branch=${await git(path, 'config', 'init.defaultBranch').catch(() => '') || 'main'}`)
  if (await git(path, 'rev-parse', '--verify', '--quiet', 'HEAD').then(() => true, () => false)) return
  const known = await git(path, 'config', 'user.email').catch(() => '')
  await git(path, ...(known ? [] : ['-c', 'user.name=palante', '-c', 'user.email=palante@localhost']), '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '--no-verify', '-m', 'Start')
}

/** The repos of the folder of projects that are not in the list yet. */
export async function unlisted(root: string, listed: string[]) {
  const have = new Set(await Promise.all(listed.map(p => realpath(p).catch(() => p))))
  const names = await readdir(root, { withFileTypes: true }).catch(() => [])
  const found = await Promise.all(names.filter(n => n.isDirectory() && !n.name.startsWith('.')).map(async n => {
    const path = await realpath(join(root, n.name))
    return !have.has(path) && await isFolder(join(path, '.git')) && await lookAt(path) === 'repo' ? [{ path, name: basename(path) }] : []
  }))
  return found.flat()
}
