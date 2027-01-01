import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Card } from '../src/cards.ts'
import { kindOf, laneKind, recover, toAct, totals, type Kind } from '../src/record.ts'
import { answersOnScreen, EXPORT, setup, wait } from './helpers.ts'

const card = (more: Partial<Card>): Card => ({
  id: 'c', session: 's', hash: '', title: 'fix-a', repo: 'web', branch: '', path: '', since: 1000, text: '', picker: false, question: 'Go?', why: '', recommended: -1, blocks: '', pr: 0,
  options: [], state: 'answered', busy: false, laterUntil: 0, thread: [], answer: '', releaseAt: 0, error: '', updatedAt: 5000, ...more,
})
const lanes = (...labels: string[]) => labels.map(label => ({ label, risky: false }))

test('a lane accepts, denies or chooses', () => {
  const cases: [string[], number, number, Kind][] = [
    [['Merge #12', 'Wait and read it first', 'Do not merge'], 0, -1, 'accept'],
    [['Merge #12', 'Wait and read it first', 'Do not merge'], 1, -1, 'deny'],
    [['Mergear el lunes', 'Mergear hoy', 'Esperar, la reviso yo'], 2, 0, 'deny'],
    [['Seguir', 'Déjalo así'], 1, 0, 'deny'],
    [['Dejarlo así', 'Volver a lo de antes', 'Esperar, aún no elijo'], 0, -1, 'choose'],
    [['Merge #12', 'Wait until Monday'], 1, 1, 'deny'],
    [['Red', 'Blue'], 1, -1, 'choose'],
    [['Red', 'Blue'], 1, 0, 'choose'],
    [['Red', 'Blue'], 0, 0, 'accept'],
    [['Sí, escribe a todos', 'Empezar por uno', 'No, todavía no'], 0, 1, 'accept'],
    [['Approve and send', 'Hear it first', 'Wait'], 0, 1, 'accept'],
    [['Allow', 'Don\'t allow'], 0, -1, 'accept'],
    [['Permitir', 'No permitir'], 1, -1, 'deny'],
    [['Si falla, avisar', 'Avisar siempre'], 0, -1, 'choose'],
  ]
  for (const [labels, choice, recommended, kind] of cases) assert.equal(laneKind(labels, choice, recommended), kind, `${labels[choice]} of ${labels}`)
})

test('own words answer or ask, and to a permission they are a no', () => {
  const words = (answer: string, more = {}) => kindOf(card({ choice: -1, answer, options: lanes('Yes', 'No'), ...more }))
  assert.equal(words('Do it on Monday'), 'reply')
  assert.equal(words('Cuando acabe, súbelo'), 'reply')
  assert.equal(words('Does it break the old app?'), 'ask')
  for (const text of ['Por que falló', 'Que significa eso', 'Pero como llego a cambiarlo', 'No funciona?', 'Esto pa que sirve']) assert.equal(words(text), 'ask', text)
  for (const text of ['Que lo haga otro', 'Como quieras', 'Cuanto antes', 'No esperes, súbelo ya', 'Nada de eso sirve', 'Usa el que sirve']) assert.equal(words(text), 'reply', text)
  for (const text of ['Sí', 'sí, hazlo', 'ok adelante', 'Yes, go']) assert.equal(words(text), 'accept', text)
  for (const text of ['No', 'no, espera', 'Wait']) assert.equal(words(text), 'deny', text)
  assert.equal(words('Why do you need it?', { permission: true }), 'deny')
})

test('several questions at once are one choice, and one question on screen is like a lane', () => {
  const step = { question: 'Go?', several: false, fixed: false, options: lanes('Yes', 'No') }
  assert.equal(kindOf(card({ steps: [step], replies: [{ options: [1] }] })), 'deny')
  assert.equal(kindOf(card({ steps: [step, step], replies: [{ options: [0] }, { options: [1] }] })), 'choose')
  assert.equal(kindOf(card({ steps: [step, step], replies: [{ options: [], text: 'a' }, { options: [], text: 'b' }] })), 'reply')
})

test('the cards from before tell what they know, once', () => {
  const asked = { q: 'Why?', a: 'Because' }
  const acts = recover([
    card({ id: '1', options: lanes('Go', 'Wait'), answer: 'Wait' }),
    // Asked back, written again and then answered.
    card({ id: '2', session: 't', state: 'gone', thread: [{ q: 'Why?' }], updatedAt: 3000 }),
    card({ id: '3', session: 't', thread: [asked], options: lanes('Go', 'Wait'), answer: 'Go', choice: 0, laterUntil: 7_200_000 }),
    card({ id: '4', session: 't', state: 'gone', laterUntil: 7_200_000, thread: [asked], updatedAt: 9000 }),
    card({ id: '5', session: 'u', state: 'open' }),
    card({ id: '6', session: '', title: 'old', question: '', answer: 'Close old' }),
  ], 60)
  assert.deepEqual(acts.map(a => [a.card, a.kind, a.at]).sort(), [['1', 'deny', 5000], ['2', 'ask', 3000], ['3', 'accept', 5000], ['3', 'later', 3_600_000], ['6', 'accept', 5000]])
  assert.ok(acts.every(a => a.recovered && !a.how && !a.device))
  assert.equal(acts.find(a => a.card === '6')!.since, undefined)
})

test('totals follow the clocks of the zone, and a slip is not counted', () => {
  // Half past midnight of the 1st of January in Madrid is still December in London.
  const at = Date.parse('2026-12-31T23:30:00Z')
  const act = (kind: Kind, more: Partial<Card> = {}, when = at) => toAct(card(more), kind, when)
  const acts = [
    act('accept', { recommended: 0, choice: 0 }), act('choose', { recommended: 0, choice: 1 }), act('deny'), act('reply'), act('ask'),
    act('later', { id: 'x' }), act('back', { id: 'x' }, at + 4000), act('later', { id: 'y' }), act('back', { id: 'y' }, at + 90_000),
  ]
  const all = {
    flock: ['accept', 'choose', 'deny', 'reply'], month: { at: '2027-01', decisions: 4, from: 0 }, day: { at: '2027-01-01', decisions: 4 }, hour: 0,
    no: { at, repo: 'web', question: 'Go?', answer: '' },
    decisions: 4, accepted: 1, denied: 1, chosen: 1, replied: 1, asked: 1, later: 1, recommended: { offered: 2, taken: 1 }, recovered: 0,
  }
  assert.deepEqual(totals(acts, '2027', 'Europe/Madrid'), { period: '2027', zone: 'Europe/Madrid', ...all })
  const before = totals(acts, '2026', 'Europe/Madrid')
  assert.deepEqual([before.decisions, before.flock, before.no], [0, undefined, undefined])
  assert.equal(totals(acts, '2026-12', 'Europe/London').decisions, 4)
})

test('a recap has the best month, its best day, the hour, and a no that was not expected', () => {
  const act = (when: string, kind: Kind, more: Partial<Card> = {}) => toAct(card(more), kind, Date.parse(when))
  const recap = totals([
    act('2026-03-02T10:00:00Z', 'accept'), act('2026-03-02T10:30:00Z', 'accept'), act('2026-03-02T11:00:00Z', 'ask'),
    act('2026-05-04T09:00:00Z', 'deny', { question: 'New logo?', answer: 'Keep it', recommended: 0, choice: 1 }), act('2026-05-05T10:10:00Z', 'deny', { question: 'Later?', recommended: 1, choice: 1 }),
    act('2026-05-05T12:00:00Z', 'reply'), act('2026-07-01T10:00:00Z', 'choose'),
  ], '2026', 'UTC')
  assert.deepEqual(recap.month, { at: '2026-05', decisions: 3, from: 2 })
  assert.deepEqual([recap.day, recap.hour, recap.no?.question], [{ at: '2026-05-05', decisions: 2 }, 10, 'New logo?'])
  assert.deepEqual(recap.flock, ['accept', 'accept', 'deny', 'deny', 'reply', 'choose'])
})

test('a decision is kept when it goes out, and what was undone or did not arrive is not one', async () => {
  const { host, engine, store, make } = setup()
  const kept = () => store.acts(0, Infinity).map(a => [a.kind, a.answer])
  host.say('a', 'Q: Red or blue? | *Red | Blue | Wait')
  await engine.tick()
  const { id, since } = engine.view().cards[0]!
  engine.answer(id, { option: 2 })
  engine.undo(id)
  await wait(90)
  assert.deepEqual(kept(), [])
  host.broken = true
  engine.answer(id, { option: 1 })
  await wait(90)
  assert.deepEqual(kept(), [], 'it did not arrive')
  host.broken = false
  const pushed = Date.now()
  engine.answer(id, { option: 0 }, { client: 'app', device: 'Phone', how: 'voice' })
  assert.deepEqual(kept(), [], 'it can still be undone')
  // Started again meanwhile: where it came from is not lost.
  engine.stop()
  const again = make()
  await wait(90)
  const [act, ...more] = store.acts(0, Infinity)
  assert.equal(more.length, 0)
  assert.ok(Math.abs(act!.at - pushed) < 20, 'the time of the push')
  assert.deepEqual(act, {
    at: act!.at, kind: 'accept', since, type: 'question', card: id, session: 'a', source: 'orca', agent: 'a', repo: 'sample', branch: 'fix/a',
    question: 'Red or blue?', options: ['Red', 'Blue', 'Wait'], recommended: 0, choice: 0, risky: false, answer: 'Red', asks: 0, client: 'app', device: 'Phone', how: 'voice',
  })
  // The next question of the same agent does not touch it.
  host.say('a', 'Q: Ship it? | Ship | Wait')
  await again.tick()
  again.answer(again.view().cards[0]!.id, { option: 1 })
  await wait(90)
  assert.deepEqual(kept(), [['accept', 'Red'], ['deny', 'Wait']])
  again.stop()
})

test('questions back and cards put off are kept too, and a server started again recovers nothing twice', async () => {
  const { host, engine, store, make } = setup()
  host.say('a', 'Q: Ship it? | Ship | Wait')
  await engine.tick()
  engine.later(engine.view().cards[0]!.id)
  engine.back(engine.view().later[0]!.id)
  await engine.ask(engine.view().cards[0]!.id, 'Did CI pass?', 0)
  host.say('a', 'It did. Q: Ship it? | Ship | Wait')
  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  await wait(90)
  engine.stop()
  make().stop()
  assert.deepEqual(store.acts(0, Infinity).map(a => [a.kind, a.answer, a.asks]), [['later', '', 0], ['back', '', 0], ['ask', 'Did CI pass?', 0], ['accept', 'Ship', 1]])
})

test('an answer to a question on screen counts like any other', async () => {
  const { host, engine, store } = setup()
  const { ask } = answersOnScreen(host)
  ask('a', 'I need to know.', EXPORT)
  await engine.tick()
  engine.answer(engine.view().cards[0]!.id, { replies: [{ options: [0] }, { options: [0, 2] }, { options: [], text: 'On the left' }] })
  await wait(90)
  assert.deepEqual(store.acts(0, Infinity).map(a => [a.kind, a.type, a.answer]), [['choose', 'steps', 'CSV · Date, Total · On the left']])
})
