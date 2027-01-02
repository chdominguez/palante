import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lastSentence, Now, toJobs } from '../src/now.ts'
import { setup } from './helpers.ts'

const prints = (value: unknown) => ['node', '-e', `console.log(${JSON.stringify(JSON.stringify(value))})`]
const start = Date.now() / 1000 - 600

test('who ends first is on top, and the queue is last', async () => {
  const { host, engine, store } = setup({ exclude: ['boss'] })
  for (const id of ['late', 'soon', 'alone', 'queued', 'boss']) host.say(id, `I am ${id}. Going on.`, 'working')
  host.say('idle', 'Done.')
  await engine.tick()
  const now = new Now(engine, {
    here: 'rack', machines: { rack: 'Server', lap: 'Laptop' },
    command: prints({ machines: { rack: {}, desk: {}, lap: null }, jobs: [
      { name: 'a', session: 'soon', state: 'running', machine: 'desk', started: start, min: 15 },
      { name: 'b', session: 'late', state: 'running', machine: 'rack', started: start, min: 5 },
      { name: 'nobody', session: null, state: 'running', machine: 'rack', started: start },
      { name: 'c', session: 'queued', state: 'waiting' }, { name: 'd', session: 'queued', state: 'waiting' },
      { name: 'over', session: 'idle', state: 'done' },
    ] }),
  })
  await now.look()
  const { rows, away, failed } = now.view()
  assert.deepEqual(rows.map(r => [r.name, r.state, r.machine]), [
    ['late', 'running', 'Server'], ['soon', 'running', 'desk'], ['nobody', 'running', 'Server'],
    ['alone', 'working', 'Server'], ['queued', 'working', 'Server'], ['queued', 'waiting', ''],
  ])
  assert.deepEqual([away, failed], [['Laptop'], false])
  assert.equal(rows[0]!.until, Math.round((start + 300) * 1000))
  assert.equal(rows[0]!.said, 'Going on.')
  assert.equal(rows[2]!.agent, '', 'nobody to open')
  assert.equal(await engine.said('alone'), 'I am alone. Going on.')
  await assert.rejects(engine.said('boss'), 'left out of the deck')

  // How long it has been at it goes on after a restart, and starts again with the next turn.
  const began = rows.find(r => r.name === 'alone')!.since
  await engine.tick()
  assert.equal(engine.agents().find(a => a.id === 'alone')!.working, began)
  host.state('alone', 'done')
  await engine.tick()
  assert.equal(store.read('turn:alone'), undefined)
})

test('with no command there are only agents, and a broken one says so', async () => {
  const { host, engine } = setup()
  host.say('alone', 'Hi', 'working')
  await engine.tick()
  const plain = new Now(engine)
  await plain.look()
  assert.deepEqual([plain.view().rows.map(r => r.state), plain.view().failed], [['working'], false])
  const broken = new Now(engine, { command: ['node', '-e', 'console.log("{}")'] })
  await broken.look()
  assert.deepEqual([broken.view().rows.length, broken.view().failed], [1, true])
})

test('reads only what it knows', () => {
  assert.deepEqual(toJobs({ jobs: [{ state: 'running', name: 4, min: '9' }, null, { state: 'odd' }] }).jobs, [{ name: '', session: '', state: 'running', machine: '', started: 0, min: 0 }])
  assert.equal(lastSentence('# Done\n\nAll **tests** pass. See [the PR](https://x.y).'), 'See the PR.')
  assert.equal(lastSentence(''), '')
  // A table says nothing in one row. Orca gives the whole message in one line, and cuts it anywhere.
  assert.equal(lastSentence('It went well.\n\n| Part | Time |\n|---|---|\n| One | 2 min |'), 'It went well.')
  assert.equal(lastSentence('Not yet. **It stopped after 45 min.** | Part | Time | |---|---| | One | 2 mi'), 'It stopped after 45 min.')
  assert.equal(lastSentence('The times: | Part | Ti'), 'The times:')
  // What goes before it stays, also when it is only a heading or has no full stop.
  assert.equal(lastSentence('All done. ## Node 1.4 times | Part | Time | |---|---| | One | 2 mi'), 'Node 1.4 times')
  assert.equal(lastSentence('All done. **Result** | Part | Ti'), 'Result')
  assert.equal(lastSentence('Done ✅ | Part | Time | |---|---| | One | 2 min |'), 'Done ✅')
  assert.equal(lastSentence('Run `cat a | sort | uniq`.'), 'Run cat a | sort | uniq.')
  assert.equal(lastSentence('It takes a | b.'), 'It takes a | b.')
})
