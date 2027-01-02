import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Conflict } from '../src/launch.ts'
import { newestFirst } from '../src/programs.ts'
import { slug } from '../src/projects.ts'
import { run } from '../src/run.ts'
import { nameOf, Orca } from '../src/orca.ts'
import { Unsure } from '../src/source.ts'
import { setup, wait } from './helpers.ts'

/** A deck whose source can start agents. `fail` is thrown by the next start. */
function deck(options = {}) {
  const made = setup(options), started: any[][] = [], fail: Error[] = []
  Object.assign(made.host, {
    repos: async () => [{ id: 'r1', name: 'web' }, { id: 'r2', name: 'api' }],
    create: async (...args: any[]) => {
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
  assert.deepEqual(started, [['r2', 'Add a compact mode', {}]])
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
  assert.deepEqual(started.map(s => s[2].resume), [undefined, 'try-1'], 'the same try')

  fail.push(new Unsure('No answer'))
  const other = await engine.launches.add('orca:r1', 'Two')
  await wait(90)
  assert.throws(() => engine.launches.retry(other.id), Conflict)

  // The server dies while the source is on it.
  store.write(`launch:${other.id}`, { ...other, state: 'starting' })
  assert.throws(() => make().launches.retry(other.id), Conflict)
  assert.equal(started.length, 3)

  // Cut while its folder was being made, there is no agent yet.
  store.write(`launch:${other.id}`, { ...other, state: 'starting', folder: { path: '/none', fresh: false } })
  assert.equal(make().launches.retry(other.id).state, 'held')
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
  assert.equal(await source.create('r1', '--force $(id); "x"', { program: 'codex', model: 'gpt-6-luna', effort: 'high', resume: 'try-1' }), 's1')
  for (const arg of ['codex', 'gpt-6-luna', 'high', 'id:r1', '--no-parent', '--prompt=--force $(id); "x"', '--retry-launch', 'try-1']) assert.ok(args().includes(arg), arg)
  assert.ok(!args().includes('--force'))
  assert.equal(nameOf('¡Añade un modo compacto a la lista!'), 'anade-un-modo-compacto-a')
  assert.equal(nameOf('修复'), 'task')
})

const CLAUDE = { program: 'claude' }
test('Orca says no, or says nothing', async () => {
  const no = orca({ ok: false, error: { code: 'repo_not_found', message: 'No such repo' } }, 1).source
  await assert.rejects(no.create('r1', 'Hi', CLAUDE), error => !(error instanceof Unsure) && /No such repo/.test((error as Error).message))
  const lost = orca({ ok: false, error: { code: 'agent_session_operation_unknown', message: 'Lost', data: { launchOutcome: 'unknown', operationId: 'try-1' } } }, 1).source
  await assert.rejects(lost.create('r1', 'Hi', CLAUDE), error => error instanceof Unsure && error.resume === 'try-1')
  await assert.rejects(orca(launched('unconfirmed')).source.create('r1', 'Hi', CLAUDE), Unsure)
  await assert.rejects(new Orca([join(folder, 'none')]).create('r1', 'Hi'), Error)
  assert.equal(await orca(launched('handed-to-terminal', 'terminal')).source.create('r1', 'Hi', CLAUDE), '', 'a terminal is not in the deck')
})

test('without one in the config, the program that Orca puts first starts', async () => {
  const { source, args } = orca({ ok: true, result: { ...launched('journaled').result, agents: [{ id: 'codex', name: 'Codex' }, { id: 'opencode', name: 'OpenCode' }] } })
  await source.create('r1', 'Hi')
  assert.equal(args()[args().indexOf('--agent') + 1], 'codex')
  await assert.rejects(orca({ ok: true, result: { agents: [] } }).source.create('r1', 'Hi'), /no program/)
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
  assert.deepEqual(started, [['r2', 'Hi', {}]])
})

const plain = (id: string, efforts: string[] = []) => ({ id, name: id, efforts })
test('a model is chosen from what each program has, and the last one is remembered', async () => {
  const { host, engine, started } = deck()
  Object.assign(host, {
    programs: async () => [{ id: 'claude', name: 'Claude' }, { id: 'open', name: 'OpenCode' }, { id: 'claw', name: 'Claw' }],
    models: async (program: string) => program === 'claude' ? { models: [plain('opus', ['low', 'high'])] }
      : program === 'open' ? { models: [{ ...plain('router/a'), group: 'Router' }, { ...plain('nano/b'), group: 'Nano' }] } : { models: [] },
  })
  const { programs, chosen } = await engine.launches.programs.list()
  assert.deepEqual(programs.map(p => [p.id, p.name, p.models.map(m => m.id)]), [
    ['orca:claude', 'Claude', ['opus']], ['orca:open/Router', 'Router', ['router/a']], ['orca:open/Nano', 'Nano', ['nano/b']], ['orca:claw', 'Claw', []],
  ])
  assert.deepEqual(chosen, [])
  for (const wrong of [{ program: 'orca:other' }, { program: 'orca:open/Router' }, { program: 'orca:claude', model: 'router/a' }, { program: 'orca:claude', model: 'opus', effort: 'max' }, { program: 'orca:claude', effort: 'low' }]) {
    await assert.rejects(engine.launches.add('orca:r1', 'Hi', wrong), Conflict)
  }
  await engine.launches.add('orca:r1', 'Hi', { program: 'orca:open/Router', model: 'router/a' })
  await engine.launches.add('orca:r1', 'Hi', { program: 'orca:claude', model: 'opus', effort: 'high' })
  await wait(90)
  // They start each on its own, so either can be first.
  const first = started.findIndex(s => s[2]?.program === 'open')
  assert.deepEqual([started[first], started[1 - first]].map(s => s?.[2]), [{ program: 'open', model: 'router/a' }, { program: 'claude', model: 'opus', effort: 'high' }])
  assert.deepEqual((await engine.launches.programs.list()).chosen.map(c => c.model), ['opus', 'router/a'])
})

test('a program that is slow, fails or cuts its list short does not take the others with it', async () => {
  const { host, engine, store } = deck()
  let open = async (): Promise<any> => ({ models: [plain('a'), plain('b')] })
  Object.assign(host, {
    programs: async () => [{ id: 'claude', name: 'Claude' }, { id: 'open', name: 'OpenCode' }],
    models: (program: string) => program === 'claude' ? Promise.resolve({ models: [plain('opus')] }) : open(),
  })
  const lists = async () => (await engine.launches.programs.list()).programs.map(p => p.models.length)
  const stale = () => store.write('models:orca:open', { ...store.read<{}>('models:orca:open'), at: 0 })
  assert.deepEqual(await lists(), [1, 2])
  for (const next of [async () => ({ models: [plain('a')], partial: true }), async () => { throw new Error('slow') }, () => new Promise(() => {})]) {
    open = next
    stale()
    assert.deepEqual(await lists(), [1, 2])
    await wait(5)
    assert.deepEqual(await lists(), [1, 2])
  }
})

test('models with a newer version go last', () => {
  const names = ['Opus 5', 'Opus 5.6', 'Sonnet 5.6', 'GPT-5.6-Luna', 'GPT-6-Luna', 'Haiku 4.10', 'Haiku 4.9', 'Flash Latest', 'V4.1 Flash 1214', 'V4.1 Flash (free)', 'V4 Flash 0731', 'Kimi K2.6', 'Kimi K3']
  assert.deepEqual(newestFirst(names.map(name => ({ name }))).map(m => m.name + (m.old ? ' old' : '')), [
    'Opus 5.6', 'Sonnet 5.6', 'GPT-6-Luna', 'Haiku 4.10', 'Flash Latest', 'V4.1 Flash 1214', 'V4.1 Flash (free)', 'Kimi K3',
    'Opus 5 old', 'GPT-5.6-Luna old', 'Haiku 4.9 old', 'V4 Flash 0731 old', 'Kimi K2.6 old',
  ])
})

test('Orca says the models it knows even when a list does not end', async () => {
  const model = (id: string, more = {}) => ({ id, label: id, efforts: [{ value: 'default', label: 'Default' }, { value: 'low', label: 'Low' }], ...more })
  const list = await orca({ ok: true, result: { models: [model('opus', { resolvedModel: 'opus-5' }), model('opus-5', { isDefault: true }), model('router/x', { label: 'Router / Maker / X' })] } }).source.models('any')
  assert.deepEqual(list, { partial: false, models: [
    { id: 'opus-5', name: 'opus-5', efforts: ['low'] }, { id: 'router/x', name: 'Maker / X', group: 'Router', efforts: ['low'] },
  ] })
  const cut = await orca({ ok: false, error: { code: 'model_catalog_timeout', message: 'Timed out', data: { models: [model('a')] } } }, 1).source.models('any')
  assert.deepEqual([cut.partial, cut.models.map((m: { id: string }) => m.id)], [true, ['a']])
  assert.deepEqual((await orca({ ok: false, error: { code: 'capability_unsupported', message: 'No' } }, 1).source.models('any')).models, [])
  await assert.rejects(orca({ ok: false, error: { code: 'model_catalog_timeout', message: 'Timed out' } }, 1).source.models('any'), /Timed out/)
})

test('a new project is made when its agent starts, and a folder that is there is offered', async () => {
  const projects = realpathSync(mkdtempSync(join(folder, 'projects-'))), added: string[] = [], git = (name: string, ...args: string[]) => run(['git', '-C', join(projects, name), ...args])
  const { host, engine, started, fail } = deck({ projects })
  Object.assign(host, {
    repos: async () => [{ id: 'r1', name: 'web', path: join(projects, 'web') }, ...added.map(path => ({ id: path, name: path, path }))],
    addRepo: async (path: string) => { added.push(path); return path },
  })
  const { launches } = engine, find = async (name: string) => { const { state, id } = await launches.find(name); return [state, id] }
  for (const name of ['web', 'old', 'notes', 'empty']) mkdirSync(join(projects, name))
  for (const name of ['web', 'old']) { await git(name, 'init', '-q'); await git(name, '-c', 'user.name=a', '-c', 'user.email=a@b', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'One') }
  writeFileSync(join(projects, 'notes', 'a.txt'), 'mine')
  writeFileSync(join(projects, 'file'), 'mine')

  assert.deepEqual(await launches.folders(), [{ id: `folder:${projects}/old`, name: 'old' }])
  assert.deepEqual(await find('../../Café  de Olé!'), ['new', 'new:cafe-de-ole'])
  assert.deepEqual(await find('empty'), ['new', 'new:empty'])
  assert.deepEqual(await find('web'), ['listed', 'orca:r1'])
  assert.deepEqual(await find('old'), ['there', `folder:${projects}/old`])
  assert.deepEqual(await find(`${projects}/old/`), ['there', `folder:${projects}/old`])
  assert.deepEqual([await find('notes'), await find('file'), await find(`${projects}/notes`)], [['taken', undefined], ['taken', undefined], ['taken', undefined]])
  assert.deepEqual([await find(`${projects}/none`), await find('..'), await find('/'), await find('')], [['missing', undefined], ['invalid', undefined], ['invalid', undefined], ['invalid', undefined]])
  for (const id of ['new:../out', 'new:notes', 'new:Shop', `folder:${projects}/notes`, 'folder:/none', `folder:${projects}/../${projects}/old`]) await assert.rejects(launches.add(id, 'Hi'), Conflict, id)

  // Undone in time, there is nothing to clean.
  launches.undo((await launches.add('new:shop', 'Start it')).id)
  await wait(90)
  assert.equal(existsSync(join(projects, 'shop')), false)

  fail.push(new Error('No space left'))
  const { id } = await launches.add('new:shop', 'Start it')
  await wait(400)
  launches.retry(id)
  await wait(200)
  assert.deepEqual([started.map(s => s[0]), added], [[join(projects, 'shop'), join(projects, 'shop')], [join(projects, 'shop')]])
  assert.equal((await git('shop', 'log', '--format=%s', 'main')).trim(), 'Start')
  assert.deepEqual((await launches.repos()).recent, [`orca:${join(projects, 'shop')}`])

  await launches.add(`folder:${projects}/old`, 'Go on')
  await wait(200)
  assert.equal(started.at(-1)![0], join(projects, 'old'))
  assert.equal((await git('old', 'log', '--format=%s')).trim(), 'One', 'nothing is added to it')
  assert.equal(slug('.git'), 'git')
  assert.deepEqual(['Año nuevo', '家計簿', 'がんばれ', 'Учёт расходов'].map(slug), ['ano-nuevo', '家計簿', 'がんばれ', 'учёт-расходов'])

  const without = deck().engine.launches
  assert.equal(await without.folders(), undefined)
  await assert.rejects(without.add('new:shop', 'Hi'), Conflict)
})
