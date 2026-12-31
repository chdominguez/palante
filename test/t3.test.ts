import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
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
  many: [{ type: 'user_input_request', status: 'waiting', requestId: 'r2', questions: [ask('Which size?'), ask('Which font?')] }],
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
const payload = () => { const { commandId, ...rest } = sent.at(-1).payload; return rest }

test('the threads of the owner are its agents', async () => {
  assert.deepEqual((await t3.agents()).map(a => [a.id, a.state, a.repo]), [['colour', 'waiting', 'Sample'], ['busy', 'working', 'Sample'], ['done', 'done', 'Sample']])
  assert.deepEqual((await t3.places()).get('done'), { path: '/sample', branch: 'main', repo: 'Sample', name: 'done', pr: 0 })
})

test('a question is answered by its id, and a late answer is an error', async () => {
  const chat = await t3.read('colour')
  assert.deepEqual(chat.map(e => e.text), ['Pick one', 'I looked at both.', 'Which colour?'])
  assert.deepEqual(chat[2], { kind: 'question', pending: true, text: 'Which colour?', options: ['Blue', 'Red'], id: 'r1' })
  await t3.answer('colour', 'r1', 'Red')
  assert.deepEqual(payload(), { type: 'runtime-request.respond', threadId: 'colour', requestId: 'r1', answers: { 'Which colour?': 'Red' } })
  refuse = true
  await assert.rejects(t3.answer('colour', 'r1', 'Blue'), /refused/)
  refuse = false
})

test('only a clear yes gives permission', async () => {
  assert.deepEqual((await t3.read('clean'))[0]!.risky, ['Allow'])
  const respond = async (answer: string) => { await t3.answer('clean', 'r3', answer); const { decision, feedback } = payload(); return [decision, feedback] }
  assert.deepEqual(await respond('Allow'), ['accept', undefined])
  assert.deepEqual(await respond('Don\'t allow'), ['decline', undefined])
  assert.deepEqual(await respond('allow it later'), ['decline', 'allow it later'])
})

test('what does not fit in a card is left to T3 Code', async () => {
  assert.equal((await t3.read('many'))[0]!.id, undefined)
  assert.equal((await t3.read('long'))[0]!.id, undefined)
})
