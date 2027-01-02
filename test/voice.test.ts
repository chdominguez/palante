import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { toDecision } from '../src/cards.ts'
import { hear, httpTranscriber, understand, repoIn } from '../src/voice.ts'
import { Phrases } from '../web/ear.js'

const lanes = (...labels: string[]) => toDecision({ question: 'x', options: labels.map(label => ({ label })) })!.options
const says = (text: string, labels: string[], recommended = -1) => {
  const heard = understand(text, lanes(...labels), recommended)
  return heard.do === 'answer' ? labels[heard.option] : heard.do
}

test('a phrase about one lane picks it, whatever the ending', () => {
  const magic = ['Brasas', 'Seda', 'Espejo']
  assert.equal(says('La segunda, la de seda.', magic), 'Seda')
  assert.equal(says('la tercera', magic), 'Espejo')
  assert.equal(says('Pues mejor brasas, por favor', magic), 'Brasas')
  assert.deepEqual(['The first one.', 'The second one.', 'the third one', 'one', 'Two'].map(text => says(text, magic)), ['Brasas', 'Seda', 'Espejo', 'Brasas', 'Seda'])
  assert.equal(says('The second one', ['Merge #42', 'Deploy it']), 'draft', 'one that is hard to take back has to be named')
  const merge = ['Fusionar #352', 'Esperar al simulador', 'Pedir cambios']
  assert.equal(says('fusionalo.', merge), 'Fusionar #352')
  assert.equal(says('Sí, fusiona', merge), 'Fusionar #352')
  assert.equal(says('No, espera al simulador.', merge), 'Esperar al simulador')
  assert.equal(says('Merge it.', ['Merge #42', 'Wait']), 'Merge #42')
  assert.equal(says("Don't merge yet", ['Merge now', "Don't merge yet"]), "Don't merge yet")
})

test('talk that is not about the card never answers', () => {
  const merge = ['Fusionar #352', 'Esperar al simulador']
  for (const text of [
    'Ayer le dije a Marta que fusionar aquello era una locura', 'No fusiones', 'Fusionar o esperar', 'Hay que comprar pan', 'La cuarta',
  ]) assert.equal(says(text, merge), 'draft', text)
  assert.equal(says(' … ', merge), 'nothing')
})

test('a bare yes or no needs one clear lane, and never sets off a risky one', () => {
  assert.equal(says('Sí', ['Merge #42', 'Wait']), 'draft')
  assert.equal(says('No', ['Merge #42', 'Wait']), 'Wait')
  assert.equal(says('vale', ['Rojo', 'Azul'], 1), 'Azul')
  assert.equal(says('vale', ['Rojo', 'Azul']), 'draft')
  assert.equal(says('Sí.', ['Sí', 'No']), 'Sí')
})

test('a risky lane has to be named', () => {
  for (const [text, labels] of [
    ['La primera', ['Fusionar', 'Esperar']], ['Uno', ['Fusionar', 'Esperar']], ['La segunda.', ['Esperar', 'Fusionar']],
    ['Ya', ['Desplegar ya', 'Esperar']], ['the first one', ['Merge #42', 'Wait']], ['now', ['Deploy now', 'Wait']], ['Ahora', ['Desplegar ahora', 'Esperar']], ['Todo', ['Borrar todo', 'Nada']], ['42', ['Merge #42', 'Wait']],
  ] as const) assert.equal(says(text, [...labels]), 'draft', text)
  const yes = toDecision({ question: 'x', options: [{ label: 'Sí', risky: true }, { label: 'No' }] })!.options
  assert.equal(understand('Sí', yes).do, 'draft')
  assert.equal(says('Despliega ya', ['Desplegar ya', 'Esperar']), 'Desplegar ya')
  assert.equal(says('La primera, fusiona', ['Fusionar', 'Esperar']), 'Fusionar')
  assert.equal(says('Pay', ['Pay', 'Wait']), 'Pay')
  assert.equal(says('Merge', ['Merge #42', 'Wait']), 'Merge #42')
})

test('a number may be how many, and not which one', () => {
  const close = (...labels: string[]) => labels.map(label => ({ label, risky: true }))
  assert.equal(understand('Cerrar los dos', close('Cerrar parser', 'Cerrar palette', 'Cerrar los 2')).do, 'draft')
  assert.deepEqual(understand('Cerrar los 2', close('Cerrar parser', 'Cerrar palette', 'Cerrar los 2')), { do: 'answer', option: 2 })
  assert.deepEqual(understand('Cerrar palette', close('Cerrar parser', 'Cerrar palette', 'Cerrar los 2')), { do: 'answer', option: 1 })
})

test('everyday phrases to other people stay a draft', () => {
  for (const text of ['Dile que ya voy', 'Tell him I am coming', 'Pregunta por la cena mañana']) assert.equal(says(text, ['Rojo', 'Azul']), 'draft', text)
})

test('a slip of the recognizer still finds the lane, unless it is a risky one', () => {
  assert.equal(says('Ceda.', ['Brasas', 'Seda']), 'Seda')
  assert.equal(says('Aura no', ['Rojo', 'Azul']), 'later')
  assert.equal(says('Boralo', ['Rojo', 'Azul']), 'clear')
  assert.equal(says('Despliega', ['Desplegar', 'Esperar']), 'Desplegar')
  assert.equal(says('Funciona', ['Fusionar', 'Esperar']), 'draft')
  assert.equal(says('Ayer', ['Rojo', 'Azul']), 'draft')
})

test('commands, questions and your own words', () => {
  const say = (text: string) => understand(text, lanes('Rojo', 'Azul'))
  assert.deepEqual(say('Ahora no.'), { do: 'later' })
  assert.deepEqual(say('¡Deshacer!'), { do: 'back' })
  assert.deepEqual(say('Envíalo.'), { do: 'send' })
  assert.deepEqual(say('Bórralo'), { do: 'clear' })
  assert.deepEqual(say('Pregúntale por qué falló la CI dos veces.'), { do: 'ask', text: 'por qué falló la CI dos veces.' })
  assert.deepEqual(say('Ask why CI failed'), { do: 'ask', text: 'why CI failed' })
  assert.deepEqual(say('Contesta verde, como el logo'), { do: 'reply', text: 'verde, como el logo' })
  assert.deepEqual(understand('Ahora no', lanes('Publicar', 'Ahora no')), { do: 'answer', option: 1 })
})

test('a short phrase that fits nothing is heard again, but not to merge', async () => {
  const options = toDecision({ question: 'x', options: [{ label: 'Fusionar' }, { label: 'Esperar' }] })!.options
  const run = async (first: string, second: string, seconds = 1) => {
    const hints: (string | undefined)[] = []
    const heard = await hear(Buffer.alloc(seconds * 32_000), async (_, hint) => (hints.push(hint), hint ? second : first), 'es', options)
    return { heard, hints }
  }
  const { heard, hints } = await run('Oh dunno.', 'Ahora no.')
  assert.deepEqual(heard, { text: 'Ahora no.', do: 'later' })
  assert.match(hints[1]!, /^Fusionar\. Esperar\. Ahora no\./)
  assert.deepEqual((await run('Who is it', 'Fusiona')).heard, { text: 'Who is it', do: 'draft' })
  assert.deepEqual((await run('Yeah.', 'No.')).heard, { text: 'No.', do: 'answer', option: 1 })
  assert.equal((await run('', 'La segunda.')).heard.do, 'nothing', 'noise')
  assert.equal((await run('Oh dunno.', 'Ahora no.', 5)).hints.length, 1, 'a long phrase')
  assert.equal((await run('Fusiona', 'x')).hints.length, 1)
})

test('sound goes out as a WAV file in a form', async () => {
  let got = Buffer.alloc(0)
  const server = createServer(async (req, res) => {
    for await (const chunk of req) got = Buffer.concat([got, chunk])
    res.end(JSON.stringify({ text: ' Hola ' }))
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const text = await httpTranscriber(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, 'es')(Buffer.from([1, 0, 2, 0]))
  server.close()
  assert.equal(text, 'Hola')
  const at = got.indexOf('RIFF')
  assert.equal(got.readUInt32LE(at + 24), 16_000)
  assert.deepEqual([...got.subarray(at + 44, at + 48)], [1, 0, 2, 0])
})

test('phrases are cut by loudness against the room', () => {
  const phrases = new Phrases()
  let size = 0
  const run = (level: number, frames: number) => Array.from({ length: frames }, () => {
    const event = phrases.feed(Float32Array.from({ length: 512 }, (_, i) => level * Math.SQRT2 * Math.sin(i * 0.3)))
    if (event === 'end') size = phrases.pcm.length / 512
    return event
  }).filter(Boolean)
  assert.deepEqual(run(0.002, 60), [], 'a quiet room')
  assert.deepEqual(run(0.08, 20), ['start'])
  assert.deepEqual(run(0.002, 10), [], 'a breath does not end it')
  assert.deepEqual(run(0.08, 20), [])
  assert.deepEqual(run(0.002, 40), ['end'])
  assert.ok(size > 74 && size < 90, `${size} frames, with the sound before the first loud one`)
  assert.deepEqual(run(0.1, 2), [], 'a click')
  assert.deepEqual(run(0.002, 40), [])
  assert.deepEqual(run(0.03, 2000).filter(x => x === 'start').length, 1, 'a fan that starts is not speech for ever')
})

test('a dictated task names its repo only when it is clear', () => {
  const repos = [['1', 'web'], ['2', 'web-shop'], ['3', 'papercrane'], ['4', 'catálogo']].map(([id, name]) => ({ id: id!, name: name! }))
  const cases: [string, string | undefined][] = [
    ['En web, añade un modo oscuro', '1'],
    ['Fix the cart in web shop', '2'],
    ['En el proyecto paper crane cambia el título', '3'],
    ['Para Catálogo: ordena la lista', '4'],
    ['En el repo web arregla el pie', '1'],
    ['Añade un botón en la web', undefined],
    ['Haz una web nueva', undefined],
    ['Copia el pie de en web a en papercrane', undefined],
    ['In', undefined],
  ]
  for (const [said, id] of cases) assert.equal(repoIn(said, repos), id, said)
})
