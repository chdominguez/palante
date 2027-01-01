import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { originsOf, readAddress, same } from '../src/clone.ts'
import { Conflict } from '../src/source.ts'
import { run } from '../src/run.ts'
import { sshTo } from './ssh.ts'
import { creates, setup, wait } from './helpers.ts'

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'clone-'))), hosts = join(folder, 'hosts')
const ssh = sshTo(folder, hosts)
after(() => rmSync(folder, { recursive: true, force: true }))

function deck() {
  const projects = realpathSync(mkdtempSync(join(folder, 'projects-'))), world = setup({ projects })
  creates(world.host, [])
  return { ...world, projects, launches: world.engine.launches }
}
async function settled({ launches }: Pick<ReturnType<typeof deck>, 'launches'>, id: string) {
  for (let i = 0; i < 200; i++) {
    const clone = launches.clones.find(id)
    if (clone?.state !== 'running') return clone
    await wait(25)
  }
  throw new Error('It never ended')
}

test('an address is read as git and browsers write it', () => {
  const url = (text: string) => readAddress(text)?.url
  for (const text of ['https://github.com/acme/shop', ' https://www.github.com/acme/shop/ ', 'https://github.com/acme/shop/tree/fix/a', 'https://github.com/acme/shop?tab=readme-ov-file', 'https://github.com/acme/shop#readme', 'https://github.com/acme/shop/pull/3/files', 'github.com/acme/shop', 'acme/shop']) {
    assert.equal(url(text), 'https://github.com/acme/shop', text)
  }
  assert.equal(url('https://github.com/acme/shop.git'), 'https://github.com/acme/shop.git')
  assert.equal(url('git@github.com:acme/shop.git'), 'git@github.com:acme/shop.git')
  assert.equal(url('ssh://git@git.example.com:2222/acme/shop.git'), 'ssh://git@git.example.com:2222/acme/shop.git')
  assert.equal(url('https://gitlab.com/acme/web/shop/-/tree/main/src'), 'https://gitlab.com/acme/web/shop')
  assert.equal(url('https://git.example.com:8443/acme/web/shop'), 'https://git.example.com:8443/acme/web/shop')
  assert.equal(url('https://git.example.com/acme/shop/src/branch/main'), 'https://git.example.com/acme/shop')
  for (const page of ['issues', 'pulls/4', 'commit/abc', 'branches']) assert.equal(url(`https://git.example.com/acme/shop/${page}`), 'https://git.example.com/acme/shop', page)
  assert.equal(url('https://git.example.com/acme/web/src'), 'https://git.example.com/acme/web/src', 'a repo in a group')
  assert.equal(url('https://git.example.com/projects/WEB/repos/shop/browse'), 'https://git.example.com/scm/WEB/shop.git')
  assert.equal(url('https://www.example.com/acme/shop'), 'https://www.example.com/acme/shop')
  assert.equal(url('git@work_host:acme/shop.git'), 'git@work_host:acme/shop.git')
  assert.equal(url('https://git.example.com/~ana/shop/tree'), 'https://git.example.com/~ana/shop')
  const names = ['acme/Shop.js', 'acme/.github', 'https://git.example.com/a/My%20Shop', 'git@git.example.com:shop.git', 'https://git.example.com/équipe/dépôt', 'https://git.example.com/team/%E5%AE%B6%E8%A8%88%E7%B0%BF.git', 'git@git.example.com:команда/проект.git', 'https://git.example.com/a/..%2f..%2fb', 'https://git.example.com/a/50%'].map(t => readAddress(t)?.name)
  assert.deepEqual(names, ['Shop.js', 'github', 'My-Shop', 'shop', 'dépôt', '家計簿', 'проект', 'b', '50'])
})

test('nothing but https and ssh is an address, and nothing in it is an option', () => {
  for (const text of ['', 'shop', 'ext::sh -c id', 'ext::id', 'file:///etc', '/etc/passwd', '~/shop', './a/b', '../a/b', 'http://example.com/a/b', 'git://example.com/a/b', 'ftp://example.com/a/b', '--upload-pack=id', '-o/b', 'a b/c',
    'ssh://-oProxyCommand=id/a', 'ssh://-l@example.com/a', '-oProxyCommand=id@example.com:a/b', 'git@-oProxyCommand=id:a/b', 'https://github.com/acme', 'https://example.com/', 'https://example.com/a/b%0ahost=c', 'https://example.com/a\nb/c', 'acme/..', 'https://git.example.com/a/%2e%2e%2f', 'acme/\ud800', 'git@example.com:..', 'docs/plan/one', 'a\\b/c', `acme/${'x'.repeat(2000)}`]) {
    assert.equal(readAddress(text), undefined, text)
  }
})

test('one repo is the same by any of its addresses', () => {
  const is = (a: string, b: string) => same(readAddress(a)!, readAddress(b)!)
  assert.ok(is('git@github.com:acme/shop.git', 'https://github.com/Acme/Shop'))
  assert.ok(is('ssh://git@git.example.com:2222/acme/shop', 'https://git.example.com/acme/shop.git'))
  assert.ok(is('git@git.example.com:acme/shop.git', 'ssh://git@git.example.com/acme/shop'))
  assert.ok(is('git@git.example.com:команда/проект.git', 'https://git.example.com/команда/проект'))
  assert.ok(!is('acme/shop', 'other/shop'))
  assert.ok(!is('ana@example.com:shop.git', 'leo@example.com:shop.git'), 'each in its home')
  assert.ok(!is('ana@example.com:/srv/shop.git', 'ana@example.com:srv/shop.git'))
  assert.ok(!is('ana@example.com:shop.git', 'https://example.com/shop.git'))
  assert.ok(!is('https://git.example.com/acme/Shop', 'https://git.example.com/acme/shop'), 'two, where capitals count')
  assert.ok(!is('https://git.example.com:1/acme/shop', 'https://git.example.com:2/acme/shop'))
  assert.ok(!is('https://gitlab.com/acme/shop', 'acme/shop'))
})

test('a token in the address goes to git and nowhere else', async t => {
  const { url, login } = readAddress('https://ana:s3cret@git.example.com/acme/shop.git')!
  assert.deepEqual([url, login], ['https://git.example.com/acme/shop.git', { user: 'ana', password: 's3cret' }])
  assert.equal(readAddress('https://ana@git.example.com/acme/shop')!.login, undefined)
  assert.deepEqual(readAddress('https://glpat-made-up@git.example.com/acme/shop')!.login, { user: 'oauth2', password: 'glpat-made-up' })
  await run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', join(folder, 'key'), '-out', join(folder, 'cert')])
  const asked: (string | undefined)[] = [], paths: string[] = [], kept = join(folder, 'kept')
  // Another server, where the first one sends whoever comes.
  const away: (string | undefined)[] = [], tls = { key: readFileSync(join(folder, 'key')), cert: readFileSync(join(folder, 'cert')) }
  const other = createServer(tls, (req, res) => {
    away.push(req.headers.authorization)
    res.writeHead(401, { 'www-authenticate': 'Basic realm="y"' }).end()
  })
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve))
  const host = createServer(tls, (req, res) => {
    if (req.url!.startsWith('/acme/moved')) return res.writeHead(302, { location: `https://127.0.0.1:${(other.address() as AddressInfo).port}${req.url}` }).end()
    asked.push(req.headers.authorization)
    paths.push(req.url!)
    res.writeHead(req.headers.authorization ? 200 : 401, { 'www-authenticate': 'Basic realm="x"' }).end('<html>\n')
  })
  await new Promise<void>(resolve => host.listen(0, '127.0.0.1', resolve))
  const log = console.error
  t.after(() => {
    console.error = log
    host.close()
    other.close()
    for (const name of ['GIT_SSL_NO_VERIFY', 'GIT_CONFIG_GLOBAL']) delete process.env[name]
  })
  // The helper of this machine would keep what worked.
  writeFileSync(join(folder, 'gitconfig'), `[credential]\n\thelper = "!cat >> ${kept}; :"\n`)
  Object.assign(process.env, { GIT_SSL_NO_VERIFY: '1', GIT_CONFIG_GLOBAL: join(folder, 'gitconfig') })
  const world = deck(), said: string[] = []
  console.error = (...words) => { said.push(words.join(' ')) }
  const at = `127.0.0.1:${(host.address() as AddressInfo).port}/acme/shop`, clone = await world.launches.clone(`https://ana:s3cret@${at}`), end = await settled(world, clone.id)
  assert.deepEqual([end?.error, end?.url, asked.at(-1)], ['missing', `https://${at}`, `Basic ${btoa('ana:s3cret')}`])
  assert.equal(existsSync(kept), false)
  assert.ok(!JSON.stringify([clone, end, world.store.all(''), said]).match(/s3cret|ana/))
  const moved = at.replace('shop', 'moved')
  assert.equal((await settled(world, (await world.launches.clone(`https://ana:s3cret@${moved}`)).id))?.error, 'missing')
  assert.ok(away.length && away.every(x => x === undefined), 'it does not follow to another server')
  // Where ssh does not let the server in, its credentials for https may.
  writeFileSync(join(folder, 'gitconfig'), `[credential]\n\thelper = "!cat >> ${kept}; echo username=x; echo password=y; :"\n[url "https://${at.split('/')[0]}/"]\n\tinsteadOf = https://github.com/\n`)
  for (const [words, why] of [['git@github.com: Permission denied (publickey).', 'denied'], ['Host key verification failed.', 'host']] as const) {
    ssh.say(words)
    assert.equal((await settled(world, (await world.launches.clone('git@github.com:acme/shop.git')).id))?.error, why, 'the reason is the one of the address that was written')
  }
  ssh.say('')
  assert.match(paths.at(-1)!, /^\/acme\/shop\.git\/info\/refs/)
  assert.equal(asked.at(-1), `Basic ${btoa('x:y')}`)
  rmSync(kept)
  // Without one it is the helper that is asked, and nobody at a terminal.
  assert.equal((await settled(world, (await world.launches.clone(`https://${at}`)).id))?.error, 'missing')
  assert.equal(existsSync(kept), true)
  await new Promise(resolve => host.close(resolve))
  assert.equal((await settled(world, (await world.launches.clone(`https://${at}`)).id))?.error, 'offline')
})

test('a repo is cloned, listed and the first to choose, and not cloned twice', async () => {
  await ssh.make('acme/Shop')
  const world = deck(), { launches, projects } = world
  const clone = await launches.clone('git@git.example.com:acme/Shop.git')
  assert.deepEqual([clone.state, clone.name, clone.host], ['running', 'Shop', 'git.example.com'])
  assert.equal((await launches.clone('ssh://git@git.example.com/acme/Shop')).id, clone.id, 'the same one goes on')
  assert.deepEqual(await launches.folders(), [], 'half a repo is no project')
  const end = await settled(world, clone.id)
  assert.deepEqual([end?.state, end?.percent, end?.repo], ['done', 100, 'orca:Shop'])
  assert.deepEqual(readdirSync(projects), ['Shop'])
  assert.equal(readFileSync(join(projects, 'Shop', 'a.txt'), 'utf8'), 'a')
  assert.deepEqual((await originsOf(join(projects, 'Shop'))).map(a => a.url), ['git@git.example.com:acme/Shop.git'])
  assert.deepEqual([(await launches.repos()).recent, launches.cloning], [['orca:Shop'], []])

  const again = await launches.clone('https://git.example.com/acme/Shop')
  assert.deepEqual([again.state, again.repo, again.name], ['done', 'orca:Shop', 'Shop'])
  assert.equal((await launches.clone('git@git.example.com:other/Shop.git')).error, 'taken')
  await launches.add(again.repo, 'Hi')
})

test('a repo in the folder of projects is used, even when it is not in the list', async () => {
  await ssh.make('acme/old')
  const { launches, projects } = deck()
  await run(['git', 'clone', '-q', join(hosts, 'acme/old.git'), join(projects, 'mine')])
  await run(['git', '-C', join(projects, 'mine'), 'remote', 'set-url', 'origin', 'https://git.example.com/acme/old'])
  const found = await launches.clone('git@git.example.com:acme/old.git')
  assert.deepEqual([found.state, found.repo, found.name], ['done', `folder:${projects}/mine`, 'mine'])
  await run(['git', '-C', join(projects, 'mine'), 'remote', 'set-url', 'origin', 'http://git.example.com:3000/acme/old.git'])
  assert.equal((await launches.clone('git@git.example.com:acme/old.git')).repo, `folder:${projects}/mine`)
  mkdirSync(join(projects, 'papers'))
  writeFileSync(join(projects, 'papers', 'a.txt'), 'mine')
  assert.equal((await launches.clone('acme/papers')).error, 'taken')
  assert.equal((await launches.clone('ext::id')).error, 'address')
  assert.equal((await launches.clone('http://git.example.com/acme/shop.git')).error, 'scheme')
})

test('the remote of a repo can have any name, but what a fork comes from is another repo', async () => {
  await ssh.make('acme/tools')
  const { launches, projects } = deck(), mine = join(projects, 'mine'), git = (...args: string[]) => run(['git', '-C', mine, ...args])
  await run(['git', 'clone', '-q', '-o', 'upstream', join(hosts, 'acme/tools.git'), mine])
  await git('remote', 'set-url', 'upstream', 'https://git.example.com/acme/tools')
  await git('remote', 'add', 'backup', 'https://git.example.com/copies/tools')
  assert.equal((await launches.clone('git@git.example.com:acme/tools.git')).repo, `folder:${mine}`)
  await git('remote', 'add', 'origin', 'https://git.example.com/me/tools')
  assert.equal((await launches.clone('git@git.example.com:me/tools.git')).repo, `folder:${mine}`)
  assert.equal((await launches.clone('git@git.example.com:acme/tools.git')).state, 'running')
})

test('a repo with a name in another script is cloned, and known again', async () => {
  await ssh.make('команда/проект')
  const world = deck(), { launches, projects } = world
  const end = await settled(world, (await launches.clone('git@git.example.com:команда/проект.git')).id)
  assert.deepEqual([end?.state, end?.repo, readdirSync(projects)], ['done', 'orca:проект', ['проект']])
  assert.equal((await launches.clone('https://git.example.com/команда/проект')).repo, 'orca:проект')
})

test('an empty repo gets a first commit to start from', async () => {
  await ssh.make('acme/blank', true)
  const world = deck()
  assert.equal((await settled(world, (await world.launches.clone('git@git.example.com:acme/blank.git')).id))?.state, 'done')
  assert.equal((await run(['git', '-C', join(world.projects, 'blank'), 'log', '--format=%s'])).trim(), 'Start')
})

test('hooks of a template and submodules do not run', async () => {
  await ssh.make('acme/part')
  await ssh.make('acme/whole', false, 'git@git.example.com:acme/part.git')
  const template = join(folder, 'template'), mark = join(folder, 'hooked')
  mkdirSync(join(template, 'hooks'), { recursive: true })
  writeFileSync(join(template, 'hooks', 'post-checkout'), `#!/bin/sh\ntouch ${mark}\n`)
  chmodSync(join(template, 'hooks', 'post-checkout'), 0o755)
  process.env.GIT_TEMPLATE_DIR = template
  const world = deck(), end = await settled(world, (await world.launches.clone('git@git.example.com:acme/whole.git')).id)
  delete process.env.GIT_TEMPLATE_DIR
  assert.equal(end?.state, 'done')
  assert.equal(existsSync(mark), false)
  assert.deepEqual(readdirSync(join(world.projects, 'whole', 'part')), [])
})

test('what fails says why and leaves nothing', async () => {
  const world = deck()
  const why = async (say: string) => {
    ssh.say(say)
    const end = await settled(world, (await world.launches.clone('git@git.example.com:acme/none.git')).id)
    ssh.say('')
    return end?.error
  }
  assert.equal(await why('ERROR: Repository not found.'), 'missing')
  assert.equal(await why('git@git.example.com: Permission denied (publickey).'), 'denied')
  assert.equal(await why('Host key verification failed.'), 'host')
  assert.equal(await why('ssh: Could not resolve hostname git.example.com: Name or service not known'), 'offline')
  assert.equal(await why('fatal: write error: No space left on device'), 'full')
  assert.equal(await why('What?'), 'failed')
  assert.deepEqual(readdirSync(world.projects), [])
  assert.deepEqual(world.launches.cloning?.map(c => c.error), ['failed'], 'only the last try is told')
})

test('one that is cancelled, or cut by a restart, leaves nothing', async () => {
  await ssh.make('acme/slow')
  const world = deck(), { launches, projects } = world
  ssh.wait(30)
  const { id } = await launches.clone('git@git.example.com:acme/slow.git')
  await wait(300)
  assert.equal(launches.cloning?.[0]?.state, 'running')
  assert.match(readdirSync(projects).join(), /^\.clone-/)
  await launches.clones.cancel(id)
  assert.deepEqual([readdirSync(projects), launches.cloning, launches.clones.find(id)], [[], [], undefined])
  // At once, when there is no git to stop yet, none starts.
  const at = Date.now()
  await launches.clones.cancel((await launches.clone('git@git.example.com:acme/slow.git')).id)
  assert.ok(Date.now() - at < 5000)

  const cut = await launches.clone('git@git.example.com:acme/slow.git')
  await wait(300)
  launches.stop()
  await wait(200)
  // As it is when the server was killed: the folder is still there.
  mkdirSync(join(projects, `.clone-${cut.id}`, 'objects'), { recursive: true })
  const next = { launches: world.make().launches }, end = await settled(next, cut.id)
  assert.deepEqual([end?.state, end?.error, readdirSync(projects)], ['failed', 'cut', []])
  ssh.wait(0)
  const more = await next.launches.clone(end!.url)
  assert.equal((await settled(next, more.id))?.state, 'done')
  assert.deepEqual(next.launches.cloning, [])
})

test('what could not be taken away does not hang, and the next start tries again', async () => {
  const world = deck(), root = join(world.projects, 'root'), saved = { id: 'x', url: 'https://git.example.com/acme/shop', host: 'git.example.com', name: 'shop', state: 'running', percent: 9, path: join(root, 'shop'), at: Date.now() }
  world.store.write('clone:x', saved)
  // Where the folder was there is a file now, so nothing under it can be taken away.
  writeFileSync(root, '')
  const first = { launches: world.make().launches }
  assert.equal((await settled(first, 'x'))?.error, 'cut')
  await first.launches.clones.cancel('x')
  assert.deepEqual([first.launches.cloning, first.launches.clones.find('x')], [[], undefined])
  rmSync(root)
  mkdirSync(join(root, '.clone-x', 'objects'), { recursive: true })
  const next = world.make().launches
  await wait(200)
  assert.deepEqual([readdirSync(root), next.cloning], [[], []])
})

test('without a folder for projects, or a source that takes them, nothing is cloned', async () => {
  const world = setup()
  creates(world.host, ['web'])
  await assert.rejects(world.engine.launches.clone('acme/shop'), Conflict)
  assert.equal(world.engine.launches.cloning, undefined)
  const readOnly = setup({ projects: folder }).engine.launches
  await assert.rejects(readOnly.clone('acme/shop'), Conflict)
  assert.equal(readOnly.cloning, undefined)
})
