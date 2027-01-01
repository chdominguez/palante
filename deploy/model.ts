/**
 * Asks a model of any server with the OpenAI chat endpoint, as the command of `extractor`: node deploy/model.ts <address> <model> {prompt} {schema}
 * The message comes on stdin. A key, when the server wants one, is read from the file in MODEL_KEY_FILE.
 */
import { readFileSync } from 'node:fs'
import { text } from 'node:stream/consumers'

const [address, model, prompt, schema] = process.argv.slice(2)
if (!address || !model || !prompt || !schema) {
  console.error('node deploy/model.ts <address> <model> {prompt} {schema}')
  process.exit(2)
}
const key = process.env.MODEL_KEY_FILE && readFileSync(process.env.MODEL_KEY_FILE, 'utf8').trim()
const response = await fetch(`${address.replace(/\/+$/, '')}/chat/completions`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
  body: JSON.stringify({
    model, messages: [
      // Some servers take the schema only as a hint, or not at all.
      { role: 'system', content: `${prompt}\n\nAnswer with JSON alone, that follows this schema: ${schema}` },
      { role: 'user', content: await text(process.stdin) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'card', schema: JSON.parse(schema) } },
  }),
})
if (!response.ok) {
  console.error(`${response.status} ${(await response.text()).slice(0, 300)}`)
  process.exit(1)
}
const { choices } = await response.json() as { choices?: { message?: { content?: string } }[] }
// A small model may think aloud first, or put a fence around it.
const said = (choices?.[0]?.message?.content ?? '').replace(/^[\s\S]*<\/think>/, '')
console.log(JSON.stringify(JSON.parse(said.slice(said.indexOf('{'), said.lastIndexOf('}') + 1))))
