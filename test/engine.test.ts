import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Conflict } from '../src/engine.ts'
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
  await engine.answer(id, { option: 1 }, false)
  assert.equal(host.sent.length, 0)
  await assert.rejects(engine.answer(id, { option: 0 }, false), Conflict)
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
  await engine.answer(id, { option: 0 }, false)
  await wait(30)
  engine.undo(id)
  await engine.answer(id, { option: 1 }, false)
  await wait(35)
  assert.equal(host.sent.length, 0)
  await wait(50)
  assert.deepEqual(host.sent.map(s => s.text), ['Answer to "Red or blue?": Blue'])
  assert.throws(() => engine.undo(id), Conflict)
})

test('risky answers need approval, also in free text', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Ship it? | !Ship | Wait')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  await assert.rejects(engine.answer(id, { option: 0 }, false), /passkey/)
  await assert.rejects(engine.answer(id, { text: 'yes, merge it' }, false), /passkey/)
  await engine.answer(id, { option: 0 }, true)
  assert.equal(host.sent.length, 1)
})

test('an old yes does not approve a new question', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Delete the copy? | !Delete | Keep')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  host.say('a', 'Q: Delete the original? | !Delete | Keep')
  await engine.answer(id, { option: 0 }, true)
  assert.equal(host.sent.length, 0)
  assert.equal(engine.view().cards[0]!.error, 'changed')
  await engine.tick()
  assert.equal(engine.view().cards[0]!.question, 'Delete the original?')
  assert.equal(engine.view().cards[0]!.error, '')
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
  await engine.answer(id, { option: 1 }, false)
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
  await engine.answer(id, { option: 0 }, false)
  await wait(90)
  assert.equal(engine.view().cards[0]!.error, 'failed')
})

test('a held answer survives a restart', async () => {
  const { host, engine, make } = setup()
  host.say('a', 'Q: Red or blue? | Red')
  await engine.tick()
  await engine.answer(engine.view().cards[0]!.id, { option: 0 }, false)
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
  await assert.rejects(engine.answer(card!.id, { text: 'Green' }, false), Conflict)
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

test('the same decision in other words leaves the card as it was', async () => {
  const { host, engine } = setup({}, async c => (c.open ? { ...(await fakeExtract({ message: 'Q: ¿La fusiono? | Sí' })), same: true } : fakeExtract(c)))
  host.say('a', 'Q: Merge it? | !Merge | Wait')
  await engine.tick()
  host.say('a', 'Also fixed a typo. ¿La fusiono?')
  await engine.tick()
  const [card] = engine.view().cards
  assert.deepEqual([card!.question, card!.options.length], ['Merge it?', 2])
})
