import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { FeedOptions, News, Telling } from '../src/feed.ts'
import { answersOnScreen, setup } from './helpers.ts'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'palante-feed-')))
process.on('exit', () => rmSync(base, { recursive: true, force: true }))
let n = 0
/** A workspace of its own, and a folder where its chat draws. */
function world(feed: Partial<FeedOptions> = {}, options = {}) {
  const home = join(base, String(n++)), work = join(home, 'work'), own = join(home, 'own')
  mkdirSync(work, { recursive: true })
  mkdirSync(own)
  execFileSync('git', ['init', '--quiet', work])
  const put = (path: string, words = path) => { const full = join(home, path); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, words); return full }
  const all = setup({ feed: { everySeconds: 0, wordsMinutes: 0, ...feed }, ...options })
  all.host.place = { path: work }
  Object.assign(all.host, { folder: () => own })
  const look = async () => { await all.engine.tick(); await all.engine.feed.idle(); await all.engine.tick(); await all.engine.feed.idle() }
  /** The feed in words: the title of each post and the question of each card. */
  const read = () => {
    const { cards } = all.engine.view(), { items, posts, seen } = all.engine.feed.view(cards)
    return { lines: items.map(i => ('post' in i ? posts.find(p => p.id === i.post)!.title : cards.find(c => c.id === i.card)!.question)), items, posts, seen }
  }
  return { ...all, put, look, read }
}
const told = (title: string, more: Partial<Telling> = {}): Telling => ({ id: 0, title, text: '', figure: '', worth: 2, replaces: 0, ...more })

test('what an agent shows while it works is there before it asks, and its question comes after it', async () => {
  const { host, put, look, read } = world()
  put('work/one.png'); put('work/two.png')
  host.say('mail', 'The first one.\n\n![A hill](one.png)', 'working')
  host.chats.get('mail')!.entries.push({ kind: 'tool' })
  await look()
  assert.deepEqual(read().lines, ['A hill'])
  host.say('mail', 'And the other.\n\n![A lake](two.png)\n\nQ: Send it? | Send | Wait')
  await look()
  const { lines, items } = read()
  assert.deepEqual(lines, ['And the other', 'A hill', 'A lake', 'Send it?'])
  assert.ok((items.at(-1) as any).about.length, 'it knows what it asks about')
})

test('the model says what is seen, in what order and in which words, and only from what there is', async () => {
  const asked: News[] = []
  const { host, put, look, read } = world({ tell: async news => (asked.push(news), [told('The lake', { id: 2 }), told('The hill', { id: 1 }), told('Nothing', { id: 9 }), told('Four times faster', { figure: '0.3 s' }), told('Made up', { figure: '99 s' })]) })
  put('work/hill.png'); put('work/lake.png')
  host.say('trip', 'See ![](hill.png) and ![](lake.png). It took 0.3 s.')
  await look()
  const { lines, posts } = read()
  assert.deepEqual(lines, ['The lake', 'The hill', 'Four times faster', 'Made up'])
  assert.deepEqual(posts.map(p => p.figure), ['', '', '0.3 s', ''])
  await look()
  assert.equal(asked.length, 1, 'nothing new, no model')
  host.say('trip', 'Again ![](hill.png), the same.')
  await look()
  assert.deepEqual([asked[1]!.things.length, asked[1]!.feed.length], [0, 4], 'the same version of a file is no news')
})

test('without an answer from the model the rules tell it', async () => {
  const { host, put, look, read } = world({ tell: async () => { throw new Error('down') } })
  put('work/plan.png')
  host.say('plan', 'The plan is drawn. It has three rooms.\n\n![The plan](plan.png)')
  await look()
  assert.deepEqual(read().lines, ['The plan', 'The plan is drawn'])
})

test('files that the agent does not name are offered, without the ones git ignores, secrets, code or too many of one folder', async () => {
  const asked: News[] = []
  const { host, put, look } = world({ tell: async news => (asked.push(news), []) })
  put('work/.gitignore', 'cache/')
  host.say('art', 'On it.', 'working')
  host.chats.get('art')!.entries.push({ kind: 'tool' })
  await look()
  asked.length = 0
  for (const path of ['work/out/poster one.png', 'work/cache/old.png', 'work/secret.env.png', 'work/main.ts', 'own/draft.html']) put(path)
  for (let i = 0; i < 20; i++) put(`work/frames/${i}.png`)
  await look()
  const names = asked[0]!.things.map(t => t.file.name)
  assert.equal(names.filter(x => /^\d+\.png$/.test(x)).length, 6)
  assert.deepEqual(names.filter(x => !/^\d+\.png$/.test(x)).sort(), ['draft.html', 'poster one.png'])
})

test('what is seen stays seen, and a new version of it comes again in its place', async () => {
  const { host, put, look, read, engine } = world()
  const path = put('work/logo.png', 'a')
  host.say('logo', '![Logo](logo.png)')
  await look()
  const [first] = read().posts.filter(p => p.file)
  engine.feed.see(read().posts.map(p => p.id))
  assert.deepEqual([read().lines, read().seen.length > 0], [[], true])
  put('work/logo.png', 'bb')
  utimesSync(path, new Date(), new Date(Date.now() + 5000))
  host.say('logo', 'Rounder.\n\n![Logo](logo.png)')
  await look()
  const again = read().posts.filter(p => p.file)
  assert.deepEqual([again.length, again[0]!.again, again[0]!.id === first!.id], [1, true, false])
  rmSync(path)
  assert.ok(!read().posts.some(p => p.file), 'a file that is gone is not in the feed')
})

test('agents take turns, and a question that blocks comes first with only what it is about', async () => {
  const { host, put, look, read, store } = world()
  for (const a of ['a', 'b']) for (const i of [1, 2]) {
    put(`work/${a}${i}.png`)
    host.say(a, `![${a}${i}](${a}${i}.png)`, 'working')
    host.chats.get(a)!.entries.push({ kind: 'tool' })
    await look()
  }
  const { lines } = read()
  assert.match(lines.join(' '), /^(a2 b2 a1 b1|b2 a2 b1 a1)$/)
  put('work/c.png')
  host.say('c', '![c](c.png)\n\nQ: Pay for it? | Pay | Wait')
  await look()
  const [card] = store.live()
  store.save({ ...card!, blocks: 'the release' })
  assert.deepEqual(read().lines.slice(0, 2), ['c', 'Pay for it?'])
})

test('an answer leaves what it was about as seen', async () => {
  const { host, put, look, read, engine } = world()
  put('work/x.png')
  host.say('x', '![x](x.png)\n\nQ: Keep it? | Keep | Drop')
  await look()
  engine.answer(engine.view().cards[0]!.id, { option: 0 })
  assert.deepEqual(read().lines.filter(l => l === 'x'), [])
  engine.stop()
})

test('a question that waits for longer than the feed remembers keeps what it is about', async () => {
  const { host, put, look, read, store } = world()
  put('work/old.png')
  host.say('old', '![Old](old.png)\n\nQ: Still this one? | Yes | No')
  await look()
  const [card] = store.live()
  store.save({ ...card!, since: Date.now() - 30 * 86_400_000 })
  for (const post of store.posts()) store.drop(post.id)
  assert.deepEqual(read().lines, ['Old', 'Still this one?'])
  const { version } = store
  await look()
  read()
  assert.deepEqual([store.posts().length, read().lines.length, store.version - version < 3], [1, 2, true], 'and it is not made again each time')
})

test('what a chat said before the feed is no news, neither at first nor after a while', async () => {
  const asked: News[] = []
  const { host, look } = world({ wordsMinutes: 15, tell: async news => (asked.push(news), []) })
  for (let i = 0; i < 50; i++) { host.say('old', `Task ${i} is done.`); host.chats.get('old')!.entries.push({ kind: 'message', role: 'user', text: `Do ${i + 1}` }) }
  host.say('old', 'On it.', 'working')
  host.chats.get('old')!.entries.push({ kind: 'tool' })
  await look()
  const now = Date.now
  try {
    Date.now = () => now() + 16 * 60_000
    await look()
  } finally { Date.now = now }
  assert.deepEqual(asked.map(a => a.words), [['On it.']])
})

test('a long chat with nothing new asks the model nothing', async () => {
  let asked = 0
  const { host, look } = world({ tell: async () => (asked++, []) })
  host.say('long', 'Begun.', 'working')
  host.chats.get('long')!.entries.push({ kind: 'tool' })
  await look()
  for (let i = 0; i < 900; i++) host.say('long', `Step ${i}.`, 'working')
  host.chats.get('long')!.entries.push({ kind: 'tool' })
  await look()
  asked = 0
  for (let i = 0; i < 3; i++) await look()
  assert.equal(asked, 0)
})

test('a file that nobody named is of nobody when two agents were at work in its folder', async () => {
  const asked: News[] = []
  const { host, put, look } = world({ tell: async news => (asked.push(news), []) })
  for (const id of ['one', 'two']) { host.say(id, 'On it.', 'working'); host.chats.get(id)!.entries.push({ kind: 'tool' }) }
  await look()
  asked.length = 0
  put('work/holiday.png')
  await look()
  assert.deepEqual(asked.flatMap(a => a.things.map(t => t.file.name)), [])
  // The other one ended long ago: it cannot be its file.
  host.chats.get('two')!.agent = { ...host.chats.get('two')!.agent, state: 'done', updatedAt: Date.now() - 3_600_000 }
  put('work/poster.png')
  await look()
  assert.ok(asked.some(a => a.things.some(t => t.file.name === 'poster.png')))
})

test('a file of an agent that is left out is not given to another one', async () => {
  const asked: News[] = []
  const { host, put, look } = world({ tell: async news => (asked.push(news), []) }, { exclude: ['helper'] })
  for (const id of ['builder', 'helper']) { host.say(id, 'On it.', 'working'); host.chats.get(id)!.entries.push({ kind: 'tool' }) }
  await look()
  assert.deepEqual(asked.flatMap(a => a.words), ['On it.'], 'nobody reads the one left out')
  asked.length = 0
  put('work/chart.png')
  await look()
  assert.deepEqual(asked.flatMap(a => a.things.map(t => t.file.name)), [])
})

test('a page with a part for each option is a screen for each part', async () => {
  const { host, put, look, read } = world()
  put('work/ways.html', '<h2>Side panel</h2><div>a</div><h2>Top bar</h2><div>b</div>')
  host.say('ways', 'Both are drawn in [the page](ways.html).\n\nQ: Which one? | Side panel | Top bar')
  await look()
  const { lines, items, posts } = read()
  assert.deepEqual(lines.slice(-3), ['Side panel', 'Top bar', 'Which one?'])
  assert.deepEqual(posts.flatMap(p => p.shot?.mark ?? []), ['Side panel', 'Top bar'])
  assert.equal((items.at(-1) as any).about.length, 2)
  await look()
  assert.equal(read().posts.length, posts.length)
})

test('the newest of an agent comes first, and its question with what it is about', async () => {
  const { host, put, look, read } = world()
  for (const i of [1, 2, 3]) {
    put(`work/p${i}.png`)
    host.chats.get('a')?.entries.push({ kind: 'message', role: 'user', text: `Task ${i}` })
    host.say('a', `![p${i}](p${i}.png)`, 'working')
    host.chats.get('a')!.entries.push({ kind: 'tool' })
    await look()
  }
  assert.deepEqual(read().lines, ['p3', 'p2', 'p1'])
  host.say('a', 'Ready.\n\nQ: Publish it? | Publish | Wait')
  await look()
  const { lines, items, posts } = read()
  assert.deepEqual(lines, ['Ready', 'p3', 'Publish it?', 'p2', 'p1'])
  assert.deepEqual((items[2] as any).about.map((id: string) => posts.find(p => p.id === id)!.title), ['p3'])
})

test('without a model a picture that is only named is shown when it is the only one of its message', async () => {
  const { host, put, look, read } = world()
  for (const name of ['one', 'two', 'three']) put(`work/${name}.png`)
  host.say('a', 'It is in `one.png`.')
  await look()
  assert.deepEqual(read().posts.flatMap(p => p.file?.name ?? []), ['one.png'])
  host.say('b', 'They are in `two.png` and `three.png`.')
  await look()
  assert.deepEqual(read().posts.flatMap(p => p.file?.name ?? []), ['one.png'])
})

test('what nobody named in a main checkout is of the project', async () => {
  const { host, put, look, read } = world({ tell: async ({ things }) => things.map((t, i) => told(t.file.name, { id: i + 1 })) })
  host.place = { ...host.place, repo: 'garden', name: 'agent', fixed: true } as any
  host.say('a', 'At it.', 'working')
  await look()
  put('work/mine.png'); put('work/its.png'); put('own/drawn.png')
  host.say('a', 'I made `its.png`.')
  await look()
  const by = Object.fromEntries(read().posts.map(p => [p.title, p.agent]))
  assert.equal(by['mine.png'], 'garden')
  assert.notEqual(by['its.png'], 'garden')
  assert.notEqual(by['drawn.png'], 'garden')
})

test('a question asked with a tool comes after the rest of its task too', async () => {
  const { host, put, look, read } = world(), { ask } = answersOnScreen(host)
  put('work/old.png'); put('work/new.png')
  host.say('a', '![old](old.png)', 'working')
  host.chats.get('a')!.entries.push({ kind: 'tool' })
  await look()
  host.chats.get('a')!.entries.push({ kind: 'message', role: 'user', text: 'Now another' })
  host.say('a', '![new](new.png)', 'working')
  host.chats.get('a')!.entries.push({ kind: 'tool' })
  await look()
  ask('a', 'One thing first.', [{ question: 'Publish it?', options: ['Publish', 'Wait'] }])
  await look()
  assert.deepEqual(read().lines, ['One thing first', 'new', 'Publish it?', 'old'])
})

/** A logo, and then a map for a second task with the same words. */
async function twice(cut: boolean) {
  const all = world(), { host, put, look, read } = all
  const task = () => host.chats.get('a')!.entries.push({ kind: 'message', role: 'user', text: 'Continue' })
  for (const name of ['logo', 'map', 'key']) put(`work/${name}.png`)
  host.say('a', 'Hello.'); task()
  host.say('a', 'The logo.\n\n![logo](logo.png)')
  await look()
  task()
  host.say('a', 'The map.\n\n![map](map.png)', 'working')
  host.chats.get('a')!.entries.push({ kind: 'tool' })
  await look()
  // The source gives only the last ones.
  if (cut) host.chats.get('a')!.entries.splice(0, host.chats.get('a')!.entries.length - 1)
  host.say('a', 'Its key.\n\n![key](key.png)\n\nQ: Should I publish it? | Publish | Wait')
  await look()
  const { lines } = read(), at = lines.indexOf('Should I publish it?')
  return { before: lines.slice(0, at), after: lines.slice(at + 1) }
}
test('two tasks with the same words are two tasks', async () => {
  const { before, after } = await twice(false)
  assert.ok(before.includes('map'))
  assert.deepEqual(after.sort(), ['The logo', 'logo'])
})
test('a task goes on being the same when the chat is so long that it is out of sight', async () => {
  const { before, after } = await twice(true)
  assert.ok(before.includes('map'))
  assert.deepEqual(after.sort(), ['The logo', 'logo'])
})
