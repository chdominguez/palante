import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { test } from 'node:test'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const files = execFileSync('git', ['-c', 'safe.directory=*', 'ls-files'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).trim().split('\n')

test('nothing is needed to run but Node', () => {
  const { dependencies, optionalDependencies, scripts } = JSON.parse(read('package.json'))
  assert.deepEqual([dependencies, optionalDependencies, scripts.build, scripts.prepare, scripts.postinstall], Array(5).fill(undefined))
})

test('the words of the web page are in English and in Spanish', async () => {
  // Up to where it looks at the language of the browser, and without what only that needs.
  const [words] = read('web/strings.js').replace(/^import .*$/gm, '').split(/^export /m)
  const { en, es } = await import(`data:text/javascript,${encodeURIComponent(words + '\nexport { en, es }')}`)
  const keys = (words: object, at = ''): string[] => Object.entries(words).flatMap(([key, value]) => value && typeof value === 'object' ? keys(value, `${at}${key}.`) : at + key).sort()
  assert.deepEqual(keys(es), keys(en))
})

test('the words of the app are in English and in Spanish', () => {
  for (const path of files.filter(file => file.endsWith('.xcstrings'))) for (const [key, word] of Object.entries<any>(JSON.parse(read(path)).strings)) {
    assert.ok(word.shouldTranslate === false || word.localizations?.es, `${path}: ${key}`)
  }
})

test('the folder and the network of whoever writes it are not in the repository', () => {
  const home = homedir()
  for (const path of files.filter(file => /\.(ts|js|json|html|css|md|sh|py|swift|yml|xcconfig|service)$/.test(file) && file !== 'package-lock.json')) {
    const text = read(path)
    assert.ok(home === '/root' || !text.includes(home), `${path} has ${home}`)
    assert.equal(text.match(/\b(192\.168|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+\b/)?.[0], undefined, path)
  }
})
