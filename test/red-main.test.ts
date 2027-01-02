import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'

type Case = { second?: string, before?: string, green?: number, labels?: string }

/** A repo whose last two commits are of pull request 7, and a GitHub that answers what the case says. */
function red(t: TestContext, { second = 'failure', before = 'success', green = 0, labels = '' }: Case) {
  const folder = mkdtempSync(join(tmpdir(), 'red-')), repo = join(folder, 'repo')
  t.after(() => rmSync(folder, { recursive: true }))
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(folder, 'origin')])
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('remote', 'add', 'origin', join(folder, 'origin'))
  const commits = ['good', 'one', 'two'].map(text => { writeFileSync(join(repo, 'file'), text); git('add', '.'); git('commit', '-qm', text); return git('rev-parse', 'HEAD') })
  git('push', '-q', 'origin', 'main')
  const log = join(folder, 'log'), gh = join(folder, 'gh')
  writeFileSync(gh, `#!/usr/bin/env bash
case "$*" in
  *head_sha*) printf '%s\\t5\\t0\\thttps://example.com/run\\n' ${commits[2]} ;;
  *actions/runs/9*.status) echo completed ;;
  *actions/runs/9*.conclusion) echo ${second} ;;
  *commits/${commits[0]}/pulls*) echo 6 ;;
  *commits/*/pulls*) echo 7 ;;
  *event=push*) echo ${before} ;;
  *status=success*) echo ${green} ;;
  *"pr view"*) echo "${labels}" ;;
  *) echo "$*" >> ${log} ;;
esac
`)
  chmodSync(gh, 0o755)
  const { status, stderr } = spawnSync(resolve('.github/red-main.sh'), { cwd: repo, encoding: 'utf8', env: {
    ...process.env, PATH: `${folder}:${process.env.PATH}`, RUN: '9', GITHUB_REPOSITORY: 'someone/palante', POLL: '0', WAIT: '0',
    GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' } })
  return { status, stderr, file: git('show', 'origin/main:file'), said: existsSync(log) ? readFileSync(log, 'utf8') : '' }
}

test('a main that stays red loses the whole pull request, which is told', t => {
  const { status, stderr, file, said } = red(t, {})
  assert.equal(status, 0, stderr)
  assert.equal(file, 'good')
  assert.match(said, /run rerun 9 --failed/)
  assert.match(said, /pr comment 7 .*Reverted in/)
  assert.match(said, /workflow run ci\.yml/)
})

test('nothing is reverted when it passes the second time, is fixed, was red before or is hard to undo', t => {
  for (const one of [{ second: 'success' }, { green: 1 }, { before: 'failure' }, { labels: 'hard to undo' }]) {
    const { file, said } = red(t, one)
    assert.equal(file, 'two', JSON.stringify(one))
    assert.doesNotMatch(said, /Reverted/)
  }
})
