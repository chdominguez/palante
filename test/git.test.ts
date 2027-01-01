import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { inspect } from '../src/closing.ts'
import { makeProject } from '../src/projects.ts'
import { readPull } from '../src/pull.ts'

// Nobody has to call it origin and main, nor use GitHub: there is no `gh` here.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'palante-git-')))
after(() => rmSync(root, { recursive: true }))
Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_CONFIG_SYSTEM: '/dev/null', PATH: '/usr/bin:/bin' })
writeFileSync(process.env.GIT_CONFIG_GLOBAL!, '[user]\n name = Sam\n email = sam@example.com\n[init]\n defaultBranch = trunk\n')
const git = (path: string, ...args: string[]) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** A repo and a workspace of it with a commit of its own, pushed. */
function work(name: string, remote: string, main: string, says: boolean) {
  const far = join(root, `${name}.git`), here = join(root, name), tree = join(root, `${name}-tree`)
  git(root, 'init', '-q', '--bare', '-b', main, far)
  git(root, 'init', '-q', '-b', main, here)
  git(here, 'remote', 'add', remote, far)
  git(here, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(here, 'push', '-q', remote, main)
  if (says) git(here, 'remote', 'set-head', remote, main)
  git(here, 'worktree', 'add', '-q', '-b', 'topic', tree)
  writeFileSync(join(tree, 'one'), 'one\n')
  git(tree, 'add', '.')
  git(tree, 'commit', '-qm', 'Add one')
  git(tree, 'push', '-q', remote, 'topic')
  return { far, here, tree }
}

for (const [name, remote, main, says] of [['usual', 'origin', 'main', true], ['silent', 'origin', 'trunk', false], ['renamed', 'upstream', 'stable', true], ['flow', 'company', 'develop', false]] as const) {
  test(`a workspace of ${remote}/${main} is merged once its work is there`, async () => {
    const { here, tree } = work(name, remote, main, says)
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'unmerged', count: 1 })
    // All of it in one commit of theirs, as a server does it.
    git(here, 'merge', '-q', '--squash', 'topic')
    git(here, 'commit', '-qm', 'Add one (#1)')
    git(here, 'push', '-q', remote, main)
    assert.deepEqual(await inspect(tree, 'topic'), { gone: 'merged' })
    writeFileSync(join(tree, 'two'), 'two\n')
    git(tree, 'add', '.')
    git(tree, 'commit', '-qm', 'Add two')
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'unpushed', count: 1 })
  })
}

test('a request on another server than GitHub has its changes', async () => {
  const { far, tree } = work('forge', 'upstream', 'stable', true)
  git(far, 'update-ref', 'refs/merge-requests/12/head', git(tree, 'rev-parse', 'HEAD'))
  const { diff, ...pull } = await readPull(tree, 12)
  assert.deepEqual(pull, { number: 12, title: 'Add one', url: '', files: 1, add: 1, del: 0, checks: [] })
  assert.deepEqual(diff.map(f => [f.path, f.add]), [['one', 1]])
  await assert.rejects(readPull(tree, 13), /gh/, 'the changes of the workspace are not the ones of another request')
})

test('a new project starts on the branch that git is set to', async () => {
  await makeProject(join(root, 'new'))
  assert.equal(git(join(root, 'new'), 'branch', '--show-current'), 'trunk')
})
