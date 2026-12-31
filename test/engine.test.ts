import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Conflict, Engine } from '../src/engine.ts'
import type { Card } from '../src/cards.ts'
import { commandExtractor } from '../src/extract.ts'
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
  assert.equal(engine.view().cards[0]!.error, 'changed')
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
  assert.equal(card!.question, 'Merge it?', 'the decision survives a reply that does not repeat it')
  assert.deepEqual(card!.thread, [{ q: 'Why did CI fail?', a: 'A flaky test.' }])
  engine.answer(card!.id, { option: 1 })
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
  const got: unknown[][] = []
  const source = Object.assign(host, { answer: async (...args: unknown[]) => { got.push(args) } })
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
  assert.deepEqual([got, host.sent], [[['a', 'q2', [{ options: [2] }]]], []])
})

test('several questions on screen are answered together, and undo brings them back', async () => {
  const { store, host } = setup()
  const got: unknown[][] = []
  const source = Object.assign(host, { answer: async (...args: unknown[]) => { got.push(args) } })
  const engine = new Engine(store, { other: source }, fakeExtract, { exclude: [], maxAgeDays: 7, language: 'en', undoSeconds: 0.05, laterMinutes: 60, settleMs: 0 })
  host.say('a', 'Let me ask.', 'waiting')
  host.chats.get('a')!.entries.push({
    kind: 'question', id: 'q1', text: 'Which format?', options: ['CSV', 'Excel'], pending: true,
    steps: [{ question: 'Which format?', options: ['CSV', 'Excel'] }, { question: 'Which columns?', options: ['Date', 'Delete the old ones', 'Total'], several: true }, { question: 'Where?', options: ['Top', 'Menu'], fixed: true }],
  })
  await engine.tick()
  const { id, steps } = engine.view().cards[0]!
  assert.deepEqual([steps!.length, steps![1]!.several, steps![1]!.options.map(o => o.risky)], [3, true, [false, true, false]])
  const good = [{ options: [0] }, { options: [2, 0, 2], text: ' And the VAT ' }, { options: [1] }]
  // One lane, a question without its answer, two answers where one goes, a place that is not there, own words where they do not go.
  for (const bad of [undefined, good.slice(1), good.with(1, { options: [] }), good.with(0, { options: [0, 1] }), good.with(0, { options: [5] }), good.with(2, { options: [], text: 'Below' } as any)]) {
    assert.throws(() => engine.answer(id, { option: 0, replies: bad }), Conflict)
  }
  assert.equal(engine.answer(id, { replies: good }).answer, 'CSV · Date, Total, And the VAT · Menu')
  engine.undo(id)
  await wait(80)
  assert.deepEqual([got.length, engine.view().cards.length], [0, 1])
  engine.answer(id, { replies: good })
  await wait(80)
  assert.deepEqual(got, [['a', 'q1', [{ options: [0] }, { options: [0, 2], text: 'And the VAT' }, { options: [1] }]]])
})

test('a question on screen keeps all its options', async () => {
  const { store, host } = setup()
  const engine = new Engine(store, { other: Object.assign(host, { answer: async () => {} }) }, fakeExtract, { exclude: [], maxAgeDays: 7, language: 'en', undoSeconds: 0.05, laterMinutes: 60, settleMs: 0 })
  host.say('a', 'Let me ask.', 'waiting')
  host.chats.get('a')!.entries.push({ kind: 'question', id: 'q1', text: 'Which day?', options: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], pending: true })
  await engine.tick()
  assert.equal(engine.view().cards[0]!.steps![0]!.options.length, 5)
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

test('after a reply the card is another one: a screen that is behind cannot answer with a lane that changed', async () => {
  const { host, engine } = setup({}, async c => ({ ...(await fakeExtract(c)), same: !!c.open }))
  host.say('a', 'Q: Which copy goes? | Keep both | !Delete the old one')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  await engine.ask(id, 'Which one is newer?', undefined)
  host.say('a', 'Q: Which copy goes? | !Delete both | Keep both')
  await engine.tick()
  const [card] = engine.view().cards
  assert.deepEqual([card!.thread.length, card!.options[0]!.label], [1, 'Delete both'])
  // The other screen still shows "Keep both" in the first lane.
  assert.throws(() => engine.answer(id, { option: 0 }), Conflict)
  engine.answer(card!.id, { option: 1 })
  await wait(80)
  assert.match(host.sent.at(-1)!.text, /Keep both$/)
})

test('a question read again from the same message is another card too', async () => {
  let turn = 0
  const { host, engine } = setup({}, async () => fakeExtract({ message: turn++ ? 'Q: Delete it? | !Delete | Keep' : 'Q: Delete it? | Keep | !Delete' }))
  host.say('a', 'Delete it?')
  await engine.tick()
  const { id } = engine.view().cards[0]!, { entries } = host.chats.get('a')!
  // A question on screen stops the answer, and is gone before the next look.
  engine.answer(id, { option: 0 })
  entries.push({ kind: 'question', text: 'Sure?', pending: true })
  await wait(80)
  entries.pop()
  await engine.tick()
  assert.equal(engine.view().cards[0]!.options[0]!.label, 'Delete')
  assert.throws(() => engine.answer(id, { option: 0 }), Conflict)
})

test('a question that is still open keeps its marks when the message is about something else', async () => {
  const model = (out: object) => commandExtractor([process.execPath, '-e', `process.stdin.resume().on('end',()=>console.log(${JSON.stringify(JSON.stringify(out))}))`])
  const first = model({ decision: true, question: 'Turn it on?', why: 'It costs 5 a day', recommended: 1, blocks: 'the launch', options: [{ label: 'Turn it on', words: 'turn it on', risky: true }, { label: 'Wait', words: '', risky: false }] })
  const reworded = model({ decision: true, same: true, question: 'Turn it on now?', options: [{ label: 'Switch it on', words: 'reworded', risky: false }] })
  const again = model({ decision: true, same: true, question: 'Turn it on now?', options: [{ label: 'Turn it on', words: 'turn it on', risky: false }] })
  const { host, engine } = setup({}, c => (!c.open ? first : c.message.includes('docs') ? model({ decision: false }) : c.message === 'Reworded.' ? reworded : again)(c))
  host.say('a', 'Shall I turn it on?')
  await engine.tick()
  const words = ({ question, why, options, recommended, blocks }: Card) => ({ question, why, options, recommended, blocks })
  const before = words(engine.view().cards[0]!)
  assert.equal(before.options[0]!.risky, true)
  host.say('a', 'I tidied the docs.')
  await engine.tick()
  assert.deepEqual(words(engine.view().cards[0]!), before)
  host.say('a', 'Ready to turn it on.')
  await engine.tick()
  assert.deepEqual([engine.view().cards[0]!.question, engine.view().cards[0]!.options], ['Turn it on now?', [{ label: 'Turn it on', risky: true }]], 'the model forgot the mark')
  host.say('a', 'Reworded.')
  await engine.tick()
  assert.deepEqual(engine.view().cards[0]!.options, [{ label: 'Switch it on', risky: true }], 'in other words')
})

test('an answer that did not go out leaves its card in sight, though the model fails', async () => {
  let down = false
  const { host, engine } = setup({}, async c => { if (down) throw new Error('no model'); return fakeExtract(c) })
  host.say('a', 'Q: Delete the copy? | !Delete')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  host.say('a', 'Q: Delete the original? | !Delete')
  down = true
  for (const _ of [1, 2]) {
    engine.answer(id, { option: 0 })
    await wait(80)
    await engine.tick()
    assert.deepEqual([host.sent.length, engine.view().cards.map(c => c.error)], [0, ['changed']])
  }
})

test('the same words after another answer are another question', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Go on? | Yes')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  // Answered in its own window, and now it asks about the next step.
  host.chats.get('a')!.entries.push({ kind: 'message', role: 'user', text: 'Yes' })
  host.say('a', 'Q: Go on? | Yes')
  engine.answer(id, { option: 0 })
  await wait(80)
  assert.equal(host.sent.length, 0)
  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  await wait(80)
  host.say('a', 'Q: Go on? | Yes')
  await engine.tick()
  assert.deepEqual([host.sent.length, engine.view().cards.length], [1, 1])
})

test('an answer given while other agents are being read is not undone', async () => {
  let go = () => {}
  const slow = new Promise<void>(resolve => { go = resolve })
  const { store, host, engine } = setup({}, async c => { if (c.message.startsWith('slow')) await slow; return fakeExtract({ ...c, message: c.message.replace('slow ', '') }) })
  host.say('z', 'Q: Red or blue? | Red')
  await engine.tick()
  const { id } = engine.view().cards[0]!, z = host.chats.get('z')!
  host.chats.delete('z')
  for (const name of ['a', 'b', 'c', 'd']) host.say(name, 'slow Nothing to ask.')
  host.chats.set('z', z)
  host.state('z', 'working')
  const tick = engine.tick()
  await wait(10)
  engine.answer(id, { option: 0 })
  await wait(80)
  go()
  await tick
  assert.deepEqual([host.sent.length, store.get(id)!.state], [1, 'answered'])
})

test('a reply shows without a model, and also when it is a question on screen', async () => {
  let down = false
  const { host, engine } = setup({}, async c => { if (down) throw new Error('no model'); return fakeExtract(c) })
  for (const a of ['a', 'b']) host.say(a, 'Q: Merge it? | !Merge')
  await engine.tick()
  for (const { id } of engine.view().cards) await engine.ask(id, 'Is it safe?', undefined)
  down = true
  host.say('a', 'Yes, all green.')
  host.chats.get('b')!.entries.push({ kind: 'question', text: 'Safe for whom?', options: ['You', 'All'], pending: true })
  host.state('b', 'waiting')
  await engine.tick()
  const card = (session: string) => engine.view().cards.find(c => c.session === session)!
  assert.deepEqual([card('a').question, card('a').thread, card('b').question], ['Merge it?', [{ q: 'Is it safe?', a: 'Yes, all green.' }], 'Safe for whom?'])
  // Nobody has read what the reply changes, so the old question approves nothing.
  engine.answer(card('a').id, { option: 0 })
  await wait(80)
  assert.deepEqual([host.sent.length, card('a').error], [2, 'changed'])
})

test('a model that failed on one message is asked again for the next one', async () => {
  let calls = 0
  const { host, engine } = setup({}, async c => { if (!calls++) throw new Error('no'); return fakeExtract(c) })
  host.say('a', 'Q: Red or blue?')
  await engine.tick()
  host.say('a', 'Q: Left or right?')
  await engine.tick()
  assert.equal(engine.view().cards[0]?.question, 'Left or right?')
})

test('back works on a card that was written again while it was put off', async () => {
  const { host, engine } = setup({}, async c => ({ ...(await fakeExtract({ message: 'Q: Approve it? | Yes' })), same: !!c.open }))
  host.say('a', 'The first draft.')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  engine.later(id)
  host.say('a', 'The second draft.')
  await engine.tick()
  engine.back(id)
  assert.deepEqual([engine.view().cards.length, engine.view().later.length], [1, 0])
})

test('an answered question does not come back when a long turn pushes the answer out of what is read', async () => {
  const { host, engine } = setup()
  host.say('a', 'Q: Merge it? | !Merge')
  const chat = host.chats.get('a')!
  chat.entries.unshift({ kind: 'message', role: 'user', text: 'Fix the parser' })
  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  await wait(80)
  // It has not started yet, then it stops without a word and its first message is out of reach.
  host.state('a', 'done')
  await engine.tick()
  assert.equal(engine.view().cards.length, 0)
  chat.entries.shift()
  chat.agent.updatedAt++
  await engine.tick()
  assert.deepEqual([host.sent.length, engine.view().cards.length], [1, 0])
})

test('a push while its agent is being read counts, and goes out', async () => {
  const { store, host, engine } = setup()
  host.say('a', 'Q: Red or blue? | Red')
  await engine.tick()
  const { id } = engine.view().cards[0]!, read = host.read.bind(host)
  host.state('a', 'working')
  await engine.tick()
  host.state('a', 'done')
  let first = true
  host.read = async session => { if (first) { first = false; engine.answer(id, { option: 0 }) } return read(session) }
  await engine.tick()
  await wait(80)
  assert.deepEqual([host.sent.length, store.get(id)!.state], [1, 'answered'])
})

test('loose ends become a card after the questions, with a way on and a way out', async () => {
  const { host, engine } = setup()
  host.say('a', 'Merged. LEFT: Try it on a tablet | Update the guide')
  await engine.tick()
  host.say('b', 'Q: Red or blue? | Red | Blue')
  await engine.tick()
  const [question, loose] = engine.view().cards
  assert.equal(question!.question, 'Red or blue?')
  assert.deepEqual([loose!.question, loose!.left, loose!.options.map(o => o.label), loose!.recommended],
    ['2 things left', ['Try it on a tablet', 'Update the guide'], ['Go on with it', 'Leave it'], 0])
  engine.answer(loose!.id, { option: 0 })
  await wait(90)
  assert.deepEqual(host.sent, [{ id: 'a', text: 'Go on with what you left:\n- Try it on a tablet\n- Update the guide' }])
  host.say('a', 'Now everything is done.')
  await engine.tick()
  assert.equal(engine.view().cards.length, 1, 'finished work leaves no card')
})

test('leaving loose ends as they are says nothing to the agent, and they do not come back', async () => {
  const { host, engine } = setup()
  host.say('a', 'Merged. LEFT: Update the guide')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  engine.answer(id, { option: 1 })
  engine.undo(id)
  assert.equal(engine.view().cards[0]!.question, '1 thing left')
  engine.answer(id, { option: 1 })
  await wait(90)
  await engine.tick()
  assert.deepEqual([host.sent, engine.view().cards, engine.view().done[0]!.answer], [[], [], 'Leave it'])
})

test('own words about loose ends name them, and a question about them keeps them', async () => {
  const { host, engine } = setup({ language: 'es' })
  host.say('a', 'LEFT: Update the guide')
  await engine.tick()
  const { id } = engine.view().cards[0]!
  await engine.ask(id, 'why?', undefined)
  host.say('a', 'It needs new pictures.')
  await engine.tick()
  assert.match(host.sent[0]!.text, /^Sobre «Update the guide»: why\?/)
  const [card] = engine.view().cards
  assert.deepEqual([card!.left, card!.options.length, card!.thread.length], [['Update the guide'], 2, 1])
  engine.answer(card!.id, { text: 'solo el texto' })
  await wait(90)
  assert.equal(host.sent.at(-1)!.text, 'Sobre lo que has dejado:\n- Update the guide\n\nsolo el texto')
})

test('a question that follows loose ends takes their place', async () => {
  const { host, engine } = setup()
  host.say('a', 'LEFT: Update the guide')
  await engine.tick()
  host.say('a', 'Q: Red or blue? | Red | Blue')
  await engine.tick()
  const { cards } = engine.view()
  assert.deepEqual([cards.length, cards[0]!.question, cards[0]!.left], [1, 'Red or blue?', undefined])
})
