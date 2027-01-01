import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { isRisky, saysNo, stops, toDecision } from '../src/cards.ts'
import { laneKind } from '../src/record.ts'
import { understand } from '../src/voice.ts'
import { learn, LISTS } from '../src/words.ts'

afterEach(() => learn())
/** The example of the guide, so that it is one that works. */
const german = JSON.parse(`{${readFileSync(join(import.meta.dirname, '../docs/configuration.md'), 'utf8').match(/"language": "de",[\s\S]*?\n}/)![0]}}`).words

test('the words of the settings count like the ones in English and Spanish', () => {
  assert.deepEqual(Object.keys(german).sort(), [...LISTS].sort())
  assert.equal(isRisky('Datenbank löschen'), false)
  learn(german)
  for (const label of ['Datenbank löschen', 'LÖSCHEN', 'Zusammenführen', 'Jetzt veröffentlichen']) assert.ok(isRisky(label), label)
  for (const label of ['Blau', 'Im Kaufhaus', 'Gelöst']) assert.ok(!isRisky(label), label)
  for (const label of ['Nein', 'Noch nicht', 'Warten']) assert.ok(saysNo(label), label)
  assert.ok(!saysNo('Nichts davon'), 'only whole words, when there is no star')
  assert.ok(isRisky('Warten und dann löschen'), 'a mark is never taken away')
  assert.equal(laneKind(['Veröffentlichen', 'Warten'], 1), 'deny')
  assert.equal(laneKind(['Ja', 'Blau', 'Rot'], 0), 'accept')
})

test('what is said in another language', () => {
  learn(german)
  const lanes = [{ label: 'Zusammenführen', risky: true }, { label: 'Warten', risky: false }]
  assert.deepEqual(understand('Nein', lanes), { do: 'answer', option: 1 })
  assert.equal(understand('Ja', lanes, 0).do, 'draft', 'a yes is not enough for a lane with a mark')
  assert.deepEqual(understand('Zusammenführen', lanes), { do: 'answer', option: 0 })
  for (const [said, action] of [['Später.', 'later'], ['Zurück', 'back'], ['abschicken', 'send'], ['verwerfen', 'clear']] as const) assert.equal(understand(said, lanes).do, action, said)
  assert.deepEqual(understand('Frag, warum der Test zweimal scheitert', lanes), { do: 'ask', text: 'warum der Test zweimal scheitert' })
  assert.deepEqual(understand('Antworte nimm die grüne', lanes), { do: 'reply', text: 'nimm die grüne' })
})

test('a language without spaces', () => {
  learn({ risky: ['削除', 'マージ'], no: ['いいえ', '待つ', 'しない'] })
  assert.ok(isRisky('データベースを削除する'))
  assert.ok(saysNo('いいえ') && saysNo('まだ待つ'))
  assert.equal(laneKind(['はい', 'いいえ'], 1), 'deny')
})

test('the model can say that an option stops, in any language', () => {
  const { options } = toDecision({ question: 'On publie ?', options: [{ label: 'Publier', risky: true }, { label: 'Attendre', stops: true }] })!
  assert.deepEqual(options.map(o => stops(o)), [false, true])
  assert.equal(laneKind(options, 1), 'deny')
  assert.equal(laneKind(options, 0), 'accept')
  assert.deepEqual(understand('no', options), { do: 'answer', option: 1 })
})

test('an order with its accent is an order, and a word that only starts like one is not', () => {
  for (const label of ['Bórralo', 'Publícalo ya', 'Elimínala', 'Págalo', 'Fusiónalo', 'Envíaselo', 'Roll back production', 'Truncate the table', 'Reset the database']) assert.ok(isRisky(label), label)
  for (const label of ['Pagination first', 'Page by page', 'Compress the images', 'Public API', 'In Mandarin', 'Quite simple']) assert.ok(!isRisky(label), label)
  for (const label of ['Publicar', 'Pagar', 'Comprar', 'Mandar', 'Quitar', 'Pay', 'Merge', 'Desplegar']) assert.ok(isRisky(label), label)
})
