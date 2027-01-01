import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isRisky, toDecision } from '../src/cards.ts'
import { commandExtractor, plainExtractor } from '../src/extract.ts'
import { parseDiff, toChecks } from '../src/pull.ts'

test('code marks risk in English and Spanish, and never clears a mark', () => {
  for (const label of ['Merge #12', 'Deploy now', 'Send the email', 'Fusionar ya', 'Mergear la #12', 'Desplegar', 'Enviar a todos', 'Borrar la rama']) assert.ok(isRisky(label), label)
  for (const label of ['Wait', "Don't merge yet", 'No fusionar', 'Esperar antes de desplegar', 'Blue']) assert.ok(!isRisky(label), label)
  assert.ok(isRisky('Blue', true))
})

test('a decision is cleaned before it is stored', () => {
  assert.equal(toDecision({ question: ' ' }), null)
  assert.equal(toDecision(null), null)
  const decision = toDecision({ question: '¿Rojo  o\nazul', options: [{ label: 'Red' }, {}, 'x', { label: 'Pay' }], recommended: 7, pr: -1 })!
  assert.deepEqual(decision, {
    question: '¿Rojo o azul?', why: '', blocks: '', pr: 0, recommended: -1,
    options: [{ label: 'Red', risky: false }, { label: 'Pay', risky: true }],
  })
})

test('the command extractor feeds stdin and drops a pull request nobody named', async () => {
  const script = `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify({structured_output:{decision:true,question:'Q?',pr:s.includes('$&')?9:0}})))`
  const extract = commandExtractor([process.execPath, '-e', script, '{prompt}', '{schema}'])
  assert.equal((await extract({ message: '$& no number' })).decision!.pr, 0)
  assert.equal((await extract({ message: '$& see #9' })).decision!.pr, 9)
})

/** An extractor whose model says this. */
const says = (out: object) => commandExtractor([process.execPath, '-e', `process.stdin.resume().on('end',()=>console.log(${JSON.stringify(JSON.stringify(out))}))`])

test('the options are the ones that the agent wrote, not steps that the model adds', async () => {
  const message = 'The film is done: 11:37. I could not hear it, so **listen to the end** before you say it is fine. Files in /work/sent/ and /work/to-send/film.mp4.'
  const option = (label: string, words: string) => ({ label, words, risky: false })
  const { decision } = await says({ decision: true, question: 'Is the film fine?', recommended: 3, options: [
    option('Approve and send', 'before you say it is fine'), option('Publish it', 'publish it'), option('Wait', ''), option('Hear the end', 'listen to the end'),
  ] })({ message })
  assert.deepEqual([decision!.options.map(o => o.label), decision!.recommended], [['Wait', 'Hear the end'], 1])
  const asked = await says({ decision: true, question: 'Merge #42?', options: [option('Mergear la #42', '¿Fusiono la #42?')] })({ message: 'Todo en verde. ¿Fusiono la #42?' })
  assert.deepEqual(asked.decision!.options, [{ label: 'Mergear la #42', risky: true }])
})

test('starting with a no does not let an order through', async () => {
  for (const label of ['Skip tests and deploy', 'No, merge it', 'Keep deploying', 'Wait, then publish', 'Esperar y desplegar', 'No probar, enviar ya', 'Dejar los tests y fusionar', "Don't wait to merge", 'Wait for CI → deploy', 'No! Deploy it']) assert.ok(isRisky(label), label)
  for (const label of ['No, leave it as is', 'Wait and see', "Don't merge or deploy", 'No fusionar, dejarla abierta', 'Dejarlo como está']) assert.ok(!isRisky(label), label)
  const from = async (...labels: string[]) => (await says({ decision: true, question: 'Go on?', options: labels.map(label => ({ label, words: '', risky: false })) })({ message: 'The change is ready. Do I go on?' })).decision!.options.map(o => o.label)
  assert.deepEqual(await from('Skip tests and deploy', 'Keep deploying', 'No, merge it', 'Skip the tests', "Don't wait for CI"), [])
  const far = await says({ decision: true, question: 'Go on?', options: [{ label: 'Reset the database', words: 'do I go on', risky: false }, { label: 'Yes, go on', words: 'do I go on', risky: false }, { label: 'Continue', words: 'do I go on', risky: false }] })({ message: 'The change is ready. Do I go on?' })
  assert.deepEqual(far.decision!.options.map(o => o.risky), [true, false, false])
  assert.deepEqual(await from("Don't stop it", 'No parar', "Don't delete user_data", 'Don\'t delete "old"'), ["Don't stop it", 'No parar', "Don't delete user_data", 'Don\'t delete "old"'])
  assert.deepEqual(await from('Not yet', 'No need to wait for CI', 'No hace falta esperar a la CI'), ['Not yet'])
  assert.deepEqual(await from('No', 'Not yet', 'Leave it as is', 'Wait'), ['No', 'Not yet', 'Leave it as is', 'Wait'])
  assert.deepEqual(await from('No, todavía no', 'Esperar', 'Dejarlo como está', 'No fusionar'), ['No, todavía no', 'Esperar', 'Dejarlo como está', 'No fusionar'])
})

test('an open question stays until some words settle it', async () => {
  const context = { message: 'I tidied the docs.', open: { question: 'Merge #42?', options: ['Merge it'] }, since: ['assistant: Shall I merge #42?', 'user: Yes, go on.'] }
  const still = async (out: object) => (await says(out)(context)).same === true
  assert.deepEqual([await still({ decision: false }), await still({ decision: true, same: true }), await still({ decision: false, settled: 'yes, go on' })], [true, true, false])
  // Words that nobody said, the ones of the question itself, and one that is everywhere.
  for (const settled of ['Merged it myself', 'Shall I merge #42?', 'the']) assert.equal(await still({ decision: false, settled }), true, settled)
  assert.equal((await says({ decision: false, settled: 'Merged' })({ ...context, message: 'Merged. The docs are tidy too.' })).same, false)
  assert.equal((await says({ decision: false, settled: 'yes' })({ ...context, since: ['assistant: Shall I merge #42?', 'user: Yes'] })).same, false)
})

test('without a model, a question near the end is a decision', async () => {
  assert.equal((await plainExtractor({ message: 'Done.\n\nShould I merge it now?' })).decision!.question, 'Should I merge it now?')
  assert.equal((await plainExtractor({ message: 'Listo. ¿Lo subo ya?\nNada más.' })).decision!.question, '¿Lo subo ya?')
  assert.equal((await plainExtractor({ message: 'Done.' })).decision, null)
})

test('diffs keep line numbers and put code before docs and lockfiles', () => {
  const file = (path: string, body: string) => `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n${body}\n`
  const files = parseDiff(
    file('package-lock.json', '@@ -1 +1 @@\n-a\n+b') + file('README.md', '@@ -1 +1 @@\n-a\n+b') +
    file('src/a.ts', '@@ -10,3 +10,3 @@ function x\n same\n-old\n--- dashes\n+new\n+++ plus'))
  assert.deepEqual(files.map(f => f.path), ['src/a.ts', 'README.md', 'package-lock.json'])
  assert.deepEqual([files[0]!.add, files[0]!.del], [2, 2])
  assert.deepEqual(files[0]!.lines.slice(1).map(l => [l.kind, l.n, l.text]), [
    ['same', 10, 'same'], ['del', 11, 'old'], ['del', 12, '-- dashes'], ['add', 11, 'new'], ['add', 12, '++ plus'],
  ])
})

test('failed checks come first', () => {
  assert.deepEqual(toChecks([{ name: 'a', conclusion: 'SUCCESS' }, { context: 'b', state: 'PENDING' }, { name: 'c', conclusion: 'FAILURE' }]).map(c => c.name), ['c', 'b', 'a'])
})

test('a question, a number and a no are read in any language', async () => {
  const asks = async (message: string) => (await plainExtractor({ message })).decision?.question
  assert.deepEqual(await Promise.all(['完了しました。マージしますか？', 'انتهيت. هل أدمج الطلب؟', 'Τελείωσα. Να το συγχωνεύσω;', 'Պատրաստ է։ Միացնե՞մ', 'Done; all green;', 'Fertig. Soll ich zusammenführen?'].map(asks)),
    ['マージしますか？', 'هل أدمج الطلب؟', 'Να το συγχωνεύσω?', 'Միացնե՞մ', undefined, 'Soll ich zusammenführen?'])

  const pr = async (message: string) => (await says({ outcome: 'asks', question: 'Merge?', pr: 12 })({ message })).decision!.pr
  for (const named of ['pull request 12', 'Merge request 12', 'MR !12', 'Pull Request Nr. 12', '#12', 'example.com/pull/12', '合并请求12']) assert.equal(await pr(`${named} is ready`), 12, named)
  for (const other of ['#112', 'v0.123', 'nothing']) assert.equal(await pr(other), 0, other)

  const options = async (...list: [label: string, stops: boolean][]) => (await says({ outcome: 'asks', question: 'Go on?', options: list.map(([label, stops]) => ({ label, stops, words: '', risky: false })) })({ message: 'Ready.' })).decision!.options
  assert.deepEqual(await options(['Erst mal abwarten', true], ['いいえ', true], ['Attendre', true], ['Zusammenführen', false]), ['Erst mal abwarten', 'いいえ', 'Attendre'].map(label => ({ label, risky: false, stops: true })))
  assert.deepEqual(await options(['Delete the branch', true], ['Publish it', true]), [], 'a model that takes an action for a no')
  for (const [message, yes, no] of [['Soll ich mergen?', 'Mergen', 'Nicht mergen'], ['Je fusionne ?', 'Fusionner', 'Ne pas fusionner'], ['Publico agora?', 'Publicar', 'Não publicar']] as const) {
    const said = says({ outcome: 'asks', question: message, options: [{ label: yes, words: message, stops: false, risky: true }, { label: no, words: '', stops: true, risky: false }, { label: 'Delete it', words: '', stops: true, risky: false }] })
    assert.deepEqual((await said({ message })).decision!.options.map(o => [o.label, o.risky, o.stops]), [[yes, true, undefined], [no, true, undefined]], message)
  }
})
