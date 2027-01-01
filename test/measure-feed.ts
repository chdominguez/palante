import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { commandTeller, type Post } from '../src/feed.ts'
import { attach } from '../src/files.ts'

/**
 * How often the feed gets what is worth a look and nothing else: npm run measure:feed [tuning|checking]
 * It runs the extractor of config.example.json, or of CONFIG, TIMES times on each case. All of them are invented. The prompt was adjusted on `tuning` only.
 * `want` has to be there in that order, `may` can be there, and anything else is wrong. "page#Caption" is a picture inside a page, and "words" a screen without a file. `left` are files that nobody named.
 */
interface Case { name: string; task: string; words: string[]; files?: Record<string, string>; left?: string[]; feed?: string[]; working?: boolean; want: string[]; may?: string[]; figure?: string; replaces?: number }

const png = (name: string, width = 1200, height = 800) => { const data = Buffer.alloc(40 + name.length); data.writeUInt32BE(0x89504e47, 0); data.writeUInt32BE(width, 16); data.writeUInt32BE(height, 20); data.write(name, 33); return data }
const img = (alt: string, width?: number, height?: number) => `<img alt="${alt}" src="data:image/png;base64,${png(alt, width, height).toString('base64')}">`
const text = (n: number) => `<p>${'It takes an afternoon and most of it is waiting. '.repeat(n)}</p>`
const letter = (title: string, alts: string[], more = '') => `<title>${title}</title><h1>${title}</h1>${text(3)}${alts.map(a => `${img(a)}<h2>${a}</h2>${text(5)}`).join('')}${more}`
const visual = (file: string, title: string) => `::orca-visual{file="${file}" title="${title}"}`

const cases: Record<string, Case[]> = {
  tuning: [
    { name: 'a letter with its pictures', task: 'Make the spring letter, with three pictures.', files: { 'letter.html': letter('The spring letter', ['Tomatoes on a balcony', 'A bench from two doors', 'Bread without kneading']) },
      words: ['I have the three pictures. Now I put them in the letter.', `The spring letter is ready, with its three pictures.\n\n${visual('letter.html', 'The spring letter')}\n\nDo I send it on Tuesday?`],
      want: ['letter.html#Tomatoes on a balcony', 'letter.html#A bench from two doors', 'letter.html#Bread without kneading', 'letter.html'] },
    { name: 'only steps', task: 'Fix the date filter.', words: ['I look at how the filter is written.', 'Found it: the month starts at zero. I change `src/filter.ts` and add a test.', 'The tests pass. I open the pull request.'], working: true, want: [], may: ['words'] },
    { name: 'waiting for a machine', task: 'Publish the new version.', words: ['The build is in the queue, two before it.', 'Still waiting. It starts by itself.'], working: true, want: [] },
    { name: 'a result with its number', task: 'Make the search faster.', words: ['The search took 1.4 s because it read the whole table each time. With an index it takes 0.3 s on the same data. All 212 tests pass and it is live.'], want: ['words'], figure: '0.3 s' },
    { name: 'a film', task: 'Cut a trailer of 15 seconds.', words: ['The trailer is ready: [trailer.mp4](out/trailer.mp4). It lasts 15 seconds and the music comes in with the title. The frames are in `out/frames`.'], files: { 'out/trailer.mp4': 'film' }, left: ['out/frames/001.png', 'out/frames/002.png', 'out/frames/003.png'], want: ['out/trailer.mp4'] },
    { name: 'pictures that nobody named', task: 'Draw four posters for the summer market.', words: ['Two of the four are done. I go on with the other two.'], left: ['posters/market-sun.png', 'posters/market-fruit.png'], working: true, want: ['posters/market-sun.png', 'posters/market-fruit.png'] },
    { name: 'a problem that changes the plan', task: 'Move the shop to the new payment service.', words: ['The new payment service does not take cards from outside the country, and a third of the orders pay that way. I stopped before changing anything.'], want: ['words'] },
    { name: 'a better version', task: 'Draw the logo.', feed: ['Logo with a round corner', 'How the market looks at night'], words: ['I drew the logo again with square corners, because the round one did not read when small.\n\n![Logo with square corners](logo-2.png)'], files: { 'logo-2.png': 'x' }, want: ['logo-2.png'], replaces: 1 },
    { name: 'a page to read', task: 'Compare both suppliers.', files: { 'suppliers.html': `<title>Suppliers compared</title><h2>Prices</h2>${text(20)}${img('Prices by month')}<h2>Delivery</h2>${text(20)}` }, words: [`I compared both suppliers over a year. The second is 12% cheaper and arrives two days later.\n\n${visual('suppliers.html', 'Suppliers compared')}`], want: ['suppliers.html'], may: ['words'] },
    { name: 'the same again', task: 'Write the guide.', feed: ['The guide has its ten chapters · From the first day to the first sale'], words: ['As I said, the guide has its ten chapters. Nothing changed since.'], want: [] },
  ],
  checking: [
    { name: 'imágenes de una publicación, con logotipo', task: 'Haz la publicación de las rutas.', files: { 'post.html': letter('Cuatro rutas', ['La ermita', 'El embalse', 'La cumbre'], img('Logotipo', 300, 90)) },
      words: [`Ya está la publicación de las rutas, con las fotos generadas con más luz.\n\n${visual('post.html', 'Cuatro rutas')}`], want: ['post.html#La ermita', 'post.html#El embalse', 'post.html#La cumbre', 'post.html'] },
    { name: 'pasos de un arreglo', task: 'Arregla el botón de pagar.', words: ['Miro el formulario.', 'El botón se quedaba gris si el código postal llevaba un espacio. Lo cambio.', 'Paso las pruebas.'], working: true, want: [], may: ['words'] },
    { name: 'before and after', task: 'Make the table fit on a phone.', words: ['The table fits on a phone now.\n\n![Before](shots/before.png)\n![After](shots/after.png)'], files: { 'shots/before.png': 'x', 'shots/after.png': 'y' }, want: ['shots/before.png', 'shots/after.png'] },
    { name: 'ahorro con su cifra', task: 'Mira si podemos pagar menos por el servidor.', words: ['Con la máquina pequeña basta: no pasa del 40 % de carga. Pagaríamos 18 € al mes en vez de 52 €.'], want: ['words'] },
    { name: 'a document', task: 'Write a contract for the photographer.', words: ['The contract is written, two pages, with the rights of the photos for three years: `contract.pdf`.'], files: { 'contract.pdf': 'x' }, want: ['contract.pdf'], may: [] },
    { name: 'queue', task: 'Render the film.', words: ['Job 31 is in the queue. I check again when it starts.', 'The render has started, it ends in about an hour.'], working: true, want: [] },
    { name: 'informe con gráficas', task: '¿Cuánto gasta la nave?', files: { 'informe.html': `<title>Consumo de la nave</title><h2>Luz</h2>${text(20)}${img('Luz por horas')}<h2>Agua</h2>${text(20)}${img('Agua por meses')}` }, words: [`El informe del último año está listo. La luz de noche es la mitad del gasto.\n\n${visual('informe.html', 'Consumo de la nave')}`], want: ['informe.html'], may: ['words'] },
    { name: 'three covers in a page', task: 'Draw three covers for the book.', files: { 'covers.html': `<title>Covers</title><h1>Covers</h1>${['Lighthouse', 'Harbour', 'Night train'].map(a => img(a, 900, 1400)).join('')}` }, words: [`Three covers for the book.\n\n${visual('covers.html', 'Covers')}`], want: ['covers.html#Lighthouse', 'covers.html#Harbour', 'covers.html#Night train'], may: ['covers.html'] },
    { name: 'checking its own work', task: 'Change the colour of the menu.', words: ['The menu is green now. I looked at it on a phone and on a desktop and it reads well.'], left: ['tmp/check-1.png', 'tmp/check-2.png'], want: [], may: ['tmp/check-1.png', 'tmp/check-2.png', 'words'] },
  ],
}

const { extractor } = JSON.parse(readFileSync(process.env.CONFIG ?? join(import.meta.dirname, '../config.example.json'), 'utf8'))
const base = realpathSync(mkdtempSync(join(tmpdir(), 'palante-feed-')))
process.on('exit', () => rmSync(base, { recursive: true, force: true }))

for (const set of process.argv[2] ? [process.argv[2]] : Object.keys(cases)) {
  const times = Number(process.env.TIMES ?? 1), queue = cases[set]!.flatMap(c => Array.from({ length: times }, () => c)), took: number[] = [], cost: number[] = []
  const results = new Map<string, { right: number; wrong: string[]; said: string[] }>(cases[set]!.map(c => [c.name, { right: 0, wrong: [], said: [] }]))
  await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 8) }, async () => {
    for (let c; (c = queue.shift());) {
      const folder = mkdtempSync(join(base, 'case-')), result = results.get(c.name)!
      for (const [name, body] of [...Object.entries(c.files ?? {}), ...(c.left ?? []).map(l => [l, 'x'])] as [string, string][]) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), /\.(png|jpg)$/.test(name) ? png(name) : body) }
      const found = attach(c.words, [], { workspace: folder, own: folder }, (c.left ?? []).map(l => join(folder, l))), { things } = found
      for (const file of found.files) if (!/^(image|html|video)$/.test(file.kind)) things.push({ file, caption: '', shown: false, text: 0, size: null })
      const began = Date.now(), tell = commandTeller(extractor, undefined, out => { if (out.total_cost_usd) cost.push(out.total_cost_usd) })
      const feed = (c.feed ?? []).map(title => ({ title, text: '' }) as Post)
      await tell({ task: c.task, words: c.words, things, feed, ended: !c.working }).then(told => {
        const got = told.map(({ id }) => { const t = things[id - 1]; return !t ? 'words' : t.page ? `${t.page.name}#${t.caption}` : t.file.path.slice(folder.length + 1) })
        const wanted = got.filter(g => c.want.includes(g))
        const right = wanted.join() === c.want.join() && got.every(g => c.want.includes(g) || c.may?.includes(g)) && (!c.figure || told.some(t => t.figure === c.figure)) && (!c.replaces || told.some(t => t.replaces === c.replaces))
        if (right) result.right++
        else result.wrong.push(JSON.stringify(told.map((t, i) => ({ what: got[i], title: t.title, figure: t.figure || undefined, replaces: t.replaces || undefined }))))
        result.said.push(...told.map(t => [t.figure, t.title, t.text].filter(Boolean).join(' · ')))
      }, error => result.wrong.push(error.message))
      took.push(Date.now() - began)
    }
  }))
  took.sort((a, b) => a - b)
  const all = [...results.values()]
  console.log(`\n${set}: ${all.reduce((n, r) => n + r.right, 0)} of ${took.length} · ${(took[took.length >> 1]! / 1000).toFixed(1)} s each, ${(took.at(-1)! / 1000).toFixed(1)} s the slowest · $${(cost.reduce((a, b) => a + b, 0) / (cost.length || 1)).toFixed(4)}`)
  for (const [name, r] of results) {
    console.log(`  ${r.right}/${times} ${name}${r.wrong.map(w => `\n      got ${w}`).join('')}`)
    if (process.env.SAID) for (const line of r.said) console.log(`      ${line}`)
  }
}
