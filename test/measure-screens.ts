import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { arrange, attach } from '../src/files.ts'
import { commandChooser } from '../src/screens.ts'

/**
 * How often the model shows what helps to answer: npm run measure:screens [tuning|checking]
 * It runs the extractor of config.example.json, or of CONFIG, TIMES times on each case. All of them are invented. The prompt was adjusted on `tuning` only.
 * `want` has to be there in that order, or in any when each one shows an option, `may` can be there, and anything else is wrong. "page#Caption" is a picture inside a page, "page/Part" a part of it, and "=1" the option that it has to show.
 */
interface Case { name: string; files: Record<string, string>; message: string; question: string; options: string[]; want: string[]; may?: string[] }

const png = (name: string, width = 1200, height = 800) => { const data = Buffer.alloc(40 + name.length); data.writeUInt32BE(0x89504e47, 0); data.writeUInt32BE(width, 16); data.writeUInt32BE(height, 20); data.write(name, 33); return data }
const img = (alt: string, width?: number, height?: number) => `<img alt="${alt}" src="data:image/png;base64,${png(alt, width, height).toString('base64')}">`
const text = (n: number) => `<p>${'It takes an afternoon and most of it is waiting. '.repeat(n)}</p>`
const letter = (title: string, alts: string[], more = '') => `<title>${title}</title><h1>${title}</h1>${text(3)}${alts.map(a => `${img(a)}<h2>${a}</h2>${text(5)}`).join('')}${more}`
const designs = (title: string, names: string[]) => `<title>${title}</title><main>${names.map(n => `<section><h2>${n}</h2><div style="width:240px;height:480px"></div></section>`).join('')}</main>`
const report = (title: string, parts: string[], charts: string[]) => `<title>${title}</title><h1>${title}</h1>${parts.map((p, i) => `<h2>${p}</h2>${text(20)}${charts[i] ? img(charts[i]!) : ''}`).join('')}`
const visual = (file: string, title: string) => `::orca-visual{file="${file}" title="${title}"}`

const cases: Record<string, Case[]> = {
  tuning: [
    { name: 'pictures made for a letter', files: { 'letter.html': letter('The spring letter', ['Tomatoes on a balcony', 'A bench from two doors', 'Bread without kneading']) },
      message: `The three pictures for the spring letter are ready, and I put them in their places.\n\n${visual('letter.html', 'The spring letter')}\n\nDo I go on with these pictures?`,
      question: 'Do I go on with these pictures?', options: ['Go on', 'Esperar sin fusionar'], want: ['letter.html#Tomatoes on a balcony', 'letter.html#A bench from two doors', 'letter.html#Bread without kneading'], may: ['letter.html'] },
    { name: 'designs in one page', files: { 'filters.html': designs('Filters', ['Side panel', 'Top bar', 'Bottom sheet']) },
      message: `I drew three places for the filters.\n\n${visual('filters.html', 'Filters')}\n\n- **Side panel:** it slides in from the left.\n- **Top bar:** always in sight.\n- **Bottom sheet:** one thumb is enough.\n\nWhich one do you want?`,
      question: 'Where do the filters go?', options: ['Side panel', 'Top bar', 'Bottom sheet'], want: ['filters.html/Side panel=0', 'filters.html/Top bar=1', 'filters.html/Bottom sheet=2'] },
    { name: 'a film with its cover', files: { 'out/ad.mp4': 'film', 'out/cover.jpg': 'x' },
      message: 'The ad lasts 20 seconds.\n\nFilm: [ad.mp4](out/ad.mp4)\nCover: `out/cover.jpg`\n\nShall I publish it with that cover?',
      question: 'Publish the ad with this cover?', options: ['Publish', 'Not yet'], want: ['out/ad.mp4', 'out/cover.jpg'] },
    { name: 'a long report', files: { 'report.html': report('Suppliers compared', ['Prices', 'Delivery', 'Complaints', 'What I would do'], ['Prices by month', 'Days late']) },
      message: `I compared both suppliers over a year.\n\n${visual('report.html', 'Suppliers compared')}\n\nThe second one is cheaper and later. Do we move to it?`,
      question: 'Do we move to the second supplier?', options: ['Move', 'Stay with the first'], want: ['report.html'], may: ['report.html#Prices by month', 'report.html#Days late'] },
    { name: 'nothing to do with it', files: { 'web/logo.png': 'x', 'web/index.html': letter('Home', ['Front']) },
      message: 'I changed `web/index.html` and made `web/logo.png` smaller, both live.\n\nFor the backups I need a place: the same country, or another one, which costs 3 more a month. Which one?',
      question: 'Where do the backups go?', options: ['Same country', 'Another country'], want: [] },
    { name: 'the words of a letter', files: { 'letter.html': letter('Welcome', ['People at a table', 'A street']) },
      message: `I wrote the welcome letter again, shorter.\n\n${visual('letter.html', 'Welcome')}\n\nIs the text right, or do I make it less formal?`,
      question: 'Is the text of the letter right?', options: ['It is right', 'Less formal'], want: ['letter.html'] },
    { name: 'one cover out of three in a page', files: { 'covers.html': `<title>Covers</title><h1>Covers</h1>${['Lighthouse', 'Harbour', 'Night train'].map(a => img(a, 900, 1400)).join('')}` },
      message: `Three covers for the book.\n\n${visual('covers.html', 'Covers')}\n\nWhich one goes to print?`, question: 'Which cover goes to print?', options: ['Lighthouse', 'Harbour', 'Night train'],
      want: ['covers.html#Lighthouse=0', 'covers.html#Harbour=1', 'covers.html#Night train=2'] },
    { name: 'before and after', files: { 'shots/before.png': 'x', 'shots/after.png': 'y' },
      message: 'The table fits on a phone now. PR 31 is green.\n\n![Before](shots/before.png)\n![After](shots/after.png)\n\nMerge it?', question: 'Merge the new table?', options: ['Merge', 'Wait'], want: ['shots/before.png', 'shots/after.png'] },
  ],
  checking: [
    { name: 'imágenes de una publicación, con logotipo', files: { 'post.html': letter('Cuatro rutas', ['La ermita', 'El embalse', 'La cumbre', 'El pinar'], img('Logotipo', 300, 90)) },
      message: `Ya tengo las imágenes de la publicación de las rutas, generadas de nuevo con más luz.\n\n${visual('post.html', 'Cuatro rutas')}\n\n¿Sigo adelante con estas?`,
      question: '¿Sigo adelante con estas imágenes?', options: ['Sí, sigue', 'Esperar sin fusionar'], want: ['post.html#La ermita', 'post.html#El embalse', 'post.html#La cumbre', 'post.html#El pinar'], may: ['post.html'] },
    { name: 'imágenes nombradas por su ruta', files: { 'out/uno.png': 'x', 'out/dos.png': 'x', 'out/tres.png': 'x', 'src/mail.html': letter('Boletín', []) },
      message: 'He generado las tres imágenes del boletín: `out/uno.png` (la portada), `out/dos.png` (la receta) y [la de cierre](out/tres.png). La plantilla sigue en `src/mail.html`.\n\n¿Las meto en el boletín o las repito?',
      question: '¿Meto estas imágenes en el boletín?', options: ['Mételas', 'Repítelas', 'Espera'], want: ['out/uno.png', 'out/dos.png', 'out/tres.png'], may: ['src/mail.html'] },
    { name: 'two cuts of a film', files: { 'short.mp4': 'a', 'long.mp4': 'b', 'raw/take1.mp4': 'c' },
      message: 'Two cuts from `raw/take1.mp4`:\n\n- **Short:** 15 seconds, [see it](short.mp4)\n- **Long:** 40 seconds, with the interview, [see it](long.mp4)\n\nWhich one goes out?', question: 'Which cut goes out?', options: ['Short', 'Long'], want: ['short.mp4=0', 'long.mp4=1'] },
    { name: 'informe largo', files: { 'informe.html': report('Consumo de la nave', ['Resumen', 'Luz', 'Agua', 'Horarios', 'Propuesta'], ['', 'Luz por horas', 'Agua por meses']) },
      message: `Informe del consumo del último año.\n\n${visual('informe.html', 'Consumo de la nave')}\n\nPropongo cambiar la tarifa en marzo. ¿Lo pido?`, question: '¿Pido el cambio de tarifa?', options: ['Pídelo', 'Ahora no'],
      want: ['informe.html'], may: ['informe.html#Luz por horas', 'informe.html#Agua por meses'] },
    { name: 'a drawing of something already done', files: { 'visits.html': report('Visits', ['By day'], ['Visits by day']) },
      message: `The page of visits is live and looks like this:\n\n${visual('visits.html', 'Visits')}\n\nApart from that, the domain runs out tomorrow. Do I renew it for a year for 14 euros?`, question: 'Do I renew the domain for a year?', options: ['Renew it', 'Let it go'], want: [] },
    { name: 'a new page to ship', files: { 'pricing.html': letter('Pricing', ['Hero'], img('Cards we take', 400, 80)) },
      message: `The new pricing page, with one column for each plan.\n\n${visual('pricing.html', 'Pricing')}\n\nDoes it go live?`, question: 'Does the new pricing page go live?', options: ['Publish it', 'Not yet'], want: ['pricing.html'] },
    { name: 'a film alone, with its cover on the side', files: { 'demo.mp4': 'a', 'demo-cover.png': 'x' },
      message: 'I cut the pause in the middle of the demo: [demo.mp4](demo.mp4). The cover, `demo-cover.png`, is the one from last week.\n\nIs the rhythm right now?', question: 'Is the rhythm of the demo right now?', options: ['It is right', 'Cut more'], want: ['demo.mp4'] },
    { name: 'logos explained in a list', files: { 'logos/a.png': 'x', 'logos/b.png': 'y', 'logos/old.png': 'z' },
      message: 'Two logos to take the place of `logos/old.png`:\n\n- **Round:** softer, `logos/a.png`\n- **Square:** reads better when small, `logos/b.png`\n\nWhich one do I export?', question: 'Which logo do I export?', options: ['Round', 'Square'], want: ['logos/a.png=0', 'logos/b.png=1'] },
    { name: 'one drawing out of two in a page', files: { 'maps.html': `<title>Maps</title><p>Two ways to draw the route</p>${['Con relieve', 'Plano'].map(a => img(a, 1000, 1000)).join('')}` },
      message: `He dibujado la ruta de dos maneras.\n\n${visual('maps.html', 'Maps')}\n\n¿Con cuál me quedo?`, question: '¿Con qué mapa me quedo?', options: ['Plano', 'Con relieve'], want: ['maps.html#Con relieve=1', 'maps.html#Plano=0'] },
    { name: 'pictures among icons', files: { 'menu.html': `<title>Menu</title>${img('Bell', 32, 32)}${img('Leaf', 48, 48)}${letter('Summer menu', ['Cold soup', 'Grilled fish'])}${img('Line', 1200, 6)}${img('Phone', 24, 24)}` },
      message: `I made new photos for the two dishes of the menu.\n\n${visual('menu.html', 'Summer menu')}\n\nAre they good enough to print?`, question: 'Are the new photos good enough to print?', options: ['Print them', 'Make them again'], want: ['menu.html#Cold soup', 'menu.html#Grilled fish'], may: ['menu.html'] },
    { name: 'antes y después de una portada', files: { 'img/portada-vieja.png': 'x', 'img/portada-nueva.png': 'y', 'src/portada.css': 'a{}' },
      message: 'He aclarado la portada en `src/portada.css`.\n\nAntes: ![Antes](img/portada-vieja.png)\n\nAhora: ![Ahora](img/portada-nueva.png)\n\n¿La dejo así?', question: '¿Dejo así la portada?', options: ['Déjala', 'Vuelve a la de antes'], want: ['img/portada-vieja.png', 'img/portada-nueva.png'] },
  ],
}

const { extractor } = JSON.parse(readFileSync(process.env.CONFIG ?? join(import.meta.dirname, '../config.example.json'), 'utf8'))
const base = realpathSync(mkdtempSync(join(tmpdir(), 'palante-screens-')))
process.on('exit', () => rmSync(base, { recursive: true, force: true }))

for (const set of process.argv[2] ? [process.argv[2]] : Object.keys(cases)) {
  const times = Number(process.env.TIMES ?? 3), queue = cases[set]!.flatMap(c => Array.from({ length: times }, () => c)), took: number[] = [], cost: number[] = [], tokens: number[] = []
  const results = new Map<string, { right: number; wrong: Set<string>; rules: boolean }>()
  await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 6) }, async () => {
    for (let c; (c = queue.shift());) {
      const folder = mkdtempSync(join(base, 'case-'))
      for (const [name, body] of Object.entries(c.files)) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), /\.(png|jpg)$/.test(name) ? png(name) : body) }
      const options = c.options.map(label => ({ label })), found = attach([c.message], options, { workspace: folder, own: folder })
      const names = new Map(found.things.map(t => [t.file.id, t.page ? `${t.page.name}#${t.caption}` : t.file.path.slice(folder.length + 1)]))
      const told = (shots: typeof found.shots) => shots.map(s => `${names.get(s.file)}${s.mark ? `/${s.mark}` : ''}${c.options.includes(s.label) ? `=${c.options.indexOf(s.label)}` : ''}`)
      const right = (got: string[]) => {
        const bare = (x: string) => x.replace(/=\d$/, ''), wanted = got.filter(g => c.want.some(w => w === g || w === bare(g)))
        // One for each option can go in the order of the options or of the page.
        if (c.want.every(w => w.includes('='))) return got.length === c.want.length && c.want.every(w => got.includes(w))
        return wanted.length === c.want.length && c.want.every((w, i) => w === wanted[i] || w === bare(wanted[i]!)) && got.every(g => wanted.includes(g) || (c.may ?? []).includes(bare(g)))
      }
      const began = Date.now()
      const choose = commandChooser(extractor, undefined, out => {
        if (out.total_cost_usd) cost.push(out.total_cost_usd)
        if (out.usage) tokens.push(out.usage.input_tokens + (out.usage.cache_read_input_tokens ?? 0) + (out.usage.cache_creation_input_tokens ?? 0) + out.usage.output_tokens)
      })
      const got = await choose({ question: c.question, options: c.options, message: c.message, things: found.things }).then(picks => told(arrange(found, picks, options).shots), error => [`error: ${error.message}`])
      took.push(Date.now() - began)
      const result = results.get(c.name) ?? { right: 0, wrong: new Set(), rules: right(told(found.shots)) }
      if (right(got)) result.right++
      else result.wrong.add(got.join(', ') || 'nothing')
      results.set(c.name, result)
    }
  }))
  const all = [...results.values()], mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / (list.length || 1)
  took.sort((a, b) => a - b)
  console.log(`\n${set}: ${all.reduce((n, r) => n + r.right, 0)} of ${took.length}, and the rules alone ${all.filter(r => r.rules).length} of ${all.length} cases`)
  console.log(`  ${(took[took.length >> 1]! / 1000).toFixed(1)} s each, ${(took.at(-1)! / 1000).toFixed(1)} s the slowest · ${Math.round(mean(tokens))} tokens · $${mean(cost).toFixed(4)}`)
  for (const [name, r] of results) console.log(`  ${r.right}/${times}  ${r.rules ? 'rules ok ' : 'rules no '} ${name}${r.wrong.size ? `\n         got: ${[...r.wrong].join(' | ')}` : ''}`)
}
