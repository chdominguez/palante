import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import type { Reply } from '../src/source.ts'
import { T3 } from '../src/t3.ts'

// What a T3 Code server 0.1.18 answers, cut down to what is read.
const thread = (id: string, more = {}) => ({
  id, projectId: 'p', title: id, status: 'completed', branch: 'main', worktreePath: null, pullRequests: [], updatedAt: '2026-12-31T09:00:00.000Z',
  pendingRuntimeRequest: null, lineage: { parentThreadId: null }, archivedAt: null, settledAt: null, deletedAt: null, ...more,
})
const shell = {
  projects: [{ id: 'p', title: 'Sample', workspaceRoot: '/sample' }],
  threads: [
    thread('colour', { status: 'running', pendingRuntimeRequest: { id: 'r1' } }), thread('busy', { status: 'running' }), thread('done'),
    thread('child', { lineage: { parentThreadId: 'done' } }), thread('settled', { settledAt: '2026-12-31T09:00:00.000Z' }),
  ],
}
const ask = (question: string, more = {}) => ({ id: question, question, options: [{ label: 'Blue' }, { label: 'Red' }], multiSelect: false, ...more })
const long = `rm -rf ${'a'.repeat(200)}`
const items: Record<string, any[]> = {
  colour: [
    { type: 'user_message', text: 'Pick one' }, { type: 'command_execution', status: 'completed' }, { type: 'assistant_message', text: 'I looked at both.' },
    { type: 'user_input_request', status: 'waiting', requestId: 'r1', questions: [ask('Which colour?')] },
  ],
  many: [{ type: 'user_input_request', status: 'waiting', requestId: 'r2', questions: [
    ask('Which size?', { options: [{ label: 'Small', value: 's' }, { label: 'Large', value: 'l' }], allowCustomAnswer: false }), ask('Which fonts?', { multiSelect: true }),
  ] }],
  secret: [{ type: 'user_input_request', status: 'waiting', requestId: 'r5', userOnly: true, questions: [ask('Which key?')] }],
  count: [{ type: 'user_input_request', status: 'waiting', requestId: 'r6', questions: [ask('Which two?', { multiSelect: true, minSelections: 2 })] }],
  clean: [{ type: 'approval_request', status: 'waiting', requestId: 'r3', requestKind: 'command', prompt: 'rm -rf build' }],
  long: [{ type: 'approval_request', status: 'waiting', requestId: 'r4', requestKind: 'command', prompt: long }],
}

const sent: any[] = []
let refuse = false, stale = 1
const server = createServer((request, response) => {
  assert.equal(request.headers['x-t3-orchestration-protocol'], '2')
  // The first session has ended: the source has to get another.
  if (stale-- > 0) return response.writeHead(401).end('{}')
  const id = request.url!.split('/threads/')[1]
  const body = request.url === '/api/auth/websocket-ticket' ? { ticket: 'x' } : id ? { projection: { turnItems: items[id] } } : shell
  response.end(JSON.stringify(body))
}).on('upgrade', (request, socket) => {
  const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  socket.on('error', () => {}).once('data', (frame: Buffer) => {
    const at = (frame[1]! & 127) === 126 ? 4 : 2
    sent.push(JSON.parse(Buffer.from([...frame.subarray(at + 4)].map((byte, i) => byte ^ frame[at + i % 4]!)).toString()))
    const reply = Buffer.from(JSON.stringify({ _tag: 'Exit', requestId: '1', exit: { _tag: refuse ? 'Failure' : 'Success' } }))
    socket.end(Buffer.concat([Buffer.from([129, reply.length]), reply]))
  })
}).listen(0, '127.0.0.1')
await new Promise(resolve => server.once('listening', resolve))
after(() => { server.close(); server.closeAllConnections() })
const t3 = new T3({ command: ['echo'], url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, language: 'en' })
const spanish = new T3({ command: ['echo'], url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, language: 'es' })
const payload = () => { const { commandId, ...rest } = sent.at(-1).payload; return rest }

test('the threads of the owner are its agents', async () => {
  assert.deepEqual((await t3.agents()).map(a => [a.id, a.state, a.repo]), [['colour', 'waiting', 'Sample'], ['busy', 'working', 'Sample'], ['done', 'done', 'Sample']])
  assert.deepEqual((await t3.places()).get('done'), { path: '/sample', branch: 'main', repo: 'Sample', name: 'done', pr: 0 })
})

test('a question is answered by its id, and a late answer is an error', async () => {
  const chat = await t3.read('colour')
  assert.deepEqual(chat.map(e => e.text), ['Pick one', 'I looked at both.', 'Which colour?'])
  assert.deepEqual(chat[2], { kind: 'question', pending: true, text: 'Which colour?', options: ['Blue', 'Red'], id: 'r1' })
  await t3.answer('colour', 'r1', [{ options: [1] }])
  assert.deepEqual(payload(), { type: 'runtime-request.respond', threadId: 'colour', requestId: 'r1', answers: { 'Which colour?': 'Red' } })
  refuse = true
  await assert.rejects(t3.answer('colour', 'r1', [{ options: [0] }]), /refused/)
  refuse = false
})

test('only a clear yes gives permission', async () => {
  assert.deepEqual((await t3.read('clean'))[0]!.risky, ['Allow'])
  const respond = async (options: number[], text?: string) => { await t3.answer('clean', 'r3', [{ options, text }]); const { decision, feedback } = payload(); return [decision, feedback] }
  assert.deepEqual(await respond([0]), ['accept', undefined])
  assert.deepEqual(await respond([1]), ['decline', undefined])
  assert.deepEqual(await respond([], 'allow it later'), ['decline', 'allow it later'])
})

test('a permission is asked in the language of the deck', async () => {
  assert.equal((await t3.read('clean'))[0]!.text, 'Allow? rm -rf build')
  assert.equal((await spanish.read('clean'))[0]!.text, '¿Permitir? rm -rf build')
})

test('several questions go in one answer, each with what its options stand for', async () => {
  assert.deepEqual((await t3.read('many'))[0]!.steps, [
    { question: 'Which size?', options: ['Small', 'Large'], several: false, fixed: true }, { question: 'Which fonts?', options: ['Blue', 'Red'], several: true, fixed: false },
  ])
  const fonts = async (reply: Reply) => { await t3.answer('many', 'r2', [{ options: [1] }, reply]); return payload().answers }
  assert.deepEqual(await fonts({ options: [0, 1] }), { 'Which size?': 'l', 'Which fonts?': ['Blue', 'Red'] })
  assert.deepEqual(await fonts({ options: [0], text: 'and green' }), { 'Which size?': 'l', 'Which fonts?': 'Blue, and green' })
})

test('what does not fit in a card is left to T3 Code', async () => {
  for (const id of ['long', 'secret', 'count']) assert.equal((await t3.read(id))[0]!.id, undefined, id)
})
