import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { run } from '../src/run.ts'

/** Stands in for ssh: every host is the folder `hosts`, whose repos are bare. It can be slow, or say something and fail. */
export function sshTo(folder: string, hosts: string) {
  const program = join(folder, 'ssh'), words = join(folder, 'ssh-says'), pause = join(folder, 'ssh-waits')
  mkdirSync(hosts, { recursive: true })
  const set = (path: string, text: string) => (text ? writeFileSync(path, text) : rmSync(path, { force: true }))
  writeFileSync(program, `#!/bin/sh
if [ -f '${words}' ]; then cat '${words}' >&2; exit 255; fi
if [ -f '${pause}' ]; then sleep "$(cat '${pause}')"; fi
for last; do :; done
cd '${hosts}' && eval "$(printf %s "$last" | sed "s#'/#'#")"
`)
  chmodSync(program, 0o755)
  process.env.GIT_SSH_COMMAND = program
  process.env.GIT_SSH_VARIANT = 'simple'
  return {
    say: (text: string) => set(words, text),
    wait: (seconds: number) => set(pause, seconds ? String(seconds) : ''),
    /** A repo with one file, or with nothing at all. */
    async make(name: string, empty = false, submodule?: string) {
      const work = join(folder, 'work', name), bare = join(hosts, `${name}.git`), git = (...args: string[]) => run(['git', '-C', work, ...args])
      mkdirSync(work, { recursive: true })
      await git('init', '-q', '-b', 'main')
      if (!empty) {
        writeFileSync(join(work, 'a.txt'), 'a')
        await git('add', '.')
        if (submodule) {
          writeFileSync(join(work, '.gitmodules'), `[submodule "part"]\n\tpath = part\n\turl = ${submodule}\n`)
          await git('add', '.')
          await git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},part`)
        }
        await git('-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'One')
      }
      await run(['git', 'clone', '-q', '--bare', work, bare])
    },
  }
}
