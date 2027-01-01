import assert from 'node:assert/strict'
import { closeSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { attach, openNamed, whole } from '../src/files.ts'
import { fakeExtract, setup } from './helpers.ts'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'palante-files-'))), workspace = join(base, 'work'), own = join(base, '.chats', 'one')
process.on('exit', () => rmSync(base, { recursive: true, force: true }))
const put = (path: string, text = 'x') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path }
const folders = { workspace, own }
const names = (text: string) => attach([text], [], folders).files.map(f => f.name)
const PICK = [{ label: 'Try it', star: true }, { label: 'Two screens' }, { label: 'Card' }]

put(join(own, 'versions-1a2b.html'), '<!doctype html><style>h2{color:red}</style><main><section><header><h2>Two screens</h2></header></section><section><h2>Try it</h2></section><section><h2>Card</h2><p>Card games</p></section></main>')
const DRAWN = `I drew three versions.

::orca-visual{file="versions-1a2b.html" title="Three versions"}

- **Two screens:** the news, then a screen of reviews.
- **Try it:** people try it inside the sheet. The prompt comes two seconds later.
- **Card:** no pop-up, it sits on top.

**I'd go with Try it.** It keeps what works.

Which one do you want: Two screens, Try it, Card, or a mix?`

test('each option gets its part of a drawing and its words, also when a later message only reminds of them', () => {
  const { files, shots, subs, used } = attach([DRAWN, 'I am waiting for you to pick: **Two screens, Try it, Card**, or a mix.'], PICK, folders)
  assert.deepEqual(files.map(f => [f.name, f.kind, f.at]), [['versions-1a2b.html', 'html', 'versions-1a2b.html']])
  assert.deepEqual(shots.map(s => [s.label, s.mark, !!s.star, s.sub]), [
    ['Try it', 'Try it', true, 'People try it inside the sheet. The prompt comes two seconds later.'],
    ['Two screens', 'Two screens', false, 'The news, then a screen of reviews.'], ['Card', 'Card', false, 'No pop-up, it sits on top.'],
  ])
  assert.deepEqual(subs, shots.map(s => s.sub))
  assert.deepEqual([...used], [0])
})

test('it is the same when the lanes word the names in their own way', () => {
  const marks = (...labels: string[]) => attach([DRAWN], labels.map(label => ({ label })), folders).shots.map(s => [s.label, s.mark, !!s.sub])
  assert.deepEqual(marks('Build Two screens', 'Build Try it', 'Build Card'), [['Build Two screens', 'Two screens', true], ['Build Try it', 'Try it', true], ['Build Card', 'Card', true]])
  assert.deepEqual(marks('Two screens version', 'Try it version').map(([, mark]) => mark), ['Two screens', 'Try it'])
  assert.deepEqual(marks('Yes, build them', 'Something new'), [['Three versions', undefined, false]].map(([label]) => [label, undefined, false]))
})

test('a picture goes to the option of its caption, of its part of the message or of its name', () => {
  for (const name of ['a.png', 'b.png', 'shots/card.png', 'all.png']) put(join(workspace, name))
  const { shots } = attach(['![Everything](all.png)\n\n![Option B: Two screens](b.png)\n\n### Try it\nYou try it there.\n\n![](a.png)\n\n### Costs\nSee `shots/card.png`.'], PICK, folders)
  assert.deepEqual(shots.map(s => [s.label, s.sub]), [['Everything', undefined], ['Try it', 'You try it there.'], ['Two screens', undefined], ['Card', undefined]])
})

test('explanations come from lists, tables and titles', () => {
  const subs = (text: string, ...labels: string[]) => attach([text], labels.map(label => ({ label })), folders).subs
  assert.deepEqual(subs('| Plan | What |\n|---|---|\n| Redis | fast, one more service |\n| Postgres | already there |', 'Redis', 'Postgres'), ['Fast, one more service', 'Already there'])
  assert.deepEqual(subs('1. **Redis** (recommended): fast but new\n2. Postgres - already there', 'Use Redis', 'Use Postgres'), ['Fast but new', 'Already there'])
  assert.deepEqual(subs('- Merge: it goes out today\n- Wait: nothing happens', 'Merge', 'Wait'), ['It goes out today', ''])
  assert.deepEqual(subs('- **Merge:** resolved two conflicts\n- **Tests:** 16 passed, 0 failed', 'Merge now', 'Fix the tests first'), ['', ''], 'a report is not about the options')
  assert.deepEqual(subs('- Tests: 16 passed\n- Docs: done', 'Run the tests', 'Ship it'), ['', ''], 'alike for only one of them')
  assert.deepEqual(subs('The plan for Redis - it is fast and new', 'Redis', 'Postgres'), ['', ''], 'running text that only looks like one')
  assert.deepEqual(subs('- Keep the red one: bright and loud', 'Red one', 'The red one'), ['', ''], 'one that would explain both')
})

test('what the agent shows has a screen, whatever the options say', () => {
  put(join(workspace, 'after.png'))
  put(join(own, 'letter.html'), '<h1>Spring letter</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><p>See you soon</p>')
  for (const no of ['Wait', 'No', 'Not yet', 'Wait without merging', 'Esperar sin fusionar', 'Another version']) {
    const look = (text: string) => { const { files, shots } = attach([text], [{ label: 'Merge it' }, { label: no }], folders); return [files.length, shots.map(s => s.label)] }
    assert.deepEqual(look('It looks like this: ![After](after.png)\n\nMerge it?'), [1, ['After']], no)
    assert.deepEqual(look('::orca-visual{file="letter.html" title="The letter"}\n\nMerge it?'), [1, ['The letter']], no)
    assert.deepEqual(look('Changed after.png and letter.html.\n\nMerge it?'), [1, []], `named, and not shown: ${no}`)
  }
})

test('a film has a screen like a picture, also as a link, and without its file name for a title', () => {
  for (const name of ['compact.mp4', 'b.mov', 'all.mp4', 'raw.mp4', 'sound.mp3']) put(join(workspace, name))
  const shots = (text: string, ...labels: string[]) => attach([text], labels.map(label => ({ label })), folders).shots.map(s => s.label)
  assert.deepEqual(shots('![Tall](b.mov)\n![Compact](compact.mp4)\n![Both](all.mp4)', 'Compact', 'Tall'), ['Both', 'Compact', 'Tall'])
  assert.deepEqual(shots('Film: [all.mp4](all.mp4)\n\nPublish it?', 'Publish', 'Not yet'), [''])
  assert.deepEqual(shots('Cut from `raw.mp4`, with [the sound](sound.mp3).\n\nPublish it?', 'Publish', 'Not yet'), [])
})

test('a page carries the pictures of its folder, and nothing else', () => {
  put(join(workspace, 'mail/img/sun hat.png'), 'hat')
  put(join(workspace, 'logo.svg'), '<svg/>')
  put(join(workspace, 'mail/notes.txt'), 'notes')
  put(join(workspace, 'mail/.private/a.png'), 'hidden')
  put(join(base, 'outside.png'), 'out')
  symlinkSync(join(base, 'outside.png'), join(workspace, 'mail/link.png'))
  const hat = `data:image/png;base64,${Buffer.from('hat').toString('base64')}`, logo = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`
  const show = (html: string) => { put(join(workspace, 'mail/letter.html'), html); return whole(html, attach(['See mail/letter.html'], [], folders).files[0]!) }
  assert.equal(show('<img alt="A hat" src="img/sun%20hat.png?v=2" width=300>'), `<img alt="A hat" src="${hat}" width=300>`)
  assert.equal(show(`<img src='./img/sun hat.png'><img src=../logo.svg>`), `<img src="${hat}"><img src="${logo}">`)
  assert.equal(show(`<td style="background:url('../logo.svg') no-repeat">`), `<td style="background:url(${logo}) no-repeat">`)
  for (const same of ['data:image/gif;base64,R0lGODlhAQABAAAAACw=', 'https://example.com/a.png', '//example.com/a.png', `${base}/outside.png`, '../../outside.png', 'link.png', '.private/a.png', 'notes.txt', 'missing.png', '']) {
    assert.equal(show(`<img src="${same}">`), `<img src="${same}">`, same)
  }
  const big = put(join(workspace, 'mail/big.html'), `<p>${'x'.repeat(3 << 20)}</p>`)
  assert.equal(attach([`See ${big}`], [], folders).files.length, 1, 'bigger than a text may be')
})

test('only files that the agent names, inside its folders or by their whole path, and never through a link', () => {
  put(join(workspace, 'src/app.ts'))
  put(join(base, 'outside.txt'))
  put(join(own, 'film.mp4'))
  symlinkSync(join(base, 'outside.txt'), join(workspace, 'link.txt'))
  symlinkSync(base, join(workspace, 'up'))
  symlinkSync(workspace, join(base, 'jump'))
  assert.deepEqual(names('See `src/app.ts:12`, [the same](src/app.ts) and src/missing.ts.'), ['app.ts'])
  assert.deepEqual(names(`The film is ${join(own, 'film.mp4')}.`), ['film.mp4'])
  assert.deepEqual(names(`Wrote ${join(base, 'outside.txt')}`), ['outside.txt'])
  for (const path of ['../outside.txt', 'src/../../outside.txt', 'link.txt', 'up/outside.txt', `${base}/jump/src/app.ts`, 'https://example.com/src/app.ts', 'src']) assert.deepEqual(names(`See \`${path}\``), [], path)
  assert.deepEqual(names('::orca-visual{file="../../work/src/app.ts"}'), [])
  assert.deepEqual(names('```\nsrc/app.ts\n```'), [])
})

test('never a secret', () => {
  for (const path of ['.env', '.env.local', 'prod.env.json', '.git/info.txt', '.ssh/notes.txt', 'id_rsa.txt', 'aws-credentials.json', 'secrets/list.txt', 'api_key.txt', 'auth-token.json', 'a.pem', 'terraform.tfstate.json']) {
    put(join(workspace, path))
    assert.deepEqual(names(`See [it](${path}) and ${join(workspace, path)}`), [], path)
  }
  put(join(workspace, 'notes.md'), '-----BEGIN OPENSSH PRIVATE KEY-----\nabc')
  assert.equal(openNamed(attach(['See notes.md'], [], folders).files[0]!), null)
})

test('a file is checked again when it is opened', () => {
  const path = put(join(workspace, 'later.txt'), 'fine'), [file] = attach(['See later.txt'], [], folders).files
  const opened = openNamed(file!)!
  closeSync(opened.fd)
  assert.equal(opened.size, 4)
  rmSync(path)
  symlinkSync(join(base, 'outside.txt'), path)
  assert.equal(openNamed(file!), null)
})

test('a card has its files, its screens and the message that explains them, and the answer is still the label alone', async () => {
  const { host, engine, store } = setup()
  host.place = { path: workspace }
  Object.assign(host, { folder: () => own })
  host.say('a', DRAWN)
  host.say('a', 'I am waiting for you to pick. Q: Which one? | *Try it | Two screens | Card')
  await engine.tick()
  const [card] = engine.view().cards
  assert.equal(card!.shots!.length, 3)
  assert.equal(card!.options[0]!.sub, 'People try it inside the sheet. The prompt comes two seconds later.')
  assert.match(card!.text, /^I drew three versions\.[\s\S]*I am waiting/)
  engine.answer(card!.id, { option: 0 })
  assert.equal(store.get(card!.id)!.answer, 'Try it')
})

test('without a line with its very name, an option keeps what the model copied for it', async () => {
  const { host, engine } = setup({}, async context => {
    const found = await fakeExtract(context)
    found.decision!.options.forEach((o, i) => { o.sub = `copied ${i}` })
    return found
  })
  host.say('a', '- Red: bright and loud\n- Blue: calm and quiet\n\nQ: Which one? | Red | Use blue')
  await engine.tick()
  assert.deepEqual(engine.view().cards[0]!.options.map(o => o.sub), ['Bright and loud', 'copied 1'])
})

test('a card from before there were files gets them without asking the model again', async () => {
  let asked = 0
  const { host, engine, store } = setup({}, async context => (asked++, fakeExtract(context)))
  host.place = { path: workspace }
  host.say('a', 'See `src/app.ts`. Q: Red or blue? | Red | Blue')
  await engine.tick()
  const { files, shots, screens, rules, ...old } = engine.view().cards[0]!
  store.save(old)
  await engine.tick()
  const [card] = engine.view().cards
  assert.deepEqual([asked, card!.id, card!.files!.map(f => f.name)], [1, old.id, ['app.ts']])
})

test('the cards that are open get what new rules find, and an app from before gets no films', async () => {
  put(join(workspace, 'ad.mp4'))
  put(join(workspace, 'ad.jpg'))
  const { host, engine, store, make } = setup()
  host.place = { path: workspace }
  const text = 'Film: [ad.mp4](ad.mp4)\n\n![Cover](ad.jpg)\n\n'
  host.say('a', `${text}Q: Publish it? | Publish | Not yet`)
  await engine.tick()
  engine.post({ question: 'Posted?', path: workspace, text, options: [{ label: 'Yes' }, { label: 'No' }] })
  // As the rules before left them: two files, and no screens.
  for (const card of store.live()) { const { screens, rules, ...old } = card; store.save({ ...old, shots: [] }) }
  engine.stop()
  const next = make()
  await next.tick()
  const cards = next.view().cards
  assert.deepEqual(cards.map(c => [c.screens!.map(s => s.label), c.shots!.map(s => s.label)]), [[['', 'Cover'], ['Cover']], [['', 'Cover'], ['Cover']]])
  next.stop()
})
