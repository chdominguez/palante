import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Conflict } from '../src/launch.ts'
import { nameOf, Orca } from '../src/orca.ts'
import { Unsure } from '../src/source.ts'
import { setup, wait } from './helpers.ts'

/** A deck whose source can start agents. `fail` is thrown by the next start. */
function deck() {
  const made = setup(), started: string[][] = [], fail: Error[] = []
  Object.assign(made.host, {
    repos: async () => [{ id: 'r1', name: 'web' }, { id: 'r2', name: 'api' }],
    create: async (...args: string[]) => {
      started.push(args)
      if (fail.length) throw fail.pop()
      made.host.say('new', 'On it.', 'working')
      return 'new'
    },
  })
  return { ...made, engine: made.make(), started, fail }
}

test('a new agent starts after the undo window and is on when it shows up', async () => {
  const { engine, started } = deck()
  const { id } = await engine.launches.add('orca:r2', '  Add a compact mode  ')
  assert.equal(engine.launches.view()[0]!.state, 'held')
  assert.equal(started.length, 0)
  await wait(90)
  assert.deepEqual(started, [['r2', 'Add a compact mode', undefined]])
  assert.equal(engine.launches.view()[0]!.state, 'sent')
  await engine.tick()
  assert.deepEqual(engine.launches.view().map(l => [l.id, l.state, l.branch, l.where]), [[id, 'on', 'fix/new', 'api']])
  assert.throws(() => engine.launches.undo(id), Conflict)
  assert.deepEqual((await engine.launches.repos()).recent, ['orca:r2'])
})

test('undo keeps the agent from starting and gives the task back', async () => {
  const { engine, started } = deck()
  const { id } = await engine.launches.add('orca:r1', 'Add a compact mode')
  assert.equal(engine.launches.undo(id).task, 'Add a compact mode')
  await wait(90)
  assert.deepEqual([started, engine.launches.view()], [[], []])
})

test('a task needs words and a repo that exists', async () => {
  const { engine } = deck()
  await assert.rejects(engine.launches.add('orca:r1', '  '), Conflict)
  await assert.rejects(engine.launches.add('orca:r9', 'Hi'), Conflict)
  await assert.rejects(engine.launches.add('orca:r1', 'x'.repeat(20_001)), Conflict)
  assert.equal(setup().engine.launches.possible, false)
})

test('one that fails keeps its task and says why, and starts again', async () => {
  const { engine, started, fail } = deck()
  fail.push(new Error('No space left'))
  const { id } = await engine.launches.add('orca:r1', 'Add a compact mode')
  await wait(90)
  const [launch] = engine.launches.view()
  assert.deepEqual([launch!.state, launch!.error, launch!.task], ['failed', 'No space left', 'Add a compact mode'])
  engine.launches.retry(id)
  await wait(90)
  assert.deepEqual([started.length, engine.launches.view()[0]!.state], [2, 'sent'])
})

test('one that may have started is not started twice', async () => {
  const { engine, make, store, started, fail } = deck()
  fail.push(new Unsure('No answer', 'try-1'))
  const { id } = await engine.launches.add('orca:r1', 'One')
  await wait(90)
  engine.launches.retry(id)
  await wait(90)
  assert.deepEqual(started.map(s => s[2]), [undefined, 'try-1'], 'the same try')

  fail.push(new Unsure('No answer'))
  const other = await engine.launches.add('orca:r1', 'Two')
  await wait(90)
  assert.throws(() => engine.launches.retry(other.id), Conflict)

  // The server dies while the source is on it.
  store.write(`launch:${other.id}`, { ...other, state: 'starting' })
  assert.throws(() => make().launches.retry(other.id), Conflict)
  assert.equal(started.length, 3)
})

const folder = mkdtempSync(join(tmpdir(), 'palante-'))
after(() => rmSync(folder, { recursive: true }))
/** Orca's command, answering with a file and writing down its arguments. */
function orca(reply: unknown, code = 0) {
  const command = join(folder, 'orca')
  writeFileSync(command, `#!/bin/sh\nprintf '%s\\n' "$@" >> ${folder}/args\ncat ${folder}/reply\nexit ${code}\n`)
  chmodSync(command, 0o700)
  writeFileSync(join(folder, 'args'), '')
  writeFileSync(join(folder, 'reply'), JSON.stringify(reply))
  return { source: new Orca([command]), args: () => readFileSync(join(folder, 'args'), 'utf8').split('\n') }
}
const launched = (outcome: string, kind = 'structured') => ({ ok: true, result: { launch: { outcome: { kind, sessionId: 's1', handle: 'structured-agent-session-s1' }, prompt: { outcome } } } })

test('Orca gets the task as one argument', async () => {
  const { source, args } = orca(launched('journaled'))
  assert.equal(await source.create('r1', '--force $(id); "x"', 'try-1'), 's1')
  for (const arg of ['id:r1', '--no-parent', '--prompt=--force $(id); "x"', '--retry-launch', 'try-1']) assert.ok(args().includes(arg), arg)
  assert.ok(!args().includes('--force'))
  assert.equal(nameOf('¡Añade un modo compacto a la lista!'), 'anade-un-modo-compacto-a')
  assert.equal(nameOf('修复'), 'task')
})

test('Orca says no, or says nothing', async () => {
  const no = orca({ ok: false, error: { code: 'repo_not_found', message: 'No such repo' } }, 1).source
  await assert.rejects(no.create('r1', 'Hi'), error => !(error instanceof Unsure) && /No such repo/.test((error as Error).message))
  const lost = orca({ ok: false, error: { code: 'agent_session_operation_unknown', message: 'Lost', data: { launchOutcome: 'unknown', operationId: 'try-1' } } }, 1).source
  await assert.rejects(lost.create('r1', 'Hi'), error => error instanceof Unsure && error.resume === 'try-1')
  await assert.rejects(orca(launched('unconfirmed')).source.create('r1', 'Hi'), Unsure)
  await assert.rejects(new Orca([join(folder, 'none')]).create('r1', 'Hi'), Error)
  assert.equal(await orca(launched('handed-to-terminal', 'terminal')).source.create('r1', 'Hi'), '', 'a terminal is not in the deck')
})

test('repos with one name are told apart', async () => {
  const repos = [['web', '/a/web'], ['web', '/b/web'], ['api', '/a/api']].map(([displayName, path], i) => ({ id: `r${i}`, kind: 'git', displayName, path }))
  const { source } = orca({ ok: true, result: { repos: [...repos, { id: 'f', kind: 'folder', displayName: 'home', path: '/' }, { id: 'h', kind: 'git', displayName: 'api', path: '/old/api', hiddenAt: 1 }] } })
  assert.deepEqual((await source.repos()).map(r => [r.name, r.hidden]), [['web (a)', false], ['web (b)', false], ['api (a)', false], ['api (old)', true]])
})

test('a repo that was put away is not offered, but it can still be chosen', async () => {
  const { host, engine, started } = deck()
  Object.assign(host, { repos: async () => [{ id: 'r1', name: 'web' }, { id: 'r2', name: 'old', hidden: true }] })
  await engine.launches.add('orca:r2', 'Hi')
  assert.deepEqual(await engine.launches.repos(), { repos: [{ id: 'orca:r1', name: 'web' }], hidden: [{ id: 'orca:r2', name: 'old' }], recent: [] })
  await wait(90)
  assert.deepEqual(started, [['r2', 'Hi', undefined]])
})
