import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { inspect, type Verdict } from '../src/closing.ts'
import { Conflict } from '../src/engine.ts'
import type { Place } from '../src/source.ts'
import { closes, setup, wait } from './helpers.ts'

test('finished workspaces share the last card, and close after the undo window', async () => {
  const { host, engine, store } = setup()
  const closed = closes(host)
  host.say('b', 'All done.')
  host.say('a', 'All done.')
  host.say('c', 'Q: Red or blue? | Red | Blue')
  await engine.tick()
  const { cards } = engine.view()
  assert.deepEqual(cards.map(c => c.question), ['Red or blue?', '2 finished'])
  assert.deepEqual(cards[1]!.options, [
    { label: 'Close a', risky: true, sub: 'Branch merged' }, { label: 'Close b', risky: true, sub: 'Branch merged' }, { label: 'Close all 2', risky: true, sub: '' },
  ])
  engine.answer(cards[1]!.id, { option: 0 })
  assert.deepEqual(engine.view().cards[1]!.options.map(o => o.label), ['Close b'])
  engine.undo(cards[1]!.id)
  assert.equal(engine.view().cards[1]!.id, cards[1]!.id)
  await wait(90)
  assert.deepEqual(closed, [])
  engine.answer(cards[1]!.id, { option: 2 })
  await wait(90)
  assert.deepEqual(closed, ['w-a', 'w-b'])
  await engine.tick()
  assert.deepEqual(engine.view().cards.map(c => c.question), ['Red or blue?'])
  assert.deepEqual(engine.view().done.map(c => c.answer).sort(), ['Close a', 'Close b'])
  assert.throws(() => engine.undo(cards[1]!.id), Conflict)
  assert.deepEqual(store.acts(0, Infinity).map(a => [a.kind, a.type, a.answer, a.source]), [['accept', 'finished', 'Close all 2', 'orca']], 'one push is one decision')
})

test('a push for a list that changed closes nothing', async () => {
  const { host, engine } = setup()
  const closed = closes(host)
  host.say('b', 'All done.')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  host.say('a', 'All done.')
  await engine.tick()
  assert.throws(() => engine.answer(id, { option: 0 }), Conflict)
  assert.throws(() => engine.answer(engine.view().cards[0]!.id, { text: 'all of them' }), Conflict)
  await wait(90)
  assert.deepEqual(closed, [])
})

test('only idle workspaces whose agents finished, with nothing inside, are offered', async () => {
  const offered = async (say: string, state: 'done' | 'working' | 'blocked' = 'done', place: Partial<Place> = {}) => {
    const { host, engine } = setup()
    closes(host)
    Object.assign(host, { place })
    host.say('a', say, state)
    await engine.tick()
    return [engine.view().cards.filter(c => c.finished).length, engine.view().kept]
  }
  assert.deepEqual(await offered('All done.'), [1, 0])
  assert.deepEqual(await offered('All done.', 'working'), [0, 0])
  assert.deepEqual(await offered('All done.', 'blocked'), [0, 0])
  assert.deepEqual(await offered('Q: Red? | Yes | No'), [0, 0])
  assert.deepEqual(await offered('LEFT: Update the guide'), [0, 0])
  assert.deepEqual(await offered('All done.', 'done', { fixed: true }), [0, 0], 'the checkout of the repo stays')
  assert.deepEqual(await offered('All done.', 'done', { agents: 2 }), [0, 0], 'an agent nobody has read')
  assert.deepEqual(await offered('All done.', 'done', { children: 1 }), [0, 1])
})

test('everything is checked again right before closing', async () => {
  let verdict: Verdict = { gone: 'unchanged' }
  const { host, engine } = setup({ language: 'es', inspect: async () => verdict })
  const closed = closes(host)
  host.say('a', 'All done.')
  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  verdict = { kept: 'dirty', count: 2 }
  await wait(90)
  assert.deepEqual([closed, engine.view().cards, engine.view().kept], [[], [], 1])
  assert.match(engine.find('finished')!.text, /### Sin cerrar\n- \*\*a\*\* `sample\/fix\/a`: 2 cambios sin guardar/)

  host.say('b', 'All done.')
  verdict = { gone: 'unchanged' }
  await engine.tick()
  const card = engine.view().cards[0]!
  engine.answer(card.id, { option: 0 })
  host.state('b', 'working')
  await wait(90)
  assert.deepEqual(closed, [], 'an agent that started again keeps its workspace')
})

test('an agent that starts while git is looking keeps its workspace', async () => {
  let start = () => {}
  const { host, engine } = setup({ inspect: async () => { start(); return { gone: 'unchanged' } } })
  const closed = closes(host)
  host.say('a', 'All done.')
  await engine.tick()
  assert.equal(engine.view().cards[0]!.since, host.chats.get('a')!.agent.updatedAt, 'the card is the same on every look')
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  start = () => host.state('a', 'working')
  await wait(90)
  assert.deepEqual(closed, [])
})

test('a task that got no answer is not finished, and neither is a workspace with a terminal of its own', async () => {
  const { host, engine } = setup()
  closes(host)
  host.say('a', 'All done.')
  await engine.tick()
  assert.equal(engine.view().cards.length, 1)
  const { agent, entries } = host.chats.get('a')!
  entries.push({ kind: 'message', role: 'user', text: 'Now the other screen' })
  agent.updatedAt++
  await engine.tick()
  assert.equal(engine.view().cards.length, 0)
  host.say('a', 'That one is done too.')
  host.place = { terminals: 1 }
  await engine.tick()
  assert.deepEqual([engine.view().cards.length, engine.view().kept], [0, 1])
  host.place = {}
  await engine.tick()
  assert.equal(engine.view().cards.length, 1)
})

test('a refusal is told on its lane, and a restart keeps the undo window', async () => {
  const { host, engine, make } = setup()
  let refuses = ''
  const closed = closes(host, () => refuses)
  host.say('a', 'All done.')
  await engine.tick()
  refuses = 'a terminal is still running'
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  await wait(90)
  assert.equal(engine.view().cards[0]!.options[0]!.sub, 'Not closed: a terminal is still running')
  refuses = ''
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  engine.stop()
  make()
  await wait(90)
  assert.deepEqual(closed, ['w-a'])
})

test('not now puts them all away, and leaving loose ends offers that workspace', async () => {
  const { host, engine } = setup()
  closes(host)
  host.say('a', 'LEFT: Update the guide')
  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { option: 1 })
  await wait(90)
  await engine.tick()
  const { id, question } = engine.view().cards[0]!
  assert.equal(question, '1 finished')
  engine.later(id)
  assert.deepEqual([engine.view().cards.length, engine.view().later.length], [0, 1])
  engine.back(id)
  assert.equal(engine.view().cards.length, 1)
})

test('git decides what would be lost', async () => {
  const root = mkdtempSync(join(tmpdir(), 'palante-git-')), origin = join(root, 'origin.git'), repo = join(root, 'repo'), tree = join(root, 'tree')
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' })
  const commit = (name: string) => { writeFileSync(join(tree, name), name); git(tree, 'add', '.'); git(tree, 'commit', '-qm', name) }
  try {
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'pipe' })
    git(repo, 'checkout', '-q', '-B', 'main')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(repo, 'push', '-q', 'origin', 'main')
    git(repo, 'worktree', 'add', '-q', '-b', 'topic', tree)
    assert.deepEqual(await inspect(tree, 'topic'), { gone: 'unchanged' })
    writeFileSync(join(tree, 'new.txt'), 'x')
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'dirty', count: 1 })
    commit('one')
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'unpushed', count: 1 })
    git(tree, 'push', '-q', 'origin', 'topic')
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'unmerged', count: 1 })
    commit('two')
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'unpushed', count: 1 })
    git(repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'topic')
    git(repo, 'push', '-q', 'origin', 'main')
    assert.deepEqual(await inspect(tree, 'topic'), { gone: 'merged' })
    // Git says nothing of what it ignores, and it goes with the folder.
    writeFileSync(join(repo, '.git/info/exclude'), 'local.json\nbackups/\nnode_modules\nlinked\n')
    for (const at of [repo, tree]) writeFileSync(join(at, 'local.json'), 'same')
    mkdirSync(join(tree, 'app/node_modules/x'), { recursive: true })
    writeFileSync(join(tree, 'app/node_modules/x/index.js'), 'x')
    symlinkSync(repo, join(tree, 'linked'))
    assert.deepEqual(await inspect(tree, 'topic'), { gone: 'merged' })
    writeFileSync(join(tree, 'local.json'), 'mine')
    mkdirSync(join(tree, 'backups'))
    for (const name of ['a', 'b']) writeFileSync(join(tree, 'backups', name), name)
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'ignored', count: 3 })
    assert.deepEqual(await inspect('', 'topic'), { kept: 'unknown', count: 0 })
    git(tree, 'update-index', '--skip-worktree', 'one')
    assert.deepEqual(await inspect(tree, 'topic'), { kept: 'dirty', count: 1 })
    assert.deepEqual(await inspect(root, 'topic'), { kept: 'unknown', count: 0 })
  } finally { rmSync(root, { recursive: true }) }
})
