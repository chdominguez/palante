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
