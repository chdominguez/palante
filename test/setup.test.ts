import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadConfig } from '../src/config.ts'
import { configure, publish } from '../src/setup.ts'

const root = mkdtempSync(join(tmpdir(), 'palante-'))
after(() => rmSync(root, { recursive: true }))

/** Tailscale, as far as the setup sees it. What it is told to serve goes to a file. */
function tailscale(login: string, state = 'Running') {
  const status = { BackendState: state, Self: { DNSName: 'box.example.ts.net.', UserID: 7 }, User: { 7: { LoginName: login } } }
  writeFileSync(join(root, 'tailscale'), `#!/bin/sh
case "$*" in
  "status --json") echo '${JSON.stringify(status)}' ;;
  "serve status --json") echo '{"TCP":{"8490":{"HTTPS":true}}}' ;;
  *) echo "$*" >> '${root}/calls' ;;
esac`, { mode: 0o755 })
  process.env.PATH = `${root}:/usr/bin:/bin`
}

test('a new install gets its address, its owner and free ports', async () => {
  tailscale('me@example.com')
  const path = join(root, 'new/config.json')
  await configure(path, 'orca')
  const config = loadConfig(path)
  assert.equal(config.origin, 'https://box.example.ts.net:8491', '8490 is in use')
  assert.deepEqual(config.logins, ['me@example.com'])
  await publish(config)
  assert.equal(readFileSync(join(root, 'calls'), 'utf8').trim(), `serve --bg --https 8491 http://127.0.0.1:${config.port}`)
  await assert.rejects(configure(path, 'orca'), /EEXIST/, 'settings that are there stay')
})

test('what is served already, or needs no Tailscale, is left alone', async () => {
  tailscale('me@example.com')
  rmSync(join(root, 'calls'), { force: true })
  await publish({ origin: 'https://box.example.ts.net:8490', port: 4180 })
  await publish({ origin: 'https://deck.example.com', port: 4180 })
  assert.equal(existsSync(join(root, 'calls')), false)
})

test('nothing is written when Tailscale is off or does not say who you are', async () => {
  const path = join(root, 'none/config.json')
  tailscale('me@example.com', 'Stopped')
  await assert.rejects(configure(path, 'orca'), /Tailscale is not on/)
  tailscale('tagged-devices')
  await assert.rejects(configure(path, 'orca'), /does not say who you are/)
  assert.equal(existsSync(path), false)
})
