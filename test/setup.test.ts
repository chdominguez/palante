import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { promisify } from 'node:util'
import { loadConfig } from '../src/config.ts'
import { configure, panel, publish } from '../src/setup.ts'

const root = mkdtempSync(join(tmpdir(), 'yolook-'))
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

test('a Claude Code that is not signed in reads nothing, so it is not in the settings', async () => {
  tailscale('me@example.com')
  for (const signedIn of [false, true]) {
    writeFileSync(join(root, 'claude'), `#!/bin/sh\n[ "$*" != "auth status" ] || exit ${signedIn ? 0 : 1}`, { mode: 0o755 })
    const path = join(root, `claude-${signedIn}/config.json`)
    await configure(path, 'orca')
    assert.equal(loadConfig(path).extractor?.[0], signedIn ? 'claude' : undefined)
  }
  rmSync(join(root, 'claude'))
})

/** The setup as somebody runs it, on a computer with these programs and no Tailscale. */
function run(name: string, host: string, programs: Record<string, string>) {
  const home = join(root, name), bin = join(home, 'bin')
  mkdirSync(bin, { recursive: true })
  for (const [program, script] of Object.entries(programs)) writeFileSync(join(bin, program), `#!/bin/sh\n${script}`, { mode: 0o755 })
  return { home, done: promisify(execFile)(process.execPath, [join(import.meta.dirname, '../setup.js'), host], { env: { HOME: home, PATH: bin } }) }
}

test('Orca gets the page without Tailscale too', async () => {
  const { home, done } = run('alone', 'orca', { orca: `echo "$*" >> "$HOME/calls"\necho '{"ok":true,"result":{"pluginKey":"local.palante","agents":[],"worktrees":[],"repos":[]}}'` })
  const { stdout } = await done
  process.kill(Number(readFileSync(join(home, '.local/state/yolook/serve.log'), 'utf8').match(/process (\d+)/)![1]))
  assert.match(stdout, /Only this computer can open it/)
  assert.doesNotMatch(stdout, /phone"|Scan this/)
  assert.match(readFileSync(join(home, 'calls'), 'utf8'), /^plugin open local\.palante/m)
})

test('without the command of T3 Code, the setup says how to get it', async () => {
  await assert.rejects(run('no-t3', 't3', {}).done, /npx t3@latest install/)
})

test('Orca gets the page, and the panel when it is too old for it', async () => {
  const calls = join(root, 'orca-calls'), orca = join(root, 'orca'), clone = join(import.meta.dirname, '..')
  const run = async (version: string) => {
    rmSync(calls, { force: true })
    writeFileSync(orca, `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  *"load ${clone}/web"*) ${version === 'old' ? `echo '{"ok":false,"error":{"code":"plugin_invalid","message":"requires Orca >=1.4.330"}}'; exit 1` : `echo '{"ok":true,"result":{"pluginKey":"local.palante"}}'`} ;;
  *) echo '{"ok":true,"result":{"pluginKey":"local.palante"}}' ;;
esac`, { mode: 0o755 })
    assert.equal(await panel([orca]), true)
    return readFileSync(calls, 'utf8').trim().split('\n').map(line => line.replace('plugin ', '').replace(' --json', '').replace(`${clone}/`, ''))
  }
  assert.deepEqual(await run('new'), ['dev unload apps/orca', 'dev load web', 'open local.palante'])
  assert.deepEqual(await run('old'), ['dev unload apps/orca', 'dev load web', 'dev unload web', 'dev load apps/orca', 'open local.palante'])
})

test('the two folders for Orca share one file, as each is installed alone', () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, '..', path), 'utf8')
  assert.equal(read('web/panel.mjs'), read('apps/orca/worker.mjs'))
  for (const [, path] of read('web/worker.mjs').matchAll(/from '(\.[^']*)'/g)) assert.match(path!, /^\.\/[^/]+$/, 'nothing from outside the folder')
})
