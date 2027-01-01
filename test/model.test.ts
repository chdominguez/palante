import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { commandExtractor } from '../src/extract.ts'

const home = mkdtempSync(join(tmpdir(), 'palante-model-')), keyFile = join(home, 'key')
writeFileSync(keyFile, 'made-up\n')
let asked: any, said = '', status = 200
const server = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  asked = { url: req.url, key: req.headers.authorization, ...JSON.parse(body) }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(status === 200 ? { choices: [{ message: { content: said } }] } : { error: 'no such model' }))
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
after(() => { server.close(); rmSync(home, { recursive: true }) })
const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
const read = commandExtractor(['env', `MODEL_KEY_FILE=${keyFile}`, process.execPath, join(import.meta.dirname, '../deploy/model.ts'), address, 'any-model', '{prompt}', '{schema}'])
const card = { outcome: 'asks', question: 'Redis or Postgres?', options: [{ label: 'Redis', words: 'Redis', stops: false, risky: false }, { label: 'Postgres', words: 'Postgres', stops: false, risky: false }], recommended: 0 }

test('a model of any server reads the messages', async () => {
  for (const wrapped of [JSON.stringify(card), `<think>{ maybe }</think>\n\`\`\`json\n${JSON.stringify(card, null, 2)}\n\`\`\``]) {
    said = wrapped
    const { decision } = await read({ message: 'The cache is ready. Redis or Postgres?' })
    assert.deepEqual(decision?.options.map(o => o.label), ['Redis', 'Postgres'])
  }
  assert.equal(asked.url, '/v1/chat/completions')
  assert.equal(asked.key, 'Bearer made-up')
  assert.equal(asked.model, 'any-model')
  assert.match(asked.messages[1].content, /Redis or Postgres/)
  assert.deepEqual(asked.response_format.json_schema.schema.required, ['outcome'])
})

test('what went wrong at the model is told', async () => {
  status = 404
  await assert.rejects(read({ message: 'Redis or Postgres?' }), /404 .*no such model/)
  status = 200; said = 'I cannot do that.'
  await assert.rejects(read({ message: 'Redis or Postgres?' }))
})
