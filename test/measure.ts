import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { commandExtractor, type Context, type Outcome } from '../src/extract.ts'

/**
 * How often the model tells a question from loose ends, finished work and mere waiting: npm run measure [tuning|checking|hard|caveats|open|open-checking]
 * It runs the extractor of config.example.json, or of CONFIG, on invented messages. The prompt was adjusted on `tuning`, `hard` and `open`, never on the others.
 * In the `open` ones a question was open already, with what was said since: it is settled there, or it still asks.
 */
const root = join(import.meta.dirname, '..')
const { extractor } = JSON.parse(readFileSync(process.env.CONFIG ?? join(root, 'config.example.json'), 'utf8'))
const all: Record<string, [Outcome | 'settled', string, Context['open']?, string[]?][]> = JSON.parse(readFileSync(join(root, 'test/messages.json'), 'utf8'))
const extract = commandExtractor(extractor)
for (const set of process.argv[2] ? [process.argv[2]] : Object.keys(all)) {
  const queue = [...all[set]!], results: { want: string; got: string; left: string[]; message: string }[] = []
  await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 8) }, async () => {
    for (let item; (item = queue.shift());) {
      const [want, message, open, since] = item
      const { outcome, left } = await extract({ message, open, since: open && !process.env.BLIND ? [`assistant: ${open.question}`, ...since ?? []] : undefined }).catch(error => ({ outcome: `error: ${error.message}`, left: [] }))
      results.push({ want, got: want === 'settled' && ['finished', 'waiting', 'unfinished'].includes(outcome!) ? want : outcome ?? 'nothing', left: left ?? [], message })
    }
  }))
  console.log(`\n${set}: ${results.filter(r => r.got === r.want).length} of ${results.length}`)
  for (const want of ['asks', 'settled', 'unfinished', 'finished', 'waiting']) {
    const those = results.filter(r => r.want === want)
    if (!those.length) continue
    console.log(`  ${want.padEnd(11)}${those.filter(r => r.got === want).length} of ${those.length}`)
  }
  for (const r of results.filter(r => r.got !== r.want)) console.log(`  ${r.want} read as ${r.got}: ${r.message.replace(/\s+/g, ' ').slice(0, 140)}`)
  if (process.env.LEFT) for (const r of results.filter(r => r.left.length)) console.log('  left:', r.left.join(' | '))
}
