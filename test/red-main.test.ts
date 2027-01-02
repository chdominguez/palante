import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'

type Case = { second?: string, before?: string[], green?: number, labels?: string, other?: number, failed?: number, file?: string, own?: string }

/** A repo whose last two commits are of pull request 7, or one of `other`, and a GitHub that answers what the case says. */
function red(t: TestContext, { second = 'failure', before = ['success good'], green = 0, labels = 'easy to undo', other = 7, failed = 1, file = 'ci', own = '' }: Case) {
  const folder = mkdtempSync(join(tmpdir(), 'red-')), repo = join(folder, 'repo')
  t.after(() => rmSync(folder, { recursive: true }))
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(folder, 'origin')])
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('remote', 'add', 'origin', join(folder, 'origin'))
  const names = ['good', 'one', 'two'], commits = names.map(text => { writeFileSync(join(repo, 'file'), text); git('add', '.'); git('commit', '-qm', text); return git('rev-parse', 'HEAD') })
  git('push', '-q', 'origin', 'main')
  const log = join(folder, 'log'), gh = join(folder, 'gh')
  writeFileSync(gh, `#!/usr/bin/env bash
case "$*" in
  *event=push*) printf '%s\\n' ${before.map(run => `'${run.replace(/\w+$/, name => commits[names.indexOf(name)])}'`).join(' ')} ;;
  *head_sha*) printf '%s\\t5\\t0\\thttps://example.com/run\\n' ${commits[2]} ;;
  *"actions/workflows/5 --jq"*) echo .github/workflows/${file}.yml ;;
  *headRefOid*) echo abc ;;
  *commits/abc/status*) echo ${own} ;;
  *actions/runs/9/jobs*) echo ${failed} ;;
  *actions/runs/9*.status) echo completed ;;
  *actions/runs/9*.conclusion) echo ${second} ;;
  *commits/${commits[0]}/pulls*) echo 6 ;;
  *commits/${commits[1]}/pulls*) echo ${other || ''} ;;
  *commits/*/pulls*) echo 7 ;;
  *'!= "completed"'*) echo 0 ;;
  *'== "success"'*) echo ${green} ;;
  *"pr view"*) echo "${labels}" ;;
  *) echo "$*" >> ${log} ;;
esac
`)
  chmodSync(gh, 0o755)
  const { status, stderr } = spawnSync(resolve('.github/red-main.sh'), { cwd: repo, encoding: 'utf8', env: {
    ...process.env, PATH: `${folder}:${process.env.PATH}`, RUN: '9', GITHUB_REPOSITORY: 'someone/yolook', POLL: '0', WAIT: '0',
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
  assert.match(said, /workflow run ios\.yml/)
})

test('a change whose app passed on Macs of our own stays when those of GitHub say no', t => {
  const { status, file, said } = red(t, { file: 'ios', own: 'success' })
  assert.equal(status, 1)
  assert.equal(file, 'two')
  assert.match(said, /pr comment 7 .*passed them on other Macs/)
  for (const own of ['', 'failure', 'pending']) assert.equal(red(t, { file: 'ios', own }).file, 'good', own)
  assert.equal(red(t, { own: 'success' }).file, 'good', 'that green says nothing of the server')
})

test('nothing is reverted when it passes the second time, is fixed, was red before or is not easy to undo', t => {
  for (const one of [{ second: 'success' }, { green: 1 }, { before: ['failure one', 'success good'] }, { before: [] }, { labels: 'hard to undo' }, { labels: 'easy to undo\nhard to undo' }, { labels: '' }]) {
    const { file, said } = red(t, one)
    assert.equal(file, 'two', JSON.stringify(one))
    assert.doesNotMatch(said, /Reverted/)
  }
})

test('a change is not blamed for the one before it, whose run was cancelled', t => {
  const { status, file, said } = red(t, { before: ['cancelled one', 'success good'], other: 8 })
  assert.equal(status, 1)
  assert.equal(file, 'two')
  assert.match(said, /pr comment 7 .*any of the changes/)
  assert.match(said, /pr comment 8 .*any of the changes/)
  assert.equal(red(t, { other: 0 }).file, 'two', 'nor for a commit without a pull request')
})

test('a second time that was cancelled or cut short reverts nothing and is told', t => {
  for (const second of ['cancelled', 'timed_out']) {
    const { status, file, said } = red(t, { second })
    assert.equal(status, 1)
    assert.equal(file, 'two')
    assert.match(said, new RegExp(`pr comment 7 .*ended as ${second}`))
  }
  const { file, said } = red(t, { failed: 0 })
  assert.equal(file, 'two', 'a job without a machine makes its run a failure')
  assert.match(said, /pr comment 7 .*ended as cancelled/)
})

test('the run of a push to main shares its group with no other, so nothing cancels it', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8')
  assert.match(ci, /group: .*github\.event_name == 'push' && github\.sha \|\| github\.ref/)
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name != 'push' \}\}/)
})
