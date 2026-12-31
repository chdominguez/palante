import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Conflict, Engine } from '../src/engine.ts'
import { fakeExtract, setup, wait } from './helpers.ts'

test('a finished chat with a question becomes a card, a report does not', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Merge it? | *!Merge | Wait')
  host.say('b', 'All done.')
  host.say('c', 'Still going. Q: Not yet?', 'working')
  await engine.tick()
  const { cards } = engine.view()
  assert.deepEqual(cards.map(c => [c.question, c.recommended, c.options.map(o => o.risky)]), [['Merge it?', 0, [true, false]]])
})

test('excluded and old chats are left alone', async () => {
  const { host, engine } = setup({ exclude: ['Boss'] })
  host.say('boss', 'Q: Really?')
  host.say('old', 'Q: Still there?')
  host.chats.get('old')!.agent.updatedAt = Date.now() - 8 * 86_400_000
  await engine.tick()
  assert.equal(engine.view().cards.length, 0)
})

test('an answer goes out after the undo window, once', async () => {
  const { host, engine, store } = setup()
  host.say('a', 'Q: Red or blue? | Red | Blue')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  engine.answer(id, { option: 1 })
  assert.equal(host.sent.length, 0)
  assert.throws(() => engine.answer(id, { option: 0 }), Conflict)
  await wait(90)
  assert.deepEqual(host.sent.map(s => s.text), ['Answer to "Red or blue?": Blue'])
  assert.equal(store.get(id)!.state, 'answered')
  assert.equal(engine.view().done[0]!.answer, 'Blue')
  host.state('a', 'done')
  await engine.tick()
  assert.equal(engine.view().cards.length, 0, 'the same message does not come back')
})

test('undo keeps the answer from going out, and a second answer keeps its own window', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Red or blue? | Red | Blue')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  engine.answer(id, { option: 0 })
  await wait(30)
  engine.undo(id)
  engine.answer(id, { option: 1 })
  await wait(35)
  assert.equal(host.sent.length, 0)
  await wait(50)
  assert.deepEqual(host.sent.map(s => s.text), ['Answer to "Red or blue?": Blue'])
  assert.throws(() => engine.undo(id), Conflict)
})

test('a risky answer can be undone too', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Ship it? | !Ship | Wait')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  engine.answer(id, { option: 0 })
  engine.undo(id)
  await wait(90)
  assert.equal(host.sent.length, 0)
  engine.answer(id, { option: 0 })
  await wait(90)
  assert.equal(host.sent.length, 1)
})

test('an old yes does not approve a new question', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Delete the copy? | !Delete | Keep')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  host.say('a', 'Q: Delete the original? | !Delete | Keep')
  engine.answer(id, { option: 0 })
  await wait(90)
  assert.equal(host.sent.length, 0)
  assert.equal(engine.view().cards.length, 0, 'the old question is not shown again')
  await engine.tick()
  const [card] = engine.view().cards
  assert.deepEqual([card!.question, card!.error, card!.answer], ['Delete the original?', 'changed', ''])
})

test('asking sends the card away until the agent replies', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Merge it? | !Merge | Wait')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  await engine.ask(id, 'Why did CI fail?', 0)
  assert.match(host.sent[0]!.text, /About "Merge it\?" \(Merge\): Why did CI fail\?/)
  host.state('a', 'done')
  await engine.tick()
  assert.deepEqual([engine.view().cards.length, engine.view().asked], [0, 1], 'no reply yet')
  host.say('a', 'A flaky test.')
  await engine.tick()
  const [card] = engine.view().cards
  assert.equal(card!.id, id)
  assert.equal(card!.question, 'Merge it?', 'the decision survives a reply that does not repeat it')
  assert.deepEqual(card!.thread, [{ q: 'Why did CI fail?', a: 'A flaky test.' }])
  engine.answer(id, { option: 1 })
  await wait(90)
  assert.equal(host.sent.length, 2)
})

test('not now hides the card, back returns it', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Red or blue?')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  engine.later(id)
  assert.deepEqual([engine.view().cards.length, engine.view().later.length], [0, 1])
  engine.back(id)
  assert.equal(engine.view().cards.length, 1)
})

test('a card hides while its agent works and goes when the agent moves on', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Red or blue?')
  await engine.tick()
  host.state('a', 'working')
  await engine.tick()
  assert.equal(engine.view().cards.length, 0)
  host.state('a', 'done')
  await engine.tick()
  assert.equal(engine.view().cards.length, 1, 'nothing new was said')
  host.say('a', 'Went with red.')
  await engine.tick()
  assert.equal(engine.view().cards.length, 0)
})

test('a failed send puts the card back', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Red or blue? | Red')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  host.read = async () => { throw new Error('down') }
  engine.answer(id, { option: 0 })
  await wait(90)
  assert.equal(engine.view().cards[0]!.error, 'failed')
})

test('a held answer survives a restart', async () => {
  const { host, engine, make } = setup()
  host.say('a', 'Q: Red or blue? | Red')
  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  engine.stop()
  await wait(80)
  assert.equal(host.sent.length, 0)
  make()
  await wait(30)
  assert.equal(host.sent.length, 1)
})

test('an on-screen question is shown but not answered from here', async () => {
  const { host, engine } = setup()
  host.say('a', 'Let me check.', 'waiting')
  host.chats.get('a')!.entries.push({ kind: 'question', text: 'Which colour?', pending: true })
  await engine.tick()
  const [card] = engine.view().cards
  assert.deepEqual([card!.question, card!.picker], ['Which colour?', true])
  assert.throws(() => engine.answer(card!.id, { text: 'Green' }), Conflict)
})

test('an on-screen question is answered from here when its source can', async () => {
  const { store, host } = setup()
  // They look the same on the card, which cuts them.
  const long = `Keep the old one ${'and all of its settings '.repeat(4)}`, longer = `${long}and its logs`
  const got: string[][] = []
  const source = Object.assign(host, { answer: async (...args: string[]) => { got.push(args) } })
  const engine = new Engine(store, { other: source }, fakeExtract, { exclude: [], maxAgeDays: 7, language: 'en', undoSeconds: 0.05, laterMinutes: 60, settleMs: 0 })
  host.say('a', 'Let me check.', 'waiting')
  const entries = host.chats.get('a')!.entries
  entries.push({ kind: 'question', id: 'q1', text: 'Which one?', options: ['Deploy the new one', long, longer], pending: true })
  await engine.tick()
  const [card] = engine.view().cards
  assert.deepEqual([card!.picker, card!.options.map(o => o.risky)], [false, [true, false, false]])
  await assert.rejects(engine.ask(card!.id, 'Why?', undefined), Conflict)

  // Another question took its place meanwhile: the answer must not reach that one.
  engine.answer(card!.id, { option: 1 })
  entries.at(-1)!.id = 'q2'
  await wait(80)
  assert.deepEqual([got, store.get(card!.id)!.error], [[], 'changed'])

  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { option: 2 })
  await wait(80)
  assert.deepEqual([got, host.sent], [[['a', 'q2', longer]], []])
})

test('a source that is down does not take the agents of the others with it', async () => {
  const { store, host } = setup()
  const other = setup().host
  const engine = new Engine(store, { orca: host, other }, fakeExtract, { exclude: [], maxAgeDays: 7, language: 'en', undoSeconds: 0.05, laterMinutes: 60, settleMs: 0 })
  host.say('a', 'Q: Red or blue?')
  other.say('b', 'Q: Left or right? | Left')
  await engine.tick()
  assert.equal(engine.view().cards.length, 2)
  host.broken = true
  await engine.tick()
  assert.deepEqual([engine.view().cards.length, engine.view().error], [2, 'agents'])
  engine.answer(engine.view().cards.find(c => c.session === 'b')!.id, { option: 0 })
  await wait(80)
  assert.deepEqual([host.sent.length, other.sent.length], [0, 1])
})

test('an answer does not go out once the agent has a question on screen', async () => {
  const { store, host, engine } = setup()
  host.say('a', 'Q: Deploy it? | !Deploy')
  await engine.tick()
  const [card] = engine.view().cards
  engine.answer(card!.id, { option: 0 })
  host.chats.get('a')!.entries.push({ kind: 'question', text: 'Delete the database?', pending: true })
  await wait(80)
  assert.deepEqual([host.sent.length, store.get(card!.id)!.error], [0, 'changed'])
})

test('an extractor that fails is not retried on every tick', async () => {
  let calls = 0
  const { host, engine } = setup({}, async c => { calls++; if (calls === 1) throw new Error('no'); return fakeExtract(c) })
  host.say('a', 'Q: Red or blue?')
  await engine.tick()
  await engine.tick()
  assert.equal(calls, 1)
})

test('agents out of reach show as a problem', async () => {
  const { host, engine } = setup()
  host.broken = true
  await engine.tick()
  assert.equal(engine.view().error, 'agents')
})

test('a new version of the work writes its question again, and a yes to the old one goes nowhere', async () => {
  const { host, engine } = setup({}, async c => ({ ...(await fakeExtract(c)), same: !!c.open }))
  host.say('a', 'Q: Approve the film of 11:18? | Approve it | Hear the end first')
  await engine.tick()
  const old = engine.view().cards[0]!
  host.say('a', 'Q: Approve the film of 11:37? | Approve it')
  await engine.tick()
  const [card, ...more] = engine.view().cards
  assert.deepEqual([card!.question, card!.options.map(o => o.label), more.length], ['Approve the film of 11:37?', ['Approve it'], 0])
  assert.match(card!.text, /11:37/)
  assert.throws(() => engine.answer(old.id, { option: 0 }), Conflict)
  await wait(80)
  assert.equal(host.sent.length, 0)
})

test('the same words about another message are another card, which stays put off', async () => {
  const { host, engine } = setup({}, async c => ({ ...(await fakeExtract({ message: 'Q: Approve it? | Yes' })), same: !!c.open }))
  host.say('a', 'The first draft.')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  engine.later(id)
  host.say('a', 'The second draft.')
  await engine.tick()
  const { cards, later: [card] } = engine.view()
  assert.deepEqual([cards.length, card!.text, card!.id === id], [0, 'The second draft.', false])
  assert.throws(() => engine.answer(id, { option: 0 }), Conflict)
})

test('what was said since a question asked goes to the extractor, from the message that asked it', async () => {
  const seen: (string[] | undefined)[] = []
  const { host, engine } = setup({}, async c => { seen.push(c.since); return { ...(await fakeExtract({ message: 'Q: Red or blue? | Red' })), same: !!c.open } })
  for (const text of ['Red or blue?', 'I painted it red.', 'And I tidied the docs.']) { host.say('a', text); await engine.tick() }
  assert.deepEqual(seen, [undefined, ['assistant: Red or blue?'], ['assistant: Red or blue?', 'assistant: I painted it red.']])
})

test('a question that was answered on the screen of its agent does not stay open', async () => {
  const opens: unknown[] = []
  const { host, engine } = setup({}, async c => { opens.push(c.open); return fakeExtract(c) })
  host.say('a', 'Let me ask.')
  const { entries } = host.chats.get('a')!
  entries.push({ kind: 'question', text: 'Red or blue?', options: ['Red', 'Blue'], pending: true })
  await engine.tick()
  assert.equal(engine.view().cards.length, 1)
  entries.pop()
  host.say('a', 'Painted.')
  await engine.tick()
  assert.deepEqual([opens, engine.view().cards.length], [[undefined], 0])
})
